/** Value definitions for kept pipelines, the top of every Kept spec and its parts. */
import { isAuthentic } from './made.js'
import { sourceKeys } from './keptSourceKeys.js'
import { Match, Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import type { CollectionOp, CollectionOpTop, ReadOp, JoinOp, JoinOpTop } from './keptMake.js'
import type { FoldOver, FoldSpec, FoldSpecTop, Input } from './keptMakeFolds.js'
import {
  KeptTypeId,
  keptRecord,
  type ChildOf,
  type InOf,
  type KeptVariance,
  type OutOf,
} from './keptVariance.js'
import type { Keyed } from './keyedList.js'
import * as Node from './node.js'
import { dataOf } from './platform.js'
import type * as Path from './path.js'
import { nodeOf, isPath } from './term.js'
import { rawAstOf } from './pathRoot.js'
import { refuseMadeApart } from './ops/passedOn.js'

/**
 * The Schema of the list a pipeline's rows come from: `Arr.keyed(Row, key)`,
 * whose key orders the rows a sort's clauses tie, or `Schema.Array(Row)` for
 * rows keyed as the host hands them in, ordered as scalars.
 */
export type SourceList = Schema.Top & {
  readonly Type: Keyed<unknown, string, unknown> | ReadonlyArray<unknown>
}

/** What a pipeline keeps of its `SourceList`: the declaration, which `Kept.fromExpr` reads from the expression's path. */
export interface KeptSource {
  readonly ast: SchemaAST.AST
}

/** A read's selection, source and terminal observation belong to one extraction. */
export const askRead = <In, Out>(stage: ReadOp<In, Out>): ReadOp<In, Out> => {
  if (!isAuthentic('kept-read', stage)) throw Node.unmadePart('Kept', 'the kept list read')
  return stage
}

/**
 * The root a stage's rows are read from by the next one, for a stage that makes them: a map, a group
 * or a distinct. None for a last stage. A count without a predicate consumes no row.
 */
export const mappedInto = (
  op: CollectionOpTop,
  next: CollectionOpTop | FoldSpecTop | undefined,
): Input | undefined => {
  if (op._tag === 'Read') askRead(op)
  if (
    next === undefined ||
    !(
      (op._tag === 'Read' && (op.plan.kind === 'each' || op.plan.answer === 'whole')) ||
      op._tag === 'Map' ||
      op._tag === 'Group' ||
      op._tag === 'Distinct'
    )
  )
    return undefined
  return termInput(next)
}

/** Refuses a map or a distinct whose row the next stage's Schema would store as another than its term made. */
const refuseInto = (op: CollectionOpTop, next: CollectionOpTop | FoldSpecTop | undefined): void => {
  const into = mappedInto(op, next)
  if (into === undefined) return
  const term = Match.value(op).pipe(
    Match.tags({
      Map: ({ transform }) => transform,
      Distinct: ({ project }) => project,
    }),
    Match.orElse(() => undefined),
  )
  if (term !== undefined) refuseMadeApart(inputAst(into), term.node, undefined, 'Kept.pipe')
}

/** The root a stage's term reads its rows from; none where the stage reads no row. */
export const termInput = (op: CollectionOpTop | FoldSpecTop): Input | undefined => {
  const term = Match.valueTags(op, {
    Read: () => undefined,
    Filter: s => s.predicate,
    Sort: s => s.orderBy[0]!.term,
    Map: s => s.transform,
    Group: s => s.key,
    Distinct: s => s.project,
    Fallback: () => undefined,
    Sum: s => s.value,
    Count: s => s.where,
    CountDistinct: s => s.value,
    Min: s => s.value,
    Max: s => s.value,
    Every: s => s.where,
    Any: s => s.where,
    The: s => s.value,
    Reduce: s => s.value,
  })
  if (term === undefined) return undefined
  const input = dataOf(term, 'input')
  if (!isPath(input)) throw Node.unmadePart('Kept.pipe', 'the receiving row path')
  return input
}

export const inputAst = (input: Input): SchemaAST.AST => {
  const path = nodeOf(input)
  const ast = rawAstOf(input)
  if (path.segments.length !== 0 || path.bound !== undefined || Option.isNone(ast))
    throw Node.unmadePart('Kept.pipe', 'the receiving row root')
  return ast.value
}

// Asked of one list type at a time: asked of `Keyed<A> | ReadonlyArray<B>` whole, neither arm
// matched and the row was `never`, which every use of a row accepts.
type ListRow<L> =
  L extends Keyed<infer Row, string, unknown>
    ? Row
    : L extends ReadonlyArray<infer Row>
      ? Row
      : never

/** The row type of a `SourceList`: of a source that is one of several lists, any of their rows. */
export type RowOf<S extends SourceList> = ListRow<S['Type']>

/** A pipeline of kept collection operators returning a kept collection: `Out` is the array it keeps (`ReadonlyArray<Row>`), as `FoldPipeline`'s `Out` is its fold's result. */
export interface CollectionPipeline<in In, out Out> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'CollectionPipeline'
  /** The list the rows come from, whose declared key orders the rows a sort's clauses tie. */
  readonly source: KeptSource
  /** Each operator reads the rows the one before it yields, a chain no one element type states. */
  readonly operators: ReadonlyArray<CollectionOpTop>
}

/** A pipeline of kept collection operators terminating in a kept fold. */
export interface FoldPipeline<in In, out Out> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'FoldPipeline'
  /** The list the rows come from, whose declared key orders the rows a sort's clauses tie. */
  readonly source: KeptSource
  readonly operators: ReadonlyArray<CollectionOpTop>
  readonly fold: FoldSpecTop
}

/** Either a collection pipeline or a fold pipeline, over `In` rows, whose value is `Out`. */
export type KeptPipeline<In, Out> = (CollectionPipeline<In, Out> | FoldPipeline<In, Out>) & {
  readonly [KeptTypeId]: KeptVariance<In, Out>
}

/** Any pipeline. */
export type PipelineTop = KeptPipeline<never, unknown>

/** Any Kept spec: an operator, a join, a fold or a pipeline. */
export type Top = CollectionOpTop | JoinOpTop | FoldSpecTop | PipelineTop

/** A spec typed as the generic of its kind, its parts read back from its record. */
export type Parts<X extends Top> = [X] extends [FoldSpecTop]
  ? FoldSpec<InOf<X>, OutOf<X>>
  : [X] extends [CollectionOpTop]
    ? CollectionOp<InOf<X>, OutOf<X>>
    : [X] extends [JoinOpTop]
      ? JoinOp<InOf<X>, ChildOf<X>, OutOf<X>>
      : KeptPipeline<InOf<X>, OutOf<X>>

/**
 * The spec, typed as the generic of its kind: a function that takes
 * `X extends Kept.FoldSpecTop` reaches a reader typed by `FoldSpec<Row, Out>`
 * through it. An identity; the overloads are its one unchecked claim, true
 * because every constructor writes the record its parts are read from.
 */
export function parts<X extends FoldSpecTop>(spec: X): FoldSpec<InOf<X>, OutOf<X>>
export function parts<X extends CollectionOpTop>(op: X): CollectionOp<InOf<X>, OutOf<X>>
export function parts<X extends JoinOpTop>(join: X): JoinOp<InOf<X>, ChildOf<X>, OutOf<X>>
export function parts<X extends PipelineTop>(pipeline: X): KeptPipeline<InOf<X>, OutOf<X>>
export function parts(spec: Top): Top {
  return spec
}

/**
 * Nothing more to ask of a stage that reads `In` where the one before it yields `Row`: the two
 * read alike. Else the stage that place takes.
 */
type Follows<Row, In, Out> = [Path.Read<Row>] extends [Path.Read<In>]
  ? unknown
  : CollectionOp<Row, Out>

/**
 * Compose kept collection operators over the rows of the list `source` declares
 * into a `CollectionPipeline`. Each operator's rows are read from the one before
 * it, so an operator over other rows is an error on that operator.
 */
export function pipe<S extends SourceList, A1, B>(
  source: S,
  op1: CollectionOp<A1, B> & Follows<RowOf<S>, A1, B>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<B>>
export function pipe<S extends SourceList, A1, B, A2, C>(
  source: S,
  op1: CollectionOp<A1, B> & Follows<RowOf<S>, A1, B>,
  op2: CollectionOp<A2, C> & Follows<NoInfer<B>, A2, C>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<C>>
export function pipe<S extends SourceList, A1, B, A2, C, A3, D>(
  source: S,
  op1: CollectionOp<A1, B> & Follows<RowOf<S>, A1, B>,
  op2: CollectionOp<A2, C> & Follows<NoInfer<B>, A2, C>,
  op3: CollectionOp<A3, D> & Follows<NoInfer<C>, A3, D>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<D>>
export function pipe<S extends SourceList, A1, B, A2, C, A3, D, A4, E>(
  source: S,
  op1: CollectionOp<A1, B> & Follows<RowOf<S>, A1, B>,
  op2: CollectionOp<A2, C> & Follows<NoInfer<B>, A2, C>,
  op3: CollectionOp<A3, D> & Follows<NoInfer<C>, A3, D>,
  op4: CollectionOp<A4, E> & Follows<NoInfer<D>, A4, E>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<E>>
export function pipe(
  source: SourceList,
  ...operators: ReadonlyArray<CollectionOpTop>
): CollectionPipeline<never, unknown> {
  // Refused here, where the source is declared, if no one order or row Schema answers for it.
  sourceKeys(source)
  operators.forEach((op, at) => refuseInto(op, operators[at + 1]))
  return { [KeptTypeId]: keptRecord, _tag: 'CollectionPipeline', source, operators }
}

/** A pipeline's stages as its readers take them, over the rows that pass between stages. */
export interface Chain<Out> {
  readonly operators: ReadonlyArray<CollectionOp<unknown, unknown>>
  /** The terminal fold of a `FoldPipeline`. */
  readonly fold: Option.Option<FoldSpec<unknown, Out>>
}

/**
 * Read a pipeline's stages back for its readers. `pipe` and `pipeFold` checked
 * that each stage reads the rows the one before it yields when they built the
 * pipeline; the pipeline holds its stages at their top, since no one type names
 * the rows between them, so they are read back over `unknown` rows.
 */
export const chainOf = <In, Out>(pipeline: KeptPipeline<In, Out>): Chain<Out> => ({
  // cast: the chain was checked stage by stage when the pipeline was built.
  operators: pipeline.operators as ReadonlyArray<CollectionOp<unknown, unknown>>,
  fold: Match.valueTags(pipeline, {
    CollectionPipeline: () => Option.none(),
    // cast: the fold's result is the pipeline's value, checked by `pipeFold`.
    FoldPipeline: ({ fold }) => Option.some(fold as FoldSpec<unknown, Out>),
  }),
})

/** Nothing more to ask of a fold over rows that read as the pipeline's do; else a fold over the pipeline's. */
type FoldsRows<F extends FoldSpecTop, Mid> = [Path.Read<Mid>] extends [Path.Read<InOf<F>>]
  ? unknown
  : FoldOver<Mid>

/** Attach a terminal `FoldSpec` to a `CollectionPipeline`. */
export const pipeFold = <In, Mid, F extends FoldSpecTop>(
  pipeline: CollectionPipeline<In, ReadonlyArray<Mid>>,
  fold: F & FoldsRows<F, NoInfer<Mid>>,
): FoldPipeline<In, OutOf<F>> => {
  const last = pipeline.operators.at(-1)
  if (last !== undefined) refuseInto(last, fold)
  return {
    [KeptTypeId]: keptRecord,
    _tag: 'FoldPipeline',
    source: pipeline.source,
    operators: pipeline.operators,
    fold,
  }
}
