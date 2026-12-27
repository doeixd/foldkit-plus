/** Two questions of a list's items in order, asked with no method of the list. */
import { every } from './platform.js'

/** Whether two lists are both absent or have identical items in order. */
export const sameItems = <A>(
  a: ReadonlyArray<A> | undefined,
  b: ReadonlyArray<A> | undefined,
): boolean =>
  a === b ||
  (a !== undefined && b !== undefined && a.length === b.length && every(a, (v, i) => v === b[i]))

/** The index of the first element of `list` `test` holds of; -1 where none. */
export const indexWhere = <A>(
  list: ArrayLike<A>,
  test: (item: A, at: number) => boolean,
): number => {
  for (let at = 0, length = list.length; at < length; at++) if (test(list[at]!, at)) return at
  return -1
}
