/**
 * Custom `any` and `patch` folds for `Machine.each`:
 * - `eachGuardFold` preserves `id: 'any'` (so `guardExplain`, `Compile`, SQL and
 *   the prover read `rows.where` directly), probes a `Keyed` list in O(log n),
 *   refuses duplicate matching keys on plain arrays, and returns the addressed
 *   row's raw guard answer (`true`, `false`, `null`, non-boolean or `Refusal`)
 *   so `stepWith` produces the exact same `Guard` / `GuardRefused` as the child.
 * - `eachPatchFold` preserves `id: 'patch'` (so `wayOf`, `stepObserved` and
 *   `oneWriter` see a keyed patch), evaluates write RHS expressions before
 *   checking nullable/union ancestors for exact `Unwritable` refusals, and
 *   applies row-level `Arr.keyed` / `Sets.of` write-hold readers discovered from
 *   the row Schema's annotations.
 */
import { Option, Result, SchemaAST } from 'effect'
import { Absent } from './absent.js'
import * as Node from './node.js'
import { anyFold, patchFold } from './ops/folds.js'
import { formatValue } from './ops/format.js'
import { makeOp } from './ops/rec.js'
import * as Path from './path.js'
import { KEYED_ANNOTATION_KEY, setListOf } from './pathSchema.js'
import { isHeldList, readable, readAt } from './pathStore.js'
import type { WriteCheck } from './machineEachSubstitute.js'
import type * as Transition from './transitionShape.js'
import { Refused, Why } from './transitionStep.js'
import type { WriteHolds } from './writeHolds.js'

/** Symbol carrying the key field on `eachGuardFold` so `Compile` recognizes and lowers it faithfully. */
export const EACH_GUARD_KEY = /*#__PURE__*/ Symbol.for('metakit/eachGuard')

/** Symbol carrying the unlowerable reason on `eachPatchFold` so `Compile` refuses it cleanly. */
export const EACH_PATCH_KEY = /*#__PURE__*/ Symbol.for('metakit/eachPatch')

/** Emit shape metadata so emit evaluation refusals are reported before `Unwritable`. */
export interface EachEmitSpec {
  readonly hasWhen: boolean
  readonly fieldCount: number
}

/** Packed-node layout carried by `eachPatchFold` (the nodes themselves live in `rows.value` so `Node.mapRows` rewrites them). */
export interface EachPatchPlan {
  readonly writeCount: number
  readonly writeChecks: ReadonlyArray<WriteCheck>
  readonly emits: ReadonlyArray<EachEmitSpec>
}

export type HoldsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
  prior?: WriteHolds,
) => Option.Option<WriteHolds>

/**
 * Discover `Arr.keyed` and `Sets.of` write-hold readers attached to annotations
 * inside `ast` without statically importing either module, so pages that
 * declare neither keep none of that code.
 */
export const holdsReaders = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST>,
  out: { keyed?: HoldsOf; set?: HoldsOf },
): void => {
  if (seen.has(ast)) return
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) {
    holdsReaders(ast.thunk(), seen, out)
    return
  }
  if (SchemaAST.isUnion(ast)) {
    for (const member of ast.types) holdsReaders(member, seen, out)
    return
  }
  if (SchemaAST.isObjects(ast)) {
    for (const property of ast.propertySignatures) holdsReaders(property.type, seen, out)
    return
  }
  if (SchemaAST.isArrays(ast)) {
    for (const element of ast.elements) holdsReaders(element, seen, out)
    for (const rest of ast.rest) holdsReaders(rest, seen, out)
    return
  }
  if (!SchemaAST.isDeclaration(ast)) return
  const set = setListOf(ast)
  if (Option.isSome(set)) out.set ??= set.value.holdsOf
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (typeof keyed === 'object' && keyed !== null && 'holdsOf' in keyed) {
    out.keyed ??= keyed.holdsOf as HoldsOf
  }
  for (const param of ast.typeParameters) holdsReaders(param, seen, out)
}

/** Per-field `WriteHolds` for `fields` of `rowAst`, combining `Arr.keyed` and `Sets.of` readers. */
export const fieldHoldsOf = (
  rowAst: SchemaAST.AST,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): ReadonlyMap<string, WriteHolds> => {
  const readers: { keyed?: HoldsOf; set?: HoldsOf } = {}
  holdsReaders(rowAst, new Set(), readers)
  const fieldHolds = new Map<string, WriteHolds>()
  if (readers.keyed !== undefined || readers.set !== undefined) {
    for (const [field] of fields) {
      let holds: Option.Option<WriteHolds> =
        readers.keyed === undefined ? Option.none() : readers.keyed(rowAst, [field])
      if (readers.set !== undefined) {
        holds = readers.set(rowAst, [field], Option.isSome(holds) ? holds.value : undefined)
      }
      if (Option.isSome(holds)) fieldHolds.set(field, holds.value)
    }
  }
  return fieldHolds
}

/** Whether `value` is an `Option` (the only value `readable` unwraps to a different reference). */
const holdsOption = (value: unknown): boolean => !Object.is(readable(value), value)

const heldTag = (before: unknown, { at, tag }: Transition.TagWrite): Option.Option<unknown> =>
  Option.flatMap(readAt(at, before, false), union =>
    union === null || union === undefined
      ? Option.none()
      : Option.some(
          typeof union === 'object' && Object.hasOwn(union, tag)
            ? (union as Readonly<Record<string, unknown>>)[tag]
            : undefined,
        ),
  )

const variantRefusal = (
  before: unknown,
  target: ReadonlyArray<string>,
  value: unknown,
  walked: Result.Result<Transition.VariantWrite, string>,
): Option.Option<Refused> => {
  if (Result.isFailure(walked)) {
    return Option.some(new Refused({ why: Why.Unwritable({ target, detail: walked.failure }) }))
  }
  const { checks, tagWrite } = walked.success
  if (Option.isSome(tagWrite)) {
    const held = heldTag(before, tagWrite.value)
    if (Option.isSome(held) && !Object.is(held.value, value)) {
      return Option.some(
        new Refused({
          why: Why.Unwritable({
            target,
            detail: `changes the variant of "${Path.format(tagWrite.value.at)}" from ${formatValue(held.value)} to ${formatValue(value)}: write the whole value`,
          }),
        }),
      )
    }
  }
  for (const check of checks) {
    const { at, allowed } = check
    const held = heldTag(before, check)
    if (Option.isNone(held)) continue
    const variant = held.value
    if (allowed.some(each => Object.is(each, variant))) continue
    const owners =
      allowed.length === 0
        ? 'a field of no variant'
        : `a field of the variant${allowed.length > 1 ? 's' : ''} ${allowed.map(each => JSON.stringify(each)).join(', ')} only`
    return Option.some(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is ${owners}, and "${Path.format(at)}" holds the variant ${JSON.stringify(variant)}: write the whole value`,
        }),
      }),
    )
  }
  return Option.none()
}

const unwritableAt = (state: unknown, target: ReadonlyArray<string>): Option.Option<Refused> => {
  const inside = target
    .slice(0, -1)
    .findIndex((_, index) =>
      Option.exists(readAt(target.slice(0, index + 1), state, false), holdsOption),
    )
  if (inside !== -1) {
    return Option.some(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is inside the Option at "${Path.format(target.slice(0, inside + 1))}": write the whole value`,
        }),
      }),
    )
  }
  const missing = target.slice(0, -1).findIndex((_, index) => {
    const held = readAt(target.slice(0, index + 1), state, false)
    return Option.isNone(held) || held.value === null || held.value === undefined
  })
  if (missing !== -1) {
    return Option.some(
      new Refused({
        why: Why.Unwritable({
          target,
          detail: `is under "${Path.format(target.slice(0, missing + 1))}", which holds no value: write the whole value`,
        }),
      }),
    )
  }
  return Option.none()
}

/** Wrap a `Refused` in a `Node.Refusal` carrying `cause` so `stepWith` recovers it. */
export const wrapRefused = (refused: Refused): Node.Refusal =>
  Object.assign(
    new Node.Refusal({ reason: 'failed', at: 'Machine.each', detail: refused.reason }),
    { cause: refused },
  )

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const withEach = (
  env: unknown,
  element: unknown,
  binder: Node.Binder,
): Readonly<Record<PropertyKey, unknown>> =>
  env !== null && typeof env === 'object' && !Array.isArray(env)
    ? { ...(env as Record<PropertyKey, unknown>), [binder.slot]: element }
    : { [binder.slot]: element }

const listElements = (source: unknown): ReadonlyArray<unknown> | undefined =>
  isHeldList(source) ? source.toArray() : Array.isArray(source) ? source : undefined

/** Guard fold for `Machine.each`: see module documentation. */
export const eachGuardFold = (keyField: string): Node.Fold =>
  Object.assign(
    {
      id: 'any' as const,
      evaluate: (
        rows: Node.Rows,
        source: unknown,
        env: unknown,
        run: (node: Node.Node, env: unknown) => unknown,
      ) => {
        const where = Option.getOrUndefined(rows.where)
        if (where === undefined || !Node.$is('If')(where)) {
          return anyFold.evaluate(rows, source, env, run)
        }
        if (isHeldList(source)) {
          const pin = source.pinOf(rows)
          if (Option.isSome(pin) && pin.value.field === source.keyField && !pin.value.negated) {
            const key = source.keyOf(run(pin.value.value, env))
            if (Option.isSome(key)) {
              const found = source.get(key.value)
              if (Option.isNone(found)) return false
              return run(where.then, withEach(env, found.value, rows.binder))
            }
          }
        }
        if (source === null || source === undefined) return null
        if (Node.isRefusal(source)) return source
        const elements = listElements(source)
        if (elements === undefined) return Node.illTyped('rows.any', 'a list', source)
        let matched: unknown
        let matchCount = 0
        let matchRefusal: Node.Refusal | undefined
        for (const element of elements) {
          const hit = run(where.cond, withEach(env, element, rows.binder))
          if (Node.isRefusal(hit)) {
            matchRefusal ??= hit
            continue
          }
          if (hit === true) {
            matchCount++
            if (matchCount === 1) {
              matched = element
            } else {
              const dupKey =
                element !== null && typeof element === 'object' && Object.hasOwn(element, keyField)
                  ? (element as Readonly<Record<string, unknown>>)[keyField]
                  : undefined
              return new Node.Refusal({
                reason: 'duplicate-key',
                at: 'keyed',
                detail: `two rows hold the key ${typeof dupKey === 'string' ? JSON.stringify(dupKey) : String(dupKey)} on field "${keyField}"`,
              })
            }
          }
        }
        if (matchRefusal !== undefined) return matchRefusal
        if (matchCount === 0) return false
        return run(where.then, withEach(env, matched, rows.binder))
      },
      judge: anyFold.judge,
    },
    { [EACH_GUARD_KEY]: keyField },
  )

const writeRowFields = (
  element: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<readonly [string, unknown]>,
  fieldHolds: ReadonlyMap<string, WriteHolds>,
): Readonly<Record<string, unknown>> | Node.Refusal => {
  let next: Record<string, unknown> | undefined
  for (const [field, value] of entries) {
    const owned = Object.hasOwn(element, field)
    if (!owned && (value === null || value === Absent)) continue
    if (value === Absent) {
      next ??= { ...element }
      delete next[field]
      continue
    }
    const held = owned ? element[field] : undefined
    const holds = fieldHolds.get(field)
    const kept =
      holds !== undefined
        ? holds.hold(value, held)
        : isHeldList(held) && Array.isArray(value)
          ? held.rebuild(value)
          : value
    if (Node.isRefusal(kept)) return kept
    if (holdsOption(held)) {
      if (Object.is(readable(held), kept)) continue
      next ??= { ...element }
      next[field] = Option.fromNullOr(kept)
    } else {
      if (Object.is(held, kept)) continue
      next ??= { ...element }
      next[field] = kept
    }
  }
  return next ?? element
}

const firstEmitRefusal = (
  packed: ReadonlyArray<Node.Node>,
  plan: EachPatchPlan,
  rowEnv: unknown,
  run: (node: Node.Node, env: unknown) => unknown,
): Node.Refusal | undefined => {
  let cursor = plan.writeCount
  for (const emit of plan.emits) {
    let fires: unknown = true
    if (emit.hasWhen) {
      fires = run(packed[cursor++]!, rowEnv)
      if (Node.isRefusal(fires)) return fires
    }
    if (fires !== true) {
      cursor += emit.fieldCount
      continue
    }
    for (let f = 0; f < emit.fieldCount; f++) {
      const value = run(packed[cursor++]!, rowEnv)
      if (Node.isRefusal(value)) return value
    }
  }
  return undefined
}

/** Pack ordered write RHSs and child emits into a single `rows.value` node so `Node.mapRows` rewrites them. */
export const packEachPatch = (
  orderedWrites: ReadonlyArray<Node.Node>,
  writeChecks: ReadonlyArray<WriteCheck>,
  fieldHolds: ReadonlyMap<string, WriteHolds>,
  emits: ReadonlyArray<Transition.EmitSpec>,
  toElement: (node: Node.Node) => Node.Node,
): { readonly plan: EachPatchPlan; readonly packedValue: Node.Node | undefined } => {
  const packedNodes: Array<Node.Node> = [...orderedWrites]
  const emitSpecs: Array<EachEmitSpec> = []
  if ((writeChecks.length > 0 || fieldHolds.size > 0) && emits.length > 0) {
    for (const entry of emits) {
      const hasWhen = Option.isSome(entry.when)
      if (Option.isSome(entry.when)) packedNodes.push(toElement(entry.when.value))
      for (const [, fieldNode] of entry.fields) packedNodes.push(toElement(fieldNode))
      emitSpecs.push({ hasWhen, fieldCount: entry.fields.length })
    }
  }
  const packedValue: Node.Node | undefined =
    packedNodes.length === 0
      ? undefined
      : Node.Call({
          op: makeOp,
          args: [
            Node.Lit({ value: packedNodes.map((_, index) => [`_${index}`, false] as const) }),
            ...packedNodes,
          ],
        })
  return {
    plan: { writeCount: orderedWrites.length, writeChecks, emits: emitSpecs },
    packedValue,
  }
}

/** Patch fold for `Machine.each`: see module documentation. */
export const eachPatchFold = (
  plan: EachPatchPlan,
  fieldHolds: ReadonlyMap<string, WriteHolds>,
): Node.Fold => {
  const reasons: Array<string> = []
  if (plan.writeChecks.length > 0) reasons.push('write-time row checks')
  if (fieldHolds.size > 0) reasons.push('held row fields (Sets.of or nested Arr.keyed)')
  if (reasons.length === 0) reasons.push('multi-write evaluation ordering')
  const detail = `a Machine.each patch with ${reasons.join(' and ')}`

  const patchElement = (
    element: unknown,
    env: unknown,
    rows: Node.Rows,
    run: (node: Node.Node, env: unknown) => unknown,
  ): unknown => {
    if (!isRecord(element)) return Node.illTyped('rows.patch', 'a record', element)
    const rowEnv = withEach(env, element, rows.binder)
    const packed: ReadonlyArray<Node.Node> =
      Option.isSome(rows.value) && Node.$is('Call')(rows.value.value)
        ? rows.value.value.args.slice(1)
        : []
    const rhsValues: Array<unknown> = []
    for (let i = 0; i < plan.writeCount; i++) {
      const value = run(packed[i]!, rowEnv)
      if (Node.isRefusal(value)) return value
      rhsValues.push(value === undefined ? null : value)
    }
    const entries: Array<readonly [string, unknown]> = []
    for (const [field, valueNode] of rows.set) {
      const value = run(valueNode, rowEnv)
      if (Node.isRefusal(value)) return value
      entries.push([field, value === undefined ? null : value])
    }
    if (plan.writeChecks.length > 0) {
      for (const check of plan.writeChecks) {
        const variant = variantRefusal(
          element,
          check.target,
          rhsValues[check.rhsIndex],
          check.variant,
        )
        if (Option.isSome(variant)) {
          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(variant.value)
        }
        const unwritable = unwritableAt(element, check.target)
        if (Option.isSome(unwritable)) {
          return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(unwritable.value)
        }
      }
    }
    const written = writeRowFields(element, entries, fieldHolds)
    if (Node.isRefusal(written)) {
      return firstEmitRefusal(packed, plan, rowEnv, run) ?? written
    }
    return written
  }

  return Object.assign(
    {
      id: 'patch' as const,
      evaluate: (
        rows: Node.Rows,
        source: unknown,
        env: unknown,
        run: (node: Node.Node, env: unknown) => unknown,
      ) => {
        if (isHeldList(source)) {
          const pin = source.pinOf(rows)
          if (Option.isSome(pin) && pin.value.field === source.keyField && !pin.value.negated) {
            const key = source.keyOf(run(pin.value.value, env))
            if (Option.isSome(key)) {
              const found = source.get(key.value)
              if (Option.isNone(found)) return source
              const next = patchElement(found.value, env, rows, run)
              if (Node.isRefusal(next)) return next
              return next === found.value ? source : source.replace(key.value, next)
            }
          }
        }
        if (source === null || source === undefined) return null
        if (Node.isRefusal(source)) return source
        const elements = listElements(source)
        if (elements === undefined) return Node.illTyped('rows.patch', 'a list', source)
        const where = Option.getOrUndefined(rows.where)
        let changed = false
        const out: Array<unknown> = []
        for (const element of elements) {
          const passed =
            where === undefined ? true : run(where, withEach(env, element, rows.binder))
          if (Node.isRefusal(passed)) return passed
          if (passed !== true) {
            out.push(element)
            continue
          }
          const next = patchElement(element, env, rows, run)
          if (Node.isRefusal(next)) return next
          changed ||= next !== element
          out.push(next)
        }
        if (!changed) return source
        return isHeldList(source) ? source.rebuild(out) : out
      },
      judge: patchFold.judge,
    },
    { [EACH_PATCH_KEY]: detail },
  )
}
