/**
 * Numeric arithmetic primitives (`num.add`, `num.sub`, `num.mul`, `num.neg`)
 * and derived helpers (`min`, `max`, `abs`, `clamp`) built over `If` + `Ord`.
 *
 * Null-strict: a null operand gives null, after an operand that is NaN or
 * infinite is refused. Operands and integer results past ±(2^53−1) are
 * refused, including integer results computed from fractional operands.
 *
 * `Ord` comparisons (`lt`, `lte`, `gt`, `gte`) are also re-exported here for
 * ergonomic `Num.lte(...)` call sites.
 */
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import { call, toNode, wrap, type EnvOfInput, type NullOf } from './core.js'
import { addOp, mulOp, negOp, subOp } from './arith.js'
import * as Ord from './ord.js'

export { addOp, mulOp, negOp, subOp }
export { gt, gte, gtOp, gteOp, lt, lte, ltOp, lteOp } from './ord.js'
export { isShift, mulScaled, mulScaledOp, roundHalfEvenBig } from './mulScaled.js'
export {
  div,
  divOp,
  isOnZero,
  isRoundingMode,
  rem,
  remOp,
  round,
  toDecimal,
  toInt,
  type OnZero,
  type RoundingMode,
} from './divRem.js'

export const add = <L extends Ord.NullableNumber, R extends Ord.NullableNumber>(
  left: L,
  right: R,
): Expr<EnvOfInput<L> & EnvOfInput<R>, number | NullOf<L> | NullOf<R>> => call(addOp, [left, right])

export const sub = <L extends Ord.NullableNumber, R extends Ord.NullableNumber>(
  left: L,
  right: R,
): Expr<EnvOfInput<L> & EnvOfInput<R>, number | NullOf<L> | NullOf<R>> => call(subOp, [left, right])

export const mul = <L extends Ord.NullableNumber, R extends Ord.NullableNumber>(
  left: L,
  right: R,
): Expr<EnvOfInput<L> & EnvOfInput<R>, number | NullOf<L> | NullOf<R>> => call(mulOp, [left, right])

export const neg = <X extends Ord.NullableNumber>(
  value: X,
): Expr<EnvOfInput<X>, number | NullOf<X>> => call(negOp, [value])

/** Derived helper: `if (a <= b) then a else b`; null when either is null. */
export const min = <L extends Ord.NullableNumber, R extends Ord.NullableNumber>(
  left: L,
  right: R,
): Expr<EnvOfInput<L> & EnvOfInput<R>, number | NullOf<L> | NullOf<R>> =>
  wrap(
    Node.If({
      cond: Ord.lte(left, right).node,
      then: toNode(left),
      otherwise: toNode(right),
    }),
  )

/** Derived helper: `if (a >= b) then a else b`; null when either is null. */
export const max = <L extends Ord.NullableNumber, R extends Ord.NullableNumber>(
  left: L,
  right: R,
): Expr<EnvOfInput<L> & EnvOfInput<R>, number | NullOf<L> | NullOf<R>> =>
  wrap(
    Node.If({
      cond: Ord.gte(left, right).node,
      then: toNode(left),
      otherwise: toNode(right),
    }),
  )

/** Derived helper: `if (x < 0) then -x else x`; null for null. */
export const abs = <X extends Ord.NullableNumber>(
  value: X,
): Expr<EnvOfInput<X>, number | NullOf<X>> =>
  wrap(
    Node.If({
      cond: Ord.lt(value, 0).node,
      then: neg(value).node,
      otherwise: mul(value, 1).node,
    }),
  )

/** Derived helper: `min(hi, max(lo, x))`. */
export const clamp = <
  X extends Ord.NullableNumber,
  Lo extends Ord.NullableNumber,
  Hi extends Ord.NullableNumber,
>(
  value: X,
  lo: Lo,
  hi: Hi,
): Expr<
  EnvOfInput<X> & EnvOfInput<Lo> & EnvOfInput<Hi>,
  number | NullOf<X> | NullOf<Lo> | NullOf<Hi>
> => wrap(min(hi, max(lo, value)).node)
