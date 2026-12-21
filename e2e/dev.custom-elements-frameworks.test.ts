import { describe, expect, test } from 'vitest'
import { navigationType, useExample } from './example.js'

const example = useExample({ command: 'dev' })

describe.each(['Vue', 'React'])('a custom element in %s', (framework) => {
  const path = `/custom-elements-${framework.toLowerCase()}.html`

  test('takes props, and dispatches events the framework listens to', async () => {
    const { page } = example
    await example.goto(path)
    await page.getByText(`${framework}: 0`).waitFor()
    await page.getByRole('button', { name: '+5' }).click()
    await page.getByText(`${framework}: 5`).waitFor()
    await page.getByText(`${framework} got 5`).waitFor()
    // The framework sets new props, which go to the port
    await page.getByRole('button', { name: 'Step up' }).click()
    await page.getByRole('button', { name: '+6' }).click()
    await page.getByText(`${framework}: 11`).waitFor()
    await page.getByText(`${framework} got 11`).waitFor()
  })

  test('keeps the state through HMR of the Elm module', async () => {
    const { page } = example
    await example.goto(path)
    await page.getByRole('button', { name: '+5' }).click()
    await page.getByText(`${framework}: 5`).waitFor()
    await example.amend('src/Counter.elm', 'model.label ++ ": "', 'model.label ++ " = "')
    await page.getByText(`${framework} = 5`).waitFor()
    expect(await navigationType(page)).toBe('navigate')
  })
})
