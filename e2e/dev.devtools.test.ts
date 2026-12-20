import { readFile } from 'node:fs/promises'
import type { Page } from 'playwright'
import { describe, expect, test } from 'vitest'
import type { Devtools } from '../src/devtools.js'
import { navigationType, useExample } from './example.js'

declare global {
  interface Window {
    __VITE_PLUGIN_ELM__: Devtools
  }
}

const example = useExample({ command: 'dev' })

const ready = (page: Page) => page.waitForFunction(() => window.__VITE_PLUGIN_ELM__?.apps().length > 0)

describe('window.__VITE_PLUGIN_ELM__ on Browser.application', () => {
  const open = async () => {
    await example.goto('/application.html')
    await ready(example.page)
  }

  test('lists the app', async () => {
    await open()
    expect(await example.page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps())).toEqual([
      { id: 1, module: 'Application', file: '/src/Application.elm' },
    ])
  })

  test('reads the initial model', async () => {
    await open()
    expect(await example.page.evaluate(() => window.__VITE_PLUGIN_ELM__.model())).toMatchObject({
      key: '<function>',
      url: {
        protocol: { $: 'Http', args: [] },
        host: '127.0.0.1',
        path: '/application.html',
        fragment: { $: 'Nothing', args: [] },
      },
      clicks: 0,
    })
  })

  test('reads the model after clicking', async () => {
    await open()
    const { page } = example
    await page.getByLabel('Count').click()
    await page.getByLabel('Count').click()
    // Waits on the model itself, instead of the DOM or a timeout
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.model<{ clicks: number }>().clicks === 2)
  })

  test('records Msgs in order', async () => {
    await open()
    const { page } = example
    await page.getByLabel('Count').click()
    await page.getByText('Move').click()
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.msgs().length === 3)

    const msgs = await page.evaluate(() => window.__VITE_PLUGIN_ELM__.msgs())
    // The debugger's own Msgs aren't there
    expect(msgs.map(({ name }) => name)).toEqual(['Clicked', 'UrlRequested', 'UrlChanged'])
    // Browser.UrlRequest is a custom type like a wrapped Msg
    expect(msgs.map(({ path }) => path)).toEqual([['Clicked'], ['UrlRequested', 'Internal'], ['UrlChanged']])
    expect(msgs[2].msg).toMatchObject({ $: 'UrlChanged', args: [{ fragment: { $: 'Just', args: ['moved'] } }] })
    expect(msgs[1].seq).toBeGreaterThan(msgs[0].seq)
    expect(msgs[1].time).toBeGreaterThanOrEqual(msgs[0].time)

    const after = msgs[0].seq
    const later = await page.evaluate((after) => window.__VITE_PLUGIN_ELM__.msgs(undefined, { after }), after)
    expect(later.map(({ name }) => name)).toEqual(['UrlRequested', 'UrlChanged'])
  })

  test('keeps the model and Msgs through HMR', async () => {
    await open()
    const { page } = example
    await page.getByLabel('Count').click()
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.msgs().length === 1)
    await example.amend('src/Application.elm', 'navigate within the app', 'Replaced Message')
    await page.getByText('Replaced Message').waitFor()
    expect(await navigationType(page)).toBe('navigate')

    await page.getByLabel('Count').click()
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.model<{ clicks: number }>().clicks === 2)
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps().map(({ id }) => id))).toEqual([1])
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.msgs().map(({ name }) => name))).toEqual([
      'Clicked',
      'Clicked',
    ])
  })
})

describe('window.__VITE_PLUGIN_ELM__ on multiple Browser.element', () => {
  test('tells the apps apart', async () => {
    await example.goto('/elements.html')
    const { page } = example
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__?.apps().length === 2)

    expect(
      await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps().map(({ module, file }) => [module, file])),
    ).toEqual([
      ['Description', '/src/Description.elm'],
      ['AnotherDescription', '/src/Description.elm'],
    ])
    await expect(page.evaluate(() => window.__VITE_PLUGIN_ELM__.model())).rejects.toThrow(
      'Give the id or the module name of an app. Running: 1 (Description), 2 (AnotherDescription)',
    )
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.model('Description'))).toBeDefined()
  })
})

describe('window.__VITE_PLUGIN_ELM__ with devtools.ignoreMsgs', () => {
  const example = useExample({ command: 'dev', env: { IGNORE_MSGS: 'UrlRequested.Internal,UrlChanged' } })

  test('leaves the Msgs named or of the paths out of the record', async () => {
    await example.goto('/application.html')
    const { page } = example
    await ready(page)
    await page.getByLabel('Count').click()
    await page.getByText('Move').click()
    await page.getByLabel('Count').click()
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__.msgs().length === 2)

    const msgs = await page.evaluate(() => window.__VITE_PLUGIN_ELM__.msgs())
    expect(msgs.map(({ name, seq }) => [name, seq])).toEqual([
      ['Clicked', 1],
      ['Clicked', 2],
    ])
    // They reach update all the same
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.model())).toMatchObject({
      url: { fragment: { $: 'Just', args: ['moved'] } },
      clicks: 2,
    })
  })
})

describe('report of compile errors', () => {
  const read = () =>
    readFile(example.path('elm-stuff/vite-plugin-elm/report.json'), 'utf8').then(
      (content) => JSON.parse(content),
      () => null,
    )

  test('is written while a compile error lasts', async () => {
    await example.goto('/application.html')
    await ready(example.page)
    const fine = '"Clicked " ++ String.fromInt model.clicks'
    const broken = '"Clicked " ++ model.clicks'
    await example.amend('src/Application.elm', fine, broken)
    await example.page.locator('vite-error-overlay .window').waitFor()

    const line =
      (await readFile(example.path('src/Application.elm'), 'utf8'))
        .split('\n')
        .findIndex((source) => source.includes(broken)) + 1
    await expect.poll(read).not.toBeNull()
    const { errors } = await read()
    expect(errors).toHaveLength(1)
    expect(errors[0].targets).toEqual(['src/Application.elm'])
    expect(errors[0].message).toMatch(/^-- TYPE MISMATCH -+ src\/Application\.elm\n/)
    // With Elm 0.19.2 as well, whose report counts lines from 0
    expect(errors[0].report).toMatchObject({
      type: 'compile-errors',
      errors: [{ name: 'Application', problems: [{ title: 'TYPE MISMATCH', region: { start: { line } } }] }],
    })
    expect(await example.page.locator('vite-error-overlay .file').textContent()).toContain(`Application.elm:${line}:`)

    await example.amend('src/Application.elm', broken, fine)
    await example.page.locator('vite-error-overlay').waitFor({ state: 'detached' })
    // Vite takes the overlay away on the update, before it asks for the module, which compiles then
    await expect.poll(read, { timeout: 10_000 }).toBeNull()
  })
})
