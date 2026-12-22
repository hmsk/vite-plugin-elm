import { mkdtemp, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { x } from 'tinyexec'

import { isFile } from './files.js'

export interface ElmMakeOptions {
  // Directory having elm.json, where `elm make` runs
  cwd: string
  debug: boolean
  optimize: boolean
  // Defaults to `elm` in node_modules/.bin of cwd or its ancestors, then in PATH
  pathToElm?: string
}

type MessageChunk = string | { bold: boolean; underline: boolean; color: string | null; string: string }

interface Region {
  start: { line: number; column: number }
  end: { line: number; column: number }
}

// The shape `elm make --report=json` writes to stderr
export type Report =
  | { type: 'error'; path: string | null; title: string; message: MessageChunk[] }
  | {
      type: 'compile-errors'
      errors: { path: string; name: string; problems: { title: string; region: Region; message: MessageChunk[] }[] }[]
    }

export class ElmCompileError extends Error {
  readonly title: string
  // What `elm make --report=json` gave
  readonly report: Report
  // Picked up by Vite to point at the source
  readonly id?: string
  readonly loc?: { file: string; line: number; column: number }

  constructor(message: string, report: Report, title: string, location?: { file: string } & Region['start']) {
    super(message)
    this.name = 'ElmCompileError'
    // It's about the Elm code, so the plugin's stack trace is just noise next to it
    this.stack = `${this.name}: ${message}`
    this.report = report
    this.title = title
    if (location) {
      this.id = location.file
      this.loc = location
    }
  }
}

const ansiColors: Record<string, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
}

const renderChunk = (chunk: MessageChunk, colored: boolean): string => {
  if (typeof chunk === 'string' || !colored) return typeof chunk === 'string' ? chunk : chunk.string
  const codes: number[] = []
  if (chunk.bold) codes.push(1)
  if (chunk.underline) codes.push(4)
  // Elm uses upper case for vivid colors
  const color = chunk.color && ansiColors[chunk.color.toLowerCase()]
  if (color) codes.push(chunk.color === chunk.color?.toUpperCase() ? color + 60 : color)
  return codes.length > 0 ? `\x1b[${codes.join(';')}m${chunk.string}\x1b[0m` : chunk.string
}

const renderProblem = (title: string, file: string | null, message: MessageChunk[], colored: boolean): string => {
  const header = `-- ${title} `.padEnd(80 - (file?.length ?? 0) - 1, '-') + (file ? ` ${file}` : '')
  return `${colored ? `\x1b[36m${header}\x1b[0m` : header}\n\n${message.map((chunk) => renderChunk(chunk, colored)).join('')}`
}

const problemsOf = (report: Report) =>
  report.type === 'error'
    ? [{ title: report.title, path: report.path, message: report.message, region: undefined }]
    : report.errors.flatMap((error) => error.problems.map((problem) => ({ ...problem, path: error.path })))

// The report as the Elm CLI prints it, with paths relative to cwd
export const renderReport = (report: Report, cwd: string, colored: boolean): string =>
  problemsOf(report)
    .map((problem) =>
      renderProblem(problem.title, problem.path && path.relative(cwd, problem.path), problem.message, colored),
    )
    .join('\n\n')

// Elm 0.19.2 counts the lines and columns of regions from 0 in its report, while its messages, Elm 0.19.1 and 0.19.3
// count them from 1
const countRegionsFromOne = (report: Report): Report => {
  if (report.type === 'error') return report
  const fromOne = ({ line, column }: Region['start']) => ({ line: line + 1, column: column + 1 })
  return {
    ...report,
    errors: report.errors.map((error) => ({
      ...error,
      problems: error.problems.map((problem) => ({
        ...problem,
        region: { start: fromOne(problem.region.start), end: fromOne(problem.region.end) },
      })),
    })),
  }
}

// `elmVersion` is `elm-version` in elm.json, which `elm make` requires an application to match
export const toCompileError = (
  stderr: string,
  cwd: string,
  colored = !process.env.NO_COLOR,
  elmVersion?: string,
): Error => {
  let report: Report
  try {
    // Elm may print other text (e.g. about a corrupted elm-stuff) before the JSON, and raw tabs inside it
    report = JSON.parse(stderr.slice(stderr.indexOf('{')).replace(/\t/g, '\\t'))
  } catch {
    return new Error(`elm make failed:\n${stderr}`)
  }
  if (elmVersion === '0.19.2') report = countRegionsFromOne(report)

  const [first] = problemsOf(report)
  return new ElmCompileError(
    renderReport(report, cwd, colored),
    report,
    first?.title ?? 'COMPILE ERROR',
    first?.path && first.region ? { file: first.path, ...first.region.start } : undefined,
  )
}

export const elmMake = async (targets: string[], options: ElmMakeOptions): Promise<string> => {
  const command = options.pathToElm ?? 'elm'
  const outputDirectory = await mkdtemp(path.join(tmpdir(), 'vite-plugin-elm-'))
  // Elm can't write JS to stdout
  const output = path.join(outputDirectory, 'elm.js')
  const args = [
    'make',
    // Relative paths keep the command line short, which matters on Windows
    ...targets.map((target) => path.relative(options.cwd, target)),
    `--output=${output}`,
    '--report=json',
    ...(options.debug ? ['--debug'] : []),
    ...(options.optimize ? ['--optimize'] : []),
  ]

  const make = async () => {
    const result = await run(command, args, options.cwd)
    if (result.exitCode !== 0) {
      throw toCompileError(result.stderr || result.stdout, options.cwd, undefined, await elmVersionOf(options.cwd))
    }
    return await readFile(output, 'utf8')
  }

  try {
    return await make().catch((error) => {
      if (!hasCrashedOnElmStuff(error)) throw error
      return make()
    })
  } finally {
    await rm(outputDirectory, { recursive: true, force: true })
  }
}

// Elm can crash on a busy machine while it initializes elm-stuff, e.g. after elm.json changes:
// https://github.com/elm/compiler/issues/2279
// The next run rebuilds what the crash left broken in elm-stuff. A crash isn't in a report, unlike compile errors,
// which may quote code having the same text
const hasCrashedOnElmStuff = (error: unknown): boolean =>
  error instanceof Error &&
  !(error instanceof ElmCompileError) &&
  /openBinaryFile: resource busy \(file is locked\)|thread blocked indefinitely in an MVar operation/.test(
    error.message,
  )

const elmVersionOf = async (cwd: string): Promise<string | undefined> => {
  try {
    const version = JSON.parse(await readFile(path.join(cwd, 'elm.json'), 'utf8'))['elm-version']
    return typeof version === 'string' ? version : undefined
  } catch {
    return undefined
  }
}

// On Windows, tinyexec runs a command it can't find through cmd.exe, which fails with a plain exit code
// instead of ENOENT. So look for it the same way tinyexec does: in cwd, node_modules/.bin of cwd and
// its ancestors, node's directory, then PATH, with an extension in PATHEXT.
export const commandExists = (command: string, cwd: string): boolean => {
  const nodeBins: string[] = []
  for (let directory = path.resolve(cwd); ; directory = path.dirname(directory)) {
    nodeBins.push(path.join(directory, 'node_modules', '.bin'))
    if (path.dirname(directory) === directory) break
  }
  const directories = /[\\/]/.test(command)
    ? ['']
    : [cwd, ...nodeBins, path.dirname(process.execPath), ...(process.env.PATH ?? '').split(path.delimiter)]
  const extensions = ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')]
  return directories.some((directory) =>
    extensions.some((extension) => isFile(path.resolve(cwd, directory, command + extension))),
  )
}

const commandNotFound = (command: string, cause: unknown) =>
  new Error(
    `Could not run \`${command}\`. Install elm in your project (npm i -D elm), or point the pathToElm option at an elm binary.`,
    { cause },
  )

const run = async (command: string, args: string[], cwd: string) => {
  let result: Awaited<ReturnType<typeof x>>
  try {
    result = await x(command, args, {
      throwOnError: false,
      nodeOptions: {
        cwd,
        // The Elm compiler can crash without a UTF-8 locale
        env: process.env.LANG ? undefined : { LANG: 'en_US.UTF-8' },
      },
    })
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') throw commandNotFound(command, e)
    throw e
  }
  if (process.platform === 'win32' && result.exitCode !== 0 && !commandExists(command, cwd)) {
    throw commandNotFound(command, result.stderr)
  }
  return result
}
