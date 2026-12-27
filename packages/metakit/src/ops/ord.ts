/**
 * Ordering primitives (`ord.lt`, `ord.lte`, `ord.gt`, `ord.gte`) and derived
 * range helper (`Ord.between`). Null-strict: a comparison with null is null.
 * NaN has no order, so a comparison over it is refused, before null.
 */
import { coreOp, screensNaN } from './coreOp.js'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import * as Bool from './bool.js'
import { scalarCall, type ExprInput, type NullIn } from './core.js'

/** A number operand; where it may be null, so may the result. */
export type NullableNumber = ExprInput<never, number | null>

const comparison =
  (id: Node.CoreOpId, decide: (a: number, b: number) => boolean) =>
  ([a, b]: ReadonlyArray<unknown>): unknown => {
    if (typeof a !== 'number') return Node.illTyped(id, 'a number', a)
    if (typeof b !== 'number') return Node.illTyped(id, 'a number', b)
    return decide(a, b)
  }

/** NaN, refused before null, as every refusal of an operand is. */
const nan =
  (id: Node.CoreOpId) =>
  (value: unknown): Node.Refusal | undefined =>
    Number.isNaN(value) ? Node.unordered(id) : undefined

/** Which way each side moves the answer, `false` below `true`: a larger left side never turns `a > b` false. */
const above = ['up', 'down'] as const
const below = ['down', 'up'] as const

const orderOp = <Id extends 'ord.lt' | 'ord.lte' | 'ord.gt' | 'ord.gte'>(
  id: Id,
  decide: (a: number, b: number) => boolean,
  monotone: typeof above | typeof below,
): Node.Op<Id> =>
  coreOp({
    id,
    returns: 'boolean',
    nulls: 'strict',
    givesNull: 'ifAnyOperand',
    screens: screensNaN,
    refuses: nan(id),
    evaluate: comparison(id, decide),
    properties: { monotone },
    total: { over: 'number' },
  })

// Pure: a page that names no order keeps none.
export const ltOp = /* @__PURE__ */ orderOp('ord.lt', (a, b) => a < b, below)
export const lteOp = /* @__PURE__ */ orderOp('ord.lte', (a, b) => a <= b, below)
export const gtOp = /* @__PURE__ */ orderOp('ord.gt', (a, b) => a > b, above)
export const gteOp = /* @__PURE__ */ orderOp('ord.gte', (a, b) => a >= b, above)

// Each operand's environment and value are inferred apart (`ExprInput<E, V>`), so an accessor of a
// factory's type parameter is read at its constraint; a conditional over the whole operand would defer.
export const lt = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(ltOp, [left, right])

export const lte = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(lteOp, [left, right])

export const gt = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(gtOp, [left, right])

export const gte = <E1, E2, L extends number | null, R extends number | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(gteOp, [left, right])

/** Derived helper: `Bool.and(Ord.gte(x, lo), Ord.lte(x, hi))`. */
export const between = <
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
): Expr<E1 & E2 & E3, boolean | NullIn<X> | NullIn<Lo> | NullIn<Hi>> =>
  scalarCall(Bool.andOp, [gte(value, lo), lte(value, hi)])

export { order } from './traits.js'
