import { statSync } from 'fs'
import { stat } from 'fs/promises'

export const isFile = (pathname: string) => statSync(pathname, { throwIfNoEntry: false })?.isFile() ?? false

/**
 * When the newest of the files was modified, as `mtimeMs` of `fs.stat` gives it, or undefined with none of them there.
 */
export const latestModification = async (files: string[]): Promise<number | undefined> => {
  const times = await Promise.all(
    files.map((file) =>
      stat(file).then(
        ({ mtimeMs }) => mtimeMs,
        () => undefined,
      ),
    ),
  )
  const known = times.filter((time) => time !== undefined)
  return known.length > 0 ? Math.max(...known) : undefined
}
