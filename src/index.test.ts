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

describe('hotUpdate for a file made or taken away', () => {
  const compiled = `(function(scope){
'use strict';
function _Platform_export(exports) { scope['Elm'] = exports; }
_Platform_export({'Main':{'init':function() { return 'hello'; }}});}(this));`

  let project: string
  // As Vite gives them: with forward slashes on Windows as well
  const inProject = (file: string) => path.join(project, file).split(path.sep).join('/')
  // The module of the main file, which is given back when it's to compile again
  const module = { url: '/src/Main.elm' }
  let invalidated: unknown[]
  let elm: ReturnType<typeof plugin>
  let environment: object
  let update: (type: string, file: string) => Promise<unknown>

  beforeEach(async () => {
    // On the drive of the working directory, as for the tests of load
    project = mkdtempSync(path.join(process.cwd(), 'node_modules', '.vite-plugin-elm-made-'))
    mkdirSync(path.join(project, 'src'))
    writeFileSync(path.join(project, 'elm.json'), '{ "source-directories": ["src"] }')
    writeFileSync(path.join(project, 'src', 'Main.elm'), 'module Main exposing (main)\nimport Kept\nimport Made\n')
    writeFileSync(path.join(project, 'src', 'Kept.elm'), 'module Kept exposing (kept)\n')
    invalidated = []
    environment = {
      name: 'client',
      mode: 'dev',
      config: { command: 'build' },
      hot: { send: () => {} },
      moduleGraph: { getModuleById: () => module, invalidateModule: (node: unknown) => invalidated.push(node) },
    }
    elm = plugin({ compiler: { compile: async () => compiled } })
    const load = elm.load as (this: unknown, id: string) => Promise<unknown>
    await load.call({ environment, addWatchFile: () => {}, warn: () => {} }, inProject('src/Main.elm'))
    const hotUpdate = elm.hotUpdate as (this: unknown, options: unknown) => Promise<unknown>
    update = (type, file) =>
      hotUpdate.call({ environment }, { type, file: inProject(file), modules: [], read: async () => 'content' })
  })

  afterEach(() => {
    rmSync(project, { recursive: true, force: true })
  })

  test('compiles what imports a module again once its file is made', async () => {
    expect(await update('create', 'src/Made.elm')).toEqual([module])
    expect(invalidated).toEqual([module])
  })

  test('compiles it for a file made that is told of as changed first, and once', async () => {
    writeFileSync(path.join(project, 'src', 'Made.elm'), 'module Made exposing (made)\n')
    // As the watcher on Linux may tell of a file just made: changed, then made, both of the one write
    expect(await update('update', 'src/Made.elm')).toEqual([module])
    expect(await update('create', 'src/Made.elm')).toEqual([])
    expect(invalidated).toEqual([module])
  })

  test('updates nothing for a file made that no import is of', async () => {
    expect(await update('create', 'src/Other.elm')).toBeUndefined()
    expect(invalidated).toEqual([])
  })

  test('compiles for a file told of as made that the module compiles with already, as one saved by replacing it', async () => {
    expect(await update('create', 'src/Kept.elm')).toEqual([module])
  })

  test('compiles what imports a module again once its file is taken away', async () => {
    expect(await update('delete', 'src/Kept.elm')).toEqual([module])
    expect(invalidated).toEqual([module])
  })

  test('leaves the file of a module itself to Vite when it is taken away', async () => {
    expect(await update('delete', 'src/Main.elm')).toBeUndefined()
  })

  test('takes a file for taken away when it is gone by the time its change is told, and updates once', async () => {
    const hotUpdate = elm.hotUpdate as (this: unknown, options: unknown) => Promise<unknown>
    const gone = () => Promise.reject(new Error('ENOENT: no such file or directory'))
    const told = (type: string) =>
      hotUpdate.call({ environment }, { type, file: inProject('src/Kept.elm'), modules: [], read: gone })

    // As the watcher on Linux tells of a file taken away: changed, then gone
    expect(await told('update')).toEqual([module])
    expect(await told('delete')).toEqual([])
    expect(invalidated).toEqual([module])

    // And once it's back, as for one made
    writeFileSync(path.join(project, 'src', 'Kept.elm'), 'module Kept exposing (kept)\n')
    expect(await update('update', 'src/Kept.elm')).toEqual([module])
  })

  test('updates once for a file that is told of as taken away twice', async () => {
    expect(await update('delete', 'src/Kept.elm')).toEqual([module])
    expect(await update('delete', 'src/Kept.elm')).toEqual([])
  })
})

describe('load', () => {
  const compiled = `(function(scope){
'use strict';
function _Platform_export(exports) { scope['Elm'] = exports; }
_Platform_export({'Main':{'init':function() { return 'hello'; }}});}(this));`

  let project: string
  let main: string
  // What the watcher of the dev server is told of
  let told: string[]
  let sent: { event: string; data: { modified: number } }[]
  // Sets when the file was modified, a second later with each call
  let touched: number
  const touch = () => {
    const modifiedAt = new Date(Date.UTC(2026, 11, 1, 0, 0, ++touched))
    utimesSync(main, modifiedAt, modifiedAt)
    return statSync(main).mtimeMs
  }
  // A dev server with the plugin, which loads the main file with the compiler given each time
  const serve = ({ mode = 'dev', watched = true } = {}) => {
    let compile = async () => compiled
    const elm = plugin({ compiler: { compile: () => compile() } })
    if (watched) {
      const configureServer = elm.configureServer as (this: unknown, server: unknown) => void
      configureServer.call(undefined, {
        watcher: { emit: (event: string, file: string) => told.push(`${event} ${file}`) },
      })
    }
    const context = {
      environment: {
        mode,
        // Not 'serve', which would check the files against server.fs.allow of a whole config of Vite
        config: { command: 'build' },
        hot: { send: (payload: (typeof sent)[number]) => sent.push(payload) },
        moduleGraph: { getModuleById: () => ({ url: '/src/Main.elm' }) },
      },
      addWatchFile: () => {},
      warn: () => {},
    }
    const hook = elm.load as (this: unknown, id: string) => Promise<{ code: string }>
    return (compiler: () => Promise<string> = async () => compiled) => {
      compile = compiler
      // As Vite gives it: with forward slashes on Windows as well
      return hook.call(context, main.split(path.sep).join('/'))
    }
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
    told = []
    sent = []
    touched = 0
    touch()
  })

  afterEach(() => {
    rmSync(project, { recursive: true, force: true })
  })

  test('tells the watcher nothing while no file changes', async () => {
    const loaded = await serve()()

    expect(modifiedIn(loaded)).toBe(statSync(main).mtimeMs)
    expect(told).toEqual([])
  })

  test('tells the watcher of a file that changed while compiling, which it may have left out', async () => {
    const before = statSync(main).mtimeMs
    const loaded = await serve()(async () => {
      touch()
      return compiled
    })

    expect(told).toEqual([`change ${main}`])
    // Of before compiling, as this may not have what came during it
    expect(modifiedIn(loaded)).toBe(before)
  })

  test('tells the page of an error, with when the files it compiled were modified', async () => {
    const loading = serve()(async () => {
      throw new Error('still wrong')
    })

    await expect(loading).rejects.toThrow('still wrong')
    expect(sent).toMatchObject([
      { event: 'vite-plugin-elm:error', data: { file: '/src/Main.elm', modified: statSync(main).mtimeMs } },
    ])
    expect(told).toEqual([])
  })

  test('tells the watcher when compiling fails as well, and not the page of an error between two states', async () => {
    const loading = serve()(async () => {
      touch()
      throw new Error('of what the file was then')
    })

    await expect(loading).rejects.toThrow('of what the file was then')
    expect(told).toEqual([`change ${main}`])
    expect(sent).toEqual([])
  })

  test('tells every time for files that keep changing, the last of them as well, and nothing once they stop', async () => {
    const load = serve()
    const changing = async () => {
      touch()
      return compiled
    }
    // As when saving on and on, where the watcher may leave the last save out
    for (let i = 0; i < 10; i++) await load(changing)
    expect(told).toHaveLength(10)

    await load()
    expect(told).toHaveLength(10)
  })

  test('tells nothing in a build, or with no dev server', async () => {
    const changing = async () => {
      touch()
      return compiled
    }
    await serve({ mode: 'build' })(changing)
    await serve({ watched: false })(changing)

    expect(told).toEqual([])
  })
})
