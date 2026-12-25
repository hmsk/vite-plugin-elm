import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'

export const repositoryDir = resolve(import.meta.dirname, '..')
export const exampleDir = join(repositoryDir, 'example')

// A copy of the example for one test file, so edits stay in that file and test files can run at once
const copyExample = async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'vite-plugin-elm-e2e-')))
  const entries = (await readdir(exampleDir)).filter((name) => !['node_modules', 'dist'].includes(name))
  // `cp -p` keeps modification times to the nanosecond, which Node's cp doesn't. Then Elm takes the copied elm-stuff
  // as up to date, instead of initializing it in every copy at once, which can crash Elm on a busy machine:
  // https://github.com/elm/compiler/issues/2279
  await promisify(execFile)('cp', ['-Rp', ...entries.map((name) => join(exampleDir, name)), dir])
  // The example's own dependencies: the Vite and Elm versions under test, and this plugin linked from the repository.
  // Linked one by one, so each copy has its own node_modules/.vite. A starting Vite removes the optimized dependencies
  // of another root there, and then the server of another test file answers requests for them with 504
  const modules = (await readdir(join(exampleDir, 'node_modules'))).filter((name) => !name.startsWith('.vite'))
  await mkdir(join(dir, 'node_modules'))
  await Promise.all(
    modules.map((name) => symlink(join(exampleDir, 'node_modules', name), join(dir, 'node_modules', name), 'junction')),
  )
  return dir
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
      .once('error', reject)
      .listen(0, '127.0.0.1', () => {
        const { port } = server.address() as AddressInfo
        server.close(() => resolve(port))
      })
  })

interface ViteProcess {
  child: ChildProcess
  output: () => string
}

// Run Vite as a user would: without Vitest's variables, and without the NODE_ENV=test it sets,
// which Vite would keep for `vite build` as well
const { NODE_ENV: _, ...inheritedEnv } = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST')),
)

const vite = (dir: string, args: string[], env: Record<string, string> = {}): ViteProcess => {
  const child = spawn(process.execPath, [join(dir, 'node_modules/vite/bin/vite.js'), ...args], {
    cwd: dir,
    env: { ...inheritedEnv, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout?.on('data', (chunk) => (output += chunk))
  child.stderr?.on('data', (chunk) => (output += chunk))
  return { child, output: () => output }
}

const exited = ({ child }: ViteProcess) =>
  new Promise<number | null>((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode)
    } else {
      child.once('exit', (code) => resolve(code))
    }
  })

const build = async (dir: string, env?: Record<string, string>) => {
  const process = vite(dir, ['build'], env)
  if ((await exited(process)) !== 0) {
    throw new Error(`vite build failed:\n${process.output()}`)
  }
}

const serve = async (dir: string, command: 'dev' | 'preview', env?: Record<string, string>) => {
  const port = await freePort()
  const args = ['--port', String(port), '--strictPort', '--host', '127.0.0.1']
  const process = vite(dir, command === 'dev' ? args : ['preview', ...args], env)
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (process.child.exitCode !== null) {
      break
    }
    try {
      await fetch(url)
      return { process, url }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  process.child.kill()
  throw new Error(`vite ${command} did not start:\n${process.output()}`)
}

interface Options {
  command: 'dev' | 'preview'
  // Environment variables for Vite, which the example's vite.config.ts reads
  env?: Record<string, string>
}

/**
 * Runs the example with Vite for the tests in the current file or describe block.
 * Every test gets a new page, and files edited by `amend` are put back after each test.
 */
export const useExample = ({ command, env }: Options) => {
  let dir: string
  let server: Awaited<ReturnType<typeof serve>>
  let browser: Browser
  let context: BrowserContext
  let page: Page
  // What each file was before the test touched it, or null for one that the test made
  const originals = new Map<string, string | null>()
  // Called on a message from Vite's dev server that it has handled a changed file
  let onFileHandled: (() => void) | undefined
  // Vite's watcher drops a change of a file that comes within 50 ms of the last one, so keep writes of a file apart
  const lastWrites = new Map<string, number>()
  const write = async (file: string, content: string) => {
    const wait = (lastWrites.get(file) ?? 0) + 100 - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    await writeFile(file, content)
    lastWrites.set(file, Date.now())
  }

  beforeAll(async () => {
    dir = await copyExample()
    if (command === 'preview') {
      await build(dir, env)
    }
    server = await serve(dir, command, env)
    browser = await chromium.launch()
  })

  beforeEach(async () => {
    context = await browser.newContext()
    await context.tracing.start({ screenshots: true, snapshots: true })
    page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('websocket', (webSocket) =>
      webSocket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string' && /"type":"(update|full-reload|error)"/.test(payload)) onFileHandled?.()
      }),
    )
  })

  afterEach(async ({ task }) => {
    // Open a trace with `npx playwright show-trace test-results/<name>.zip`
    const name = task.fullName.replace(/[^\w.-]+/g, '-')
    await context.tracing.stop(
      task.result?.state === 'fail' ? { path: join(repositoryDir, 'test-results', `${name}.zip`) } : {},
    )
    if (originals.size > 0) {
      for (const [file, content] of originals) {
        await (content === null ? rm(file, { force: true }) : write(file, content))
      }
      originals.clear()
      // Otherwise the page of the next test may get the edited version, and then the update of putting it back
      await new Promise<void>((resolve) => {
        onFileHandled = resolve
        setTimeout(resolve, 5_000)
      })
      onFileHandled = undefined
    }
    await context.close()
  })

  afterAll(async () => {
    await browser?.close()
    if (server) {
      server.process.child.kill()
      await exited(server.process)
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  })

  return {
    get page() {
      return page
    },
    url: (path: string) => new URL(path, server.url).toString(),
    // A file in the copy of the example, e.g. what `vite build` wrote in dist
    path: (path: string) => join(dir, path),
    goto: (path: string) => page.goto(new URL(path, server.url).toString()),
    // Replaces `target` in a file of the example copy, e.g. `src/Hello.elm`. Give pairs of a target and its replacement
    // for edits at once, as Vite may miss a change that follows another too soon
    amend: async (path: string, ...edit: [target: string, replacement: string] | [[string, string][]]) => {
      const replacements = typeof edit[0] === 'string' ? [edit as [string, string]] : edit[0]
      const file = join(dir, path)
      const content = await readFile(file, 'utf8')
      if (!originals.has(file)) {
        originals.set(file, content)
      }
      let amended = content
      for (const [target, replacement] of replacements) {
        if (!amended.includes(target)) {
          throw new Error(`${path} does not contain ${JSON.stringify(target)}`)
        }
        amended = amended.replace(target, replacement)
      }
      await write(file, amended)
    },
    // Makes a file of the example copy, which is taken away after the test
    create: async (path: string, content: string) => {
      const file = join(dir, path)
      if (!originals.has(file)) originals.set(file, null)
      await write(file, content)
    },
    // Takes a file of the example copy away, which is put back after the test
    remove: async (path: string) => {
      const file = join(dir, path)
      if (!originals.has(file)) originals.set(file, await readFile(file, 'utf8'))
      await rm(file)
    },
  }
}

// How the page was last loaded, to tell HMR from a full reload
export const navigationType = (page: Page) =>
  page.evaluate(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type)

// An Elm module outside the Vite root and the workspace, so outside server.fs.allow
export const writeElmOutsideRoot = async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'vite-plugin-elm-outside-')), 'Outside.elm')
  await writeFile(path, 'module Outside exposing (main)\n\nimport Html\n\n\nmain =\n    Html.text "OUTSIDE-OF-ROOT"\n')
  return path
}
