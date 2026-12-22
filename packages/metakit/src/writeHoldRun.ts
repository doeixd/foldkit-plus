/**
 * Runtime-only write-hold helpers (`holdWrite`, `plainHeld`, `readFieldHold`).
 * Kept separate from `writeHolds.ts` so stepping or loading pre-assembled
 * transitions (`stepAlone`, `load`, `counterLoaded`) and `ops/rec` never pull
 * in `HoldPlan` compilation or reconstruction.
 */
import { Option } from 'effect'
import { FieldHoldKey, isRefusal } from './nodeOps.js'
import { isHeldList, readable } from './pathStore.js'
import {
  append,
  descriptorOf,
  hasOwn,
  isArray,
  objectProto,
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
import type { VariantTag } from './transitionShape.js'
import type { HoldPlan, HoldPlanDescriptor } from './writeHolds.js'

/**
 * Lowerable keyed-list subset of a hold plan (`compileLower.ts` prints it as
 * `@doeixd/metakit/lowered`'s `Plan`).
 */
export type Holds =
  | {
      readonly _tag: 'Keyed'
      readonly field: string
      readonly structured?: boolean | undefined
      readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
    }
  | { readonly _tag: 'Fields'; readonly fields: ReadonlyArray<readonly [string, Holds]> }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [VariantTag, Holds]>
    }

/** What a write records of where its value holds keyed lists, declared sets, or Options: the lowerable keyed plan (where any), `hold` for the step, and optional `shift` for lifting without an outer state Schema. */
export interface WriteHolds {
  readonly plan?: Holds | undefined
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
  readonly shift?: ((prefix: ReadonlyArray<string>) => WriteHolds) | undefined
}

/**
 * The ONE runtime hold metadata attached to a `rec.make` `FieldSpec` tuple
 * under `FieldHoldKey`. Carries `hold` (derived from `HoldPlan`), the canonical
 * `descriptor` (read identically by `Node.key`, `Equal.equals`, `Artifact.fingerprint`,
 * and the artifact codec), and top-level `field`/`structured` for direct keyed
 * fields that `Compile` lowers directly.
 */
export interface FieldHoldMeta {
  readonly hold: (value: unknown) => unknown
  readonly plan: HoldPlan
  readonly descriptor: HoldPlanDescriptor
  readonly field?: string
  readonly structured?: boolean
}

export const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || isArray(value)) return false
  const proto: unknown = protoOf(value)
  return proto === objectProto || proto === null
}

const rebuildList = (value: unknown, previous: unknown): unknown =>
  // held list's method: a `Keyed`'s, frozen, or a caller's, whose answer a step's copy refuses
  isHeldList(previous) && isArray(value) ? previous.rebuild(value) : value

/** Whether what a write's `node` gives is stored as it is: what a body left in a state (`gives: 'state'`). */
export const givesStored = (node: Node): boolean => node._tag === 'Opaque' && node.gives === 'state'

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
  value: unknown,
  before: Before,
  state: unknown,
  plan: WriteHolds | undefined,
): unknown => {
  const kept = heldOver(value, before, state, plan)
  return kept === null && before === KeyLeftOut ? Absent : kept
}

const heldOver = (
  value: unknown,
  before: Before,
  state: unknown,
  plan: WriteHolds | undefined,
): unknown => {
  const held = valueBefore(before)
  const planned = plan === undefined ? value : plan.hold(value, before, state)
  if (isRefusal(planned)) return planned
  if (!Option.isOption(held) || plan?.holdsOption === true)
    return plan === undefined ? rebuildList(planned, held) : planned

  // A plan that knows of no Option at its place (a lifted child's, a bundle's) is held to the one there.
  const inner = Option.getOrNull(held)
  const raw = readable(planned)
  const kept = rebuildList(raw, inner)
  if (isRefusal(kept)) return kept
  if (same(inner, kept)) return held
  return Option.isOption(planned) && same(raw, kept) ? planned : Option.fromNullOr(kept)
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
  if (Option.isOption(value)) {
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

/** Read the live `FieldHoldMeta` attached to a `rec.make` field spec tuple, if any. */
export const readFieldHold = (spec: unknown): FieldHoldMeta | undefined => {
  if (typeof spec !== 'object' || spec === null) return undefined
  const meta: unknown = descriptorOf(spec, FieldHoldKey)?.value
  if (typeof meta === 'object' && meta !== null && hasOwn(meta, 'hold')) {
    const hold: unknown = descriptorOf(meta, 'hold')?.value
    // cast: a hold attached under the key with its `hold` function is the record `rec.make` attaches
    if (typeof hold === 'function') return meta as FieldHoldMeta
  }
  return undefined
}
