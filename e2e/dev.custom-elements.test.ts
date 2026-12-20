import { beforeEach, describe, expect, test } from 'vitest'
import { navigationType, useExample } from './example.js'

const example = useExample({ command: 'dev' })

describe('custom elements', () => {
  beforeEach(async () => {
    await example.goto('/custom-elements.html')
  })

  test('gives init the attributes as flags', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    // In the shadow root, which Playwright looks into
    await page.getByText('Shadow: 0').waitFor()
    expect(await page.locator('shadow-counter').evaluate((element) => element.shadowRoot?.textContent)).toContain(
      'Shadow: 0',
    )
  })

  test('dispatches what a port sends as an event', async () => {
    const { page } = example
    await page.locator('elm-counter').getByRole('button').click()
    await page.getByText('Apples: 4').waitFor()
    await page.getByText('elm-counter counted 4').waitFor()
    await page.locator('shadow-counter').getByRole('button').click()
    await page.getByText('shadow-counter counted 1').waitFor()
  })

  test('sends changes of attributes to the port', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    await page.locator('elm-counter').evaluate((element) => element.setAttribute('label', 'Pears'))
    await page.getByText('Pears: 3').waitFor()
    await page.locator('shadow-counter').evaluate((element) => element.setAttribute('count', '7'))
    await page.getByText('Shadow: 7').waitFor()
  })

  test('takes flags a subclass gives', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    // A script on the page, as Vitest would rewrite `import()` in a function to evaluate
    await page.addScriptTag({
      type: 'module',
      content: `
        import Counter from '/src/Counter.elm?element'
        customElements.define('flagged-counter', class extends Counter {
          flags() {
            return { label: 'Flagged', count: '9' }
          }
        })
        document.body.appendChild(document.createElement('flagged-counter'))
      `,
    })
    await page.getByText('Flagged: 9').waitFor()
  })

  test('runs elements added later', async () => {
    const { page } = example
    await page.getByRole('button', { name: 'Add a counter' }).click()
    await page.getByText('Added: 0').waitFor()
  })

  test('keeps the program running when the element moves', async () => {
    const { page } = example
    await page.locator('elm-counter').getByRole('button').click()
    await page.locator('elm-counter').evaluate((element) => document.body.appendChild(element))
    await page.getByText('Apples: 4').waitFor()
    expect(await page.locator('elm-counter').getByRole('button').count()).toBe(1)
  })

  describe('HMR', () => {
    test('swaps the programs of the elements, keeping their state', async () => {
      const { page } = example
      await page.locator('elm-counter').getByRole('button').click()
      await page.locator('shadow-counter').getByRole('button').click()
      await page.getByText('Apples: 4').waitFor()
      await example.amend('src/Counter.elm', 'model.label ++ ": "', 'model.label ++ " = "')
      await page.getByText('Apples = 4').waitFor()
      await page.getByText('Shadow = 1').waitFor()
      await page.locator('elm-counter').getByRole('button').click()
      await page.getByText('elm-counter counted 5').waitFor()
      expect(await navigationType(page)).toBe('navigate')
    })

    test('runs the new code in elements added after a swap', async () => {
      const { page } = example
      await page.getByText('Apples: 3').waitFor()
      await example.amend('src/Counter.elm', 'model.label ++ ": "', 'model.label ++ " = "')
      await page.getByText('Apples = 3').waitFor()
      await page.getByRole('button', { name: 'Add a counter' }).click()
      await page.getByText('Added = 0').waitFor()
      await page.getByText('Added = 0').locator('..').getByRole('button').click()
      await page.getByText('elm-counter counted 1').waitFor()
      expect(await navigationType(page)).toBe('navigate')
    })
  })
})
