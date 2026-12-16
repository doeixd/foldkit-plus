/**
 * An export names its consumer, or it is deleted (rule 34; W12 item 68 phase 1).
 *
 * A candidate is an exported name that no other file of `src` or `test` mentions
 * and that no entry of `package.json` reaches by re-exports (a star or a
 * namespace re-export reaches every name; a named one reaches the names it
 * lists). A candidate is dead or a deliberate export kept for a consumer this
 * census cannot see, listed below with its consumer and its reason. The list
 * only shrinks: a new candidate fails, and so does a listed entry that is no
 * longer a candidate.
 *
 * The name search is textual, so a name mentioned in a comment or a document is
 * counted as a consumer: the census may miss dead exports; it never flags a
 * live one. Type surface re-exported by an entry is public by the walk above.
 *
 * Also here: no two live passes bear one dotted `metakit.*` id (`Pipeline.identity`
 * joins them into a cache key, and `LowerUnsupportedError` names one in a message).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript-6'
import { describe, expect, test } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

/** Candidates kept deliberately, each with the consumer this census cannot see. */
const deliberate: Readonly<Record<string, string>> = {}

/** Tracked TypeScript files under `dir`: untracked work in flight is not the census's to judge. */
const sourceFiles = (dir: URL): ReadonlyArray<string> =>
  execFileSync('git', ['ls-files', dir.pathname.endsWith('/src/') ? 'src' : 'test'], {
    cwd: packageDir,
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .map(file => file.replace(/^(src|test)\//, ''))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))

const testDir = new URL('test/', packageDir)
const srcFiles = sourceFiles(srcDir)
const testFiles = sourceFiles(testDir)

const contents = new Map<string, string>()
for (const file of srcFiles) contents.set(file, read(file, srcDir))
for (const file of testFiles) contents.set(file, read(file, testDir))

interface ReExport {
  readonly from: string
  readonly names: ReadonlyArray<readonly [local: string, exported: string]> | '*'
}
interface Info {
  readonly declared: ReadonlyArray<string>
  readonly reexports: ReadonlyArray<ReExport>
  readonly imports: ReadonlyMap<string, readonly [from: string, name: string]>
  readonly localExports: ReadonlyArray<string>
}

const srcPrefix = new URL('./', srcDir).pathname
const resolve = (file: string, from: string): string => {
  const joined = new URL(from, new URL(file, srcDir)).pathname
  const relative = joined.startsWith(srcPrefix) ? joined.slice(srcPrefix.length) : joined
  return relative.endsWith('.js') ? relative.slice(0, -3) + '.ts' : relative
}

const infoOf = (file: string, text: string): Info => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const declared: Array<string> = []
  const reexports: Array<ReExport> = []
  const imports = new Map<string, readonly [string, string]>()
  const localExports: Array<string> = []
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
      const from = (statement.moduleSpecifier as ts.StringLiteral).text
      const bindings = statement.importClause.namedBindings
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements)
          imports.set(element.name.text, [from, (element.propertyName ?? element.name).text])
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        imports.set(bindings.name.text, [from, '*'])
      }
      continue
    }
    if (ts.isExportDeclaration(statement)) {
      const from =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : undefined
      if (from === undefined) continue
      if (statement.exportClause === undefined || ts.isNamespaceExport(statement.exportClause)) {
        reexports.push({ from, names: '*' })
      } else if (ts.isNamedExports(statement.exportClause)) {
        reexports.push({
          from,
          names: statement.exportClause.elements.map(element => [
            (element.propertyName ?? element.name).text,
            element.name.text,
          ]),
        })
      }
      continue
    }
    const isExported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) === true
    if (!isExported) continue
    if (
      ts.isVariableStatement(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      if (ts.isVariableStatement(statement)) {
        for (const decl of statement.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) declared.push(decl.name.text)
        }
      } else if (statement.name !== undefined) declared.push(statement.name.text)
    }
  }
  // `export { a, b as c }` with no module specifier: re-export of a local binding.
  for (const statement of sf.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    )
      for (const element of statement.exportClause.elements) localExports.push(element.name.text)
  }
  return { declared, reexports, imports, localExports }
}

const infos = new Map<string, Info>()
for (const file of srcFiles) infos.set(file, infoOf(file, contents.get(file)!))

/** Every name an entry of `package.json` makes public, per source file. */
const publicNames = (): ReadonlyMap<string, ReadonlySet<string>> => {
  const manifest = JSON.parse(read('package.json'))
  const out = new Map<string, Set<string>>()
  const queue: Array<string> = []
  const full = new Set<string>()
  for (const entry of Object.values(manifest.exports)) {
    const source = (entry as { 'foldkit-plus:source'?: string })['foldkit-plus:source']
    if (typeof source === 'string') {
      const file = source.replace(/^\.\/src\//, '')
      queue.push(file)
      full.add(file)
    }
  }
  const visited = new Set<string>()
  for (const file of queue) {
    if (visited.has(file)) continue
    visited.add(file)
    const info = infos.get(file)
    if (info === undefined) continue
    const names = out.get(file) ?? new Set<string>()
    out.set(file, names)
    if (full.has(file)) for (const name of info.declared) names.add(name)
    for (const reexport of info.reexports) {
      const target = resolve(file, reexport.from)
      queue.push(target)
      if (reexport.names === '*') {
        full.add(target)
        const targetInfo = infos.get(target)
        const targetNames = out.get(target) ?? new Set<string>()
        out.set(target, targetNames)
        for (const name of targetInfo?.declared ?? []) targetNames.add(name)
      } else {
        const targetNames = out.get(target) ?? new Set<string>()
        out.set(target, targetNames)
        for (const [local] of reexport.names) targetNames.add(local)
      }
    }
    for (const name of info.localExports) {
      const binding = info.imports.get(name)
      if (binding === undefined) {
        names.add(name)
        continue
      }
      const target = resolve(file, binding[0])
      queue.push(target)
      const targetNames = out.get(target) ?? new Set<string>()
      out.set(target, targetNames)
      targetNames.add(binding[1])
    }
  }
  return out
}

const candidates = (): ReadonlyArray<string> => {
  const publics = publicNames()
  const found: Array<string> = []
  for (const [file, info] of infos) {
    const publicsHere = publics.get(file)
    for (const name of info.declared) {
      if (publicsHere?.has(name) === true) continue
      const word = new RegExp(`\\b${name}\\b`)
      const mentionedElsewhere = [...contents].some(
        ([other, text]) => other !== file && word.test(text),
      )
      if (!mentionedElsewhere) found.push(`${file} :: ${name}`)
    }
  }
  return found.sort()
}

describe('exports census (rule 34; W12 item 68 phase 1)', () => {
  test('no export has no consumer, beyond the deliberate list', () => {
    const found = candidates()
    expect(found.filter(name => deliberate[name] === undefined)).toEqual([])
    for (const listed of Object.keys(deliberate)) {
      expect(found, `${listed} is no longer a candidate: remove its entry`).toContain(listed)
      expect(deliberate[listed]!.length, `${listed} must name its consumer`).toBeGreaterThan(20)
    }
  })

  test('no two live passes bear one dotted metakit.* id', () => {
    const ids = new Map<string, Array<string>>()
    const dotted = /'metakit\.[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*'/g
    for (const file of srcFiles) {
      const text = contents.get(file)!
      for (const match of text.matchAll(dotted)) {
        const at = ids.get(match[0]) ?? []
        at.push(file)
        ids.set(match[0], at)
      }
    }
    const duplicates = [...ids].filter(([, at]) => at.length > 1)
    expect(duplicates).toEqual([])
  })
})
