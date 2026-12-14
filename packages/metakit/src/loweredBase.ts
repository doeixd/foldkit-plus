/**
 * What every part of a lowered step's runtime (`@doeixd/metakit/lowered`)
 * shares: the refusal it throws, the reasons and outcomes it gives, text and
 * equality as every reader compares them, a read of the state, and a
 * condition's branch. It imports only `platform.ts`, whose functions it calls
 * as they were when MetaKit loaded.
 */
import {
  asJson,
  asText,
  freeze,
  hasOwn,
  isArray,
  marks,
  type Marks,
  objectProto,
  ownNames,
  protoOf,
  same as objectIs,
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
      readonly stage: 'Input' | 'Supplied' | 'Written'
      readonly at: ReadonlyArray<Segment>
      readonly kind: string
    }
  | {
      readonly _tag: 'Unavailable'
      readonly stage: 'Input' | 'Supplied' | 'Written'
      readonly at: ReadonlyArray<Segment>
    }
  | { readonly _tag: 'PlatformChanged'; readonly name: string }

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

/** Whether `value` holds text with a NUL, at any depth of arrays and plain records. */
export const holdsNul = (value: unknown, seen: Marks = marks()): boolean => {
  if (typeof value === 'string') return hasNul(value)
  if (value === null || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) if (holdsNul(value[index], seen)) return true
    return false
  }
  if (!isPlain(value)) return false
  const keys = ownNames(value)
  for (let at = 0; at < keys.length; at++)
    if (holdsNul((value as Record<string, unknown>)[keys[at]!], seen)) return true
  return false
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

/** Two values as equality compares them: text by character, zero by value, records and arrays by their parts. */
export const same = (left: unknown, right: unknown): boolean => {
  if (typeof left === 'string' && typeof right === 'string')
    return left === right || wellFormed(left) === wellFormed(right)
  if (objectIs(left, right) || (left === 0 && right === 0)) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return false
  if (isArray(left)) {
    if (!isArray(right) || left.length !== right.length) return false
    for (let index = 0; index < left.length; index++)
      if (!same(left[index], right[index])) return false
    return true
  }
  if (isArray(right) || !isPlain(left) || !isPlain(right)) return false
  const keys = ownNames(left)
  if (keys.length !== ownNames(right).length) return false
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (
      !hasOwn(right, key) ||
      !same((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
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
export const at = (from: unknown, key: string): unknown =>
  from !== null && typeof from === 'object' && hasOwn(from, key)
    ? (from as Record<string, unknown>)[key]
    : null

/** A read's value as evaluation gives it: absent is null, and -0 is 0. */
export const read = (value: unknown): unknown =>
  value === undefined ? null : value === 0 ? 0 : value

// Choosing --------------------------------------------------------------

/** A condition's branch: true or false, null for null, and the refusal of anything else. */
export const branch = (cond: unknown): boolean | null => {
  if (cond === true || cond === false || cond === null) return cond
  throw ill('if', 'a boolean', cond)
}

/** A `Match`'s subject as its cases name values: text made well formed; refused where it holds a NUL. */
export const subject = (target: unknown): unknown => {
  if (holdsNul(target)) throw unportable('match')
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
