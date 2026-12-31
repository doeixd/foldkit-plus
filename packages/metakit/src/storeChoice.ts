/**
 * Which alternative of a union a written value is stored as, where the value's
 * own shape does not say it: the one whose stored form the place reads as the
 * value written. The read decides, so a write can store nothing that is read as
 * another value, and nothing a read could not tell apart. It imports nothing of
 * Effect: a step and a page each hand it their own reader (`writeHoldsChoice.ts`,
 * `loweredChoice.ts`).
 */
import { entryOf, type Guided } from './logicalGuide.js'
import { supplemental } from './unionProjection.js'
import {
  append,
  find,
  ownKeys,
  descriptorOf,
  every,
  hasOwn,
  isArray,
  isPlainObject,
  map,
  ownNames,
  put,
  some,
} from './platform.js'
import { keptOfMade, made } from './stateCopyMarks.js'

/** What a write stores for an object given at the place of a union. */
export type StoreChosen = (value: object, store: (at: number) => unknown) => unknown

/** One alternative: whether a value is of it, and whether it takes any value. */
export interface Alternative {
  readonly admits: (value: unknown) => boolean
  readonly any: boolean
}

interface ChoiceReads {
  /** Evidence for the candidate just read. Without it a projection cannot be checked. */
  readonly guide: () => Guided | undefined
  /** The value written, as a value of a term. */
  readonly meant: (value: object) => unknown
  /** What the place reads a stored value as. */
  readonly read: (stored: unknown) => unknown
  readonly isRefusal: (value: unknown) => boolean
  readonly same: (left: unknown, right: unknown) => boolean
  /** Refuses a value two alternatives would each store a different part of. */
  readonly apart: () => unknown
}

/** A plain value without the fields that hold nothing: a held record may leave out what a read gives as null. */
const withoutNulls = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  if (isArray(value)) return map(value, withoutNulls)
  const out = {}
  const keys = ownNames(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const held = descriptorOf(value, key)?.value
    if (held !== null && held !== undefined) put(out, key, withoutNulls(held))
  }
  return out
}

/** Whether `read` is `meant`, with null for each field `meant` leaves out. */
const isReadOf = (read: unknown, meant: unknown, same: ChoiceReads['same']): boolean => {
  if (isArray(read) && isArray(meant))
    return (
      read.length === meant.length && every(read, (each, at) => isReadOf(each, meant[at], same))
    )
  if (!isPlainObject(read) || !isPlainObject(meant)) return same(read, meant)
  return (
    every(ownNames(meant), key => hasOwn(read, key)) &&
    every(ownNames(read), key =>
      hasOwn(meant, key) ? isReadOf(read[key], meant[key], same) : read[key] === null,
    )
  )
}

/**
 * The choice for a place that holds one of `alternatives`. It is given how each
 * of them stores the value, in their order. A value no alternative takes is
 * given back as it is, for the check of the state to name.
 */
export const storeChoice = (
  alternatives: ReadonlyArray<Alternative>,
  { guide, meant: meantOf, read: readOf, isRefusal, same, apart: refuseApart }: ChoiceReads,
): StoreChosen => {
  /**
   * What an alternative's own form of the value says, as a value
   * of a term: a part no Schema describes is read as it is held.
   */
  const says = (read: unknown): unknown =>
    typeof read !== 'object' || read === null || isRefusal(read) ? read : meantOf(read)
  const matchesRead = (read: unknown, intended: unknown): boolean =>
    !isRefusal(read) && !isRefusal(intended) && isReadOf(read, intended, same)
  const kept = keptOfMade<boolean>()
  // One that takes any value is asked last: it says nothing of how a value is held.
  const inTurn: Array<number> = []
  for (let at = 0; at < alternatives.length; at++) if (!alternatives[at]!.any) append(inTurn, at)
  for (let at = 0; at < alternatives.length; at++) if (alternatives[at]!.any) append(inTurn, at)
  return (value, store) => {
    // A later alternative may hand back the identical immutable row. Keep its read
    // for this write only. The plan for another write can depend on what stood there.
    let previous: { readonly meant: unknown; readonly said: unknown } | undefined
    const isHeldHere = (): boolean => {
      const meant = meantOf(value)
      // An alternative that takes any value would keep as a list what another holds by key.
      if (!some(alternatives, ({ any, admits }) => !any && admits(value))) return false
      const read = readOf(value)
      if (read === value && meant === value) return true
      const said = says(read)
      if (matchesRead(said, meant)) return true
      if (made.has(value)) previous = { meant, said }
      return false
    }
    if (kept(value, isHeldHere)) return value
    const meant = previous === undefined ? meantOf(value) : previous.meant
    // What no term reads is a value of its place alone: one that takes it stores it as it is.
    if (isRefusal(meant)) return some(alternatives, ({ admits }) => admits(value)) ? value : meant
    // The first of each kind counts; a list, since a stored value may be null.
    const near: Array<unknown> = []
    const readable: Array<unknown> = []
    const readAs: Array<unknown> = []
    const apart: Array<unknown> = []
    let original: unknown
    const parts: Array<Readonly<Record<string, unknown>>> = []
    for (let turn = 0; turn < inTurn.length; turn++) {
      const at = inTurn[turn]!
      const stored = store(at)
      if (isRefusal(stored)) {
        append(apart, stored)
        continue
      }
      if (isPlainObject(stored)) append(parts, stored)
      const read = previous !== undefined && stored === value ? previous.said : says(readOf(stored))
      if (isRefusal(read)) {
        // `stored` may be of no alternative at all, which the state's check names.
        if (some(alternatives, ({ admits }) => admits(stored))) append(apart, read)
        continue
      }
      if (same(read, meant)) return stored
      // What is left of the value is none of this alternative's own.
      if (alternatives[at]?.admits(stored) !== true) {
        append(apart, stored)
        continue
      }
      if (near.length === 0 && same(withoutNulls(read), withoutNulls(meant))) append(near, stored)
      if (original === undefined && isPlainObject(stored) && alternatives[at]!.admits(value))
        original = stored
      append(readable, stored)
      append(readAs, read)
    }
    // Each leaves something else out: no one can say which the value was meant to be.
    const disagree = some(readAs, read => !same(read, readAs[0]))
    if (near.length === 0 && disagree) return refuseApart()
    // Each closed plan kept only its own fields. A nonadmitting plan may
    // supply a conversion, never admission or a default for a missing key.
    if (isPlainObject(readable[0]) && isPlainObject(meant)) {
      // Prefer the original admission over one that first changes a field's form.
      const base = isPlainObject(original) ? original : readable[0]
      const place = guide()
      if (place === undefined) return refuseApart()
      const cases = entryOf(place)?.cases
      if (cases !== undefined) {
        const projected = {}
        const expected = {}
        let added = false
        const keys = ownKeys(value)
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]!
          let source = base
          let intended: unknown = descriptorOf(meant, key)?.value
          if (!hasOwn(base, key)) {
            const ref = supplemental(place.guide, cases, key)
            if (ref === undefined) continue
            const part = find(parts, item => hasOwn(item, key))
            if (ref === 'undecided' || part === undefined) return refuseApart()
            const field = typeof ref === 'number' ? place.guide[ref] : undefined
            if (isPlainObject(intended) && field?.child !== undefined && field.finish !== undefined)
              intended = field.finish(intended)
            source = part
            added = true
          }
          put(projected, key, descriptorOf(source, key)!.value)
          put(expected, key, intended)
        }
        if (added) {
          if (disagree) return refuseApart()
          const read = says(readOf(projected))
          if (isRefusal(read)) return read
          if (!some(alternatives, by => by.admits(projected))) return refuseApart()
          if (matchesRead(read, expected)) return projected
          // A page may have supplied a stored plain Option. Only the original
          // place can say what it meant. Never compare the stored records.
          const supplied = previous === undefined ? says(readOf(value)) : previous.said
          return matchesRead(read, supplied) ? projected : refuseApart()
        }
      }
    }
    const best = near.length > 0 ? near : readable.length > 0 ? readable : apart
    return best[0] === undefined ? value : best[0]
  }
}
