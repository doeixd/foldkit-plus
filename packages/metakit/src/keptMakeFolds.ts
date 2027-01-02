/**
 * Pure value definitions for kept outcomes and kept folds (`sum`, `count`,
 * `min`, `max`, `every`, `any`, custom `reduce`, and `fromAggregate`).
 * Imports no reader.
 */
import { givenPolicy } from './optionReads.js'
import { Match, Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import type { Runnable as RunnableAggregate } from './aggregatesRun.js'
import type * as Expr from './expr.js'
import { askTable } from './implementationTable.js'
import { isIntCheck } from './intCheck.js'
import { type Authentic, isAuthentic, made } from './made.js'
import * as Node from './node.js'
import type { CommutativeMonoid } from './ops/arr.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { refuseCallsApart } from './ops/passedOn.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { KeptTypeId, keptRecord, type KeptVariance } from './keptVariance.js'
import * as Path from './path.js'
import type { PathAccessor, Read } from './path.js'
import { nodeOf } from './term.js'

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

/** The builder root, even if the term ignores its row. */
export type Input = Path.AnyPath

interface RowSignature<in Row, out Out> {
  readonly _phantom?: (row: Row) => Out
}

interface DeclaredRow {
  readonly input: Input
  readonly node: Node.Node
  readonly binder: undefined
}

interface BoundRow {
  readonly input?: never
  readonly node: Node.Node
  readonly binder: Node.Binder
  readonly implementations: Authentic<Node.ForeignImplementations>
}

/** A builder's term reads its own root. An extracted term is bound by its fold. */
export type RowTerm<Row, Out> = RowSignature<Row, Out> &
  Authentic<DeclaredRow | Pick<BoundRow, 'node' | 'binder' | 'input'>>

/** A bound row always carries the table of the expression it came from. */
export const bindRow = (
  node: Node.Node,
  binder: Node.Binder,
  implementations: Authentic<Node.ForeignImplementations>,
): Authentic<BoundRow> => made('row-term', { node, binder, implementations })

const isRow = (term: RowTerm<never, unknown>): term is Authentic<DeclaredRow | BoundRow> =>
  isAuthentic('row-term', term)

/** Only a term created here can supply a row's scope. */
export const rowBinding = (term: RowTerm<never, unknown>): BoundRow | undefined => {
  if (!isRow(term)) throw Node.unmadePart('Kept', 'the kept row term')
  return term.binder === undefined ? undefined : term
}

const rowTerm = <Row, Out>(input: Input, node: Node.Node): RowTerm<Row, Out> => {
  refuseCallsApart(node)
  return made('row-term', { input, node, binder: undefined })
}

const termFromExpr = <Row, Out>(input: Input, expr: Expr.Expr<Row, Out>): RowTerm<Row, Out> =>
  rowTerm(input, nodeOf(expr))

export const termFromBuilder = <S extends Schema.Top, Out>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], Out>,
): RowTerm<S['Type'], Out> => {
  const input = Path.forSchema(rowSchema)
  return termOver(input, build(input))
}

/** The term of `built`, which a builder gave of the root `input`. */
export const termOver = <Row, Out>(input: Input, built: ExprInput<Row, Out>): RowTerm<Row, Out> =>
  rowTerm(input, toNode(built))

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
export interface KeptSumSpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, number>
  readonly _tag: 'Sum'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly integerOnly: boolean
}

/** Kept count of rows (optional filter predicate). */
export interface KeptCountSpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, number>
  readonly _tag: 'Count'
  readonly where?: RowTerm<Row, boolean | null> | undefined
}

/** Kept minimum of a numeric expression (`Option.none()` when empty or all null). */
export interface KeptMinSpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, Option.Option<number>>
  readonly _tag: 'Min'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  /** Give the answer as `Arr.min` evaluates, a number or `null`, not an `Option`: what `Kept.fromExpr` builds. */
  readonly nullable?: true | undefined
}

/** Kept maximum of a numeric expression (`Option.none()` when empty or all null). */
export interface KeptMaxSpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, Option.Option<number>>
  readonly _tag: 'Max'
  readonly value: RowTerm<Row, number | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  /** Give the answer as `Arr.max` evaluates, a number or `null`, not an `Option`: what `Kept.fromExpr` builds. */
  readonly nullable?: true | undefined
}

/** Kept universal quantifier (`true` when empty; settles past refused rows once any fails). */
export interface KeptEverySpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, boolean>
  readonly _tag: 'Every'
  readonly where: RowTerm<Row, boolean | null>
}

/** Kept existential quantifier (`false` when empty; settles past refused rows once any holds). */
export interface KeptAnySpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, boolean>
  readonly _tag: 'Any'
  readonly where: RowTerm<Row, boolean | null>
}

/** Kept custom commutative-monoid `reduce` fold gated by `rewritePolicy`. */
export interface KeptReduceSpec<in Row, out V> {
  readonly [KeptTypeId]: KeptVariance<Row, V>
  readonly _tag: 'Reduce'
  readonly op: Node.ForeignOp
  readonly value: RowTerm<Row, V | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
  readonly implementations: Authentic<Node.ForeignImplementations>
  readonly rewritePolicy?: Authentic<ForeignRewritePolicy> | undefined
}

/** The one maker of a kept `reduce` fold: frozen, with the table and the policy its caller asked about. */
export const madeReduce = <Row, V>(
  parts: Omit<KeptReduceSpec<Row, V>, typeof KeptTypeId | '_tag'>,
): Authentic<KeptReduceSpec<Row, V>> =>
  made('reduction', { [KeptTypeId]: keptRecord, _tag: 'Reduce', ...parts } as const)

/** `spec`, once it is found to be one `madeReduce` made; throws the refusal that names `caller`. */
export const askReduce = <Row, V>(
  spec: KeptReduceSpec<Row, V>,
  caller: string,
): Authentic<KeptReduceSpec<Row, V>> => {
  if (!isAuthentic('reduction', spec)) throw Node.unmadePart(caller, 'the kept reduce fold')
  return spec
}

/** Kept value at the unique matching row (`null` on 0 matches, refuses `'ambiguous'` on >1). */
export interface KeptTheSpec<in Row, out V> {
  readonly [KeptTypeId]: KeptVariance<Row, V | null>
  readonly _tag: 'The'
  readonly value: RowTerm<Row, V>
  readonly where?: RowTerm<Row, boolean | null> | undefined
}

/** Kept count of distinct non-null scalar values (`0` when empty). */
export interface KeptCountDistinctSpec<in Row> {
  readonly [KeptTypeId]: KeptVariance<Row, number>
  readonly _tag: 'CountDistinct'
  readonly value: RowTerm<Row, string | number | boolean | null>
  readonly where?: RowTerm<Row, boolean | null> | undefined
}

/** Any kept fold over `Row` whose result is `Out`. */
export type FoldSpec<Row, Out = unknown> = (
  | KeptSumSpec<Row>
  | KeptCountSpec<Row>
  | KeptCountDistinctSpec<Row>
  | KeptMinSpec<Row>
  | KeptMaxSpec<Row>
  | KeptEverySpec<Row>
  | KeptAnySpec<Row>
  | KeptTheSpec<Row, unknown>
  | KeptReduceSpec<Row, unknown>
) & { readonly [KeptTypeId]: KeptVariance<Row, Out> }

/** Any kept fold that reads rows of `Row`: what a consumer that hands it those rows takes. */
export type FoldOver<Row> = FoldSpec<Row, unknown>

/** Any kept fold. */
export type FoldSpecTop = FoldOver<never>

/** Define a kept `sum` fold from a Schema and row expression builder. */
export const sum = <S extends Schema.Top>(
  rowSchema: S,
  build: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], number | null>,
  where?: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptSumSpec<S['Type']> => {
  const value = termFromBuilder(rowSchema, build)
  return {
    [KeptTypeId]: keptRecord,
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
  [KeptTypeId]: keptRecord,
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
  [KeptTypeId]: keptRecord,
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
  [KeptTypeId]: keptRecord,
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
  [KeptTypeId]: keptRecord,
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
  [KeptTypeId]: keptRecord,
  _tag: 'Max',
  value: termFromBuilder(rowSchema, build),
  ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
})

/** Define a kept `every` quantifier over rows. */
export const every = <S extends Schema.Top>(
  rowSchema: S,
  where: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptEverySpec<S['Type']> => ({
  [KeptTypeId]: keptRecord,
  _tag: 'Every',
  where: termFromBuilder(rowSchema, where),
})

/** Define a kept `any` quantifier over rows. */
export const any = <S extends Schema.Top>(
  rowSchema: S,
  where: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): KeptAnySpec<S['Type']> => ({
  [KeptTypeId]: keptRecord,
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
  ) => ExprInput<S['Type'], Read<Schema.Schema.Type<O['descriptor']['result']>> | null>,
  implementations: Node.ForeignImplementations,
  options?: KeptReduceOptions<S['Type']>,
): KeptReduceSpec<S['Type'], Read<Schema.Schema.Type<O['descriptor']['result']>>> => {
  const rewritePolicy = givenPolicy(options)
  const where = options?.where
  const { descriptor } = op
  if (!isAuthentic('op', descriptor)) throw Node.unmadeOp(descriptor)
  const { claims } = descriptor
  if (
    descriptor.args.length !== 2 ||
    claims?.commutative !== true ||
    claims?.associative !== true ||
    claims?.identity === undefined ||
    claims.identity.side !== 'both'
  ) {
    throw new Error(
      `[metakit] Kept.reduce: "${Node.foreignName(descriptor)}" must be a binary commutative monoid with a two-sided identity`,
    )
  }
  return madeReduce({
    op: descriptor,
    value: termFromBuilder(rowSchema, value),
    ...(where === undefined ? {} : { where: termFromBuilder(rowSchema, where) }),
    implementations: askTable(implementations, 'Kept.reduce'),
    rewritePolicy,
  })
}

/** Convert a `@doeixd/metakit/aggregates` value (`Rows.sum/count/min/max/every/any`) into a kept `FoldSpec`. */
export const fromAggregate = <S extends Schema.Top>(
  aggregate: RunnableAggregate<NoInfer<S['Type']>> & { readonly rowSchema: S },
): FoldSpec<S['Type'], unknown> => {
  type Row = S['Type']
  const input = Path.forSchema(aggregate.rowSchema)
  return Match.valueTags(aggregate, {
    Sum: ({ contribution }): FoldSpec<Row, number> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Sum',
      value: termFromExpr(input, contribution),
      integerOnly: isIntegerNode(nodeOf(contribution)),
    }),
    Count: ({ predicate }): FoldSpec<Row, number> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Count',
      ...(Option.isSome(predicate) ? { where: termFromExpr(input, predicate.value) } : {}),
    }),
    Min: ({ expr }): FoldSpec<Row, Option.Option<number>> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Min',
      value: termFromExpr(input, expr),
    }),
    Max: ({ expr }): FoldSpec<Row, Option.Option<number>> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Max',
      value: termFromExpr(input, expr),
    }),
    Every: ({ expr }): FoldSpec<Row, boolean> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Every',
      where: termFromExpr(input, expr),
    }),
    Any: ({ expr }): FoldSpec<Row, boolean> => ({
      [KeptTypeId]: keptRecord,
      _tag: 'Any',
      where: termFromExpr(input, expr),
    }),
  })
}

/** Helper to wrap a literal or path into a typed `Expr` for callers. */
export const rowExpr = <Row, Out>(
  rowSchema: Schema.Codec<Row, unknown, unknown, unknown>,
  build: ($: PathAccessor<Row, Row>) => ExprInput<Row, Out>,
): Expr.Expr<Row, Out> => wrap<Row, Out>(toNode(build(Path.forSchema(rowSchema))))
