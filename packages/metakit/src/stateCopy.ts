/**
 * The copy a check makes of a state before it reads it: the caller's value
 * is read once, into a value MetaKit made, and that copy is the state a step
 * gives, so code run while it is read (a proxy's trap, a getter) answers
 * once and nothing it does later reaches the copy.
 *
 * The walk (`copyWalk.ts`) is guided by what a Schema says of each place
 * (`Guide`, one per side): a plain object or array is read by its own data
 * properties into a frozen plain copy; a `Set`, `Map`, `Date`, `RegExp`,
 * typed array, `URL` or search parameters is rebuilt from what was read of
 * it (`stateCopyBuiltins.ts`), and an `Option`, a `Schema.Class` instance, a
 * keyed list and a `BigDecimal` by the guide. An accessor, or a declared
 * field held only by inheritance, is refused at its place without running;
 * a value no copy rebuilds is refused, named.
 *
 * A copy is taken as it is later only where MetaKit made it and nothing
 * reaching it can change it (`made`); everything else is read again at every
 * check. The walk and the checks call platform functions only as captured at
 * load (`platform.ts`), arrays read by index: a built-in a trap replaces
 * mid-step reaches neither (`test/check-builtins.test.ts`). It imports
 * nothing of Effect, so both step checks share it.
 */
import {
  walkWith,
  type Copying,
  type CopyMemo,
  isObject,
  isStop,
  stepSnapshot,
  type StepAdmission,
} from './copyWalk.js'
import { add, every, facts, type Facts, scratch, type Scratch } from './platform.js'
import { made } from './stateCopyMarks.js'
import { builtinCopy } from './stateCopyBuiltins.js'

// Re-exported so every reader of a step's copy imports one module.
export {
  admitting,
  type StepAdmission,
  type Copy,
  copying,
  type Copying,
  fieldOnce,
  type Guide,
  keep,
  NOT_MINE,
  reading,
  type Reads,
  remember,
} from './copyWalk.js'
export {
  isObject,
  isPlainArray,
  isPlainRecord,
  isScalar,
  made,
  ours,
  oursAt,
  positionOf,
  priorAt,
  readOr,
  rebuiltBy,
  settled,
  standsAsGiven,
} from './stateCopyMarks.js'
export { isStop, Stop } from './stateCopyStop.js'

/**
 * A copy of `value` under `guide`, or the `Stop` that refuses it: `earlier`
 * is what the place held before the step, read only where MetaKit made it,
 * so a keyed list copies only the rows it holds that `earlier` did not. A
 * built-in is rebuilt from what was read of it.
 */
export const copyOf = /* @__PURE__ */ walkWith(builtinCopy)

/** Only the snapshot crosses roots. Every admission checks its own guide,
 * even if two readers both describe an undeclared place with an empty list.
 */
export class Admission {
  readonly #snapshots = facts<object, object>()

  static memo<G extends ArrayLike<object>>(state: Copying, admission?: Admission): CopyMemo<G> {
    const shared = isObject(admission) && #snapshots in admission ? admission.#snapshots : undefined
    return memoFor(state, shared)
  }
}

export const aliases = /* @__PURE__ */ (() => Admission.memo)()
export const beginAdmission = (): Admission => new Admission()

export const admissionOf = (frame?: StepAdmission): Admission | undefined =>
  stepSnapshot(frame, beginAdmission)

/**
 * The first guide snapshots the source. An unfamiliar guide must admit that
 * snapshot independently, including its children. Associate both identities
 * with one entry so descending through a snapshot never splits an alias.
 */
const memoFor = <G extends ArrayLike<object>>(
  state: Copying,
  shared?: Facts<object, object>,
): CopyMemo<G> => {
  // A row and its one list need no alias map. Search newest first, as the
  // last entry for a shared snapshot wins in the map.
  type Entry = {
    readonly source: object
    readonly snapshot: object
    readonly first: G
    more: Scratch<G> | undefined
  }
  let one: Entry | undefined
  let two: Entry | undefined
  let rest: Facts<object, Entry> | undefined
  const lookup = (value: object) => {
    const later = rest?.get(value)
    if (later !== undefined) return later
    if (value === two?.source || value === two?.snapshot) return two
    if (value === one?.source || value === one?.snapshot) return one
    return undefined
  }
  return (nodes, value, visit) => {
    const found = lookup(value)
    if (found !== undefined) {
      const { first, more, snapshot } = found
      const admits = (known: G) =>
        known === nodes ||
        (known.length === nodes.length && every(nodes, (node, i) => node === known[i]))
      if (admits(first)) return snapshot
      if (more !== undefined)
        for (let at = 0; at < more.length; at++) if (admits(more[at]!)) return snapshot
      const checked = visit(snapshot)
      if (isStop(checked)) return checked
      add((found.more ??= scratch()), nodes)
      return snapshot
    }
    // A previous owner's copy can stand as given. A snapshot in this walk, even a
    // frozen one, still owes the guide of each path that reaches it.
    const prior = shared?.get(value)
    if (prior === undefined && !state.apart && (made.has(value) || state.fresh.has(value)))
      return value
    const copy = visit(prior ?? value)
    if (!isObject(copy) || isStop(copy)) return copy
    const snapshot = prior ?? copy
    if (prior !== undefined && !made.has(prior)) state.fresh.add(prior)
    if (shared !== undefined && prior === undefined) {
      shared.set(value, snapshot)
      shared.set(snapshot, snapshot)
    }
    const entry = { source: value, snapshot, first: nodes, more: undefined }
    if (one === undefined) one = entry
    else if (two === undefined) two = entry
    else {
      rest ??= facts()
      rest.set(value, entry)
      rest.set(snapshot, entry)
    }
    return snapshot
  }
}
