// Types of importing Elm files through vite-plugin-elm, e.g. `/// <reference types="vite-plugin-elm/client" />`

declare module '*.elm' {
  /**
   * A port of a running Elm program. Elm gives `send` to a port from JavaScript, and `subscribe` and `unsubscribe` to
   * a port to JavaScript. Both are typed here, as the types of Elm don't reach JavaScript, so annotate what Elm sends
   */
  interface ElmPort {
    send(value: unknown): void
    subscribe<T = unknown>(callback: (value: T) => void): void
    unsubscribe<T = unknown>(callback: (value: T) => void): void
  }

  /** A running Elm program */
  interface ElmApp {
    ports: Record<string, ElmPort>
  }

  interface ElmInitOptions {
    /** The node that Browser.element and Html replace. Browser.document and Browser.application take the body */
    node?: Element | null
    flags?: unknown
  }

  interface ElmProgram {
    init(options?: ElmInitOptions): ElmApp
  }

  /** Programs by the names of their modules, nested at dots, e.g. `Elm.Pages.Home` for `Pages.Home` */
  type ElmNamespace = { [name: string]: ElmNamespace & ElmProgram }

  export const Elm: ElmNamespace
}

declare module '*.elm?element' {
  /** A port of a running Elm program, the same as `app.ports` of `init` gives */
  interface ElmPort {
    send(value: unknown): void
    subscribe<T = unknown>(callback: (value: T) => void): void
    unsubscribe<T = unknown>(callback: (value: T) => void): void
  }

  /**
   * A custom element running the program of the imported file, to give `customElements.define`. Its attributes are
   * the flags, and the port `attributeChanged` gets their changes. What other ports send, it dispatches as events
   */
  export default class ElmElement extends HTMLElement {
    /** Attributes to watch and pass as flags, which a subclass may declare. By default, all attributes */
    static observedAttributes?: readonly string[]
    /** Ports of the running program, once the element has connected */
    readonly ports: Record<string, ElmPort> | undefined
    /**
     * Values other than strings for the program. Its fields join the flags until the element connects, and then the
     * port `propsChanged` gets what is set
     */
    get props(): Record<string, unknown> | undefined
    set props(props: Record<string, unknown> | undefined)
    /** Where the program renders, the element itself by default. Return e.g. `this.attachShadow({ mode: 'open' })` */
    createRenderRoot(): HTMLElement | ShadowRoot
    /** What init gets, the attributes and the fields of props by default */
    flags(): unknown
    connectedCallback(): void
    disconnectedCallback(): void
    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void
  }
}

// The same with ?with= before, e.g. `./App.elm?with=./Another.elm&element`
declare module '*&element' {
  export { default } from 'vite-plugin-elm.elm?element'
}
