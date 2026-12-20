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
  msg: unknown
}

/**
 * `window.__VITE_PLUGIN_ELM__` on the dev server, for people and AI agents to look into running Elm apps.
 * `app` is an id or a module name from `apps()`, and can be left out while one app runs.
 */
export interface Devtools {
  apps: () => App[]
  // The current model, converted to plain values that JSON can hold. Give its type to read it in TypeScript
  model: <Model = unknown>(app?: number | string) => Model
  // The latest Msgs, oldest first, converted like the model
  msgs: (app?: number | string, options?: { after?: number }) => RecordedMsg[]
}

// What the `devtools` option of the plugin gives to the page
export interface DevtoolsOptions {
  // Names of the Msg variants to leave out of the record, e.g. `Tick`
  ignoreMsgs: string[]
}

// What the HMR code of each module tells the devtools
export interface DevtoolsHooks {
  add: (instance: object, app: { module: string; file: string; model: () => unknown }) => void
  remove: (instance: object) => void
  record: (instance: object, msg: unknown) => void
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
  let lastId = 0
  let lastSeq = 0
  const apps = new Map<object, App & { model: () => unknown; msgs: { seq: number; time: number; msg: unknown }[] }>()

  // The name of the variant, unless the Msg isn't a custom type
  const nameOf = (msg: unknown) => {
    const tag = typeof msg === 'object' && msg !== null && '$' in msg ? msg.$ : null
    return typeof tag === 'string' ? tag : null
  }

  const pick = (app?: number | string) => {
    const running = [...apps.values()]
    const listed = running.map(({ id, module }) => `${id} (${module})`).join(', ')
    const found = app === undefined ? running : running.filter(({ id, module }) => id === app || module === app)
    if (found.length === 1) return found[0]
    if (running.length === 0) throw new Error('No Elm app is running')
    if (found.length === 0) throw new Error(`No Elm app matches ${JSON.stringify(app)}. Running: ${listed}`)
    throw new Error(`Give the id or the module name of an app. Running: ${listed}`)
  }

  const devtools: Devtools = {
    apps: () => [...apps.values()].map(({ id, module, file }) => ({ id, module, file })),
    model: <Model>(app?: number | string) => convert(pick(app).model()) as Model,
    msgs: (app, { after = 0 } = {}) =>
      pick(app)
        .msgs.filter(({ seq }) => seq > after)
        .map(({ seq, time, msg }) => ({ seq, time, name: nameOf(msg), msg: convert(msg) })),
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
      const name = nameOf(msg)
      if (name !== null && ignoredMsgs.has(name)) return
      app.msgs.push({ seq: ++lastSeq, time: Date.now(), msg })
      if (app.msgs.length > msgLimit) app.msgs.shift()
    },
  }

  globals.__VITE_PLUGIN_ELM__ = devtools
  globals[registryKey] = hooks
  return hooks
}
