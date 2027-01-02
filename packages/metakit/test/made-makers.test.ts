/**
 * Who may record that this copy of MetaKit made a thing (`made.ts`, row 305).
 * Asking is free to every module (`madeAs`); making is by name, below. A
 * module that takes `made` in a form this test does not follow fails it, and
 * so does a published entry through which a caller could reach a maker, since
 * a caller with a maker can forge.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-6'
import { describe, expect, it } from 'vitest'
import { mutatedText } from '../../../scripts/mutation-plugin.mjs'

const srcDir = new URL('../src/', import.meta.url)
const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path.endsWith('.ts'))
  .sort()

/** A module's text, with the edits of a mutation that is run. */
const sourceOf = (file: string): string => mutatedText(fileURLToPath(new URL(file, srcDir)))

/** The modules that make each kind. */
const MAKERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  node: ['nodeTree.ts'],
  'opaque-result': ['node.ts'],
  binder: ['nodeTree.ts'],
  term: ['carriedCopy.ts', 'passes/frontTerm.ts', 'termPrototype.ts'],
  path: ['carriedCopy.ts', 'path.ts'],
  op: ['operationDefine.ts', 'ops/coreOp.ts'],
  fold: ['foldMade.ts'],
  relation: ['foldMade.ts', 'relation.ts'],
  implementation: ['ops/foreignCall.ts'],
  binding: ['operationImplementations.ts'],
  table: ['implementationTable.ts', 'implementationTableMake.ts'],
  policy: ['ops/lawsForeign.ts'],
  'change-plans': ['change.ts'],
  'schema-row': ['change.ts'],
  'kept-read': ['keptFromExpr.ts'],
  'row-term': ['keptMakeFolds.ts'],
  reduction: ['keptMakeFolds.ts'],
  transition: ['transitionMade.ts', 'transitionRecorded.ts'],
  'emit-destination': ['transitionEmit.ts'],
  admission: ['transitionRecorded.ts'],
  'admission-value': ['transitionRecorded.ts'],
  stage: ['transitionRecorded.ts'],
  machine: ['machineMade.ts'],
  lifted: ['machineMade.ts'],
  states: ['carriedCopy.ts', 'machineMakeStates.ts'],
  'for-range': ['carriedCopy.ts', 'ops/forSource.ts'],
  'for-fields': ['carriedCopy.ts', 'ops/forSource.ts'],
  'for-table': ['carriedCopy.ts', 'ops/forSource.ts'],
  ref: ['kitRef.ts'],
  'ref-table': ['kitRef.ts'],
  carried: ['kitCarrier.ts'],
}

/** Each function a caller can reach that makes a thing, by way of no other named here: each builds it from its parts (`wrap` a term of a node, a node's constructor a node of nodes, operators and folds, each asked who made it; `reduce` a fold of an operation and a policy asked in the same way). None records an operator, a fold, an implementation, a table or a policy it is handed. One that gives a transition or a machine of transitions, or makes one of its own to answer, makes it from Schemas and terms, or of a transition it asks for (`published-takers.test.ts`); `Interpreter.load` believes the definition its page trusts. */
const PUBLISHED: Readonly<Record<string, ReadonlyArray<string>>> = {
  'abstract/check.ts': ['checkGoal', 'checkTransition'],
  'change.ts': ['plans'],
  'interpreterBackend.ts': ['makeMemoryBackend'],
  'interpreterLayers.ts': ['withAllowlist', 'withForeign'],
  // Kept builders stamp a fresh row term around a Schema root and a node.
  // A new table rebinds the held expression on any Visible operation.
  'journalVisibleCore.ts': ['drop', 'enqueue', 'make', 'rebase'],
  'keptMake.ts': ['distinct', 'filter', 'group', 'map', 'sort'],
  'keptMakeFolds.ts': [
    'any',
    'count',
    'countDistinct',
    'every',
    'fromAggregate',
    'max',
    'min',
    'reduce',
    'sum',
    'the',
  ],
  'keptFromExpr.ts': ['fromExpr'],
  'interpreterLoad.ts': ['load'],
  'kitCarrier.ts': ['carry'],
  'kitRef.ts': ['refs', 'table'],
  'machineEach.ts': ['each'],
  'machineMake.ts': ['attach', 'compose', 'lift', 'make'],
  'machineMakeStates.ts': ['states'],
  'machinePhases.ts': ['phases'],
  'machineTypes.ts': ['internal'],
  'mutantMachine.ts': ['mutantsOfMachine'],
  'mutantReport.ts': ['checkMachineMutants', 'checkTransitionMutants'],
  'mutantTransition.ts': ['mutantsOfTransition'],
  'node.ts': ['Opaque'],
  'nodePaths.ts': ['prefix'],
  'nodeTree.ts': ['Call', 'If', 'Lit', 'Match', 'Rows', 'binder', 'scalar'],
  'nodeWalks.ts': ['labelled', 'mapNodes', 'mapRows'],
  'operationChecks.ts': ['checkOperation'],
  'operationDefine.ts': ['define'],
  'operationDerived.ts': ['derived'],
  'operationImplementations.ts': ['implement', 'implementations', 'override', 'restrict'],
  'ops/core.ts': ['toNode'],
  'termPrototype.ts': ['wrap'],
  'ops/forSource.ts': ['fields', 'range', 'table'],
  'ops/rewritePolicy.ts': ['verified'],
  'passes/front.ts': ['expr'],
  'passes/frontDefinition.ts': ['machine', 'transition'],
  'prove.ts': ['transition'],
  'prove/implements.ts': ['proveImplements'],
  'prove/machine.ts': ['machine'],
  // The two public data constructors reach the literal maker through the strict domain.
  // partial-ingress.test.ts checks both against instances and mutable input.
  // lift rebuilds nodes through prefixAt after pathNode and nodeOf check both inputs (lift-bound.test.ts).
  'exprTerms.ts': ['lift', 'lit'],
  'foldMade.ts': ['relationRef'],
  'relation.ts': ['define', 'inverse', 'make'],
  'path.ts': ['accessor', 'child', 'compose', 'forSchema', 'from', 'make', 'of', 'reroot'],
  // Only the contract binds an emit to a new destination, taken from its owned Schema.
  'transitionContract.ts': ['contract'],
  'transitionLift.ts': ['lift'],
  'transitionMake.ts': ['make'],
  'transitionOpaque.ts': ['opaque'],
  'transitionReassemble.ts': ['assemble'],
}

/**
 * What makes a node beside its constructors, and no caller reaches: a node of
 * a scalar, or a node made here with nodes made here in it. Each asks who made
 * what it is handed (`made-parts.test.ts`, `node-fixed.test.ts`), as a
 * constructor does, so what is built with one forges nothing.
 * `watched` makes a table again of the entries of one it asks about.
 * `Path` takes data alone, each part checked. A caller has it as `Node.Path`,
 * which takes no Schema, and as `describedPath`, which brings the Schema's readers.
 */
const ASKS: ReadonlySet<string> = new Set([
  'implementationTableMake.ts watched',
  'nodeTree.ts Path',
  'nodeWalks.ts twin',
  // Only wrapOver supplies the records. The node still crosses ownNode, and
  // the published wrapper refuses the record slot (term-own.test.ts).
  'termPrototype.ts wrapNode',
])

/** Whether `specifier`, written in `file`, names `made.ts`. */
const isMade = (file: string, specifier: ts.Node | undefined): boolean =>
  specifier !== undefined &&
  ts.isStringLiteral(specifier) &&
  posix.join(posix.dirname(file), specifier.text) === 'made.js'

/** The kinds `text`, the module `file`, makes, and each use of `made` that names none or that is not followed. */
const makes = (file: string, text: string) => {
  const kinds = new Set<string>()
  const refused: Array<string> = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const makers = new Set<string>()
  for (const statement of source.statements) {
    // A type makes nothing.
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      isMade(file, statement.moduleSpecifier)
    )
      refused.push(statement.getText(source))
    if (!ts.isImportDeclaration(statement) || !isMade(file, statement.moduleSpecifier)) continue
    const bindings = statement.importClause?.namedBindings
    if (bindings === undefined || ts.isNamespaceImport(bindings)) {
      refused.push(statement.getText(source))
      continue
    }
    for (const { name, propertyName } of bindings.elements)
      if ((propertyName ?? name).text === 'made') makers.add(name.text)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return
    const [first] = ts.isCallExpression(node) ? node.arguments : []
    if (ts.isCallExpression(node) && first !== undefined) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && isMade(file, first))
        refused.push(node.getText(source))
      if (ts.isIdentifier(node.expression) && makers.has(node.expression.text)) {
        if (ts.isStringLiteral(first)) {
          kinds.add(first.text)
          node.arguments.forEach(visit)
          return
        }
      }
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      if (isMade(file, node.argument.literal)) refused.push(node.getText(source))
    // Any other mention of a maker (passed on, given another name, exported) is one this test does not follow.
    if (ts.isIdentifier(node) && makers.has(node.text)) refused.push(node.parent.getText(source))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { kinds: [...kinds].sort(), refused }
}

/** A name a module declares, written `file name`. */
type Name = string

/** What each module declares, and which names each function of it mentions, by where they are declared. */
const readModules = () => {
  const imports = new Map<Name, Name>()
  const stars = new Map<string, Array<string>>()
  const spaces = new Map<Name, string>()
  /** The names a module exports a declared name under. */
  const exportedAs = new Map<Name, Set<string>>()
  const mentions = new Map<Name, Set<Name>>()
  const from = (file: string, specifier: ts.Expression) =>
    ts.isStringLiteral(specifier) && specifier.text.startsWith('.')
      ? posix.join(posix.dirname(file), specifier.text).replace(/\.js$/, '.ts')
      : undefined
  const exportOf = (file: string, local: string, name: string) => {
    const at = `${file} ${local}`
    exportedAs.set(at, (exportedAs.get(at) ?? new Set()).add(name))
  }
  for (const file of files) {
    const text = sourceOf(file)
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement)) {
        const target = from(file, statement.moduleSpecifier)
        const bindings = statement.importClause?.namedBindings
        if (target === undefined || bindings === undefined) continue
        if (ts.isNamespaceImport(bindings)) spaces.set(`${file} ${bindings.name.text}`, target)
        else
          for (const { name, propertyName } of bindings.elements)
            imports.set(`${file} ${name.text}`, `${target} ${(propertyName ?? name).text}`)
      } else if (ts.isExportDeclaration(statement)) {
        const target = statement.moduleSpecifier && from(file, statement.moduleSpecifier)
        const clause = statement.exportClause
        if (clause === undefined) {
          if (target !== undefined) stars.set(file, [...(stars.get(file) ?? []), target])
        } else if (ts.isNamedExports(clause))
          for (const { name, propertyName } of clause.elements) {
            const given = (propertyName ?? name).text
            if (target !== undefined) imports.set(`${file} ${name.text}`, `${target} ${given}`)
            else if (statement.moduleSpecifier === undefined) exportOf(file, given, name.text)
          }
      } else {
        const declared = ts.isVariableStatement(statement)
          ? statement.declarationList.declarations
          : ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)
            ? [statement]
            : []
        for (const each of declared) {
          if (each.name === undefined || !ts.isIdentifier(each.name)) continue
          const at = `${file} ${each.name.text}`
          exportOf(file, each.name.text, each.name.text)
          const names = new Set<Name>()
          // Only what a function mentions: a value built when the module loads is no maker.
          const visit = (node: ts.Node, inside: boolean): void => {
            if (ts.isTypeNode(node)) return
            if (inside && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression))
              names.add(`${file} ${node.expression.text}.${node.name.text}`)
            if (inside && ts.isIdentifier(node)) names.add(`${file} ${node.text}`)
            ts.forEachChild(node, child => {
              if (ts.isPropertyAccessExpression(node) && child === node.name) return
              if (ts.isPropertyAssignment(node) && child === node.name) return
              visit(child, inside || ts.isFunctionLike(node))
            })
          }
          visit(each, false)
          mentions.set(at, names)
        }
      }
    }
  }
  /** Where the name a module writes is declared; a member of a namespace (`file space.member`) too. */
  const declaredAt = (name: Name, seen: ReadonlySet<Name> = new Set()): Name | undefined => {
    if (seen.has(name)) return undefined
    const next = new Set([...seen, name])
    if (mentions.has(name)) return name
    const imported = imports.get(name)
    if (imported !== undefined) return declaredAt(imported, next)
    const [file, written] = [name.slice(0, name.indexOf(' ')), name.slice(name.indexOf(' ') + 1)]
    const dot = written.indexOf('.')
    const space = dot === -1 ? undefined : spaces.get(`${file} ${written.slice(0, dot)}`)
    if (space !== undefined) return declaredAt(`${space} ${written.slice(dot + 1)}`, next)
    if (dot !== -1) return undefined
    for (const star of stars.get(file) ?? []) {
      const found = declaredAt(`${star} ${written}`, next)
      if (found !== undefined) return found
    }
    return undefined
  }
  const users = new Map<Name, Set<Name>>()
  for (const [user, names] of mentions)
    for (const name of names) {
      const at = declaredAt(name)
      if (at !== undefined && at !== user) users.set(at, (users.get(at) ?? new Set()).add(user))
    }
  return { users, exportedAs }
}

describe('a thing is recorded as made', () => {
  it('by the modules named for its kind, and by no other', () => {
    const found: Record<string, Array<string>> = {}
    for (const file of files) {
      if (file === 'made.ts') continue
      const text = sourceOf(file)
      // Every form of taking `made` names its file; the rest need no parse.
      if (!text.includes('/made')) continue
      const { kinds, refused } = makes(file, text)
      expect(refused, file).toEqual([])
      for (const kind of kinds) (found[kind] ??= []).push(file)
    }
    expect(found).toEqual(MAKERS)
  })

  it.each([
    ['by name', `import { made } from './made.js'\nmade('op', {})`, ['op'], 0],
    ['under another name', `import { made as mark } from './made.js'\nmark('op', {})`, ['op'], 0],
    [
      'two kinds',
      `import { made } from './made.js'\nmade('op', made('fold', {}))`,
      ['fold', 'op'],
      0,
    ],
    ['as a member', `import * as Made from './made.js'\nMade.made('op', {})`, [], 1],
    ['by passing it on', `import { made } from './made.js'\n[{}].map(made)`, [], 1],
    ['by naming it again', `import { made } from './made.js'\nconst mark = made`, [], 1],
    ['with a kind worked out', `import { made } from './made.js'\nmade(kind, {})`, [], 1],
    ['by exporting it', `import { made } from './made.js'\nexport { made }`, [], 1],
    ['by a re-export', `export { made } from './made.js'`, [], 1],
    ['not at all, a type of it', `export type { Authentic } from './made.js'`, [], 0],
    ['by a star re-export', `export * from './made.js'`, [], 1],
    ['loaded later', `const { made } = await import('./made.js')`, [], 1],
    ['not at all, asking only', `import { madeAs } from './made.js'\nmadeAs({})`, [], 0],
    ['not at all, by a name of its own', `const made = (kind: string) => kind\nmade('op')`, [], 0],
  ] as const)('seen where a module makes one %s', (_, text, kinds, refused) => {
    const seen = makes('module.ts', text)
    expect(seen.kinds).toEqual(kinds)
    expect(seen.refused).toHaveLength(refused)
  })
})

const modules = import.meta.glob<Record<string, unknown>>('../src/**/*.ts')
const load = (file: string) => modules[`../src/${file}`]!()

// Every entry is loaded and every module parsed as this file loads, not in the test that asks about
// them: on a busy machine that alone took the test's whole time, and it failed with nothing found.
const manifest: {
  readonly exports: Record<string, { readonly 'foldkit-plus:source': string }>
} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const entries: Array<unknown> = []
for (const entry of Object.values(manifest.exports))
  entries.push(await load(entry['foldkit-plus:source'].replace('./src/', '')))
const { users, exportedAs } = readModules()

describe('no caller of a published entry', () => {
  it('reaches a function that makes a thing and is not named here', async () => {
    const reached = new Set<unknown>()
    const left = [...entries]
    while (left.length > 0) {
      const here = left.pop()
      if ((typeof here !== 'object' && typeof here !== 'function') || here === null) continue
      if (reached.has(here)) continue
      reached.add(here)
      // Vitest gives a module's exports as accessors; one of a value is not run.
      const isModule = Object.prototype.toString.call(here) === '[object Module]'
      for (const key of Reflect.ownKeys(here)) {
        const held = Reflect.getOwnPropertyDescriptor(here, key)
        if (held !== undefined && 'value' in held) left.push(held.value)
        else if (isModule) left.push(Reflect.get(here, key))
      }
      left.push(Object.getPrototypeOf(here))
    }

    // From `made` to each function that uses it, and on to that one's users, up to the first a caller can reach.
    const found: Record<string, Array<string>> = {}
    const makers = new Set(['made.ts made'])
    const asking = new Set<string>()
    for (const maker of makers)
      for (const user of users.get(maker) ?? []) {
        if (makers.has(user)) continue
        const file = user.slice(0, user.indexOf(' '))
        const names = [...(exportedAs.get(user) ?? [])]
        const module = names.length === 0 ? {} : await load(file)
        const published = names.filter(name => name in module && reached.has(module[name]))
        if (ASKS.has(user)) {
          asking.add(user)
          expect(published).toEqual([])
        } else if (published.length === 0) makers.add(user)
        else found[file] = [...new Set([...(found[file] ?? []), ...published])]
      }
    // The walk went past the makers themselves, to a function that hands one its parts.
    expect(makers.size).toBeGreaterThan(Object.values(MAKERS).flat().length)
    expect(asking).toEqual(ASKS)
    // The walk reads what an entry exports, a namespace's members included.
    expect(reached.has((await load('termPrototype.ts'))['wrap'])).toBe(true)
    for (const names of Object.values(found)) names.sort()
    expect(found).toEqual(PUBLISHED)
  }, 60_000)
})
