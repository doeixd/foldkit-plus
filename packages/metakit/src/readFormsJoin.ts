/**
 * How two reads' forms join, in a leaf a step's modules can import without
 * the node tree: `pathSchema.ts`'s makers run while a step builds paths, so
 * they call only what this module holds, read by index.
 */
import type { HeldRead } from './nodeTree.js'

/**
 * The forms of a read that reaches a place along `outer` and reads `inner`'s
 * positions from there (each `segments.length + 1` long): the place is read
 * as `outer` says, which knows how it is stored, and as `inner` says only
 * where `outer` carries no Schema for it; `outer`'s positions before it and
 * `inner`'s after it keep their forms. `Path.compose` and `Node.prefix` join
 * by it.
 */
export const formsJoined = (
  outer: ReadonlyArray<HeldRead>,
  inner: ReadonlyArray<HeldRead>,
): ReadonlyArray<HeldRead> => {
  const out: Array<HeldRead> = []
  const last = outer.length - 1
  for (let at = 0; at < last; at++) out[at] = outer[at]!
  const place = outer[last]!
  out[last] = place === 'storage' ? inner[0]! : place
  for (let at = 1; at < inner.length; at++) out[last + at] = inner[at]!
  return out
}
