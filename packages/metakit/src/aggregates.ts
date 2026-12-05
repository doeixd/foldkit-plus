/**
 * Cross-record Aggregates (`@doeixd/metakit/aggregates`). This module evaluates in
 * memory and imports no SQL, so a page can use it; `@doeixd/metakit/aggregates/sql`
 * compiles the same aggregates to SQL. What each keeps is not declared here:
 * it is read off the fold's row of `foldProperties`.
 *
 * - **Totals** (`Rows.sum`, `Rows.count`): the folds `sum` and `count` are
 *   commutative, associative and invertible over the integers, so an insert,
 *   update or delete moves the value by an O(1) delta (`new - old`), starting
 *   from the fold's identity. The delta is exact only over that domain, so
 *   the contribution must be integer-valued (a `Schema.Int`, `Money` or
 *   `Decimal` field, or integer arithmetic over them): floating-point
 *   addition is not invertible (`0.1 + 0.2 + 0.3 - 0.2` is
 *   `0.4000000000000001`). A difference of two safe totals may leave the safe
 *   range itself, so `updateDelta` refuses it and `replaceTotal` computes the
 *   exact next total instead. The symbolic deltas let `Prove.transition` prove
 *   a rule over any number of rows.
 * - **Extremes and tests** (`Rows.min`, `Rows.max`, `Rows.every`,
 *   `Rows.any`): their folds are not invertible, so an insert is O(1) while
 *   deleting or updating the extremum rescans the rows.
 *
 * Missing values follow SQL: `sum`, `min` and `max` skip a `null`
 * contribution, `count` with a predicate and `any` count an unknown predicate
 * as false, and `every` counts it as failing (`coalesce(p, false)`).
 *
 * `evaluate` is the kernel's fold of the same body over the rows (`Arr.sum`,
 * `Arr.any` and the rest), so an aggregate and that fold in an expression
 * give one answer: `any` and `every` settle past a row whose predicate
 * refuses, `sum`, `min` and `max` refuse `non-finite` where a value is NaN or
 * an infinity, and a value its Schema rejects gets the fold's answer.
 */
import { Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import { evaluate as evaluateTerm } from './exprRead.js'
import { lift, lit, when } from './exprTerms.js'
import { isIntCheck } from './intCheck.js'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { evalNode } from './ops/eval.js'
import { anyFold, countFold, everyFold, maxFold, minFold, sumFold } from './ops/folds.js'
import * as Num from './ops/num.js'
import * as Opt from './ops/opt.js'
import * as Path from './path.js'
import type { PathAccessor } from './path.js'
import { foldProperties } from './properties.js'

interface GroupAggregate<Row, A extends number> {
  /** The total over no row: the fold's identity. */
  readonly identity: A
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  /** Per-row contribution expression (for `count`, `1` or `if pred then 1 else 0`). */
  readonly contribution: Expr.Expr<Row, A>
  /** Evaluate the aggregate over a concrete array of rows. */
  readonly evaluate: (rows: ReadonlyArray<Row>) => A
  /**
   * The total after a delta: `total + delta`, throwing the `Refusal`
   * `unsafe-integer` (as `Expr.eval` does) where it leaves ±(2^53−1), as the
   * fold over the rows is refused there. Keep a total with this, not with `+`.
   */
  readonly apply: (total: A, delta: A) => A
  /** Exact O(1) delta for inserting `row`: `next = prev + insertDelta(row)`. */
  readonly insertDelta: (row: Row) => A
  /** Exact O(1) delta for deleting `row`: `next = prev + deleteDelta(row)`. */
  readonly deleteDelta: (row: Row) => A
  /** Exact O(1) delta for updating `before` to `after`: `next = prev + updateDelta(before, after)`. */
  readonly updateDelta: (before: Row, after: Row) => A
  /**
   * The total with `before` replaced by `after`, computed as one exact
   * integer expression. Use this where the difference of the two may leave
   * ±(2^53−1) while their total stays inside it.
   */
  readonly replaceTotal: (total: A, before: Row, after: Row) => A
  /** Symbolic delta of `insert(row)` over `{ row }`, for unbounded Zone and Z3 proofs. */
  readonly symbolicInsertDelta: Expr.Expr<{ readonly row: Row }, number>
  /** Symbolic delta of `update(before -> after)` over `{ before, after }`. */
  readonly symbolicUpdateDelta: Expr.Expr<{ readonly before: Row; readonly after: Row }, number>
}

/** `Rows.sum`: the sum of an integer-valued contribution (`0` when empty). */
export interface Sum<Row, A extends number> extends GroupAggregate<Row, A> {
  readonly _tag: 'Sum'
}

/** `Rows.count`: the number of rows, or of rows whose predicate is true. */
export interface Count<Row> extends GroupAggregate<Row, number> {
  readonly _tag: 'Count'
  readonly predicate: Option.Option<Expr.Expr<Row, boolean>>
}

interface SemilatticeAggregate<Row, A, E> {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly expr: Expr.Expr<Row, E>
  /** Evaluate over a concrete array of rows. */
  readonly evaluate: (rows: ReadonlyArray<Row>) => A
  /** O(1) fold of a newly inserted `row` into the current value. */
  readonly insertStep: (current: A, row: Row) => A
}

/** `Rows.min`: the smallest non-null value (`Option.none()` when there is none). */
export interface Min<Row> extends SemilatticeAggregate<Row, Option.Option<number>, number> {
  readonly _tag: 'Min'
}

/** `Rows.max`: the largest non-null value (`Option.none()` when there is none). */
export interface Max<Row> extends SemilatticeAggregate<Row, Option.Option<number>, number> {
  readonly _tag: 'Max'
}

/** `Rows.every`: true when no row's predicate is false or unknown (true when empty). */
export interface Every<Row> extends SemilatticeAggregate<Row, boolean, boolean> {
  readonly _tag: 'Every'
}

/** `Rows.any`: true when some row's predicate is true (false when empty). */
export interface Any<Row> extends SemilatticeAggregate<Row, boolean, boolean> {
  readonly _tag: 'Any'
}

export type Aggregate<Row> =
  | Sum<Row, number>
  | Count<Row>
  | Min<Row>
  | Max<Row>
  | Every<Row>
  | Any<Row>

const isIntegerAst = (ast: SchemaAST.AST): boolean => {
  if (SchemaAST.isNumber(ast)) return (ast.checks ?? []).some(isIntCheck)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(member => !SchemaAST.isNull(member))
    return present.length > 0 && present.every(isIntegerAst)
  }
  return false
}

const integerOps: ReadonlySet<string> = new Set<Node.CoreOpId>([
  'num.add',
  'num.sub',
  'num.mul',
  'num.neg',
  'num.mulScaled',
])

const firstNonInteger = (nodes: ReadonlyArray<Node.Node>): Option.Option<Node.Node> => {
  for (const each of nodes) {
    const part = nonIntegerPart(each)
    if (Option.isSome(part)) return part
  }
  return Option.none()
}

/**
 * The first part of `node` that may take a value other than a safe integer
 * or null, or none where every value it can take is one: what the refusal
 * of a contribution names.
 */
const nonIntegerPart = (node: Node.Node): Option.Option<Node.Node> =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value === null || Number.isSafeInteger(value) ? Option.none() : Option.some(node),
    Path: ({ ast }) => (Option.exists(ast, isIntegerAst) ? Option.none() : Option.some(node)),
    Call: ({ op, args }) =>
      op.id === 'str.len' || op.id === 'arr.count'
        ? Option.none()
        : integerOps.has(op.id)
          ? firstNonInteger(args)
          : Option.some(node),
    If: ({ then, otherwise }) => firstNonInteger([then, otherwise]),
    Match: ({ cases, otherwise }) =>
      firstNonInteger([...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)]),
    Opaque: () => Option.some(node),
    Rows: ({ fold: { id: fold }, value }) =>
      fold === 'count'
        ? Option.none()
        : fold === 'sum' || fold === 'min' || fold === 'max'
          ? Option.match(value, { onNone: () => Option.some(node), onSome: nonIntegerPart })
          : Option.some(node),
  })

/** A part `nonIntegerPart` found, named as a refusal names it: no term is printed whole. */
const partText = (part: Node.Node): string =>
  Node.$match(part, {
    Lit: ({ value }) => (typeof value === 'bigint' ? `${value}n` : JSON.stringify(value)),
    Path: ({ segments }) => Path.format(segments),
    Call: ({ op }) => `a call of ${op.id}`,
    If: () => 'a conditional',
    Match: () => 'a match',
    Opaque: ({ name }) => `the opaque term ${name}`,
    Rows: ({ fold }) => `${fold.id} over rows`,
  })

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

const SAFE_TOTAL = BigInt(Number.MAX_SAFE_INTEGER)

/**
 * The total of `values` as the kernel's `sum` gives it: exact by integers
 * where each is a safe integer, refused `unsafe-integer` past ±(2^53−1);
 * otherwise (a value its Schema rejects, such as a fraction in an `Int`
 * field) the sum of the doubles, refused `non-finite` where it is not finite.
 */
const exactTotal = (fold: string, values: ReadonlyArray<number>): number => {
  if (values.every(Number.isSafeInteger)) {
    const total = values.reduce((acc, value) => acc + BigInt(value), 0n)
    if (total > SAFE_TOTAL || total < -SAFE_TOTAL) {
      throw new Node.Refusal({
        reason: 'unsafe-integer',
        at: `Rows.${fold}`,
        detail: 'the total is past ±(2^53−1)',
      })
    }
    return Number(total)
  }
  const total = values.reduce((acc, value) => acc + value, 0)
  if (!Number.isFinite(total)) {
    throw new Node.Refusal({
      reason: 'non-finite',
      at: `Rows.${fold}`,
      detail: 'the total is not finite',
    })
  }
  return total === 0 ? 0 : total
}

/**
 * A total kept by deltas: exact only where the fold is commutative,
 * associative and invertible, and only over the domain each holds over, so a
 * contribution outside it is refused here, because its deltas would drift.
 */
const groupAggregate = <Row, A extends number>(
  fold: 'sum' | 'count',
  rowSchema: Schema.Top,
  contribution: Expr.Expr<Row, A>,
  evaluate: (rows: ReadonlyArray<unknown>) => unknown,
): GroupAggregate<Row, A> => {
  const { identity, commutative, associative, invertible } = foldProperties[fold]
  const domains = [commutative?.over, associative?.over, invertible?.over]
  if (identity === undefined || domains.includes(undefined)) {
    throw new Error(`[metakit] Rows.${fold}: its fold keeps no total by deltas`)
  }
  const part = domains.includes('integers') ? nonIntegerPart(contribution.node) : Option.none()
  if (Option.isSome(part)) {
    throw new Error(
      `[metakit] Rows.${fold} needs an integer-valued contribution (a Schema.Int, Money or Decimal field, integer literals, and + - * over them), and ${partText(part.value)} in it may not be an integer: its O(1) deltas are exact only over integers`,
    )
  }
  const zero = identity.value as A
  // A plain number keeps `null.coalesce`'s environment the row's alone: a generic
  // `A` leaves its `EnvOfInput` unresolved.
  const missing = zero as number
  // SQL `SUM` skips a null; a missing contribution moves nothing.
  const valueOf = (row: Row): A => {
    const value = evaluateTerm(contribution, row)
    return isMissing(value) ? zero : value
  }
  const liftTo = <Key extends string>(key: Key) =>
    lift(Path.field<{ readonly [K in Key]: Row }, Key>(key), contribution)
  // The interface promises a number; `A` here is the generic contribution type,
  // whose `null` handling is settled by `null.coalesce` below.
  const liftNumber = <Key extends string>(key: Key) =>
    liftTo(key) as Expr.Expr<{ readonly [K in Key]: Row }, number>
  return {
    identity: zero,
    // cast: Schema.Top has Type unknown; Row is the Type the caller's expression promises.
    rowSchema: rowSchema as Schema.Codec<Row, unknown, unknown, unknown>,
    contribution,
    evaluate: evaluate as (rows: ReadonlyArray<Row>) => A,
    apply: (total, delta) => exactTotal(fold, [total, delta]) as A,
    insertDelta: valueOf,
    deleteDelta: row => (0 - valueOf(row)) as A,
    updateDelta: (before, after) => {
      const [was, now] = [valueOf(before), valueOf(after)]
      if (!Number.isSafeInteger(was) || !Number.isSafeInteger(now)) {
        return exactTotal(fold, [now, -was]) as A
      }
      const delta = BigInt(now) - BigInt(was)
      if (delta > SAFE_TOTAL || delta < -SAFE_TOTAL) {
        throw new Node.Refusal({
          reason: 'unsafe-integer',
          at: `Rows.${fold}`,
          detail: 'the update delta is past ±(2^53−1); replaceTotal keeps the exact total',
        })
      }
      return Number(delta) as A
    },
    replaceTotal: (total, before, after) =>
      exactTotal(fold, [total, -valueOf(before), valueOf(after)]) as A,
    symbolicInsertDelta: Opt.getOrElse(liftNumber('row'), missing),
    symbolicUpdateDelta: Num.sub(
      Opt.getOrElse(liftNumber('after'), missing),
      Opt.getOrElse(liftNumber('before'), missing),
    ),
  }
}

/**
 * The sum of an integer-valued contribution over the rows (`0` when empty; a
 * `null` contribution adds nothing). The contribution must read only
 * integer-valued fields (`Schema.Int`, `Money`, `Decimal`) and integer
 * literals through `+`, `-`, `*`, negation, `if` and `match`; anything else
 * is refused, because its deltas would drift.
 */
export const sum = <S extends Schema.Top, A extends number>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], A | null>,
): Sum<S['Type'], A> => {
  const contribution = wrap<S['Type'], A>(toNode(build(Path.forSchema(rowSchema))))
  return {
    _tag: 'Sum',
    ...groupAggregate(
      'sum',
      rowSchema,
      contribution,
      kernelFold(sumFold, { value: contribution.node }),
    ),
  }
}

/** The number of rows, or of rows whose predicate is true. */
export const count = <S extends Schema.Top>(
  rowSchema: S,
  predicate?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Count<S['Type']> => {
  type Row = S['Type']
  const pred =
    predicate === undefined
      ? Option.none<Expr.Expr<Row, boolean>>()
      : Option.some(wrap<Row, boolean>(toNode(predicate(Path.forSchema(rowSchema)))))
  const contribution: Expr.Expr<Row, number> = Option.match(pred, {
    onNone: () => lit(1),
    onSome: p => when(p, { then: 1, else: 0 }),
  })
  const evaluate = kernelFold(
    countFold,
    Option.match(pred, { onNone: () => ({}), onSome: p => ({ where: p.node }) }),
  )
  return {
    _tag: 'Count',
    predicate: pred,
    ...groupAggregate('count', rowSchema, contribution, evaluate),
  }
}

const extremum = <Row>(
  fold: Node.Fold,
  rowSchema: Schema.Top,
  expr: Expr.Expr<Row, number>,
  better: (a: number, b: number) => boolean,
): SemilatticeAggregate<Row, Option.Option<number>, number> => {
  const of = kernelFold(fold, { value: expr.node })
  const evaluate = (rows: ReadonlyArray<Row>) => Option.fromNullOr(of(rows) as number | null)
  return {
    // cast: Schema.Top has Type unknown; Row is the Type the caller's expression promises.
    rowSchema: rowSchema as Schema.Codec<Row, unknown, unknown, unknown>,
    expr,
    evaluate,
    insertStep: (current, row) =>
      Option.match(evaluate([row]), {
        onNone: () => current,
        onSome: value =>
          Option.isSome(current) && !better(value, current.value) ? current : Option.some(value),
      }),
  }
}

/**
 * Semilattice aggregate: the smallest non-null value (`Option.none()` when
 * there is none), refused `non-finite` where a value is NaN or an infinity.
 */
export const min = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
): Min<S['Type']> => ({
  _tag: 'Min',
  ...extremum(minFold, rowSchema, wrap(toNode(build(Path.forSchema(rowSchema)))), (a, b) => a < b),
})

/**
 * Semilattice aggregate: the largest non-null value (`Option.none()` when
 * there is none), refused `non-finite` where a value is NaN or an infinity.
 */
export const max = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
): Max<S['Type']> => ({
  _tag: 'Max',
  ...extremum(maxFold, rowSchema, wrap(toNode(build(Path.forSchema(rowSchema)))), (a, b) => a > b),
})

/**
 * `decisive` is the answer one row settles: `true` for `any`, `false` for
 * `every`. A value already settled stays, whatever the next row gives, so a
 * row whose predicate refuses is not asked; otherwise the row is folded as
 * the kernel folds it, and its refusal is thrown.
 */
const predicateAggregate = <Row>(
  fold: Node.Fold,
  rowSchema: Schema.Top,
  expr: Expr.Expr<Row, boolean>,
  decisive: boolean,
): SemilatticeAggregate<Row, boolean, boolean> => {
  const evaluate = kernelFold(fold, { where: expr.node }) as (rows: ReadonlyArray<Row>) => boolean
  return {
    // cast: Schema.Top has Type unknown; Row is the Type the caller's expression promises.
    rowSchema: rowSchema as Schema.Codec<Row, unknown, unknown, unknown>,
    expr,
    evaluate,
    insertStep: (current, row) => (current === decisive ? current : evaluate([row])),
  }
}

/**
 * Semilattice aggregate: true when every row's predicate is true (true when
 * empty). A row whose predicate is unknown counts as failing. A row whose
 * predicate refuses refuses the whole only where no row fails.
 */
export const every = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Every<S['Type']> => ({
  _tag: 'Every',
  ...predicateAggregate(
    everyFold,
    rowSchema,
    wrap(toNode(build(Path.forSchema(rowSchema)))),
    false,
  ),
})

/**
 * Semilattice aggregate: true when some row's predicate is true (false when
 * empty). A row whose predicate refuses refuses the whole only where no row
 * holds.
 */
export const any = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): Any<S['Type']> => ({
  _tag: 'Any',
  ...predicateAggregate(anyFold, rowSchema, wrap(toNode(build(Path.forSchema(rowSchema)))), true),
})
