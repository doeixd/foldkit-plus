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
import { nodeOf, scalarCall, scalarNode, wrapNode, type ExprInput, type NullIn } from './core.js'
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

export const add = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, number | NullIn<L> | NullIn<R>> => scalarCall(addOp, [left, right])

export const sub = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, number | NullIn<L> | NullIn<R>> => scalarCall(subOp, [left, right])

export const mul = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, number | NullIn<L> | NullIn<R>> => scalarCall(mulOp, [left, right])

export const neg = <E, X extends number | null>(
  value: ExprInput<E, X>,
): Expr<E, number | NullIn<X>> => scalarCall(negOp, [value])

const choose = (op: typeof Ord.lteOp | typeof Ord.gteOp, left: Node.Node, right: Node.Node) =>
  Node.If({ cond: Node.Call({ op, args: [left, right] }), then: left, otherwise: right })

/** Derived helper: `if (a <= b) then a else b`; null when either is null. */
export const min = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, number | NullIn<L> | NullIn<R>> =>
  wrapNode(choose(Ord.lteOp, scalarNode(left), scalarNode(right)))

/** Derived helper: `if (a >= b) then a else b`; null when either is null. */
export const max = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, number | NullIn<L> | NullIn<R>> =>
  wrapNode(choose(Ord.gteOp, scalarNode(left), scalarNode(right)))

/** Derived helper: `if (x < 0) then -x else x`; null for null. */
export const abs = <E, X extends number | null>(
  value: ExprInput<E, X>,
): Expr<E, number | NullIn<X>> =>
  wrapNode(
    Node.If({
      cond: nodeOf(Ord.lt(value, 0)),
      then: nodeOf(neg(value)),
      otherwise: nodeOf(mul(value, 1)),
    }),
  )

/** Derived helper: `min(hi, max(lo, x))`. */
export const clamp = <
  E1,
  E2,
  E3,
  X extends number | null,
  Lo extends number | null,
  Hi extends number | null,
>(
  value: ExprInput<E1, X>,
  lo: ExprInput<E2, Lo>,
  hi: ExprInput<E3, Hi>,
): Expr<E1 & E2 & E3, number | NullIn<X> | NullIn<Lo> | NullIn<Hi>> => min(hi, max(lo, value))
