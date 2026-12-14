import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ElmCompileError, toCompileError } from './elmMake.js'
import { reportPath, updateReport } from './report.js'

describe('updateReport', () => {
  let project: string
  const main = () => path.join(project, 'src', 'Main.elm')
  const side = () => path.join(project, 'src', 'Side.elm')
  const compileError = () =>
    toCompileError(
      JSON.stringify({
        type: 'compile-errors',
        errors: [
          {
            path: main(),
            name: 'Main',
            problems: [
              {
                title: 'TYPE MISMATCH',
                region: { start: { line: 3, column: 1 }, end: { line: 3, column: 2 } },
                message: ['The ', { bold: true, underline: false, color: 'RED', string: '(++)' }, ' operator'],
              },
            ],
          },
        ],
      }),
      project,
      true,
    )
  const read = () => JSON.parse(readFileSync(reportPath(project), 'utf8'))

  beforeEach(() => {
    project = mkdtempSync(path.join(tmpdir(), 'vite-plugin-elm-report-'))
  })

  afterEach(() => {
    rmSync(project, { recursive: true, force: true })
  })

  it('writes nothing while everything compiles', async () => {
    await updateReport(project, [main()])
    expect(existsSync(reportPath(project))).toBe(false)
  })

  it('writes the report of elm make, and the message without colors', async () => {
    const error = compileError()
    await updateReport(project, [main()], error)
    const [reported] = read().errors
    expect(reported.targets).toEqual([path.join('src', 'Main.elm')])
    expect(reported.report).toEqual((error as ElmCompileError).report)
    expect(reported.message).toMatch(/^-- TYPE MISMATCH -+ src.Main\.elm\n\nThe \(\+\+\) operator$/)
  })

  it('writes other failures with their message', async () => {
    await updateReport(project, [main()], new Error('Failed to run postprocess: boom'))
    expect(read().errors).toEqual([
      { targets: [path.join('src', 'Main.elm')], message: 'Failed to run postprocess: boom', report: null },
    ])
  })

  it('keeps the errors of other compilations, and removes the file when all compile', async () => {
    await updateReport(project, [main()], compileError())
    await updateReport(project, [side()], new Error('elm make failed'))
    expect(read().errors.map(({ targets }: { targets: string[] }) => targets)).toEqual([
      [path.join('src', 'Main.elm')],
      [path.join('src', 'Side.elm')],
    ])

    await updateReport(project, [main()])
    expect(read().errors.map(({ targets }: { targets: string[] }) => targets)).toEqual([[path.join('src', 'Side.elm')]])

    await updateReport(project, [side()])
    expect(existsSync(reportPath(project))).toBe(false)
  })
})
