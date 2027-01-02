/** The segment of a footprint that stands for every element of a list: `todos.*.title`. */
export const EVERY = '*'

/** Whether `segment` names a position of a list or tuple, as a path into a tuple does: `0`, `1`, … */
export const isPosition = (segment: string): boolean => /^(0|[1-9]\d*)$/.test(segment)

/** Whether two segments can name one place: equal, or either stands for every element. */
export const sameSegment = (a: string, b: string): boolean => a === b || a === EVERY || b === EVERY

/**
 * True when `prefix` is a segment prefix of `target` (useful for cache and
 * surface invalidation). A `*` segment on either side matches any one
 * segment, so `todos.*` is a prefix of `todos.3.title` and of `todos.*.title`.
 */
export const isPrefix = (prefix: ReadonlyArray<string>, target: ReadonlyArray<string>): boolean => {
  if (prefix.length > target.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (!sameSegment(prefix[i]!, target[i]!)) return false
  }
  return true
}

/** Whether a concrete path is at or under another. A star is an ordinary field name. */
export const isLiteralPrefix = (
  prefix: ReadonlyArray<string>,
  target: ReadonlyArray<string>,
): boolean => {
  if (prefix.length > target.length) return false
  for (let at = 0; at < prefix.length; at++) {
    if (prefix[at] !== target[at]) return false
  }
  return true
}

/** Whether two paths meet: one is a prefix of the other, `*` matching any one segment. */
export const meets = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  isPrefix(a, b) || isPrefix(b, a)
