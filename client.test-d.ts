import { describe, expectTypeOf, test } from 'vitest'
import { Elm } from './example/src/Hello.elm'
import { Elm as Combined } from './example/src/Description.elm?with=./AnotherDescription.elm'
import Counter from './example/src/Counter.elm?element'
import CombinedCounter from './example/src/Counter.elm?with=./Description.elm&element'

describe('client.d.ts', () => {
  test('types the programs of an imported Elm file', () => {
    expectTypeOf(Elm.Hello.init).toBeFunction()
    expectTypeOf(Elm.Pages.Home.init).toBeFunction()
    expectTypeOf(Combined.AnotherDescription.init).toBeFunction()
  })

  test('takes a node and flags to init', () => {
    Elm.Hello.init()
    Elm.Hello.init({ node: document.getElementById('root'), flags: { message: 'Hi' } })
    // @ts-expect-error A node is an element
    Elm.Hello.init({ node: '#root' })
  })

  test('types ports of a running program', () => {
    const app = Elm.Hello.init()
    app.ports.fromElm.subscribe((value) => expectTypeOf(value).toBeUnknown())
    app.ports.fromElm.subscribe((message: string) => expectTypeOf(message).toBeString())
    app.ports.fromElm.subscribe(({ text }: { text: string }) => expectTypeOf(text).toBeString())
    // @ts-expect-error What Elm sends is unknown until annotated, so it can't be destructured
    app.ports.fromElm.subscribe(({ text }) => text)
    app.ports.toElm.send('message')
    // @ts-expect-error A callback takes what Elm sends
    app.ports.fromElm.subscribe('not a callback')
  })

  test('gives the class of a custom element', () => {
    customElements.define('elm-counter', Counter)
    customElements.define(
      'shadow-counter',
      class extends Counter {
        static observedAttributes = ['label']
        createRenderRoot() {
          return this.attachShadow({ mode: 'open' })
        }
        flags() {
          return { label: this.getAttribute('label') }
        }
      },
    )
    customElements.define('combined-counter', CombinedCounter)
    customElements.define(
      'as-const-counter',
      class extends Counter {
        static observedAttributes = ['label', 'count'] as const
      },
    )
    class _Fielded extends Counter {
      // @ts-expect-error A field would hide the accessor of props
      props: { step: number } | undefined = undefined
    }
    const counter = new Counter()
    expectTypeOf(counter).toMatchTypeOf<HTMLElement>()
    counter.ports?.countChanged.subscribe((count: number) => expectTypeOf(count).toBeNumber())
    counter.props = { step: 5, items: ['a', 'b'] }
    // @ts-expect-error Props are an object of fields for the flags
    counter.props = 5
    // @ts-expect-error The program isn't running until the element connects
    counter.ports.countChanged.send(1)
  })
})
