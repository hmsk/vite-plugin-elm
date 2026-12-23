// The functions here run in the browser: the dev server injects their source into each compiled Elm module.
// So they must not refer to anything outside of themselves.

export interface App {
  id: number
  // The module name, as in `Elm.Pages.Home`
  module: string
  // The .elm file as served, e.g. `/src/Main.elm`
  file: string
}

export interface RecordedMsg {
  // Increases across apps, to pass as `after`
  seq: number
  // Date.now() when update was called with it
  time: number
  // The name of the variant, e.g. `Clicked`, or null if the Msg isn't a custom type
  name: string | null
  // The names from the outermost variant through the Msgs it wraps, e.g. `['ClapMsg', 'GotMe']` for
  // `ClapMsg (GotMe (Err Unreachable))`. Empty if the Msg isn't a custom type
  path: string[]
  msg: unknown
}

export interface Update {
  // Increases by one with each update and goes on across reloads of the tab, to pass as `after`
  seq: number
  // Date.now()
  time: number
  kind: 'load' | 'swap' | 'reload' | 'error'
  // The .elm file as served, e.g. `/src/Main.elm` (load, swap and error)
  file?: string
  // Why the page reloaded (reload), or the message of the compile error (error)
  reason?: string
  // When the newest of the Elm files and elm.json that the module compiles with was modified, as `mtimeMs` of
  // `fs.stat` gives it, to tell which edit the update has (load, swap and error)
  modified?: number
}

/**
 * `window.__VITE_PLUGIN_ELM__` on the dev server, for people and AI agents to look into running Elm apps.
 * `app` is an id or a module name from `apps()`, or an element that the app runs in, e.g. a custom element, or that the
 * app renders, e.g. its button, and can be left out while one app runs.
 * An element may be null, as a selector gives it, which is an error to tell that it found none.
 */
export interface Devtools {
  // Those running in the element, with one given
  apps: (within?: Node | null) => App[]
  // The current model, converted to plain values that JSON can hold. Give its type to read it in TypeScript
  model: <Model = unknown>(app?: number | string | Node | null) => Model
  // The latest Msgs, oldest first, converted like the model
  msgs: (app?: number | string | Node | null, options?: { after?: number }) => RecordedMsg[]
  // What the dev server has brought to the page, oldest first: the modules loaded, the swaps and the reload of HMR,
  // and compile errors. The latest 100 since the page loaded
  updates: (options?: { after?: number }) => Update[]
}

// What the `devtools` option of the plugin gives to the page
export interface DevtoolsOptions {
  // Msgs to leave out of the record, by the name of the variant, e.g. `Tick`, or by the path of a wrapped one joined
  // with dots, e.g. `ClapMsg.Tick`. A name or a path covers the Msgs it wraps
  ignoreMsgs: string[]
}

// What the HMR code of each module tells the devtools
export interface DevtoolsHooks {
  // `node` is where the app renders now, or null for one without a view
  add: (instance: object, app: { module: string; file: string; model: () => unknown; node: () => Node | null }) => void
  remove: (instance: object) => void
  record: (instance: object, msg: unknown) => void
  // An error that repeats the last update isn't noted again: every Elm module on the page is told of it, and Vite may
  // load a module twice for one request of the page, which fails twice for the same files
  note: (update: Omit<Update, 'seq' | 'time'>) => void
}

type Tagged = { $: unknown } & Record<string, unknown>

/**
 * Converts an Elm value as Elm compiles it without --optimize into plain values, like Debug.toString does into text:
 * List, Array and Set to arrays, Dict to [key, value] pairs, tuples to arrays, custom types to `{ $, args }`,
 * and records to objects. Functions (including Browser.Navigation.Key) become "<function>", and what Elm keeps
 * internal (Json values, Cmd, Task, Html, ...) becomes "<internals>".
 */
export const toReadable = (value: unknown): unknown => {
  // Elm values can't refer to themselves, but JavaScript objects in them can
  const ancestors = new Set<object>()

  // In the order of keys, as Dict.toList gives them
  const dictEntries = (dict: Tagged): [unknown, unknown][] => {
    const entries: [unknown, unknown][] = []
    const stack: Tagged[] = []
    let node = dict
    while (stack.length > 0 || node.$ === 'RBNode_elm_builtin') {
      while (node.$ === 'RBNode_elm_builtin') {
        stack.push(node)
        node = node.d as Tagged
      }
      const parent = stack.pop() as Tagged
      entries.push([parent.b, parent.c])
      node = parent.e as Tagged
    }
    return entries
  }

  // Array_elm_builtin keeps a tree of SubTree and Leaf nodes, each holding a JavaScript array, and a tail
  const arrayItems = (array: Tagged): unknown[] => {
    const items: unknown[] = []
    const pending = [...(array.c as Tagged[])].reverse()
    while (pending.length > 0) {
      const node = pending.pop() as Tagged
      if (node.$ === 'SubTree') {
        pending.push(...[...(node.a as Tagged[])].reverse())
      } else {
        items.push(...(node.a as unknown[]))
      }
    }
    return [...items, ...(array.d as unknown[])]
  }

  const convertObject = (object: object): unknown => {
    if (Array.isArray(object)) return object.map(convert)
    if (!('$' in object)) {
      // Elm puts `_` before fields named like reserved words of JavaScript (`char` as `_char`), and no field of its own
      // can start with it
      return Object.fromEntries(
        Object.entries(object).map(([key, field]) => [key.startsWith('_') ? key.slice(1) : key, convert(field)]),
      )
    }
    const tagged = object as Tagged
    const tag = tagged.$
    // Kernel values, and every value compiled with --optimize, have numbers as tags
    if (typeof tag !== 'string') return '<internals>'
    const args = () =>
      Object.keys(tagged)
        .filter((key) => key !== '$')
        .map((key) => convert(tagged[key]))

    if (tag === '::' || tag === '[]') {
      const items: unknown[] = []
      for (let cell = tagged; cell.$ === '::'; cell = cell.b as Tagged) items.push(convert(cell.a))
      return items
    }
    // Unit (#0) and tuples (#2, #3)
    if (tag[0] === '#') return args()
    if (tag === 'Set_elm_builtin') return dictEntries(tagged.a as Tagged).map(([key]) => convert(key))
    if (tag === 'RBNode_elm_builtin' || tag === 'RBEmpty_elm_builtin') {
      return dictEntries(tagged).map(([key, entry]) => [convert(key), convert(entry)])
    }
    if (tag === 'Array_elm_builtin') return arrayItems(tagged).map(convert)
    return { $: tag, args: args() }
  }

  const convert = (value: unknown): unknown => {
    if (typeof value === 'function') return '<function>'
    if (typeof value !== 'object' || value === null) return value
    // Char
    if (value instanceof String) return value.valueOf()
    if (typeof DataView === 'function' && value instanceof DataView) return `<${value.byteLength} bytes>`
    if (typeof File === 'function' && value instanceof File) return `<file ${value.name}>`
    if (ancestors.has(value)) return '<cycle>'
    ancestors.add(value)
    try {
      return convertObject(value)
    } finally {
      ancestors.delete(value)
    }
  }

  return convert(value)
}

/**
 * Sets up `__VITE_PLUGIN_ELM__` on `scope` once, for every Elm module on the page to share, and returns the hooks for them.
 */
export const installDevtools = (
  scope: object,
  convert: (value: unknown) => unknown,
  options: DevtoolsOptions = { ignoreMsgs: [] },
): DevtoolsHooks => {
  const registryKey = Symbol.for('vite-plugin-elm/devtools')
  const globals = scope as Record<PropertyKey, unknown>
  if (globals[registryKey]) return globals[registryKey] as DevtoolsHooks

  // Recording keeps the Msgs as they are, which is cheap as Elm values don't change, and converts them on reading
  const msgLimit = 1000
  // Left out on recording, as reading without them would still find the limit spent on them
  const ignoredMsgs = new Set(options.ignoreMsgs)
  const updateLimit = 100
  // A reload starts the page over, so the seq of updates is kept for the tab, for waiting through a reload
  const updateSeqKey = 'vite-plugin-elm:update-seq'
  // There is none in a Web Worker, and a page that isn't allowed to keep data throws on reaching it
  const storage = (() => {
    try {
      return (globals.sessionStorage as Storage | undefined) ?? null
    } catch {
      return null
    }
  })()
  let lastId = 0
  let lastSeq = 0
  let lastUpdateSeq = Number(storage?.getItem(updateSeqKey)) || 0
  const updates: Update[] = []
  const apps = new Map<
    object,
    App & {
      model: () => unknown
      node: () => Node | null
      msgs: { seq: number; time: number; path: string[]; msg: unknown }[]
    }
  >()

  const tagOf = (value: unknown) => {
    const tag = typeof value === 'object' && value !== null && '$' in value ? value.$ : null
    return typeof tag === 'string' ? tag : null
  }
  // Lists, tuples, Dict, Set and Array, and the types whose only argument is hardly ever a Msg
  const isData = (tag: string) =>
    /^(::|\[\]|#.*|.*_elm_builtin)$/.test(tag) || ['Just', 'Nothing', 'Ok', 'Err', 'Posix'].includes(tag)

  // A variant wraps a Msg and one holds a custom type as data alike, e.g. `ClapMsg Clap.Msg` and `GotTheme Theme`, so
  // this follows the only argument of a variant while it's a custom type, other than Maybe, Result and Time.Posix
  const pathOf = (msg: unknown) => {
    const path: string[] = []
    for (let value = msg, tag = tagOf(msg); tag !== null;) {
      path.push(tag)
      const args = Object.keys(value as object).filter((key) => key !== '$')
      if (args.length !== 1) break
      value = (value as Record<string, unknown>)[args[0]]
      tag = tagOf(value)
      if (tag !== null && isData(tag)) break
    }
    return path
  }

  // Out of a shadow root to its host as well, which `contains` of the element doesn't follow
  const parentOf = (node: Node) => node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null
  const isWithin = (node: Node | null, element: Node) => {
    for (let at = node; at; at = parentOf(at)) {
      if (at === element) return true
    }
    return false
  }
  // A selector that finds nothing gives null, which would otherwise pass for an element with no app
  const given = (element: Node | null) => {
    if (element === null) throw new Error('The element is null. Does its selector find one?')
    return element
  }
  const runningIn = (element: Node) => [...apps.values()].filter(({ node }) => isWithin(node(), element))
  // The app that renders the element, the closest one where an app runs in what another renders
  const runningAround = (element: Node) => {
    const running = [...apps.values()]
    for (let at: Node | null = element; at; at = parentOf(at)) {
      const app = running.find(({ node }) => node() === at)
      if (app) return app
    }
  }

  const pick = (app?: number | string | Node | null) => {
    const running = [...apps.values()]
    const list = (some: typeof running) => some.map(({ id, module }) => `${id} (${module})`).join(', ')
    const element = typeof app === 'object' ? given(app) : undefined
    if (running.length === 0) throw new Error('No Elm app is running')
    if (element) {
      const found = runningIn(element)
      if (found.length === 1) return found[0]
      if (found.length === 0) {
        const around = runningAround(element)
        if (around) return around
        throw new Error(`No Elm app runs in the element or renders it. Running: ${list(running)}`)
      }
      throw new Error(
        `Give the id of an app, or an element that one app runs in. Running in the element: ${list(found)}`,
      )
    }
    const found = app === undefined ? running : running.filter(({ id, module }) => id === app || module === app)
    if (found.length === 1) return found[0]
    if (found.length === 0) throw new Error(`No Elm app matches ${JSON.stringify(app)}. Running: ${list(running)}`)
    throw new Error(`Give the id or the module name of an app, or an element of it. Running: ${list(running)}`)
  }

  const devtools: Devtools = {
    apps: (within) =>
      (within === undefined ? [...apps.values()] : runningIn(given(within))).map(({ id, module, file }) => ({
        id,
        module,
        file,
      })),
    model: <Model>(app?: number | string | Node | null) => convert(pick(app).model()) as Model,
    msgs: (app, { after = 0 } = {}) =>
      pick(app)
        .msgs.filter(({ seq }) => seq > after)
        .map(({ seq, time, path, msg }) => ({ seq, time, name: path[0] ?? null, path, msg: convert(msg) })),
    updates: ({ after = 0 } = {}) => updates.filter(({ seq }) => seq > after).map((update) => ({ ...update })),
  }

  const hooks: DevtoolsHooks = {
    add: (instance, app) => {
      if (!apps.has(instance)) apps.set(instance, { id: ++lastId, ...app, msgs: [] })
    },
    remove: (instance) => {
      apps.delete(instance)
    },
    record: (instance, msg) => {
      const app = apps.get(instance)
      if (!app) return
      const path = pathOf(msg)
      if (path.some((_, i) => ignoredMsgs.has(path.slice(0, i + 1).join('.')))) return
      app.msgs.push({ seq: ++lastSeq, time: Date.now(), path, msg })
      if (app.msgs.length > msgLimit) app.msgs.shift()
    },
    note: (update) => {
      const last = updates.at(-1)
      if (
        update.kind === 'error' &&
        last?.kind === 'error' &&
        last.file === update.file &&
        last.modified === update.modified &&
        last.reason === update.reason
      ) {
        return
      }
      updates.push({ seq: ++lastUpdateSeq, time: Date.now(), ...update })
      if (updates.length > updateLimit) updates.shift()
      try {
        storage?.setItem(updateSeqKey, String(lastUpdateSeq))
      } catch {
        // Full, which leaves the seq to start over after a reload
      }
    },
  }

  globals.__VITE_PLUGIN_ELM__ = devtools
  globals[registryKey] = hooks
  return hooks
}
