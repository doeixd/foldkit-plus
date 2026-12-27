/**
 * The portable forms of text and scalar keys. An aggregate needs the
 * same scalar identity as an indexed list without loading its row index.
 * Postgres cannot store a NUL, and SQLite's and Postgres's drivers read a lone
 * surrogate as U+FFFD. It imports nothing, so a page's runtime holds it with
 * no Effect, and it reads text by code unit, each a text of one unit compared
 * as such: no string method a caller could replace while a step runs.
 */

const isHigh = (unit = ''): boolean => unit >= '\uD800' && unit <= '\uDBFF'
const isLow = (unit = ''): boolean => unit >= '\uDC00' && unit <= '\uDFFF'

/**
 * Whether the unit of `text` at `at` is a surrogate not in a pair. A low one
 * after a high one is always that one's pair, so no unit is skipped to know it.
 */
const isLone = (text: string, at: number): boolean =>
  isHigh(text[at]) ? !isLow(text[at + 1]) : isLow(text[at]) && !isHigh(text[at - 1])

/** Whether `text` holds a NUL character, which Postgres cannot store. */
export const hasNul = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (text[at] === '\u0000') return true
  return false
}

/** Whether `text` holds a surrogate not in a pair, which a database stores as U+FFFD. */
export const holdsLoneSurrogate = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (isLone(text, at)) return true
  return false
}

/** Whether `text` holds U+FFFD: only such text can be what `wellFormed` makes of another. */
export const mayStandForAnother = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (text[at] === '\uFFFD') return true
  return false
}

/** `text` as SQLite's and Postgres's drivers hold it: each lone surrogate as U+FFFD. */
export const wellFormed = (text: string): string => {
  // Most text holds no lone surrogate: it is given back as it is, and built again only where one is found.
  if (!holdsLoneSurrogate(text)) return text
  let out = ''
  for (let at = 0; at < text.length; at++) out += isLone(text, at) ? '\uFFFD' : text[at]!
  return out
}

/** What a refusal of text holding a NUL (`unportable`) says, in every reader. */
export const NUL_REFUSED = 'text holding a NUL character, which Postgres cannot store'

/** What a refusal of a record two of whose names read alike (`wellFormed`) says, in every reader. */
export const SAME_TEXT = 'a record with distinct keys that normalize to the same well-formed text'

/**
 * What a refusal of an Effect `Option` no Schema declares says, in every reader.
 * Such a value may be copied, stored and counted. No reader compares it, orders
 * it or keys by it, since a none could mean null, a missing field or itself.
 */
export const UNDECLARED_OPTION =
  'an Effect Option where its Schema declares none, so nothing says what it means; declare it (Schema.Option)'

/** What a refusal of NaN where an order or an equality is asked (`non-finite`) says, in every reader. */
export const NAN_REFUSED = 'NaN has no order and no equal'

/** How a reader refuses a value no row may hold as its key, in its own refusal class. */
export interface KeyRefusals<R> {
  /** Text as a key holds it (each lone surrogate as U+FFFD), or its refusal (text holding a NUL). */
  readonly text: (text: string) => string | R
  /** The refusal of NaN, which equals no key. */
  readonly nan: () => R
  /** The refusal of a value that is no scalar. */
  readonly notScalar: (value: unknown) => R
}

/**
 * The scalar key `value` is, as `eq.is` compares it: null for none, text as
 * `refusals.text` holds it (well-formed), `-0` as `0`, a boolean; refused for
 * NaN and for a value that is no scalar. `value` is what the reader reads at
 * the key field (what an Effect `Option` holds, null for a `None`).
 */
export const scalarKey = <R>(
  value: unknown,
  refusals: KeyRefusals<R>,
): string | number | boolean | null | R => {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return refusals.text(value)
  // Written so NaN is refused: it is the one number not equal to itself.
  if (typeof value === 'number') return value === value ? value + 0 : refusals.nan()
  if (typeof value === 'boolean') return value
  return refusals.notScalar(value)
}

/** Effect literals compare raw strings and treat the two signs of zero as one tag. */
export const matchesTag = (left: unknown, right: unknown): boolean => left === right
