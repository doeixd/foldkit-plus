/** Recognition of atomic values in the independent specification (§§1 and 4). */
import { BigDecimal, DateTime, Duration, Equal, Option } from 'effect'

/** Outside the part of the language this specification compares. */
export class NotSpecified extends Error {
  override readonly name = 'NotSpecified'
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
const fromEffect =
  <A extends object>(
    hasMarker: (value: unknown) => value is A,
    ...fields: ReadonlyArray<keyof A>
  ) =>
  (value: unknown): value is A => {
    if (typeof value !== 'object' || value === null) return false
    const proto = Object.getPrototypeOf(value)
    if (
      proto === null ||
      !hasMarker(proto) ||
      typeof data(proto, Equal.symbol) !== 'function' ||
      Object.hasOwn(value, Equal.symbol)
    )
      return false
    for (const name of fields) data(value, name)
    return true
  }

const option = fromEffect(Option.isOption)
export const isOption = (value: unknown): value is Option.Option<unknown> => {
  if (!option(value)) return false
  const tag = data(value, '_tag')
  if (tag === 'Some') data(value, 'value')
  return tag === 'Some' || tag === 'None'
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
