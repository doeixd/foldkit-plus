/**
 * How the lowered and compiled readers know an Option, without importing
 * Effect: the one recogniser of each form a page may hand them, and the one
 * read of what a `Some` holds. Everything is read by descriptors, so a getter
 * never runs and a proxy's `get` and `has` traps are never asked.
 */
import { descriptorOf, hasOwn, isArray, objectProto, ownKeys, protoOf } from './platform.js'

/** An Option read once: a `None`, a `Some` and what it holds, or an accessor where its tag or what it holds would run code. */
export type OptionRead =
  | { readonly read: 'none' }
  | { readonly read: 'some'; readonly held: unknown }
  | { readonly read: 'accessor' }

/** A page's plain Option, as `plainOption` knows one. */
export type PlainOption =
  | { readonly _tag: 'None' }
  | { readonly _tag: 'Some'; readonly value: unknown }

const NONE: OptionRead = { read: 'none' }
const ACCESSOR: OptionRead = { read: 'accessor' }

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

const isAccessor = (descriptor: PropertyDescriptor | undefined): boolean =>
  descriptor !== undefined && !hasOwn(descriptor, 'value')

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

/** A plain object whose own keys are `_tag` and, for a `Some`, `value`, with `_id: 'Option'` beside them where `withId`. */
const tagged = (value: unknown, withId: boolean): OptionRead | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const proto: unknown = protoOf(value)
  if (proto !== objectProto && proto !== null) return undefined
  if (withId) {
    const id = descriptorOf(value, '_id')
    if (id === undefined || isAccessor(id) || id.value !== 'Option') return undefined
  }
  const tag = descriptorOf(value, '_tag')
  if (tag === undefined || isAccessor(tag)) return undefined
  const keys = ownKeys(value).length - (withId ? 1 : 0)
  if (tag.value === 'None') return keys === 1 ? NONE : undefined
  const held = tag.value === 'Some' && keys === 2 ? descriptorOf(value, 'value') : undefined
  if (held === undefined) return undefined
  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held.value }
}

/**
 * A page's plain Option, in the one form `Schema.toCodecJson(Schema.Option(A))`
 * writes: a plain object whose own keys are exactly `_tag` (`'None'`), or
 * `_tag` (`'Some'`) and `value`. Undefined for any other value, an
 * `Option.toJSON` record with its `_id` among them.
 */
export const plainOption = (value: unknown): OptionRead | undefined => tagged(value, false)

/**
 * The record `Option.toJSON` writes (`JSON.stringify` of an Effect Option):
 * the plain form with `_id: 'Option'` beside it. No Schema declares it; it is
 * read only where no Schema is carried to say which form a value holds.
 */
export const jsonOption = (value: unknown): OptionRead | undefined => tagged(value, true)

/** An Option in either form a compiled reader takes at a place its Schema declares one. */
export const optionOf = (value: unknown): OptionRead | undefined =>
  typeof value === 'object' && value !== null
    ? (effectOption(value) ?? plainOption(value))
    : undefined
