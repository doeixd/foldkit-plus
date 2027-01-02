/**
 * Whether a value is one of Effect's own: an `Option`, a `Redacted`, a
 * `BigDecimal`, a `Duration`, a `DateTime`, a time zone, a `HashSet`, a `Cause`
 * or the AST of a Schema. Effect's own
 * predicates (`Option.isOption`) ask only whether a value has a text key such
 * as `~effect/Option`, and plain JSON can spell that key. A record its sender
 * wrote would then be opened as an `Option`, printed as redacted or read as a
 * decimal that it is not.
 *
 * So the key is a claim, and what Effect made is known by where it stands: on
 * a prototype, above the value, beside the `~effect/Equal` function every one
 * of these prototypes gives. Decoded data holds its keys itself and holds no
 * function, so neither a parsed record nor an object whose prototype was set
 * to one (by copying a `__proto__` key) passes. A key or an equality on
 * `Object.prototype` means nothing, for any value: the walk stops before it.
 * Effect puts nothing there, and data a careless merge put there would reach
 * every value, so an `Option` would pass as a `Redacted` too. A value of a
 * second installed copy of Effect does pass. Every reader asks here;
 * `effect-values.test.ts` finds one that asks Effect. Everything is read by
 * descriptors: no getter runs and no trap but a proxy's own shape is asked.
 */
import type {
  BigDecimal,
  Cause,
  DateTime,
  Duration,
  HashSet,
  Option,
  Redacted,
  SchemaAST,
} from 'effect'
import {
  isObject,
  apply,
  descriptorOf,
  drained,
  hasOwn,
  objectProto,
  ownKeys,
  protoOf,
  setItems,
  setProto,
} from './platform.js'
import type { OwnShape } from './plainOption.js'

export const directShape: OwnShape = {
  fields: undefined,
  refused: undefined,
  descriptor: descriptorOf,
  prototypeOf: protoOf,
  ownKeys,
}

/** The first answer before Object.prototype. A proxy can report a cycle.
 * Brent's doubling checkpoints need neither a visited set per lookup nor
 * a second walk that asks a trap again. */
export const onPrototypeChain = <Key, Answer>(
  value: object | null,
  key: Key,
  read: (owner: object, key: Key) => Answer | undefined,
  prototypeOf: (owner: object) => object | null,
): Answer | undefined => {
  let checkpoint = value
  let span = 1
  let distance = 0
  let at = value
  while (at !== null && at !== objectProto) {
    const answer = read(at, key)
    if (answer !== undefined) return answer
    at = prototypeOf(at)
    if (at === checkpoint) throw new TypeError('a cyclic prototype chain')
    if (++distance === span) {
      checkpoint = at
      span *= 2
      distance = 0
    }
  }
  return undefined
}

/** The descriptor a read of `key` finds: `value`'s own, or the nearest prototype's before `Object.prototype`. */
export const found = (
  value: object | null,
  key: PropertyKey,
  shape = directShape,
): PropertyDescriptor | undefined =>
  onPrototypeChain(value, key, shape.descriptor, shape.prototypeOf)

/**
 * The equality an Effect data type gives its values (`BigDecimal`,
 * `DateTime`), where `value` inherits one; undefined for any other value. One
 * a value holds itself is a function a caller put on it, and is never run.
 */
export const equalMethod = (
  value: object,
  proto: object | null = protoOf(value),
  shape = directShape,
): ((other: unknown) => boolean) | undefined => {
  const fn: unknown = found(proto, '~effect/Equal', shape)?.value
  // cast: Effect's `Equal` symbol holds `(that: unknown) => boolean`
  return typeof fn === 'function' ? (fn as (other: unknown) => boolean) : undefined
}

const made =
  <A>(mark: string) =>
  (value: unknown, shape = directShape): value is A => {
    if (!isObject(value)) return false
    const proto: object | null = shape.prototypeOf(value)
    return equalMethod(value, proto, shape) !== undefined && found(proto, mark, shape) !== undefined
  }

/** Whether a descriptor is an accessor, not a data property. */
export const isAccessor = (descriptor: PropertyDescriptor | undefined): boolean =>
  descriptor !== undefined && !hasOwn(descriptor, 'value')

export const optionTag = (tag: PropertyDescriptor | undefined) => {
  if (isAccessor(tag)) return 'accessor'
  if (tag?.value === 'Some') return 'some'
  return tag?.value === 'None' ? 'none' : undefined
}

const underOption = /* @__PURE__ */ made<Option.Option<unknown>>('~effect/Option')

/** A prototype alone lets Option.map and Option.isSome disagree on a shadowing tag. */
export const effectOptionTag = (value: object, shape = directShape) => {
  if (!underOption(value, shape)) return undefined
  return optionTag(found(value, '_tag', shape))
}

export const isEffectOption = (value: unknown): value is Option.Option<unknown> => {
  if (!isObject(value)) return false
  const tag = effectOptionTag(value)
  return tag === 'some' || tag === 'none'
}

const underRedacted = /* @__PURE__ */ made<Redacted.Redacted<unknown>>('~effect/Redacted')
export const isEffectRedacted = (value: unknown): value is Redacted.Redacted<unknown> =>
  underRedacted(value)
export const isEffectDecimal = /* @__PURE__ */ made<BigDecimal.BigDecimal>('~effect/BigDecimal')
export const isEffectDuration = /* @__PURE__ */ made<Duration.Duration>('~effect/Duration')
export const isEffectDateTime = /* @__PURE__ */ made<DateTime.DateTime>('~effect/DateTime')
export const isEffectTimeZone = /* @__PURE__ */ made<DateTime.TimeZone>('~effect/DateTime/TimeZone')

const iterator: symbol = Symbol.iterator // at load

/** A `HashSet` holds its key itself, so it is told by the iterator its prototype has beside the equality. */
export const isEffectHashSet = (
  value: unknown,
  shape = directShape,
  proto?: object | null,
): value is HashSet.HashSet<unknown> => {
  if (!isObject(value)) return false
  // A caller that has asked for the prototype gives it: a proxy could answer a second ask otherwise.
  const under: object | null = proto === undefined ? shape.prototypeOf(value) : proto
  return (
    equalMethod(value, under, shape) !== undefined &&
    shape.descriptor(value, '~effect/HashSet') !== undefined &&
    typeof found(under, iterator, shape)?.value === 'function'
  )
}

/** The members of a `HashSet`, by the iterator it has and the step that iterator has, each found and not looked up. */
export const hashSetItems = (
  value: HashSet.HashSet<unknown>,
  shape = directShape,
): ArrayLike<unknown> => {
  const each: unknown = found(shape.prototypeOf(value), iterator, shape)?.value
  const items: unknown = typeof each === 'function' ? apply(each, value, []) : undefined
  const next: unknown = typeof items === 'object' ? found(items, 'next', shape)?.value : undefined
  if (typeof next !== 'function') throw new TypeError('a HashSet with no iterator')
  return drained(items, next)
}

/** The members of a set as a state holds it, a JavaScript `Set` or a `HashSet`; none of any other value. */
export const setMembers = (value: object, shape: OwnShape): ArrayLike<unknown> | undefined =>
  shape.prototypeOf(value) === setProto
    ? setItems(value)
    : isEffectHashSet(value, shape)
      ? hashSetItems(value, shape)
      : undefined

/** An AST holds its key itself and has no equality; it is told by the `toString` its class gives. It asks for none of Effect's Schema code, so a page that reads no Schema carries none. */
export const isEffectAst = (value: unknown): value is SchemaAST.AST =>
  isObject(value) &&
  descriptorOf(value, '~effect/Schema') !== undefined &&
  typeof found(protoOf(value), 'toString')?.value === 'function'

/**
 * Whether `value` says it is an AST node, whoever made it: this copy of Effect, another copy, or a hand that wrote
 * the key. Only for refusing: what says so and is no node of this copy is turned away, and a yes is never a reason
 * to read it as one.
 */
export const claimsEffectAst = (value: unknown): boolean =>
  isObject(value) && found(value, '~effect/Schema') !== undefined

/** A `Cause` holds its key itself too, and is told by the `toJSON` of its prototype. */
export const isEffectCause = (value: unknown): value is Cause.Cause<unknown> =>
  isObject(value) &&
  equalMethod(value) !== undefined &&
  descriptorOf(value, '~effect/Cause') !== undefined &&
  typeof found(protoOf(value), 'toJSON')?.value === 'function'
