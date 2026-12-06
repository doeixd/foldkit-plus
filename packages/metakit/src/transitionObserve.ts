/**
 * Which state paths a step changed (`Machine.stepObserved`), and replaying
 * those writes (`Machine.applyObserved`).
 *
 * It lives apart from `transition.ts` because naming a write's way needs the
 * list, string and number evaluators. A page that only runs `Transition.step`
 * never reads the way of a write, so it must not load them.
 */
import { Option, Result } from 'effect'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import * as Node from './node.js'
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
import {
  isPlainRecord,
  ObservedKey,
  ObservedWrite,
  rebuildHeld,
  reviveAgainst,
  reviveOptions,
  wireSets,
} from './transitionObserveSchema.js'
import { readsTargetOf } from './transitionPatch.js'
import { Way, wayOf } from './transitionWay.js'

export { ObservedKey, ObservedWrite }

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const sameField = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (Option.isOption(left) && Option.isOption(right)) {
    return (
      (Option.isNone(left) && Option.isNone(right)) ||
      (Option.isSome(left) && Option.isSome(right) && Object.is(left.value, right.value))
    )
  }
  return false
}

/** What `state` holds at `path`, as stored (an `Option` stays one). */
const stored = (path: ReadonlyArray<string>, state: unknown): unknown =>
  Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(path), state))

const readMember = (row: object, key: string): unknown =>
  Object.hasOwn(row, key) ? Path.readable((row as Record<string, unknown>)[key]) : undefined

const scalarKey = (raw: unknown): string | number | boolean | undefined => {
  if (raw === undefined || raw === null) return undefined
  if (refusedForEquality('keyed', raw) !== undefined) return undefined
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return undefined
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
  const observeRow = (prior: unknown, updated: unknown): boolean => {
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
    if (
      value === undefined ||
      !Object.is(value, scalarKey(readMember(updated, key))) ||
      keys.has(value)
    )
      return false
    keys.add(value)
    const priorRecord = prior as Readonly<Record<string, unknown>>
    const record = updated as Readonly<Record<string, unknown>>
    for (const [field] of fields) {
      if (
        Object.hasOwn(priorRecord, field) !== Object.hasOwn(record, field) ||
        !sameField(priorRecord[field], record[field])
      ) {
        if (!Object.hasOwn(record, field) || record[field] === undefined) {
          changes.push({
            kind: 'keyed-field-delete',
            path,
            key: { field: key, value },
            field,
          })
        } else {
          changes.push({
            kind: 'keyed-field',
            path,
            key: { field: key, value },
            field,
            value: wireSets(priorRecord[field], record[field]),
          })
        }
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

const normalizeObserved = (change: ObservedWrite): ObservedWrite => {
  if (change.kind !== 'keyed-field') return change
  if (change.value === undefined) {
    return { kind: 'keyed-field-delete', path: change.path, key: change.key, field: change.field }
  }
  return change.value instanceof Set ? { ...change, value: [...change.value] } : change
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
      const afterSlot = Path.get(Path.make<unknown, unknown>(target), after)
      if (Option.isNone(afterSlot) || afterSlot.value === undefined) {
        writes.push({ kind: 'delete', path: target })
        return
      }
      const beforeRaw = stored(target, before)
      const latest = wireSets(beforeRaw, afterSlot.value)
      const prior = Path.readable(beforeRaw)
      const next = Path.readable(latest)
      const observed =
        isHeldList(prior) && isHeldList(next) && rewritesTarget(target, write.value.node)
          ? prior.structured?.observe(target, write.value.node, prior, next, valueOf)
          : undefined
      for (const change of observed ??
        observeWrite(target, wayOf(write), prior, next, latest, valueOf))
        writes.push(normalizeObserved(change))
    }),
    result => ({ ...result, writes }),
  )
}

const requireDefined = (value: unknown): void => {
  if (value === undefined) {
    throw new Error(
      '[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"',
    )
  }
}

const withField = (row: unknown, field: string, value: unknown): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  const prior = Object.hasOwn(record, field) ? record[field] : undefined
  const revived = rebuildHeld(prior, reviveAgainst(prior, value))
  if (Object.hasOwn(record, field) && Object.is(record[field], revived)) return row
  return { ...record, [field]: revived }
}

const withoutField = (row: unknown, field: string): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  if (!Object.hasOwn(record, field)) return row
  const { [field]: _, ...rest } = record
  return rest
}

const applyAtOption = (prior: unknown, update: (inner: unknown) => unknown): unknown => {
  if (!Option.isOption(prior) || Option.isNone(prior)) return update(prior)
  const next = update(prior.value)
  return Object.is(next, prior.value) ? prior : Option.some(next)
}

const deleteAt = (segments: ReadonlyArray<string>, state: unknown): unknown => {
  if (segments.length === 0) {
    throw new Error('[metakit] applyObserved: cannot delete the root state')
  }
  const remove = (current: unknown, index: number): unknown => {
    const key = segments[index]!
    if (index === segments.length - 1) {
      if (!isPlainRecord(current) || Option.isOption(current)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const record = current as Readonly<Record<string, unknown>>
      if (!Object.hasOwn(record, key)) return current
      const { [key]: _removed, ...rest } = record
      return rest
    }
    if (isHeldList(current)) {
      if (!ARRAY_INDEX.test(key)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const at = Number(key)
      const row = current.at(at)
      if (Option.isNone(row)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const nextRow = remove(row.value, index + 1)
      if (Object.is(row.value, nextRow)) return current
      const next = current.setAt(at, nextRow)
      if (isRefusal(next)) throw next
      return next
    }
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX.test(key) || Number(key) >= current.length) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const at = Number(key)
      const nextChild = remove(current[at], index + 1)
      if (Object.is(current[at], nextChild)) return current
      const next: Array<unknown> = [...current]
      next[at] = nextChild
      return next
    }
    if (
      current === null ||
      typeof current !== 'object' ||
      Option.isOption(current) ||
      !Object.hasOwn(current, key)
    ) {
      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
    }
    const record = current as Readonly<Record<string, unknown>>
    const nextChild = remove(record[key], index + 1)
    if (Object.is(record[key], nextChild)) return current
    return { ...record, [key]: nextChild }
  }
  return remove(state, 0)
}

const replayKeyedRowUpdate = (
  list: unknown,
  path: ReadonlyArray<string>,
  targetKey: ObservedKey,
  updateRow: (row: unknown) => unknown,
): unknown => {
  const where = `${path.join('.')} at ${targetKey.field} = ${String(targetKey.value)}`
  if (isHeldList(list)) {
    if (list.keyField !== targetKey.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const key = list.keyOf(targetKey.value)
    const row = Option.flatMap(key, each => list.get(each))
    if (Option.isNone(key) || Option.isNone(row))
      throw new Error(`[metakit] applyObserved: no row of ${where}`)
    const next = list.replace(key.value, updateRow(row.value))
    if (isRefusal(next)) throw new Error(`[metakit] applyObserved: ${where} refused`)
    return next
  }
  if (!Array.isArray(list)) throw new Error(`[metakit] applyObserved: ${where} is not a list`)
  const key = scalarKey(targetKey.value)
  if (key === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, targetKey.field)), key),
  )
  if (at < 0) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  return list.map((row, index) => (index === at ? updateRow(row) : row))
}

const replayMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (write.kind === 'keyed-insert') requireDefined(write.value)
  const inserted =
    write.kind === 'keyed-insert' ? { ...write, value: reviveOptions(write.value) } : write
  if (isHeldList(list)) {
    if (list.structured !== undefined) {
      if (
        inserted.kind === 'keyed-insert' &&
        (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
      )
        throw new Error('[metakit] applyObserved: invalid insert index')
      return list.structured.replay(list, inserted)
    }
    if (list.keyField !== inserted.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const heldKey = list.keyOf(inserted.key.value)
    if (Option.isNone(heldKey)) throw new Error(`[metakit] applyObserved: invalid key of ${where}`)
    if (inserted.kind === 'keyed-remove') {
      const next = list.remove(heldKey.value)
      if (next === list) throw new Error('[metakit] applyObserved: the removed row is absent')
      return next
    }
    if (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
      throw new Error('[metakit] applyObserved: invalid insert index')
    const rowKey =
      typeof inserted.value === 'object' && inserted.value !== null
        ? list.keyOf(readMember(inserted.value, inserted.key.field))
        : Option.none()
    if (Option.isNone(rowKey) || !Object.is(rowKey.value, heldKey.value))
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    const next = list.append(inserted.value)
    if (isRefusal(next)) throw next
    return next.move(heldKey.value, inserted.index)
  }
  if (!Array.isArray(list)) {
    throw new Error('[metakit] applyObserved: no list of the key named by the write')
  }
  const key = scalarKey(inserted.key.value)
  if (key === undefined) {
    throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
  }
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, inserted.key.field)), key),
  )
  if (inserted.kind === 'keyed-remove') {
    if (at < 0) throw new Error('[metakit] applyObserved: the removed row is absent')
    return list.filter((_, i) => i !== at)
  }
  if (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
    throw new Error('[metakit] applyObserved: invalid insert index')
  if (
    typeof inserted.value !== 'object' ||
    inserted.value === null ||
    !Object.is(scalarKey(readMember(inserted.value, inserted.key.field)), key)
  ) {
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  }
  if (at >= 0) throw new Error(`[metakit] applyObserved: ${where} refused`)
  const to = Math.max(0, Math.min(list.length, inserted.index))
  return [...list.slice(0, to), inserted.value, ...list.slice(to)]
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
      case 'delete':
        // cast: deleteAt removes one optional key from `State`, keeping `State`'s shape.
        return deleteAt(write.path, current) as State
      case 'keyed-field':
        requireDefined(write.value)
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list =>
            replayKeyedRowUpdate(list, write.path, write.key, row =>
              withField(row, write.field, write.value),
            ),
          ),
        )
      case 'keyed-field-delete':
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list =>
            replayKeyedRowUpdate(list, write.path, write.key, row =>
              withoutField(row, write.field),
            ),
          ),
        )
      case 'keyed-remove':
      case 'keyed-insert':
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list => replayMembership(list, write)),
        )
      case 'path':
      case 'membership': {
        requireDefined(write.value)
        const prior = stored(write.path, current)
        const nextValue = rebuildHeld(prior, reviveAgainst(prior, write.value))
        return Path.set(path, current, nextValue)
      }
    }
  }, state)
