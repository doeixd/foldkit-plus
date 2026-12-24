/**
 * How two reads' forms join, apart from the node tree: a page that only builds
 * paths joins none. `pathSchema.ts`'s makers run while a step builds paths, so
 * what they call here reads by index and calls no built-in.
 */
import { Option } from 'effect'
import type { HeldRead, PathNode } from './nodeTree.js'
import { freeze } from './platform.js'

/** An empty suffix reads the same place. Only an undescribed place takes its declaration from the suffix. */
export const keepOuter = (
  outer: Pick<PathNode, 'ast'>,
  inner: Pick<PathNode, 'segments'>,
): boolean => inner.segments.length === 0 && Option.isSome(outer.ast)

/**
 * The forms of a read of one slice of an environment (`state`, `input`, `row`):
 * the environment is a record no Schema describes, and what the slice holds is
 * for the path read on from it to say (`formsJoined`).
 */
export const SLICE_FORMS: ReadonlyArray<HeldRead> = /* @__PURE__ */ freeze([
  'storage',
  'storage',
] as const)

/**
 * The forms of a read that reaches a place along `outer` and reads `inner`'s
 * positions from there, its own from `from` on (each `segments.length + 1` long): the place is read
 * as `outer` says, which knows how it is stored, and as `inner` says only
 * where `outer` carries no Schema for it; `outer`'s positions before it and
 * `inner`'s after it keep their forms. Whatever puts segments before a path
 * joins by it, so none can leave out how the place they reach is read.
 */
export const formsJoined = (
  outer: ReadonlyArray<HeldRead>,
  inner: ReadonlyArray<HeldRead>,
  from = 0,
): ReadonlyArray<HeldRead> => {
  const out: Array<HeldRead> = []
  const last = outer.length - 1
  for (let at = 0; at < last; at++) out[at] = outer[at]!
  const place = outer[last]!
  out[last] = place === 'storage' ? inner[from]! : place
  for (let at = from + 1; at < inner.length; at++) out[last + at - from] = inner[at]!
  return out
}

/**
 * The forms of a path read as `inner` says (`Node.formsAlong`) from the place
 * `outer` reaches, where its first `replaced` segments stood: none where every
 * position is storage, which is how a path with no forms is read. One that
 * carries none still takes what `outer` says of the way to it.
 */
export const placedForms = (
  outer: ReadonlyArray<HeldRead>,
  inner: ReadonlyArray<HeldRead>,
  replaced = 0,
): { readonly forms?: ReadonlyArray<HeldRead> } => {
  const forms = formsJoined(outer, inner, replaced)
  for (let at = 0; at < forms.length; at++)
    if (forms[at] !== 'storage') return { forms: freeze(forms) }
  return {}
}
