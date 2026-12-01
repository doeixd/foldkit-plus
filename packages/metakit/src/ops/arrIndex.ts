/**
 * A list's element at an index an expression names: `arr.at` reads it and
 * `arr.with` gives the list with it replaced, the value `Transition.setAt`
 * writes. An index is a safe integer counted from 0; the reads and the write
 * part over an index the list does not hold, as JavaScript's `at` and `with`
 * do: the read is null there, the write is refused.
 */
import * as Node from '../node.js'
import { readable } from '../path.js'

/**
 * The refusal of a number that names no position: NaN or an infinity
 * (`non-finite`), a fraction (`ill-typed`), an integer past ±(2^53−1)
 * (`unsafe-integer`). Given before null, as every refusal of an operand is.
 */
const badIndex = (at: 'arr.at' | 'arr.with', value: unknown): Node.Refusal | undefined => {
  if (typeof value !== 'number') return undefined
  if (!Number.isFinite(value)) {
    return new Node.Refusal({ reason: 'non-finite', at, detail: `index is ${value}` })
  }
  if (!Number.isInteger(value)) return Node.illTyped(at, 'an integer index', value)
  if (!Number.isSafeInteger(value)) {
    return new Node.Refusal({
      reason: 'unsafe-integer',
      at,
      detail: `index ${value} is outside ±(2^53−1)`,
    })
  }
  return undefined
}

/**
 * `arr.at(list, index)`: the element at `index` of `list`, counted from 0,
 * read as a path reads one (an `Option` element is its value or null); null
 * where the list holds no element there (a negative index or one past the
 * end), where either operand is null, or where the element is null.
 */
export const atOp: Node.Op<'arr.at'> = {
  id: 'arr.at',
  returns: 'operand',
  nulls: 'strict',
  refuses: value => badIndex('arr.at', value),
  evaluate: ([list, index]) => {
    if (!Array.isArray(list)) return Node.illTyped('arr.at', 'an array', list)
    if (typeof index !== 'number') return Node.illTyped('arr.at', 'an integer index', index)
    // `+ 0`: -0 names the first element, as 0 does.
    const at = index + 0
    if (at < 0 || at >= list.length) return null
    const element: unknown = list[at]
    return element === undefined ? null : readable(element)
  },
}

/**
 * `arr.with(list, index, value)`: the list with its element at `index`
 * replaced by `value` (which may be null: a list may hold one), the list
 * itself where that element is `value` already. Null where the list or the
 * index is; refused where the index names no element of the list, since no
 * element is there to replace.
 */
export const withOp: Node.Op<'arr.with'> = {
  id: 'arr.with',
  returns: 'operand',
  nulls: 'own',
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [list, index, value] = args
    // As `arr.at`'s `refuses` screens its operands: in order, and before null.
    const bad = badIndex('arr.with', list) ?? badIndex('arr.with', index)
    if (bad !== undefined) return bad
    if (list === null || index === null) return null
    if (!Array.isArray(list)) return Node.illTyped('arr.with', 'an array', list)
    if (typeof index !== 'number') return Node.illTyped('arr.with', 'an integer index', index)
    const at = index + 0
    if (at < 0 || at >= list.length) {
      return new Node.Refusal({
        reason: 'ill-typed',
        at: 'arr.with',
        detail: `index ${at} names no element of a list of ${list.length}`,
      })
    }
    if (Object.is(list[at], value)) return list
    const written = [...list]
    written[at] = value
    return written
  },
}
