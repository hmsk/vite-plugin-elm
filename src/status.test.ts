import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { reportPath } from './report.js'
import { statusPath, updateStatus } from './status.js'

describe('updateStatus', () => {
  let project: string
  const main = () => path.join(project, 'src', 'Main.elm')
  const side = () => path.join(project, 'src', 'Side.elm')
  const read = () => JSON.parse(readFileSync(statusPath(project), 'utf8'))

  beforeEach(() => {
    project = mkdtempSync(path.join(tmpdir(), 'vite-plugin-elm-status-'))
  })

  afterEach(() => {
    rmSync(project, { recursive: true, force: true })
  })

  it('is next to the report', () => {
    expect(path.dirname(statusPath(project))).toBe(path.dirname(reportPath(project)))
    expect(path.basename(statusPath(project))).toBe('status.json')
  })

  it('writes that the targets compiled, and when', async () => {
    const before = Date.now()
    await updateStatus(project, [main(), side()], true)
    const { compilations } = read()
    expect(compilations).toEqual([
      { targets: [path.join('src', 'Main.elm'), path.join('src', 'Side.elm')], ok: true, at: expect.any(String) },
    ])
    expect(new Date(compilations[0].at).toISOString()).toBe(compilations[0].at)
    expect(Date.parse(compilations[0].at)).toBeGreaterThanOrEqual(before)
    expect(Date.parse(compilations[0].at)).toBeLessThanOrEqual(Date.now())
  })

  it('replaces what it said about the targets, whether they compile or fail', async () => {
    await updateStatus(project, [main()], true, new Date('2026-12-20T05:09:26.542Z'))
    await updateStatus(project, [main()], false, new Date('2026-12-20T05:09:30.000Z'))
    expect(read()).toEqual({
      compilations: [{ targets: [path.join('src', 'Main.elm')], ok: false, at: '2026-12-20T05:09:30.000Z' }],
    })

    await updateStatus(project, [main()], true, new Date('2026-12-20T05:09:40.000Z'))
    expect(read()).toEqual({
      compilations: [{ targets: [path.join('src', 'Main.elm')], ok: true, at: '2026-12-20T05:09:40.000Z' }],
    })
  })

  it('keeps the compilations of other targets', async () => {
    await updateStatus(project, [main()], true, new Date('2026-12-20T05:09:26.542Z'))
    await updateStatus(project, [side()], false, new Date('2026-12-20T05:09:27.000Z'))
    // Not the same compilation as of Main.elm alone
    await updateStatus(project, [main(), side()], true, new Date('2026-12-20T05:09:28.000Z'))
    await updateStatus(project, [main()], false, new Date('2026-12-20T05:09:29.000Z'))

    expect(read().compilations).toEqual([
      { targets: [path.join('src', 'Side.elm')], ok: false, at: '2026-12-20T05:09:27.000Z' },
      {
        targets: [path.join('src', 'Main.elm'), path.join('src', 'Side.elm')],
        ok: true,
        at: '2026-12-20T05:09:28.000Z',
      },
      { targets: [path.join('src', 'Main.elm')], ok: false, at: '2026-12-20T05:09:29.000Z' },
    ])
  })

  it('replaces a file that can not be read', async () => {
    mkdirSync(path.dirname(statusPath(project)), { recursive: true })
    writeFileSync(statusPath(project), '{ "compilations": [')
    await updateStatus(project, [main()], true)
    expect(read().compilations).toHaveLength(1)
  })
})
