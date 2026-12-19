import { Equal } from 'effect'
import { isRefusal } from '../node.js'

/** Two answers that are one: equal values, or refusals for one reason. */
export const sameAnswer = (left: unknown, right: unknown): boolean =>
  isRefusal(left) || isRefusal(right)
    ? isRefusal(left) && isRefusal(right) && left.reason === right.reason
    : Object.is(left, right) || (left === 0 && right === 0) || Equal.equals(left, right)
