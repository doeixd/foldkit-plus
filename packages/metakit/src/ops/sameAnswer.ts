/**
 * The referee every agreement test asks whether two answers are one. An
 * answer is a value or a refusal:
 *
 * - two values are one where the language's equality calls them equal
 *   (`nodeText.same`, the one kernel every reader compares by, as
 *   `semantics.md`'s "Equality" says: text after its lone surrogates become
 *   U+FFFD, `-0` as `0`, records in any key order). A whole table is the list
 *   of its rows. A set and an Effect `Option` compare only to their own kind
 *   at every depth. The kernel equates a set with its canonical list
 *   and an Effect `Option` with its plain record,
 *   and primitive operators still read those forms apart, so a referee that
 *   equated them would call two answers one that an operator tells apart (its
 *   second law) and would hide a reader that answers in the wrong form. A value equality has no meaning for (a `Map`, a class instance) is
 *   one only with itself, so two readers that each build one disagree loudly;
 * - two refusals are one where they refuse for one reason at one place
 *   (`reason`, `at`); `detail` is prose for a person and is not compared;
 * - a value and a refusal never are.
 *
 * A verdict is not an answer this takes: a judge's `False` with a witness is
 * replayed by its caller (the witness's term evaluated) and the replay's
 * answer compared here. The referee's own laws, which do not ask the kernel,
 * are `test/same-answer-laws.test.ts`.
 */
import { Option } from 'effect'
import { isEffectOption } from '../effectValue.js'
import { isRefusal } from '../node.js'
import { same } from '../nodeText.js'
import { isPart, listRows } from '../loweredTable.js'
import { isPlainObject } from '../platform.js'

/**
 * Whether two records hold the same under every symbol. Equality does not look
 * there, but a fold over related rows does, so a reader that drops them has
 * given another answer.
 */
const sameBeside = (left: object, right: object): boolean => {
  const names = Object.getOwnPropertySymbols(left)
  return (
    names.length === Object.getOwnPropertySymbols(right).length &&
    names.every(
      name =>
        Object.hasOwn(right, name) && sameAnswer(Reflect.get(left, name), Reflect.get(right, name)),
    )
  )
}

/**
 * Whether two values the kernel equates are held in one runtime form wherever
 * it looked inside them, including inside indexed rows.
 */
const oneForm = (left: unknown, right: unknown): boolean => {
  if (left instanceof Set || right instanceof Set)
    return left instanceof Set && right instanceof Set
  if (isPart(left) || isPart(right)) return left === right
  if (isEffectOption(left) || isEffectOption(right)) {
    if (!isEffectOption(left) || !isEffectOption(right)) return false
    return Option.isSome(left) && Option.isSome(right) ? oneForm(left.value, right.value) : true
  }
  const a = listRows(left)
  const b = listRows(right)
  if (a !== undefined || b !== undefined) {
    if (a === undefined || b === undefined) return false
    for (let i = 0; i < a.length; i++) if (!oneForm(a[i], b[i])) return false
    return true
  }
  if (isPlainObject(left) && isPlainObject(right))
    return Object.keys(left).every(key => oneForm(left[key], right[key])) && sameBeside(left, right)
  return true
}

const sameBy = (left: unknown, right: unknown, place: boolean): boolean =>
  isRefusal(left) || isRefusal(right)
    ? isRefusal(left) &&
      isRefusal(right) &&
      left.reason === right.reason &&
      (!place || left.at === right.at)
    : same(left, right) && oneForm(left, right)

/** Two answers of one term, by two readers: equal values in one form, or refusals for one reason at one place. */
export const sameAnswer = (left: unknown, right: unknown): boolean => sameBy(left, right, true)

/**
 * The two sides of a law (an operator and its definition, a fold and its
 * parts joined): two terms, so a refusal names the operator that refused on
 * its own side and only its reason is compared; values as `sameAnswer`.
 */
export const sameLawAnswer = (left: unknown, right: unknown): boolean => sameBy(left, right, false)
