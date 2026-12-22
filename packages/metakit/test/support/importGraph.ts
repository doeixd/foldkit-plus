import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript-6'

const packageDir = new URL('../../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

const manifest: { name: string; exports: Record<string, { 'foldkit-plus:source': string }> } =
  JSON.parse(read('package.json'))

/** Each entry specifier of the package (`@doeixd/metakit/abstract`) and its source file under `src`. */
export const entries = new Map(
  Object.entries(manifest.exports).map(([subpath, entry]) => [
    manifest.name + subpath.slice(1),
    posix.relative('src', entry['foldkit-plus:source']),
  ]),
)

// Value edges only: type-only imports and exports are erased at emit time and
// carry no run-time initialization cycle, bundle cost or answer.
const isTypeOnlyImport = (node: ts.ImportDeclaration): boolean => {
  const clause = node.importClause
  if (!clause) return false
  if (clause.isTypeOnly) return true
  if (clause.name) return false
  const named = clause.namedBindings
  return Boolean(
    named &&
    ts.isNamedImports(named) &&
    named.elements.length > 0 &&
    named.elements.every(element => element.isTypeOnly),
  )
}

const isTypeOnlyExport = (node: ts.ExportDeclaration): boolean => {
  if (node.isTypeOnly) return true
  const clause = node.exportClause
  return Boolean(
    clause &&
    ts.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every(element => element.isTypeOnly),
  )
}

// Read once per test file: every caller reads the same tree.
let texts: ReadonlyMap<string, string> | undefined

/** The text of every module under `src`, by its path there, read once per run. */
export const loadSources = (): ReadonlyMap<string, string> =>
  (texts ??= new Map(
    readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
      const file = path.replaceAll('\\', '/')
      return isModule(file) ? [[file, read(file, srcDir)] as const] : []
    }),
  ))

const isModule = (file: string): boolean => file.endsWith('.ts') && !file.endsWith('.d.ts')

export const parse = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest)

/** Whitespace and comments, which may stand between any two words of an import. */
const gap = String.raw`(?:\s|/\*[^]*?\*/|//.*)*`
const dynamicImport = new RegExp(String.raw`\bimport${gap}\(`)
const specifier = new RegExp(String.raw`\b(?:from|import)${gap}(?:'[^'\n]*'|"[^"\n]*")`, 'g')

/**
 * `text` up to its last import: no edge is written after it, and parsing the
 * code there is most of what a graph costs. A match in a comment or a string
 * only keeps more of the text. A dynamic import may stand anywhere and take
 * any expression, so a text that has one is kept whole.
 */
const importing = (text: string): string => {
  if (dynamicImport.test(text)) return text
  let end = 0
  for (const found of text.matchAll(specifier)) end = found.index + found[0].length
  return text.slice(0, end)
}

const graphs = new WeakMap<ReadonlyMap<string, string>, Map<string, string[]>>()

/**
 * The value-import graph of `sources` (each file's text): each module and the modules it imports
 * at run time. Built once per `sources` and shared by every caller, so no caller changes it.
 */
export const buildGraph = (sources: ReadonlyMap<string, string>): Map<string, string[]> => {
  const known = graphs.get(sources)
  if (known !== undefined) return known
  const built = graphOf(sources)
  graphs.set(sources, built)
  return built
}

const graphOf = (sources: ReadonlyMap<string, string>): Map<string, string[]> => {
  const resolve = (importer: string, specifier: string): string | undefined => {
    if (!specifier.startsWith('.')) return entries.get(specifier)
    const target = posix.join(posix.dirname(importer), specifier).replace(/\.js$/, '.ts')
    return [target, `${target}.ts`, posix.join(target, 'index.ts')].find(candidate =>
      sources.has(candidate),
    )
  }

  const graph = new Map<string, string[]>()
  for (const [file, text] of sources) {
    if (!isModule(file)) continue
    const targets = new Set<string>()
    const addEdge = (specifier: string) => {
      const target = resolve(file, specifier)
      if (target) targets.add(target)
    }
    const visit = (node: ts.Node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        !isTypeOnlyImport(node)
      ) {
        addEdge(node.moduleSpecifier.text)
      }
      if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        !isTypeOnlyExport(node)
      ) {
        addEdge(node.moduleSpecifier.text)
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const [first] = node.arguments
        if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
          addEdge(first.text)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(parse(file, importing(text)))
    graph.set(file, [...targets].sort())
  }
  return graph
}

/** `entry` and every module it imports, directly or not. */
export const reachableFrom = (graph: ReadonlyMap<string, ReadonlyArray<string>>, entry: string) => {
  const reachable = new Set([entry])
  for (const file of reachable) {
    for (const dependency of graph.get(file) ?? []) reachable.add(dependency)
  }
  return reachable
}
