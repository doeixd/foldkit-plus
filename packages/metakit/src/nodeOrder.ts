/**
 * The one canonical order over expression values, which every set and sorted
 * reader uses, and which values it orders. A leaf with no Effect import:
 * evaluation and a page's compiled step (`loweredSets.ts`) both read it.
 *
 * It says 0 of two values exactly where equality (`nodeText.same`, and its
 * mirror) calls them one, so a set's canonical list is a function of its
 * members alone. `test/set-order.test.ts` holds the two together.
 */
import {
  found,
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectTimeZone,
} from './effectValue.js'
import { effectOption } from './loweredOption.js'
import type { OwnShape } from './plainOption.js'
import { listRows, noteUnordered, unorderedList } from './loweredTable.js'
import {
  asText,
  codeAt,
  dateTime,
  dataOf,
  includes,
  type Facts,
  hasOwn,
  isArray,
  isPlainObject,
  listOf,
  filled,
  max,
  min,
  ownNames,
  marks,
  type Marks,
  ownSymbols,
  sort,
  toBigInt,
} from './platform.js'
import { byCodePoint } from './textOrder.js'

type Scalar = number | bigint

const isScalar = (value: unknown): value is Scalar =>
  typeof value === 'number' || typeof value === 'bigint'

/** Two numbers by value, a `NaN` after every other. */
const by = (a: Scalar, b: Scalar): number =>
  a < b ? -1 : a > b ? 1 : a !== a ? (b !== b ? 0 : 1) : b !== b ? -1 : 0

/**
 * A value as it is ordered: first by the place of its kind among the kinds,
 * then by what it holds. One at the last place has no order: a `Redacted`,
 * whose order would tell of its secret, a pattern, an instance of any other
 * class.
 */
type Placed =
  | { readonly place: 0 | 1 | 2 | 6 | 8 | 9 | 10; readonly held: Scalar }
  | { readonly place: 3; readonly held: string }
  | { readonly place: 4 | 7 | 14 | 15; readonly held: ReadonlyArray<unknown> }
  | { readonly place: 5; readonly held: Readonly<Record<string, unknown>> }
  | { readonly place: 11; readonly held: bigint; readonly scale: number }
  | { readonly place: 16; readonly held?: undefined }

const UNORDERED: Placed = { place: 16 }

const scalar = (place: 0 | 1 | 2 | 6 | 8 | 9 | 10, held: unknown): Placed =>
  isScalar(held) ? { place, held } : UNORDERED

/** What `value` holds under `name` as Effect's constructors put it there. */
const part = (value: object, name: string): unknown => found(value, name)?.value

/** The lengths with no end, by the tag Effect's `Duration` holds for each. */
const ENDLESS: Readonly<Record<string, number>> = { Infinity, NegativeInfinity: -Infinity }

/** A `Duration` in nanoseconds, or its infinity. */
const nanosOf = (duration: object): unknown => {
  // cast: what Effect's `Duration` holds, each part checked where it is used
  const held = part(duration, 'value') as
    | { readonly _tag?: unknown; readonly millis?: unknown; readonly nanos?: unknown }
    | undefined
  const millis: unknown = held?.millis
  // One that is no whole number is of no `Duration` Effect made, and `BigInt` would throw for it.
  if (typeof millis === 'number' && millis % 1 === 0) return toBigInt(millis) * 1000000n
  // tag-check: open — Effect's own data, read with no import of Effect; its tag is looked up, not branched on
  const tag: unknown = held?._tag
  return typeof tag === 'string' && hasOwn(ENDLESS, tag) ? ENDLESS[tag] : held?.nanos
}

/** What a zone is told by, as Effect's equality has it: its offset, or the name the platform resolves its own to (`GB` is `Europe/London`). */
const zoneOf = (zone: object): unknown =>
  part(zone, 'offset') ?? part(zone, 'resolvedId') ?? part(zone, 'id')

const placed = (value: unknown): Placed => {
  if (typeof value === 'number') return scalar(2, value)
  if (typeof value === 'string') return { place: 3, held: value }
  if (value === null || value === undefined) return scalar(0, 0)
  if (typeof value === 'boolean') return scalar(1, value ? 1 : 0)
  if (typeof value === 'bigint') return scalar(8, value)
  if (typeof value !== 'object') return UNORDERED
  const list = listRows(value)
  if (list !== undefined) return { place: 4, held: list }
  const option = effectOption(value)
  // A none is before every some, as the shorter of two lists is.
  if (option?.read === 'none') return { place: 7, held: [] }
  if (option?.read === 'some') return { place: 7, held: [option.held] }
  if (option !== undefined) return UNORDERED
  if (isPlainObject(value)) return { place: 5, held: value }
  const time = dateTime(value)
  if (time !== undefined) return scalar(6, time)
  if (isEffectDateTime(value)) {
    const instant: unknown = part(value, 'epochMilliseconds')
    const zone: unknown = part(value, 'zone')
    return isEffectTimeZone(zone)
      ? { place: 14, held: [instant, zoneOf(zone)] }
      : scalar(9, instant)
  }
  if (isEffectTimeZone(value)) return { place: 15, held: [zoneOf(value)] }
  if (isEffectDuration(value)) return scalar(10, nanosOf(value))
  if (isEffectDecimal(value)) {
    const held: unknown = part(value, 'value')
    const scale: unknown = part(value, 'scale')
    if (typeof held === 'bigint' && typeof scale === 'number') {
      return { place: 11, held, scale }
    }
  }
  return UNORDERED
}

/** Whether `value`, looked at no deeper, is of a kind that has an order. */
export const isOrdered = (value: unknown): boolean => placed(value) !== UNORDERED

/** By sign, then by where the first digit stands, then digit by digit: no power of ten is raised, however large a scale. */
const byDecimal = (a: bigint, aScale: number, b: bigint, bScale: number): number => {
  const sign = by(a, 0n)
  const signs = by(sign, by(b, 0n))
  if (signs !== 0 || sign === 0) return signs
  const x = asText(sign < 0 ? -a : a)
  const y = asText(sign < 0 ? -b : b)
  let order = by(x.length - y.length, aScale - bScale)
  for (let at = 0; order === 0 && at < max(x.length, y.length); at++) {
    order = by(at < x.length ? codeAt(x, at) : 48, at < y.length ? codeAt(y, at) : 48)
  }
  return order * sign
}

/** The pair being compared and those it lies inside, so a value that holds itself is walked once. */
interface Comparison {
  readonly left: unknown
  readonly right: unknown
  readonly parent: Comparison | undefined
}

type FieldOrder = (a: object, b: object, within: Comparison) => number

const compareWithin = (
  a: unknown,
  b: unknown,
  parent: Comparison | undefined,
  fields?: FieldOrder,
): number => {
  if (a === b) return 0
  const x = placed(a)
  const y = placed(b)
  if (x.place !== y.place) return by(x.place, y.place)
  if (x.place === 3 && y.place === 3) return byCodePoint(x.held, y.held)
  if (x.place === 11 && y.place === 11) return byDecimal(x.held, x.scale, y.held, y.scale)
  if (isScalar(x.held) && isScalar(y.held)) return by(x.held, y.held)
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return 0
  }
  const within = { left: a, right: b, parent }
  if (isArray(x.held) && isArray(y.held)) {
    for (let at = 0; at < min(x.held.length, y.held.length); at++) {
      const order = compareWithin(x.held[at], y.held[at], within, fields)
      if (order !== 0) return order
    }
    return by(x.held.length, y.held.length)
  }
  if (x.place === 5 && y.place === 5) {
    const names = sort(ownNames(x.held), byCodePoint)
    const others = sort(ownNames(y.held), byCodePoint)
    for (let at = 0; at < min(names.length, others.length); at++) {
      const order =
        byCodePoint(names[at]!, others[at]!) ||
        compareWithin(x.held[names[at]!], y.held[names[at]!], within, fields)
      if (order !== 0) return order
    }
    if (names.length !== others.length || fields === undefined)
      return by(names.length, others.length)
    return fields(x.held, y.held, within)
  }
  return NaN
}

/** Only Schema-guided reads can declare symbol fields. Portable pages have none. */
export const orderFields = (
  keys: Facts<object, ReadonlyArray<symbol>>,
  apart: () => void,
): FieldOrder => {
  const fields: FieldOrder = (a, b, within) => {
    const left = keys.get(a) ?? []
    const right = keys.get(b) ?? []
    if (left.length !== right.length) return by(left.length, right.length)
    // Symbols have identity, but distinct local symbols of one description
    // have no canonical order. Never choose one by insertion order.
    for (let at = 0; at < left.length; at++) {
      const named = byCodePoint(asText(left[at]), asText(right[at]))
      if (named !== 0) return named
    }
    let order = 0
    for (let at = 0; at < left.length; at++) {
      const key = left[at]!
      if (at > 0 && asText(key) !== asText(left[at - 1]) && order !== 0) return order
      if (!hasOwn(b, key)) {
        apart()
        return NaN
      }
      const part = compareWithin(beside(a, key), beside(b, key), within, fields)
      if (part !== part || (part !== 0 && order !== 0 && part < 0 !== order < 0)) {
        apart()
        return NaN
      }
      if (part !== 0) order = part
    }
    return order
  }
  return fields
}

/**
 * Total canonical ordering over the values a set may hold: `null` (an `undefined` is one), booleans
 * (`false < true`), numbers (ascending, `-0 === 0`, `NaN` last), text by
 * Unicode code point, lists by element, plain records by sorted own keys then
 * values, `Date` by its time, an `Option` in either form (a none first, then by
 * what it holds), bigints, `DateTime.Utc` by its time, `Duration` by its length,
 * `BigDecimal` by its value whatever its scale, `DateTime.Zoned` by its
 * time and then its zone, and a zone by its offset or name. Any other value
 * comes after these, and two of them have no order: the answer is `NaN`.
 *
 * Text and sets inside are compared as they are given: what a set holds is
 * made well formed, and a set in it made its canonical list, before it is
 * asked of here (`nodeText.canonicalSetFrom`, `loweredSets.canonicalSet`).
 */
export const compareCanonical = (a: unknown, b: unknown): number => compareWithin(a, b, undefined)

/** A symbol may name a declared field or attached data such as related rows. */
const beside = (record: object, name: symbol): unknown =>
  // cast: read by a symbol of the record's own
  (record as Readonly<Record<symbol, unknown>>)[name]

const apartWithin = (a: unknown, b: unknown, parent: Comparison | undefined): boolean => {
  if (a === b) return false
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return false
  }
  const within = { left: a, right: b, parent }
  const x = placed(a)
  const y = placed(b)
  if (isArray(x.held) && isArray(y.held)) {
    for (let at = 0; at < x.held.length; at++) {
      if (apartWithin(x.held[at], y.held[at], within)) return true
    }
    return false
  }
  if (x.place !== 5 || y.place !== 5) return false
  const symbols = ownSymbols(x.held)
  if (symbols.length !== ownSymbols(y.held).length) return true
  for (let at = 0; at < symbols.length; at++) {
    const name = symbols[at]!
    if (!hasOwn(y.held, name)) return true
    const left = beside(x.held, name)
    const right = beside(y.held, name)
    if (compareWithin(left, right, within) !== 0 || apartWithin(left, right, within)) return true
  }
  const names = ownNames(x.held)
  for (let at = 0; at < names.length; at++) {
    if (apartWithin(x.held[names[at]!], y.held[names[at]!], within)) return true
  }
  return false
}

/** What a reader says of a set that holds one value twice, each with other data under a symbol: a list of it would keep one and lose the other. */
export const MEMBERS_APART =
  'a set that holds one value twice, each with other data under a symbol, as related rows are (Relation.withRows)'

// Sorting may never compare a singleton, or reach a later field once an
// earlier one decides the order. Inspect the members of the read, not the
// caller's properties again. Symbols count only when declared as fields.
const lacksOrder = (value: unknown, seen: Marks, shape?: OwnShape): boolean => {
  if (value === null || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (unorderedList(value)) return true
  const item = placed(value)
  if (item === UNORDERED) return true
  const record = item.held
  if (typeof record !== 'object') return false
  const keys = shape === undefined ? ownNames(record) : shape.ownKeys(record)
  const declared = shape?.fields?.declared?.get(record)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (typeof key === 'symbol' && (!declared || !includes(declared, key))) continue
    const part = shape === undefined ? dataOf(record, key) : shape.descriptor(record, key)?.value
    if (lacksOrder(part, seen, shape)) return true
  }
  return false
}

/** The members of a set of numbers or of text, sorted and each held once. */
export const scalarSet = <T extends number | string>(items: ReadonlyArray<T>): ReadonlyArray<T> =>
  canonicalizeSet(items, () => undefined)

/**
 * `items` sorted and each held once: the single canonical set form across all
 * readers. Of two members that are one (`1` and `1.0` as a `BigDecimal`) the
 * first given stays. Values with no order each stay, in the order given.
 *
 * Two that are one may still hold other data under a symbol, as different related
 * rows are, which is no part of a value. `apart` is called then, and the list is no answer: the reader refuses.
 */
export const canonicalizeSet = <T>(
  items: ArrayLike<T>,
  apart: () => void,
  fields?: FieldOrder,
  shape?: OwnShape,
): ReadonlyArray<T> => {
  const compare =
    fields === undefined
      ? compareCanonical
      : (a: unknown, b: unknown) => compareWithin(a, b, undefined, fields)
  let sorted = listOf(items)
  // Native sort sends undefined to the end without calling compare. Where it
  // occurs, sort positions so null and undefined tie in their original order.
  if (includes(sorted, undefined)) {
    const positions = filled(sorted.length, i => i)
    sort(positions, (a, b) => compare(sorted[a], sorted[b]))
    sorted = filled(sorted.length, i => sorted[positions[i]!]!)
  } else sort(sorted, compare)
  // listOf owns every slot, so moving a survivor never calls an inherited setter.
  let removed = 0
  for (let at = 1; at < sorted.length; at++) {
    if (compare(sorted[at - 1], sorted[at]) === 0) {
      if (apartWithin(sorted[at - 1], sorted[at], undefined)) apart()
      removed++
    } else if (removed > 0) sorted[at - removed] = sorted[at]!
  }
  sorted.length -= removed
  let seen: Marks | undefined
  for (let at = 0; at < sorted.length; at++) {
    const member = sorted[at]
    if (
      typeof member === 'object' &&
      member !== null &&
      lacksOrder(member, (seen ??= marks()), shape)
    ) {
      noteUnordered(sorted)
      break
    }
  }
  return sorted
}

/** The canonical list of a set's `members`, or undefined where two read alike and are stored apart. */
export const canonicalMembers = (
  members: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> | undefined => {
  let apart = false
  const list = canonicalizeSet(members, () => {
    apart = true
  })
  return apart ? undefined : list
}
