/** Which arm of a `match` a value takes, asked by evaluation and by every reader that chooses one as it does. */
import { Option } from 'effect'
import * as Node from '../node.js'
import { formatValue } from './format.js'

/** Keep the NUL screen for arrays whose elements refer back to them. */
const matchHoldsNul = (target: unknown): boolean => {
  if (!Array.isArray(target)) return Node.holdsNul([target])
  const pending: Array<unknown> = [target]
  const seen = new Set<ReadonlyArray<unknown>>()
  while (pending.length > 0) {
    const value = pending.pop()
    if (!Array.isArray(value)) {
      if (Node.holdsNul([value])) return true
      continue
    }
    if (seen.has(value)) continue
    seen.add(value)
    for (const item of value) pending.push(item)
  }
  return false
}

/**
 * The branch of `match` that `target` takes: null where there is no fallback
 * and the target is null, a refusal where the target is text holding a NUL
 * or no case names it.
 */
export const matchArm = (
  match: Node.Match,
  target: unknown,
): { readonly arm: Node.Node } | { readonly value: null | Node.Refusal } => {
  if (Node.isRefusal(target)) return { value: target }
  if (matchHoldsNul(target)) return { value: Node.unportable('match') }
  // A case is named by text, so what is not text is named by none: no part of it is compared, nor a set in it read.
  const held = typeof target === 'string' ? Node.wellFormed(target) : target
  for (const [value, arm] of match.cases) {
    if (held === Node.wellFormed(value)) return { arm }
  }
  if (Option.isSome(match.otherwise)) return { arm: match.otherwise.value }
  if (target === null) return { value: null }
  return {
    value: new Node.Refusal({
      reason: 'unmatched',
      at: 'match',
      detail: `no case names ${formatValue(target)}`,
    }),
  }
}
