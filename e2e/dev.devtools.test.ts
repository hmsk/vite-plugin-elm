import { readFile, stat, writeFile } from 'node:fs/promises'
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
      'Give the id or the module name of an app, or an element of it. Running: 1 (Description), 2 (AnotherDescription)',
    )
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.model('Description'))).toBeDefined()
  })
})

describe('window.__VITE_PLUGIN_ELM__ on custom elements', () => {
  const countIn = (selector: string) =>
    example.page.evaluate(
      (selector) => window.__VITE_PLUGIN_ELM__.model<{ count: number }>(document.querySelector(selector)).count,
      selector,
    )

  test('picks the app of an element among those of one module, in a shadow root and through HMR', async () => {
    const { page } = example
    await example.goto('/custom-elements.html')
    await page.locator('#add').click()
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__?.apps().length === 3)
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps().map(({ module }) => module))).toEqual([
      'Counter',
      'Counter',
      'Counter',
    ])

    await page.locator('shadow-counter button').click()
    await page.locator('elm-counter[label="Added"] button').click()
    await page.locator('elm-counter[label="Added"] button').click()
    expect(await countIn('elm-counter[label="Apples"]')).toBe(3)
    expect(await countIn('shadow-counter')).toBe(1)
    expect(await countIn('elm-counter[label="Added"]')).toBe(2)

    const inShadow = await page.evaluate(() =>
      window.__VITE_PLUGIN_ELM__.apps(document.querySelector('shadow-counter')!),
    )
    expect(inShadow).toEqual([{ id: expect.any(Number), module: 'Counter', file: '/src/Counter.elm' }])
    expect(
      await page.evaluate((id) => window.__VITE_PLUGIN_ELM__.msgs(id).map(({ name }) => name), inShadow[0].id),
    ).toEqual(
      await page.evaluate(() =>
        window.__VITE_PLUGIN_ELM__.msgs(document.querySelector('shadow-counter')!).map(({ name }) => name),
      ),
    )
    expect(
      await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps(document.getElementById('counters')!).length),
    ).toBe(3)
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.apps(document.getElementById('add')!))).toEqual([])

    await example.amend('src/Counter.elm', 'model.label ++ ": "', 'model.label ++ " = "')
    await page.getByText('Apples = 3').waitFor()
    expect(await countIn('shadow-counter')).toBe(1)
    expect(await countIn('elm-counter[label="Added"]')).toBe(2)
  })

  test('picks the app that renders an element, like a button to click', async () => {
    const { page } = example
    await example.goto('/custom-elements.html')
    await page.waitForFunction(() => window.__VITE_PLUGIN_ELM__?.apps().length === 2)
    await page.locator('shadow-counter button').click()

    expect(await countIn('elm-counter[label="Apples"] button')).toBe(3)
    expect(
      await page.evaluate(
        () =>
          window.__VITE_PLUGIN_ELM__.model<{ count: number }>(
            document.querySelector('shadow-counter')!.shadowRoot!.querySelector('button'),
          ).count,
      ),
    ).toBe(1)
    // Not in an app, nor rendered by one
    await expect(page.evaluate(() => window.__VITE_PLUGIN_ELM__.model(document.getElementById('add')))).rejects.toThrow(
      'No Elm app runs in the element or renders it. Running: 1 (Counter), 2 (Counter)',
    )
    await expect(
      page.evaluate(() => window.__VITE_PLUGIN_ELM__.model(document.querySelector('#nope'))),
    ).rejects.toThrow('The element is null. Does its selector find one?')
  })

  test('picks a Browser.application by an element of its view', async () => {
    const { page } = example
    await example.goto('/application.html')
    await ready(page)
    await page.getByLabel('Count').click()
    expect(
      await page.evaluate(
        () => window.__VITE_PLUGIN_ELM__.model<{ clicks: number }>(document.querySelector('h1')).clicks,
      ),
    ).toBe(1)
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
  const modifiedOf = async (path: string) => (await stat(example.path(path))).mtimeMs
  // Until the page has an update of the file as it is now, or of one edited later
  const updatedWith = async (path: string) => {
    const modified = await modifiedOf(path)
    await example.page.waitForFunction(
      (modified) => window.__VITE_PLUGIN_ELM__?.updates().some((update) => (update.modified ?? 0) >= modified),
      modified,
    )
    return modified
  }

  test('tells that a module has loaded', async () => {
    const before = Date.now()
    await open()
    const updates = await example.page.evaluate(() => window.__VITE_PLUGIN_ELM__.updates())
    expect(updates).toEqual([
      {
        seq: 1,
        time: expect.any(Number),
        kind: 'load',
        file: '/src/Application.elm',
        // The newest of what it compiles with, here itself or elm.json
        modified: Math.max(await modifiedOf('src/Application.elm'), await modifiedOf('elm.json')),
      },
    ])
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
      {
        seq: seq + 1,
        time: expect.any(Number),
        kind: 'swap',
        file: '/src/Application.elm',
        modified: await modifiedOf('src/Application.elm'),
      },
    ])
    expect(await navigationType(page)).toBe('navigate')
  })

  test('tells which edit an update has, through edits that follow each other', async () => {
    await open()
    const { page } = example
    await example.amend('src/Application.elm', 'navigate within the app', 'First Edit')
    await new Promise((resolve) => setTimeout(resolve, 50))
    await example.amend('src/Application.elm', 'First Edit', 'Second Edit')
    await new Promise((resolve) => setTimeout(resolve, 50))
    await example.amend('src/Application.elm', 'Second Edit', 'Third Edit')
    await updatedWith('src/Application.elm')
    // Without waiting for it, while an update of an earlier edit may have come before
    expect(await page.getByText('Third Edit').count()).toBe(1)
  })

  test('tells an edit of a module that another compiles with', async () => {
    await example.goto('/')
    await ready(example.page)
    const { page } = example
    await example.amend('src/Message.elm', 'This message is from a dependency!', 'Dependency is updated')
    const modified = await updatedWith('src/Message.elm')
    expect(await page.getByText('Dependency is updated').count()).toBe(1)
    expect((await updatesAfter(0)).at(-1)).toMatchObject({ kind: 'swap', file: '/src/Hello.elm', modified })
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
      {
        seq: seq + 1,
        time: expect.any(Number),
        kind: 'swap',
        file: '/src/Hello.elm',
        modified: await modifiedOf('src/Hello.elm'),
      },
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
      {
        seq: seq + 2,
        time: expect.any(Number),
        kind: 'load',
        file: '/src/Application.elm',
        modified: await modifiedOf('src/Application.elm'),
      },
    ])
    expect(await page.evaluate(() => window.__VITE_PLUGIN_ELM__.model())).toMatchObject({ clicks: 5 })
  })

  test('tells a compile error once, then the swap that fixes it', async () => {
    const { page } = example
    await open()
    // Another Elm module on the page, which gets the error from the plugin as well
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
        file: '/src/Application.elm',
        reason: expect.stringMatching(/^-- TYPE MISMATCH -+ src\/Application\.elm\n/),
        modified: await modifiedOf('src/Application.elm'),
      },
    ])

    await example.amend('src/Application.elm', broken, fine)
    await updated(seq + 1)
    expect(await updatesAfter(seq + 1)).toEqual([
      {
        seq: seq + 2,
        time: expect.any(Number),
        kind: 'swap',
        file: '/src/Application.elm',
        modified: await modifiedOf('src/Application.elm'),
      },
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

  test('follows a module that is asked for with no page running it', async () => {
    // A page with no Elm program, only for Vite to tell that it has handled the files put back after the test
    await example.goto('/raw.html')
    const ask = () => fetch(example.url('/src/Application.elm?import')).then(({ status }) => status)
    expect(await ask()).toBe(200)
    expect(await read()).toBeNull()

    const fine = '"Clicked " ++ String.fromInt model.clicks'
    const broken = '"Clicked " ++ model.clicks'
    await example.amend('src/Application.elm', fine, broken)
    // Until the dev server has seen the edit
    await expect.poll(ask, { timeout: 10_000 }).toBe(500)
    expect((await read()).errors[0].targets).toEqual(['src/Application.elm'])

    await example.amend('src/Application.elm', broken, fine)
    await expect.poll(ask, { timeout: 10_000 }).toBe(200)
    expect(await read()).toBeNull()
  })
})
