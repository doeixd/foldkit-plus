/** Recognition of atomic values in the independent specification (§§1 and 4). */
import { BigDecimal, DateTime, Duration, Equal, Option } from 'effect'

/** Outside the part of the language this specification compares. */
export class NotSpecified extends Error {
  override readonly name = 'NotSpecified'
}

const somePrototype: object = Object.getPrototypeOf(Option.some(0))
const storedPrototypes = new Set<object>([
  somePrototype,
  Object.getPrototypeOf(Option.none()),
  Object.getPrototypeOf(BigDecimal.make(0n, 0)),
  Object.getPrototypeOf(DateTime.makeUnsafe(0)),
])
const optionBase: object = Object.getPrototypeOf(somePrototype)

// A step cannot rebuild a derived prototype from a marker inherited from
// Effect. Logical reads below also recognize values from other installations.
export const snapshotPrototype = (
  proto: object,
  observe: <A>(read: () => A) => A,
): 'local' | 'derived' | 'other' => {
  if (storedPrototypes.has(proto)) return 'local'
  const seen = new Set<object>()
  let current = proto
  for (;;) {
    if (seen.has(current)) throw new NotSpecified('cyclic prototype chain')
    seen.add(current)
    const parent: object | null = observe(() => Object.getPrototypeOf(current))
    if (parent === Error.prototype) throw new NotSpecified('Error bookkeeping')
    if (parent === null || parent === Object.prototype) return 'other'
    if (parent === optionBase || storedPrototypes.has(parent)) {
      const ctor = observe(() => Object.getOwnPropertyDescriptor(proto, 'constructor'))
      if (typeof ctor?.value === 'function') throw new NotSpecified('named Effect subclass')
      return 'derived'
    }
    current = parent
  }
}

const data = (value: object, key: PropertyKey): unknown => {
  for (let at: object | null = value; at !== null; at = Object.getPrototypeOf(at)) {
    const slot = Object.getOwnPropertyDescriptor(at, key)
    if (slot === undefined) continue
    if (!('value' in slot)) throw new NotSpecified('accessor on an Effect value')
    return slot.value
  }
  return undefined
}

// The marker alone can come from JSON. Another installation of Effect has a
// different prototype identity but still supplies the marker and equality there.
const effectPrototype = (
  value: object,
  hasMarker: (value: unknown) => boolean,
): object | undefined => {
  const proto: object | null = Object.getPrototypeOf(value)
  return proto !== null && hasMarker(proto) && typeof data(proto, Equal.symbol) === 'function'
    ? proto
    : undefined
}

const fromEffect =
  <A extends object>(
    hasMarker: (value: unknown) => value is A,
    ...fields: ReadonlyArray<keyof A>
  ) =>
  (value: unknown): value is A => {
    if (typeof value !== 'object' || value === null) return false
    if (effectPrototype(value, hasMarker) === undefined || Object.hasOwn(value, Equal.symbol))
      return false
    for (const name of fields) data(value, name)
    return true
  }

/** A snapshot must identify the container before validating its own fields. */
export const optionTag = (value: object) => {
  const proto = effectPrototype(value, Option.isOption)
  if (proto === undefined) return undefined
  const tag = data(proto, '_tag')
  return tag === 'Some' || tag === 'None' ? tag : undefined
}

export const isOption = (value: unknown): value is Option.Option<unknown> => {
  if (typeof value !== 'object' || value === null || Object.hasOwn(value, Equal.symbol))
    return false
  const tag = optionTag(value)
  if (tag === undefined || data(value, '_tag') !== tag) return false
  if (tag === 'Some') data(value, 'value')
  return true
}
export const isDecimal = fromEffect(BigDecimal.isBigDecimal, 'value', 'scale')
export const isDuration = fromEffect(Duration.isDuration, 'value')
export const isTime = fromEffect(DateTime.isDateTime, '_tag', 'epochMilliseconds')
export const isZone = fromEffect(DateTime.isTimeZone, '_tag')

export const isAtomic = (value: unknown) =>
  value instanceof Date ||
  value instanceof RegExp ||
  isDecimal(value) ||
  isDuration(value) ||
  (isTime(value) && DateTime.isUtc(value))
