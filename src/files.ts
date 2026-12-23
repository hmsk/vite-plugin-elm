import { createHash } from 'crypto'
import { statSync } from 'fs'
import { readFile, stat } from 'fs/promises'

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

/**
 * What the files are now: when each of them was modified, and a key that is the same only for the same contents.
 */
export const snapshot = async (
  files: string[],
): Promise<{ modified: Map<string, number | undefined>; key: string }> => {
  const [modified, contents] = await Promise.all([
    modifications(files),
    Promise.all(files.map((file) => readFile(file).catch(() => undefined))),
  ])
  const hash = createHash('sha256')
  files.forEach((file, i) => {
    const content = contents[i]
    // With the length, for the end of one file and the start of the next not to pass for each other
    hash.update(`${file}\0${content === undefined ? -1 : content.length}\0`)
    if (content !== undefined) hash.update(content)
  })
  return { modified, key: hash.digest('hex') }
}
