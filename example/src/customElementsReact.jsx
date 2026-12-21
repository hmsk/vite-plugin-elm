import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import Counter from './Counter.elm?element'

// Before rendering, so React sees `props` on the element and sets it as a property
customElements.define('elm-counter', Counter)

const CounterInReact = () => {
  const [step, setStep] = useState(5)
  const [counted, setCounted] = useState(null)
  return (
    <>
      {/* React listens to the event named as what follows `on`, so `oncountChanged` for `countChanged` */}
      <elm-counter label="React" props={{ step }} oncountChanged={(event) => setCounted(event.detail)} />
      <button onClick={() => setStep(step + 1)}>Step up</button>
      {counted !== null && <p>React got {counted}</p>}
    </>
  )
}

createRoot(document.getElementById('app')).render(<CounterInReact />)
