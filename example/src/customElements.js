import Counter from './Counter.elm?element'

customElements.define('elm-counter', Counter)

// A subclass may watch only some attributes, render into a shadow root, or give other flags
customElements.define(
  'shadow-counter',
  class extends Counter {
    static observedAttributes = ['label', 'count']

    createRenderRoot() {
      return this.attachShadow({ mode: 'open' })
    }
  },
)

// Elm sends through the port `countChanged`, which the element dispatches as an event
document.addEventListener('countChanged', (event) => {
  document.getElementById('log').textContent = `${event.target.localName} counted ${event.detail}`
})

document.getElementById('add').addEventListener('click', () => {
  const counter = document.createElement('elm-counter')
  counter.setAttribute('label', 'Added')
  document.getElementById('counters').appendChild(counter)
})
