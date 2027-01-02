/**
 * The one recogniser of a plain Option, the form `Schema.toCodecJson(Schema.Option(A))`
 * writes, and of the `Option.toJSON` record. A leaf with no Effect import, so
 * a lowered page and a shared module read the same rule. Read by descriptors,
 * so a getter never runs.
 */
import { directShape, isAccessor, optionTag } from './effectValue.js'
import { arrayProto, isArray, isObject, type Facts, objectProto } from './platform.js'

export interface ComparedFields {
  readonly names: ReadonlyArray<symbol>
  readonly declares: (key: symbol) => boolean
}

/** The same view of an object's own properties for recognition and for reading. */
export interface OwnShape {
  /** A live host diagnostic can arrive through data only in an in-process read. */
  readonly refused: ((value: unknown) => string | undefined) | undefined
  /** Symbol fields on records built by this read. Never indexed by a caller's object. */
  readonly fields:
    | { active: boolean; declared: Facts<object, ComparedFields> | undefined }
    | undefined
  readonly descriptor: (owner: object, key: PropertyKey) => PropertyDescriptor | undefined
  readonly prototypeOf: (owner: object) => object | null
  readonly ownKeys: (owner: object) => ReadonlyArray<string | symbol>
}

// Only an equality or the making of a set's list needs to tell a declared
// symbol field from an attachment. Other reads keep the caller's identity.
export const comparingFields = <A>(shape: OwnShape | undefined, read: () => A): A => {
  const fields = shape?.fields
  if (fields === undefined || fields.active) return read()
  fields.active = true
  try {
    return read()
  } finally {
    fields.active = false
  }
}

export { directShape }

/** Whether `value` is a plain record or list. */
export const isPlain = (value: object, shape = directShape): boolean => {
  const proto: unknown = shape.prototypeOf(value)
  return isArray(value) ? proto === arrayProto : proto === objectProto || proto === null
}

/** An Option read once: a `None`, a `Some` and what it holds, or an accessor where its tag or what it holds would run code. */
export type OptionRead =
  | { readonly read: 'none' }
  | { readonly read: 'some'; readonly held: unknown }
  | { readonly read: 'accessor' }

/** A page's plain Option, as `plainOption` knows one. */
export type PlainOption =
  | { readonly _tag: 'None' }
  | { readonly _tag: 'Some'; readonly value: unknown }

/** An Option read as a `None`. */
export const NONE: OptionRead = { read: 'none' }
/** An Option read as an accessor. */
export const ACCESSOR: OptionRead = { read: 'accessor' }

/** A plain object whose own keys are `_tag` and, for a `Some`, `value`, with `_id: 'Option'` beside them where `withId`. */
const tagged = (value: unknown, withId: boolean, shape: OwnShape): OptionRead | undefined => {
  if (!isObject(value)) return undefined
  const proto = shape.prototypeOf(value)
  if (proto !== objectProto && proto !== null) return undefined
  if (withId) {
    const id = shape.descriptor(value, '_id')
    if (id === undefined || isAccessor(id) || id.value !== 'Option') return undefined
  }
  const tag = optionTag(shape.descriptor(value, '_tag'))
  if (tag === undefined || tag === 'accessor') return undefined
  const keys = shape.ownKeys(value).length - (withId ? 1 : 0)
  if (tag === 'none') return keys === 1 ? NONE : undefined
  const held = keys === 2 ? shape.descriptor(value, 'value') : undefined
  if (held === undefined) return undefined
  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held.value }
}

/**
 * A page's plain Option, in the one form `Schema.toCodecJson(Schema.Option(A))`
 * writes: a plain object whose own keys are exactly `_tag` (`'None'`), or
 * `_tag` (`'Some'`) and `value`. Undefined for any other value, an
 * `Option.toJSON` record with its `_id` among them.
 */
export const plainOption = (value: unknown, shape = directShape): OptionRead | undefined =>
  tagged(value, false, shape)

/**
 * The record `Option.toJSON` writes (`JSON.stringify` of an Effect Option):
 * the plain form with `_id: 'Option'` beside it. No Schema declares it; it is
 * read only where no Schema is carried to say which form a value holds.
 */
export const jsonOption = (value: unknown): OptionRead | undefined =>
  tagged(value, true, directShape)
