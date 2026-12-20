import { readFile, writeFile } from 'node:fs/promises'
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

describe('window.__VITE_PLUGIN_ELM__.updates', () => {
  const open = async () => {
    await example.goto('/application.html')
    await ready(example.page)
    return example.page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates().at(-1)?.seq ?? 0)
  }
  // The global is gone while the page reloads
  const updated = (seq: number) =>
    example.page.waitForFunction((seq) => (window.__VITE_PLUGIN_ELM__?.updates({ after: seq }).length ?? 0) > 0, seq)
  const updatesAfter = (seq: number) =>
    example.page.evaluate((after) => window.__VITE_PLUGIN_ELM__.updates({ after }), seq)

  test('tells that a module has loaded', async () => {
    const before = Date.now()
    await open()
    const updates = await example.page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates())
    expect(updates).toEqual([{ seq: 1, time: expect.any(Number), kind: 'load', file: '/src/Application.elm' }])
    expect(updates[0].time).toBeGreaterThanOrEqual(before)
  })

  test('tells a swap, once the new code runs', async () => {
    const seq = await open()
    const { page } = example
    await page.getByLabel('Count').click()
    await example.amend('src/Application.elm', 'navigate within the app', 'Replaced Message')
    await updated(seq)
    // Without waiting for them
    expect(await page.getByText('Replaced Message').count()).toBe(1)
    expect(await page.getByText('Clicked 1 times').count()).toBe(1)
    expect(await updatesAfter(seq)).toEqual([
      { seq: seq + 1, time: expect.any(Number), kind: 'swap', file: '/src/Application.elm' },
    ])
    expect(await navigationType(page)).toBe('navigate')
  })

  test('tells a swap of a module that runs no app', async () => {
    const { page } = example
    await open()
    // Imported, and not initialized
    await page.evaluate("import('/src/Hello.elm').then(() => {})")
    const seq = await page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates().at(-1)?.seq ?? 0)
    await example.amend('src/Hello.elm', 'See Browser.element sample', 'Replaced Message')
    await updated(seq)
    expect(await updatesAfter(seq)).toEqual([
      { seq: seq + 1, time: expect.any(Number), kind: 'swap', file: '/src/Hello.elm' },
    ])
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps().map(({ module }) => module))).toEqual([
      'Application',
    ])
    expect(await navigationType(page)).toBe('navigate')
  })

  test('tells a reload with its reason after the reload, going on with the seq', async () => {
    const seq = await open()
    const { page } = example
    const reloaded = page.waitForEvent('load')
    await example.amend('src/Application.elm', 'clicks = 0 }', 'clicks = 5 }')
    // Nothing is told before the reload, which would take the page away from who has waited for it
    await updated(seq)
    await reloaded
    await ready(page)
    expect(await navigationType(page)).toBe('reload')
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates())).toEqual([
      {
        seq: seq + 1,
        time: expect.any(Number),
        kind: 'reload',
        reason: 'Initial state or command of Application seems to be updated',
      },
      { seq: seq + 2, time: expect.any(Number), kind: 'load', file: '/src/Application.elm' },
    ])
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.model())).toMatchObject({ clicks: 5 })
  })

  test('tells a compile error once, then the swap that fixes it', async () => {
    const { page } = example
    await open()
    // Another Elm module on the page, which gets the error from Vite as well
    await page.evaluate("import('/src/Hello.elm').then(() => {})")
    const seq = await page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates().at(-1)?.seq ?? 0)
    expect((await updatesAfter(0)).map(({ kind, file }) => [kind, file])).toEqual([
      ['load', '/src/Application.elm'],
      ['load', '/src/Hello.elm'],
    ])

    const fine = '"Clicked " ++ String.fromInt model.clicks'
    const broken = '"Clicked " ++ model.clicks'
    await example.amend('src/Application.elm', fine, broken)
    await updated(seq)
    await page.locator('vite-error-overlay .window').waitFor()
    expect(await updatesAfter(seq)).toEqual([
      {
        seq: seq + 1,
        time: expect.any(Number),
        kind: 'error',
        reason: expect.stringMatching(/^-- TYPE MISMATCH -+ src\/Application\.elm\n/),
      },
    ])

    await example.amend('src/Application.elm', broken, fine)
    await updated(seq + 1)
    expect(await updatesAfter(seq + 1)).toEqual([
      { seq: seq + 2, time: expect.any(Number), kind: 'swap', file: '/src/Application.elm' },
    ])
  })

  test('leaves out an error that is not of compiling Elm', async () => {
    const { page } = example
    const file = example.path('src/accepting.js')
    await writeFile(file, 'export const accepting = true\nif (import.meta.hot) import.meta.hot.accept()\n')
    const seq = await open()
    await page.evaluate("import('/src/accepting.js').then(() => {})")
    await writeFile(file, 'export const accepting = {{\nif (import.meta.hot) import.meta.hot.accept()\n')
    // Vite tells the listeners of the error before it shows the overlay
    await page.locator('vite-error-overlay .window').waitFor()
    expect(await updatesAfter(seq)).toEqual([])
    expect(await navigationType(page)).toBe('navigate')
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

describe('status of compilations', () => {
  const read = async (): Promise<{ targets: string[]; ok: boolean; at: string } | undefined> => {
    const content = await readFile(example.path('elm-stuff/vite-plugin-elm/status.json'), 'utf8')
    return JSON.parse(content).compilations.find(
      ({ targets }: { targets: string[] }) => targets.join() === 'src/Application.elm',
    )
  }
  // Whether it compiled or failed after the time, or null while it hasn't compiled since
  const compiledSince = (time: number) => async () => {
    const compilation = await read().catch(() => undefined)
    return compilation && Date.parse(compilation.at) >= time ? compilation.ok : null
  }

  test('tells whether a module compiled, and when', async () => {
    await example.goto('/application.html')
    await ready(example.page)
    const compiled = await read()
    expect(compiled).toMatchObject({ targets: ['src/Application.elm'], ok: true })
    expect(new Date(compiled!.at).toISOString()).toBe(compiled!.at)
    expect(Date.parse(compiled!.at)).toBeLessThanOrEqual(Date.now())

    const fine = '"Clicked " ++ String.fromInt model.clicks'
    const broken = '"Clicked " ++ model.clicks'
    const broke = Date.now()
    expect(await compiledSince(broke)()).toBeNull()
    await example.amend('src/Application.elm', fine, broken)
    await expect.poll(compiledSince(broke), { timeout: 10_000 }).toBe(false)

    const fixed = Date.now()
    await example.amend('src/Application.elm', broken, fine)
    await expect.poll(compiledSince(fixed), { timeout: 10_000 }).toBe(true)
  })
})
