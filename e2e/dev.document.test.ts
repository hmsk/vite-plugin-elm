import { beforeEach, describe, expect, test } from 'vitest'
import { navigationType, useExample } from './example.js'

const example = useExample({ command: 'dev' })

describe('Browser.document', () => {
  beforeEach(async () => {
    await example.goto('/')
  })

  test('seems to be working', async () => {
    const { page } = example
    await page.getByText("I'm compiled Browser.document").waitFor()
    await page.getByLabel('Clickable').click()
    await page.getByText("I'm clicked").waitFor()
  })

  test('has a button for Elm Debugger', async () => {
    await example.page.locator('svg[width="24px"][height="24px"]').waitFor()
  })

  describe('HMR', () => {
    test('performs HMR for editing view', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      await example.amend('src/Hello.elm', 'See Browser.element sample', 'Replaced Message')
      await page.getByText('Replaced Message').waitFor()
      expect(await navigationType(page)).toBe('navigate')
      await page.getByText("I'm clicked").waitFor()
    })

    test('performs HMR for editing imported module', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      await example.amend('src/Message.elm', 'This message is from a dependency!', 'Dependency is updated')
      await page.getByText('Dependency is updated').waitFor()
      expect(await navigationType(page)).toBe('navigate')
      await page.getByText("I'm clicked").waitFor()
    })

    test('does not perform HMR but reload the page when editing initial state', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      // The new initial state shows up before the page reloads too
      const reloaded = page.waitForEvent('load')
      await example.amend('src/Hello.elm', 'through vite-plugin-elm', 'via the plugin')
      await reloaded
      await page.getByText('via the plugin').waitFor()
      expect(await navigationType(page)).toBe('reload')
      expect(await page.getByText("I'm clicked").count()).toBe(0)
    })

    test('tells why it has reloaded the page, after the reload', async () => {
      const { page } = example
      const messages: string[] = []
      page.on('console', (message) => messages.push(message.text()))
      const reloaded = page.waitForEvent('load')
      await example.amend('src/Hello.elm', 'through vite-plugin-elm', 'via the plugin')
      await reloaded
      await page.getByText('via the plugin').waitFor()
      await expect
        .poll(() => messages)
        .toContain('[vite-plugin-elm] Reloaded the page: Initial state or command of Hello seems to be updated')

      // Only right after the reload
      messages.length = 0
      await page.reload()
      await expect.poll(() => messages).toContain('[vite-plugin-elm] HMR enabled')
      expect(messages.filter((message) => message.startsWith('[vite-plugin-elm] Reloaded the page'))).toEqual([])
    })

    test('tells what every load and swap does at the debug level, and why it reloads above that', async () => {
      const { page } = example
      const messages: [type: string, text: string][] = []
      page.on('console', (message) => {
        if (message.text().startsWith('[vite-plugin-elm]')) messages.push([message.type(), message.text()])
      })
      await page.reload()
      await page.getByLabel('Clickable').click()
      await example.amend('src/Hello.elm', 'See Browser.element sample', 'Replaced Message')
      await page.getByText('Replaced Message').waitFor()
      expect(messages).toEqual([
        ['debug', '[vite-plugin-elm] HMR enabled'],
        ['debug', '[vite-plugin-elm] Hot-swapping module: Hello'],
      ])

      messages.length = 0
      const reloaded = page.waitForEvent('load')
      await example.amend('src/Hello.elm', 'through vite-plugin-elm', 'via the plugin')
      await reloaded
      const reason = 'Initial state or command of Hello seems to be updated'
      await expect.poll(() => messages).toContainEqual(['info', `[vite-plugin-elm] Reloaded the page: ${reason}`])
      expect(messages.filter(([type]) => type !== 'debug')).toEqual([
        ['log', `[vite-plugin-elm] ${reason}. Refreshes page`],
        ['info', `[vite-plugin-elm] Reloaded the page: ${reason}`],
      ])
    })

    test('compiles again when the module that an import is of is made after it', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      await example.amend('src/Hello.elm', [
        ['import Message', 'import Made\nimport Message'],
        ['text "This page works with Browser.document"', 'text Made.message'],
      ])
      const overlay = page.locator('vite-error-overlay .window')
      await overlay.waitFor()
      expect(await overlay.textContent()).toContain('MODULE NOT FOUND')

      await example.create(
        'src/Made.elm',
        'module Made exposing (message)\n\n\nmessage : String\nmessage =\n    "From a module made later"\n',
      )
      await page.getByText('From a module made later').waitFor()
      expect(await navigationType(page)).toBe('navigate')
      await page.getByText("I'm clicked").waitFor()
    })

    test('compiles again when a module that it imports is taken away', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      await example.remove('src/Message.elm')
      const overlay = page.locator('vite-error-overlay .window')
      await overlay.waitFor()
      expect(await overlay.textContent()).toContain('MODULE NOT FOUND')
    })

    test('compiles again when elm.json changes, like by `elm install`', async () => {
      const { page } = example
      await page.getByLabel('Clickable').click()
      // elm/virtual-dom is only an indirect dependency, so Elm doesn't let Hello.elm import it
      await example.amend('src/Hello.elm', 'import Message', 'import VirtualDom\nimport Message')
      await example.amend(
        'src/Hello.elm',
        'text "This page works with Browser.document"',
        'VirtualDom.text "Rendered with elm/virtual-dom"',
      )
      const overlay = page.locator('vite-error-overlay .window')
      await overlay.waitFor()
      expect(await overlay.textContent()).toContain('You are trying to import a `VirtualDom` module')

      await example.amend(
        'elm.json',
        '"hmsk/elm-vite-plugin-helper": "1.0.1"\n        },\n        "indirect": {\n            "elm/virtual-dom": "1.0.2"\n        }',
        '"hmsk/elm-vite-plugin-helper": "1.0.1",\n            "elm/virtual-dom": "1.0.2"\n        },\n        "indirect": {}',
      )
      await page.getByText('Rendered with elm/virtual-dom').waitFor()
      expect(await navigationType(page)).toBe('navigate')
      await page.getByText("I'm clicked").waitFor()
    })

    test('shows a compile error from Elm on the overlay', async () => {
      await example.amend('src/Hello.elm', 'through vite-plugin-elm', 'through vite-plugin-elm" ++ 1 ++ "')
      // Locators reach into the shadow root of the overlay
      const overlay = example.page.locator('vite-error-overlay .window')
      await overlay.waitFor()
      const text = await overlay.textContent()
      expect(text).toContain('-- TYPE MISMATCH')
      expect(text).toContain('src/Hello.elm')
      expect(text).toContain('The (++) operator can append List and String values')
    })
  })
})
