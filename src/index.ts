import { readFileSync } from 'fs'
import { basename, join, normalize, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import { stripVTControlCharacters } from 'util'
import { isFileLoadingAllowed, normalizePath, type EnvironmentModuleNode, type Plugin } from 'vite'
import { compile, findClosestElmJson } from './compiler.js'
import { findLocalDependencies, parseModuleName } from './dependencies.js'
import { ElmCompileError } from './elmMake.js'
import { latestModification, snapshot } from './files.js'
import { injectHMR } from './hmrInjector.js'
import { acquireLock } from './mutex.js'
import { parseOptions, type InputOptions, type ParsedOptions } from './pluginOptions.js'
import { updateReport } from './report.js'

const trimDebugMessage = (code: string): string => code.replace(/(console\.warn\('Compiled in DEBUG mode)/, '// $1')
// For how long a compilation is taken again for the same files, in ms. Only for a moment: later, a load compiles as
// it always has, in case something that the plugin doesn't look at has changed
const reusedWithin = 1_000

// The path of a module as the page has it, like `import.meta.url` there, without the query
const servedFile = (url: string | undefined) => (url ? decodeURIComponent(new URL(url, 'file://').pathname) : undefined)
const viteProjectPath = (dependency: string) => `/${relative(process.cwd(), dependency)}`
// An id Vite can resolve regardless of `root`/cwd: the absolute file path with forward slashes
const hmrDependencyId = (dependency: string) => dependency.replace(/\\/g, '/')

const parseImportId = (id: string) => {
  const parsedId = new URL(id, 'file://')
  const pathname = parsedId.pathname
  const valid = pathname.endsWith('.elm') && !parsedId.searchParams.has('raw')
  const withParams = parsedId.searchParams.getAll('with')
  const isElement = parsedId.searchParams.has('element')

  return {
    valid,
    pathname,
    withParams,
    isElement,
  }
}

// `?element` exports the class of a custom element running the main module, with the runtime made for that. The id
// isn't a bare import, which Vite would resolve from the Elm file and pre-bundle, and it's resolved to the plugin's own
const elementRuntime = '/@vite-plugin-elm/element'
const elementRuntimePath = fileURLToPath(new URL('./element.js', import.meta.url))
const exportCustomElement = (pathname: string): string => {
  const moduleName = parseModuleName(readFileSync(pathname, 'utf8'))
  if (!moduleName) throw new Error(`Could not read the module name of ${viteProjectPath(pathname)}`)
  return `
import { toCustomElement as __vitePluginElmToCustomElement } from ${JSON.stringify(elementRuntime)}
export default __vitePluginElmToCustomElement(Elm.${moduleName})
`
}

export type { InputOptions as Options }
export type { CustomCompiler, Postprocess } from './compiler.js'

export const plugin = (userOptions: InputOptions = {}): Plugin => {
  // Checked here to fail early, and decided again once Vite tells the command
  let options: ParsedOptions = parseOptions(userOptions, false)
  const compilableFiles: Map<string, Set<string>> = new Map()
  // Importer of each `?with=` import, which accompanying paths are relative to
  const importersOfCombined: Map<string, string> = new Map()
  // What each file was at its last update, by environment, as each of them is told of an update
  const lastUpdates: Map<string, { content: string; modified: number | undefined }> = new Map()
  // The last compilation of each module on the dev server, with the key of the files it compiled
  const compilations: Map<string, { key: string; result: { compiled: string } | { error: unknown }; at: number }> =
    new Map()
  // The watcher of the dev server, to tell of changes that it left out
  let watcher: { emit: (event: 'change', file: string) => unknown } | undefined

  return {
    name: 'vite-plugin-elm',
    enforce: 'pre',
    configureServer(server) {
      watcher = server.watcher
    },
    configResolved(resolvedConfig) {
      // The command, not NODE_ENV, as tools like Vitest set NODE_ENV=test, which `vite build` keeps
      options = parseOptions(userOptions, resolvedConfig.command === 'build')
    },
    async resolveId(source, importer, options) {
      if (source === elementRuntime) return elementRuntimePath
      if (!importer || !source.includes('.elm')) return null
      const { valid, withParams } = parseImportId(source)
      if (!valid || withParams.length === 0) return null

      // Spreading `options` reads the deprecated `options.ssr`
      const { kind, custom, isEntry } = options
      const resolved = await this.resolve(source, importer, { kind, custom, isEntry, skipSelf: true })
      if (resolved) importersOfCombined.set(resolved.id, importer)
      return resolved
    },
    async hotUpdate({ type, file, modules, read }) {
      if (type !== 'update') return
      const { valid } = parseImportId(file)
      // Changing elm.json, e.g. by `elm install`, changes what Elm files compile to
      if (!valid && basename(file) !== 'elm.json') return
      // A file written in place is empty for a moment, and the watcher may report only that. Vite's `read` waits for
      // the content, so compiling doesn't read an empty file and miss the write that follows.
      const content = await read()
      const modified = await latestModification([file])

      // On macOS, the watcher now and then reports one write twice, about 100 ms apart. The update of the first report
      // has it already, so don't compile and swap again
      const updateKey = `${this.environment.name}:${file}`
      const lastUpdate = lastUpdates.get(updateKey)
      if (lastUpdate && lastUpdate.content === content && lastUpdate.modified === modified) return []
      lastUpdates.set(updateKey, { content, modified })

      const modulesToCompile: EnvironmentModuleNode[] = []
      compilableFiles.forEach((dependencies, compilableFile) => {
        if (dependencies.has(normalize(file))) {
          const module = this.environment.moduleGraph.getModuleById(compilableFile)
          if (module) modulesToCompile.push(module)
        }
      })

      if (modulesToCompile.length > 0) {
        // Vite takes a compilation that is running as outdated only when the file of its own module changes. Tell it so
        // for a change of another file that the module compiles with, or it would keep the result of what the file
        // was before, and give that to the request that this update brings
        for (const module of modulesToCompile) this.environment.moduleGraph.invalidateModule(module)
        this.environment.hot.send({
          type: 'custom',
          event: 'hot-update-dependents',
          data: modulesToCompile.map(({ url }) => url),
        })
        return modulesToCompile
      } else {
        return modules
      }
    },
    async load(id) {
      const { valid, pathname, withParams, isElement } = parseImportId(id)
      if (!valid) return

      const accompanies = await Promise.all(
        withParams.map(async (accompany) => {
          // Without a known importer (e.g. requested directly), resolve from the main file
          const resolved = await this.resolve(accompany, importersOfCombined.get(id) ?? pathname)
          if (!resolved) throw new Error(`Could not resolve "${accompany}" given via ?with= in ${id}`)
          return resolved.id
        }),
      )

      const targets = [pathname, ...accompanies]
      // The dev server responds with what this compiles, so keep to the files Vite may serve
      // Vite 8.4 takes the environment's config, as its own dev server does
      const environmentConfig = this.environment.config
      if (environmentConfig.command === 'serve') {
        const denied = targets.find(
          (target) => !isFileLoadingAllowed(environmentConfig, normalizePath(resolve(target))),
        )
        if (denied) {
          throw new Error(
            `${denied} is outside of Vite's serving allow list. Add its directory to server.fs.allow to compile it: https://vite.dev/config/server-options#server-fs-allow`,
          )
        }
      }

      compilableFiles.delete(id)
      const elmJsonDirs = targets.map((target) => findClosestElmJson(target))
      const elmJsons = [
        ...new Set(elmJsonDirs.flatMap((elmJsonDir) => (elmJsonDir ? [join(elmJsonDir, 'elm.json')] : []))),
      ]
      const dependencies = [...new Set(targets.flatMap((target, i) => findLocalDependencies(target, elmJsonDirs[i])))]
      compilableFiles.set(id, new Set([...accompanies, ...dependencies, ...elmJsons]))

      // The directory `elm make` runs in
      const [elmJsonDir] = elmJsonDirs
      const report = (error?: unknown) =>
        options.devtools && elmJsonDir
          ? updateReport(elmJsonDir, targets, error).catch((e) =>
              this.warn(`Failed to update the report of compile errors: ${e}`),
            )
          : undefined

      const releaseLock = await acquireLock()
      try {
        const devServer = this.environment.mode === 'dev' ? this.environment : undefined
        const devtoolsOnPage = options.devtools ? devServer : undefined
        const sources = [...targets, ...dependencies, ...elmJsons]
        const before = devServer ? await snapshot(sources) : undefined
        // When the newest of the files was modified, read before compiling: for the devtools to tell which edit the
        // page has, where a file edited meanwhile never counts as compiled
        const known = [...(before?.modified.values() ?? [])].filter((time) => time !== undefined)
        const modified = known.length > 0 ? Math.max(...known) : undefined
        // Vite may load a module twice for one request of the page, and updates queue up while saving on and on, each
        // for the same files as the one before. A custom compiler may take more than these files, so it always runs
        const last = before && !('compile' in options.compilerOptions) ? compilations.get(id) : undefined
        let result: { compiled: string } | { error: unknown }
        let changed: string[] = []
        if (before && last && last.key === before.key && Date.now() - last.at < reusedWithin) {
          result = last.result
        } else {
          try {
            result = { compiled: await compile(targets, options.compilerOptions, options.postprocess) }
          } catch (error) {
            result = { error }
          }
          if (before) {
            const after = await snapshot(sources)
            changed = [...after.modified]
              .filter(([file, time]) => before.modified.get(file) !== time)
              .map(([file]) => file)
            // To take again only what is of the files as they are, not of a state between two
            if (after.key === before.key) {
              compilations.set(id, { key: before.key, result, at: Date.now() })
            } else {
              compilations.delete(id)
            }
          }
        }
        // The watcher tells nothing of a change within 50ms of another of the file, so a file written while this
        // compiled may never compile. Tell Vite of those, which updates the module unless it has done for that write.
        // Every time, with no limit for files that keep changing: it ends with the changes, as nothing is told once a
        // compilation has none. What writes a file with every compilation goes on by the watcher alone anyway, and a
        // limit would leave out the last save of many in a row
        for (const file of changed) watcher?.emit('change', resolve(file))
        let compiled: string
        if ('compiled' in result) {
          compiled = result.compiled
        } else {
          const e = result.error
          await report(e)
          // The module doesn't reach the page to tell, so its other Elm modules do. Not of what the files were between
          // two states, which the compilation for the change tells of
          if (changed.length === 0)
            devtoolsOnPage?.hot.send({
              type: 'custom',
              event: 'vite-plugin-elm:error',
              data: {
                file: servedFile(devtoolsOnPage.moduleGraph.getModuleById(id)?.url),
                message: stripVTControlCharacters(e instanceof Error ? e.message : String(e)),
                modified,
              },
            })
          throw e
        }
        await report()
        // Once Elm has checked the module declaration
        const customElement = isElement ? exportCustomElement(pathname) : ''

        // Apparently `addWatchFile` may not exist: https://github.com/hmsk/vite-plugin-elm/pull/36
        if (this.addWatchFile) {
          for (const file of [...dependencies, ...elmJsons]) this.addWatchFile(file)
        }

        const code = options.isBuild
          ? compiled
          : trimDebugMessage(
              injectHMR(compiled, dependencies.map(hmrDependencyId), { devtools: options.devtools, modified }),
            )
        return {
          code: code + customElement,
          map: null,
          moduleType: 'js',
        }
      } catch (e) {
        if (e instanceof ElmCompileError && e.title === 'NO MAIN') {
          throw new Error(
            `${viteProjectPath(pathname)} has no \`main\` to compile. Probably, it's a module for other Elm modules to import.`,
            { cause: e },
          )
        } else {
          throw e
        }
      } finally {
        releaseLock()
      }
    },
  }
}

export default plugin

// The type of `window.__VITE_PLUGIN_ELM__`, e.g. for Playwright tests
export type { Devtools } from './devtools.js'
