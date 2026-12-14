import { parseAst } from 'vite'
import { describe, expect, it } from 'vitest'

import { injectHMR } from './hmrInjector.js'

const compiled = 'export const Elm = {};'
const parseModule = (code: string) => parseAst(code)

describe('injectHMR', () => {
  it('does not accept updates of dependencies when there is none', () => {
    const injected = injectHMR(compiled, [])

    expect(injected).toContain('import.meta.hot.accept()')
    expect(injected).not.toContain('import.meta.hot.accept([')
    expect(() => parseModule(injected)).not.toThrow()
  })

  it('accepts updates of dependencies', () => {
    const injected = injectHMR(compiled, ['/src/Message.elm', '/src/Another.elm'])

    expect(injected).toContain('import.meta.hot.accept(["/src/Message.elm","/src/Another.elm"]')
    expect(() => parseModule(injected)).not.toThrow()
  })

  it('leaves the devtools out by default', () => {
    const injected = injectHMR(compiled, [])

    expect(injected).not.toContain('__VITE_PLUGIN_ELM__')
    expect(injected).toContain('const devtools = null')
  })

  it('includes the devtools', () => {
    const injected = injectHMR(compiled, ['/src/Message.elm'], { devtools: true })

    expect(injected).toContain('__VITE_PLUGIN_ELM__')
    expect(() => parseModule(injected)).not.toThrow()
  })

  it('emits valid code for paths which need escaping', () => {
    const injected = injectHMR(compiled, ['\\src\\Message.elm', "/src/It's.elm", '/src/"Quoted".elm'])

    expect(() => parseModule(injected)).not.toThrow()
  })
})
