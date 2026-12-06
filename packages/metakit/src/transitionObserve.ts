/**
 * Which state paths a step changed (`Machine.stepObserved`).
 *
 * It lives apart from `transition.ts` because naming a write's way needs the
 * list, string and number evaluators. A page that only runs `Transition.step`
 * never reads the way of a write, so it must not load them.
 */
import { Option, Result } from 'effect'
import type { Json } from './keyCodec.js'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import type * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import {
  evaluateStep,
  type Refused,
  type StepResult,
  type SuppliedArgs,
  type Transition,
} from './transition.js'
import { Way, wayOf } from './transitionWay.js'

/**
 * An observed change under a state path, with the value the place now holds
 * as the step computed it; reading it evaluates nothing. A keyed field names
 * the domain key, not a list index.
 *
 * - `path`: the subtree written.
 * - `membership`: the whole list as it now stands, by reference, so the order
 *   a change gave it is kept.
 * - `keyed-field`: the field's value in the row at the key, or `undefined`
 *   where the row no longer holds the field.
 * - `keyed-remove`, `keyed-insert`: a structured key changed. Replay removes
 *   the old key, then inserts the new row at its index.
 */
export type ObservedWrite =
  | { readonly kind: 'path'; readonly path: ReadonlyArray<string>; readonly value: unknown }
  | { readonly kind: 'membership'; readonly path: ReadonlyArray<string>; readonly value: unknown }
  | {
      readonly kind: 'keyed-field'
      readonly path: ReadonlyArray<string>
      readonly key: ObservedKey
      readonly field: string
      readonly value: unknown
    }
  | {
      readonly kind: 'keyed-remove'
      readonly path: ReadonlyArray<string>
      readonly key: ObservedKey
    }
  | {
      readonly kind: 'keyed-insert'
      readonly path: ReadonlyArray<string>
      readonly key: ObservedKey
      readonly index: number
      readonly value: unknown
    }

interface ObservedKey {
  readonly field: string
  readonly value: Json
}

/** What `state` holds at `path`, as stored (an `Option` stays one). */
const stored = (path: ReadonlyArray<string>, state: unknown): unknown =>
  Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(path), state))

const readMember = (row: object, key: string): unknown =>
  Object.hasOwn(row, key) ? Path.readable((row as Record<string, unknown>)[key]) : undefined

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
  const observeRow = (prior: unknown, updated: unknown): boolean => {
    if (Object.is(prior, updated)) return true
    if (
      typeof prior !== 'object' ||
      prior === null ||
      typeof updated !== 'object' ||
      updated === null
    )
      return false
    const value = readMember(prior, key)
    if (
      (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') ||
      !Object.is(value, readMember(updated, key)) ||
      keys.has(value)
    )
      return false
    keys.add(value)
    for (const [field] of fields) {
      if (
        Object.hasOwn(prior, field) !== Object.hasOwn(updated, field) ||
        !Object.is(readMember(prior, field), readMember(updated, field))
      ) {
        changes.push({
          kind: 'keyed-field',
          path,
          key: { field: key, value },
          field,
          value: Object.hasOwn(updated, field)
            ? (updated as Record<string, unknown>)[field]
            : undefined,
        })
      }
    }
    return true
  }
  if (isHeldList(previous) && isHeldList(next)) {
    if (previous.keyField !== key || previous.size !== next.size) return whole
    const pinned = previous.keyOf(keyValue())
    if (Option.isNone(pinned)) return whole
    const prior = previous.get(pinned.value)
    const updated = next.get(pinned.value)
    if (Option.isNone(prior) || Option.isNone(updated)) return whole
    return observeRow(prior.value, updated.value) && changes.length > 0 ? changes : whole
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

/** Run one step and return the observed state writes when it succeeds. */
export const stepObserved = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  ...args: SuppliedArgs<Supplied>
): Result.Result<
  StepResult<State, Emit> & { readonly writes: ReadonlyArray<ObservedWrite> },
  Refused
> => {
  const writes: Array<ObservedWrite> = []
  // A write's key is read against the state before the step, as every right-hand side is.
  const env = { state, input, supplied: args[0] ?? {} }
  const valueOf = (node: Node.Node): unknown => evalNode(node, env, args[1]?.foreign)
  return Result.map(
    evaluateStep(transition, state, input, args, (write, before, after) => {
      const { target } = write
      const latest = stored(target, after)
      const prior = Path.readable(stored(target, before))
      const next = Path.readable(latest)
      const observed =
        isHeldList(prior) && isHeldList(next)
          ? prior.structured?.observe(target, write.value.node, prior, next, valueOf)
          : undefined
      for (const change of observed ??
        observeWrite(target, wayOf(write), prior, next, latest, valueOf))
        writes.push(change)
    }),
    result => ({ ...result, writes }),
  )
}

const withField = (row: unknown, field: string, value: unknown): unknown => {
  const record = row as Record<string, unknown>
  const owned = Object.hasOwn(record, field)
  if (value === undefined ? !owned : owned && Object.is(record[field], value)) return row
  const { [field]: _, ...rest } = record
  return value === undefined ? rest : { ...rest, [field]: value }
}

const scalarKey = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return undefined
  if (refusedForEquality('keyed', raw) !== undefined) return undefined
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return undefined
}

const replayKeyedField = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-field' }>,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (isHeldList(list)) {
    if (list.keyField !== write.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const key = list.keyOf(write.key.value)
    const row = Option.flatMap(key, each => list.get(each))
    if (Option.isNone(key) || Option.isNone(row))
      throw new Error(`[metakit] applyObserved: no row of ${where}`)
    const next = list.replace(key.value, withField(row.value, write.field, write.value))
    if (isRefusal(next)) throw new Error(`[metakit] applyObserved: ${where} refused`)
    return next
  }
  if (!Array.isArray(list)) throw new Error(`[metakit] applyObserved: ${where} is not a list`)
  const key = scalarKey(write.key.value)
  if (key === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, write.key.field)), key),
  )
  if (at < 0) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  return list.map((row, index) => (index === at ? withField(row, write.field, write.value) : row))
}

const replayMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (isHeldList(list)) {
    if (list.structured !== undefined) {
      if (
        write.kind === 'keyed-insert' &&
        (typeof write.index !== 'number' || !Number.isInteger(write.index))
      )
        throw new Error('[metakit] applyObserved: invalid insert index')
      return list.structured.replay(list, write)
    }
    if (list.keyField !== write.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const heldKey = list.keyOf(write.key.value)
    if (Option.isNone(heldKey)) throw new Error(`[metakit] applyObserved: invalid key of ${where}`)
    if (write.kind === 'keyed-remove') {
      const next = list.remove(heldKey.value)
      if (next === list) throw new Error('[metakit] applyObserved: the removed row is absent')
      return next
    }
    if (typeof write.index !== 'number' || !Number.isInteger(write.index))
      throw new Error('[metakit] applyObserved: invalid insert index')
    const rowKey =
      typeof write.value === 'object' && write.value !== null
        ? list.keyOf(readMember(write.value, write.key.field))
        : Option.none()
    if (Option.isNone(rowKey) || !Object.is(rowKey.value, heldKey.value))
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    const next = list.append(write.value)
    if (isRefusal(next)) throw next
    return next.move(heldKey.value, write.index)
  }
  if (!Array.isArray(list)) {
    throw new Error('[metakit] applyObserved: no list of the key named by the write')
  }
  const key = scalarKey(write.key.value)
  if (key === undefined) {
    throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
  }
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, write.key.field)), key),
  )
  if (write.kind === 'keyed-remove') {
    if (at < 0) throw new Error('[metakit] applyObserved: the removed row is absent')
    return list.filter((_, i) => i !== at)
  }
  if (typeof write.index !== 'number' || !Number.isInteger(write.index))
    throw new Error('[metakit] applyObserved: invalid insert index')
  if (
    typeof write.value !== 'object' ||
    write.value === null ||
    !Object.is(scalarKey(readMember(write.value, write.key.field)), key)
  ) {
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  }
  if (at >= 0) throw new Error(`[metakit] applyObserved: ${where} refused`)
  const to = Math.max(0, Math.min(list.length, write.index))
  return [...list.slice(0, to), write.value, ...list.slice(to)]
}

/**
 * `state` with each of `writes` applied in order: the writes of
 * `Machine.stepObserved` replayed on the state before the step give the state
 * after it, with no transition run. A keyed field reads only its own row. A
 * write that names a row or a place `state` lacks throws: the writes were
 * not made on this state.
 */
export const applyObserved = <State>(state: State, writes: ReadonlyArray<ObservedWrite>): State =>
  writes.reduce<State>((current, write) => {
    const path = Path.make<unknown, unknown>(write.path)
    switch (write.kind) {
      case 'keyed-field':
        return Path.set(path, current, replayKeyedField(stored(write.path, current), write))
      case 'keyed-remove':
      case 'keyed-insert':
        return Path.set(path, current, replayMembership(stored(write.path, current), write))
      case 'path':
      case 'membership': {
        const prior = stored(write.path, current)
        const nextValue =
          isHeldList(prior) && Array.isArray(write.value) ? prior.rebuild(write.value) : write.value
        if (isRefusal(nextValue)) throw nextValue
        return Path.set(path, current, nextValue)
      }
    }
  }, state)
