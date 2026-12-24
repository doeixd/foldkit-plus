/**
 * What every part of a lowered step's runtime (`@doeixd/metakit/lowered`)
 * shares: the reasons and outcomes it gives (its refusal is
 * `loweredRefusal.ts`'s), text and
 * equality as every reader compares them, a read of the state, and a
 * condition's branch. It imports `platform.ts`, whose functions it calls
 * as they were when MetaKit loaded, and the one answer to whether text is
 * portable (`portable.ts`) and the marker of a key left out (`absent.ts`),
 * which evaluation reads too.
 */
import { Absent } from './absent.js'
import { equalMethod } from './effectValue.js'
import { optionOf } from './loweredOption.js'
import type { OwnShape, PlainOption } from './plainOption.js'
import { wellFormed } from './portable.js'
import { termText } from './termText.js'
import { requireWhole, ill, isRefusal, Refusal } from './loweredRefusal.js'
import { isTable, listAt, tableRows } from './loweredTable.js'
import {
  append,
  apply,
  asJson,
  asText,
  dateTime,
  hasOwn,
  isArray,
  isPlainObject as isPlain,
  map,
  marks,
  matches,
  ownNames,
  protoOf,
  put,
  regExpText,
  same as objectIs,
  setItems,
  setProto,
  type Marks,
} from './platform.js'
import type { CheckingStage } from './writeStepOrder.js'

let blockedBrand!: (value: unknown) => value is Blocked // state: the brand check, set once by the class's static block

/** A write the state cannot take, thrown by `put` and caught by the step. */
export class Blocked {
  // Its brand, as `Refusal`'s.
  readonly #brand = true

  constructor(
    readonly target: ReadonlyArray<string>,
    readonly detail: string,
  ) {}

  static {
    blockedBrand = (value: unknown): value is Blocked =>
      typeof value === 'object' && value !== null && #brand in value
  }
}

/** Whether `value` is a `Blocked` this copy threw: by its private brand, never `instanceof`. */
export const isBlocked = (value: unknown): value is Blocked => blockedBrand(value)

/** The reason a lowered step could not run, as `Transition.step`'s `Refused` gives it, in plain data. */
export type Why =
  | { readonly _tag: 'Input' }
  | { readonly _tag: 'Supplied' }
  | { readonly _tag: 'State'; readonly at: ReadonlyArray<Segment> }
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
      readonly stage: CheckingStage
      readonly at: ReadonlyArray<Segment>
      readonly kind: string
    }
  | {
      readonly _tag: 'Unavailable'
      readonly stage: CheckingStage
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

// A field a step left out, which a patch then deletes: the one marker, under the name printed steps call it by.
export { Absent as ABSENT }

export const MAX = Number.MAX_SAFE_INTEGER

export { isPlain }

/** The value as JSON, or as text, for a refusal's words. */
export const shown = (value: unknown): string => {
  try {
    const json = asJson(value)
    if (json !== undefined) return json
  } catch {
    // A bigint or a cycle has no JSON.
  }
  try {
    return asText(value) || '<unprintable value>'
  } catch {
    return '<unprintable value>'
  }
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

const isSet = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && protoOf(value) === setProto

export const isSetObject = (value: object): boolean => protoOf(value) === setProto

export { tableRows }

/** How a set is read (`loweredSets.ts`), which a printed step hands its readers where a value may hold one. */
export interface SetsRead {
  /** The set's canonical list. */
  readonly list: (set: object) => ReadonlyArray<unknown>
  /** Whether `value`, looked at no deeper, may be a member. */
  readonly isOrdered: (value: unknown) => boolean
  /** Whether the set, or one in it, holds one value twice with different related rows, and so has no one list. */
  readonly apart: (set: object) => boolean
  /** What is said of such a set. */
  readonly membersApart: string
  /** What is said of a set that holds a member with no order. */
  readonly unordered: string
}

/** What a reader handed no `sets` says of a set: the step was printed for a Schema that admits none. */
export const UNDECLARED_SET = 'a set where its Schema admits none'

const listOfSet = (set: object, sets: SetsRead | undefined): ReadonlyArray<unknown> => {
  if (sets === undefined) throw new Refusal('unsupported', 'path', UNDECLARED_SET)
  return sets.list(set)
}

/**
 * Two values as equality compares them: the Effect-free mirror of the one
 * kernel, `nodeText.same`, held to it by `test/equality-kernel.test.ts`.
 * Text as a database holds it, zero by value, a set as its canonical list
 * and a table as its rows, an Option in either form by what it holds, lists
 * by element, plain records by their own enumerable keys, a `Date` by its
 * time, a pattern by its text and an Effect data type by its own `Equal`;
 * any other object only to itself.
 */
export const same = (left: unknown, right: unknown, sets?: SetsRead): boolean => {
  const a = isSet(left) ? listOfSet(left, sets) : (tableRows(left) ?? left)
  const b = isSet(right) ? listOfSet(right, sets) : (tableRows(right) ?? right)
  if (typeof a === 'string' && typeof b === 'string')
    return a === b || wellFormed(a) === wellFormed(b)
  if (objectIs(a, b) || (a === 0 && b === 0)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const optionA = optionOf(a)
  const optionB = optionOf(b)
  if (optionA !== undefined || optionB !== undefined) {
    if (optionA?.read === 'some' && optionB?.read === 'some')
      return same(optionA.held, optionB.held, sets)
    return optionA?.read === 'none' && optionB?.read === 'none'
  }
  if (isArray(a)) {
    if (!isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) if (!same(a[index], b[index], sets)) return false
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
    return leftEq !== undefined && rightEq !== undefined && apply(leftEq, a, [b]) === true
  if (!isPlain(a) || !isPlain(b)) return false
  const keys = ownNames(a)
  if (keys.length !== ownNames(b).length) return false
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (
      !hasOwn(b, key) ||
      !same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], sets)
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
    requireWhole(from, 'path')
    return listAt(from, +key) ?? null
  }
  return hasOwn(from, key) ? (from as Record<string, unknown>)[key] : null
}

/** Whether `value` is an Option in a form a page may hold it in (`loweredOption.optionOf`). */
export const isOption = (value: unknown): boolean => optionOf(value) !== undefined

/** `value` held as a page's plain Option: null and undefined as a `None`. */
export const toOption = (value: unknown): PlainOption =>
  value === null || value === undefined ? { _tag: 'None' } : { _tag: 'Some', value }

/** A read's value as evaluation gives it: absent is null, -0 is 0, text is well formed, and a Set is its canonical sorted array, which a page handed no `sets` refuses. */
export const read = (value: unknown, sets?: SetsRead): unknown => {
  if (value === undefined) return null
  if (value === 0) return 0
  if (typeof value === 'string') return wellFormed(value)
  return isSet(value) ? listOfSet(value, sets) : value
}

const rejectText = (detail: string): never => {
  throw new Refusal('unsupported', 'path', detail)
}

/** Opened terminal value. Normalize keys before a set orders or deduplicates its members. */
export const readTerm = (value: unknown, sets?: SetsRead, shape?: OwnShape): unknown => {
  if (typeof value !== 'object' || value === null) return read(value, sets)
  return read(termText(value, rejectText, shape), sets)
}

// Choosing --------------------------------------------------------------

/** A condition's branch: true or false, null for null, and the refusal of anything else. */
export const branch = (cond: unknown): boolean | null => {
  if (cond === true || cond === false || cond === null) return cond
  throw ill('if', 'a boolean', cond)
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
