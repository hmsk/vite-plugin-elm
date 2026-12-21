import { beforeEach, describe, expect, test } from 'vitest'
import { navigationType, useExample } from './example.js'

const example = useExample({ command: 'dev' })

type ElmElement = HTMLElement & {
  props: unknown
  flags(): unknown
  ports: Record<string, { send: (value: unknown) => void }>
}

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

  test('makes flags of attributes in camelCase, and of props winning over them', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    const flags = await page.evaluate(() => {
      const make = (name: string, attributes: Record<string, string>) => {
        const element = new (customElements.get(name)!)() as ElmElement
        for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, value)
        return element
      }
      const counter = make('elm-counter', { label: 'Attribute', 'data-max-count': '5' })
      counter.props = { label: 'Props', step: 2 }
      // Only the observed attributes, null when missing
      const shadow = make('shadow-counter', { label: 'Shadow', other: 'x' })
      return [counter.flags(), shadow.flags()]
    })
    expect(flags).toEqual([
      { label: 'Props', dataMaxCount: '5', step: 2 },
      { label: 'Shadow', count: null },
    ])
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

  test('sends each change of observed attributes once, in camelCase, and null for a removed one', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    const sent = await page.evaluate(async () => {
      const spy = (element: ElmElement) => {
        const sent: unknown[] = []
        const port = element.ports.attributeChanged
        const send = port.send
        port.send = (value) => {
          sent.push(value)
          send(value)
        }
        return sent
      }
      const counter = document.querySelector('elm-counter') as ElmElement
      const shadow = document.querySelector('shadow-counter') as ElmElement
      const counterSent = spy(counter)
      const shadowSent = spy(shadow)
      counter.setAttribute('label', 'A')
      counter.setAttribute('data-max-count', '5')
      counter.setAttribute('label', 'B')
      counter.removeAttribute('count')
      shadow.setAttribute('other', 'x')
      shadow.setAttribute('label', 'L')
      // Without observedAttributes, changes come through a MutationObserver
      await new Promise((resolve) => setTimeout(resolve))
      return [counterSent, shadowSent]
    })
    expect(sent).toEqual([
      [
        { name: 'label', value: 'B' },
        { name: 'dataMaxCount', value: '5' },
        { name: 'count', value: null },
      ],
      [{ name: 'label', value: 'L' }],
    ])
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

  test('takes props set to a field of a subclass', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    await page.addScriptTag({
      type: 'module',
      content: `
        import Counter from '/src/Counter.elm?element'
        customElements.define('fielded-counter', class extends Counter { props })
        const counter = document.createElement('fielded-counter')
        counter.props = { step: 7 }
        document.body.appendChild(counter)
        counter.props = { step: 8 }
      `,
    })
    await page.locator('fielded-counter').getByRole('button', { name: '+8' }).waitFor()
  })

  test('connects again after init fails', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addScriptTag({
      type: 'module',
      content: `
        import Counter from '/src/Counter.elm?element'
        let failing = true
        customElements.define('failing-counter', class extends Counter {
          createRenderRoot() {
            return this.attachShadow({ mode: 'open' })
          }
          flags() {
            if (failing) {
              failing = false
              throw new Error('Failing init')
            }
            return { label: 'Retried' }
          }
        })
        const counter = document.createElement('failing-counter')
        document.body.appendChild(counter)
        counter.remove()
        document.body.appendChild(counter)
      `,
    })
    await page.getByText('Retried: 0').waitFor()
    expect(errors).toEqual(['Failing init'])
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

  test('holds changes while the element is out of the page, until it comes back', async () => {
    const { page } = example
    await page.getByText('Apples: 3').waitFor()
    const textWhileOut = await page.evaluate(async () => {
      const element = document.querySelector('elm-counter') as ElmElement
      const tick = () => new Promise((resolve) => setTimeout(resolve))
      // Elm renders on animation frames
      const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      element.remove()
      await tick()
      element.setAttribute('label', 'Hidden')
      element.props = { step: 4 }
      await tick()
      await frames()
      const text = element.textContent
      document.getElementById('counters')!.prepend(element)
      return text
    })
    expect(textWhileOut).toContain('Apples: 3')
    await page.getByText('Hidden: 3').waitFor()
    await page.locator('elm-counter').first().getByRole('button', { name: '+4' }).waitFor()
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
      // Ports into the program, too
      await page.locator('elm-counter').evaluate((element) => element.setAttribute('label', 'Pears'))
      await page.getByText('Pears = 5').waitFor()
      expect(await navigationType(page)).toBe('navigate')
    })

    test("doesn't fail on sending to a port the new code removes", async () => {
      const { page } = example
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.getByText('Apples: 3').waitFor()
      await example.amend('src/Counter.elm', [
        ['            , propsChanged PropsChanged\n', ''],
        ['model.label ++ ": "', 'model.label ++ " = "'],
      ])
      await page.getByText('Apples = 3').waitFor()
      await page.locator('elm-counter').evaluate((element) => {
        ;(element as ElmElement).props = { step: 3 }
      })
      await page.locator('elm-counter').evaluate((element) => element.setAttribute('label', 'Pears'))
      await page.getByText('Pears = 3').waitFor()
      expect(errors).toEqual([])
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
