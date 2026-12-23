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
  // `scope` stands for the page, e.g. with a sessionStorage that lasts through reloads
  const setup = (options?: DevtoolsOptions, scope: object = {}) => {
    const hooks = installDevtools(scope, toReadable, options)
    return { devtools: (scope as { __VITE_PLUGIN_ELM__: Devtools }).__VITE_PLUGIN_ELM__, hooks }
  }
  const addApp = (
    hooks: DevtoolsHooks,
    module: string,
    model: () => unknown = () => ({}),
    node: () => Node | null = () => null,
  ) => {
    const instance = {}
    hooks.add(instance, { module, file: `/src/${module}.elm`, model, node })
    return instance
  }
  // Just what the devtools follow of the DOM: the parent, and the host of a shadow root
  const nodeIn = (parentNode: object | null, host?: object) => ({ parentNode, host }) as unknown as Node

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

  it('picks an app by an element that it runs in, through shadow roots', () => {
    const { devtools, hooks } = setup()
    const page = nodeIn(null)
    const first = nodeIn(page)
    const second = nodeIn(page)
    const shadowRoot = nodeIn(null, second)
    addApp(
      hooks,
      'Counter',
      () => 'first',
      () => nodeIn(nodeIn(first)),
    )
    addApp(
      hooks,
      'Counter',
      () => 'second',
      () => nodeIn(shadowRoot),
    )
    addApp(hooks, 'Worker', () => 'worker')

    expect(devtools.model(first)).toBe('first')
    expect(devtools.model(second)).toBe('second')
    expect(devtools.msgs(second)).toEqual([])
    expect(devtools.apps(first)).toEqual([{ id: 1, module: 'Counter', file: '/src/Counter.elm' }])
    expect(devtools.apps(page).map(({ id }) => id)).toEqual([1, 2])
    expect(devtools.apps(nodeIn(page))).toEqual([])
    expect(() => devtools.model(nodeIn(null))).toThrow(
      'No Elm app runs in the element or renders it. Running: 1 (Counter), 2 (Counter), 3 (Worker)',
    )
    expect(() => devtools.model(page)).toThrow(
      'Give the id of an app, or an element that one app runs in. Running in the element: 1 (Counter), 2 (Counter)',
    )
  })

  it('picks the app that renders an element, the closest one', () => {
    const { devtools, hooks } = setup()
    const body = nodeIn(null)
    const host = nodeIn(nodeIn(body))
    const shadowRoot = nodeIn(null, host)
    const rendered = nodeIn(shadowRoot)
    addApp(
      hooks,
      'Main',
      () => 'main',
      () => body,
    )
    addApp(
      hooks,
      'Counter',
      () => 'counter',
      () => rendered,
    )

    expect(devtools.model(nodeIn(nodeIn(body)))).toBe('main')
    expect(devtools.model(nodeIn(nodeIn(rendered)))).toBe('counter')
    expect(devtools.msgs(nodeIn(rendered))).toEqual([])
    // An element with an app in it means that one, not the one that renders the element
    expect(devtools.model(host)).toBe('counter')
    // Listing stays about what runs in the element
    expect(devtools.apps(nodeIn(rendered))).toEqual([])
  })

  it('tells that an element is null, as a selector that finds none gives', () => {
    const { devtools, hooks } = setup()
    const message = 'The element is null. Does its selector find one?'
    expect(() => devtools.model(null)).toThrow(message)
    addApp(hooks, 'Main')

    expect(() => devtools.model(null)).toThrow(message)
    expect(() => devtools.msgs(null)).toThrow(message)
    expect(() => devtools.apps(null)).toThrow(message)
    expect(devtools.apps(undefined)).toHaveLength(1)
  })

  it('follows where an app renders now', () => {
    const { devtools, hooks } = setup()
    const before = nodeIn(null)
    const after = nodeIn(null)
    let node = nodeIn(before)
    addApp(
      hooks,
      'Main',
      () => 'main',
      () => node,
    )
    node = nodeIn(after)

    expect(devtools.apps(before)).toEqual([])
    expect(devtools.model(after)).toBe('main')
  })

  it('picks an app by its id or module name', () => {
    const { devtools, hooks } = setup()
    addApp(hooks, 'Main', () => 'main')
    addApp(hooks, 'Side', () => 'side')
    expect(devtools.model(1)).toBe('main')
    expect(devtools.model('Side')).toBe('side')
    expect(() => devtools.model()).toThrow(
      'Give the id or the module name of an app, or an element of it. Running: 1 (Main), 2 (Side)',
    )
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

  describe('updates', () => {
    const fakeSessionStorage = () => {
      const items = new Map<string, string>()
      return {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
      }
    }

    it('notes updates in order, and gives those after a seq', () => {
      const { devtools, hooks } = setup()
      expect(devtools.updates()).toEqual([])
      hooks.note({ kind: 'load', file: '/src/Main.elm' })
      hooks.note({ kind: 'swap', file: '/src/Main.elm' })
      hooks.note({ kind: 'error', reason: '-- TYPE MISMATCH' })

      const updates = devtools.updates()
      expect(updates).toEqual([
        { seq: 1, time: expect.any(Number), kind: 'load', file: '/src/Main.elm' },
        { seq: 2, time: expect.any(Number), kind: 'swap', file: '/src/Main.elm' },
        { seq: 3, time: expect.any(Number), kind: 'error', reason: '-- TYPE MISMATCH' },
      ])
      expect(updates[1].time).toBeGreaterThanOrEqual(updates[0].time)
      expect(devtools.updates({ after: 1 }).map(({ seq }) => seq)).toEqual([2, 3])
      expect(devtools.updates({ after: 3 })).toEqual([])
    })

    it('keeps the latest 100 updates', () => {
      const { devtools, hooks } = setup()
      for (let i = 0; i < 105; i++) hooks.note({ kind: 'swap', file: '/src/Main.elm' })
      const updates = devtools.updates()
      expect(updates).toHaveLength(100)
      expect(updates[0].seq).toBe(6)
      expect(updates[99].seq).toBe(105)
    })

    it('notes an error once for the same files', () => {
      const scope = {}
      const main = installDevtools(scope, toReadable)
      const side = installDevtools(scope, toReadable)
      const { devtools } = setup(undefined, scope)
      const error = { kind: 'error' as const, file: '/src/Main.elm', reason: '-- TYPE MISMATCH', modified: 1000 }
      // Every module on the page is told, and of each time Vite has loaded the module for one request
      main.note({ ...error })
      side.note({ ...error })
      main.note({ ...error })
      expect(devtools.updates().map(({ seq, kind }) => [seq, kind])).toEqual([[1, 'error']])

      // Saved again with the same mistake, of another module, or with another mistake
      main.note({ ...error, modified: 2000 })
      main.note({ ...error, modified: 2000, file: '/src/Side.elm' })
      main.note({ ...error, modified: 2000, file: '/src/Side.elm', reason: '-- NAMING ERROR' })
      expect(devtools.updates().map(({ seq }) => seq)).toEqual([1, 2, 3, 4])

      // The same as before, after it compiled in between
      main.note({ kind: 'swap', file: '/src/Side.elm', modified: 3000 })
      main.note({ ...error, modified: 2000, file: '/src/Side.elm', reason: '-- NAMING ERROR' })
      expect(
        devtools
          .updates()
          .map(({ kind }) => kind)
          .slice(-2),
      ).toEqual(['swap', 'error'])
    })

    it('goes on with the seq after a reload, through sessionStorage', () => {
      const sessionStorage = fakeSessionStorage()
      const before = setup(undefined, { sessionStorage })
      before.hooks.note({ kind: 'load', file: '/src/Main.elm' })
      before.hooks.note({ kind: 'swap', file: '/src/Main.elm' })

      const after = setup(undefined, { sessionStorage })
      after.hooks.note({ kind: 'reload', reason: 'Ports are added to Main: toElm' })
      after.hooks.note({ kind: 'load', file: '/src/Main.elm' })
      expect(after.devtools.updates().map(({ seq, kind }) => [seq, kind])).toEqual([
        [3, 'reload'],
        [4, 'load'],
      ])
      expect(after.devtools.updates({ after: 2 })[0]).toMatchObject({ kind: 'reload', reason: expect.any(String) })
    })

    it.each<[string, object]>([
      ['is not there, as in a Web Worker', {}],
      [
        'can not be reached',
        Object.defineProperty({}, 'sessionStorage', {
          get: () => {
            throw new Error('The operation is insecure.')
          },
        }),
      ],
      [
        'is full',
        {
          sessionStorage: {
            getItem: () => null,
            setItem: () => {
              throw new Error('The quota has been exceeded.')
            },
          },
        },
      ],
    ])('counts the seq in memory where sessionStorage %s', (_, scope) => {
      const { devtools, hooks } = setup(undefined, scope)
      hooks.note({ kind: 'load', file: '/src/Main.elm' })
      hooks.note({ kind: 'swap', file: '/src/Main.elm' })
      expect(devtools.updates().map(({ seq }) => seq)).toEqual([1, 2])
    })
  })
})
