// Runs in the browser: the class of a custom element that `import Counter from './Counter.elm?element'` gives

interface ElmPort {
  send?(value: unknown): void
  subscribe?(callback: (value: unknown) => void): void
}

interface ElmApp {
  ports?: Record<string, ElmPort>
}

/** A program of an imported Elm module, e.g. `Elm.Counter` */
export interface ElmProgram {
  init(options: { node?: Element; flags?: unknown }): ElmApp
}

/** A custom element by `toCustomElement`, which `client.d.ts` types for `?element` */
export interface ElmElement extends HTMLElement {
  readonly ports: Record<string, ElmPort> | undefined
  props: Record<string, unknown> | undefined
  createRenderRoot(): HTMLElement | ShadowRoot
  flags(): unknown
  connectedCallback(): void
  disconnectedCallback(): void
  attributeChangedCallback(attributeName: string): void
}

// Elm records have no dashes: `data-max-count` is `dataMaxCount`
const camelize = (name: string) => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())

// There is no HTMLElement in SSR or Web Workers, where importing should work anyway
const Base: typeof HTMLElement = typeof HTMLElement === 'undefined' ? (class {} as typeof HTMLElement) : HTMLElement

/**
 * A custom element which runs the program when it connects. The program gets the attributes as flags, and changes of
 * them through `port attributeChanged : ({ name : String, value : Maybe String } -> msg) -> Sub msg` if it has. What
 * the program sends through other ports, the element dispatches as `CustomEvent`s of the same names. Values other than
 * strings go through `props`: its fields join the flags, and later ones go to `port propsChanged : (Value -> msg) -> Sub msg`.
 * `port connectedChanged : (Bool -> msg) -> Sub msg` tells when the element leaves the page and comes back.
 * Subclasses may declare `observedAttributes` to watch and pass only those, or override `createRenderRoot` and `flags`.
 */
export const toCustomElement = (program: ElmProgram): new () => ElmElement =>
  class extends Base implements ElmElement {
    #app: ElmApp | undefined
    // Kept for connecting again after init fails, as a shadow root can be attached only once
    #root: HTMLElement | ShadowRoot | undefined
    #props: Record<string, unknown> | undefined
    // What the program has been told, which a move in the page doesn't change
    #connected = false
    // Changes while the program is told it's out of the page, which it may not listen to until it comes back
    #heldAttributes = new Set<string>()
    #heldProps = false

    constructor() {
      super()
      this.#takeOwnProps()
    }

    /** Ports of the running program, once the element has connected */
    get ports() {
      return this.#app?.ports
    }

    /** Values for the program: in the flags until the element connects, and then sent to the port `propsChanged` */
    get props() {
      return this.#props
    }

    set props(props) {
      this.#props = props
      // Before connecting, they are in the flags
      if (!this.#app) return
      if (this.#connected) {
        this.#app.ports?.propsChanged?.send?.(props)
      } else {
        this.#heldProps = true
      }
    }

    /** Where the program renders: the element itself, unless a subclass returns e.g. a shadow root */
    createRenderRoot(): HTMLElement | ShadowRoot {
      return this
    }

    /**
     * What init gets: the observed attributes, null when missing, or else all the attributes the element has, with the
     * fields of props, which win over attributes of the same names
     */
    flags(): unknown {
      const names = this.#observedAttributes() ?? this.getAttributeNames()
      return {
        ...Object.fromEntries(
          names.map((attributeName) => [camelize(attributeName), this.getAttribute(attributeName)]),
        ),
        ...this.#props,
      }
    }

    connectedCallback() {
      // A field of props in a subclass, defined after the constructor above, hides the accessor as well
      this.#takeOwnProps()
      // Moving the element connects it again, while Elm keeps rendering in it
      if (this.#app) {
        this.#comeBack()
        return
      }

      this.#root ??= this.createRenderRoot()
      // Elm replaces the node it is given
      const node = document.createElement('div')
      this.#root.appendChild(node)
      try {
        this.#app = program.init({ node, flags: this.flags() })
      } catch (e) {
        node.remove()
        throw e
      }
      this.#connected = true

      for (const [portName, port] of Object.entries(this.#app.ports ?? {})) {
        port.subscribe?.((detail) => {
          this.dispatchEvent(new CustomEvent(portName, { detail, bubbles: true, composed: true }))
        })
      }
      // Without observedAttributes, the browser doesn't call attributeChangedCallback
      if (!this.#observedAttributes()) {
        new MutationObserver((records) => {
          // Each changed attribute once, as of now
          for (const attributeName of new Set(records.map((record) => record.attributeName))) {
            if (attributeName) this.#sendAttribute(attributeName)
          }
        }).observe(this, { attributes: true })
      }
    }

    disconnectedCallback() {
      // Moving the element disconnects it and connects it again at once, so tell only if it stays out
      queueMicrotask(() => {
        if (this.isConnected || !this.#app || !this.#connected) return
        this.#connected = false
        this.#app.ports?.connectedChanged?.send?.(false)
      })
    }

    attributeChangedCallback(attributeName: string) {
      this.#sendAttribute(attributeName)
    }

    #takeOwnProps() {
      // A framework may set props before the element is upgraded, which leaves an own property hiding the accessor
      if (Object.hasOwn(this, 'props')) {
        const props = this.props
        delete (this as { props?: unknown }).props
        this.props = props
      }
    }

    #observedAttributes() {
      return (this.constructor as { observedAttributes?: readonly string[] }).observedAttributes
    }

    // Elm can't stop a program, but one told it's out of the page can turn its subscriptions off
    #comeBack() {
      if (!this.#app || this.#connected) return
      this.#connected = true
      const ports = this.#app.ports
      ports?.connectedChanged?.send?.(true)
      for (const attributeName of this.#heldAttributes) this.#sendAttribute(attributeName)
      if (this.#heldProps) ports?.propsChanged?.send?.(this.#props)
      this.#heldAttributes.clear()
      this.#heldProps = false
    }

    #sendAttribute(attributeName: string) {
      // Before connecting, they are in the flags
      if (!this.#app) return
      if (!this.#connected) {
        this.#heldAttributes.add(attributeName)
        return
      }
      this.#app.ports?.attributeChanged?.send?.({
        name: camelize(attributeName),
        value: this.getAttribute(attributeName),
      })
    }
  }
