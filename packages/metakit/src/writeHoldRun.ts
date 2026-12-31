/**
 * Runtime-only write-hold helpers (`holdWrite`, `plainHeld`).
 * Kept separate from `writeHolds.ts` so stepping or loading pre-assembled
 * transitions (`stepAlone`, `load`, `counterLoaded`) and `ops/rec` never pull
 * in `HoldPlan` compilation or reconstruction.
 */
import { Option, type SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { wholeRows } from './loweredTable.js'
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
import { type Before, heldBefore, KeyLeftOut, unchangedList, valueBefore } from './placeBefore.js'
import { Absent } from './absent.js'
import { givenTo } from './termValue.js'
import type { Node } from './nodeTree.js'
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
  /** The Schema of the place, where the state's says one for every variant: by it a write knows a value that is read as the place reads. */
  readonly place: Option.Option<SchemaAST.AST>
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

/** Preserve the storage form known by the Schema, or by the previous value on a schema-less write; a null no key stands for leaves none. */
export const holdWrite = (
  given: unknown,
  prior: Before,
  state: unknown,
  plan: WriteHolds | undefined,
  node?: Node,
): unknown => {
  if (node !== undefined && unchangedList(given, valueBefore(prior))) return given
  const before = node === undefined ? prior : beforeWrite(node, given, prior, plan)
  const value = givenTo(given, plan === undefined ? Option.none() : plan.place, valueBefore(before))
  if (isRefusal(value)) return value
  const kept =
    plan === undefined
      ? holdOuter(rebuildList(value, valueBefore(before)), before)
      : plan.hold(value, before, state)
  return finishHold(kept, before)
}
export const finishHold = (kept: unknown, before: Before): unknown =>
  kept === null && before === KeyLeftOut ? Absent : kept

export const holdOuter = (planned: unknown, before: Before): unknown => {
  if (isRefusal(planned)) return planned
  const held = valueBefore(before)
  if (!isEffectOption(held)) return planned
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
