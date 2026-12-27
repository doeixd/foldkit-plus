/**
 * Boolean primitive operators (`bool.and`, `bool.or`, `bool.not`), three-valued
 * the way SQL's are: `false AND null` is false, `true AND null` is null. A
 * refused operand refuses either, whatever the other is: `false AND x` is
 * refused where `x` is, as a database refuses the statement.
 */
import { coreOp, screensNone } from './coreOp.js'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import { scalarCall, type ExprInput, type NullIn } from './core.js'

/** `and` when `decided` is false, `or` when it is true: a refusal first, then `decided` wins over null. */
const kleene =
  (id: 'bool.and' | 'bool.or', decided: boolean) =>
  (args: ReadonlyArray<unknown>): unknown => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
    if (other >= 0) return Node.illTyped(id, 'a boolean', args[other])
    if (args.includes(decided)) return decided
    return args.includes(null) ? null : !decided
  }

export const andOp: Node.Op<'bool.and'> = /* @__PURE__ */ coreOp({
  id: 'bool.and',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'ifAnyOperand',
  screens: screensNone,
  evaluate: /* @__PURE__ */ kleene('bool.and', false),
  properties: {
    identity: { value: true, side: 'both' },
    absorbing: { value: false, result: false, side: 'both', unlessRefused: true },
    idempotent: true,
  },
  total: { over: 'boolean' },
})

export const orOp: Node.Op<'bool.or'> = /* @__PURE__ */ coreOp({
  id: 'bool.or',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'ifAnyOperand',
  screens: screensNone,
  evaluate: /* @__PURE__ */ kleene('bool.or', true),
  properties: {
    identity: { value: false, side: 'both' },
    absorbing: { value: true, result: true, side: 'both', unlessRefused: true },
    idempotent: true,
  },
  total: { over: 'boolean' },
})

export const notOp: Node.Op<'bool.not'> = /* @__PURE__ */ coreOp({
  id: 'bool.not',
  returns: 'boolean',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNone,
  evaluate: ([value]) =>
    typeof value === 'boolean' ? !value : Node.illTyped('bool.not', 'a boolean', value),
  properties: { involution: true },
  total: { over: 'boolean' },
})

/** Conjunction of two boolean expressions. */
export const and = <E1, E2, L extends boolean | null, R extends boolean | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(andOp, [left, right])

/** Disjunction of two boolean expressions. */
export const or = <E1, E2, L extends boolean | null, R extends boolean | null>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
): Expr<E1 & E2, boolean | NullIn<L> | NullIn<R>> => scalarCall(orOp, [left, right])

/** Logical negation of a boolean expression; the negation of null is null. */
export const not = <E, X extends boolean | null>(
  value: ExprInput<E, X>,
): Expr<E, boolean | NullIn<X>> => scalarCall(notOp, [value])
