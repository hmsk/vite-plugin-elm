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

  test('gives props as flags until connecting, and then to the port', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    await page.evaluate(() => {
      const counter = document.createElement('elm-counter') as HTMLElement & { props: unknown }
      counter.setAttribute('label', 'Stepped')
      counter.props = { step: 5 }
      document.body.appendChild(counter)
    })
    await page.getByText('Stepped: 0').locator('..').getByRole('button', { name: '+5' }).click()
    await page.getByText('Stepped: 5').waitFor()

    await page
      .locator('elm-counter')
      .first()
      .evaluate((element) => {
        ;(element as HTMLElement & { props: unknown }).props = { step: 10 }
      })
    await page.locator('elm-counter').first().getByRole('button', { name: '+10' }).click()
    await page.getByText('Apples: 13').waitFor()
  })

  test('takes props set before the element is upgraded', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    await page.addScriptTag({
      type: 'module',
      content: `
        import Counter from '/src/Counter.elm?element'
        const counter = document.createElement('early-counter')
        counter.setAttribute('label', 'Early')
        counter.props = { step: 2 }
        document.body.appendChild(counter)
        customElements.define('early-counter', class extends Counter {})
      `,
    })
    await page.locator('early-counter').getByRole('button', { name: '+2' }).click()
    await page.getByText('Early: 2').waitFor()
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

  test('tells the program when the element leaves the page and comes back, but not when it moves', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    const sent = await page.evaluate(async () => {
      const element = document.querySelector('elm-counter') as HTMLElement & {
        ports: Record<string, { send: (value: unknown) => void }>
      }
      const sent: unknown[] = []
      const port = element.ports.connectedChanged
      const send = port.send
      port.send = (value) => {
        sent.push(value)
        send(value)
      }
      const tick = () => new Promise((resolve) => setTimeout(resolve))
      document.body.appendChild(element)
      await tick()
      element.remove()
      await tick()
      document.body.appendChild(element)
      return sent
    })
    expect(sent).toEqual([false, true])
  })

  test('lets the program stop listening while the element is out of the page', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    await page.evaluate(async () => {
      const element = document.querySelector('elm-counter')!
      const tick = () => new Promise((resolve) => setTimeout(resolve))
      element.remove()
      await tick()
      // Counter.elm turns its subscriptions off, so this change goes nowhere
      element.setAttribute('label', 'Hidden')
      await tick()
      document.getElementById('counters')!.prepend(element)
      // Elm renders on animation frames
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    expect(await page.getByText('Hidden: 3').count()).toBe(0)
    await page.getByText('Apples: 3').waitFor()
    await page
      .locator('elm-counter')
      .first()
      .evaluate((element) => element.setAttribute('label', 'Back'))
    await page.getByText('Back: 3').waitFor()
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
