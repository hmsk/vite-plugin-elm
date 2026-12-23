# vite-plugin-elm

[![npm](https://img.shields.io/npm/v/vite-plugin-elm.svg?style=for-the-badge)](https://www.npmjs.com/package/vite-plugin-elm)
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/hmsk/vite-plugin-elm/main.yml?branch=main&style=for-the-badge)](https://github.com/hmsk/vite-plugin-elm/actions/workflows/main.yml)

A plugin that enables us to compile an Elm [application](https://package.elm-lang.org/packages/elm/browser/latest/Browser#application), [document](https://package.elm-lang.org/packages/elm/browser/latest/Browser#document), or [element](https://package.elm-lang.org/packages/elm/browser/latest/Browser#element) within your [Vite](https://github.com/vitejs/vite) project. In development, [hot module replacement](https://vitejs.dev/guide/features.html#hot-module-replacement) works to some extent, and you, your tests and AI coding agents can [look into running apps](#inspecting-running-apps).

```ts
import { Elm } from './MyApplication.elm'

Elm.MyApplication.init()
```

## Setup

```
npm i -D vite-plugin-elm elm
```

The plugin runs `elm` from the closest `node_modules/.bin`, looking up from the directory having `elm.json`, or from `PATH`. See [`pathToElm`](#pathtoelm) to use another one.

`npm i -D elm` installs the latest Elm. Its version has to match `elm-version` in your `elm.json`, so for a project on Elm 0.19.1, install `elm@0.19.1-6` or update `elm-version`.

npm 11 lists `elm` (and `elm-format`) as dependencies whose install scripts aren't approved in `allowScripts` yet. By default, npm still runs them with that notice. To silence it, or to install with `strict-allow-scripts`, which fails the install instead, approve them:

```
npm install-scripts approve elm elm-format
```

In `vite.config.(js|ts)`:

```ts
import { defineConfig } from 'vite'
import elmPlugin from 'vite-plugin-elm'

export default defineConfig({
  plugins: [elmPlugin()]
})
```

Then you can import a `.elm` file and run it like:

```ts
import { Elm } from './Hello.elm'

// Mount "Hello" Browser.{element,document} on #root
Elm.Hello.init({
  node: document.getElementById('root'),
  flags: "Initial Message"
})
```

You can explore the [`/example`](/example) directory to experiment with an actual Vite project. Additionally, [this functional website](https://github.com/hmsk/hmsk.me) can serve as a helpful resource to learn how to use it effectively.

### TypeScript

Add the types of importing `.elm` files, e.g. in `src/vite-env.d.ts`:

```ts
/// <reference types="vite-plugin-elm/client" />
```

Or in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["vite/client", "vite-plugin-elm/client"]
  }
}
```

Elm's types don't reach JavaScript, so annotate what a port sends:

```ts
const app = Elm.Hello.init({ node: document.getElementById('root') })
app.ports.sendMessage.subscribe((message: string) => console.log(message))
```

In JavaScript checked by TypeScript (`checkJs`), annotate with JSDoc. Without it, the callback gets `unknown`, which can't be destructured:

```js
app.ports.passkeyOut.subscribe(
  /** @param {{ ceremony: 'create' | 'get', options: unknown }} value */
  async ({ ceremony, options }) => {
    // ...
  },
)
```

Programs and ports are looked up by their names, which the types can't know. So with [`noUncheckedIndexedAccess`](https://www.typescriptlang.org/tsconfig/#noUncheckedIndexedAccess), `Elm.Hello` and each of `app.ports` may be `undefined`, as that option is meant to tell. Assert that they are there with `!`, or with `?.` in JavaScript:

```ts
const app = Elm.Hello!.init({ node: document.getElementById('root') })
app.ports.sendMessage!.subscribe((message: string) => console.log(message))
```

```js
const app = Elm.Hello?.init({ node: document.getElementById('root') })
app?.ports.sendMessage?.subscribe(/** @param {string} message */ (message) => console.log(message))
```

### Supported versions

| vite-plugin-elm | Vite         | Elm              | Node.js                       |
| --------------- | ------------ | ---------------- | ----------------------------- |
| v4              | 6, 7 and 8   | 0.19.1 to 0.19.3 | `>=22.12.0`                   |
| v3              | 5 (6–8 work) | 0.19.1           | Same as the Vite version used |

For Vite 5, install v3: `npm i -D vite-plugin-elm@3`.

## Hot module replacement

On the dev server, editing an Elm file swaps in the new code and keeps the state of the running app. When the kept state may not fit the new code, e.g. `init` gives another state or command, or a port is added, the page reloads instead. After the reload, the console tells why. What every load and swap does, e.g. `Hot-swapping module: Main`, is logged at the debug level, which Chrome shows with "Verbose" in the log levels of its console.

An Elm file compiles again for a change of any module that it imports, of `elm.json`, and when an imported module is made or taken away, e.g. the file of a module that an `import` named before it was there.

A change inside a function is out of sight, as every function of the new code is a new one. The new code is swapped in, and the new command doesn't run until you reload the page:

```elm
-- Changing Time.now, the second Task of Task.map2
Task.map2 Tuple.pair Time.here Time.now

-- Changing what follows Task.andThen
Time.now |> Task.andThen (\_ -> Process.sleep 1000)
```

## Inspecting running apps

On the dev server, `window.__VITE_PLUGIN_ELM__` reads the model and the Msgs of the Elm apps on the page, for you in the browser console and for tests.

It can also help AI coding agents check what they built. Driving the page with a tool like Playwright, an agent can read the model rather than infer it from the DOM, wait for a state rather than a fixed time, see the order of Msgs, [wait for an edit to reach the page](#waiting-for-an-edit), and read compile errors as JSON from [a file](#report-of-compile-errors).

```js
const elm = window.__VITE_PLUGIN_ELM__

elm.apps()
// [{ id: 1, module: 'Main', file: '/src/Main.elm' }]

elm.model()
// { page: { $: 'Post', args: ['hello'] }, shown: 20, key: '<function>', ... }

elm.msgs()
// [{ seq: 1, time: 1797190685517, name: 'Tick', path: ['Tick'], msg: { $: 'Tick', args: [{ $: 'Posix', args: [1797190685517] }] } }, ...]
```

- `model(app?)` gives the current model. `app` is an `id` or a `module` from `apps()`, and can be left out while one app runs.
- `app` can also be an element that the app runs in, to pick one among those of a module, like one of several [custom elements](#custom-elements): `elm.model(document.querySelector('#second'))`. So can an element that the app renders, like a button you click. `apps(element)` lists the apps running in it. A selector that finds none gives null, which is an error that says so.
- `msgs(app?, { after? })` gives the latest 1000 Msgs of the app, oldest first. Pass the `seq` of one you have seen as `after` to get those that came later.
- `name` is the outermost variant of a Msg, and `path` goes on through the Msgs it wraps: `ClapMsg (GotMe (Err Unreachable))` has `ClapMsg` as `name` and `['ClapMsg', 'GotMe']` as `path`.
- Msgs that come all the time, like those of `Time.every` or `Browser.Events.onAnimationFrame`, push the others out of the 1000. Name them in [`devtools.ignoreMsgs`](#devtools-default-true) to leave them out of the record.
- With the [Elm debugger](#debug-default-true-on-the-dev-server-false-in-vite-build), these are the model and Msgs of your app, not of the debugger.

Elm's types aren't there at runtime, so `path` can't tell a variant wrapping a Msg (`ClapMsg Clap.Msg`) from one holding a custom type as data (`GotTheme Theme`). It follows a variant's argument while that is the only one and a custom type, other than `Maybe`, `Result` and `Time.Posix`. So:

- Data of a custom type is taken for a wrapped Msg: `GotTheme Dark` has `['GotTheme', 'Dark']`, and `UrlRequested (Browser.Internal url)` has `['UrlRequested', 'Internal']`.
- A Msg wrapped along with another argument isn't followed: `PageMsg pageId msg` has `['PageMsg']`.
- Neither is a wrapped Msg whose variant is named `Just`, `Nothing`, `Ok`, `Err` or `Posix`.

Values come as plain ones that JSON can hold:

| Elm                                     | Given as                                   |
| --------------------------------------- | ------------------------------------------ |
| Records                                 | Objects                                    |
| Custom types, `Maybe`, `Result`         | `{ $: 'Loaded', args: [...] }`             |
| `List`, `Array`, `Set`, tuples          | Arrays (`()` as `[]`)                      |
| `Dict`                                  | Arrays of `[key, value]`, in order of keys |
| `Char`                                  | Strings                                    |
| Functions, `Browser.Navigation.Key`     | `'<function>'`                             |
| `Json.Encode.Value`, `Cmd`, `Html`, ... | `'<internals>'`                            |

It needs the names that Elm drops with `--optimize`, so it's there only without [`optimize`](#optimize-default-debug-in-vite-build-false-on-the-dev-server). `vite build` outputs none of it, and the [`devtools`](#devtools-default-true) option turns it off.

In Playwright:

```ts
import type { Devtools } from 'vite-plugin-elm'

declare global {
  interface Window {
    __VITE_PLUGIN_ELM__: Devtools
  }
}

await page.getByRole('button', { name: 'Next' }).click()
await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.model<{ active: number }>().active === 300)
```

### Waiting for an edit

After a file is written, it takes a while until the page runs the new code, and checking the page before that checks the old code. `updates()` tells what the dev server has brought to the page, so there is something to wait for:

```js
elm.updates()
// [
//   { seq: 1, time: 1797190685517, kind: 'load', file: '/src/Main.elm', modified: 1797190650122.4 },
//   { seq: 2, time: 1797190701204, kind: 'swap', file: '/src/Main.elm', modified: 1797190700981.7 },
// ]
```

| `kind`   | What happened                                                 | Comes with                                             |
| -------- | ------------------------------------------------------------- | ------------------------------------------------------ |
| `load`   | An Elm module ran for the first time on the page              | `file`, `modified`                                     |
| `swap`   | A new version of the module took over, and the state was kept | `file`, `modified`                                     |
| `reload` | [HMR](#hot-module-replacement) reloaded the page              | `reason`, why it did                                   |
| `error`  | Compiling the module failed                                   | `file`, `modified`, `reason`, the message of the error |

- `updates({ after? })` gives the latest 100 since the page loaded, oldest first. Pass a `seq` as `after` to get those that came later.
- `seq` goes on through reloads of the tab. So take it before an edit, and wait for an update after it, whichever kind the edit brings:

```ts
const seq = await page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates().at(-1)?.seq ?? 0)
// ... write a file ...
await page.waitForFunction((seq) => (window.__VITE_PLUGIN_ELM__?.updates({ after: seq }).length ?? 0) > 0, seq)
const updates = await page.evaluate((seq) => window.__VITE_PLUGIN_ELM__.updates({ after: seq }), seq)
```

`modified` tells which edit an update has. It's when the newest of the Elm files that the module compiles with, or of their `elm.json`, was modified, as `mtimeMs` of `fs.stat` gives it. So to wait for an edit of yours, in a module that another one imports as well, wait for an update that isn't older than the file you wrote:

```ts
await writeFile('src/Clap.elm', source)
const { mtimeMs } = await stat('src/Clap.elm')
await page.waitForFunction(
  (mtimeMs) => window.__VITE_PLUGIN_ELM__?.updates().some(({ modified }) => (modified ?? 0) >= mtimeMs),
  mtimeMs,
)
```

- This holds when edits follow each other, where waiting with `seq` may end with the update of an earlier edit, a later one yet to reach the page.
- `modified` is read before compiling. A file edited while it compiles is compiled again, and the update of that has the edit.
- An update of another module on the page that was edited later ends this wait as well. Look at `file` where that can be.
- `?.` is there as `window.__VITE_PLUGIN_ELM__` is gone while the page reloads.
- A `reload` is told by the page after the reload, before its `load`s, so that waiting doesn't end right before the page goes away. A reload by Vite itself, e.g. for a JavaScript file that no module accepts, has no `reload`, and its `load`s follow the `seq` all the same.
- A `swap` is told for every new version of a module, also while none of its apps run. A file that several modules on the page compile with brings one for each.
- An `error` is a failure of compiling Elm, which the plugin tells with the `file` of the module. Other errors of the dev server, e.g. of a broken JavaScript or CSS file, aren't noted. The whole of a compile error is in [the report](#report-of-compile-errors).
- When compiling fails as a page first loads, no Elm module runs, so `window.__VITE_PLUGIN_ELM__` isn't there, nothing is noted, and waiting times out. [The report](#report-of-compile-errors) has the error. Once it compiles, the page reloads and starts over with its `load`s.

### Report of compile errors

While compiling fails, `elm-stuff/vite-plugin-elm/report.json` next to `elm.json` has the errors, both on the dev server and in `vite build`. Each has what `elm make --report=json` gave (`report`, or `null` for failures outside of `elm make`), the message as the Elm CLI prints it (`message`), and the compiled main files (`targets`). The file goes away once everything compiles.

```json
{
  "errors": [
    {
      "targets": ["src/Main.elm"],
      "message": "-- TYPE MISMATCH ---------------------------------------------------- src/Main.elm\n\n...",
      "report": { "type": "compile-errors", "errors": [{ "path": "/.../src/Main.elm", "name": "Main", "problems": [...] }] }
    }
  ]
}
```

With no report, either everything compiled or nothing has compiled yet: the dev server compiles a module only when a page asks for it. To have it compile with no page, ask for the module yourself, with `?import` as a page does. The dev server answers 200 when it compiles and 500 when it fails, and the report follows:

```sh
curl -s -o /dev/null -w '%{http_code}\n' 'http://localhost:5173/src/Main.elm?import'
```

This takes its turn among the compilations of the dev server, while an `elm make` of your own can run into them on the same `elm-stuff`.

The dev server knows of an edit once its file watcher tells of it, so a request right after writing a file can answer for the code from before. Give it a moment, and longer where the watcher polls.

## Options

### `debug` (Default: `true` on the dev server, `false` in `vite build`)

You can control the debug mode of Elm, which toggles the Elm Debugger, by providing a boolean value.

![image](https://user-images.githubusercontent.com/85887/120060168-fd7d8600-c00a-11eb-86cd-4125fe06dc59.png)

```ts
elmPlugin({ debug: false })
```

When set to `false`, it disables debug mode in both development and production. Conversely, setting it to `true` enables debug mode even in production. It's important to note that **when the production build has debug mode enabled, Elm's compiler optimizations do not take place**.

The defaults follow Vite's command, not `NODE_ENV`. To build with the debugger in a mode of your own, decide it in your config:

```ts
export default defineConfig(({ mode }) => ({
  plugins: [elmPlugin({ debug: mode === 'staging' })],
}))
```

### `optimize` (Default: `!debug` in `vite build`, `false` on the dev server)

You can control build optimization by providing a boolean value, which can be useful for using [`Debug`](https://package.elm-lang.org/packages/elm/core/latest/Debug) functions in your Elm code.

```ts
elmPlugin({ debug: false, optimize: false })
```

When set to `true`, it optimizes the build and prohibits the usage of Debug Elm functions. If you specify the optimize attribute, you must indicate whether debugging is needed. This is because you might want to have debug traces for the purpose of observing all actions, not necessarily for debugging specific issues.

### `devtools` (Default: `true`)

[`window.__VITE_PLUGIN_ELM__`](#inspecting-running-apps) on the dev server, and [the report of compile errors](#report-of-compile-errors) in a file. Neither reaches what `vite build` outputs. To turn them off:

```ts
elmPlugin({ devtools: false })
```

An object keeps them on, and sets what `msgs()` records. `ignoreMsgs` takes the Msgs to leave out, which neither take a `seq` nor count toward the latest 1000. Give the name of a variant, or the [`path`](#inspecting-running-apps) of a wrapped one joined with dots. Both count from the outermost variant and cover the Msgs wrapped in it, so `Tick` doesn't cover `ClapMsg.Tick`, and `ClapMsg` covers every Msg of `Clap`:

```ts
elmPlugin({ devtools: { ignoreMsgs: ['Tick', 'GotLayout', 'ClapMsg.Tick'] } })
```

They still reach `update`, so `model()` shows what they did.

### `pathToElm`

The `elm` binary to run, as a path or a command name. It can be another CLI as long as it works like `elm make` including `--report=json`. A relative path is resolved from the directory having `elm.json`.

```ts
elmPlugin({ pathToElm: './bin/elm' })
```

### `postprocess`

A function to transform the compiled JavaScript, for example to optimize it further with [elm-optimize-level-2](https://github.com/mdgriffith/elm-optimize-level-2). It receives the output of `elm make` and returns JavaScript of the same shape, before the plugin turns it into an ES module.

```ts
import { transform } from 'elm-optimize-level-2'

elmPlugin({
  // The second argument enables `--optimize-speed`
  postprocess: (compiled) => transform(compiled, true),
})
```

It runs on the dev server too, so you may want to set it only for production builds like [`/example/vite.config.ts`](/example/vite.config.ts) does. [Static assets handling](#static-assets-handling) and [combining multiple main files](#combine-multiple-main-files-experimental) work with elm-optimize-level-2.

### `compiler`

You can replace `elm make` with your own function. `compile` receives the paths of the main `.elm` files and returns the compiled JavaScript as the Elm compiler outputs it (not as an ES module).

```ts
elmPlugin({
  compiler: {
    compile: async (targets: string[]) => compileSomehow(targets),
  },
})
```

When `compiler` is given, `debug`, `optimize` and `pathToElm` are ignored, and [`postprocess`](#postprocess) runs on its output. To use elm-optimize-level-2, prefer `postprocess`: its `run` function compiles only the first of the given files, so [combining multiple main files](#combine-multiple-main-files-experimental) doesn't work with it.

## Static Assets Handling

This plugin supports importing assets by using a specific tag `[VITE_PLUGIN_ELM_ASSET:<path to asset>]` to leverage [Vite's asset handling](https://vitejs.dev/guide/assets.html#importing-asset-as-ur). When your Elm code contains a tag, this plugin replaces that string with the imported asset. It's important to note that the string should be a standalone string without any concatenation.

```elm
Html.img [ Html.Attributes.src "[VITE_PLUGIN_ELM_ASSET:/assets/logo.jpg]" ] []
```

### Helper package

We can simplify the tagging process by using the Elm package `elm-vite-plugin-helper`:

```sh
elm install hmsk/elm-vite-plugin-helper
```

```elm
import VitePluginHelper

Html.img [ Html.Attributes.src <| VitePluginHelper.asset "/assets/logo.png?inline" ] []
```

`VitePluginHelper.asset` takes only a string literal as well. Vite resolves assets at build time, so a path built from variables or `++` stops the compilation with an error.

## Custom elements

Import an Elm file with `?element` to get the class of a [custom element](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements) running its program, and define it with a name:

```ts
import Counter from './Counter.elm?element'

customElements.define('elm-counter', Counter)
```

```html
<elm-counter label="Apples" count="3"></elm-counter>
```

Use `Browser.element`, `Browser.sandbox` or `Html` as `main`, since `Browser.document` and `Browser.application` take over the whole page. On the dev server, HMR swaps the programs of the elements, as with `init`. With [`?with=`](#combine-multiple-main-files-experimental), put `element` last: `./Counter.elm?with=./Another.elm&element` gives the element of `Counter.elm`.

For TypeScript, [`vite-plugin-elm/client`](#typescript) types the class. Tell TypeScript the name and the events as well:

```ts
declare global {
  interface HTMLElementTagNameMap {
    'elm-counter': Counter
  }
  interface HTMLElementEventMap {
    countChanged: CustomEvent<number>
  }
}
```

### Attributes

When an element connects, it runs the program with its attributes as flags, e.g. `{ "label": "Apples", "count": "3" }`. Names with dashes turn into camelCase: `max-count` is `maxCount`. Missing attributes are left out, so decode the flags from a `Json.Decode.Value` to handle that, or declare the attributes in a [subclass](#subclasses) and take each as a `Maybe String`.

The element sends later changes of attributes to the port `attributeChanged`, if the program has it, with the names in camelCase and `Nothing` for a removed attribute:

```elm
port attributeChanged : ({ name : String, value : Maybe String } -> msg) -> Sub msg
```

Attributes are strings, as the browser has them. The plugin doesn't guess what `"3"` or `""` means, so decode them in Elm, or give init other values by overriding `flags` in a subclass:

```ts
customElements.define(
  'typed-counter',
  class extends Counter {
    flags() {
      return {
        ...this.props,
        label: this.getAttribute('label') ?? 'Count',
        count: Number(this.getAttribute('count') ?? 0),
        disabled: this.hasAttribute('disabled'),
      }
    }
  },
)
```

An overriding `flags` leaves out props unless it takes `this.props`, as above. Later changes still come to `attributeChanged` as strings.

### Props

Values other than strings, like numbers, lists or records, go through `props` of the element, which frameworks set as a property, e.g. `<elm-counter .props=${{ step: 5 }}>` in Lit. Until the element connects, the fields of props join the flags, winning over attributes of the same names. After that, the element sends what's set to the port `propsChanged`, if the program has it:

```ts
const counter = document.createElement('elm-counter')
counter.props = { step: 5 } // In the flags: { "step": 5 }
document.body.append(counter)
counter.props = { step: 10 } // To the port
```

```elm
port propsChanged : (Json.Decode.Value -> msg) -> Sub msg
```

Don't declare `props` as a field in a subclass. A field hides what the element does when props are set, and TypeScript rejects it.

### Events

What the program sends through any other port, the element dispatches as a `CustomEvent` of the same name with what's sent as `detail`. It bubbles, out of shadow roots the element is in as well. Name ports apart from events of the browser like `click` or `change`, which listeners would take for those:

```elm
port countChanged : Int -> Cmd msg
```

```ts
document.querySelector('elm-counter')?.addEventListener('countChanged', (event) => console.log(event.detail))
```

To send to other ports, use `ports` of the element once it has connected: `element.ports?.somePort?.send(value)`.

### In Vue and React

Define the element before the framework renders it, so the framework sees `props` on the element and sets it as a property. In Vue, tell the compiler the element isn't a Vue component:

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('elm-') } } })
```

```vue
<elm-counter label="Vue" :props="{ step }" @countChanged="(event) => (counted = event.detail)"></elm-counter>
```

React 19 listens to the event named as what follows `on`, so write `oncountChanged` for `countChanged`:

```jsx
<elm-counter label="React" props={{ step }} oncountChanged={(event) => setCounted(event.detail)} />
```

Written inline as above, `props` is a new object on every render, which the element sends to `propsChanged` each time. Keep the object in state or memoize it if that matters. [`/example`](/example) has both, in `custom-elements-vue.html` and `custom-elements-react.html`.

### Subclasses

A subclass changes what the element passes and where the program renders:

```ts
customElements.define(
  'shadow-counter',
  class extends Counter {
    // Only these attributes, each of them in the flags, `null` when missing
    static observedAttributes = ['label', 'count']

    // Where the program renders. By default, it's the element itself
    createRenderRoot() {
      return this.attachShadow({ mode: 'open' })
    }

    // What init gets, instead of the attributes and props
    flags() {
      return { label: this.getAttribute('label') ?? 'Count' }
    }
  },
)
```

A class can be defined only once, so define a subclass, even an empty one, to use the same program under another name. A subclass overriding `connectedCallback`, `disconnectedCallback` or `attributeChangedCallback` has to call `super`'s.

### Shadow DOM

A shadow root keeps the styles of the page out, so bring the styles in. Vite gives a CSS file as a string with `?inline`:

```ts
import css from './counter.css?inline'

const sheet = new CSSStyleSheet()
sheet.replaceSync(css)

customElements.define(
  'shadow-counter',
  class extends Counter {
    createRenderRoot() {
      const root = this.attachShadow({ mode: 'open' })
      root.adoptedStyleSheets = [sheet]
      return root
    }
  },
)
```

`Browser.Dom.focus`, `blur`, `getElement`, `getViewportOf` and `setViewportOf` find elements by id in the document, which doesn't look into shadow roots. In a shadow root, they fail with `NotFound`. Render into the element itself if the program needs them. Then, elements on a page share ids, so give each element's ids something of its own, like an attribute, or they find the first element's.

### Leaving the page

Elm can't stop a running program, so a program keeps running after its element is removed. The element tells the program through the port `connectedChanged`, if the program has it: `False` when the element leaves the page, and `True` when it comes back. Meanwhile, the element holds changes of attributes and props, and sends them after `True`. An element moved in the page keeps its program, and isn't told.

```elm
port connectedChanged : (Bool -> msg) -> Sub msg


subscriptions model =
    if model.connected then
        Sub.batch [ Time.every 1000 Tick, connectedChanged ConnectedChanged ]

    else
        connectedChanged ConnectedChanged
```

A program with no subscriptions but this, and no task running, waits for nothing else, so the browser can free it with the element in a build. On the dev server, HMR and devtools keep hold of the programs they know.

## Combine multiple main files (Experimental)

By passing importing paths via the `with` URL-ish parameter(s), the plugin compiles multiple main files in a single compilation process. This results in a single Elm export that contains multiple properties, each corresponding to a given main file. This feature helps reduce the bundle size when compared to importing each file separately because common modules and Elm core code are not repeated.

```ts
// `Elm.App` and `Elm.Another`, both can work as like importing individually.
import { Elm } from './App.elm?with=./Another.elm'

Elm.App.init({
  node: document.getElementById('rootForApp'),
})
Elm.Another.init({
  node: document.getElementById('rootForAnother'),
})
```

For 3+ main files:

```ts
import { Elm } from './App.elm?with=./Another.elm&with=./YetAnother.elm'
```

## Web Workers

[`Platform.worker`](https://package.elm-lang.org/packages/elm/core/latest/Platform#worker) programs work both on the main thread and in [Web Workers](https://vitejs.dev/guide/features.html#web-workers). Vite builds Web Workers with their own list of plugins, so add the plugin to `worker.plugins` as well:

```ts
export default defineConfig({
  plugins: [elmPlugin()],
  worker: {
    format: 'es',
    plugins: () => [elmPlugin()],
  },
})
```

## Migrating from v3

- Use Vite 6, 7 or 8, and Node.js 22.12 or later. Node.js 20 reached its end of life in April 2026, so v4 doesn't support it even though Vite 6–8 do.
- Install `elm` in your project, or have it in `PATH`. The plugin no longer depends on [node-elm-compiler](https://github.com/rtfeldman/node-elm-compiler) and runs `elm` by itself.
- `nodeElmCompilerOptions` is removed. Replace `nodeElmCompilerOptions.pathToElm` with [`pathToElm`](#pathtoelm). The other options of node-elm-compiler have no replacement.
- `debug` and `optimize` default by Vite's command (`vite build` or the dev server) instead of `NODE_ENV`. `NODE_ENV=development vite build` makes an optimized build now; set [`debug`](#debug-default-true-on-the-dev-server-false-in-vite-build) to build with the debugger.
- Compile errors are reported in the format of the Elm CLI, with colors in the terminal, and point at the file and line on Vite's overlay.
- If you use elm-optimize-level-2 through `compiler`, move to [`postprocess`](#postprocess) to keep static assets and combined main files working.

## Acknowledgement

- [klazuka/elm-hot](https://github.com/klazuka/elm-hot) for a helpful referrence of the HMR implementation
- [ChristophP/elm-esm](https://github.com/ChristophP/elm-esm/issues/2) for publishing IIFE -> ESM logic, which this plugin used until v3

## License

[MIT](/LICENSE)
