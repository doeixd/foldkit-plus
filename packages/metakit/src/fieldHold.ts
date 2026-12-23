/**
 * The hold a field of a `rec.make` carries: how a value of the field is
 * stored, compiled from its Schema. It is kept beside the field's tuple, by a
 * record of the tuples `attachFieldHold` made, and never on it, so no value a
 * caller builds carries one and none that was made can be changed.
 */
import { made } from './made.js'
import { facts, freeze } from './platform.js'
import type { HoldPlan, HoldPlanDescriptor } from './writeHolds.js'

/** A field's hold: `hold` runs `plan`, `descriptor` is what a key, a fingerprint and an artifact say of it, and `field` and `structured` are those of a keyed list held directly. */
export interface FieldHoldMeta {
  readonly hold: (value: unknown) => unknown
  readonly plan: HoldPlan
  readonly descriptor: HoldPlanDescriptor
  readonly field?: string
  readonly structured?: boolean
}

const holds = /* @__PURE__ */ facts<object, FieldHoldMeta>() // state: the hold of each field tuple made with one; each entry dies with its tuple

/** `field`, frozen, as one this copy made with `hold`. */
export const heldField = <F extends object>(field: F, hold: FieldHoldMeta): F => {
  holds.set(field, freeze(hold))
  return made('field', freeze(field))
}

/** The hold of a field of a `rec.make`; undefined for one that has none, and for anything else. */
export const readFieldHold = (field: unknown): FieldHoldMeta | undefined =>
  typeof field === 'object' && field !== null ? holds.get(field) : undefined
