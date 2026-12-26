/** The order of text: a leaf, so a reader of text alone brings no other order with it. */
import { codePointAt } from './platform.js'

/** -1, 0 or 1 as `a` is before, at or after `b` by Unicode code point (not UTF-16 code unit). */
export const byCodePoint = (a: string, b: string): number => {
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
