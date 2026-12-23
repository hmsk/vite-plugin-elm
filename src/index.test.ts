import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { plugin } from './index.js'

describe('hotUpdate', () => {
  const hotUpdate = plugin().hotUpdate as (this: unknown, options: unknown) => Promise<unknown>
  const context = { environment: { moduleGraph: { getModuleById: () => undefined }, hot: { send: () => {} } } }

  test.each(['/project/elm.json', '/project/src/Main.elm'])('waits for the content of %s', async (file) => {
    let written = () => {}
    const read = () => new Promise<string>((resolve) => (written = () => resolve('content')))
    let handled = false
    const handling = hotUpdate.call(context, { type: 'update', file, modules: [], read }).then(() => (handled = true))

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(handled).toBe(false)
    written()
    await handling
    expect(handled).toBe(true)
  })

  test("doesn't read other files", async () => {
    let read = false
    await hotUpdate.call(context, {
      type: 'update',
      file: '/project/src/main.ts',
      modules: [],
      read: () => (read = true),
    })
    expect(read).toBe(false)
  })

  describe('when the watcher reports a file again', () => {
    // Stands for the modules of the file, which are given back when it's updated
    const modules = [{}]
    let directory: string
    let file: string
    let update: (environment?: string) => Promise<unknown>
    const write = (content: string, modifiedAt: string) => {
      writeFileSync(file, content)
      utimesSync(file, new Date(modifiedAt), new Date(modifiedAt))
    }

    beforeEach(() => {
      directory = mkdtempSync(path.join(tmpdir(), 'vite-plugin-elm-hot-update-'))
      file = path.join(directory, 'Main.elm')
      const hotUpdate = plugin().hotUpdate as (this: unknown, options: unknown) => Promise<unknown>
      update = (name = 'client') =>
        hotUpdate.call(
          { environment: { ...context.environment, name } },
          { type: 'update', file, modules, read: async () => readFileSync(file, 'utf8') },
        )
      write('first', '2026-12-01T00:00:00.000Z')
    })

    afterEach(() => {
      rmSync(directory, { recursive: true, force: true })
    })

    test('updates nothing for the same write', async () => {
      expect(await update()).toEqual(modules)
      expect(await update()).toEqual([])
    })

    test('updates for another write, even of the same content or at the same time', async () => {
      await update()
      write('first', '2026-12-01T00:00:01.000Z')
      expect(await update()).toEqual(modules)
      write('second', '2026-12-01T00:00:01.000Z')
      expect(await update()).toEqual(modules)
    })

    test('updates each environment', async () => {
      expect(await update('client')).toEqual(modules)
      expect(await update('ssr')).toEqual(modules)
    })
  })
})
