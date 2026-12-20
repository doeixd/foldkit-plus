/**
 * How a read takes the value at one position of a path: the read half of the
 * hold plan, as a path carries it (`PathNode.forms`). The forms are
 * read from the path's Schema when the path is built (`pathSchema.formOf`),
 * so evaluation, partial evaluation and the prepared interpreter read the
 * declared form here and keep no Schema reader.
 */
import { Refusal } from './nodeOps.js'
import { effectOption, optionOf } from './loweredOption.js'
import type { OptionRead } from './plainOption.js'
import type { HeldRead } from './nodeTree.js'

export type { HeldRead } from './nodeTree.js'

/** What `option` holds as a read gives it: null for a none; refused where reading it would run an accessor. */
const heldIn = (option: OptionRead): unknown => {
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      return new Refusal({
        reason: 'unsupported',
        at: 'path',
        detail: 'an Option whose tag or value is an accessor, which no reader runs',
      })
  }
}

/**
 * `value` at one position of a read, as `form` takes it: where the Schema
 * declares an `Option`, what it holds (null for a none) in either form a page
 * holds one; where it declares none but admits a value an Effect `Option`
 * could be, the value itself, refused where it is one (the declared form
 * decides); where it admits no Option, the value itself; where no
 * Schema is carried (`storage`), by its runtime shape, an Effect `Option`
 * opened.
 */
export const heldAt = (value: unknown, form: HeldRead): unknown => {
  if (typeof value !== 'object' || value === null || form === 'exact') return value
  if (form === 'option') {
    const option = optionOf(value)
    return option === undefined ? value : heldIn(option)
  }
  const option = effectOption(value)
  if (option === undefined) return value
  return form === 'value'
    ? new Refusal({
        reason: 'unsupported',
        at: 'path',
        detail: 'an Effect Option where its Schema declares none',
      })
    : heldIn(option)
}

/** The form of position `at` of a read whose path carries `forms`: storage where it carries none. */
export const formAt = (forms: ReadonlyArray<HeldRead> | undefined, at: number): HeldRead =>
  forms?.[at] ?? 'storage'
