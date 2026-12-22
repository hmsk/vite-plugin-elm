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

  it('tells the devtools when the files of the module were modified', () => {
    const injected = injectHMR(compiled, [], { devtools: { ignoreMsgs: [] }, modified: 1797190685517.123 })

    expect(injected).toContain('const modified = 1797190685517.123')
    expect(injectHMR(compiled, [], { devtools: { ignoreMsgs: [] } })).toContain('const modified = undefined')
    expect(() => parseModule(injected)).not.toThrow()
  })

  it('includes the devtools', () => {
    const injected = injectHMR(compiled, ['/src/Message.elm'], { devtools: { ignoreMsgs: ['Tick', "It's"] } })

    expect(injected).toContain('__VITE_PLUGIN_ELM__')
    expect(injected).toContain(`{"ignoreMsgs":["Tick","It's"]}`)
    expect(() => parseModule(injected)).not.toThrow()
  })

  it.each(['$elm$core$Basics$', 'elm$core$Basics$'])(
    'tells Order values by their tags in List.sortWith (%s)',
    (basics) => {
      const sortWith = `return ord === ${basics}EQ ? 0 : ord === ${basics}LT ? -1 : 1;`
      const injected = injectHMR(`${compiled}\n${sortWith}`, [])

      expect(injected).not.toContain(sortWith)
      expect(injected).toContain(`return ord.$ === ${basics}EQ.$ ? 0 : ord.$ === ${basics}LT.$ ? -1 : 1;`)
    },
  )

  it('emits valid code for paths which need escaping', () => {
    const injected = injectHMR(compiled, ['\\src\\Message.elm', "/src/It's.elm", '/src/"Quoted".elm'])

    expect(() => parseModule(injected)).not.toThrow()
  })
})
