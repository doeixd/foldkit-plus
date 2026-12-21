/**
 * Closed Transition & Machine obligation algebra census (`census:transition-algebra`).
 *
 * Every `Transition` record is constructed in one low-level module (`transitionRecorded.ts`)
 * and every transformation of an existing `Transition` (guard updates, lifting,
 * state-Schema rebinding, `Machine.each` placement) routes through the one closed
 * internal algebra (`transitionPreserve.ts`) and `transitionAssemble.ts`, with sealed
 * recorded admission (`sealRecorded` / `unsealRecorded`).
 *
 * No other module in `packages/metakit/src/` may:
 * 1. construct a `Transition` record literal (`_tag: 'Transition'` with Transition fields);
 * 2. call `assemble` from outside the blessed constructors / algebra, or pass an object
 *    spread (`assemble({ ...t, ... })`) in ANY module;
 * 3. call `recorded` from outside the blessed modules, or spread into `recorded({ ...t })`;
 * 4. import or call `sealRecorded` / `unsealRecorded` outside the sealed algebra boundary;
 * 5. construct an ad-hoc spread over `keeps` (`keeps: { ...t.keeps, ... }`).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

/** Modules allowed to construct a `Transition` record literal directly. */
const literalConstructors: ReadonlySet<string> = new Set(['transitionRecorded.ts'])

/** Modules allowed to call `Transition.assemble` / `assemble(...)` (always without spreads, except pending tracked follow-ups). */
const assembleCallers: Readonly<Record<string, string>> = {
  'transitionPreserve.ts': 'closed transform algebra re-assembling existing transitions',
  'transitionMake.ts': 'Transition.make constructs a fresh transition from live Schemas',
  'transitionOpaque.ts': 'Transition.opaque constructs a fresh opaque transition from live Schemas',
  'transitionContract.ts':
    'Transition.contract.implement constructs a fresh transition from contract Schemas',
  'hostJs.ts': 'JS host builds a fresh transition from a bundle and live Schemas',
  'graph/resume.ts':
    'pending coordinator follow-up: switch holding() to transitionPreserve.rebindStateSchema',
}

/** Pending spread-into-`assemble` exceptions outside our file ownership; must only shrink to 0. */
const pendingAssembleSpreads: Readonly<Record<string, number>> = {
  'graph/resume.ts': 1,
}

/** Modules allowed to call low-level `recorded(...)` from `transitionRecorded.ts`. */
const recordedCallers: Readonly<Record<string, string>> = {
  'transitionAssemble.ts': 'assembles live Schemas with sealed recorded admission',
  'transitionPreserve.ts': 'closed transform algebra preserving obligations by construction',
  'interpreterLoad.ts': 'trusted bundle loader building recorded transitions from Loadable',
  'mutantTransition.ts': 'structural transition mutator cloning terms without recompiling Schemas',
  'prove/implements.ts':
    'pending coordinator follow-up: switch to transitionPreserve.withProofView',
  'prove/witness.ts':
    'pending coordinator follow-up: switch to transitionPreserve.withoutStateChecks',
}

/** Pending spread-into-`recorded` exceptions outside our file ownership; must only shrink to 0. */
const pendingRecordedSpreads: Readonly<Record<string, number>> = {
  'prove/implements.ts': 3,
  'prove/witness.ts': 1,
}

/** Pending `keeps: { ... }` spread exceptions outside our file ownership; must only shrink to 0. */
const pendingKeepsSpreads: Readonly<Record<string, number>> = {
  'abstract/replay.ts': 1,
  'prove/witness.ts': 1,
}

/** Modules allowed to import/use `sealRecorded`. */
const sealCallers: ReadonlySet<string> = new Set(['transitionRecorded.ts', 'transitionPreserve.ts'])

/** Modules allowed to import/use `unsealRecorded`. */
const unsealCallers: ReadonlySet<string> = new Set([
  'transitionRecorded.ts',
  'transitionAssemble.ts',
])

const TRANSITION_RECORD_PROPS: ReadonlySet<string> = new Set([
  'stateSchema',
  'keeps',
  'accepts',
  'carried',
])

const sourceFiles = (): ReadonlyArray<string> =>
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))

const resolveLocal = (importer: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined
  return posix.join(posix.dirname(importer), specifier).replace(/\.js$/, '.ts')
}

const propertyName = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)
    ? name.text
    : undefined

const isStringLit = (expr: ts.Expression, expected: string): boolean => {
  let current = expr
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression
  }
  return ts.isStringLiteralLike(current) && current.text === expected
}

const hasSpread = (expr: ts.Expression | undefined): boolean => {
  if (expr === undefined) return false
  let current = expr
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression
  }
  return (
    ts.isObjectLiteralExpression(current) &&
    current.properties.some(prop => ts.isSpreadAssignment(prop))
  )
}

interface ScanResult {
  readonly literalFiles: Set<string>
  readonly assembleFiles: Set<string>
  readonly assembleSpreadCounts: Map<string, number>
  readonly recordedFiles: Set<string>
  readonly recordedSpreadCounts: Map<string, number>
  readonly keepsSpreadCounts: Map<string, number>
  readonly sealFiles: Set<string>
  readonly unsealFiles: Set<string>
  readonly unauthorizedAssemble: Array<string>
  readonly unauthorizedRecorded: Array<string>
  readonly unauthorizedLiterals: Array<string>
  readonly unauthorizedSeal: Array<string>
  readonly unauthorizedUnseal: Array<string>
}

const scan = (): ScanResult => {
  const result: ScanResult = {
    literalFiles: new Set(),
    assembleFiles: new Set(),
    assembleSpreadCounts: new Map(),
    recordedFiles: new Set(),
    recordedSpreadCounts: new Map(),
    keepsSpreadCounts: new Map(),
    sealFiles: new Set(),
    unsealFiles: new Set(),
    unauthorizedAssemble: [],
    unauthorizedRecorded: [],
    unauthorizedLiterals: [],
    unauthorizedSeal: [],
    unauthorizedUnseal: [],
  }

  for (const file of sourceFiles()) {
    const text = read(file, srcDir)
    if (
      !text.includes('Transition') &&
      !text.includes('assemble') &&
      !text.includes('recorded') &&
      !text.includes('sealRecorded') &&
      !text.includes('unsealRecorded') &&
      !text.includes('keeps')
    ) {
      continue
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)

    const assembleIds = new Set<string>()
    const assembleNamespaces = new Set<string>()
    const recordedIds = new Set<string>()
    const recordedNamespaces = new Set<string>()

    for (const stmt of source.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
      const clause = stmt.importClause
      if (clause === undefined || clause.isTypeOnly) continue
      const target = resolveLocal(file, stmt.moduleSpecifier.text)
      if (target === undefined) continue
      const bindings = clause.namedBindings
      if (bindings === undefined) continue
      if (ts.isNamespaceImport(bindings)) {
        if (
          target === 'transitionAssemble.ts' ||
          target === 'transition.ts' ||
          target === 'index.ts'
        ) {
          assembleNamespaces.add(bindings.name.text)
        }
        if (target === 'transitionRecorded.ts') {
          recordedNamespaces.add(bindings.name.text)
        }
      } else if (ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          if (el.isTypeOnly) continue
          const imported = (el.propertyName ?? el.name).text
          const local = el.name.text
          if (target === 'transitionAssemble.ts' && imported === 'assemble') {
            assembleIds.add(local)
          }
          if (target === 'transition.ts' && imported === 'assemble') {
            assembleIds.add(local)
          }
          if (target === 'index.ts' && imported === 'Transition') {
            assembleNamespaces.add(local)
          }
          if (target === 'transitionRecorded.ts') {
            if (imported === 'recorded') recordedIds.add(local)
            if (imported === 'sealRecorded') {
              result.sealFiles.add(file)
              if (!sealCallers.has(file))
                result.unauthorizedSeal.push(`${file}: imports sealRecorded`)
            }
            if (imported === 'unsealRecorded') {
              result.unsealFiles.add(file)
              if (!unsealCallers.has(file)) {
                result.unauthorizedUnseal.push(`${file}: imports unsealRecorded`)
              }
            }
          }
        }
      }
    }

    if (file === 'transitionRecorded.ts') {
      result.sealFiles.add(file)
      result.unsealFiles.add(file)
    }

    const isCallee = (
      expr: ts.Expression,
      ids: ReadonlySet<string>,
      namespaces: ReadonlySet<string>,
      member: string,
    ): boolean =>
      (ts.isIdentifier(expr) && ids.has(expr.text)) ||
      (ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        namespaces.has(expr.expression.text) &&
        expr.name.text === member)

    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        let hasTransitionTag = false
        let hasTransitionField = false
        for (const prop of node.properties) {
          if (ts.isPropertyAssignment(prop)) {
            const name = propertyName(prop.name)
            if (name === '_tag' && isStringLit(prop.initializer, 'Transition')) {
              hasTransitionTag = true
            }
            if (name !== undefined && TRANSITION_RECORD_PROPS.has(name)) {
              hasTransitionField = true
            }
            if (name === 'keeps' && hasSpread(prop.initializer)) {
              result.keepsSpreadCounts.set(file, (result.keepsSpreadCounts.get(file) ?? 0) + 1)
            }
          } else if (ts.isShorthandPropertyAssignment(prop)) {
            if (TRANSITION_RECORD_PROPS.has(prop.name.text)) {
              hasTransitionField = true
            }
          }
        }
        if (hasTransitionTag && hasTransitionField) {
          result.literalFiles.add(file)
          if (!literalConstructors.has(file)) {
            result.unauthorizedLiterals.push(`${file}: constructs Transition record literal`)
          }
        }
      }

      if (ts.isCallExpression(node)) {
        if (isCallee(node.expression, assembleIds, assembleNamespaces, 'assemble')) {
          result.assembleFiles.add(file)
          if (!(file in assembleCallers)) {
            result.unauthorizedAssemble.push(`${file}: calls assemble outside closed algebra`)
          }
          if (hasSpread(node.arguments[0])) {
            result.assembleSpreadCounts.set(file, (result.assembleSpreadCounts.get(file) ?? 0) + 1)
          }
        }
        if (isCallee(node.expression, recordedIds, recordedNamespaces, 'recorded')) {
          result.recordedFiles.add(file)
          if (!(file in recordedCallers)) {
            result.unauthorizedRecorded.push(`${file}: calls recorded outside closed algebra`)
          }
          if (hasSpread(node.arguments[0])) {
            result.recordedSpreadCounts.set(file, (result.recordedSpreadCounts.get(file) ?? 0) + 1)
          }
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          recordedNamespaces.has(node.expression.expression.text)
        ) {
          if (node.expression.name.text === 'sealRecorded') {
            result.sealFiles.add(file)
            if (!sealCallers.has(file)) result.unauthorizedSeal.push(`${file}: calls sealRecorded`)
          }
          if (node.expression.name.text === 'unsealRecorded') {
            result.unsealFiles.add(file)
            if (!unsealCallers.has(file)) {
              result.unauthorizedUnseal.push(`${file}: calls unsealRecorded`)
            }
          }
        }
      }

      ts.forEachChild(node, visit)
    }

    visit(source)
  }

  return result
}

let cachedScan: ScanResult | undefined
const scannedOnce = (): ScanResult => (cachedScan ??= scan())

test('no module outside the closed transition algebra constructs, spreads, or unseals a Transition', () => {
  const scanned = scannedOnce()
  expect(scanned.unauthorizedLiterals).toEqual([])
  expect(scanned.unauthorizedAssemble).toEqual([])
  expect(Object.fromEntries([...scanned.assembleSpreadCounts].sort())).toEqual(
    pendingAssembleSpreads,
  )
  expect(scanned.unauthorizedRecorded).toEqual([])
  expect(scanned.unauthorizedSeal).toEqual([])
  expect(scanned.unauthorizedUnseal).toEqual([])
  expect(Object.fromEntries([...scanned.recordedSpreadCounts].sort())).toEqual(
    pendingRecordedSpreads,
  )
  expect(Object.fromEntries([...scanned.keepsSpreadCounts].sort())).toEqual(pendingKeepsSpreads)
})

test('every blessed module in the transition algebra allowlist exists and is still needed', () => {
  const files = new Set(sourceFiles())
  const scanned = scannedOnce()

  for (const file of [
    ...literalConstructors,
    ...Object.keys(assembleCallers),
    ...Object.keys(recordedCallers),
    ...sealCallers,
    ...unsealCallers,
  ]) {
    expect(files.has(file), `Allowlisted module ${file} exists`).toBe(true)
  }

  expect([...scanned.literalFiles].sort()).toEqual([...literalConstructors].sort())
  expect([...scanned.assembleFiles].sort()).toEqual(Object.keys(assembleCallers).sort())
  expect([...scanned.recordedFiles].sort()).toEqual(Object.keys(recordedCallers).sort())
  expect([...scanned.sealFiles].sort()).toEqual([...sealCallers].sort())
  expect([...scanned.unsealFiles].sort()).toEqual([...unsealCallers].sort())
})
