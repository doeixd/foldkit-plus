/**
 * Pure value definitions for kept collection operators (`filter`, `map`, `sort`,
 * `group`, `distinct`, `fallback`, `join`) and their tops. Pipelines are in
 * `keptMakePipeline.ts`. Imports no reader.
 */
import type { Authentic } from './made.js'
import type { KeptSource } from './keptMakePipeline.js'
import { filled } from './platform.js'
import { Option } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import { refuseCollapsedWithin } from './collapsedWithin.js'
import {
  termFromBuilder,
  termOver,
  type FoldOver,
  type FoldSpecTop,
  type RowTerm,
} from './keptMakeFolds.js'
import {
  KeptTypeId,
  keptRecord,
  type JoinVariance,
  type KeptVariance,
  type OutOf,
  type RecordTop,
} from './keptVariance.js'
import { heldPlaceOf, placeOf } from './ops/beside.js'
import { toNode, type ExprInput } from './ops/core.js'
import { refuseMadeApart } from './ops/passedOn.js'
import { mapReceiver, stageReceiver, type MapReceiver, type StageReceiver } from './keptReceive.js'
import * as Path from './path.js'
import type { PathAccessor, StoredAt } from './path.js'
import type { Relation } from './relation.js'

/** Filter rows by a MetaKit expression, preserving source order and refusal order. */
export interface FilterOp<in out Row> {
  readonly [KeptTypeId]: KeptVariance<Row, Row>
  readonly _tag: 'Filter'
  readonly predicate: RowTerm<Row, boolean | null>
}

/** Observe the surviving list as the term that returned it would. */
export interface ReadOp<in In, out Out> extends Authentic<object> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'Read'
  readonly source: KeptSource
  readonly plan:
    | { readonly kind: 'each'; readonly ast: SchemaAST.AST }
    | {
        readonly kind: 'list'
        readonly answer: 'held' | 'whole'
        readonly selection: RowTerm<never, unknown>
      }
  readonly receiver: StageReceiver
}

/** Keyed map: transform each row by a MetaKit expression while preserving keys and order. */
export interface MapOp<in In, out Out> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'Map'
  readonly transform: RowTerm<In, unknown>
  /** Prepares a result for the row the next stage declares. */
  readonly receiver: MapReceiver
}

/** One sort key expression with direction and null placement. */
export interface OrderSpec<in Row> {
  readonly term: RowTerm<Row, string | number | boolean | null>
  readonly direction: 'asc' | 'desc'
  readonly nulls: 'first' | 'last'
}

/** Sort rows by one or more key expressions in a persistent order-statistic B-tree. */
export interface SortOp<in out Row> {
  readonly [KeptTypeId]: KeptVariance<Row, Row>
  readonly _tag: 'Sort'
  readonly orderBy: ReadonlyArray<OrderSpec<Row>>
  readonly limit?: number | undefined
  readonly complete: boolean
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
export interface GroupOp<in Row, out GKey, out Out> {
  readonly [KeptTypeId]: KeptVariance<Row, Out>
  readonly _tag: 'Group'
  readonly key: RowTerm<Row, GKey>
  readonly fold?: FoldOver<Row> | undefined
  readonly receiver: StageReceiver
}

/**
 * Fallback operator for an operation with no incremental rule: recomputes itself and diffs output.
 * No term of it names a row's Schema, so where no earlier stage took them in its rows are held as given.
 */
export interface FallbackOp<in In, in out Out> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'Fallback'
  readonly name: string
  readonly reason: string
  readonly keyOf: (row: Out) => unknown
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
}

/**
 * The distinct values of a projection: the row's key is dropped, and each value
 * is kept while at least one row projects to it, by a count of those rows. Values are
 * ordered part by part, never by their encoded text.
 */
export interface DistinctOp<in In, out Out> {
  readonly [KeptTypeId]: KeptVariance<In, Out>
  readonly _tag: 'Distinct'
  readonly project: RowTerm<In, Out>
  readonly receiver: StageReceiver
}

/** Any single-input collection operator that reads `In` rows and yields `Out` rows. */
export type CollectionOp<In = never, Out = unknown> = (
  | FilterOp<In>
  | ReadOp<In, Out>
  | MapOp<In, Out>
  | SortOp<In>
  | GroupOp<In, unknown, Out>
  | DistinctOp<In, Out>
  | FallbackOp<In, Out>
) & { readonly [KeptTypeId]: KeptVariance<In, Out> }

/** Join a parent collection with pointing child rows through a declared `Relation`. */
export interface JoinOp<in out Parent, in out Child, out Out> {
  readonly [KeptTypeId]: JoinVariance<Parent, Child, Out>
  readonly _tag: 'Join'
  readonly relation: Relation<Parent, Child>
  /** The parent's key fields, paired one for one with `foreignKeyFields`. */
  readonly parentKeyFields: ReadonlyArray<string>
  readonly foreignKeyFields: ReadonlyArray<string>
  readonly fold?: FoldOver<Child> | undefined
}

type Recorded<V> = { readonly [KeptTypeId]: RecordTop<V> }

/** Any filter: its row is read and yielded, so no one row type is the top. */
interface FilterOpTop extends Recorded<KeptVariance<never, never>> {
  readonly _tag: 'Filter'
  readonly predicate: RowTerm<never, boolean | null>
}

/** Any sort, for the filter's reason. */
interface SortOpTop extends Recorded<KeptVariance<never, never>> {
  readonly _tag: 'Sort'
  readonly orderBy: ReadonlyArray<OrderSpec<never>>
  readonly limit?: number | undefined
  readonly complete: boolean
}

/** Any fallback: its output rows are both yielded and read by `keyOf`. */
interface FallbackOpTop extends Recorded<KeptVariance<never, never>> {
  readonly _tag: 'Fallback'
  readonly name: string
  readonly reason: string
  readonly keyOf: (row: never) => unknown
  readonly compute: (rows: ReadonlyArray<never>) => ReadonlyArray<unknown>
}

/** Any collection operator: what a consumer that reads only its kind and parts takes. */
export type CollectionOpTop =
  | FilterOpTop
  | ReadOp<never, unknown>
  | MapOp<never, unknown>
  | SortOpTop
  | GroupOp<never, unknown, unknown>
  | DistinctOp<never, unknown>
  | FallbackOpTop

/** Any join. */
export interface JoinOpTop extends Recorded<JoinVariance<never, never, never>> {
  readonly _tag: 'Join'
  readonly relation: Relation<unknown, unknown>
  readonly parentKeyFields: ReadonlyArray<string>
  readonly foreignKeyFields: ReadonlyArray<string>
  readonly fold?: FoldSpecTop | undefined
}

/** Define a kept `filter` operator from a Schema and row predicate. */
export const filter = <S extends Schema.Top>(
  rowSchema: S,
  predicate: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], boolean | null>,
): FilterOp<S['Type']> => ({
  [KeptTypeId]: keptRecord,
  _tag: 'Filter',
  predicate: termFromBuilder(rowSchema, predicate),
})

/** Define a kept keyed `map` operator from a Schema and row transform expression. */
export const map = <S extends Schema.Top, Out, Held = Out>(
  rowSchema: S,
  transform: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], Out> & StoredAt<Held>,
): MapOp<S['Type'], Held> => {
  const input = Path.forSchema(rowSchema)
  const built = transform(input)
  const node = toNode(built)
  // With no next stage the row is stored by the Schema its own term carries (`mapReceiver`).
  Option.map(heldPlaceOf(built), ast => refuseMadeApart(ast, node, built, 'Kept.map'))
  return {
    [KeptTypeId]: keptRecord,
    _tag: 'Map',
    transform: termOver(input, built),
    receiver: mapReceiver(built),
  }
}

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
  const count = orderBy.length
  if (count === 0) {
    throw new Error('[metakit] Kept.sort: orderBy must contain at least one clause')
  }
  const { limit, complete } = options ?? {}
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new Error('[metakit] Kept.sort: limit must be a non-negative integer')
  }
  // A builder can change later clauses before they run.
  const clauses = filled(count, i => {
    const { by, direction, nulls } = orderBy[i]!
    return { by, direction, nulls }
  })
  return {
    [KeptTypeId]: keptRecord,
    _tag: 'Sort',
    orderBy: clauses.map(clause => ({
      term: termFromBuilder(rowSchema, clause.by),
      direction: clause.direction ?? 'asc',
      nulls: clause.nulls ?? 'last',
    })),
    ...(limit === undefined ? {} : { limit }),
    complete: complete ?? true,
  }
}

/** Define a kept `group` operator with a per-group fold (output rows are `{ key, value }`). */
export function group<
  S extends Schema.Top,
  GKey extends string | number | boolean | null,
  F extends FoldOver<S['Type']>,
>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
  fold: F,
): GroupOp<S['Type'], GKey, GroupEntry<GKey, OutOf<F>>>
/** Define a kept `group` operator holding each bucket's rows in source order (`{ key, rows }`). */
export function group<S extends Schema.Top, GKey extends string | number | boolean | null>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
): GroupOp<S['Type'], GKey, GroupBucket<GKey, S['Type']>>
export function group<S extends Schema.Top, GKey extends string | number | boolean | null>(
  rowSchema: S,
  key: ($: PathAccessor<S['Type'], S['Type']>) => ExprInput<S['Type'], GKey>,
  fold?: FoldOver<S['Type']>,
): GroupOp<S['Type'], GKey, unknown> {
  return {
    [KeptTypeId]: keptRecord,
    _tag: 'Group',
    key: termFromBuilder(rowSchema, key),
    receiver: stageReceiver,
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
): DistinctOp<S['Type'], Out> => {
  const input = Path.forSchema(rowSchema)
  const built = project(input)
  const place = placeOf(built)
  if (Option.isSome(place)) refuseCollapsedWithin(place.value, 'Kept.distinct')
  return {
    [KeptTypeId]: keptRecord,
    _tag: 'Distinct',
    project: termOver(input, built),
    receiver: stageReceiver,
  }
}

/** Define a fallback operator for a transformation without an incremental rule. */
export const fallback = <In, Out>(config: {
  readonly name: string
  readonly reason: string
  readonly keyOf: (row: Out) => unknown
  readonly compute: (rows: ReadonlyArray<In>) => ReadonlyArray<Out>
}): FallbackOp<In, Out> => ({
  [KeptTypeId]: keptRecord,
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
export function join<Parent, Child, F extends FoldOver<Child>>(
  relation: Relation<Parent, Child>,
  fold: F,
): JoinOp<Parent, Child, JoinedFoldEntry<Parent, OutOf<F>>>
export function join<Parent, Child>(
  relation: Relation<Parent, Child>,
): JoinOp<Parent, Child, JoinedEntry<Parent, Child>>
export function join<Parent, Child>(
  relation: Relation<Parent, Child>,
  fold?: FoldOver<Child>,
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
    [KeptTypeId]: keptRecord,
    _tag: 'Join',
    relation,
    parentKeyFields,
    foreignKeyFields,
    ...(fold === undefined ? {} : { fold }),
  }
}
