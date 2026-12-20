// Defines <elm-counter> of Counter.elm, without code
import './Counter.elm?element=elm-counter'
import { defineElement } from 'vite-plugin-elm/element'
import { Elm } from './Counter.elm'

// Or define one with options
defineElement('shadow-counter', Elm.Counter, { attributes: ['label', 'count'], shadow: true })

// Elm sends through the port `countChanged`, which the element dispatches as an event
document.addEventListener('countChanged', (event) => {
  document.getElementById('log').textContent = `${event.target.localName} counted ${event.detail}`
})

document.getElementById('add').addEventListener('click', () => {
  const counter = document.createElement('elm-counter')
  counter.setAttribute('label', 'Added')
  document.getElementById('counters').appendChild(counter)
})
