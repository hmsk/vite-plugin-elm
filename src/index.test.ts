import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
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

describe('load', () => {
  const compiled = `(function(scope){
'use strict';
function _Platform_export(exports) { scope['Elm'] = exports; }
_Platform_export({'Main':{'init':function() { return 'hello'; }}});}(this));`

  let project: string
  let main: string
  let warnings: string[]
  let sent: { event: string; data: { modified: number } }[]
  // Sets when the file was modified, a second later with each call
  let touched: number
  const touch = () => {
    const modifiedAt = new Date(Date.UTC(2026, 11, 1, 0, 0, ++touched))
    utimesSync(main, modifiedAt, modifiedAt)
    return statSync(main).mtimeMs
  }
  const load = (compile: () => Promise<string>, mode = 'dev') => {
    const context = {
      environment: {
        mode,
        // Not 'serve', which would check the files against server.fs.allow of a whole config of Vite
        config: { command: 'build' },
        hot: { send: (payload: (typeof sent)[number]) => sent.push(payload) },
        moduleGraph: { getModuleById: () => ({ url: '/src/Main.elm' }) },
      },
      addWatchFile: () => {},
      warn: (message: string) => warnings.push(message),
    }
    const hook = plugin({ compiler: { compile } }).load as (this: unknown, id: string) => Promise<{ code: string }>
    // As Vite gives it: with forward slashes on Windows as well
    return hook.call(context, main.split(path.sep).join('/'))
  }
  const modifiedIn = ({ code }: { code: string }) => Number(/const modified = ([\d.]+)/.exec(code)?.[1])

  beforeEach(() => {
    // On the drive of the working directory, which the plugin takes the id of a module to be on. The directory for
    // temporary files is on another one on Windows of CI
    project = mkdtempSync(path.join(process.cwd(), 'node_modules', '.vite-plugin-elm-load-'))
    main = path.join(project, 'src', 'Main.elm')
    mkdirSync(path.dirname(main))
    writeFileSync(path.join(project, 'elm.json'), '{ "source-directories": ["src"] }')
    writeFileSync(main, 'module Main exposing (main)\n')
    const created = new Date(Date.UTC(2026, 10, 1))
    utimesSync(path.join(project, 'elm.json'), created, created)
    warnings = []
    sent = []
    touched = 0
    touch()
  })

  afterEach(() => {
    rmSync(project, { recursive: true, force: true })
  })

  test('compiles once while no file changes', async () => {
    let compilations = 0
    const loaded = await load(async () => (compilations++, compiled))

    expect(compilations).toBe(1)
    expect(modifiedIn(loaded)).toBe(statSync(main).mtimeMs)
    expect(warnings).toEqual([])
  })

  test('compiles again when a file changed while compiling, which the watcher may not tell of', async () => {
    let compilations = 0
    let edited = 0
    const loaded = await load(async () => {
      if (++compilations === 1) edited = touch()
      return compiled
    })

    expect(compilations).toBe(2)
    expect(modifiedIn(loaded)).toBe(edited)
    expect(warnings).toEqual([])
  })

  test('leaves out the error of a compilation that files changed during', async () => {
    let compilations = 0
    const loaded = await load(async () => {
      if (++compilations === 1) {
        touch()
        throw new Error('of what the file was in between')
      }
      return compiled
    })

    expect(compilations).toBe(2)
    expect(loaded.code).toContain('export const Elm')
    expect(sent).toEqual([])
  })

  test('tells an error with when the files it compiled were modified', async () => {
    let edited = 0
    const loading = load(async () => {
      if (edited === 0) edited = touch()
      throw new Error('still wrong')
    })

    await expect(loading).rejects.toThrow('still wrong')
    expect(sent).toMatchObject([{ event: 'vite-plugin-elm:error', data: { file: '/src/Main.elm', modified: edited } }])
  })

  test('stops at 3 compilations in a row for files that keep changing', async () => {
    let compilations = 0
    const before: number[] = []
    const loaded = await load(async () => {
      compilations++
      before.push(statSync(main).mtimeMs)
      touch()
      return compiled
    })

    expect(compilations).toBe(3)
    // Of before the last one, as it may not have what came during it
    expect(modifiedIn(loaded)).toBe(before[2])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('changed during each of 3 compilations in a row')
  })

  test('compiles once in a build', async () => {
    let compilations = 0
    await load(async () => {
      compilations++
      touch()
      return compiled
    }, 'build')

    expect(compilations).toBe(1)
    expect(warnings).toEqual([])
  })
})
