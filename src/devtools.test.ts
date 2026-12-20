import { describe, expect, it, test } from 'vitest'

import { installDevtools, toReadable, type Devtools, type DevtoolsHooks, type DevtoolsOptions } from './devtools.js'

// Elm values as Elm 0.19 compiles them without --optimize
const list = (...items: unknown[]) =>
  items.reduceRight<object>((tail, head) => ({ $: '::', a: head, b: tail }), { $: '[]' })
const empty = { $: 'RBEmpty_elm_builtin' }
const node = (key: unknown, value: unknown, left: object = empty, right: object = empty) => ({
  $: 'RBNode_elm_builtin',
  a: { $: 'Black' },
  b: key,
  c: value,
  d: left,
  e: right,
})

describe('toReadable', () => {
  test.each<[string, unknown, unknown]>([
    [
      'numbers, strings and booleans as they are',
      { count: 1, ratio: 1.5, name: 'Elm', on: true },
      { count: 1, ratio: 1.5, name: 'Elm', on: true },
    ],
    ['a Char', new String('x'), 'x'],
    ['a list', list(1, 2, 3), [1, 2, 3]],
    ['an empty list', list(), []],
    ['unit', { $: '#0' }, []],
    ['a tuple', { $: '#2', a: 1, b: 'one' }, [1, 'one']],
    ['a triple', { $: '#3', a: 1, b: 2, c: 3 }, [1, 2, 3]],
    ['a variant without arguments', { $: 'Nothing' }, { $: 'Nothing', args: [] }],
    [
      'a variant with arguments',
      { $: 'Loaded', a: 'post', b: { $: 'Just', a: 3 } },
      { $: 'Loaded', args: ['post', { $: 'Just', args: [3] }] },
    ],
    [
      'a record',
      { url: { path: '/', fragment: { $: 'Nothing' } } },
      { url: { path: '/', fragment: { $: 'Nothing', args: [] } } },
    ],
    [
      'a field named like a reserved word of JavaScript',
      { _char: new String('x'), _float: 1.5 },
      { char: 'x', float: 1.5 },
    ],
    [
      'a Dict in the order of keys',
      node('b', 2, node('a', 1), node('c', 3)),
      [
        ['a', 1],
        ['b', 2],
        ['c', 3],
      ],
    ],
    ['an empty Dict', empty, []],
    ['a Set', { $: 'Set_elm_builtin', a: node(2, { $: '#0' }, node(1, { $: '#0' })) }, [1, 2]],
    [
      'an Array, from its tree and tail',
      {
        $: 'Array_elm_builtin',
        a: 5,
        b: 5,
        c: [
          { $: 'SubTree', a: [{ $: 'Leaf', a: [1, 2] }] },
          { $: 'Leaf', a: [3] },
        ],
        d: [4, 5],
      },
      [1, 2, 3, 4, 5],
    ],
    ['a function, like Browser.Navigation.Key', { key: () => {} }, { key: '<function>' }],
    [
      'a Json value, Cmd and others of the kernel',
      { json: { $: 0, a: { k: 1 } }, cmd: { $: 2, m: list() } },
      { json: '<internals>', cmd: '<internals>' },
    ],
  ])('converts %s', (_, value, expected) => {
    expect(toReadable(value)).toEqual(expected)
  })

  it('converts a list as long as it gets', () => {
    const long = list(...Array.from({ length: 100_000 }, (_, i) => i))
    expect(toReadable(long)).toHaveLength(100_000)
  })

  it('marks a cycle among JavaScript objects, and converts a value found twice as it is', () => {
    const shared = { n: 1 }
    const cyclic: Record<string, unknown> = { shared, again: shared }
    cyclic.self = cyclic
    expect(toReadable(cyclic)).toEqual({ shared: { n: 1 }, again: { n: 1 }, self: '<cycle>' })
  })
})

describe('installDevtools', () => {
  const setup = (options?: DevtoolsOptions) => {
    const scope: { __VITE_PLUGIN_ELM__?: Devtools } = {}
    const hooks = installDevtools(scope, toReadable, options)
    return { devtools: scope.__VITE_PLUGIN_ELM__!, hooks }
  }
  const addApp = (hooks: DevtoolsHooks, module: string, model: () => unknown = () => ({})) => {
    const instance = {}
    hooks.add(instance, { module, file: `/src/${module}.elm`, model })
    return instance
  }

  it('is shared by every module on the page', () => {
    const scope = {}
    expect(installDevtools(scope, toReadable)).toBe(installDevtools(scope, toReadable))
  })

  it('lists the apps', () => {
    const { devtools, hooks } = setup()
    addApp(hooks, 'Main')
    addApp(hooks, 'Pages.Home')
    expect(devtools.apps()).toEqual([
      { id: 1, module: 'Main', file: '/src/Main.elm' },
      { id: 2, module: 'Pages.Home', file: '/src/Pages.Home.elm' },
    ])
  })

  it('reads the current model of the app', () => {
    const { devtools, hooks } = setup()
    let model: unknown = { clicks: 0 }
    addApp(hooks, 'Main', () => model)
    expect(devtools.model()).toEqual({ clicks: 0 })
    model = { clicks: 1 }
    expect(devtools.model()).toEqual({ clicks: 1 })
  })

  it('picks an app by its id or module name', () => {
    const { devtools, hooks } = setup()
    addApp(hooks, 'Main', () => 'main')
    addApp(hooks, 'Side', () => 'side')
    expect(devtools.model(1)).toBe('main')
    expect(devtools.model('Side')).toBe('side')
    expect(() => devtools.model()).toThrow('Give the id or the module name of an app. Running: 1 (Main), 2 (Side)')
    expect(() => devtools.model('Other')).toThrow('No Elm app matches "Other". Running: 1 (Main), 2 (Side)')
  })

  it('tells when no app runs', () => {
    expect(() => setup().devtools.model()).toThrow('No Elm app is running')
  })

  it('records Msgs in order, and gives those after a seq', () => {
    const { devtools, hooks } = setup()
    const main = addApp(hooks, 'Main')
    hooks.record(main, { $: 'Clicked' })
    hooks.record(main, { $: 'GotPage', a: list('a') })
    hooks.record(main, 'not a custom type')

    const msgs = devtools.msgs()
    expect(msgs.map(({ name }) => name)).toEqual(['Clicked', 'GotPage', null])
    expect(msgs[1]).toMatchObject({ seq: 2, msg: { $: 'GotPage', args: [['a']] } })
    expect(msgs[1].time).toBeGreaterThanOrEqual(msgs[0].time)
    expect(devtools.msgs(undefined, { after: 2 }).map(({ seq }) => seq)).toEqual([3])
  })

  describe('path of a Msg', () => {
    const variant = (name: string, ...args: unknown[]) => ({
      $: name,
      ...Object.fromEntries(args.map((arg, i) => [String.fromCharCode(97 + i), arg])),
    })
    const pathOf = (msg: unknown) => {
      const { devtools, hooks } = setup()
      hooks.record(addApp(hooks, 'Main'), msg)
      const [{ name, path }] = devtools.msgs()
      expect(name).toBe(path[0] ?? null)
      return path
    }

    test.each<[string, unknown, string[]]>([
      ['a variant without arguments', variant('Clicked'), ['Clicked']],
      ['a wrapped Msg', variant('ClapMsg', variant('Clicked')), ['ClapMsg', 'Clicked']],
      [
        'Msgs wrapped twice',
        variant('PageMsg', variant('ClapMsg', variant('Typed', 'text'))),
        ['PageMsg', 'ClapMsg', 'Typed'],
      ],
      [
        'a wrapped Msg of a Result, up to the Msg',
        variant('ClapMsg', variant('GotMe', variant('Err', variant('Unreachable')))),
        ['ClapMsg', 'GotMe'],
      ],
      ['a Msg of a Maybe', variant('Selected', variant('Just', variant('Dark'))), ['Selected']],
      ['a Msg of a Maybe without a value', variant('Selected', variant('Nothing')), ['Selected']],
      ['a Msg of Time.Posix', variant('Tick', variant('Posix', 1797190685517)), ['Tick']],
      ['a Msg of a record', variant('UrlChanged', { path: '/' }), ['UrlChanged']],
      ['a Msg of a list', variant('GotPosts', list(variant('Post'))), ['GotPosts']],
      ['a Msg of a tuple', variant('Moved', { $: '#2', a: 1, b: 2 }), ['Moved']],
      ['a Msg of a Dict', variant('GotScores', empty), ['GotScores']],
      ['a Msg of a Json value', variant('Received', { $: 0, a: {} }), ['Received']],
      ['a Msg of two arguments', variant('PageMsg', variant('Home'), variant('Clicked')), ['PageMsg']],
      // Nothing tells such data from a wrapped Msg
      ['a Msg of a custom type as data', variant('GotTheme', variant('Dark')), ['GotTheme', 'Dark']],
      ['a Msg that is not a custom type', { clicks: 1 }, []],
    ])('follows %s', (_, msg, expected) => {
      expect(pathOf(msg)).toEqual(expected)
    })
  })

  it('keeps the latest 1000 Msgs of each app', () => {
    const { devtools, hooks } = setup()
    const main = addApp(hooks, 'Main')
    for (let i = 0; i < 1005; i++) hooks.record(main, { $: 'Tick', a: i })
    const msgs = devtools.msgs()
    expect(msgs).toHaveLength(1000)
    expect(msgs[0].msg).toEqual({ $: 'Tick', args: [5] })
  })

  it('leaves out the Msgs to ignore, so they take no room of the latest 1000', () => {
    const { devtools, hooks } = setup({ ignoreMsgs: ['Tick', 'GotLayout'] })
    const main = addApp(hooks, 'Main')
    hooks.record(main, { $: 'Clicked' })
    for (let i = 0; i < 1005; i++) {
      hooks.record(main, { $: 'Tick', a: i })
      hooks.record(main, { $: 'GotLayout', a: { width: i } })
    }
    hooks.record(main, { $: 'GotPage', a: { $: 'Tick' } })
    hooks.record(main, 'Tick')

    const msgs = devtools.msgs()
    expect(msgs.map(({ name }) => name)).toEqual(['Clicked', 'GotPage', null])
    // Without a gap for those left out
    expect(msgs.map(({ seq }) => seq)).toEqual([1, 2, 3])
  })

  it('leaves out the wrapped Msgs to ignore by their paths', () => {
    const { devtools, hooks } = setup({ ignoreMsgs: ['ClapMsg.Tick', 'PageMsg'] })
    const main = addApp(hooks, 'Main')
    hooks.record(main, { $: 'ClapMsg', a: { $: 'Tick', a: { $: 'Posix', a: 0 } } })
    hooks.record(main, { $: 'ClapMsg', a: { $: 'Clicked' } })
    // The path as a whole, not one to start with
    hooks.record(main, { $: 'ClapMsg', a: { $: 'TickTock' } })
    // Every Msg that PageMsg wraps
    hooks.record(main, { $: 'PageMsg', a: { $: 'ClapMsg', a: { $: 'Clicked' } } })
    hooks.record(main, { $: 'PageMsg', a: 'home', b: { $: 'Clicked' } })
    // From the outermost
    hooks.record(main, { $: 'Tick', a: { $: 'Posix', a: 0 } })
    hooks.record(main, { $: 'Other', a: { $: 'PageMsg', a: { $: 'Clicked' } } })

    expect(devtools.msgs().map(({ path }) => path)).toEqual([
      ['ClapMsg', 'Clicked'],
      ['ClapMsg', 'TickTock'],
      ['Tick'],
      ['Other', 'PageMsg', 'Clicked'],
    ])
  })

  it('forgets a removed app', () => {
    const { devtools, hooks } = setup()
    const main = addApp(hooks, 'Main')
    hooks.remove(main)
    expect(devtools.apps()).toEqual([])
  })
})
