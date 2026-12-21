import { createApp } from 'vue'
import Counter from './Counter.elm?element'
import CounterInVue from './CounterInVue.vue'

// Before mounting, so Vue sees `props` on the element and sets it as a property
customElements.define('elm-counter', Counter)

createApp(CounterInVue).mount('#app')
