/**
 * How the lowered and compiled readers know an Option, without importing
 * Effect: the recogniser of an Effect `Option` by its type id, and the one
 * read of what a `Some` holds. The plain forms are `plainOption.ts`'s. Everything
 * is read by descriptors, so a getter never runs and a proxy's `get` and `has`
 * traps are never asked.
 */
import { descriptorOf, isArray, protoOf } from './platform.js'
import { ACCESSOR, isAccessor, NONE, type OptionRead, plainOption } from './plainOption.js'

/** The descriptor a read of `key` finds: `value`'s own, or the nearest prototype's. */
const found = (value: object, key: string): PropertyDescriptor | undefined => {
  for (let at: object | null = value; at !== null; at = protoOf(at)) {
    const descriptor = descriptorOf(at, key)
    if (descriptor !== undefined) return descriptor
  }
  return undefined
}

/** Whether `value`, or an object on its prototype chain, has `id` as an own key. */
export const carries = (value: object, id: string): boolean => found(value, id) !== undefined

/**
 * An Effect `Option` as Effect's `Option.isOption` and `Option.isSome` read
 * it: any value carrying the type id `isOption` tests, whatever other own
 * keys it has, a `Some` where its `_tag` is `'Some'` and a `None` otherwise;
 * undefined for a value that is not one.
 */
export const effectOption = (value: object): OptionRead | undefined => {
  // A list is never an Option: asked of one on every read of it, no property of it is read.
  if (isArray(value) || !carries(value, '~effect/Option')) return undefined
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
