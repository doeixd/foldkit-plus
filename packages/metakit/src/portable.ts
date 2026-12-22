/**
 * Whether text means the same in every store: the one answer evaluation, the
 * lowered runtime, the Abstract checker, SQL and the Schema filters read.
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

/** What a refusal of NaN where an order or an equality is asked (`non-finite`) says, in every reader. */
export const NAN_REFUSED = 'NaN has no order and no equal'
