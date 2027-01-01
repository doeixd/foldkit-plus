/**
 * Which state paths a step changed (`Machine.stepObserved`), and replaying
 * those writes (`Machine.applyObserved`).
 *
 * It lives apart from `transition.ts` because naming a write's way needs the
 * list, string and number evaluators. A page that only runs `Transition.step`
 * never reads the way of a write, so it must not load them.
 */
import { nodeOf } from './term.js'
import { Option, Result } from 'effect'
import type { Schema } from 'effect'
import { isEffectOption } from './effectValue.js'
import type { ObservedPlan } from './loweredObservedTable.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { isHeldList, readable, readAt } from './pathStore.js'
import { holdsStandIn } from './redactedStandIn.js'
import { rebuiltType } from './schemaRebuild.js'
import { formatPlace, type Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import {
  evaluateStep,
  Refused,
  type StepResult,
  type SuppliedArgs,
  type Transition,
  Why,
} from './transition.js'
import { outsideWire } from './transitionObserveDomain.js'
import { bySignature, livePlanOf, observedPlanOf, planAt } from './transitionObservePlan.js'
import { normalizeChange, readMember, scalarKey } from './transitionObservePrepare.js'
import { ownWrites } from './observedOwn.js'
import { settled } from './stateCopyMarks.js'
import { applyWrites, stored } from './transitionObserveReplay.js'
import { ObservedKey, ObservedWrite } from './transitionObserveSchema.js'
import { readsTargetOf } from './listEdit.js'
import { stepForeign } from './stepForeign.js'
import { Way, wayOf } from './transitionWay.js'
import { checkData, WholeFailure } from './wholeCheck.js'

export { ObservedKey, observedPlanOf, ObservedWrite }
export type { ObservedPlan }

/** Options for `Machine.applyObserved`. */
interface ApplyObservedOptions {
  /** Hold plan (shared with `@doeixd/metakit/lowered/observed`) for rebuilding `Set`, `Keyed`, and `Option` values where the prior state lacks them. */
  readonly plan?: ObservedPlan | undefined
  /** The receiving Schema determines storage and key admission, even when a portable plan is also supplied. */
  readonly schema?: Schema.Top | undefined
}

const sameField = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (isEffectOption(left) && isEffectOption(right)) {
    return (
      (Option.isNone(left) && Option.isNone(right)) ||
      (Option.isSome(left) && Option.isSome(right) && Object.is(left.value, right.value))
    )
  }
  return false
}

/**
 * A patch preserves element order, so each changed reference identifies the
 * element it replaced. A held list is read at the patch's key alone: the row
 * before and the row after, with no other row read.
 */
const observePatch = (
  path: ReadonlyArray<string>,
  key: string,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  previous: unknown,
  next: unknown,
  whole: ReadonlyArray<ObservedWrite>,
  keyValue: () => unknown,
): ReadonlyArray<ObservedWrite> => {
  const keys = new Set<string | number | boolean>()
  const changes: Array<ObservedWrite> = []
  /** The writes of `prior` replaced by `updated`, or false where they are not one row's fields. */
  const observeRow = (prior: unknown, updated: unknown, pinned = false): boolean => {
    if (Object.is(prior, updated)) {
      if (typeof prior === 'object' && prior !== null) {
        const unchanged = scalarKey(readMember(prior, key))
        if (unchanged !== undefined) {
          if (keys.has(unchanged)) return false
          keys.add(unchanged)
        }
      }
      return true
    }
    if (
      typeof prior !== 'object' ||
      prior === null ||
      typeof updated !== 'object' ||
      updated === null
    )
      return false
    const value = scalarKey(readMember(prior, key))
    const renamed = !Object.is(value, scalarKey(readMember(updated, key)))
    if (value === undefined || (renamed && !pinned) || keys.has(value)) return false
    keys.add(value)
    const priorRecord = prior as Readonly<Record<string, unknown>>
    const record = updated as Readonly<Record<string, unknown>>
    let rename: ObservedWrite | undefined
    for (const [field] of fields) {
      if (
        Object.hasOwn(priorRecord, field) !== Object.hasOwn(record, field) ||
        !sameField(priorRecord[field], record[field])
      ) {
        const target = { path, key: { field: key, value }, field }
        const change: ObservedWrite = Object.hasOwn(record, field)
          ? { ...target, kind: 'keyed-field', value: record[field] }
          : { ...target, kind: 'keyed-field-delete' }
        // Replay the other fields while the row is still addressable by its old key.
        if (renamed && field === key) rename = change
        else changes.push(change)
      }
    }
    if (rename !== undefined) changes.push(rename)
    return true
  }
  if (isHeldList(previous) && isHeldList(next)) {
    if (previous.keyField !== key || previous.size !== next.size) return whole
    const pinned = previous.keyOf(keyValue())
    if (Option.isNone(pinned)) return whole
    const prior = previous.get(pinned.value)
    const updated = Option.orElse(next.get(pinned.value), () =>
      Option.flatMap(previous.indexOf(pinned.value), index => next.at(index)),
    )
    if (Option.isNone(prior) || Option.isNone(updated)) return whole
    return observeRow(prior.value, updated.value, true) && changes.length > 0 ? changes : whole
  }
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length)
    return whole
  for (let at = 0; at < previous.length; at++) {
    if (!observeRow(previous[at], next[at])) return whole
  }
  return changes.length === 0 ? whole : changes
}

const observeWrite = (
  path: ReadonlyArray<string>,
  way: Way,
  prior: unknown,
  next: unknown,
  after: unknown,
  valueOf: (node: Node.Node) => unknown,
): ReadonlyArray<ObservedWrite> => {
  const subtree = (): ReadonlyArray<ObservedWrite> => [{ kind: 'path', path, value: after }]
  const membership = (): ReadonlyArray<ObservedWrite> => [
    { kind: 'membership', path, value: after },
  ]
  return Way.$match(way, {
    set: subtree,
    add: subtree,
    combine: subtree,
    append: membership,
    insert: membership,
    removeWhere: membership,
    patch: ({ key, set, value }) =>
      observePatch(path, key, set, prior, next, subtree(), () => valueOf(value)),
    patchWhere: subtree,
    include: membership,
    exclude: membership,
    move: membership,
    replace: subtree,
    // One element changes, at a place the step computes: the list is the path written.
    setAt: subtree,
  })
}

const rewritesTarget = (target: ReadonlyArray<string>, node: Node.Node): boolean => {
  const readsTarget = readsTargetOf(target)
  if (Node.$is('Rows')(node) && node.fold.id === 'patch') {
    return Node.RowsOver.$is('List')(node.over) && readsTarget(node.over.list)
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'arr.with') {
    return node.args.length === 3 && readsTarget(node.args[0]!)
  }
  return false
}

/**
 * What a step gave and wrote, with the first place, if any, where a written
 * value is one no observed write carries. The step has run and is not refused:
 * a reader that can say such a value otherwise does so, and none runs it again.
 */
export const stepObserving = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<
  StepResult<State, Emit> & {
    readonly writes: ReadonlyArray<ObservedWrite>
    readonly unobservable: Option.Option<ReadonlyArray<Segment>>
  },
  Refused
> => {
  const writes: Array<ObservedWrite> = []
  const plan = Option.map(transition.stateSchema, livePlanOf)
  let unobservable: Option.Option<ReadonlyArray<Segment>> = Option.none()
  // A write's key is read against the state before the step, as every right-hand side is.
  const env = { state, input, supplied: args[0] ?? {} }
  const foreign = stepForeign(args[1])
  if (Result.isFailure(foreign)) return Result.fail(foreign.failure)
  const valueOf = (node: Node.Node): unknown => evalNode(node, env, foreign.success)
  const given = { foreign: foreign.success }
  // cast: the caller's own arguments, with its options as they were asked
  const stepped = evaluateStep(
    transition,
    state,
    input,
    [args[0], given] as SuppliedArgs<Supplied>,
    (write, before, after) => {
      const { target } = write
      const afterSlot = readAt(target, after)
      if (Option.isNone(afterSlot)) {
        writes.push({ kind: 'delete', path: target })
        return
      }
      const latest = afterSlot.value
      if (Option.isSome(plan) && Option.isNone(unobservable)) {
        const at =
          plan.value === undefined ? undefined : planAt(plan.value, after, target, bySignature)
        unobservable = Option.map(outsideWire(latest, at), inner => [
          ...storedPlace(after, target),
          ...inner,
        ])
      }
      const beforeRaw = stored(target, before)
      const prior = readable(beforeRaw)
      const next = readable(latest)
      const observed =
        isHeldList(prior) && isHeldList(next) && rewritesTarget(target, nodeOf(write.value))
          ? prior.structured?.observe(target, nodeOf(write.value), prior, next, valueOf)
          : undefined
      for (const change of observed ??
        observeWrite(target, wayOf(write), prior, next, latest, valueOf)) {
        writes.push(normalizeChange(change))
      }
    },
  )
  return Result.map(stepped, result => ({ ...result, writes, unobservable }))
}

/**
 * Run one step and return the observed state writes when it succeeds. Where
 * the transition keeps its state Schema, a written value an observed write
 * cannot carry exactly refuses the step as `Unobservable`
 * (`transitionObserveDomain.ts`), and no write is reported.
 */
export const stepObserved = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<
  StepResult<State, Emit> & { readonly writes: ReadonlyArray<ObservedWrite> },
  Refused
> =>
  Result.flatMap(
    stepObserving(transition, state, input, ...args),
    ({ unobservable, ...observed }) =>
      Option.match(unobservable, {
        onNone: () => Result.succeed(observed),
        onSome: at => Result.fail(new Refused({ why: Why.Unobservable({ at }) })),
      }),
  )

/**
 * `state` with each of `writes` applied in order: the writes of
 * `Machine.stepObserved` replayed on the state before the step give the state
 * after it, with no transition run. A keyed field reads only its own row. A
 * write that names a row or a place `state` lacks throws: the writes were
 * not made on this state. So does a write of a history that says where a secret
 * was: the history does not hold it, and `History.replay` leaves it absent.
 *
 * Pass `{ plan }` (shared with `@doeixd/metakit/lowered/observed`) or
 * `{ schema }` (derived once and cached per AST) to rebuild `Set`, `Keyed`,
 * and `Option` values even where the prior state does not already hold them.
 */
export const applyObserved = <State>(
  state: State,
  writes: ReadonlyArray<ObservedWrite>,
  options?: ApplyObservedOptions,
): State => {
  const own = ownWrites(writes, settled)
  if (holdsStandIn(own)) {
    throw new Error(
      '[metakit] applyObserved: a write holds a secret whose content its history left out',
    )
  }
  return applyWhole(state, own, options)
}

/** `applyObserved` for a caller that has asked already: none of `writes` holds the stand-in of a secret. */
export const applyWhole = <State>(
  state: State,
  writes: ReadonlyArray<ObservedWrite>,
  options?: ApplyObservedOptions,
): State => {
  const schema = options?.schema
  const plan = schema === undefined ? options?.plan : livePlanOf(schema)
  const hasPlan =
    options !== undefined && (Object.hasOwn(options, 'plan') || Object.hasOwn(options, 'schema'))
  const next = applyWrites(state, writes, plan, hasPlan)
  if (schema !== undefined) {
    const checked = checkData(rebuiltType(schema.ast), next)
    if (Result.isFailure(checked)) {
      const detail = WholeFailure.$match(checked.failure, {
        Invalid: ({ at }) => `state fails schema at ${formatPlace(at)}`,
        Unreadable: ({ at, kind }) => `state holds ${kind} at ${formatPlace(at)}`,
        Unavailable: () => 'state schema check could not finish synchronously',
      })
      throw new Error(`[metakit] applyObserved: ${detail}`)
    }
  }
  return next
}
