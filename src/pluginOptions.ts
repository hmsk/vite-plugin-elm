import type { CustomCompiler, ElmCompilerOptions, Postprocess } from './compiler.js'

export interface InputOptions {
  debug?: boolean
  optimize?: boolean
  // Path or command name of elm (or a compatible CLI). By default, `elm` in node_modules/.bin, then in PATH.
  pathToElm?: string
  compiler?: CustomCompiler
  // Transforms the compiled JavaScript before the plugin turns it into an ES module, e.g. with elm-optimize-level-2
  postprocess?: Postprocess
  // `window.__VITE_PLUGIN_ELM__` on the dev server, and compile errors in elm-stuff/vite-plugin-elm/report.json
  devtools?: boolean
}

export interface ParsedOptions {
  // `vite build`, as opposed to the dev server
  isBuild: boolean
  compilerOptions: ElmCompilerOptions | CustomCompiler
  postprocess?: Postprocess
  devtools: boolean
}

export const parseOptions = (inputOptions: InputOptions, isBuild: boolean): ParsedOptions => {
  if ('nodeElmCompilerOptions' in inputOptions) {
    throw new Error(
      '[vite-plugin-elm] `nodeElmCompilerOptions` was removed in v4. Use `pathToElm` instead of `nodeElmCompilerOptions.pathToElm`.',
    )
  }

  return {
    isBuild,
    compilerOptions: inputOptions.compiler ?? {
      debug: inputOptions.debug ?? !isBuild,
      optimize: typeof inputOptions.optimize === 'boolean' ? inputOptions.optimize : !inputOptions.debug && isBuild,
      ...(inputOptions.pathToElm ? { pathToElm: inputOptions.pathToElm } : {}),
    },
    ...(inputOptions.postprocess ? { postprocess: inputOptions.postprocess } : {}),
    devtools: inputOptions.devtools ?? true,
  }
}
