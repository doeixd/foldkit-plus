/**
 * The TypeScript 6 programs the type census reads: the package's published
 * entries as `scripts/metakit-inventory.mjs` builds them, and small virtual
 * ones for the census's self-test. A program's host reads source through
 * `typescriptMutation`, so a `pnpm mutate` edit of `src` reaches the census
 * the way it reaches a module Vite loads.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-6'
import { typescriptMutation } from '../../../../scripts/mutation-plugin.mjs'
import type { Entry } from './typeCensus.js'

const packageDir = new URL('../../', import.meta.url)

/** The package's published entries, by their `foldkit-plus:source` files. */
export const publishedEntries = (): ReadonlyArray<Entry> => {
  const { name, exports } = JSON.parse(readFileSync(new URL('package.json', packageDir), 'utf8'))
  return Object.keys(exports).map(subpath => {
    const source = exports[subpath]['foldkit-plus:source']
    if (typeof source !== 'string') throw new Error(`${subpath} needs a foldkit-plus:source export`)
    return {
      specifier: name + subpath.slice(1),
      file: fileURLToPath(new URL(source, packageDir)).replace(/\\/g, '/'),
    }
  })
}

export const srcDirectory = fileURLToPath(new URL('src/', packageDir)).replace(/\\/g, '/')

/** The program of every published entry, plus `extraRoots` (the table files). */
export const publishedProgram = (extraRoots: ReadonlyArray<string> = []): ts.Program => {
  const config = ts.getParsedCommandLineOfConfigFile(
    fileURLToPath(new URL('tsconfig.json', packageDir)),
    { noEmit: true },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      },
    },
  )
  if (config === undefined) throw new Error('metakit tsconfig did not parse')
  const host = typescriptMutation(ts.createCompilerHost(config.options))
  return ts.createProgram({
    rootNames: [...publishedEntries().map(entry => entry.file), ...extraRoots],
    options: config.options,
    host,
  })
}

/** A program over in-memory files (paths under `/fixture/`), for the self-test. */
export const virtualProgram = (files: Readonly<Record<string, string>>): ts.Program => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    types: [],
  }
  const base = ts.createCompilerHost(options)
  const host: ts.CompilerHost = {
    ...base,
    fileExists: path => path in files || base.fileExists(path),
    directoryExists: path => path.startsWith('/fixture') || base.directoryExists?.(path) === true,
    readFile: path => files[path] ?? base.readFile(path),
    getSourceFile: (path, languageVersion, ...rest) =>
      path in files
        ? ts.createSourceFile(path, files[path]!, languageVersion, true)
        : base.getSourceFile(path, languageVersion, ...rest),
  }
  return ts.createProgram({
    rootNames: Object.keys(files).filter(f => f.endsWith('index.ts')),
    options,
    host,
  })
}
