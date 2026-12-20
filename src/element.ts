// Runs in the browser: defines a custom element rendering an Elm program, e.g. `defineElement('my-counter', Elm.Counter)`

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

export interface ElementOptions {
  /**
   * Attributes to give init as flags, and to send to the `attributeChanged` port on changing. Flags have each of them,
   * null when missing. By default, all attributes the element has on connecting, and changes of any attribute
   */
  attributes?: string[]
  /** Renders into an open shadow root instead of the element itself, which keeps styles of the page out */
  shadow?: boolean
  /** What to give init as flags, instead of the attributes */
  flags?: (element: HTMLElement) => unknown
}

/** A custom element by `defineElement` */
export interface ElmElement extends HTMLElement {
  /** Ports of the running program, once the element has connected */
  readonly ports: Record<string, ElmPort> | undefined
}

// Elm records have no dashes: `data-max-count` is `dataMaxCount`
const camelize = (name: string) => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())

/**
 * Defines a custom element which runs the program when it connects. The program gets the attributes as flags, and
 * changes of them through `port attributeChanged : ({ name : String, value : Maybe String } -> msg) -> Sub msg` if it
 * has. What the program sends through other ports, the element dispatches as `CustomEvent`s of the same names.
 */
export const defineElement = (name: string, program: ElmProgram, options: ElementOptions = {}): void => {
  // Nothing to define in SSR or Web Workers
  if (typeof customElements === 'undefined') return
  // The module defining it may run again on HMR. Then the program runs the new code anyway
  if (customElements.get(name)) return

  const { attributes, shadow = false, flags } = options

  class ElmCustomElement extends HTMLElement implements ElmElement {
    static observedAttributes = attributes ?? []
    #app: ElmApp | undefined

    get ports() {
      return this.#app?.ports
    }

    connectedCallback() {
      // Moving the element connects it again, while Elm keeps rendering in it
      if (this.#app) return

      const root = shadow ? (this.shadowRoot ?? this.attachShadow({ mode: 'open' })) : this
      // Elm replaces the node it is given
      const node = document.createElement('div')
      root.appendChild(node)
      this.#app = program.init({ node, flags: flags ? flags(this) : this.#attributeFlags() })

      for (const [portName, port] of Object.entries(this.#app.ports ?? {})) {
        port.subscribe?.((detail) => {
          this.dispatchEvent(new CustomEvent(portName, { detail, bubbles: true, composed: true }))
        })
      }
      if (!attributes) {
        new MutationObserver((records) => {
          for (const { attributeName } of records) if (attributeName) this.#sendAttribute(attributeName)
        }).observe(this, { attributes: true })
      }
    }

    attributeChangedCallback(attributeName: string) {
      this.#sendAttribute(attributeName)
    }

    #attributeFlags() {
      const names = attributes ?? this.getAttributeNames()
      return Object.fromEntries(
        names.map((attributeName) => [camelize(attributeName), this.getAttribute(attributeName)]),
      )
    }

    #sendAttribute(attributeName: string) {
      // Changes before connecting are in the flags
      this.#app?.ports?.attributeChanged?.send?.({
        name: camelize(attributeName),
        value: this.getAttribute(attributeName),
      })
    }
  }

  customElements.define(name, ElmCustomElement)
}
