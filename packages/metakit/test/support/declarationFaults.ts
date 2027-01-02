import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-6'
import { typescriptMutation } from '../../../../scripts/mutation-plugin.mjs'

const slashes = (path: string) => path.replace(/\\/g, '/')
const packageDir = slashes(fileURLToPath(new URL('../../', import.meta.url)))
const effectDir = `${slashes(dirname(createRequire(import.meta.url).resolve('effect/package.json')))}/`
const app = '/library'
const installed = {
  [`${app}/node_modules/@doeixd/metakit/`]: packageDir,
  [`${app}/node_modules/effect/`]: effectDir,
}

/** `path` on the disk, where it is in a package `/library` has installed. */
const onDisk = (path: string): string => {
  const found = Object.entries(installed).find(([at]) => `${path}/`.startsWith(at))
  return found === undefined ? path : found[1] + path.slice(found[0].length)
}

/**
 * What the compiler says of `source`, a module of a library that has this
 * package installed, when it checks it and writes its declarations. A type it
 * infers that no entry exports cannot be named there (TS4023, TS2742), and
 * nothing in this repository's own typecheck says so.
 */
export const declarationFaults = (source: string): ReadonlyArray<string> => {
  const file = `${app}/index.ts`
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    exactOptionalPropertyTypes: true,
    skipLibCheck: true,
    declaration: true,
    emitDeclarationOnly: true,
    types: [],
    customConditions: ['foldkit-plus:source'],
  }
  const base = typescriptMutation(ts.createCompilerHost(options))
  const program = ts.createProgram({
    rootNames: [file],
    options,
    host: {
      ...base,
      getCurrentDirectory: () => app,
      fileExists: path => path === file || base.fileExists(onDisk(path)),
      readFile: path => (path === file ? source : base.readFile(onDisk(path))),
      directoryExists: path =>
        Object.keys(installed).some(at => at.startsWith(`${path}/`)) ||
        ts.sys.directoryExists(onDisk(path)),
      realpath: path => path,
      getSourceFile: (path, target) =>
        path === file
          ? ts.createSourceFile(path, source, target)
          : base.getSourceFile(onDisk(path), target),
    },
  })
  const root = program.getSourceFile(file)
  if (root === undefined) throw new Error(`no module ${file}`)
  return [...program.getSemanticDiagnostics(root), ...program.getDeclarationDiagnostics(root)].map(
    ({ code, messageText }) => `TS${code} ${ts.flattenDiagnosticMessageText(messageText, ' ')}`,
  )
}
