import { mkdir, readFile, writeFile } from 'fs/promises'
import path from 'path'

import { reportPath } from './report.js'

export interface Compilation {
  // The main files of the compilation, relative to the directory having elm.json
  targets: string[]
  ok: boolean
  // When it finished, in ISO 8601
  at: string
}

// Next to the report, which is there only while compiling fails, so it can't tell compiled from not compiled yet
export const statusPath = (elmJsonDirectory: string) =>
  path.join(path.dirname(reportPath(elmJsonDirectory)), 'status.json')

/**
 * Replaces what the status file says about compiling `targets` with how it went now.
 * The file holds the last compilation of every set of targets, and stays.
 */
export const updateStatus = async (
  elmJsonDirectory: string,
  targets: string[],
  ok: boolean,
  at = new Date(),
): Promise<void> => {
  const file = statusPath(elmJsonDirectory)
  const relativeTargets = targets.map((target) => path.relative(elmJsonDirectory, target))
  const key = JSON.stringify(relativeTargets)

  let compilations: Compilation[] = []
  try {
    compilations = (JSON.parse(await readFile(file, 'utf8')) as { compilations: Compilation[] }).compilations
  } catch {
    // None so far, or one that can't be read, which this replaces
  }
  const others = compilations.filter((compilation) => JSON.stringify(compilation.targets) !== key)

  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(
    file,
    `${JSON.stringify({ compilations: [...others, { targets: relativeTargets, ok, at: at.toISOString() }] }, null, 2)}\n`,
  )
}
