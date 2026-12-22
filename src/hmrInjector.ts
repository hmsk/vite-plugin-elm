import { installDevtools, toReadable, type DevtoolsOptions } from './devtools.js'

const injectElmHot = (
  compiledESM: string,
  dependencies: string[],
  devtools: DevtoolsOptions | false,
  modified: number | undefined,
): string => `
${compiledESM}

/* This HMR code is heavily basing on elm-hot by Keith Lazuka which is published under the MIT License
 * https://github.com/klazuka/elm-hot
 * https://github.com/klazuka/elm-hot/blob/master/LICENSE.txt
*/
if (import.meta.hot) {
  let elmVersion
  if (typeof elm$core$Maybe$Just !== 'undefined') {
    elmVersion = '0.19.0'
  } else if (typeof $elm$core$Maybe$Just !== 'undefined') {
    elmVersion = '0.19.1'
  } else {
    throw new Error("Could not determine Elm version")
  }

  const elmSymbol = (symbol) => {
    try {
      switch (elmVersion) {
        case '0.19.0':
          return eval(symbol);
        case '0.19.1':
          return eval('$' + symbol);
        default:
          throw new Error('Cannot resolve ' + symbol + '. Elm version unknown!')
      }
    } catch (e) {
      if (e instanceof ReferenceError) {
        return undefined;
      } else {
        throw e;
      }
    }
  }

  // Without --optimize, Elm keeps the names of variants, which the devtools need to show values
  const devtools = ${
    devtools
      ? `typeof _Utils_Tuple2 !== 'undefined' && _Utils_Tuple2(0, 0).$ === '#2'
    ? (${installDevtools})(globalThis, ${toReadable}, ${JSON.stringify(devtools)})
    : null`
      : 'null'
  }
  const moduleFile = decodeURIComponent(new URL(import.meta.url).pathname)
  // When the newest of the files this was compiled with was modified
  const modified = ${modified === undefined ? 'undefined' : JSON.stringify(modified)}

  const instances = import.meta.hot.data ? import.meta.hot.data.instances || {} : {}
  let uid = import.meta.hot.data ? import.meta.hot.data.uid || 0 : 0
  // The \`Elm\` of earlier versions, which JavaScript importing this module still holds
  const staleNamespaces = import.meta.hot.data ? import.meta.hot.data.staleNamespaces || [] : []

  // What every load and swap does goes to console.debug, which browsers hide by default, as Vite's own does.
  // Then what's left in the console is what differs: why the page reloads, a removed port or module, and errors

  // Why HMR reloads the page, kept to tell after the reload, as the console is cleared by then
  const reloadReasonKey = "vite-plugin-elm:reload-reason"
  let reloadReason = null

  if (Object.keys(instances).length === 0) {
    console.debug("[vite-plugin-elm] HMR enabled")
    const reason = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(reloadReasonKey) : null
    if (reason !== null) {
      sessionStorage.removeItem(reloadReasonKey)
      console.info("[vite-plugin-elm] Reloaded the page: " + reason)
      if (devtools) devtools.note({ kind: 'reload', reason })
    }
  }

  const cancellers = []
  let initializingInstance = null
  let swappingInstance = null

  import.meta.hot.accept()${
    dependencies.length > 0
      ? `
  import.meta.hot.accept(${JSON.stringify(dependencies)}, () => { console.debug("[vite-plugin-elm] Dependency is updated") })`
      : ''
  }

  const reloadPage = (reason) => {
    console.log("[vite-plugin-elm] " + reason + ". Refreshes page")
    reloadReason = reason
    import.meta.hot.invalidate(reason)
  }

  // Vite reloads the page unless a module importing this one accepts the update
  import.meta.hot.on('vite:beforeFullReload', () => {
    if (reloadReason !== null && typeof sessionStorage !== 'undefined') sessionStorage.setItem(reloadReasonKey, reloadReason)
  })

  // The plugin tells when compiling fails, as Vite's own event of an error doesn't tell whose it is.
  // Every Elm module on the page gets the event, which the devtools note once
  import.meta.hot.on('vite-plugin-elm:error', (error) => {
    if (devtools) devtools.note({ kind: 'error', file: error.file, reason: error.message, modified: error.modified }, error)
  })

  import.meta.hot.on('hot-update-dependents', (data) => {
    console.debug("[vite-plugin-elm] Request to hot update dependents: " + data.join(", "))
  })

  import.meta.hot.dispose((data) => {
    data.instances = instances
    data.uid = uid
    data.staleNamespaces = [...staleNamespaces, Elm]

    // Vite disposes before the next version is compiled, which may fail, so keep running until that one takes over
    data.deactivate = () => {
      _Scheduler_binding = () => _Scheduler_fail(new Error("[vite-plugin-elm] Inactive Elm instance."))

      if (cancellers.length) {
        console.debug("[vite-plugin-elm] Killing " + cancellers.length + " running processes...")
        try {
          cancellers.forEach((cancel) => { cancel() })
        } catch (e) {
          console.warn("[vite-plugin-elm] Kill process error: ", e.message)
        }
      }
    }
  })

  const getId = () => ++uid

  const findPublicModules = (parent, path) => {
    let modules = []
    Object.keys(parent).forEach((key) => {
      const child = parent[key]
      const currentPath = path ? path + '.' + key : key
      if ('init' in child) {
        modules.push({ path: currentPath, module: child })
      } else {
        modules = [ ...modules, ...findPublicModules(child, currentPath) ]
      }
    })
    return modules
  }

  const registerInstance = (domNode, flags, path, portSubscribes, portSends) => {
    const id = getId()
    const instance = {
      id, path, domNode, flags, portSubscribes, portSends,
      portNames: [],
      // How the program builds its view, which differs between kinds of programs. None for Html as main
      program: null,
      // What Browser.application listens to URL changes with
      urlListeners: [],
      lastState: null,
      // What init gave at first, to tell whether init has changed on swapping
      initResult: null,
      // The URL Browser.application started with, which its init is given again on swapping
      initialHref: typeof location !== 'undefined' ? location.href : null,
      isWorker: false
    }
    if (devtools) devtools.add(instance, { module: path, file: moduleFile, model: () => latestAppModel(instance.lastState), node: () => instance.domNode })
    return instances[id] = instance
  }

  // Browser.application listens to URL changes on window with its Browser.Navigation.Key, which a swap replaces in the
  // model only if the model keeps it. So note the listeners while init runs, to remove them on swapping
  const noteUrlListeners = (instance, init) => {
    if (typeof window === 'undefined') return init()

    const ownAddEventListener = Object.prototype.hasOwnProperty.call(window, 'addEventListener')
    const addEventListener = window.addEventListener
    window.addEventListener = function (type, listener, options) {
      if (type === 'popstate' || type === 'hashchange') instance.urlListeners.push([type, listener])
      return addEventListener.call(this, type, listener, options)
    }
    try {
      return init()
    } finally {
      if (ownAddEventListener) {
        window.addEventListener = addEventListener
      } else {
        delete window.addEventListener
      }
    }
  }

  const removeUrlListeners = (instance) => {
    instance.urlListeners.forEach(([type, listener]) => window.removeEventListener(type, listener))
    instance.urlListeners = []
  }

  const isApplication = () => typeof elmSymbol("elm$browser$Browser$application") !== 'undefined'
  const isFullscreenApp = () => isApplication() || typeof elmSymbol("elm$browser$Browser$document") !== 'undefined'

  // Runs init as of the URL the app started with, so navigating within the app doesn't look like a change of init
  const initWithInitialUrl = (init, args, href) => {
    const fromString = elmSymbol("elm$url$Url$fromString")
    const url = href && fromString ? fromString(href) : null
    if (!isApplication() || !url || (url.$ !== 'Just' && url.$ !== 0)) return init(args)

    const getUrl = _Browser_getUrl
    _Browser_getUrl = () => url.a
    try {
      return init(args)
    } finally {
      _Browser_getUrl = getUrl
    }
  }

  const wrapDomNode = (node) => {
    const dummyNode = document.createElement("div")
    dummyNode.setAttribute("data-elm-hot", "true")
    dummyNode.style.height = "inherit"
    const parentNode = node.parentNode
    parentNode.replaceChild(dummyNode, node)
    dummyNode.appendChild(node)
    return dummyNode
  }

  const wrapPublicModule = (path, module) => {
    const originalInit = module.init
    if (originalInit) {
      module.init = (args) => {
        let elm
        const portSubscribes = {}
        const portSends = {}
        let domNode = null
        let flags = undefined
        if (typeof args !== 'undefined') {
          if (args['node'] && !isFullscreenApp()) domNode = wrapDomNode(args['node'])
          flags = args['flags']
        }
        // There is no document in a Web Worker
        if (domNode === null && typeof document !== 'undefined') domNode = document.body
        initializingInstance = registerInstance(domNode, flags, path, portSubscribes, portSends)
        elm = noteUrlListeners(initializingInstance, () => originalInit(args))
        initializingInstance.portNames = Object.keys(elm.ports || {})
        // Platform.worker owns no DOM, so leave the page as it is on swapping
        if (initializingInstance.isWorker) initializingInstance.domNode = null
        wrapPorts(elm, portSubscribes, portSends)
        initializingInstance = null
        return elm
      }
    } else {
      console.error("Could not find a public module to wrap at path " + path)
    }
  }

  const swap = (Elm, instance) => {
    console.debug("[vite-plugin-elm] Hot-swapping module:", instance.path)
    swappingInstance = instance

    const containerNode = instance.domNode
    while (containerNode && containerNode.lastChild) {
      containerNode.removeChild(containerNode.lastChild)
    }

    const m = getAt(instance.path.split('.'), Elm)
    if (m) {
      const args = { flags: instance.flags }
      if (!containerNode || containerNode === document.body) {
        // worker or fullscreen
      } else {
        const nodeForEmbed = document.createElement("div")
        containerNode.appendChild(nodeForEmbed)
        args.node = nodeForEmbed
      }
      removeUrlListeners(instance)
      instance.swappedProgram = null
      let elm
      try {
        elm = noteUrlListeners(instance, () => m.init(args))
      } catch (e) {
        // Nothing is left on the page, as the DOM is cleared and the old instance is stopped
        console.error("[vite-plugin-elm] Hot-swapping " + instance.path + " failed", e)
        reloadPage("Hot-swapping " + instance.path + " failed: " + e.message)
        swappingInstance = null
        return
      }

      if (instance.swappedProgram !== instance.program) {
        reloadPage("The kind of program of " + instance.path + " has changed")
        swappingInstance = null
        return
      }

      // JavaScript has subscribed to or sent to ports only as of the page load
      const portNames = Object.keys(elm.ports || {})
      const addedPorts = portNames.filter((name) => !instance.portNames.includes(name))
      instance.portNames = portNames
      if (addedPorts.length > 0) {
        reloadPage("Ports are added to " + instance.path + ": " + addedPorts.join(", "))
        swappingInstance = null
        return
      }

      Object.keys(instance.portSubscribes).forEach((portName) => {
        if (portName in elm.ports && 'subscribe' in elm.ports[portName]) {
          const handlers = instance.portSubscribes[portName]
          if (!handlers.length) return
          console.debug("[vite-plugin-elm] Reconnect", handlers.length + " handler(s) to port '" + portName + "' (" + instance.path + ").")
          handlers.forEach(elm.ports[portName].subscribe)
        } else {
          delete instance.portSubscribes[portName]
          console.log("[vite-plugin-elm] Port was removed:", portName)
        }
      })

      Object.keys(instance.portSends).forEach((portName) => {
        if (portName in elm.ports && 'send' in elm.ports[portName]) {
          console.debug("[vite-plugin-elm] Replace old port send with the new send")
          instance.portSends[portName] = elm.ports[portName].send
        } else {
          delete instance.portSends[portName]
          console.log("[vite-plugin-elm] Port was removed:", portName)
        }
      })
    } else {
      console.log("[vite-plugin-elm] Module was removed:", instance.path)
    }
    swappingInstance = null
  }

  const wrapPorts = (elm, portSubscribes, portSends) => {
    const portNames = Object.keys(elm.ports || {})
    if (portNames.length) {
      portNames
        .filter(name => "subscribe" in elm.ports[name])
        .forEach((portName) => {
          const port = elm.ports[portName]
          const subscribe = port.subscribe
          const unsubscribe = port.unsubscribe
          elm.ports[portName] = Object.assign(port, {
            subscribe: (handler) => {
              console.debug("[vite-plugin-elm] ports.", portName + ".subscribe called")
              if (!portSubscribes[portName]) {
                portSubscribes[portName] = [handler]
              } else {
                portSubscribes[portName].push(handler)
              }
              return subscribe.call(port, handler)
            },
            unsubscribe: (handler) => {
              console.debug("[vite-plugin-elm] ports.", portName + ".unsubscribe called.")
              const list = portSubscribes[portName]
              if (list && list.indexOf(handler) !== -1) {
                list.splice(list.lastIndexOf(handler), 1)
              } else {
                console.warn("[vite-plugin-elm] ports.", portName + ".unsubscribe: handler not subscribed")
              }
              return unsubscribe.call(port, handler)
            }
          })
        })

    portNames
      .filter(name => "send" in elm.ports[name])
      .forEach((portName) => {
        const port = elm.ports[portName]
        portSends[portName] = port.send
        elm.ports[portName] = Object.assign(port, {
          send: (val) => {
            // A swap removes the ports the new code doesn't use
            if (!portSends[portName]) return console.warn("[vite-plugin-elm] ports." + portName + ".send: the port was removed")
            return portSends[portName].call(port, val)
          }
        })
      })
    }

    return portSubscribes
  }

  const isDebuggerModel = (model) => model && (model.hasOwnProperty("expando") || model.hasOwnProperty("expandoModel")) && model.hasOwnProperty("state")
  // The model of the app in what init gives, which the debugger wraps as running
  const appModel = (model) => isDebuggerModel(model) ? model.state.a : model
  // The debugger keeps the latest model of the app whether it's running or paused
  const latestAppModel = (model) => isDebuggerModel(model) ? (model.state.$ === 'Running' ? model.state.a : model.state.c) : model

  // Elm's equality, except that every function equals any other, as the new code has its own. Without recursion,
  // since a list nests as deep as it is long
  const equalIgnoringFunctions = (x, y) => {
    const pairs = [[x, y]]
    const compared = new Map()
    while (pairs.length > 0) {
      const [a, b] = pairs.pop()
      if (a === b || (typeof a === "function" && typeof b === "function") || (a !== a && b !== b)) continue
      if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
      if (compared.get(a) === b) continue
      compared.set(a, b)

      const keys = Object.keys(a)
      if (keys.length !== Object.keys(b).length) return false
      for (const key of keys) {
        // A binding Task, e.g. Time.now, gets its kill handle in c once the scheduler runs it, as the kept command of
        // init has. Without --optimize, nothing else tagged 2 has a function in b and a c
        if (key === "c" && a.$ === 2 && typeof a.b === "function") continue
        if (!Object.prototype.hasOwnProperty.call(b, key)) return false
        pairs.push([a[key], b[key]])
      }
    }
    return true
  }

  const findNavKey = (rootModel) => {
    const queue = []
    if (isDebuggerModel(rootModel)) {
      queue.push({ value: rootModel['state'], keypath: ['state'] })
    } else {
      queue.push({ value: rootModel, keypath: [] })
    }

    while (queue.length !== 0) {
      const item = queue.shift()
      if (typeof item.value === "undefined" || item.value === null) continue
      if (item.value.hasOwnProperty("elm-hot-nav-key")) return item
      if (typeof item.value !== "object") continue

      for (const propName in item.value) {
        if (!item.value.hasOwnProperty(propName)) continue
        const newKeypath = item.keypath.slice()
        newKeypath.push(propName)
        queue.push({ value: item.value[propName], keypath: newKeypath })
      }
    }
    return null
  }

  const getAt = (keyPath, obj) => keyPath.reduce((xs, x) => (xs && xs[x]) ? xs[x] : null, obj)

  const initialize = _Platform_initialize
  _Platform_initialize = (flagDecoder, args, init, update, subscriptions, stepperBuilder) => {
    const instance = initializingInstance || swappingInstance
    // _Platform_worker passes \`function() { return function() {} }\` while every
    // Browser program passes \`function(sendToApp, initialModel)\`
    if (instance) instance.isWorker = stepperBuilder.length === 0
    const program = String(stepperBuilder)
    if (initializingInstance) {
      initializingInstance.program = program
    } else if (swappingInstance) {
      swappingInstance.swappedProgram = program
    }

    const hookedInit = (args) => {
      const initialStateTuple = swappingInstance ? initWithInitialUrl(init, args, swappingInstance.initialHref) : init(args)
      if (swappingInstance) {
        let oldModel = swappingInstance.lastState
        const newModel = initialStateTuple.a

        // Another kind of program, which the swap reloads the page for, may not take the kept state
        if (program !== swappingInstance.program) {
          initialStateTuple.b = elmSymbol("elm$core$Platform$Cmd$none")
          return initialStateTuple
        }

        const initResult = swappingInstance.initResult
        if (!equalIgnoringFunctions(appModel(newModel), initResult.model) || !equalIgnoringFunctions(initialStateTuple.b, initResult.cmd)) {
          reloadPage("Initial state or command of " + swappingInstance.path + " seems to be updated")
          // Until the page reloads, show what the new init gives rather than the kept state, which may not fit the new code
          initialStateTuple.b = elmSymbol("elm$core$Platform$Cmd$none")
          return initialStateTuple
        }

        if (isApplication()) {
          const oldKeyLoc = findNavKey(oldModel)
          const newKeyLoc = findNavKey(newModel)
          let error = null
          if (oldKeyLoc === null && newKeyLoc === null) {
            // The app keeps no Browser.Navigation.Key, so there is none to replace
          } else if (newKeyLoc === null) {
            error = "could not find Browser.Navigation.Key in the new app model"
          } else if (oldKeyLoc === null) {
            error = "could not find Browser.Navigation.Key in the old app model"
          } else if (newKeyLoc.keypath.toString() !== oldKeyLoc.keypath.toString()) {
            error = "the location of the Browser.Navigation.Key in the model has changed.";
          } else {
            const parentKeyPath = oldKeyLoc.keypath.slice(0, -1)
            const lastSegment = oldKeyLoc.keypath.slice(-1)[0]
            const oldParent = getAt(parentKeyPath, oldModel)
            oldParent[lastSegment] = newKeyLoc.value
          }

          if (error !== null) {
            console.error("[vite-plugin-elm] Hot-swapping", instance.path + " not possible: " + error)
            oldModel = newModel
          }
        }
        initialStateTuple.a = oldModel
        initialStateTuple.b = elmSymbol("elm$core$Platform$Cmd$none")
      } else {
        initializingInstance.lastState = initialStateTuple.a
        initializingInstance.initResult = { model: appModel(initialStateTuple.a), cmd: initialStateTuple.b }
      }

      return initialStateTuple
    }

    const hookedStepperBuilder = (sendToApp, model) => {
      const result = stepperBuilder(sendToApp, model)

      return (nextModel, isSync) => {
        if (instance) instance.lastState = nextModel
        return result(nextModel, isSync)
      }
    }

    // Notes each Msg for the devtools. The debugger wraps those of the app in its UserMsg, and has its own too
    const notedUpdate = devtools && instance
      ? F2((msg, model) => {
        if (!isDebuggerModel(model)) {
          devtools.record(instance, msg)
        } else if (msg.$ === 'UserMsg') {
          devtools.record(instance, msg.a)
        }
        return A2(update, msg, model)
      })
      : update

    return initialize(flagDecoder, args, hookedInit, notedUpdate, subscriptions, hookedStepperBuilder)
  }

  const originalBinding = _Scheduler_binding
  _Scheduler_binding = (originalCallback) => originalBinding(function () {
    const cancel = originalCallback.apply(this, arguments)
    if (cancel) {
      cancellers.push(cancel)
      return () => {
        cancellers.splice(cancellers.indexOf(cancel), 1)
        return cancel()
      }
    }
  })

  const swapInstances = (Elm) => {
    const deactivatePrevious = import.meta.hot.data && import.meta.hot.data.deactivate
    if (deactivatePrevious) {
      delete import.meta.hot.data.deactivate
      deactivatePrevious()
    }

    const removedInstances = []
    Object.entries(instances).forEach(([id, instance]) => {
      if (instance.domNode === null || instance.domNode.parentNode) {
        swap(Elm, instance)
      } else {
        removedInstances.push(id)
      }
    })

    removedInstances.forEach((id) => {
      if (devtools) devtools.remove(instances[id])
      delete instances[id]
    })

    findPublicModules(Elm).forEach((m) => {
      wrapPublicModule(m.path, m.module)
      // Programs started later through an earlier \`Elm\`, e.g. by a custom element connecting, run this version
      staleNamespaces.forEach((namespace) => {
        const stale = getAt(m.path.split('.'), namespace)
        if (stale) stale.init = m.module.init
      })
    })
  }

  swapInstances(Elm)

  if (devtools) {
    // A version that ran on the page before has left its instances on disposing, even with none running
    if (!(import.meta.hot.data && import.meta.hot.data.instances)) {
      devtools.note({ kind: 'load', file: moduleFile, modified })
    } else if (reloadReason === null) {
      // A swap that asks for a reload is told as the reload, by the page that follows
      devtools.note({ kind: 'swap', file: moduleFile, modified })
    }
  }
}
`

// https://github.com/klazuka/elm-hot/blob/master/src/inject.js#L16
const hotFixForElmHotNavKey = (esm: string): string => {
  const hotFixForMissingKey = 'function() { key.a(onUrlChange(_Browser_getUrl())); };'
  return esm.includes('elm$browser$Browser$application')
    ? esm.replace(hotFixForMissingKey, `${hotFixForMissingKey}\n\tkey['elm-hot-nav-key'] = true;\n`)
    : esm
}

// An Order kept in the state from before HMR is LT, EQ or GT of the old code, which List.sortWith of the new code
// takes for GT, as it tells them by identity. Tell them by their tags instead
const hotFixForOrderOfOldCode = (esm: string): string =>
  esm.replace(
    /ord === (\$?elm\$core\$Basics\$)EQ \? 0 : ord === \1LT \? -1 : 1;/,
    (_, basics) => `ord.$ === ${basics}EQ.$ ? 0 : ord.$ === ${basics}LT.$ ? -1 : 1;`,
  )

export const injectHMR = (
  compiledESM: string,
  dependencies: string[],
  { devtools = false, modified }: { devtools?: DevtoolsOptions | false; modified?: number } = {},
): string => injectElmHot(hotFixForOrderOfOldCode(hotFixForElmHotNavKey(compiledESM)), dependencies, devtools, modified)
