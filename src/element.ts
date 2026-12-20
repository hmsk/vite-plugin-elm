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
    #props: Record<string, unknown> | undefined
    // What the program has been told, which a move in the page doesn't change
    #connected = false

    constructor() {
      super()
      // A framework may set props before the element is upgraded, which leaves an own property hiding the accessor
      if (Object.hasOwn(this, 'props')) {
        const props = this.props
        delete (this as { props?: unknown }).props
        this.props = props
      }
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
      this.#app?.ports?.propsChanged?.send?.(props)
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
      // Moving the element connects it again, while Elm keeps rendering in it
      if (this.#app) {
        this.#sendConnected(true)
        return
      }
      this.#connected = true

      // Elm replaces the node it is given
      const node = document.createElement('div')
      this.createRenderRoot().appendChild(node)
      this.#app = program.init({ node, flags: this.flags() })

      for (const [portName, port] of Object.entries(this.#app.ports ?? {})) {
        port.subscribe?.((detail) => {
          this.dispatchEvent(new CustomEvent(portName, { detail, bubbles: true, composed: true }))
        })
      }
      // Without observedAttributes, the browser doesn't call attributeChangedCallback
      if (!this.#observedAttributes()) {
        new MutationObserver((records) => {
          for (const { attributeName } of records) if (attributeName) this.#sendAttribute(attributeName)
        }).observe(this, { attributes: true })
      }
    }

    disconnectedCallback() {
      // Moving the element disconnects it and connects it again at once, so tell only if it stays out
      queueMicrotask(() => {
        if (!this.isConnected) this.#sendConnected(false)
      })
    }

    attributeChangedCallback(attributeName: string) {
      this.#sendAttribute(attributeName)
    }

    #observedAttributes() {
      return (this.constructor as { observedAttributes?: string[] }).observedAttributes
    }

    // Elm can't stop a program, but one told it's out of the page can turn its subscriptions off
    #sendConnected(connected: boolean) {
      if (this.#connected === connected) return
      this.#connected = connected
      this.#app?.ports?.connectedChanged?.send?.(connected)
    }

    #sendAttribute(attributeName: string) {
      // Changes before connecting are in the flags
      this.#app?.ports?.attributeChanged?.send?.({
        name: camelize(attributeName),
        value: this.getAttribute(attributeName),
      })
    }
  }
