import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { debt, roles, type Role } from './support/valuesAndReaders.js'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

const manifest: { name: string; exports: Record<string, { 'foldkit-plus:source': string }> } =
  JSON.parse(read('package.json'))
const entries = new Map(
  Object.entries(manifest.exports).map(([subpath, entry]) => [
    manifest.name + subpath.slice(1),
    posix.relative('src', entry['foldkit-plus:source']),
  ]),
)

// W3 step 11 does not say whether type-only imports count. Count value edges
// only: type-only imports and exports are erased at emit time and carry no
// run-time initialization cycle or bundle cost.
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

const loadSources = (): Map<string, ts.SourceFile> =>
  new Map(
    readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
      const file = path.replaceAll('\\', '/')
      if (!file.endsWith('.ts') || file.endsWith('.d.ts')) return []
      return [
        [file, ts.createSourceFile(file, read(file, srcDir), ts.ScriptTarget.Latest)] as const,
      ]
    }),
  )

const buildGraph = (sources: ReadonlyMap<string, ts.SourceFile>): Map<string, string[]> => {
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

const sccContaining = (
  start: string,
  allowedNodes: ReadonlySet<string>,
  graph: ReadonlyMap<string, ReadonlyArray<string>>,
): Set<string> => {
  let index = 0
  const indices = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  let component = new Set<string>()

  const visit = (node: string) => {
    indices.set(node, index)
    low.set(node, index)
    index++
    stack.push(node)
    onStack.add(node)
    for (const next of graph.get(node) ?? []) {
      if (!allowedNodes.has(next)) continue
      if (!indices.has(next)) {
        visit(next)
        low.set(node, Math.min(low.get(node)!, low.get(next)!))
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node)!, indices.get(next)!))
      }
    }
    if (low.get(node) === indices.get(node)) {
      const group: string[] = []
      for (;;) {
        const member = stack.pop()!
        onStack.delete(member)
        group.push(member)
        if (member === node) break
      }
      if (group.includes(start)) component = new Set(group)
    }
  }

  visit(start)
  return component
}

// Johnson's algorithm: each elementary cycle is emitted once, rotated so its
// lexicographically smallest module is first.
const findCycles = (graph: ReadonlyMap<string, ReadonlyArray<string>>): string[] => {
  const nodes = [...graph.keys()].sort()
  const cycles: string[] = []

  for (let startIndex = 0; startIndex < nodes.length; startIndex++) {
    const start = nodes[startIndex]!
    const allowedNodes = new Set(nodes.slice(startIndex))
    const scc = sccContaining(start, allowedNodes, graph)
    if (scc.size === 1 && !(graph.get(start) ?? []).includes(start)) continue

    const blocked = new Set<string>()
    const blockedBy = new Map<string, Set<string>>()
    const path: string[] = []

    const unblock = (node: string) => {
      blocked.delete(node)
      const dependents = blockedBy.get(node)
      if (!dependents) return
      blockedBy.delete(node)
      for (const dependent of dependents) {
        if (blocked.has(dependent)) unblock(dependent)
      }
    }

    const circuit = (node: string): boolean => {
      let foundCycle = false
      path.push(node)
      blocked.add(node)
      for (const next of graph.get(node) ?? []) {
        if (!scc.has(next)) continue
        if (next === start) {
          cycles.push([...path, start].join(' → '))
          foundCycle = true
        } else if (!blocked.has(next) && circuit(next)) {
          foundCycle = true
        }
      }
      if (foundCycle) {
        unblock(node)
      } else {
        for (const next of graph.get(node) ?? []) {
          if (!scc.has(next)) continue
          let dependents = blockedBy.get(next)
          if (!dependents) {
            dependents = new Set()
            blockedBy.set(next, dependents)
          }
          dependents.add(node)
        }
      }
      path.pop()
      return foundCycle
    }

    circuit(start)
  }

  return cycles.sort()
}

// Existing value-edge cycles in `packages/metakit/src`. Remove each entry as
// the cycle is broken; new cycles and stale entries both fail this gate.
const allowlist = [] as const

test('MetaKit source modules have an acyclic value-import graph', () => {
  const sources = loadSources()
  for (const [specifier, file] of entries) {
    expect(sources.has(file), `Entry ${specifier} (${file})`).toBe(true)
  }

  const cycles = new Set(findCycles(buildGraph(sources)))
  const allowed = new Set<string>(allowlist)
  expect(allowlist, 'Sorted, unique allowlist').toEqual([...allowed].sort())

  const unexpected = [...cycles].filter(cycle => !allowed.has(cycle)).sort()
  const stale = allowlist.filter(cycle => !cycles.has(cycle))
  expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] })
})

const reachableFrom = (graph: ReadonlyMap<string, ReadonlyArray<string>>, entry: string) => {
  const reachable = new Set([entry])
  for (const file of reachable) {
    for (const dependency of graph.get(file) ?? []) reachable.add(dependency)
  }
  return reachable
}

test.each(['index.ts', 'build.ts'])('%s does not reach the abstract checker', entry => {
  const reachable = reachableFrom(buildGraph(loadSources()), entry)
  expect([...reachable].filter(file => file.startsWith('abstract/'))).toEqual([])
})

// Rule 27: what is known of an operator is on its descriptor, so a reader
// holds the operators of the terms it is given and imports none of them.
// The operator modules are the ones the table of every operator imports.
test.each(['ops/judge.ts', 'ops/residualize.ts', 'ops/eval.ts'])(
  '%s reaches no operator and no table of every operator',
  entry => {
    const graph = buildGraph(loadSources())
    const operators = new Set(['ops/table.ts', 'opProperties.ts', ...graph.get('ops/table.ts')!])
    const reached = [...reachableFrom(graph, entry)].filter(file => operators.has(file))
    expect(reached).toEqual([])
  },
)

// Rule 26: values never import readers. Each module's role is declared in
// `support/valuesAndReaders.ts`; a module with none fails, and so does an
// edge from a value to a reader that its debt list does not hold, or an
// entry of that list whose edge is gone.
const declaresNothing = (statement: ts.Statement): boolean =>
  ts.isImportDeclaration(statement) ||
  ts.isExportDeclaration(statement) ||
  ts.isTypeAliasDeclaration(statement) ||
  ts.isInterfaceDeclaration(statement)

test('every module has a role, and no value imports a reader outside the debt list', () => {
  const sources = loadSources()
  const graph = buildGraph(sources)
  const declared: ReadonlyMap<string, Role> = new Map(Object.entries(roles))
  const unclassified = [...graph.keys()].filter(file => !declared.has(file)).sort()
  const gone = [...declared.keys()].filter(file => !graph.has(file)).sort()
  expect({ unclassified, gone }).toEqual({ unclassified: [], gone: [] })

  const definitionSide = (role: Role | undefined) => role === 'value' || role === 'shared'
  const edges = new Set(
    [...graph].flatMap(([from, targets]) =>
      definitionSide(declared.get(from))
        ? targets.filter(to => !definitionSide(declared.get(to))).map(to => `${from} → ${to}`)
        : [],
    ),
  )
  const declaring = [...sources]
    .filter(([file]) => declared.get(file) === 'entry')
    .filter(([, source]) => source.statements.some(statement => !declaresNothing(statement)))
    .map(([file]) => file)
  expect(declaring, 'An entry declares nothing of its own').toEqual([])

  const listed = Object.keys(debt)
  expect(listed, 'Sorted debt list').toEqual([...listed].sort())
  const unexpected = [...edges].filter(edge => !(edge in debt)).sort()
  const stale = listed.filter(edge => !edges.has(edge))
  expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] })
})

// A rewrite policy carries the reader of its claims: the judge and partial
// evaluation call what the policy holds, so a page that passes none holds
// neither module.
test.each(['ops/judge.ts', 'ops/residualize.ts', 'ops/laws.ts'])(
  '%s reaches no reader of a custom operation’s claims',
  entry => {
    const readers = new Set(['ops/lawsForeign.ts', 'ops/lawsSchema.ts'])
    const reached = [...reachableFrom(buildGraph(loadSources()), entry)]
    expect(reached.filter(file => readers.has(file))).toEqual([])
  },
)
