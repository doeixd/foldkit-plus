/**
 * What every part of a lowered step's runtime (`@doeixd/metakit/lowered`)
 * shares: the refusal it throws, the reasons and outcomes it gives, text and
 * equality as every reader compares them, a read of the state, and a
 * condition's branch. It imports only `platform.ts`, whose functions it calls
 * as they were when MetaKit loaded.
 */
import { effectOption, optionOf, type OptionRead, type PlainOption } from './loweredOption.js'
import { isTable, readerOf } from './loweredTable.js'
import {
  append,
  apply,
  asJson,
  asText,
  codePointAt,
  dateTime,
  freeze,
  hasOwn,
  isArray,
  map,
  marks,
  type Marks,
  matches,
  min,
  objectProto,
  ownNames,
  protoOf,
  regExpText,
  same as objectIs,
  setItems,
  setProto,
  sort,
} from './platform.js'

let refused!: (value: unknown) => value is Refusal // state: the brand check, set once by the class's static block

/** Evaluation declined to answer: thrown by an operator and caught by the step, which says why it could not run. */
export class Refusal {
  // Its brand: a private field only this class's constructor gives, read by `#brand in`, which no
  // `Symbol.hasInstance`, prototype or proxy can answer for.
  readonly #brand = true

  constructor(
    readonly reason: string,
    readonly at: string,
    readonly detail: string,
    /** Where a row machine's own step refused (`Machine.each`): the step answers with this. */
    readonly cause?: Why,
  ) {}

  static {
    refused = (value: unknown): value is Refusal =>
      typeof value === 'object' && value !== null && #brand in value
  }
}

// A caller reaches the class as a refusal's `constructor`: nothing it holds may change.
freeze(Refusal) // at load
freeze(Refusal.prototype) // at load

/** Whether `value` is a refusal this class made: by its private brand, never `instanceof`. */
export const isRefusal = (value: unknown): value is Refusal => refused(value)

/** A write the state cannot take, thrown by `put` and caught by the step. */
export class Blocked {
  constructor(
    readonly target: ReadonlyArray<string>,
    readonly detail: string,
  ) {}
}

/** The reason a lowered step could not run, as `Transition.step`'s `Refused` gives it, in plain data. */
export type Why =
  | { readonly _tag: 'Input' }
  | { readonly _tag: 'Supplied' }
  | { readonly _tag: 'UnknownMessage'; readonly tag: string }
  | { readonly _tag: 'Guard'; readonly answer: false | null }
  | { readonly _tag: 'GuardRefused'; readonly refusal: Refusal }
  | { readonly _tag: 'Evaluation'; readonly refusal: Refusal }
  | {
      readonly _tag: 'Unwritable'
      readonly target: ReadonlyArray<string>
      readonly detail: string
    }
  | { readonly _tag: 'Invalid'; readonly origin: Origin; readonly at: ReadonlyArray<Segment> }
  | {
      readonly _tag: 'Unreadable'
      readonly stage: 'Input' | 'Supplied' | 'State' | 'Written'
      readonly at: ReadonlyArray<Segment>
      readonly kind: string
    }
  | {
      readonly _tag: 'Unavailable'
      readonly stage: 'Input' | 'Supplied' | 'State' | 'Written'
      readonly at: ReadonlyArray<Segment>
    }
/** A step into a stored value, as `Path.Segment` gives it, in plain data. */
export type Segment =
  | { readonly _tag: 'Field'; readonly name: string | symbol }
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: unknown }

/** What made a place owe a failed check, as `Transition.Origin` gives it, in plain data. */
export type Origin =
  | { readonly _tag: 'Write'; readonly target: ReadonlyArray<string> }
  | { readonly _tag: 'Selection'; readonly place: ReadonlyArray<Segment> }

/**
 * What a lowered step gives: the next state, the records it emitted and the
 * targets of the writes that changed the state, in order; or why it could not
 * run. The state is the copy the step's checks made of what its writes left;
 * a step that changes nothing gives the state it was given where that is a
 * state a step gave, whose parts can never change.
 */
export type Outcome<State, Emit> =
  | {
      readonly ok: true
      readonly state: State
      readonly emitted: ReadonlyArray<Emit>
      readonly writes: ReadonlyArray<ReadonlyArray<string>>
    }
  | { readonly ok: false; readonly why: Why }

/** A field a row machine's step left out, which a patch then deletes. */
export const ABSENT: unique symbol = Symbol.for('metakit/Absent')

export const MAX = Number.MAX_SAFE_INTEGER

const kind = (value: unknown): string => (isArray(value) ? 'an array' : typeof value)

/** The refusal of an operand that is not of the operator's type. */
export const ill = (at: string, expected: string, value: unknown): Refusal =>
  new Refusal('ill-typed', at, `expected ${expected}, got ${kind(value)}`)

export const unportable = (at: string): Refusal =>
  new Refusal('unportable', at, 'text holding a NUL character, which Postgres cannot store')

export const unordered = (at: string): Refusal =>
  new Refusal('non-finite', at, 'NaN has no order and no equal')

export const isPlain = (value: object): boolean => {
  const proto: unknown = protoOf(value)
  return proto === objectProto || proto === null
}

/** `text` as a database holds it: each lone surrogate as U+FFFD. */
export const wellFormed = (text: string): string => {
  // Most text holds no surrogate: it is given back as it is, and built again only where one is found.
  let surrogate = false
  for (let at = 0; at < text.length && !surrogate; at++)
    surrogate = isHigh(text[at]) || isLow(text[at])
  if (!surrogate) return text
  let out = ''
  for (let at = 0; at < text.length; at++) {
    const unit = text[at]!
    if (isHigh(unit) && isLow(text[at + 1])) {
      out += unit + text[at + 1]!
      at++
    } else out += isHigh(unit) || isLow(unit) ? '�' : unit
  }
  return out
}

// Text is read by code unit, each a text of one unit compared as such: no string method runs.
const isHigh = (unit: string | undefined): boolean =>
  unit !== undefined && unit >= '\uD800' && unit <= '\uDBFF'
const isLow = (unit: string | undefined): boolean =>
  unit !== undefined && unit >= '\uDC00' && unit <= '\uDFFF'

/** Whether `text` holds a NUL character. */
const hasNul = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (text[at] === '\u0000') return true
  return false
}

/** The value as JSON, or as text, for a refusal's words. */
export const shown = (value: unknown): string => {
  try {
    const json = asJson(value)
    if (json !== undefined) return json
  } catch {
    // A bigint or a cycle has no JSON.
  }
  return asText(value) || '<unprintable value>'
}

/** A path's segments as a refusal names them. */
export const format = (segments: ReadonlyArray<string>): string => {
  if (segments.length === 0) return '$'
  let out = ''
  for (let at = 0; at < segments.length; at++) {
    if (at > 0) out += '.'
    const segment = segments[at]!
    if (segment === '$') out += '\\$'
    else
      for (let unit = 0; unit < segment.length; unit++) {
        const char = segment[unit]!
        out += char === '\\' || char === '.' ? '\\' + char : char
      }
  }
  return out
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const EFFECT_EQUAL = '~effect/Equal'

const isSet = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && protoOf(value) === setProto

const isSetObject = (value: object): boolean => protoOf(value) === setProto

const tableRows = (value: unknown): ReadonlyArray<unknown> | undefined => {
  if (!isTable(value)) return undefined
  const reader = readerOf(value)
  if (reader !== undefined) return reader.rows(value)
  const toArray = (value as { readonly toArray?: unknown }).toArray
  return typeof toArray === 'function'
    ? // cast: a keyed table's `toArray` returns its rows
      (apply(toArray, value, []) as ReadonlyArray<unknown>)
    : undefined
}

const equalMethod = (value: object): ((other: unknown) => boolean) | undefined => {
  const fn = (value as Readonly<Record<string, unknown>>)[EFFECT_EQUAL]
  return typeof fn === 'function' ? (fn as (other: unknown) => boolean) : undefined
}

const cmpLen = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)

const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = codePointAt(a, i)
    const y = codePointAt(b, j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

const canonicalRank = (value: unknown): number => {
  if (value === null) return 0
  const t = typeof value
  if (t === 'boolean') return 1
  if (t === 'number') return 2
  if (t === 'string') return 3
  if (isArray(value)) return 4
  if (t === 'object' && isPlain(value as object)) return 5
  if (dateTime(value) !== undefined) return 6
  return 7
}

const compareCanonical = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  const diff = canonicalRank(a) - canonicalRank(b)
  if (diff !== 0) return diff
  if (a === null) return 0
  if (typeof a === 'boolean') return a ? 1 : -1
  if (typeof a === 'number') {
    if (objectIs(a, NaN)) return objectIs(b, NaN) ? 0 : 1
    if (objectIs(b, NaN)) return -1
    return a < (b as number) ? -1 : 1
  }
  if (typeof a === 'string') return byCodePoint(a, b as string)
  const ta = dateTime(a)
  if (ta !== undefined) return compareCanonical(ta, dateTime(b)!)
  if (isArray(a) && isArray(b)) {
    const len = min(a.length, b.length)
    for (let i = 0; i < len; i++) {
      const cmp = compareCanonical(a[i], b[i])
      if (cmp !== 0) return cmp
    }
    return cmpLen(a.length, b.length)
  }
  if (typeof a === 'object' && typeof b === 'object' && isPlain(a!) && isPlain(b!)) {
    const ka = sort(ownNames(a!), byCodePoint)
    const kb = sort(ownNames(b!), byCodePoint)
    const len = min(ka.length, kb.length)
    for (let i = 0; i < len; i++) {
      const kCmp = byCodePoint(ka[i]!, kb[i]!)
      if (kCmp !== 0) return kCmp
      const vCmp = compareCanonical(
        (a as Record<string, unknown>)[ka[i]!],
        (b as Record<string, unknown>)[kb[i]!],
      )
      if (vCmp !== 0) return vCmp
    }
    return cmpLen(ka.length, kb.length)
  }
  return 0
}

const normalizeCanonical = (value: unknown, seen: Marks): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === 0) return 0
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  if (isSetObject(value)) return canonicalSet(value, seen)
  const rows = tableRows(value)
  if (rows !== undefined) {
    seen.add(value)
    const out = map(rows, row => normalizeCanonical(row, seen))
    seen.delete(value)
    return out
  }
  if (isArray(value)) {
    seen.add(value)
    const out = map(value, item => normalizeCanonical(item, seen))
    seen.delete(value)
    return out
  }
  if (!isPlain(value)) return value
  seen.add(value)
  const out: Record<string, unknown> = {}
  const keys = ownNames(value)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!
    out[k] = normalizeCanonical((value as Record<string, unknown>)[k], seen)
  }
  seen.delete(value)
  return out
}

const canonicalSet = (set: object, seen: Marks = marks()): ReadonlyArray<unknown> => {
  seen.add(set)
  const raw = setItems(set)
  const items: Array<unknown> = []
  for (let i = 0; i < raw.length; i++) append(items, normalizeCanonical(raw[i], seen))
  seen.delete(set)
  if (items.length <= 1) return items
  sort(items, compareCanonical)
  const out: Array<unknown> = [items[0]!]
  for (let i = 1; i < items.length; i++) {
    const item = items[i]!
    let duplicate = false
    for (let j = out.length - 1; j >= 0 && compareCanonical(item, out[j]) === 0; j--) {
      if (same(item, out[j])) {
        duplicate = true
        break
      }
    }
    if (!duplicate) append(out, item)
  }
  return out
}

/** The refusal of an Option whose tag or held value is an accessor, which no reader runs. */
const accessorRefusal = (at: string): Refusal =>
  new Refusal(
    'unsupported',
    at,
    'an Option whose tag or value is an accessor, which no reader runs',
  )

/** What `option` holds as a read gives it: null for a `None`; refused where reading it would run an accessor. */
export const heldOf = (at: string, option: OptionRead): unknown => {
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      throw accessorRefusal(at)
  }
}

/** The refusal a text operator gives `value`: text holding a NUL, at any depth of arrays, sets, keyed tables, plain records and Effect Options. */
export const nulRefusal = (
  at: string,
  value: unknown,
  seen: Marks = marks(),
): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined
  seen.add(value)
  const option = effectOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return nulRefusal(at, option.held, seen)
      case 'accessor':
        return accessorRefusal(at)
    }
  }
  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = nulRefusal(at, items[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const refused = nulRefusal(at, value[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value)) return undefined
  const keys = ownNames(value)
  for (let each = 0; each < keys.length; each++) {
    const refused = nulRefusal(at, (value as Record<string, unknown>)[keys[each]!], seen)
    if (refused !== undefined) return refused
  }
  return undefined
}

/** The refusal equality gives `value`: text holding a NUL or NaN, at any depth. */
export const equalityRefusal = (
  at: string,
  value: unknown,
  seen: Marks = marks(),
): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') return objectIs(value, NaN) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined
  seen.add(value)
  const option = effectOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return equalityRefusal(at, option.held, seen)
      case 'accessor':
        return accessorRefusal(at)
    }
  }
  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = equalityRefusal(at, items[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const refused = equalityRefusal(at, value[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value)) return undefined
  const keys = ownNames(value)
  for (let each = 0; each < keys.length; each++) {
    const refused = equalityRefusal(at, (value as Record<string, unknown>)[keys[each]!], seen)
    if (refused !== undefined) return refused
  }
  return undefined
}

/** A key as a keyed list compares it, or the refusal of one no row may hold; null for null. */
export const keyFrom = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return null
  const refused = equalityRefusal('keyed', raw)
  if (refused !== undefined) return refused
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return ill('keyed', 'a scalar key', raw)
}

/** The key `row` holds at its own `field`, as a keyed table keys it, or the refusal of one no row may hold. */
export const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    row !== null && typeof row === 'object' && hasOwn(row, field)
      ? (row as Record<string, unknown>)[field]
      : undefined,
  )

export const screenEquality = (at: string, values: ReadonlyArray<unknown>): void => {
  for (let index = 0; index < values.length; index++) {
    const refused = equalityRefusal(at, values[index])
    if (refused !== undefined) throw refused
  }
}

/** Two values as equality compares them: text by character, zero by value, sets/tables/records/arrays and Effect `Equal` values structurally. */
export const same = (left: unknown, right: unknown): boolean => {
  const a = isSet(left) ? canonicalSet(left) : (tableRows(left) ?? left)
  const b = isSet(right) ? canonicalSet(right) : (tableRows(right) ?? right)
  if (typeof a === 'string' && typeof b === 'string')
    return a === b || wellFormed(a) === wellFormed(b)
  if (objectIs(a, b) || (a === 0 && b === 0)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (isArray(a)) {
    if (!isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) if (!same(a[index], b[index])) return false
    return true
  }
  if (isArray(b)) return false
  const leftTime = dateTime(a)
  const rightTime = dateTime(b)
  if (leftTime !== undefined || rightTime !== undefined)
    return leftTime !== undefined && rightTime !== undefined && objectIs(leftTime, rightTime)
  const leftRe = regExpText(a)
  const rightRe = regExpText(b)
  if (leftRe !== undefined || rightRe !== undefined)
    return leftRe !== undefined && rightRe !== undefined && leftRe === rightRe
  const leftEq = equalMethod(a)
  const rightEq = equalMethod(b)
  if (leftEq !== undefined || rightEq !== undefined)
    return leftEq !== undefined && rightEq !== undefined && !!apply(leftEq, a, [b])
  if (!isPlain(a) || !isPlain(b)) return false
  const keys = ownNames(a)
  if (keys.length !== ownNames(b).length) return false
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (
      !hasOwn(b, key) ||
      !same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    )
      return false
  }
  return true
}

/** Whether `test` holds of every element of `list`, a hole read as undefined, as `Schema.is` reads it. */
export const all = (list: ReadonlyArray<unknown>, test: (element: unknown) => boolean): boolean => {
  for (let index = 0; index < list.length; index++) if (!test(list[index])) return false
  return true
}

// Reading ---------------------------------------------------------------

/** The value of `from` at `key`, or null where it holds none: one segment of a read. */
export const at = (from: unknown, key: string): unknown => {
  if (from === null || typeof from !== 'object') return null
  if (isTable(from)) {
    if (!matches(ARRAY_INDEX, key)) return null
    const rows = tableRows(from)
    if (rows === undefined) return null
    const index = +key
    return index < rows.length && rows[index] !== undefined ? rows[index] : null
  }
  return hasOwn(from, key) ? (from as Record<string, unknown>)[key] : null
}

/** Whether `value` is an Option in a form a page may hold it in (`loweredOption.optionOf`). */
export const isOption = (value: unknown): boolean => optionOf(value) !== undefined

/** One read at a place whose Schema declares an Option: what the Option holds, null for a `None`; any other value as it is. */
export const unwrapOption = (value: unknown): unknown => {
  const option = optionOf(value)
  return option === undefined ? value : heldOf('path', option)
}

/** `value` held as a page's plain Option: null and undefined as a `None`. */
export const toOption = (value: unknown): PlainOption =>
  value === null || value === undefined ? { _tag: 'None' } : { _tag: 'Some', value }

/** What a write of `value` stores where `held` is: `held` itself where it is an Option already holding `value`, `value` as an Option where `held` is one, and `value` otherwise. */
export const optionSet = (held: unknown, value: unknown): unknown => {
  const option = optionOf(held)
  if (option === undefined) return value
  return objectIs(heldOf('path', option), value) ? held : toOption(value)
}

/** A read's value as evaluation gives it: absent is null, -0 is 0, and a Set is its canonical sorted array. */
export const read = (value: unknown): unknown =>
  value === undefined ? null : value === 0 ? 0 : isSet(value) ? canonicalSet(value) : value

// Choosing --------------------------------------------------------------

/** A condition's branch: true or false, null for null, and the refusal of anything else. */
export const branch = (cond: unknown): boolean | null => {
  if (cond === true || cond === false || cond === null) return cond
  throw ill('if', 'a boolean', cond)
}

/** A `Match`'s subject as its cases name values: text made well formed; refused where it holds a NUL. */
export const subject = (target: unknown): unknown => {
  const refused = nulRefusal('match', target)
  if (refused !== undefined) throw refused
  return typeof target === 'string' ? wellFormed(target) : target
}

/** What a `Match` with no fallback gives a subject no case names: null for null, refused otherwise. */
export const unmatched = (target: unknown): null => {
  if (target === null) return null
  throw new Refusal('unmatched', 'match', `no case names ${shown(target)}`)
}

/** Whether a thrown value is a refusal a quantifier may pass over. */
export const refusalOf = (error: unknown): Refusal => {
  if (isRefusal(error)) return error
  throw error
}

/** What a lowered expression gives: its value, or the refusal evaluation gives. */
export type Answer<A> =
  | { readonly ok: true; readonly value: A | null }
  | { readonly ok: false; readonly refusal: Refusal }
