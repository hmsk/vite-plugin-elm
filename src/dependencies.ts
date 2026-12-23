import { readFileSync } from 'fs'
import path from 'path'

import { isFile } from './files.js'

const MODULE_NAME = /^\p{Lu}[\p{L}\p{N}_]*(?:\.\p{Lu}[\p{L}\p{N}_]*)*/u

// Blanks out `-- line` and nested `{- block -}` comments, keeping line breaks and columns
const blankComments = (source: string): string => {
  let result = ''
  let depth = 0
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    const next = source[i + 1]
    if (depth === 0 && char === '-' && next === '-') {
      while (i < source.length && source[i] !== '\n') {
        result += ' '
        i++
      }
      if (i < source.length) result += '\n'
    } else if (char === '{' && next === '-') {
      depth++
      result += '  '
      i++
    } else if (depth > 0 && char === '-' && next === '}') {
      depth--
      result += '  '
      i++
    } else {
      result += depth > 0 && char !== '\n' ? ' ' : char
    }
  }
  return result
}

const MODULE_DECLARATION = /^(?:(?:port|effect)\s+)?module\s+/

// Top-level constructs, which start at column 0, and continue on indented lines
const statementsOf = (source: string): string[] => {
  const statements: string[] = []
  for (const line of blankComments(source.replace(/\r\n?/g, '\n')).split('\n')) {
    if (line.trim() === '') continue
    if (/^\s/.test(line)) {
      if (statements.length > 0) statements[statements.length - 1] += ` ${line.trim()}`
    } else {
      statements.push(line)
    }
  }
  return statements
}

// The name an Elm module declares, which is its path in the exported `Elm`. Without a declaration, it's Main
export const parseModuleName = (source: string): string | undefined => {
  const [first = ''] = statementsOf(source)
  const declaration = first.match(MODULE_DECLARATION)
  return declaration ? first.slice(declaration[0].length).match(MODULE_NAME)?.[0] : 'Main'
}

// Module names imported by an Elm module. Only reads its header, i.e. the module declaration and imports.
export const parseImports = (source: string): string[] => {
  const imports: string[] = []
  for (const statement of statementsOf(source)) {
    if (MODULE_DECLARATION.test(statement)) continue
    const imported = statement.match(/^import\s+(.*)/)?.[1].match(MODULE_NAME)?.[0]
    // The first declaration ends the header
    if (!imported) break
    imports.push(imported)
  }
  return imports
}

const sourceDirectoriesOf = (elmJsonDirectory: string): string[] => {
  const elmJson = JSON.parse(readFileSync(path.join(elmJsonDirectory, 'elm.json'), 'utf8'))
  const directories: string[] = elmJson.type === 'package' ? ['src'] : (elmJson['source-directories'] ?? [])
  return directories.map((directory) => path.resolve(elmJsonDirectory, directory))
}

// Local Elm files the given module depends on, directly or indirectly, as `dependencies`. Imports of packages are
// skipped. `absent` has where each module that isn't among the local ones would be found once it's made: of packages
// too, as an import alone doesn't tell them from a local module that isn't there yet
export const findLocalModules = (
  target: string,
  elmJsonDirectory: string | undefined,
): { dependencies: string[]; absent: string[] } => {
  if (!elmJsonDirectory) return { dependencies: [], absent: [] }
  const sourceDirectories = sourceDirectoriesOf(elmJsonDirectory)

  const main = path.resolve(target)
  const visited = new Set([main])
  const absent = new Set<string>()
  const queue = [main]
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    let source: string
    try {
      source = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const moduleName of parseImports(source)) {
      const relativePath = `${moduleName.split('.').join(path.sep)}.elm`
      const candidates = sourceDirectories.map((directory) => path.join(directory, relativePath))
      const dependency = candidates.find((candidate) => isFile(candidate))
      if (!dependency) {
        for (const candidate of candidates) absent.add(candidate)
      } else if (!visited.has(dependency)) {
        visited.add(dependency)
        queue.push(dependency)
      }
    }
  }
  visited.delete(main)
  return { dependencies: [...visited], absent: [...absent] }
}

export const findLocalDependencies = (target: string, elmJsonDirectory: string | undefined): string[] =>
  findLocalModules(target, elmJsonDirectory).dependencies
