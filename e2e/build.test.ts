import { readdir, readFile } from 'node:fs/promises'
import { beforeEach, describe, expect, test } from 'vitest'
import { useExample } from './example.js'

describe.each<{ name: string; env: Record<string, string> }>([
  { name: 'vite build', env: {} },
  // The example's vite.config.ts runs elm-optimize-level-2 through `postprocess`
  { name: 'vite build with elm-optimize-level-2', env: { EOL2: 'true' } },
])('$name', ({ env }) => {
  const example = useExample({ command: 'preview', env })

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

    test('does not have a button for Elm Debugger', async () => {
      const { page } = example
      await page.getByText("I'm compiled Browser.document").waitFor()
      expect(await page.locator('svg[width="24px"][height="24px"]').count()).toBe(0)
    })
  })

  describe('custom elements', () => {
    test('seems to be working', async () => {
      const { page } = example
      await example.goto('/custom-elements.html')
      await page.getByText('Apples: 3').waitFor()
      await page.getByText('Shadow: 0').waitFor()
      await page.locator('elm-counter').getByRole('button').click()
      await page.getByText('elm-counter counted 4').waitFor()
    })

    test.each(['Vue', 'React'])('works in %s', async (framework) => {
      const { page } = example
      await example.goto(`/custom-elements-${framework.toLowerCase()}.html`)
      await page.getByRole('button', { name: '+5' }).click()
      await page.getByText(`${framework} got 5`).waitFor()
      await page.getByRole('button', { name: 'Step up' }).click()
      await page.getByRole('button', { name: '+6' }).waitFor()
    })
  })

  describe('Browser.application', () => {
    beforeEach(async () => {
      await example.goto('/application')
    })

    test('seems to be working', async () => {
      await example.page.getByText('Your Elm App is working!').waitFor()
    })

    describe('assets', () => {
      test('renders an asset with asset tag', async () => {
        const image = example.page.getByAltText('without option')
        await image.waitFor()
        expect(await image.getAttribute('src')).toMatch(/^\/assets\/logo-.+\.jpg$/)
      })

      test('renders an asset with inline option', async () => {
        const image = example.page.getByAltText('with inline option')
        await image.waitFor()
        expect(await image.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
      })

      test('renders an asset with vite-plugin-helper', async () => {
        const image = example.page.getByAltText('with vite-plugin-helper')
        await image.waitFor()
        expect(await image.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
      })
    })
  })

  describe('multiple Browser.element', () => {
    test('seems to be working', async () => {
      const { page } = example
      await example.goto('/elements')
      await page.getByText('Browser.element sample with combined importing').waitFor()
      await page.getByText('This message is rendered by Description').waitFor()
      await page.getByText('In the next major version;').waitFor()
    })
  })

  describe('Platform.worker', () => {
    test('seems to be working', async () => {
      const { page } = example
      await example.goto('/worker')
      await page.getByText('Pong from Elm worker to the main thread').waitFor()
      await page.getByText('Pong from Elm worker to a Web Worker').waitFor()
      await page.getByText('Browser.element bundled with Platform.worker').waitFor()
    })
  })

  test('leaves the devtools out', async () => {
    const files = (await readdir(example.path('dist'), { recursive: true })).filter((file) => /\.(js|html)$/.test(file))
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const content = await readFile(example.path(`dist/${file}`), 'utf8')
      expect(content, file).not.toContain('__VITE_PLUGIN_ELM__')
      expect(content, file).not.toContain('vite-plugin-elm/devtools')
    }
  })

  test('writes that the modules compiled', async () => {
    const { compilations } = JSON.parse(await readFile(example.path('elm-stuff/vite-plugin-elm/status.json'), 'utf8'))
    expect(compilations).toContainEqual({ targets: ['src/Application.elm'], ok: true, at: expect.any(String) })
    expect(compilations).toContainEqual({
      targets: ['src/Description.elm', 'src/AnotherDescription.elm'],
      ok: true,
      at: expect.any(String),
    })
    expect(compilations.every(({ ok }: { ok: boolean }) => ok)).toBe(true)
  })

  describe('raw loading', () => {
    test('importing with ?raw is not blocked by the plugin', async () => {
      await example.goto('/raw')
      const meta = example.page.locator('head meta[name="elm:plugin"]')
      await expect.poll(() => meta.getAttribute('content')).toBe('module Raw exposing (main)')
    })
  })
})
