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
 *   holds the resulting fields by their plans (`fieldHoldsOf`).
 *
 * Their names do not say their readings, so both are recorded with `ownFold`:
 * the node key names each by its identity, and no artifact carries them, since
 * a decoded name would read as the kernel fold.
 */
import { Option, Result, type SchemaAST } from 'effect'
import { Absent } from './absent.js'
import { uncertainAncestorPrefixes } from './footprint.js'
import { rowKey } from './keyedList.js'
import { duplicateKey } from './keyRow.js'
import * as Node from './node.js'
import { ownFold, withEach } from './nodeTree.js'
import { anyFold, patchFold } from './ops/folds.js'
import { makeOp } from './ops/rec.js'
import { isHeldList, readAt, type HeldList } from './pathStore.js'
import type { WriteCheck, WriteStep } from './machineEachSubstitute.js'
import type { HeldWrite } from './passes/held.js'
import { Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import type * as Transition from './transitionShape.js'
import { Origin, Refused, Why } from './transitionStep.js'
import { holdWrite } from './writeHoldRun.js'
import { containsKeyedOrSet } from './writeHolds.js'
import { insideOptionProblem, missingParentProblem, variantProblem } from './writeStepChecks.js'
import { runsBefore, StepOrder, WriteOrder } from './writeStepOrder.js'
import { compileHoldPlan, type CompiledHold } from './writeHoldsOf.js'

/** Symbol carrying the key field on `eachGuardFold` so `Compile` recognizes and lowers it faithfully. */
export const EACH_GUARD_KEY = /*#__PURE__*/ Symbol.for('metakit/eachGuard')

/** Symbol carrying the unlowerable reason on `eachPatchFold` so `Compile` refuses it cleanly. */
export const EACH_PATCH_KEY = /*#__PURE__*/ Symbol.for('metakit/eachPatch')

/** Symbol carrying, on a fold `keepingRows` made, its `RowKept`, so `Compile` checks each row it writes. */
export const EACH_ROW_KEY = /*#__PURE__*/ Symbol.for('metakit/eachRow')

/** What a `Machine.each` patch keeps at each row it writes: the child's owners (`Keeps.owners`), and the key field that names the row. */
export interface RowKept {
  readonly keyField: string
  readonly owners: Transition.Keeps['owners']
}

/** Sentinel preserving an explicit own `undefined` from a child's `stepRow` across `evalNode`'s `Opaque` boundary. */
export const EXPLICIT_UNDEFINED: unique symbol = Symbol('metakit/eachUndefined')

/** Emit shape metadata so emit evaluation refusals are reported before `Unwritable`. */
interface EachEmitSpec {
  readonly hasWhen: boolean
  readonly fieldCount: number
}

/** Packed-node layout carried by `eachPatchFold` (the nodes themselves live in `rows.value` so `Node.mapRows` rewrites them). */
interface EachPatchPlan {
  readonly writeCount: number
  readonly writeChecks: ReadonlyArray<WriteCheck>
  readonly writeSteps: ReadonlyArray<WriteStep>
  readonly steppedFields: ReadonlySet<string>
  readonly emits: ReadonlyArray<EachEmitSpec>
}

/** The plan `write` carries, which the child's own step holds it by and the Held fact reports. */
const carriedHold = (write: HeldWrite): Option.Option<CompiledHold> =>
  Option.map(Option.fromUndefinedOr(write.holds ?? write.optionHold), writeHolds => ({
    plan: writeHolds.held,
    hasKeyedOrSet: containsKeyedOrSet(writeHolds.held),
    writeHolds,
  }))

/**
 * The hold plan of each of `fields`. A field the child writes whole is held
 * by the plan its write carries, so the row and the child's step hold it by
 * one plan. A field built from writes below it, or from a write of the whole
 * row, has no write of its own: it is held by `rowAst`'s plan at the field.
 */
export const fieldHoldsOf = (
  rowAst: SchemaAST.AST,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  writes: ReadonlyArray<HeldWrite>,
): ReadonlyMap<string, CompiledHold> => {
  const fieldHolds = new Map<string, CompiledHold>()
  for (const [field] of fields) {
    const own = writes.find(write => write.target.length === 1 && write.target[0] === field)
    const compiled = own === undefined ? compileHoldPlan(rowAst, [field]) : carriedHold(own)
    if (Option.isSome(compiled)) {
      fieldHolds.set(field, compiled.value)
    }
  }
  return fieldHolds
}

/** Wrap a `Refused` in a `Node.Refusal` carrying `cause` so `stepWith` recovers it. */
export const wrapRefused = (refused: Refused): Node.Refusal =>
  Object.assign(
    new Node.Refusal({ reason: 'failed', at: 'Machine.each', detail: refused.reason }),
    { cause: refused },
  )

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const withoutEach = (env: unknown, binder: Node.Binder): unknown => {
  if (env === null || typeof env !== 'object' || !Object.hasOwn(env, binder.slot)) return env
  const { [binder.slot]: _, ...rest } = env as Record<PropertyKey, unknown>
  return rest
}

const listElements = (source: unknown): ReadonlyArray<unknown> | undefined =>
  isHeldList(source) ? source.toArray() : Array.isArray(source) ? source : undefined

/** The refusal of a second row matching the key `element` holds, as a keyed list reads its key. */
export const duplicateKeyRefusal = (element: unknown, keyField: string): Node.Refusal =>
  new Node.Refusal(duplicateKey(keyField, rowKey(element, keyField)))

/**
 * Check the child's starting-row state admission on `row` before its guard
 * evaluates, matching direct child step precedence (`State` before `Guard` / `EmitValues`).
 */
const checkStartingRow = (
  rows: Node.Rows,
  env: unknown,
  row: unknown,
  keyField: string,
  rowWritten: Transition.WrittenStage,
):
  | { readonly ok: true; readonly row: unknown }
  | { readonly ok: false; readonly refusal: Node.Refusal } => {
  const started = rowWritten.copy(row)
  if (Result.isSuccess(started)) return { ok: true, row: started.success }
  const key = Segment.Key({ key: isRecord(row) ? row[keyField] : undefined })
  const list = listOf(rows, env)
  return {
    ok: false,
    refusal: wrapRefused(
      new Refused({
        why: underRow(started.failure.why, [...list.place, key], list.target),
      }),
    ),
  }
}

/** Guard fold for `Machine.each`: see module documentation. */
export const eachGuardFold = (
  keyField: string,
  rowWritten?: Transition.WrittenStage,
  rowOwners?: Transition.Keeps['owners'],
): Node.Fold =>
  ownFold(
    'Machine.each',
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
                if (rowWritten !== undefined) {
                  const checked = checkStartingRow(rows, env, found.value, keyField, rowWritten)
                  if (!checked.ok) return checked.refusal
                  return run(where.then, withEach(env, checked.row, rows.binder))
                }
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
                return duplicateKeyRefusal(element, keyField)
              }
            }
          }
          if (matchRefusal !== undefined) return matchRefusal
          if (matchCount === 0) return false
          if (rowWritten !== undefined) {
            const checked = checkStartingRow(rows, env, matched, keyField, rowWritten)
            if (!checked.ok) return checked.refusal
            return run(where.then, withEach(env, checked.row, rows.binder))
          }
          return run(where.then, withEach(env, matched, rows.binder))
        },
        judge: <T>(
          rows: Node.Rows,
          partialEnv: unknown,
          reader: Node.RowsReader<T>,
          lookup: (path: Node.PathNode) => Option.Option<unknown>,
          foreign?: Node.ForeignImplementations,
        ): T => {
          const where = Option.getOrUndefined(rows.where)
          if (where === undefined || !Node.$is('If')(where)) {
            return anyFold.judge(rows, partialEnv, reader, lookup, foreign)
          }
          const sourceNode = Node.rowsSource(rows.over)
          const source = reader.judge(sourceNode, partialEnv)
          const outer = withoutEach(partialEnv, rows.binder)
          const sourceValue = reader.known(source)
          const kept = (): T => reader.kept(rows, source, outer)
          const heldList: HeldList | undefined = Option.isSome(sourceValue)
            ? isHeldList(sourceValue.value)
              ? sourceValue.value
              : undefined
            : Node.$is('Path')(sourceNode) &&
                sourceNode.bound === undefined &&
                sourceNode.set === undefined
              ? Option.getOrUndefined(
                  Option.filter(
                    lookup(sourceNode),
                    (value): value is HeldList => isHeldList(value) && !value.whole,
                  ),
                )
              : undefined
          if (heldList !== undefined) {
            const pin = heldList.pinOf(rows)
            if (Option.isSome(pin) && pin.value.field === heldList.keyField && !pin.value.negated) {
              const pinVal = reader.known(reader.judge(pin.value.value, outer))
              if (Option.isSome(pinVal)) {
                const key = heldList.keyOf(pinVal.value)
                if (Option.isSome(key)) {
                  const found = heldList.get(key.value)
                  if (Option.isNone(found)) return heldList.whole ? reader.value(false) : kept()
                  let targetRow = found.value
                  if (rowWritten !== undefined) {
                    const checked = checkStartingRow(rows, outer, targetRow, keyField, rowWritten)
                    if (!checked.ok) return reader.value(checked.refusal)
                    targetRow = checked.row
                  }
                  const judged = reader.judge(where.then, withEach(outer, targetRow, rows.binder))
                  const known = reader.known(judged)
                  return Option.isSome(known) ? reader.value(known.value) : kept()
                }
              }
            }
          }
          if (Option.isNone(sourceValue)) return kept()
          const rawSource = sourceValue.value
          if (rawSource === null || rawSource === undefined) return reader.value(null)
          if (Node.isRefusal(rawSource)) return reader.value(rawSource)
          const elements = listElements(rawSource)
          if (elements === undefined) {
            return reader.value(Node.illTyped('rows.any', 'a list', rawSource))
          }
          for (let index = 0; index < elements.length; index++) {
            if (!Object.hasOwn(elements, index)) return kept()
          }
          let matched: unknown
          let matchCount = 0
          let matchRefusal: Node.Refusal | undefined
          let hasUnknownCond = false
          for (const element of elements) {
            const hitKnown = reader.known(
              reader.judge(where.cond, withEach(outer, element, rows.binder)),
            )
            if (Option.isNone(hitKnown)) {
              hasUnknownCond = true
              continue
            }
            const hit = hitKnown.value
            if (Node.isRefusal(hit)) {
              matchRefusal ??= hit
              continue
            }
            if (hit === true) {
              matchCount++
              if (matchCount === 1) {
                matched = element
              } else {
                return reader.value(duplicateKeyRefusal(element, keyField))
              }
            }
          }
          if (hasUnknownCond) return kept()
          if (matchRefusal !== undefined) return reader.value(matchRefusal)
          if (matchCount === 0) return reader.value(false)
          let targetRow = matched
          if (rowWritten !== undefined) {
            const checked = checkStartingRow(rows, outer, targetRow, keyField, rowWritten)
            if (!checked.ok) return reader.value(checked.refusal)
            targetRow = checked.row
          }
          const judged = reader.judge(where.then, withEach(outer, targetRow, rows.binder))
          const known = reader.known(judged)
          return Option.isSome(known) ? reader.value(known.value) : kept()
        },
      },
      { [EACH_GUARD_KEY]: keyField },
      rowWritten !== undefined && rowOwners !== undefined
        ? { [EACH_ROW_KEY]: { keyField, owners: rowOwners } satisfies RowKept }
        : {},
    ),
  )

const writeRowFields = (
  element: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<readonly [string, unknown]>,
  fieldHolds: ReadonlyMap<string, CompiledHold>,
  steppedFields: ReadonlySet<string>,
  preHeld: ReadonlyMap<string, unknown>,
): Readonly<Record<string, unknown>> | Node.Refusal => {
  let next: Record<string, unknown> | undefined
  for (const [field, value] of entries) {
    const owned = Object.hasOwn(element, field)
    if (steppedFields.has(field)) {
      if (value === Absent) {
        if (!owned) continue
        next ??= { ...element }
        delete next[field]
        continue
      }
      const raw = value === EXPLICIT_UNDEFINED ? undefined : value
      if (owned && Object.is(element[field], raw)) continue
      next ??= { ...element }
      Object.defineProperty(next, field, {
        value: raw,
        enumerable: true,
        writable: true,
        configurable: true,
      })
      continue
    }
    if (!owned && (value === null || value === Absent)) continue
    if (value === Absent) {
      next ??= { ...element }
      delete next[field]
      continue
    }
    const held = owned ? Option.some(element[field]) : Option.none()
    const kept = preHeld.has(field)
      ? preHeld.get(field)
      : holdWrite(value, held, element, fieldHolds.get(field)?.writeHolds)
    if (Node.isRefusal(kept)) return kept
    if (Option.exists(held, current => Object.is(current, kept))) continue
    next ??= { ...element }
    Object.defineProperty(next, field, {
      value: kept,
      enumerable: true,
      writable: true,
      configurable: true,
    })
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

/**
 * Bound row paths read by `eachPatchFold`'s write-time checks (variant tags
 * and absent-capable ancestors) so every node walker sees them through
 * `rows.value` without depending on `transition.place`.
 */
const writeCheckReadNodes = (
  writeChecks: ReadonlyArray<WriteCheck>,
  rowAst: SchemaAST.AST,
  binder: Node.Binder,
): ReadonlyArray<Node.Node> => {
  if (writeChecks.length === 0) return []
  const seen = new Set<string>()
  const nodes: Array<Node.Node> = []
  const add = (segments: ReadonlyArray<string>): void => {
    const key = JSON.stringify(segments)
    if (seen.has(key)) return
    seen.add(key)
    nodes.push(Node.Path({ segments, ast: Option.none(), bound: binder }))
  }
  for (const check of writeChecks) {
    if (Result.isFailure(check.variant)) {
      for (let k = 1; k < check.target.length; k++) add(check.target.slice(0, k))
      continue
    }
    const { checks, tagWrite } = check.variant.success
    for (const entry of [...checks, ...Option.toArray(tagWrite)]) {
      add([...entry.at, entry.tag])
    }
    for (const prefix of uncertainAncestorPrefixes(rowAst, check.target)) {
      add(prefix)
    }
  }
  return nodes
}

/** Pack ordered write RHSs, child emits, and write-check reads into `rows.value` so every walker and `Node.mapRows` sees them. */
export const packEachPatch = (
  orderedWrites: ReadonlyArray<Node.Node>,
  writeChecks: ReadonlyArray<WriteCheck>,
  writeSteps: ReadonlyArray<WriteStep>,
  steppedFields: ReadonlySet<string>,
  fieldHolds: ReadonlyMap<string, CompiledHold>,
  emits: ReadonlyArray<Transition.EmitSpec>,
  toElement: (node: Node.Node) => Node.Node,
  rowAst: SchemaAST.AST,
  binder: Node.Binder,
): { readonly plan: EachPatchPlan; readonly packedValue: Node.Node | undefined } => {
  const packedNodes: Array<Node.Node> = [...orderedWrites]
  const emitSpecs: Array<EachEmitSpec> = []
  const hasKeyedOrSet = [...fieldHolds.values()].some(compiled => compiled.hasKeyedOrSet)
  if ((writeChecks.length > 0 || hasKeyedOrSet) && emits.length > 0) {
    for (const entry of emits) {
      const hasWhen = Option.isSome(entry.when)
      if (Option.isSome(entry.when)) packedNodes.push(toElement(entry.when.value))
      for (const [, fieldNode] of entry.fields) packedNodes.push(toElement(fieldNode))
      emitSpecs.push({ hasWhen, fieldCount: entry.fields.length })
    }
  }
  // Trailing check paths sit after `orderedWrites` and `emits`: walkers read them via `rows.value`, while `patchElement` stops at `emits`.
  packedNodes.push(...writeCheckReadNodes(writeChecks, rowAst, binder))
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
    plan: {
      writeCount: orderedWrites.length,
      writeChecks,
      writeSteps,
      steppedFields,
      emits: emitSpecs,
    },
    packedValue,
  }
}

const emitsBeforeWrites = runsBefore(StepOrder, 'EmitValues', 'Writes')

const unwritable = (target: ReadonlyArray<string>, detail: string): Node.Refusal =>
  wrapRefused(new Refused({ why: Why.Unwritable({ target, detail }) }))

/**
 * The refusal of one write of the child on `element`, its checks in
 * `WriteOrder`, or undefined; a field the write holds goes into `preHeld`.
 * Every row field is put after every write's checks (`writeRowFields`): no
 * write goes under another, so no check reads what another write puts.
 */
const writeStepRefusal = (
  step: WriteStep,
  element: Readonly<Record<string, unknown>>,
  rhsValues: ReadonlyArray<unknown>,
  entryValues: ReadonlyMap<string, unknown>,
  preHeld: Map<string, unknown>,
): Node.Refusal | undefined => {
  const { check, hold, target } = step
  const nested = check !== undefined && target.length > 1
  for (const stage of WriteOrder) {
    switch (stage) {
      case 'Variant': {
        if (check === undefined) break
        const variant = variantProblem(element, rhsValues[check.rhsIndex], check.variant)
        if (Option.isSome(variant)) return unwritable(check.target, variant.value)
        break
      }
      case 'Hold': {
        if (hold === undefined) break
        if (target.length === 1) {
          const field = target[0]!
          const value = entryValues.get(field)
          const owned = Object.hasOwn(element, field)
          if ((owned || value !== null) && value !== Absent) {
            const held = owned ? Option.some(element[field]) : Option.none()
            const kept = holdWrite(value, held, element, hold)
            if (Node.isRefusal(kept)) return kept
            preHeld.set(field, kept)
          }
        } else {
          const raw = rhsValues[step.index]
          if (raw !== Absent) {
            const kept = holdWrite(raw, readAt(target, element), element, hold)
            if (Node.isRefusal(kept)) return kept
          }
        }
        break
      }
      case 'InsideOption': {
        const inside = nested ? insideOptionProblem(element, target) : Option.none()
        if (Option.isSome(inside)) return unwritable(target, inside.value)
        break
      }
      case 'MissingParent': {
        const missing = nested ? missingParentProblem(element, target) : Option.none()
        if (Option.isSome(missing)) return unwritable(target, missing.value)
        break
      }
      case 'Mutate':
        break
      default:
        return stage satisfies never
    }
  }
  return undefined
}

/** Patch fold for `Machine.each`: see module documentation. */
export const eachPatchFold = (
  plan: EachPatchPlan,
  fieldHolds: ReadonlyMap<string, CompiledHold>,
): Node.Fold => {
  const reasons: Array<string> = []
  if (plan.writeChecks.length > 0) reasons.push('write-time row checks')
  if ([...fieldHolds.values()].some(compiled => compiled.hasKeyedOrSet)) {
    reasons.push('held row fields (Sets.of or nested Arr.keyed)')
  }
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
    const entryValues = new Map(entries)
    const preHeld = new Map<string, unknown>()
    // An emit refusal comes before a write's, as the step evaluates every emit before it writes.
    const refuse = (refusal: Node.Refusal): Node.Refusal =>
      (emitsBeforeWrites ? firstEmitRefusal(packed, plan, rowEnv, run) : undefined) ?? refusal
    for (const step of plan.writeSteps) {
      const refused = writeStepRefusal(step, element, rhsValues, entryValues, preHeld)
      if (refused !== undefined) return refuse(refused)
    }
    const written = writeRowFields(element, entries, fieldHolds, plan.steppedFields, preHeld)
    return Node.isRefusal(written) ? refuse(written) : written
  }

  return ownFold(
    'Machine.each',
    Object.assign(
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
    ),
  )
}

/**
 * Where the list a patch folds over is, under the state of the arm that
 * holds it (the row an outer placement binds, where one does): the place a
 * refusal of one of its rows is named under, and the write it is named after.
 */
const listOf = (
  rows: Node.Rows,
  env: unknown,
): { readonly place: ReadonlyArray<Segment>; readonly target: ReadonlyArray<string> } => {
  const source = Node.rowsSource(rows.over)
  if (!Node.$is('Path')(source)) return { place: [], target: [] }
  const [base, target] =
    source.bound === undefined
      ? [isRecord(env) ? env.state : undefined, source.segments.slice(1)]
      : [Option.getOrUndefined(Node.held(env, source.bound)), source.segments]
  return { place: storedPlace(base, target), target }
}

/**
 * Each row `next` holds in place of the one `source` held, with that one: on
 * a held list, the one a pinned key finds.
 */
const changedRows = (
  source: unknown,
  next: unknown,
  rows: Node.Rows,
  env: unknown,
  run: (node: Node.Node, env: unknown) => unknown,
): ReadonlyArray<readonly [row: unknown, before: unknown]> => {
  if (isHeldList(source) && isHeldList(next)) {
    const pin = source.pinOf(rows)
    if (Option.isSome(pin) && pin.value.field === source.keyField && !pin.value.negated) {
      const key = source.keyOf(run(pin.value.value, env))
      const after = Option.flatMap(key, found => next.get(found))
      const before = Option.flatMap(key, found => source.get(found))
      if (Option.isSome(after)) return [[after.value, Option.getOrUndefined(before)]]
    }
  }
  const before = listElements(source) ?? []
  const after = listElements(next) ?? []
  return after.flatMap((row, index) =>
    row === before[index] ? [] : [[row, before[index]] as const],
  )
}

/** `why`, a refusal of a row's own checks, named at `place` under the arm's state and after its write to `target`. */
const underRow = (why: Why, place: ReadonlyArray<Segment>, target: ReadonlyArray<string>): Why =>
  Why.$match(why, {
    Invalid: ({ at }) => Why.Invalid({ origin: Origin.Write({ target }), at: [...place, ...at] }),
    State: ({ at }) => Why.State({ at: [...place, ...at] }),
    Unreadable: ({ stage, at, kind }) => Why.Unreadable({ stage, at: [...place, ...at], kind }),
    Unavailable: ({ stage, at }) => Why.Unavailable({ stage, at: [...place, ...at] }),
    Input: () => why,
    Supplied: () => why,
    UnknownMessage: () => why,
    Guard: () => why,
    GuardRefused: () => why,
    Evaluation: () => why,
    Unwritable: () => why,
    Unobservable: () => why,
  })

/**
 * `fold`, a `Machine.each` patch, that also keeps the child's own Schemas
 * at each row it writes, where the list's row Schema may admit more: the
 * child's `Written` stage checks the row whole, and a row it rejects refuses
 * the step as `Invalid` at that row. It reads only the rows the patch
 * changed. Interim: an owner whose place is the row a key selects is to
 * keep the child's Schema in its place.
 */
export const keepingRows = (
  fold: Node.Fold,
  keyField: string,
  written: Transition.WrittenStage,
  owners: Transition.Keeps['owners'],
): Node.Fold =>
  ownFold(
    'Machine.each',
    Object.assign(
      {
        id: 'patch' as const,
        evaluate: (
          rows: Node.Rows,
          source: unknown,
          env: unknown,
          run: (node: Node.Node, env: unknown) => unknown,
          foreign?: Node.ForeignImplementations,
        ) => {
          const next = fold.evaluate(rows, source, env, run, foreign)
          if (next === source || Node.isRefusal(next)) return next
          for (const [row] of changedRows(source, next, rows, env, run)) {
            // Starting-row admission ran once in `eachGuardFold` before the guard; check only the post-write row here.
            const checked = written.check(undefined, row, [])
            if (Result.isFailure(checked)) {
              // The row is named by its key, as the parent's check of a keyed list names it.
              const key = Segment.Key({ key: isRecord(row) ? row[keyField] : undefined })
              const list = listOf(rows, env)
              return wrapRefused(
                new Refused({
                  why: underRow(checked.failure.why, [...list.place, key], list.target),
                }),
              )
            }
          }
          return next
        },
        judge: fold.judge,
      },
      // The reason `Compile` refuses an `eachPatchFold` stays with it.
      EACH_PATCH_KEY in fold ? { [EACH_PATCH_KEY]: Reflect.get(fold, EACH_PATCH_KEY) } : {},
      { [EACH_ROW_KEY]: { keyField, owners } satisfies RowKept },
    ),
  )
