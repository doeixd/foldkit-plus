/**
 * How the lowered and compiled readers know an Option, without importing
 * Effect: the recogniser of an Effect `Option` (`effectValue.ts`), and the one
 * read of what a `Some` holds. The plain forms are `plainOption.ts`'s. Everything
 * is read by descriptors, so a getter never runs and a proxy's `get` and `has`
 * traps are never asked.
 */
import { found, isEffectOption } from './effectValue.js'
import { ACCESSOR, isAccessor, NONE, type OptionRead, plainOption } from './plainOption.js'

/**
 * An Effect `Option`, whatever other own keys it has: a `Some` where its
 * `_tag` is `'Some'` and a `None` otherwise; undefined for a value Effect
 * did not make one, a record that spells its type id among them.
 */
export const effectOption = (value: object): OptionRead | undefined => {
  if (!isEffectOption(value)) return undefined
  const tag = found(value, '_tag')
  if (isAccessor(tag)) return ACCESSOR
  if (tag?.value !== 'Some') return NONE
  const held = found(value, 'value')
  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held?.value }
}

/** An Option in either form a compiled reader takes at a place its Schema declares one. */
export const optionOf = (value: unknown): OptionRead | undefined =>
  typeof value === 'object' && value !== null
    ? (effectOption(value) ?? plainOption(value))
    : undefined
