/**
 * Independent oracle for MetaKit's logical value domain (row 296, `#904`, H5).
 *
 * Computes expected logical values from stored fixtures and their declared
 * places by its own table, and checks whether any value lies inside the
 * logical domain at every depth (walking `Keyed` / `KeyedTable` / `HeldList`
 * rows too). Deliberately imports NO hold plan (`writeHolds*`, `heldForms`,
 * `heldRead`), NO `readHeld`, and NO equality kernel (`nodeText.same`,
 * `loweredBase.same`), so a shared defect in the implementation cannot hide
 * behind the check.
 */
import { BigDecimal, DateTime, Duration, Equal, HashSet, Option } from 'effect'
import { isTable } from '../../src/loweredTable.js'
import { isHeldList } from '../../src/pathStore.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** Pure UTF-16 well-formedness check: false iff `text` contains any lone surrogate. */
const isWellFormedText = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
      else return false
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

/** Pure UTF-16 normalization: replaces every lone surrogate in `text` with U+FFFD. */
const toWellFormedText = (text: string): string => {
  if (isWellFormedText(text)) return text
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i]! + text[i + 1]!
        i++
      } else {
        out += '\uFFFD'
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\uFFFD'
    } else {
      out += text[i]!
    }
  }
  return out
}

const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const ctorName = (value: object): string => {
  const proto: unknown = Object.getPrototypeOf(value)
  if (typeof proto === 'object' && proto !== null && 'constructor' in proto) {
    const ctor: unknown = Reflect.get(proto, 'constructor')
    if (typeof ctor === 'function' && ctor.name.length > 0) return ctor.name
  }
  return 'Object'
}

const heldRowsOf = (value: unknown): ReadonlyArray<unknown> | undefined => {
  if (isHeldList(value)) return value.toArray()
  if (isTable(value)) return value.toArray()
  return undefined
}

/**
 * Every violation of MetaKit's logical value domain found inside `value`, as
 * readable `path: reason` diagnostics. Empty iff `value` is a logical value at
 * every depth.
 *
 * Logical values: `null`, booleans, finite numbers, well-formed text (no lone
 * surrogate), `Date`, `RegExp`, `BigDecimal`, `DateTime`, `Duration`, dense
 * plain arrays of logical values, held lists (`Keyed`/`KeyedTable`) whose rows
 * are all logical values, and plain records whose own properties are all
 * enumerable, well-formed string-keyed data properties holding logical values.
 */
export const domainViolations = (
  value: unknown,
  at = '$',
  seen: ReadonlySet<object> = new Set(),
): ReadonlyArray<string> => {
  if (value === null || typeof value === 'boolean') return []
  if (typeof value === 'number')
    return Number.isFinite(value) ? [] : [`${at} is non-finite (${String(value)})`]
  if (typeof value === 'string')
    return isWellFormedText(value) ? [] : [`${at} contains a lone surrogate`]
  if (typeof value !== 'object') return [`${at} is ${typeof value}`]
  if (seen.has(value)) return [`${at} is cyclic`]

  if (value instanceof Set) return [`${at} is a Set`]
  if (HashSet.isHashSet(value)) return [`${at} is a HashSet`]
  if (value instanceof Map) return [`${at} is a Map`]
  if (Option.isOption(value)) return [`${at} is an Effect Option`]
  if (value instanceof Date) return []
  if (value instanceof RegExp) return []
  if (BigDecimal.isBigDecimal(value)) return []
  if (DateTime.isDateTime(value)) return []
  if (Duration.isDuration(value)) return []

  const nextSeen = new Set(seen).add(value)
  const rows = heldRowsOf(value)
  if (rows !== undefined)
    return rows.flatMap((row, index) => domainViolations(row, `${at}[${index}]`, nextSeen))

  if (Array.isArray(value)) {
    const out: Array<string> = []
    if (Object.getPrototypeOf(value) !== Array.prototype)
      out.push(`${at} is a class instance (${ctorName(value)})`)
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) out.push(`${at}[${i}] is a hole`)
    }
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'symbol') {
        out.push(`${at} has a symbol-keyed own property`)
        continue
      }
      if (key === 'length') continue
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined) continue
      if (!ARRAY_INDEX.test(key) || Number(key) >= value.length) {
        out.push(`${at} has extra own property ${JSON.stringify(key)}`)
        continue
      }
      if (!desc.enumerable) out.push(`${at}[${key}] is non-enumerable`)
      if (!('value' in desc)) out.push(`${at}[${key}] is an accessor`)
      else out.push(...domainViolations(desc.value, `${at}[${key}]`, nextSeen))
    }
    return out
  }

  if (isPlainRecord(value)) {
    const out: Array<string> = []
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'symbol') {
        out.push(`${at} has a symbol-keyed own property`)
        continue
      }
      if (!isWellFormedText(key)) out.push(`${at} has a lone-surrogate key`)
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined) continue
      if (!desc.enumerable) out.push(`${at}.${key} is non-enumerable`)
      if (!('value' in desc)) out.push(`${at}.${key} is an accessor`)
      else out.push(...domainViolations(desc.value, `${at}.${key}`, nextSeen))
    }
    return out
  }

  return [`${at} is a class instance (${ctorName(value)})`]
}

/** Whether `value` lies inside MetaKit's logical domain at every depth. */
export const isLogicalValue = (value: unknown): boolean => domainViolations(value).length === 0

// ---------------------------------------------------------------------------
// Independent logical equality & canonical order (no import of nodeText/nodeOrder)

const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = a.codePointAt(i)
    const y = b.codePointAt(j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

const logicalListOf = (value: unknown): ReadonlyArray<unknown> | undefined => {
  if (Array.isArray(value)) return value
  return heldRowsOf(value)
}

/** Independent structural equality on logical values (keyed lists compared as their rows). */
export const oracleEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right) || (left === 0 && right === 0)) return true
  // A held undefined is equal to a null.
  if ((left ?? null) === null && (right ?? null) === null) return true
  const listA = logicalListOf(left)
  const listB = logicalListOf(right)
  if (listA !== undefined || listB !== undefined) {
    if (listA === undefined || listB === undefined || listA.length !== listB.length) return false
    for (let i = 0; i < listA.length; i++) if (!oracleEqual(listA[i], listB[i])) return false
    return true
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return false
  if (left instanceof Date || right instanceof Date)
    return (
      left instanceof Date && right instanceof Date && Object.is(left.getTime(), right.getTime())
    )
  if (left instanceof RegExp || right instanceof RegExp)
    return (
      left instanceof RegExp &&
      right instanceof RegExp &&
      left.source === right.source &&
      left.flags === right.flags
    )
  if (
    BigDecimal.isBigDecimal(left) ||
    DateTime.isDateTime(left) ||
    Duration.isDuration(left) ||
    BigDecimal.isBigDecimal(right) ||
    DateTime.isDateTime(right) ||
    Duration.isDuration(right)
  ) {
    return Equal.equals(left, right)
  }
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false
  const keysA = Object.keys(left)
  const keysB = Object.keys(right)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.propertyIsEnumerable.call(right, key)) return false
    if (!oracleEqual(left[key], right[key])) return false
  }
  return true
}

const rankOf = (value: unknown): number => {
  if (value === null || value === undefined) return 0
  if (typeof value === 'boolean') return 1
  if (typeof value === 'number') return 2
  if (typeof value === 'string') return 3
  if (logicalListOf(value) !== undefined) return 4
  if (isPlainRecord(value)) return 5
  if (value instanceof Date) return 6
  return 7
}

const oracleCompare = (a: unknown, b: unknown): number => {
  if (Object.is(a, b) || (a === 0 && b === 0)) return 0
  const r = rankOf(a) - rankOf(b)
  if (r !== 0) return r
  if (a === null || a === undefined) return 0
  if (typeof a === 'boolean') return a ? 1 : -1
  if (typeof a === 'number') return a < (b as number) ? -1 : 1
  if (typeof a === 'string') return byCodePoint(a, b as string)
  const listA = logicalListOf(a)
  const listB = logicalListOf(b)
  if (listA !== undefined && listB !== undefined) {
    const len = Math.min(listA.length, listB.length)
    for (let i = 0; i < len; i++) {
      const d = oracleCompare(listA[i], listB[i])
      if (d !== 0) return d
    }
    return Math.sign(listA.length - listB.length)
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const ka = Object.keys(a).sort(byCodePoint)
    const kb = Object.keys(b).sort(byCodePoint)
    const len = Math.min(ka.length, kb.length)
    for (let i = 0; i < len; i++) {
      const kd = byCodePoint(ka[i]!, kb[i]!)
      if (kd !== 0) return kd
      const vd = oracleCompare(a[ka[i]!], b[kb[i]!])
      if (vd !== 0) return vd
    }
    return Math.sign(ka.length - kb.length)
  }
  if (a instanceof Date && b instanceof Date) return oracleCompare(a.getTime(), b.getTime())
  return 0
}

const canonicalizeLogicalSet = (items: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
  if (items.length <= 1) return [...items]
  const sorted = [...items].sort(oracleCompare)
  const out: Array<unknown> = [sorted[0]!]
  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i]!
    if (!out.some(prev => oracleEqual(prev, item))) out.push(item)
  }
  return out
}

// ---------------------------------------------------------------------------
// Independent declared-place table and expectedLogical

export interface StructFieldPlace {
  readonly place: Place
  readonly optional?: boolean
}

export interface UnionMemberPlace {
  readonly admits: (stored: unknown) => boolean
  readonly place: Place
}

/** Declared Schema shape as the independent oracle knows it (never derived from `heldForms`). */
export type Place =
  | { readonly kind: 'scalar' }
  | { readonly kind: 'text' }
  | { readonly kind: 'literal'; readonly value: string | number | boolean | null }
  | { readonly kind: 'option'; readonly inner: Place }
  | { readonly kind: 'set'; readonly element: Place }
  | { readonly kind: 'array'; readonly element: Place }
  | { readonly kind: 'keyed'; readonly row: Place }
  | { readonly kind: 'struct'; readonly fields: Readonly<Record<string, StructFieldPlace>> }
  | { readonly kind: 'record'; readonly value: Place }
  /** A place whose Schema says nothing of what it holds: `Unknown`. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'union'; readonly members: ReadonlyArray<UnionMemberPlace> }

export const Place = {
  scalar: (): Place => ({ kind: 'scalar' }),
  text: (): Place => ({ kind: 'text' }),
  literal: (value: string | number | boolean | null): Place => ({ kind: 'literal', value }),
  option: (inner: Place): Place => ({ kind: 'option', inner }),
  set: (element: Place): Place => ({ kind: 'set', element }),
  array: (element: Place): Place => ({ kind: 'array', element }),
  keyed: (row: Place): Place => ({ kind: 'keyed', row }),
  struct: (fields: Readonly<Record<string, StructFieldPlace>>): Place => ({
    kind: 'struct',
    fields,
  }),
  record: (value: Place): Place => ({ kind: 'record', value }),
  unknown: (): Place => ({ kind: 'unknown' }),
  union: (members: ReadonlyArray<UnionMemberPlace>): Place => ({ kind: 'union', members }),
} as const

export type OracleResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: 'ambiguous' | 'unsupported' }

/**
 * Whether `place` can hold `stored`, whatever its Schema's check says, at every
 * depth. A dictionary's and a struct's check takes any object, and neither
 * reads a list or a set; nor is an Option a dictionary.
 */
const mayHold = (stored: unknown, place: Place): boolean => {
  switch (place.kind) {
    case 'union':
      return place.members.some(member => member.admits(stored) && mayHold(stored, member.place))
    case 'option':
      return !Option.isOption(stored) || Option.isNone(stored) || mayHold(stored.value, place.inner)
    case 'set':
      return !(stored instanceof Set) || [...stored].every(item => mayHold(item, place.element))
    case 'array':
      return logicalListOf(stored)?.every(item => mayHold(item, place.element)) ?? true
    case 'keyed':
      return logicalListOf(stored)?.every(row => mayHold(row, place.row)) ?? true
    case 'record':
      return (
        isPlainRecord(stored) && Object.keys(stored).every(key => mayHold(stored[key], place.value))
      )
    case 'struct':
      return Option.isOption(stored)
        ? true
        : isPlainRecord(stored) &&
            Object.entries(place.fields).every(
              ([key, field]) => stored[key] === undefined || mayHold(stored[key], field.place),
            )
    default:
      return true
  }
}

/**
 * Whether `place` declares everything `stored` holds, at every depth. A key no
 * field names is undeclared, a list or a set is declared by a list or a set
 * alone (an empty one too), and a dictionary declares each key it admits.
 */
const declaresAll = (stored: unknown, place: Place): boolean => {
  switch (place.kind) {
    case 'scalar':
    case 'text':
    case 'literal':
      return true
    case 'option':
      return !Option.isOption(stored) || Option.isNone(stored)
        ? Option.isOption(stored)
        : declaresAll(stored.value, place.inner)
    case 'set':
      return (
        (stored instanceof Set || HashSet.isHashSet(stored)) &&
        [...stored].every(item => declaresAll(item, place.element))
      )
    case 'array':
      return logicalListOf(stored)?.every(item => declaresAll(item, place.element)) ?? false
    case 'keyed':
      return logicalListOf(stored)?.every(row => declaresAll(row, place.row)) ?? false
    case 'struct':
      // An Option has the keys of a struct tagged Some, so beside one neither is the better.
      return (
        (isPlainRecord(stored) || Option.isOption(stored)) &&
        Object.keys(stored).every(key => {
          const field = Object.hasOwn(place.fields, key) ? place.fields[key] : undefined
          if (field === undefined) return false
          const held: unknown = Reflect.get(stored, key)
          return held === undefined || declaresAll(held, field.place)
        })
      )
    case 'record':
      return (
        isPlainRecord(stored) &&
        Object.keys(stored).every(key => declaresAll(stored[key], place.value))
      )
    case 'unknown':
      return typeof stored !== 'object' || stored === null
    case 'union':
      return place.members.some(
        member => member.admits(stored) && declaresAll(stored, member.place),
      )
  }
}

/** What `stored` holds where no Schema says: each form is read by what it is. */
const undeclaredPlace = (stored: unknown): Place => {
  const unknown = Place.unknown()
  if (Option.isOption(stored)) return Place.option(unknown)
  if (stored instanceof Set || HashSet.isHashSet(stored)) return Place.set(unknown)
  if (logicalListOf(stored) !== undefined) return Place.array(unknown)
  return isPlainRecord(stored) ? Place.record(unknown) : Place.scalar()
}

/**
 * `stored` as it is held where no Schema says anything of it: only its text and its numbers are
 * in the form a term reads. A set, a `HashSet`, a keyed list, an `Option` and an `undefined` stay
 * what they are; no value drawn holds a set there, so what is inside one is not looked at (`docs/semantics.md`, "What a path reads").
 */
const heldAsIs = (stored: unknown): unknown => {
  if (typeof stored === 'string') return toWellFormedText(stored)
  if (Object.is(stored, -0)) return 0
  if (Array.isArray(stored)) return stored.map(heldAsIs)
  if (!isPlainRecord(stored)) return stored
  return Object.fromEntries(
    Object.entries(stored).map(([key, held]) => [toWellFormedText(key), heldAsIs(held)]),
  )
}

/** Whether the Schema of `place` takes any value: `Unknown`, or a union with one. */
const saysNothing = (place: Place): boolean =>
  place.kind === 'unknown' ||
  (place.kind === 'union' && place.members.some(member => saysNothing(member.place)))

// A nested union cannot project early and hide a conflicting outer declaration.
const alternativesOf = (member: UnionMemberPlace): ReadonlyArray<UnionMemberPlace> => {
  if (member.place.kind !== 'union') return [member]
  return member.place.members.flatMap(alternativesOf).map(inner => ({
    place: inner.place,
    admits: value => member.admits(value) && inner.admits(value),
  }))
}

const fieldOf = (place: Place, key: string): Place | undefined => {
  if (place.kind === 'record') return place.value
  if (place.kind === 'struct' && Object.hasOwn(place.fields, key)) return place.fields[key]!.place
  return undefined
}

// A required literal field with a distinct value on every variant excludes
// the other variants' fields, even when the admitted one leaves keys out.
const tagged = (members: ReadonlyArray<Place>): boolean => {
  const first = members[0]
  if (first?.kind !== 'struct' || members.length < 2) return false
  return Object.keys(first.fields).some(key => {
    const tags = new Set<string | number | boolean>()
    for (const member of members) {
      if (member.kind !== 'struct' || !Object.hasOwn(member.fields, key)) return false
      const field = member.fields[key]!
      if (field.optional || field.place.kind !== 'literal' || field.place.value === null)
        return false
      tags.add(field.place.value)
    }
    return tags.size === members.length
  })
}

/**
 * Computes the expected logical value of `stored` at its declared `place`,
 * purely from the specification table:
 * - sets convert every member first, then sort and deduplicate;
 * - Options unwrap to their inner logical value or `null`;
 * - structs materialize every declared field (`null` when absent), keeping
 *   intended plain `{ _tag: 'Some', value }` records distinct from `Option`s;
 * - keyed lists walk and convert every row;
 * - a part whose Schema says nothing of it stays as it is held (`heldAsIs`), and the same
 *   value read by itself (`as` is `'value'`) is converted by what it is;
 * - strings and record keys replace lone surrogates with U+FFFD;
 * - of a union's members that admit the value (a dictionary admits a set and
 *   cannot hold one, so it is no candidate for it), those that declare everything
 *   it holds go before those that admit it with more than they declare; the
 *   ones left must yield the same logical value, and two that disagree give
 *   `{ ok: false, reason: 'ambiguous' }`. Only then can other declarations
 *   supply a reading for a present key none of these members describes.
 */
export const expectedLogical = (
  stored: unknown,
  place: Place,
  as: 'value' | 'part' = 'value',
): OracleResult => {
  switch (place.kind) {
    case 'scalar': {
      if (stored === null || typeof stored === 'boolean') return { ok: true, value: stored }
      if (typeof stored === 'number') {
        if (!Number.isFinite(stored)) return { ok: false, reason: 'unsupported' }
        return { ok: true, value: Object.is(stored, -0) ? 0 : stored }
      }
      if (typeof stored === 'string') return { ok: true, value: toWellFormedText(stored) }
      if (
        stored instanceof Date ||
        stored instanceof RegExp ||
        BigDecimal.isBigDecimal(stored) ||
        DateTime.isDateTime(stored) ||
        Duration.isDuration(stored)
      )
        return { ok: true, value: stored }
      return { ok: false, reason: 'unsupported' }
    }
    case 'text': {
      if (typeof stored !== 'string') return { ok: false, reason: 'unsupported' }
      return { ok: true, value: toWellFormedText(stored) }
    }
    case 'literal': {
      if (stored !== place.value) return { ok: false, reason: 'unsupported' }
      return {
        ok: true,
        value: typeof stored === 'string' ? toWellFormedText(stored) : stored,
      }
    }
    case 'option': {
      if (!Option.isOption(stored)) return { ok: false, reason: 'unsupported' }
      if (Option.isNone(stored)) return { ok: true, value: null }
      return expectedLogical(stored.value, place.inner)
    }
    case 'set': {
      let rawItems: ReadonlyArray<unknown>
      if (stored instanceof Set) rawItems = [...stored]
      else if (HashSet.isHashSet(stored)) rawItems = [...stored]
      else return { ok: false, reason: 'unsupported' }
      const converted: Array<unknown> = []
      for (const item of rawItems) {
        const next = expectedLogical(item, place.element, 'part')
        if (!next.ok) return next
        converted.push(next.value)
      }
      return { ok: true, value: canonicalizeLogicalSet(converted) }
    }
    case 'array': {
      const items = logicalListOf(stored)
      if (items === undefined) return { ok: false, reason: 'unsupported' }
      const converted: Array<unknown> = []
      for (const item of items) {
        const next = expectedLogical(item, place.element, 'part')
        if (!next.ok) return next
        converted.push(next.value)
      }
      return { ok: true, value: converted }
    }
    case 'keyed': {
      const rows = logicalListOf(stored)
      if (rows === undefined) return { ok: false, reason: 'unsupported' }
      const converted: Array<unknown> = []
      for (const row of rows) {
        const next = expectedLogical(row, place.row, 'part')
        if (!next.ok) return next
        converted.push(next.value)
      }
      return { ok: true, value: converted }
    }
    case 'struct': {
      if (typeof stored !== 'object' || stored === null || Array.isArray(stored))
        return { ok: false, reason: 'unsupported' }
      const out: Record<string, unknown> = {}
      for (const [field, spec] of Object.entries(place.fields)) {
        const logicalKey = toWellFormedText(field)
        const present =
          Object.prototype.propertyIsEnumerable.call(stored, field) ||
          (Option.isOption(stored) && field in stored)
        if (!present) {
          if (spec.optional) {
            out[logicalKey] = null
            continue
          }
          return { ok: false, reason: 'unsupported' }
        }
        const raw: unknown = Reflect.get(stored, field)
        if (raw === undefined && spec.optional && !saysNothing(spec.place)) {
          out[logicalKey] = null
          continue
        }
        const next = expectedLogical(raw, spec.place, 'part')
        if (!next.ok) return next
        out[logicalKey] = next.value
      }
      return { ok: true, value: out }
    }
    case 'record': {
      if (!isPlainRecord(stored)) return { ok: false, reason: 'unsupported' }
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(stored)) {
        const logicalKey = toWellFormedText(key)
        const next = expectedLogical(stored[key], place.value, 'part')
        if (!next.ok) return next
        out[logicalKey] = next.value
      }
      return { ok: true, value: out }
    }
    case 'unknown':
      if (as === 'part' && !(typeof stored === 'number' && !Number.isFinite(stored)))
        return { ok: true, value: heldAsIs(stored) }
      // The one place whose Schema takes undefined itself.
      return stored === undefined
        ? { ok: true, value: null }
        : expectedLogical(stored, undeclaredPlace(stored))
    case 'union': {
      const alternatives = place.members.flatMap(alternativesOf)
      const taking = alternatives.filter(
        member => member.admits(stored) && mayHold(stored, member.place),
      )
      const declaring = taking.filter(member => declaresAll(stored, member.place))
      const admitted = declaring.length > 0 ? declaring : taking
      if (admitted.length === 0) return { ok: false, reason: 'unsupported' }
      let chosen: unknown
      let hasChosen = false
      for (const member of admitted) {
        const next = expectedLogical(stored, member.place, as)
        if (!next.ok) return next
        if (!hasChosen) {
          chosen = next.value
          hasChosen = true
        } else if (!oracleEqual(chosen, next.value)) {
          return { ok: false, reason: 'ambiguous' }
        }
      }
      if (declaring.length > 0 || !isPlainRecord(stored) || !isPlainRecord(chosen))
        return { ok: true, value: chosen }
      const members = alternatives.map(member => member.place)
      if (tagged(members)) return { ok: true, value: chosen }
      const fields = new Map(Object.entries(chosen))
      for (const key of Object.keys(stored)) {
        const name = toWellFormedText(key)
        if (Object.hasOwn(chosen, name)) continue
        for (const member of members) {
          const under = fieldOf(member, key)
          if (under === undefined) continue
          const part = expectedLogical(stored[key], under, 'part')
          if (!part.ok) return part
          if (fields.has(name) && !oracleEqual(fields.get(name), part.value))
            return { ok: false, reason: 'ambiguous' }
          fields.set(name, part.value)
        }
      }
      return { ok: true, value: Object.fromEntries(fields) }
    }
  }
}
