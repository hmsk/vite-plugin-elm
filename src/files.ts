import { statSync } from 'fs'
import { stat } from 'fs/promises'

export const isFile = (pathname: string) => statSync(pathname, { throwIfNoEntry: false })?.isFile() ?? false

/**
 * When each of the files was modified, as `mtimeMs` of `fs.stat` gives it, or undefined for one that isn't there.
 */
export const modifications = async (files: string[]): Promise<Map<string, number | undefined>> =>
  new Map(
    await Promise.all(
      files.map((file) =>
        stat(file).then(
          ({ mtimeMs }): [string, number | undefined] => [file, mtimeMs],
          (): [string, number | undefined] => [file, undefined],
        ),
      ),
    ),
  )

/**
 * When the newest of the files was modified, or undefined with none of them there.
 */
export const latestModification = async (files: string[]): Promise<number | undefined> => {
  const known = [...(await modifications(files)).values()].filter((time) => time !== undefined)
  return known.length > 0 ? Math.max(...known) : undefined
}
