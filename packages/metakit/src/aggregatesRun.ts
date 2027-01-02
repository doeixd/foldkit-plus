/**
 * Running an aggregate over rows in memory: `evaluate` is the kernel's fold
 * of its body over the rows, and a total moves by the O(1) deltas
 * (`insertDelta`, `deleteDelta`, `updateDelta`, `replaceTotal`, `apply`) or a
 * semilattice value by `insertStep`.
 */
import { nodeOf } from './term.js'
import { Match, Option } from 'effect'
import type { Any, Count, Every, Max, Min, Sum } from './aggregatesMake.js'
import type * as Expr from './expr.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { anyFold, countFold, everyFold, maxFold, minFold, sumFold } from './ops/folds.js'

/**
 * What running an aggregate reads of it: its kind, its value over no row and
 * its body. Each part is a function of the row, so an aggregate over fewer
 * fields than the rows hold runs over them.
 */
export type Runnable<Row> =
  | Pick<Sum<Row, number>, '_tag' | 'identity' | 'contribution'>
  | Pick<Count<Row>, '_tag' | 'identity' | 'contribution' | 'predicate'>
  | Semilattice<Row>

/** The row an aggregate's body reads: one union member's, or each member's for a union. */
export type RowOf<G> = G extends { readonly contribution: Expr.Expr<infer Row, unknown> }
  ? Row
  : G extends { readonly expr: Expr.Expr<infer Row, unknown> }
    ? Row
    : never

/** `Rows.sum` or `Rows.count`, as a delta reads it: a total kept by deltas. */
export interface Group<Row, A extends number> {
  readonly _tag: 'Sum' | 'Count'
  readonly identity: A
  readonly contribution: Expr.Expr<Row, A>
}

/** `Rows.min`, `max`, `every` or `any`, as running it reads it: a value an insert folds into. */
export type Semilattice<Row> =
  | Pick<Min<Row>, '_tag' | 'identity' | 'expr'>
  | Pick<Max<Row>, '_tag' | 'identity' | 'expr'>
  | Pick<Every<Row>, '_tag' | 'identity' | 'expr'>
  | Pick<Any<Row>, '_tag' | 'identity' | 'expr'>

const isMissing = (value: unknown): value is null | undefined =>
  value === null || value === undefined

/**
 * The kernel's `fold` over the rows, asking each row `parts` (an aggregate
 * and the same fold in an expression have one reference).
 * A refused row settles as the fold settles it: `any` past it where another
 * row holds, `every` where another fails. A refusal of the whole is thrown.
 */
const kernelFold = (
  fold: Node.Fold,
  parts: { readonly where?: Node.Node; readonly value?: Node.Node },
): ((rows: ReadonlyArray<unknown>) => unknown) => {
  const binder = Node.binder()
  const asked = Node.Rows({
    fold,
    over: Node.RowsOver.List({ list: Node.Path({ segments: [], ast: Option.none() }) }),
    where: Option.fromUndefinedOr(parts.where),
    value: Option.fromUndefinedOr(parts.value),
    set: [],
    binder,
  })
  // An aggregate's body reads the row as its root, so it runs over the row the
  // fold binds, as `Expr.eval` of it over that row would.
  const each = (body: Node.Node, env: unknown): unknown => evalNode(body, Node.element(env, binder))
  return rows => {
    const answer = fold.evaluate(asked, rows, undefined, each)
    if (Node.isRefusal(answer)) throw answer
    return answer
  }
}

const foldOf = <Row>(aggregate: Runnable<Row>): ((rows: ReadonlyArray<unknown>) => unknown) =>
  Match.valueTags(aggregate, {
    Sum: ({ contribution }) => kernelFold(sumFold, { value: nodeOf(contribution) }),
    Count: ({ predicate }) =>
      kernelFold(
        countFold,
        Option.match(predicate, { onNone: () => ({}), onSome: p => ({ where: nodeOf(p) }) }),
      ),
    Min: ({ expr }) => {
      const of = kernelFold(minFold, { value: nodeOf(expr) })
      return (rows: ReadonlyArray<unknown>) => Option.fromNullOr(of(rows))
    },
    Max: ({ expr }) => {
      const of = kernelFold(maxFold, { value: nodeOf(expr) })
      return (rows: ReadonlyArray<unknown>) => Option.fromNullOr(of(rows))
    },
    Every: ({ expr }) => kernelFold(everyFold, { where: nodeOf(expr) }),
    Any: ({ expr }) => kernelFold(anyFold, { where: nodeOf(expr) }),
  })

// The fold node is built once per aggregate, on its first evaluation.
const folds = new WeakMap<object, (rows: ReadonlyArray<unknown>) => unknown>()

/**
 * The aggregate over a concrete array of rows: the kernel's fold of the same
 * body (`Arr.sum`, `Arr.any` and the rest), so an aggregate and that fold in
 * an expression give one answer. A refusal of the whole is thrown.
 */
export const evaluate = <G extends Runnable<never>>(
  aggregate: G,
  rows: ReadonlyArray<RowOf<G>>,
): G['identity'] => {
  let of = folds.get(aggregate)
  if (of === undefined) {
    of = foldOf<never>(aggregate)
    folds.set(aggregate, of)
  }
  // cast: each fold answers in its aggregate's own value type, as `identity` is
  return of(rows) as G['identity']
}

const SAFE_TOTAL = BigInt(Number.MAX_SAFE_INTEGER)

/** The fold a total's refusal names. */
const foldNames = { Sum: 'sum', Count: 'count' } as const

/** Validates a numeric contribution or total as `ops/folds.ts` (`numberOf` + `total`) does. */
const checkSafeNumber = (at: string, value: unknown): number => {
  if (typeof value !== 'number') throw Node.illTyped(at, 'a number', value)
  if (!Number.isFinite(value)) {
    throw new Node.Refusal({ reason: 'non-finite', at, detail: `a value is ${value}` })
  }
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    throw new Node.Refusal({
      reason: 'unsafe-integer',
      at,
      detail: `the value ${value} is past ±(2^53−1)`,
    })
  }
  return value === 0 ? 0 : value
}

/**
 * The total of `values` as the kernel's `sum` gives it: exact by integers
 * where each is a safe integer, refused `unsafe-integer` past ±(2^53−1);
 * otherwise (a value its Schema rejects, such as a fraction in an `Int`
 * field) the sum of the doubles, refused `non-finite` where it is not finite
 * and `unsafe-integer` where a value or running integer sum leaves ±(2^53−1).
 */
const exactTotal = (
  aggregate: { readonly _tag: 'Sum' | 'Count' },
  values: ReadonlyArray<number>,
): number => {
  const at = `Rows.${foldNames[aggregate._tag]}`
  for (const value of values) checkSafeNumber(at, value)
  if (values.every(Number.isSafeInteger)) {
    const total = values.reduce((acc, value) => acc + BigInt(value), 0n)
    if (total > SAFE_TOTAL || total < -SAFE_TOTAL) {
      throw new Node.Refusal({
        reason: 'unsafe-integer',
        at,
        detail: 'the total is past ±(2^53−1)',
      })
    }
    return Number(total)
  }
  let total = 0
  for (const value of values) {
    total += value
    if (!Number.isFinite(total)) {
      throw new Node.Refusal({ reason: 'non-finite', at, detail: 'the total is not finite' })
    }
    if (Number.isInteger(total) && !Number.isSafeInteger(total)) {
      throw new Node.Refusal({
        reason: 'unsafe-integer',
        at,
        detail: 'the total is past ±(2^53−1)',
      })
    }
  }
  return total === 0 ? 0 : total
}

// SQL `SUM` skips a null; a missing contribution moves nothing.
const contributionOf = <Row, A extends number>(aggregate: Group<Row, A>, row: Row): A => {
  const value = evalNode(nodeOf(aggregate.contribution), row)
  if (Node.isRefusal(value)) throw value
  if (isMissing(value)) return aggregate.identity
  // cast: a non-missing, non-refused contribution is a number in `A`
  return checkSafeNumber(`Rows.${foldNames[aggregate._tag]}`, value) as A
}

/**
 * The total after a delta: `total + delta`, throwing the `Refusal`
 * `unsafe-integer` (as `Expr.eval` does) where it leaves ±(2^53−1), as the
 * fold over the rows is refused there. Keep a total with this, not with `+`.
 */
export const apply = <Row, A extends number>(
  aggregate: Group<Row, A>,
  total: NoInfer<A>,
  delta: NoInfer<A>,
): A => exactTotal(aggregate, [total, delta]) as A

/** Exact O(1) delta for inserting `row`: `next = apply(aggregate, prev, insertDelta(aggregate, row))`. */
export const insertDelta = <Row, A extends number>(
  aggregate: Group<Row, A>,
  row: NoInfer<Row>,
): A => contributionOf(aggregate, row)

/** Exact O(1) delta for deleting `row`. */
export const deleteDelta = <Row, A extends number>(
  aggregate: Group<Row, A>,
  row: NoInfer<Row>,
): A => (0 - contributionOf(aggregate, row)) as A

/**
 * Exact O(1) delta for updating `before` to `after`, refused
 * `unsafe-integer` where the difference leaves ±(2^53−1): `replaceTotal`
 * keeps the exact total there.
 */
export const updateDelta = <Row, A extends number>(
  aggregate: Group<Row, A>,
  before: NoInfer<Row>,
  after: NoInfer<Row>,
): A => {
  const [was, now] = [contributionOf(aggregate, before), contributionOf(aggregate, after)]
  if (!Number.isSafeInteger(was) || !Number.isSafeInteger(now)) {
    return exactTotal(aggregate, [now, -was]) as A
  }
  const delta = BigInt(now) - BigInt(was)
  if (delta > SAFE_TOTAL || delta < -SAFE_TOTAL) {
    throw new Node.Refusal({
      reason: 'unsafe-integer',
      at: `Rows.${foldNames[aggregate._tag]}`,
      detail: 'the update delta is past ±(2^53−1); replaceTotal keeps the exact total',
    })
  }
  return Number(delta) as A
}

/**
 * The total with `before` replaced by `after`, computed as one exact
 * integer expression. Use this where the difference of the two may leave
 * ±(2^53−1) while their total stays inside it.
 */
export const replaceTotal = <Row, A extends number>(
  aggregate: Group<Row, A>,
  total: NoInfer<A>,
  before: NoInfer<Row>,
  after: NoInfer<Row>,
): A =>
  exactTotal(aggregate, [
    total,
    -contributionOf(aggregate, before),
    contributionOf(aggregate, after),
  ]) as A

/**
 * O(1) fold of a newly inserted `row` into `current`. A value `every` or
 * `any` has already settled stays, so a row whose predicate refuses is not
 * asked; otherwise the row is folded as the kernel folds it.
 */
export const insertStep = <G extends Semilattice<never>>(
  aggregate: G,
  current: G['identity'],
  row: RowOf<G>,
): G['identity'] => {
  const one = (): unknown => evaluate(aggregate, [row])
  const kind: Semilattice<never> = aggregate
  // cast: each arm answers in its aggregate's own value type, as `identity` is
  return Match.valueTags(kind, {
    Min: () => extremum(current as Option.Option<number>, one(), (a, b) => a < b),
    Max: () => extremum(current as Option.Option<number>, one(), (a, b) => a > b),
    Every: () => (current === false ? current : one()),
    Any: () => (current === true ? current : one()),
  }) as G['identity']
}

const extremum = (
  current: Option.Option<number>,
  found: unknown,
  better: (a: number, b: number) => boolean,
): Option.Option<number> =>
  Option.match(found as Option.Option<number>, {
    onNone: () => current,
    onSome: value =>
      Option.isSome(current) && !better(value, current.value) ? current : Option.some(value),
  })
