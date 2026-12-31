/**
 * What stood at a place before a write, and which absence a written `null`
 * stores there. The reference step (`writeHolds.ts`) and a page
 * (`loweredHold.ts`) both ask here, so this module imports no Effect.
 */
import { Absent } from './absent.js'
import type { AbsenceForms, AbsentWrite } from './absenceWrite.js'
import {
  append,
  dataOf,
  descriptorOf,
  hasOwn,
  isArray,
  joined,
  marks,
  ownKeys,
  put,
  same,
  seen,
  type Seen,
} from './platform.js'

/** A term may lose its index. A place requires the declared index. */
export type HoldPhase = 'term' | 'place'

declare const heldThere: unique symbol

/** A value a place held, `undefined` and `null` among them: made by `heldBefore` alone. */
interface HeldBefore {
  readonly [heldThere]: true
}

/** The record stood there, and it held no such key. */
export const KeyLeftOut = Absent

/** No record or list held the place: a record built anew, an element a list did not hold. */
export const NothingStood: unique symbol = /*#__PURE__*/ Symbol('metakit/NothingStood') // local: a registered symbol can come out of decoded data

/**
 * What stood at a place before a write. One value, whose type takes no bare
 * `undefined`: a held `undefined` and a place that held nothing store
 * different absences.
 */
export type Before = HeldBefore | typeof KeyLeftOut | typeof NothingStood

/** `value`, which the place holds; `KeyLeftOut` where a reader of a slot gave that mark. */
export const heldBefore = (value: unknown): Before => value as Before // cast: the one maker of `HeldBefore`, which is any value a place held

// A speculative hold must not invoke accessors ahead of an earlier field's refusal.
const dataOnly = (root: object): boolean => {
  const pending = [root]
  const visited = marks()
  for (let at = 0; at < pending.length; at++) {
    const item = pending[at]!
    if (visited.has(item)) continue
    visited.add(item)
    const keys = ownKeys(item)
    for (let i = 0; i < keys.length; i++) {
      const descriptor = descriptorOf(item, keys[i]!)
      if (descriptor === undefined || !hasOwn(descriptor, 'value')) return false
      const value: unknown = descriptor.value
      if (value !== null && typeof value === 'object') append(pending, value)
    }
  }
  return true
}

/**
 * Probe the key the row will store. A nested record can lose excess fields in
 * the row writer. Only project selected data through that same writer, leaving
 * refusal and the order of field reads to the full hold.
 */
export const projectKeyFields =
  (fields: ReadonlyArray<string>) =>
  (row: object, hold: (fields: object) => unknown): object | undefined => {
    let nested = false
    for (let at = 0; at < fields.length; at++) {
      const value = dataOf(row, fields[at]!)
      if (value === undefined || value === null) return undefined
      if (typeof value === 'object') nested = true
    }
    if (!nested) return row
    const selection = {}
    for (let at = 0; at < fields.length; at++) {
      const field = fields[at]!
      put(selection, field, dataOf(row, field))
    }
    if (!dataOnly(selection)) return undefined
    const held = hold(selection)
    return held !== null && typeof held === 'object' ? held : undefined
  }

/** The value that stood there, or undefined where none did. */
export const valueBefore = (before: Before): unknown =>
  before === KeyLeftOut || before === NothingStood ? undefined : before

/** What stood at `key` of `record`, where one stood. */
export const fieldBefore = (
  record: Readonly<Record<PropertyKey, unknown>> | undefined,
  key: PropertyKey,
): Before =>
  record === undefined ? NothingStood : hasOwn(record, key) ? heldBefore(record[key]) : KeyLeftOut

/**
 * What stood for each element of a list or set written over one that held
 * `earlier`: an element it held, the very one, stood wherever it now stands;
 * for any other nothing stood. An index names no element, since a removed one
 * moves every one after it.
 */
export const elementsBefore = (
  earlier: ArrayLike<unknown> | undefined,
): ((element: unknown, at: number) => Before) => {
  let held: Seen | undefined
  return (element, at) => {
    if (earlier === undefined) return NothingStood
    if (at < earlier.length && same(earlier[at], element)) return heldBefore(element)
    if (held === undefined) {
      held = seen()
      for (let each = 0; each < earlier.length; each++) held.add(earlier[each])
    }
    return held.has(element) ? heldBefore(element) : NothingStood
  }
}

/** Compare with the actual destination before a patch substitutes its own result. */
export const unchangedList = (value: unknown, previous: unknown): boolean =>
  value === previous && isArray(value)

/** A patch held against itself supplies no evidence about which rows it left alone. */
export const untouchedRow = (
  rows: ReadonlyArray<unknown>,
  earlier: ReadonlyArray<unknown> | undefined,
  item: unknown,
  stood: Before,
): boolean => rows !== earlier && stood !== NothingStood && same(valueBefore(stood), item)

/** Why a `null` is not stored at an `Option` of a value that may itself be absent: it reads as null whichever was held. */
export const unsaidDetail =
  'the place written is an Option of a value that may be absent, and a null does not say which of the two is meant; write the whole value that holds it, from the state or from an input declared by the same Schema'

/** The site such a refusal names: a step tells it from a `null` that a place without absence is given, which is `Invalid`. */
export const unsaidSite = 'write of null'

/** The site of a step's such refusal, which names the place too: a history keeps a refusal's site, and none of its words. */
export const unsaidSiteAt = (target: ReadonlyArray<string>): string =>
  unsaidSite + ' to "' + joined(target, '.') + '"'

/** `detail`, such a refusal's words, with the place the write went to. */
export const unsaidAt = (target: ReadonlyArray<string>, detail: string): string =>
  '"' + joined(target, '.') + '": ' + detail

/**
 * The absence a write of `null` stores over `before`: the form that stood
 * there where the Schema `admits` it, else what `write` says a place of that
 * Schema stores (`docs/semantics.md`, "No value"). A `none` is the one that
 * stood there, where `isNone` says one did.
 */
export const absenceOver = (
  before: Before,
  write: AbsentWrite,
  admits: (form: keyof AbsenceForms) => boolean,
  isNone: (value: unknown) => boolean,
): AbsentWrite => {
  if (before === NothingStood || write === 'unsaid') return write
  if (before === KeyLeftOut) return admits('omitted') ? 'omit' : write
  const held: unknown = before
  if (held === undefined) return admits('undefined') ? 'undefined' : write
  if (held === null) return admits('null') ? 'null' : write
  return admits('none') && isNone(held) ? 'none' : write
}
