/**
 * How a read takes the value at one position of a path: the read half of the
 * hold plan, as a path carries it (`PathNode.forms`). The forms are
 * read from the path's Schema when the path is built (`pathSchema.formOf`),
 * so evaluation, partial evaluation and the prepared interpreter read the
 * declared form here and keep no Schema reader.
 */
import { suppliedRefusal } from './made.js'
import { Refusal } from './nodeOps.js'
import { opened } from './loweredOption.js'
import type { HeldRead } from './nodeTree.js'
import type { OwnShape } from './plainOption.js'

export type { HeldRead } from './nodeTree.js'

export { HELD_READS } from './readPlan.js'

// Only successful projections carry caller data. Keep a failure of the read itself separate.
export const observed = (value: unknown): unknown => {
  const detail = suppliedRefusal(value)
  return detail === undefined ? value : new Refusal({ reason: 'unsupported', at: 'path', detail })
}

/**
 * `value` at one position of a read, as `form` takes it: where the Schema
 * declares an `Option`, what it holds (null for a none) in either form a page
 * holds one; where it declares none but admits a value an Effect `Option`
 * could be, the value itself, refused where it is one (the declared form
 * decides); where it admits no Option, the value itself; where no
 * Schema is carried (`storage`), by its runtime shape, an Effect `Option`
 * opened at every level.
 */
export const heldAt = (value: unknown, form: HeldRead, shape?: OwnShape): unknown => {
  let failure: Refusal | undefined
  const held = opened(value, form, shape, detail => {
    failure = new Refusal({ reason: 'unsupported', at: 'path', detail })
  })
  return failure ?? observed(held)
}

/** The form of position `at` of a read whose path carries `forms`: storage where it carries none. */
export const formAt = (forms: ReadonlyArray<HeldRead> | undefined, at: number): HeldRead =>
  forms?.[at] ?? 'storage'
