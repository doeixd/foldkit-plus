/**
 * Pure value definitions for kept collection operators (`filter`, `map`, `sort`,
 * `group`, `fallback`, `join`), pipelines (`pipe`, `pipeFold`), and AST
 * extraction (`fromExpr`). Imports no reader.
 */
import { Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import type * as Expr from './expr.js'
import {
  isIntegerNode,
  termFromBuilder,
  type FoldOutput,
  type FoldSpec,
  type RowTerm,
} from './keptMakeFolds.js'
import type { Keyed } from './keyedList.js'
import * as Node from './node.js'
import type { ExprInput } from './ops/core.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import type { PathAccessor } from './path.js'
import type { Relation } from './relation.js'

/** Filter rows by a MetaKit expression, preserving source order and refusal order. */
export interface FilterOp<Row> {
  readonly _tag: 'Filter'
  readonly predicate: RowTerm<Row, boolean | null>
  readonly _in?: Row
  readonly _out?: Row
}

/** Keyed map: transform each row by a MetaKit expression while preserving keys and order. */
export interface MapOp<In, Out> {
  readonly _tag: 'Map'
  readonly transform: RowTerm<In, Out>
  readonly _in?: In
  readonly _out?: Out
}

/** One sort key expression with direction and null placement. */
export interface OrderSpec<Row> {
  readonly term: RowTerm<Row, string | number | boolean | null>
  readonly direction: 'asc' | 'desc'
  readonly nulls: 'first' | 'last'
}

/** Sort rows by one or more key expressions in a persistent order-statistic B-tree. */
export interface SortOp<Row> {
  readonly _tag: 'Sort'
  readonly orderBy: ReadonlyArray<OrderSpec<Row>>
  readonly limit?: number | undefined
  readonly complete: boolean
  readonly _in?: Row
  readonly _out?: Row
}

/** Output row of a grouped fold: the group key paired with its fold result. */
export interface GroupEntry<GKey, Out> {
  readonly key: GKey
  readonly value: Out
}

/** Output row of a raw grouping without a fold: the group key paired with its rows in source order. */
export interface GroupBucket<GKey, Row> {
  readonly key: GKey
  readonly rows: ReadonlyArray<Row>
}

/** Group rows by a key expression, optionally folding each group incrementally. */
export interface GroupOp<Row, GKey, Out> {
  readonly _tag: 'Group'
  readonly key: RowTerm<Row, GKey>
  readonly fold?: FoldSpec<Row, Out> | undefined
  readonly _in?: Row
  readonly _out?: Out
}

/** Fallback operator for an operation with no incremental rule: recomputes itself and diffs output. */
export interface FallbackOp<In, Out> {
  readonly _tag: 'Fallback'
  readonly name: string
  readonly reason: string
  readonly keyOf: (row: Out) => unknown
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
  readonly _in?: In
  readonly _out?: Out
}

/**
 * The distinct values of a projection: the row's key is dropped, and each value
 * is kept while at least one row projects to it, by a count of those rows. Values are
 * ordered part by part, never by their encoded text.
 */
export interface DistinctOp<In, Out> {
  readonly _tag: 'Distinct'
  readonly project: RowTerm<In, Out>
  readonly _in?: In
  readonly _out?: Out
}

/** Any single-input collection operator. */
export type CollectionOp<In = never, Out = unknown> =
  | (FilterOp<In> & { readonly _out?: Out })
  | MapOp<In, Out>
  | (SortOp<In> & { readonly _out?: Out })
  | GroupOp<In, unknown, Out>
  | DistinctOp<In, Out>
  | FallbackOp<In, Out>

/** Join a parent collection with pointing child rows through a declared `Relation`. */
export interface JoinOp<Parent, Child, Out> {
  readonly _tag: 'Join'
  readonly relation: Relation<Parent, Child>
  /** The parent's key fields, paired one for one with `foreignKeyFields`. */
  readonly parentKeyFields: ReadonlyArray<string>
  readonly foreignKeyFields: ReadonlyArray<string>
  readonly fold?: FoldSpec<Child, Out> | undefined
  readonly _parent?: Parent
  readonly _child?: Child
  readonly _out?: Out
}

/** Define a kept `filter` operator from a Schema and row predicate. */
export const filter = <S extends Schema.Top>(
  rowSchema: S,
  predicate: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): FilterOp<S['Type']> => ({
  _tag: 'Filter',
  predicate: termFromBuilder(rowSchema, predicate),
})

/** Define a kept keyed `map` operator from a Schema and row transform expression. */
export const map = <S extends Schema.Top, Out>(
  rowSchema: S,
  transform: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], Out>,
): MapOp<S['Type'], Out> => ({
  _tag: 'Map',
  transform: termFromBuilder(rowSchema, transform),
})

/** Input specification for one sort column. */
export interface OrderClause<Row> {
  readonly by: ($: PathAccessor<Row, Row>) => ExprInput<Row, string | number | boolean | null>
  readonly direction?: 'asc' | 'desc'
  readonly nulls?: 'first' | 'last'
}

/** Options for `Kept.sort`. */
export interface SortOptions {
  /** Keep only the first `limit` entries (bounded window). */
  readonly limit?: number
  /** Whether the source collection is complete (default `true`). Over `false`, a `limit` reports `Incomplete`. */
  readonly complete?: boolean
}

/**
 * Define a kept `sort` operator backed by a persistent 32-way order-statistic
 * B-tree. Rows the clauses tie are ordered by their key, as the pipeline's
 * source list declares it: a `Key.by` key by `Key.order`, part by part.
 */
export const sort = <S extends Schema.Top>(
  rowSchema: S,
  orderBy: ReadonlyArray<OrderClause<S['Type']>>,
  options?: SortOptions,
): SortOp<S['Type']> => {
  if (orderBy.length === 0) {
    throw new Error('[metakit] Kept.sort: orderBy must contain at least one clause')
  }
  if (options?.limit !== undefined && (!Number.isInteger(options.limit) || options.limit < 0)) {
    throw new Error('[metakit] Kept.sort: limit must be a non-negative integer')
  }
  return {
    _tag: 'Sort',
    orderBy: orderBy.map(clause => ({
      term: termFromBuilder(rowSchema, clause.by),
      direction: clause.direction ?? 'asc',
      nulls: clause.nulls ?? 'last',
    })),
    ...(options?.limit === undefined ? {} : { limit: options.limit }),
    complete: options?.complete ?? true,
  }
}

/** Define a kept `group` operator with a per-group fold (output rows are `{ key, value }`). */
export function group<
  S extends Schema.Top,
  GKey extends string | number | boolean | null,
  F extends FoldSpec<S['Type'], unknown>,
>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
  fold: F,
): GroupOp<S['Type'], GKey, GroupEntry<GKey, FoldOutput<F>>>
/** Define a kept `group` operator holding each bucket's rows in source order (`{ key, rows }`). */
export function group<S extends Schema.Top, GKey extends string | number | boolean | null>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
): GroupOp<S['Type'], GKey, GroupBucket<GKey, S['Type']>>
export function group<S extends Schema.Top, GKey extends string | number | boolean | null>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
  fold?: FoldSpec<S['Type'], unknown>,
): GroupOp<S['Type'], GKey, unknown> {
  return {
    _tag: 'Group',
    key: termFromBuilder(rowSchema, key),
    ...(fold === undefined ? {} : { fold }),
  }
}

/**
 * Define a kept `distinct` over a projection of each row: a scalar, or a record
 * or tuple of scalars (`Rec.make`). A value stays until the last row projecting
 * to it goes; a change to a row that keeps its value gives no change.
 */
export const distinct = <S extends Schema.Top, Out>(
  rowSchema: S,
  project: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], Out>,
): DistinctOp<S['Type'], Out> => ({
  _tag: 'Distinct',
  project: termFromBuilder(rowSchema, project),
})

/** Define a fallback operator for a transformation without an incremental rule. */
export const fallback = <In, Out>(config: {
  readonly name: string
  readonly reason: string
  readonly keyOf: (row: Out) => unknown
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
}): FallbackOp<In, Out> => ({
  _tag: 'Fallback',
  name: config.name,
  reason: config.reason,
  keyOf: config.keyOf,
  compute: config.compute,
})

/** Joined output row holding a parent row and its matching child rows (in child source order). */
export interface JoinedEntry<Parent, Child> {
  readonly parent: Parent
  readonly children: ReadonlyArray<Child>
}

/** Joined output row holding a parent row and the kept fold over its pointing child rows. */
export interface JoinedFoldEntry<Parent, Out> {
  readonly parent: Parent
  readonly value: Out
}

const fieldList = (key: string | ReadonlyArray<string>): ReadonlyArray<string> =>
  typeof key === 'string' ? [key] : key

/**
 * Define a kept `join` over a declared `Relation`, by a key of one field or
 * several (`foreignKey: b => [b.tenant, b.room]`). A child matches a parent
 * where every part is equal; a part that is null matches nothing, as in SQL.
 */
export function join<Parent, Child, F extends FoldSpec<Child, unknown>>(
  relation: Relation<Parent, Child>,
  fold: F,
): JoinOp<Parent, Child, JoinedFoldEntry<Parent, FoldOutput<F>>>
export function join<Parent, Child>(
  relation: Relation<Parent, Child>,
): JoinOp<Parent, Child, JoinedEntry<Parent, Child>>
export function join<Parent, Child>(
  relation: Relation<Parent, Child>,
  fold?: FoldSpec<Child, unknown>,
): JoinOp<Parent, Child, unknown> {
  if (relation.foreignKey === undefined) {
    throw new Error(`[metakit] Kept.join: relation "${relation.name}" must declare a foreignKey`)
  }
  const foreignKeyFields = fieldList(relation.foreignKey)
  const parentKeyFields = relation.parentKey === undefined ? ['id'] : fieldList(relation.parentKey)
  if (foreignKeyFields.length !== parentKeyFields.length) {
    throw new Error(
      `[metakit] Kept.join: relation "${relation.name}" points by ${foreignKeyFields.length} fields but its parent's key has ${parentKeyFields.length}`,
    )
  }
  return {
    _tag: 'Join',
    relation,
    parentKeyFields,
    foreignKeyFields,
    ...(fold === undefined ? {} : { fold }),
  }
}

/**
 * The Schema of the list a pipeline's rows come from: `Arr.keyed(Row, key)`,
 * whose key orders the rows a sort's clauses tie, or `Schema.Array(Row)` for
 * rows keyed as the host hands them in, ordered as scalars.
 */
export type SourceList = Schema.Top & {
  readonly Type: Keyed<any, string, unknown> | ReadonlyArray<any>
}

/** What a pipeline keeps of its `SourceList`: the declaration, which `Kept.fromExpr` reads from the expression's path. */
export interface KeptSource {
  readonly ast: SchemaAST.AST
}

/** The row type of a `SourceList`. */
export type RowOf<S extends SourceList> =
  S['Type'] extends Keyed<infer Row, string, unknown>
    ? Row
    : S['Type'] extends ReadonlyArray<infer Row>
      ? Row
      : never

/** A pipeline of kept collection operators returning a kept collection: `Out` is the array it keeps (`ReadonlyArray<Row>`), as `FoldPipeline`'s `Out` is its fold's result. */
export interface CollectionPipeline<In, Out> {
  readonly _tag: 'CollectionPipeline'
  /** The list the rows come from, whose declared key orders the rows a sort's clauses tie. */
  readonly source: KeptSource
  readonly operators: ReadonlyArray<CollectionOp<any, any>>
  readonly _in?: In
  readonly _out?: Out
}

/** A pipeline of kept collection operators terminating in a kept fold. */
export interface FoldPipeline<In, Out> {
  readonly _tag: 'FoldPipeline'
  /** The list the rows come from, whose declared key orders the rows a sort's clauses tie. */
  readonly source: KeptSource
  readonly operators: ReadonlyArray<CollectionOp<any, any>>
  readonly fold: FoldSpec<any, any>
  readonly _in?: In
  readonly _out?: Out
}

/** Either a collection pipeline or a fold pipeline. */
export type KeptPipeline<In, Out> = CollectionPipeline<In, Out> | FoldPipeline<In, Out>

/** Compose kept collection operators over the rows of the list `source` declares into a `CollectionPipeline`. */
export function pipe<S extends SourceList, B>(
  source: S,
  op1: CollectionOp<RowOf<S>, B>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<B>>
export function pipe<S extends SourceList, B, C>(
  source: S,
  op1: CollectionOp<RowOf<S>, B>,
  op2: CollectionOp<B, C>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<C>>
export function pipe<S extends SourceList, B, C, D>(
  source: S,
  op1: CollectionOp<RowOf<S>, B>,
  op2: CollectionOp<B, C>,
  op3: CollectionOp<C, D>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<D>>
export function pipe<S extends SourceList, B, C, D, E>(
  source: S,
  op1: CollectionOp<RowOf<S>, B>,
  op2: CollectionOp<B, C>,
  op3: CollectionOp<C, D>,
  op4: CollectionOp<D, E>,
): CollectionPipeline<RowOf<S>, ReadonlyArray<E>>
export function pipe(
  source: SourceList,
  ...operators: ReadonlyArray<CollectionOp<any, any>>
): CollectionPipeline<any, any> {
  return { _tag: 'CollectionPipeline', source, operators }
}

/** Attach a terminal `FoldSpec` to a `CollectionPipeline`. */
export const pipeFold = <In, Mid, F extends FoldSpec<Mid, unknown>>(
  pipeline: CollectionPipeline<In, ReadonlyArray<Mid>>,
  fold: F,
): FoldPipeline<In, FoldOutput<F>> => ({
  _tag: 'FoldPipeline',
  source: pipeline.source,
  operators: pipeline.operators,
  fold,
})

/** Options for extracting a kept pipeline from a MetaKit expression AST. */
export interface FromExprOptions {
  readonly implementations?: Node.ForeignImplementations | undefined
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

/**
 * Extract a kept `FoldPipeline` or `CollectionPipeline` from a MetaKit `Expr`
 * built with `Arr.keep`, `Arr.sum`, `Arr.count`, `Arr.min`, `Arr.max`,
 * `Arr.every`, `Arr.any`, or `Arr.reduce` (including chains like
 * `Arr.sum(Arr.keep(lines, pred), value)`).
 */
export const fromExpr = <Env, Out>(
  expr: Expr.Expr<Env, Out>,
  options?: FromExprOptions,
): {
  readonly sourcePath: ReadonlyArray<string>
  readonly pipeline: KeptPipeline<unknown, Out>
} => {
  const filters: Array<FilterOp<unknown>> = []
  const current: Node.Node = expr.node

  const unwindSource = (
    node: Node.Node,
  ): { readonly sourcePath: ReadonlyArray<string>; readonly source: KeptSource } => {
    let cur = node
    while (Node.$is('Rows')(cur) && cur.fold.id === 'keep' && Node.RowsOver.$is('List')(cur.over)) {
      if (Option.isSome(cur.where)) {
        filters.unshift({
          _tag: 'Filter',
          predicate: { node: cur.where.value, binder: cur.binder },
        })
      }
      cur = cur.over.list
    }
    if (Node.$is('Path')(cur)) {
      if (Option.isNone(cur.ast)) {
        throw new Error(
          '[metakit] Kept.fromExpr: the list path carries no Schema; read it through a Schema path accessor',
        )
      }
      return { sourcePath: cur.segments, source: { ast: cur.ast.value } }
    }
    throw new Error(
      '[metakit] Kept.fromExpr: source must be a list path (optionally wrapped in Arr.keep)',
    )
  }

  if (Node.$is('Call')(current) && !Node.isForeign(current.op) && current.op.id === 'arr.count') {
    const { sourcePath, source } = unwindSource(current.args[0]!)
    return {
      sourcePath,
      pipeline: {
        _tag: 'FoldPipeline',
        source,
        operators: filters,
        fold: { _tag: 'Count' },
      } as KeptPipeline<unknown, Out>,
    }
  }

  if (!Node.$is('Rows')(current) || !Node.RowsOver.$is('List')(current.over)) {
    throw new Error(
      '[metakit] Kept.fromExpr: expected a list fold (Arr.sum/count/min/max/every/any/reduce/keep)',
    )
  }

  if (current.fold.id === 'keep') {
    const { sourcePath, source } = unwindSource(current)
    return {
      sourcePath,
      pipeline: { _tag: 'CollectionPipeline', source, operators: filters } as KeptPipeline<
        unknown,
        Out
      >,
    }
  }

  const { sourcePath, source } = unwindSource(current.over.list)
  const whereTerm = Option.isSome(current.where)
    ? ({ node: current.where.value, binder: current.binder } as RowTerm<unknown, boolean | null>)
    : undefined
  const valueTerm = Option.isSome(current.value)
    ? ({ node: current.value.value, binder: current.binder } as RowTerm<unknown, number | null>)
    : undefined

  let fold: FoldSpec<unknown, unknown>
  switch (current.fold.id) {
    case 'sum': {
      if (valueTerm === undefined) throw new Error('[metakit] Kept.fromExpr: sum needs a value')
      fold = {
        _tag: 'Sum',
        value: valueTerm,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
        integerOnly: isIntegerNode(valueTerm.node),
      }
      break
    }
    case 'count':
      fold = { _tag: 'Count', ...(whereTerm === undefined ? {} : { where: whereTerm }) }
      break
    case 'countDistinct': {
      if (valueTerm === undefined)
        throw new Error('[metakit] Kept.fromExpr: countDistinct needs a value')
      fold = {
        _tag: 'CountDistinct',
        value: valueTerm as RowTerm<unknown, string | number | boolean | null>,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
      }
      break
    }
    case 'the': {
      if (valueTerm === undefined) throw new Error('[metakit] Kept.fromExpr: the needs a value')
      fold = {
        _tag: 'The',
        value: valueTerm as RowTerm<unknown, unknown>,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
      }
      break
    }
    case 'min': {
      if (valueTerm === undefined) throw new Error('[metakit] Kept.fromExpr: min needs a value')
      fold = {
        _tag: 'Min',
        value: valueTerm,
        nullable: true,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
      }
      break
    }
    case 'max': {
      if (valueTerm === undefined) throw new Error('[metakit] Kept.fromExpr: max needs a value')
      fold = {
        _tag: 'Max',
        value: valueTerm,
        nullable: true,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
      }
      break
    }
    case 'every': {
      if (whereTerm === undefined) throw new Error('[metakit] Kept.fromExpr: every needs a test')
      fold = { _tag: 'Every', where: whereTerm }
      break
    }
    case 'any': {
      if (whereTerm === undefined) throw new Error('[metakit] Kept.fromExpr: any needs a test')
      fold = { _tag: 'Any', where: whereTerm }
      break
    }
    case 'reduce': {
      if (current.op === undefined || valueTerm === undefined) {
        throw new Error('[metakit] Kept.fromExpr: reduce needs an operation and value')
      }
      fold = {
        _tag: 'Reduce',
        op: current.op,
        value: valueTerm as RowTerm<unknown, unknown>,
        ...(whereTerm === undefined ? {} : { where: whereTerm }),
        implementations: options?.implementations ?? {},
        rewritePolicy: options?.rewritePolicy,
      }
      break
    }
    default:
      throw new Error(`[metakit] Kept.fromExpr: unsupported fold "${current.fold.id}"`)
  }

  return {
    sourcePath,
    pipeline: {
      _tag: 'FoldPipeline',
      source,
      operators: filters,
      fold,
    } as KeptPipeline<unknown, Out>,
  }
}
