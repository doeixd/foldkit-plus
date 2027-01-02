/**
 * The refusal a lowered step's runtime (`@doeixd/metakit/lowered`) throws,
 * and the ones several of its parts make. A leaf: the table a keyed list is
 * held in refuses rows by it as the readers do, and importing it loads none
 * of them.
 */
import type { Why } from './loweredBase.js'
import {
  type TableReader,
  isPart,
  PARTIAL_LIST,
  claimsList,
  LIST_NOT_MADE_HERE,
  wholeRows,
  unorderedList,
  UNORDERED_MEMBER,
} from './loweredTable.js'
import { freeze, isArray } from './platform.js'
import { NAN_REFUSED, NUL_REFUSED } from './portable.js'
import type { RefusalReason } from './refusalReasons.js'

let refused!: (value: unknown) => value is Refusal // state: the brand check, set once by the class's static block

/** Evaluation declined to answer: thrown by an operator and caught by the step, which says why it could not run. */
export class Refusal {
  // Its brand: a private field only this class's constructor gives, read by `#brand in`, which no
  // `Symbol.hasInstance`, prototype or proxy can answer for.
  readonly #brand = true

  constructor(
    readonly reason: RefusalReason,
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

/** Translate only the maker's own refusals when a page edits a held list. */
export const pageEdit = <A>(reader: TableReader, edit: () => A): A => {
  try {
    return edit()
  } catch (error) {
    if (!reader.isRefusal(error)) throw error
    if (isRefusal(error)) throw error
    throw new Refusal(error.reason, error.at, error.detail)
  }
}

/** Page reads and edits cannot treat the known rows as the entire list. */
export const requireWhole = (list: unknown, at: string): void => {
  if (isPart(list)) throw new Refusal('unsupported', at, PARTIAL_LIST)
}

/** Counting and quantifying can still use the members when a set has no canonical order. */
export const requireOrder = (list: unknown, at: string): void => {
  if (unorderedList(list)) throw new Refusal('unsupported', at, UNORDERED_MEMBER)
}

/** A non-list passes on to the destination's check. A partial list cannot be stored as its rows. */
export const rowsToHold = (value: unknown): ReadonlyArray<unknown> | undefined => {
  const rows = wholeRows(value)
  if (typeof rows === 'string') throw new Refusal('unsupported', 'path', rows)
  return rows
}

// A caller reaches the class as a refusal's `constructor`: nothing it holds may change.
freeze(Refusal) // at load
freeze(Refusal.prototype) // at load

/** Whether `value` is a refusal this class made: by its private brand, never `instanceof`. */
export const isRefusal = (value: unknown): value is Refusal => refused(value)

const kind = (value: unknown): string => (isArray(value) ? 'an array' : typeof value)

/** The refusal of an operand that is not of the operator's type. */
export const ill = (at: string, expected: string, value: unknown): Refusal =>
  claimsList(value)
    ? listNotMadeHere(at)
    : new Refusal('ill-typed', at, `expected ${expected}, got ${kind(value)}`)

/** The refusal of a value that claims to be a keyed list, none of which is read. */
export const listNotMadeHere = (at: string): Refusal =>
  new Refusal('unsupported', at, LIST_NOT_MADE_HERE)

export const unportable = (at: string): Refusal => new Refusal('unportable', at, NUL_REFUSED)

export const unordered = (at: string): Refusal => new Refusal('non-finite', at, NAN_REFUSED)

/** The refusal of an Option whose tag or held value is an accessor, which no reader runs. */
export const accessorRefusal = (at: string): Refusal =>
  new Refusal(
    'unsupported',
    at,
    'an Option whose tag or value is an accessor, which no reader runs',
  )
