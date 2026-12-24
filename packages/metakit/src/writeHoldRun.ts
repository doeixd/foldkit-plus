/**
 * Runtime-only write-hold helpers (`holdWrite`, `plainHeld`).
 * Kept separate from `writeHolds.ts` so stepping or loading pre-assembled
 * transitions (`stepAlone`, `load`, `counterLoaded`) and `ops/rec` never pull
 * in `HoldPlan` compilation or reconstruction.
 */
import { Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { wholeRows } from './loweredTable.js'
import { isLiteralPrefix } from './pathSegments.js'
import { isHeldList, readable } from './pathStore.js'
import {
  append,
  isArray,
  isPlainObject as isPlainRecord,
  ownNames,
  protoOf,
  put,
  same,
  setItems,
  setProto,
} from './platform.js'
import { type Before, heldBefore, KeyLeftOut, valueBefore } from './placeBefore.js'
import { Absent } from './absent.js'
import type { Node } from './nodeTree.js'
import type { Keeps } from './transitionShape.js'
import type { HoldPlan } from './writeHolds.js'

/** What a write records of where its value holds keyed lists, declared sets or Options: the plan, and `hold`, which runs it for the step. */
export interface WriteHolds {
  /** The whole hold plan `hold` runs, which `Compile` lowers so the page holds what the step holds. */
  readonly held: HoldPlan
  /**
   * Whether the plan's place holds an `Option` (`planHoldsOption`): the plan
   * then decides whether a value is stored in one, and the previous value's
   * form is not asked.
   */
  readonly holdsOption: boolean
  /** Whether the plan's place, or one inside it, holds an absence a `null` could be stored as. */
  readonly choosesForm: boolean
  readonly hold: (value: unknown, before: Before, state?: unknown) => unknown
}

export { isPlainRecord }

/** Preserve non-lists for Written, but never present known rows as a complete list. */
export const rowsToHold = (value: unknown): ReadonlyArray<unknown> | Refusal | undefined => {
  const rows = wholeRows(value)
  return typeof rows === 'string'
    ? new Refusal({ reason: 'unsupported', at: 'path', detail: rows })
    : rows
}

const rebuildList = (value: unknown, previous: unknown): unknown =>
  // held list's method: a `Keyed`'s, frozen, or a caller's, whose answer a step's copy refuses
  isHeldList(previous) && isArray(value) ? previous.rebuild(value) : value

/** Whether what a write's `node` gives is stored as it is: what a body left in a state (`Node.storedResult`). */
export const givesStored = (node: Node): boolean =>
  node._tag === 'Opaque' && node.gives.kind === 'state'

/** Whether `node` patches a list, holding each field it writes over the row's own. */
export const patchesInPlace = (node: Node): boolean =>
  node._tag === 'Rows' && node.fold.id === 'patch'

/**
 * What stood where `value`, which a write's `node` gave, is written, for its
 * hold. A stored state holds its own forms, and so does a patched list, each
 * field of which was held where it stands: each is held against itself. Any
 * other value is held against `before`, what the place holds.
 */
export const beforeWrite = (
  node: Node,
  value: unknown,
  before: Before,
  plan: WriteHolds | undefined,
): Before => {
  if (plan !== undefined && !plan.choosesForm) return before
  if (givesStored(node)) return heldBefore(value)
  return plan !== undefined && patchesInPlace(node) ? heldBefore(value) : before
}

const ROOT: ReadonlyArray<string> = []
const NO_OWNERS: Keeps['owners'] = []

/** A lifted root's plan knows its own value, but only a strict ancestor knows how the outer slot stores it. */
const unboundRoot = (target: ReadonlyArray<string>, owners: Keeps['owners']): boolean => {
  if (target.length === 0) return false
  let root = false
  for (let i = 0; i < owners.length; i++) {
    const { at } = owners[i]!
    if (!isLiteralPrefix(at, target)) continue
    if (at.length < target.length) return false
    root = true
  }
  return root
}

/** Preserve the storage form known by the Schema, or by the previous value on a schema-less write; a null no key stands for leaves none. */
export const holdWrite = (
  value: unknown,
  before: Before,
  state: unknown,
  plan: WriteHolds | undefined,
  target: ReadonlyArray<string> = ROOT,
  owners: Keeps['owners'] = NO_OWNERS,
): unknown => {
  const kept = heldOver(value, before, state, plan, target, owners)
  return kept === null && before === KeyLeftOut ? Absent : kept
}

const heldOver = (
  value: unknown,
  before: Before,
  state: unknown,
  plan: WriteHolds | undefined,
  target: ReadonlyArray<string>,
  owners: Keeps['owners'],
): unknown => {
  const held = valueBefore(before)
  const planned = plan === undefined ? value : plan.hold(value, before, state)
  if (isRefusal(planned)) return planned
  if (!isEffectOption(held)) return plan === undefined ? rebuildList(planned, held) : planned
  if (plan !== undefined && (plan.holdsOption || !unboundRoot(target, owners))) return planned

  // The previous Option belongs to the slot around the child.
  const inner = Option.getOrNull(held)
  const raw = readable(planned)
  const kept = rebuildList(raw, inner)
  if (isRefusal(kept)) return kept
  if (same(inner, kept)) return held
  return isEffectOption(planned) && same(raw, kept) ? planned : Option.fromNullOr(kept)
}

/** Each of `items` through `plainHeld`, in a new array. */
const plainEach = (items: ArrayLike<unknown>): Array<unknown> => {
  const out: Array<unknown> = []
  for (let at = 0; at < items.length; at++) append(out, plainHeld(items[at]))
  return out
}

/**
 * Convert a held runtime value (`Option`, `HeldList`, `Set`, array, plain
 * object) into a plain JSON-domain literal value (`Node.Lit`). The write-side
 * hold plan rebuilds every held form from the Schema when stepped.
 */
export const plainHeld = (value: unknown): unknown => {
  if (isEffectOption(value)) {
    const inner = readable(value)
    return inner === null ? null : plainHeld(inner)
  }
  if (isHeldList(value)) return plainEach(value.toArray()) // held list's method
  if (typeof value === 'object' && value !== null && protoOf(value) === setProto)
    return plainEach(setItems(value))
  if (isArray(value)) return plainEach(value)
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    const keys = ownNames(value)
    for (let at = 0; at < keys.length; at++) {
      const each = value[keys[at]!]
      if (each !== undefined) put(out, keys[at]!, plainHeld(each))
    }
    return out
  }
  return value
}
