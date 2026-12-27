import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import { describedPath } from '@doeixd/metakit/build'
import { Option, Schema } from 'effect'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import * as Node from '../src/node.js'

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
const entryFiles = new Set(entries.values())

const base = read('docs/inventory.md').replaceAll('\r\n', '\n').split('\n## The base\n')[1]!
const baseSections = base.split('\n## ')[0]!
const membership = [...baseSections.matchAll(/^\| `([^`]+\.ts)` \| kernel \|$/gm)]
const kernel = new Set(membership.map(([, file]) => file!))
const documentedBuild = new Map(
  [...baseSections.matchAll(/^\| `([^`]+)` \| (base|hook to remove) \|/gm)].map(
    ([, name, status]) => [name!, status!],
  ),
)

const sources = new Map(
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
    const file = path.replaceAll('\\', '/')
    if (!file.endsWith('.ts')) return []
    return [[file, ts.createSourceFile(file, read(file, srcDir), ts.ScriptTarget.Latest)] as const]
  }),
)

const resolve = (importer: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return entries.get(specifier)
  const path = posix.join(posix.dirname(importer), specifier).replace(/\.js$/, '.ts')
  return [path, `${path}.ts`, `${path}/index.ts`].find(candidate => sources.has(candidate))
}

type Binding = { file: string; name: string }

const importBindings = (
  clause: ts.ImportClause | undefined,
): [local: string, imported: string][] => {
  const bindings: [string, string][] = []
  if (clause?.name) bindings.push([clause.name.text, 'default'])
  const named = clause?.namedBindings
  if (named && ts.isNamespaceImport(named)) bindings.push([named.name.text, '*'])
  if (named && ts.isNamedImports(named)) {
    for (const part of named.elements)
      bindings.push([part.name.text, (part.propertyName ?? part.name).text])
  }
  return bindings
}

const bindingNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap(part => (ts.isOmittedExpression(part) ? [] : bindingNames(part.name)))

const moduleExports = (source: ts.SourceFile) => {
  const names = new Map<string, Binding | undefined>()
  const imports = new Map<string, Binding>()
  const stars: string[] = []
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    const file = resolve(source.fileName, statement.moduleSpecifier.text)
    if (file) {
      for (const [local, name] of importBindings(statement.importClause))
        imports.set(local, { file, name })
    }
  }
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier
      const file =
        specifier && ts.isStringLiteral(specifier) && resolve(source.fileName, specifier.text)
      const clause = statement.exportClause
      if (!clause && file) stars.push(file)
      if (clause && ts.isNamespaceExport(clause)) {
        names.set(clause.name.text, file ? { file, name: '*' } : undefined)
      }
      if (clause && ts.isNamedExports(clause)) {
        for (const part of clause.elements) {
          const name = (part.propertyName ?? part.name).text
          names.set(
            part.name.text,
            file ? { file, name } : specifier ? undefined : imports.get(name),
          )
        }
      }
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals)
      names.set('default', undefined)
    if (!ts.canHaveModifiers(statement)) continue
    const modifiers = ts.getModifiers(statement)
    if (!modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue
    if (modifiers.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) {
      names.set('default', undefined)
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) names.set(name, undefined)
      }
    } else if ('name' in statement && statement.name && ts.isIdentifier(statement.name)) {
      names.set(statement.name.text, undefined)
    }
  }
  return { names, stars }
}

const exportsByFile = new Map([...sources].map(([file, source]) => [file, moduleExports(source)]))

const exportNames = (file: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(file)) return new Set()
  const { names, stars } = exportsByFile.get(file)!
  const branch = new Set(seen).add(file)
  return new Set([
    ...names.keys(),
    ...stars.flatMap(star => [...exportNames(star, branch)].filter(name => name !== 'default')),
  ])
}

// A public re-export permits importing the same binding from its declaration module.
const publicNames = new Map<string, Set<string>>()
const markPublic = (file: string, name: string) => {
  if (name === '*') {
    for (const member of exportNames(file)) markPublic(file, member)
    return
  }
  const names = publicNames.get(file) ?? new Set<string>()
  if (names.has(name)) return
  names.add(name)
  publicNames.set(file, names)
  const surface = exportsByFile.get(file)!
  const origin = surface.names.get(name)
  if (origin) markPublic(origin.file, origin.name)
  if (!surface.names.has(name)) {
    for (const star of surface.stars) {
      if (exportNames(star).has(name)) markPublic(star, name)
    }
  }
}

const rootEntry = entries.get(manifest.name)!
const buildEntry = entries.get(`${manifest.name}/build`)!
markPublic(rootEntry, '*')
for (const name of exportNames(buildEntry)) {
  if (documentedBuild.get(name) === 'base') markPublic(buildEntry, name)
}

/**
 * A maker of the kernel that is published under another name: `Node.Path` takes no Schema from
 * outside, and `describedPath` is the maker of `node.ts` with nothing taken away. So a module of ours
 * that calls it has nothing an outside reader lacks. The test below holds that the two make one node.
 */
const PATH_MAKER = 'describedPath'
if (documentedBuild.get(PATH_MAKER) === 'base' && exportNames(buildEntry).has(PATH_MAKER))
  markPublic('node.ts', 'Path')

const isPublic = (file: string, name: string, seen = new Set<string>()): boolean => {
  if (publicNames.get(file)?.has(name)) return true
  const key = `${file}:${name}`
  if (seen.has(key)) return false
  seen.add(key)
  const { names, stars } = exportsByFile.get(file)!
  const origin = names.get(name)
  if (origin) return origin.name !== '*' && isPublic(origin.file, origin.name, seen)
  return !names.has(name) && name !== 'default' && stars.some(star => isPublic(star, name, seen))
}

// Row 64: a reader directory outside the kernel has two doors. Its published face is what its
// entry re-exports whole (`abstract/check.ts`, `abstract/interval.ts`), or the entry itself
// (`prove.ts`); its `readers.ts` is for this package's own readers, never the directory's entry,
// and no entry's export may resolve to it. No other file of the directory is reached from outside
// it, except by the directory's own entry.
const readerEntries = new Map([
  ['abstract/', 'abstract.ts'],
  ['prove/', 'prove.ts'],
])
const readerDirOf = (file: string): string | undefined =>
  [...readerEntries.keys()].find(dir => file.startsWith(dir))
const isReaders = (file: string): boolean => {
  const dir = readerDirOf(file)
  return dir !== undefined && file === `${dir}readers.ts`
}
const publishedDoors = new Set(
  [...readerEntries.values()].flatMap(entry => {
    const { names, stars } = exportsByFile.get(entry)!
    return [...stars, ...[...names.values()].flatMap(o => (o?.name === '*' ? [o.file] : []))]
  }),
)
const passesDoor = (importer: string, target: string): boolean => {
  const dir = readerDirOf(target)
  if (dir === undefined || readerDirOf(importer) === dir) return true
  if (kernel.has(importer)) return false
  const ownEntry = readerEntries.get(dir) === importer
  return isReaders(target) ? !ownEntry : ownEntry || publishedDoors.has(target)
}

// Whether `name`, exported by `file`, is re-exported from a `readers.ts`.
const reachesReaders = (file: string, name: string, seen = new Set<string>()): boolean => {
  if (isReaders(file)) return true
  const key = `${file}:${name}`
  if (seen.has(key)) return false
  seen.add(key)
  const { names, stars } = exportsByFile.get(file)!
  const origin = names.get(name)
  if (origin && origin.name === '*') {
    return [...exportNames(origin.file)].some(member => reachesReaders(origin.file, member, seen))
  }
  if (origin) return reachesReaders(origin.file, origin.name, seen)
  return (
    !names.has(name) &&
    stars.some(star => exportNames(star).has(name) && reachesReaders(star, name, seen))
  )
}

const collections = new Set(['Map', 'Set', 'WeakMap'])

const unwrap = (expression: ts.Expression): ts.Expression => {
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isTypeAssertionExpression(expression)
  ) {
    expression = expression.expression
  }
  return expression
}

const hasStateReason = (source: ts.SourceFile, declaration: ts.VariableDeclaration): boolean => {
  const start = declaration.getStart(source)
  const lineEnd = source.text.indexOf('\n', start)
  const line = source.text.slice(start, lineEnd === -1 ? undefined : lineEnd)
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, line)
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia)
      return /^\/\/ state:\s*\S/.test(scanner.getTokenText())
  }
  return false
}

const moduleState = (source: ts.SourceFile, report: (target: string, name: string) => void) => {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer && unwrap(declaration.initializer)
      const collection =
        initializer && ts.isNewExpression(initializer) && initializer.expression.getText(source)
      const type = declaration.type
      const typeName = type && ts.isTypeReferenceNode(type) && type.typeName.getText(source)
      const mutable = statement.declarationList.flags & ts.NodeFlags.Let
      if (
        (mutable || collections.has(collection || '') || collections.has(typeName || '')) &&
        !hasStateReason(source, declaration)
      ) {
        report('<module state>', declaration.name.getText(source))
      }
    }
  }
}

const rootedAtGlobalThis = (expression: ts.Expression): boolean => {
  const target = unwrap(expression)
  if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
    return rootedAtGlobalThis(target.expression)
  }
  return ts.isIdentifier(target) && target.text === 'globalThis'
}

const globalMutators = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.preventExtensions',
  'Reflect.set',
  'Reflect.setPrototypeOf',
])

const inspect = (source: ts.SourceFile, report: (target: string, name: string) => void) => {
  const file = source.fileName
  const checkImports = (specifier: string, names: string[]) => {
    const target = resolve(file, specifier)
    if (!target || target === file) return
    const crossesKernel = !kernel.has(file) && kernel.has(target)
    const door = passesDoor(file, target)
    if (!crossesKernel && door && !entryFiles.has(target)) return
    const exported = exportNames(target)
    for (const requested of names) {
      const names = requested === '*' ? exported : [requested]
      for (const name of names) {
        if (!door || !exported.has(name) || (crossesKernel && !isPublic(target, name))) {
          report(target, name)
        }
      }
    }
  }
  const checkGlobal = (expression: ts.Expression, name = expression.getText(source)) => {
    if (rootedAtGlobalThis(expression)) report('globalThis', name)
  }
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      checkImports(
        node.moduleSpecifier.text,
        importBindings(node.importClause).map(([, name]) => name),
      )
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = node.exportClause
      checkImports(
        node.moduleSpecifier.text,
        clause && ts.isNamedExports(clause)
          ? clause.elements.map(part => (part.propertyName ?? part.name).text)
          : ['*'],
      )
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      let name = node.qualifier
      while (name && ts.isQualifiedName(name)) name = name.left
      checkImports(node.argument.literal.text, [name?.text ?? '*'])
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      checkGlobal(node.left)
    }
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      checkGlobal(node.operand)
    }
    if (ts.isDeleteExpression(node)) checkGlobal(node.expression)
    if (ts.isCallExpression(node)) {
      const [first, second] = node.arguments
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        first &&
        ts.isStringLiteral(first)
      ) {
        checkImports(first.text, ['*'])
      }
      if (first && globalMutators.has(node.expression.getText(source))) {
        checkGlobal(first, second?.getText(source) ?? first.getText(source))
      }
    }
    ts.forEachChild(node, visit)
  }
  if (kernel.has(file)) moduleState(source, report)
  visit(source)
}

const allowlist: ReadonlyArray<string> = []

test('MetaKit source modules use the public kernel, entry and reader doors without hidden state', () => {
  expect([...baseSections.matchAll(/kernel pending row \d+/g)]).toEqual([])
  for (const [, file] of membership)
    expect(sources.has(file!), `Inventory module ${file}`).toBe(true)
  const rootNames = baseSections.split('### Names exported by `.`\n\n')[1]!.split('\n\n')[0]!
  const documentedRoot = [...rootNames.matchAll(/`([^`]+)`/g)].map(([, name]) => name!)
  expect([...exportNames(rootEntry)].sort(), 'Inventory names exported by .').toEqual(
    documentedRoot.sort(),
  )
  expect([...exportNames(buildEntry)].sort(), 'Inventory names exported by /build').toEqual(
    [...documentedBuild.keys()].sort(),
  )

  for (const [, space, member] of baseSections.matchAll(
    /^\| `(\w+)\.(\w+)` \| namespace member \|/gm,
  )) {
    const held = [rootEntry, buildEntry].flatMap(
      entry => exportsByFile.get(entry)!.names.get(space!)?.file ?? [],
    )
    expect(
      held.flatMap(file => [...exportNames(file)]),
      `Inventory member ${space}.${member}`,
    ).toContain(member)
  }

  const abstractSection = read('docs/inventory.md')
    .replaceAll('\r\n', '\n')
    .split('\n## `@doeixd/metakit/abstract`\n')[1]!
  const abstractNames = abstractSection.split('### Names exported by `Abstract`\n\n')[1]!
  const documentedAbstract = [...abstractNames.split('\n\n')[0]!.matchAll(/`([^`]+)`/g)]
  const abstractFace = exportsByFile.get('abstract.ts')!.names.get('Abstract')!.file
  expect([...exportNames(abstractFace)].sort(), 'Inventory names exported by Abstract').toEqual(
    documentedAbstract.map(([, name]) => name!).sort(),
  )

  const violations = new Set<string>()
  for (const [file, source] of sources) {
    inspect(source, (target, name) => violations.add(`${file} → ${target}: ${name}`))
  }
  for (const entry of entryFiles) {
    for (const name of exportNames(entry)) {
      if (reachesReaders(entry, name)) violations.add(`${entry} re-exports a readers.ts: ${name}`)
    }
  }
  const allowed = new Set<string>(allowlist)
  expect(allowlist, 'Sorted, unique allowlist').toEqual([...allowed].sort())
  const unexpected = [...violations].filter(violation => !allowed.has(violation)).sort()
  const stale = allowlist.filter(violation => !violations.has(violation))
  expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] })
})

test.each([
  ['with no Schema', Option.none()],
  ['with one', Option.some(Schema.Option(Schema.Array(Schema.Int)).ast)],
])('the maker of a path that is published makes the node ours makes: %s', (_, ast) => {
  const parts = { segments: ['a', 'b'], ast }
  expect(describedPath(parts)).toStrictEqual(Node.Path(parts))
  expect(Node.key(describedPath(parts))).toBe(Node.key(Node.Path(parts)))
})
