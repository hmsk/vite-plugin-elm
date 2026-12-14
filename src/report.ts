import { mkdir, readFile, rm, writeFile } from 'fs/promises'
import path from 'path'

import { ElmCompileError, renderReport, type Report } from './elmMake.js'

export interface ReportedError {
  // The main files of a compilation, relative to the directory having elm.json
  targets: string[]
  // As the Elm CLI prints it, without colors
  message: string
  // What `elm make --report=json` gave, or null for other failures (e.g. of `postprocess`)
  report: Report | null
}

// Where compile errors go for tools and AI agents to read. Elm projects already keep elm-stuff out of version control
export const reportPath = (elmJsonDirectory: string) =>
  path.join(elmJsonDirectory, 'elm-stuff', 'vite-plugin-elm', 'report.json')

/**
 * Replaces what the report file says about compiling `targets` with `error`, or with nothing when they compiled.
 * The file holds the errors of every compilation failing now, and goes away when there are none.
 */
export const updateReport = async (elmJsonDirectory: string, targets: string[], error?: unknown): Promise<void> => {
  const file = reportPath(elmJsonDirectory)
  const relativeTargets = targets.map((target) => path.relative(elmJsonDirectory, target))
  const key = JSON.stringify(relativeTargets)

  let errors: ReportedError[] = []
  try {
    errors = (JSON.parse(await readFile(file, 'utf8')) as { errors: ReportedError[] }).errors
  } catch {
    // None so far, or one that can't be read, which this replaces
  }
  const others = errors.filter((reported) => JSON.stringify(reported.targets) !== key)
  // Nothing to write when everything compiles, which is most of the time
  if (error === undefined && others.length === errors.length) return

  if (error !== undefined) {
    others.push(
      error instanceof ElmCompileError
        ? {
            targets: relativeTargets,
            message: renderReport(error.report, elmJsonDirectory, false),
            report: error.report,
          }
        : { targets: relativeTargets, message: error instanceof Error ? error.message : String(error), report: null },
    )
  }
  if (others.length === 0) {
    await rm(file, { force: true })
  } else {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify({ errors: others }, null, 2)}\n`)
  }
}
