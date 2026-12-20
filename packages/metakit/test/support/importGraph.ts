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

// Parsed once per test file: every caller reads the same tree, and parsing it is most of the time.
let parsed: ReadonlyMap<string, ts.SourceFile> | undefined

/** Every `.ts` file under `src` (by its path under `src`), parsed once per run. */
export const loadSources = (): ReadonlyMap<string, ts.SourceFile> =>
  (parsed ??= new Map(
    readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
      const file = path.replaceAll('\\', '/')
      if (!file.endsWith('.ts') || file.endsWith('.d.ts')) return []
      return [
        [file, ts.createSourceFile(file, read(file, srcDir), ts.ScriptTarget.Latest)] as const,
      ]
    }),
  ))

/** The `.ts` modules among `texts` (path under `src` to text), parsed. */
export const parseSources = (
  texts: ReadonlyMap<string, string>,
): ReadonlyMap<string, ts.SourceFile> =>
  new Map(
    [...texts].flatMap(([file, text]) =>
      file.endsWith('.ts') && !file.endsWith('.d.ts')
        ? [[file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest)] as const]
        : [],
    ),
  )

const graphs = new WeakMap<ReadonlyMap<string, ts.SourceFile>, Map<string, string[]>>()

/**
 * The value-import graph of `sources`: each module and the modules it imports at run time.
 * Built once per `sources` and shared by every caller, so no caller changes it.
 */
export const buildGraph = (sources: ReadonlyMap<string, ts.SourceFile>): Map<string, string[]> => {
  const known = graphs.get(sources)
  if (known !== undefined) return known
  const built = graphOf(sources)
  graphs.set(sources, built)
  return built
}

const graphOf = (sources: ReadonlyMap<string, ts.SourceFile>): Map<string, string[]> => {
  const resolve = (importer: string, specifier: string): string | undefined => {
    if (!specifier.startsWith('.')) return entries.get(specifier)
    const target = posix.join(posix.dirname(importer), specifier).replace(/\.js$/, '.ts')
    return [target, `${target}.ts`, posix.join(target, 'index.ts')].find(candidate =>
      sources.has(candidate),
    )
  }

  const graph = new Map<string, string[]>()
  for (const [file, source] of sources) {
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
    visit(source)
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
