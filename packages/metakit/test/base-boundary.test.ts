import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'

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
const isAbstract = (file: string): boolean => file.startsWith('abstract/')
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
    // Row 33 moved `abstract/` outside the kernel. Until `@doeixd/metakit/abstract` exists as an
    // entry, treat what `index.ts` re-exports from `abstract/` (`Abstract`, `Interval`, `Zone`,
    // `ZERO`) as its public surface so other modules cannot reach private `abstract/` internals.
    const crossesAbstract = !isAbstract(file) && isAbstract(target)
    if (!crossesKernel && !crossesAbstract && !entryFiles.has(target)) return
    const exported = exportNames(target)
    for (const requested of names) {
      const names = requested === '*' ? exported : [requested]
      for (const name of names) {
        if (
          !exported.has(name) ||
          ((crossesKernel || crossesAbstract) && !isPublic(target, name))
        ) {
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

// Remove each exception as its source changes in W3.
const allowlist = [
  'abstract/fields.ts → ops/kind.ts: isFiniteNumber', // B4 · term facts
  'abstract/fields.ts → ops/kind.ts: isText', // B4 · term facts
  'abstract/fields.ts → ops/kind.ts: present', // B4 · term facts
  'abstract/fields.ts → ops/textChecks.ts: isInteger', // B4 · term facts
  'abstract/fits.ts → ops/kind.ts: present', // B4 · term facts
  'abstract/fits.ts → ops/textChecks.ts: textChecksOf', // B4 · term facts
  'abstract/lists.ts → ops/kind.ts: isFiniteNumber', // B4 · term facts
  'abstract/lists.ts → ops/kind.ts: present', // B4 · term facts
  'abstract/mulScaled.ts → ops/mulScaled.ts: isShift', // B4 · operator helpers
  'abstract/mulScaled.ts → ops/mulScaled.ts: roundHalfEvenBig', // B4 · operator helpers
  'abstract/rowOf.ts → ops/eval.ts: applyForeign', // B4 · shared reader rules
  'artifact.ts → ops/table.ts: coreArity', // B4 · core operator descriptors
  'artifact.ts → ops/table.ts: coreOps', // B4 · core operator descriptors
  'artifact.ts → ops/table.ts: isCoreOpId', // B4 · core operator descriptors
  'conformance.ts → ops/table.ts: coreOps', // B4 · core operator descriptors
  'domain/calendarDay.ts → ops/core.ts: call', // B4 · constructor inputs
  'domain/decimal.ts → ops/core.ts: ValueOfInput', // B4 · constructor inputs
  'domain/fixed.ts → ops/core.ts: ValueOfInput', // B4 · constructor inputs
  'domain/fixed.ts → ops/core.ts: call', // B4 · constructor inputs
  'domain/fixed.ts → ops/mulScaled.ts: mulScaledOp', // B4 · operator helpers
  'domain/fixed.ts → ops/mulScaled.ts: roundHalfEvenBig', // B4 · operator helpers
  'domain/money.ts → ops/core.ts: ValueOfInput', // B4 · constructor inputs
  'domain/ordinal.ts → ops/core.ts: NullOf', // B4 · constructor inputs
  'fn.ts → ops/guard.ts: GuardCondition', // B4 · move contract guards
  'fn.ts → ops/guard.ts: UnstatedGuard', // B4 · move contract guards
  'fn.ts → ops/guard.ts: allowNull', // B4 · move contract guards
  'fn.ts → ops/guard.ts: conjoin', // B4 · move contract guards
  'fn.ts → ops/guard.ts: guardPlan', // B4 · move contract guards
  'fn.ts → ops/guard.ts: guardedBy', // B4 · move contract guards
  'fn.ts → ops/guard.ts: integerConditions', // B4 · move contract guards
  'fn.ts → ops/guard.ts: isIntCheck', // B4 · move contract guards
  'fn.ts → ops/guard.ts: isNotNullNode', // B4 · move contract guards
  'fn.ts → ops/guard.ts: storedGuardInputs', // B4 · move contract guards
  'fn.ts → ops/integerTerm.ts: isAlwaysInteger', // B4 · term facts
  'fn.ts → ops/integerTerm.ts: isIntegerLiteral', // B4 · term facts
  'fn.ts → ops/integerTerm.ts: isIntegerTerm', // B4 · term facts
  'fn.ts → ops/kind.ts: cannotRefuse', // B4 · term facts
  'fn.ts → ops/kind.ts: present', // B4 · term facts
  'interpreter.ts → ops/eval.ts: applyForeign', // B4 · shared reader rules
  'interpreter.ts → ops/eval.ts: matchArm', // B4 · shared reader rules
  'interpreter.ts → ops/eval.ts: normalizeRead', // B4 · shared reader rules
  'interpreter.ts → ops/format.ts: formatValue', // B4 · shared reader rules
  'machine.ts → transitionLift.ts: assertLiftablePath', // B4 · lift contract
  'node.ts → <module state>: identities', // B3(c) · node identities
  'node.ts → <module state>: nextIdentity', // B3(c) · node identities
  'node.ts → <module state>: symbols', // B3(c) · node identities
  'operation.ts → ops/core.ts: NullOf', // B4 · constructor inputs
  'operation.ts → ops/eval.ts: applyForeign', // B4 · shared reader rules
  'operation.ts → ops/guard.ts: UnstatedGuard', // B4 · move contract guards
  'operation.ts → ops/guard.ts: storedGuardInputs', // B4 · move contract guards
  'operation.ts → ops/kind.ts: cannotRefuse', // B4 · term facts
  'operation.ts → ops/kind.ts: isFiniteNumber', // B4 · term facts
  'operation.ts → ops/kind.ts: present', // B4 · term facts
  'operationChecks.ts → ops/eval.ts: applyForeign', // B4 · shared reader rules
  'operationChecks.ts → ops/kind.ts: present', // B4 · term facts
  'operationChecks.ts → ops/laws.ts: issueForeignEvidence', // B4 · foreign evidence
  'ops/arr.ts → <module state>: bodyDepth', // B3(b) · fold binders
  'ops/divRem.ts → <module state>: ROUNDING_MODES', // B3 · document the fixed lookup set
  'ops/integerTerm.ts → <module state>: INT', // B3 · document the fixed lookup set
  'ops/integerTerm.ts → <module state>: integerOps', // B3 · document the fixed lookup set
  'ops/kind.ts → <module state>: FINITE', // B3 · document the fixed lookup set
  'ops/kind.ts → <module state>: INT', // B3 · document the fixed lookup set
  'ops/kind.ts → <module state>: refusesOperandsOnly', // B3 · document the fixed lookup set
  'ops/laws.ts → <module state>: constructEvidence', // B3(d) · evidence readers
  'ops/laws.ts → <module state>: inspectEvidence', // B3(d) · evidence readers
  'policy.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'policy.ts → abstract/unordered.ts: ordered', // B4 · row 33
  'propertyChecks.ts → ops/kind.ts: isPortableValue', // B4 · term facts
  'propertyChecks.ts → ops/kind.ts: isSafeNumber', // B4 · term facts
  'prove/fn.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'prove/lower.ts → abstract/support.ts: noCandidate', // B4 · row 33
  'prove/lower.ts → ops/divRem.ts: isOnZero', // B4 · operator helpers
  'prove/lower.ts → ops/divRem.ts: isRoundingMode', // B4 · operator helpers
  'prove/lower.ts → ops/mulScaled.ts: isShift', // B4 · operator helpers
  'prove/policy.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'prove/shape.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'prove/shape.ts → ops/textChecks.ts: TextChecks', // B4 · term facts
  'prove/shape.ts → ops/textChecks.ts: isInteger', // B4 · term facts
  'prove/shape.ts → ops/textChecks.ts: textChecksOf', // B4 · term facts
  'prove/solve.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'prove/transition.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'prove/transition.ts → ops/kind.ts: isPortableRead', // B4 · term facts
  'prove/transition.ts → ops/textChecks.ts: TextChecks', // B4 · term facts
  'prove/witness.ts → abstract/unordered.ts: Slice', // B4 · row 33
  'relation.ts → ops/core.ts: NullOf', // B4 · constructor inputs
  'sqlLowering.ts → ops/divRem.ts: isOnZero', // B4 · operator helpers
  'sqlLowering.ts → ops/divRem.ts: isRoundingMode', // B4 · operator helpers
  'sqlLowering.ts → ops/guard.ts: matchGuard', // B4 · move contract guards
  'sqlLowering.ts → ops/integerTerm.ts: isFraction', // B4 · term facts
  'sqlLowering.ts → ops/integerTerm.ts: isIntegerLiteral', // B4 · term facts
  'sqlLowering.ts → ops/integerTerm.ts: isIntegerTerm', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: cannotRefuse', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: isFiniteNumber', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: isSafeRead', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: isText', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: kindOf', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: maxAbsOfAst', // B4 · term facts
  'sqlLowering.ts → ops/kind.ts: present', // B4 · term facts
  'sqlLowering.ts → ops/mulScaled.ts: isShift', // B4 · operator helpers
  'temporal.ts → globalThis: sharedKey', // W3 step 6 · temporal registry
  'transition.ts → <module state>: acceptors', // B3(e) · Schema acceptor cache
  'transitionCommutes.ts → abstract/fields.ts: SAFE', // B4 · row 33
  'transitionCommutes.ts → ops/kind.ts: cannotRefuse', // B4 · term facts
  'transitionCommutes.ts → ops/kind.ts: kindOf', // B4 · term facts
  'transitionLift.ts → <module state>: POST_ROOTS', // B3 · document the fixed lookup set
  'transitionLift.ts → <module state>: STATE_ROOTS', // B3 · document the fixed lookup set
] as const

test('MetaKit source modules use the public kernel and entry exports without hidden state', () => {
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

  const violations = new Set<string>()
  for (const [file, source] of sources) {
    inspect(source, (target, name) => violations.add(`${file} → ${target}: ${name}`))
  }
  const allowed = new Set<string>(allowlist)
  expect(allowlist, 'Sorted, unique allowlist').toEqual([...allowed].sort())
  const unexpected = [...violations].filter(violation => !allowed.has(violation)).sort()
  const stale = allowlist.filter(violation => !violations.has(violation))
  expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] })
})
