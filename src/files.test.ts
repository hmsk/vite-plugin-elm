import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { latestModification, modifications, snapshot } from './files.js'

describe('latestModification', () => {
  let directory: string
  const write = (name: string, modifiedAt: Date) => {
    const file = path.join(directory, name)
    writeFileSync(file, '')
    utimesSync(file, modifiedAt, modifiedAt)
    return file
  }

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'vite-plugin-elm-files-'))
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  it('gives when the newest of the files was modified, as fs.stat tells it', async () => {
    const older = write('Older.elm', new Date('2026-12-01T00:00:00.000Z'))
    const newer = write('Newer.elm', new Date('2026-12-02T00:00:00.123Z'))

    expect(await latestModification([older, newer])).toBe(statSync(newer).mtimeMs)
    expect(await latestModification([newer, older])).toBe(statSync(newer).mtimeMs)
  })

  it('leaves out files that are not there', async () => {
    const file = write('Main.elm', new Date('2026-12-01T00:00:00.000Z'))

    expect(await latestModification([path.join(directory, 'Gone.elm'), file])).toBe(statSync(file).mtimeMs)
    expect(await latestModification([path.join(directory, 'Gone.elm')])).toBeUndefined()
    expect(await latestModification([])).toBeUndefined()
  })

  it('gives when each of the files was modified, and undefined for one that is not there', async () => {
    const file = write('Main.elm', new Date('2026-12-01T00:00:00.000Z'))
    const gone = path.join(directory, 'Gone.elm')

    expect([...(await modifications([file, gone]))]).toEqual([
      [file, statSync(file).mtimeMs],
      [gone, undefined],
    ])
  })

  describe('snapshot', () => {
    it('gives the same key for the same contents, whenever the files were modified', async () => {
      const file = write('Main.elm', new Date('2026-12-01T00:00:00.000Z'))
      const before = await snapshot([file])
      utimesSync(file, new Date('2026-12-02T00:00:00.000Z'), new Date('2026-12-02T00:00:00.000Z'))
      const after = await snapshot([file])

      expect(after.key).toBe(before.key)
      expect(before.modified.get(file)).toBe(Date.parse('2026-12-01T00:00:00.000Z'))
      expect(after.modified.get(file)).toBe(Date.parse('2026-12-02T00:00:00.000Z'))
    })

    it('gives another key for other contents, another file, or one that is not there', async () => {
      const main = write('Main.elm', new Date('2026-12-01T00:00:00.000Z'))
      const side = write('Side.elm', new Date('2026-12-01T00:00:00.000Z'))
      const gone = path.join(directory, 'Gone.elm')
      const keys = [(await snapshot([main])).key, (await snapshot([side])).key, (await snapshot([main, gone])).key]
      writeFileSync(main, 'edited')
      keys.push((await snapshot([main])).key)

      expect(new Set(keys).size).toBe(4)
    })

    it('tells where one file ends and the next starts', async () => {
      const main = write('Main.elm', new Date('2026-12-01T00:00:00.000Z'))
      const side = write('Side.elm', new Date('2026-12-01T00:00:00.000Z'))
      writeFileSync(main, 'ab')
      writeFileSync(side, 'c')
      const { key } = await snapshot([main, side])
      writeFileSync(main, 'a')
      writeFileSync(side, 'bc')

      expect((await snapshot([main, side])).key).not.toBe(key)
    })
  })
})
