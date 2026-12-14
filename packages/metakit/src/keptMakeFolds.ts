/**
 * Pure value definitions for kept outcomes and kept folds (`sum`, `count`,
 * `min`, `max`, `every`, `any`, custom `reduce`, and `fromAggregate`).
 * Imports no reader.
 */
import { Match, Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import type { Runnable as RunnableAggregate } from './aggregatesRun.js'
import type * as Expr from './expr.js'
import { isIntCheck } from './intCheck.js'
import * as Node from './node.js'
import type { CommutativeMonoid } from './ops/arr.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import * as Path from './path.js'
import type { PathAccessor } from './path.js'

/** A kept value or collection's outcome: value, refusal, or incomplete. */
export type KeptOutcome<A> =
  | { readonly _tag: 'Value'; readonly value: A }
  | { readonly _tag: 'Refused'; readonly refusal: Node.Refusal }
  | { readonly _tag: 'Incomplete'; readonly reason: string }

/** Construct a `Value` outcome. */
export const keptValue = <A>(value: A): KeptOutcome<A> => ({ _tag: 'Value', value })

/** Construct a `Refused` outcome. */
export const keptRefused = <A = never>(refusal: Node.Refusal): KeptOutcome<A> => ({
  _tag: 'Refused',
  refusal,
})

/** Construct an `Incomplete` outcome (e.g. top-k over a partial collection). */
export const keptIncomplete = <A = never>(reason: string): KeptOutcome<A> => ({
  _tag: 'Incomplete',
  reason,
})

/** An expression evaluated per row, optionally bound to a `Rows` element binder. */
export interface RowTerm<Row, Out> {
  readonly node: Node.Node
  readonly binder?: Node.Binder | undefined
  readonly _phantom?: (row: Row) => Out
}

export const termFromExpr = <Row, Out>(expr: Expr.Expr<Row, Out>): RowTerm<Row, Out> => ({
  node: expr.node,
})

export const termFromBuilder = <S extends Schema.Top, Out>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], Out>,
): RowTerm<S['Type'], Out> => ({
  node: toNode(build(Path.forSchema(rowSchema))),
})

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

/** Whether `node` can only evaluate to safe integers or null (ignoring runtime schema violations). */
export const isIntegerNode = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || Number.isSafeInteger(value),
    Path: ({ ast }) => Option.exists(ast, isIntegerAst),
    Call: ({ op, args }) =>
      op.id === 'str.len' || op.id === 'arr.count'
        ? true
        : integerOps.has(op.id) && args.every(isIntegerNode),
    If: ({ then, otherwise }) => isIntegerNode(then) && isIntegerNode(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isIntegerNode(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isIntegerNode }),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, value }) =>
      fold === 'count' || fold === 'countDistinct'
        ? true
        : (fold === 'sum' || fold === 'min' || fold === 'max') &&
          Option.exists(value, isIntegerNode),
  })

/** Kept sum of a numeric expression (optional filter predicate). */
export interface KeptSumSpec<Row> {
  readonly _tag: 'Sum'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly integerOnly: boolean
  readonly _out?: number
}

/** Kept count of rows (optional filter predicate). */
export interface KeptCountSpec<Row> {
  readonly _tag: 'Count'
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly _out?: number
}

/** Kept minimum of a numeric expression (`Option.none()` when empty or all null). */
export interface KeptMinSpec<Row> {
  readonly _tag: 'Min'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  /** Give the answer as `Arr.min` evaluates, a number or `null`, not an `Option`: what `Kept.fromExpr` builds. */
  readonly nullable?: true | undefined
  readonly _out?: Option.Option<number>
}

/** Kept maximum of a numeric expression (`Option.none()` when empty or all null). */
export interface KeptMaxSpec<Row> {
  readonly _tag: 'Max'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  /** Give the answer as `Arr.max` evaluates, a number or `null`, not an `Option`: what `Kept.fromExpr` builds. */
  readonly nullable?: true | undefined
  readonly _out?: Option.Option<number>
}

/** Kept universal quantifier (`true` when empty; settles past refused rows once any fails). */
export interface KeptEverySpec<Row> {
  readonly _tag: 'Every'
  readonly where: RowTerm<Row, boolean | null>
  readonly _out?: boolean
}

/** Kept existential quantifier (`false` when empty; settles past refused rows once any holds). */
export interface KeptAnySpec<Row> {
  readonly _tag: 'Any'
  readonly where: RowTerm<Row, boolean | null>
  readonly _out?: boolean
}

/** Kept custom commutative-monoid `reduce` fold gated by `rewritePolicy`. */
export interface KeptReduceSpec<Row, V> {
  readonly _tag: 'Reduce'
  readonly op: Node.ForeignOp
  readonly value: RowTerm<Row, V | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly implementations: Node.ForeignImplementations
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
  readonly _out?: V
}

/** Kept value at the unique matching row (`null` on 0 matches, refuses `'ambiguous'` on >1). */
export interface KeptTheSpec<Row, V> {
  readonly _tag: 'The'
  readonly value: RowTerm<Row, V>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly _out?: V | null
}

/** Kept count of distinct non-null scalar values (`0` when empty). */
export interface KeptCountDistinctSpec<Row> {
  readonly _tag: 'CountDistinct'
  readonly value: RowTerm<Row, string | number | boolean | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly _out?: number
}

/** Any kept fold specification over `Row` producing `Out`. */
export type FoldSpec<Row, Out = unknown> =
  | KeptSumSpec<Row>
  | KeptCountSpec<Row>
  | KeptCountDistinctSpec<Row>
  | KeptMinSpec<Row>
  | KeptMaxSpec<Row>
  | KeptEverySpec<Row>
  | KeptAnySpec<Row>
  | KeptTheSpec<Row, Out>
  | KeptReduceSpec<Row, Out>

/** Output type of a `FoldSpec`. */
export type FoldOutput<F> =
  F extends KeptSumSpec<never>
    ? number
    : F extends KeptCountSpec<never>
      ? number
      : F extends KeptCountDistinctSpec<never>
        ? number
        : F extends KeptMinSpec<never>
          ? Option.Option<number>
          : F extends KeptMaxSpec<never>
            ? Option.Option<number>
            : F extends KeptEverySpec<never>
              ? boolean
              : F extends KeptAnySpec<never>
                ? boolean
                : F extends KeptTheSpec<never, infer V>
                  ? V | null
                  : F extends KeptReduceSpec<never, infer V>
                    ? V
                    : never

/** Define a kept `sum` fold from a Schema and row expression builder. */
export const sum = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptSumSpec<S['Type']> => {
  const value = termFromBuilder(rowSchema, build)
  return {
    _tag: 'Sum',
    value,
    ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
    integerOnly: isIntegerNode(value.node),
  }
}

/** Define a kept `count` fold, optionally filtered by a row predicate. */
export const count = <S extends Schema.Top>(
  rowSchema?: S,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptCountSpec<S extends Schema.Top ? S['Type'] : unknown> => ({
  _tag: 'Count',
  ...(rowSchema !== undefined && where !== undefined
    ? { where: termFromBuilder(rowSchema, where) }
    : {}),
})

/** Define a kept `the` fold returning the unique matching row's value (`null` on 0, `'ambiguous'` on >1). */
export const the = <S extends Schema.Top, V>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], V>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptTheSpec<S['Type'], V> => ({
  _tag: 'The',
  value: termFromBuilder(rowSchema, build),
  ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
})

/** Define a kept `countDistinct` fold over non-null scalar values. */
export const countDistinct = <S extends Schema.Top>(
  rowSchema: S,
  build: (
    $: PathAccessor<S['Type'], S['Type']>,
  ) => ExprInput<S['Type'], string | number | boolean | null>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptCountDistinctSpec<S['Type']> => ({
  _tag: 'CountDistinct',
  value: termFromBuilder(rowSchema, build),
  ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
})

/** Define a kept `min` fold backed by a persistent order-statistic B-tree. */
export const min = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptMinSpec<S['Type']> => ({
  _tag: 'Min',
  value: termFromBuilder(rowSchema, build),
  ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
})

/** Define a kept `max` fold backed by a persistent order-statistic B-tree. */
export const max = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptMaxSpec<S['Type']> => ({
  _tag: 'Max',
  value: termFromBuilder(rowSchema, build),
  ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
})

/** Define a kept `every` quantifier over rows. */
export const every = <S extends Schema.Top>(
  rowSchema: S,
  where: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptEverySpec<S['Type']> => ({
  _tag: 'Every',
  where: termFromBuilder(rowSchema, where),
})

/** Define a kept `any` quantifier over rows. */
export const any = <S extends Schema.Top>(
  rowSchema: S,
  where: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptAnySpec<S['Type']> => ({
  _tag: 'Any',
  where: termFromBuilder(rowSchema, where),
})

/** Options for a kept custom `reduce` fold. */
export interface KeptReduceOptions<Row> {
  readonly where?: ($: PathAccessor<Row, Row>) => ExprInput<Row, boolean | null>
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

/** Define a kept custom `reduce` fold over a declared commutative-monoid `Operation`. */
export const reduce = <S extends Schema.Top, O extends CommutativeMonoid>(
  rowSchema: S,
  op: O,
  value: (
    $: PathAccessor<S['Type'], S['Type']>,
  ) => ExprInput<S['Type'], Schema.Schema.Type<O['descriptor']['result']> | null>,
  implementations: Node.ForeignImplementations,
  options?: KeptReduceOptions<S['Type']>,
): KeptReduceSpec<S['Type'], Schema.Schema.Type<O['descriptor']['result']>> => {
  const { claims } = op.descriptor
  if (
    op.descriptor.args.length !== 2 ||
    claims?.commutative !== true ||
    claims?.associative !== true ||
    claims?.identity === undefined ||
    claims.identity.side !== 'both'
  ) {
    throw new Error(
      `[metakit] Kept.reduce: "${Node.foreignName(op.descriptor)}" must be a binary commutative monoid with a two-sided identity`,
    )
  }
  return {
    _tag: 'Reduce',
    op: op.descriptor,
    value: termFromBuilder(rowSchema, value),
    ...(options?.where === undefined ? {} : { where: termFromBuilder(rowSchema, options.where) }),
    implementations,
    rewritePolicy: options?.rewritePolicy,
  }
}

/** Convert a `@doeixd/metakit/aggregates` value (`Rows.sum/count/min/max/every/any`) into a kept `FoldSpec`. */
export const fromAggregate = <Row>(aggregate: RunnableAggregate<Row>): FoldSpec<Row, unknown> =>
  Match.valueTags(aggregate, {
    Sum: ({ contribution }): FoldSpec<Row, number> => ({
      _tag: 'Sum',
      value: termFromExpr(contribution),
      integerOnly: isIntegerNode(contribution.node),
    }),
    Count: ({ predicate }): FoldSpec<Row, number> => ({
      _tag: 'Count',
      ...(Option.isSome(predicate) ? { where: termFromExpr(predicate.value) } : {}),
    }),
    Min: ({ expr }): FoldSpec<Row, Option.Option<number>> => ({
      _tag: 'Min',
      value: termFromExpr(expr),
    }),
    Max: ({ expr }): FoldSpec<Row, Option.Option<number>> => ({
      _tag: 'Max',
      value: termFromExpr(expr),
    }),
    Every: ({ expr }): FoldSpec<Row, boolean> => ({
      _tag: 'Every',
      where: termFromExpr(expr),
    }),
    Any: ({ expr }): FoldSpec<Row, boolean> => ({
      _tag: 'Any',
      where: termFromExpr(expr),
    }),
  })

/** Helper to wrap a literal or path into a typed `Expr` for callers. */
export const rowExpr = <Row, Out>(
  rowSchema: Schema.Codec<Row, unknown, unknown, unknown>,
  build: ($: PathAccessor<Row, Row>) => ExprInput<Row, Out>,
): Expr.Expr<Row, Out> => wrap<Row, Out>(toNode(build(Path.forSchema(rowSchema))))
