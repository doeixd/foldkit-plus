/**
 * `foldkit-remote-drizzle` — **provisional** compiler from Remote
 * `Entity`/`Selection`/`Query` to Drizzle's typed query graph.
 *
 * It captures no connection and re-plans nothing: `Remote.plan` already produces
 * entity + id + field batches, so this maps a Selection's fields to Drizzle
 * columns. Each entity is declared once with `entity(name, table)`, which is
 * both the Drizzle binding and the Remote `EntityDescriptor`.
 *
 * Keyset pagination and required-column projection are adapted from fate's
 * Drizzle integration (MIT); see `THIRD_PARTY_NOTICES.md`.
 */
import {
  and,
  eq,
  getTableColumns,
  or,
  getTableName,
  gte,
  entityKind,
  is,
  isNull,
  lt,
  lte,
  sql,
  SQL,
  type AnyColumn,
  Column,
  type Table,
} from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { type SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import {
  Array as Arr,
  Clock,
  Effect,
  Equal,
  Match,
  Option,
  Record as Records,
  Result,
  Schema,
} from 'effect'
import {
  type AnyEntity,
  Computation,
  Entity as DomainEntity,
  Expr,
  idOfRef,
  Query,
  OutOfRangeError,
  QueryEvaluateError,
  Write,
  dependenciesOf,
  evaluate,
  viewerIdOf,
  type AnyQuery,
  type EntityEnv,
  type EntityIdentity,
  type EntityRef,
  type Change,
  type Invariant,
  type WriteAssignment,
} from 'foldkit-entity'
import { Node, Path } from '@doeixd/metakit'
import {
  checkReaderOptions,
  RewritePolicy,
  wrap,
  type ForeignRewritePolicy,
} from '@doeixd/metakit/build'
import { foreignOf, foreignOpOf, heldValue, readingOf } from 'foldkit-entity/lowering'
import type { ConnectionSpec, NormalizedPatch, QueryDescriptor } from 'foldkit-remote'
import { Diagnostics, Entity, type RemoteForbidden } from 'foldkit-remote'
import {
  DeleteOutcome,
  RemoteServer,
  RemoteServerError,
  StoredRow,
  memberNames,
  underEachName,
  writtenEntity,
  type RemoteInvalid,
  RowRequirement,
  exprContext,
  type CascadedRow,
  type CascadeRequirement,
  type ClearRequirement,
  type EntityRecord,
  type EntityWriter,
  type LiveHub,
  type LinkRelation,
  type EntitySource,
  type EntitySourceContext,
  type Discloses,
  type QuerySource,
  type StoreCapabilities,
  type WriteRequirement,
  type WriteWhen,
} from 'foldkit-remote-server'
import type { AnyEntityBinding, ManyRelation, ManyToManyRelation, PointerEdge } from './binding.js'
import { among } from './among.js'
import { disclosed, orderAsks } from './orderAsks.js'
import {
  holdingOf,
  holdingRule,
  holdsLocked,
  placesOf,
  restsOnMissing,
  type Holding,
} from './heldRows.js'
import { linkedSince, refusingGone } from './linkGone.js'
import { databaseFailed, serializably, undisturbed } from './serializable.js'
import { columnProblem } from './bind.js'
import { checkConstraints, storedRule } from './checks.js'
import {
  hasNoTransactions,
  isPostgresColumn,
  isPostgresTable,
  postgresOperations,
} from './dialect.js'
import { serverOnlyRules, statementFailed } from './diagnostics.js'
import { idColumn, projectsAny, contextOverwrites } from './columns.js'
import { columnClashes, holdsOf, sharedMembersOf, storedMembers } from './members.js'
import {
  checkFields,
  checkRule,
  compileOrderBy,
  compilePredicates,
  membersRead,
  compileWhere,
  assignmentProblem,
  assignedSql,
  isSentAs,
  isCopy,
  movedSql,
  operatorProblems,
  QueryCompileError,
  type CompileTarget,
  requireOperators,
  supported,
} from './compile.js'
import { columnFor, reachedTable } from './target.js'
import { ownFieldKey } from './nodes.js'
import { givenOf, named } from './target.js'
import { admitted, answeredThrough, entitiesTold, reachedRules, seenThrough } from './through.js'
import { checkVisible, visibleFor } from './visible.js'
import { sentValue, taken } from './termRead.js'
import {
  cursorSelection,
  idCursor,
  keyCursor,
  keysOf,
  keysetWhere,
  orderByTerms,
  placedBy,
  readCursor,
  CursorRead,
  type OrderTerm,
} from './cursor.js'
import { canHoldId, isComparedAsRead, stillStores, storedText } from './keyForm.js'
import { amongRows, exactId, isRow, letters, pointsAmong, pointsAny, pointsAt } from './pointsAt.js'
import {
  DrizzleDatabase,
  drizzleWrites,
  type DrizzleDatabaseService,
  type DrizzleWrites,
  type InsertSelect,
} from './database.js'
import { toQueryPage } from './page.js'
import { cascadePlan, type CascadePlan, type CascadeStep } from './cascade.js'
import { declarations, ObservedStatements } from './observed.js'
import { quoted } from './quoted.js'
import { buildPage } from './pagination.js'
import { shapeWindow } from './window.js'
import {
  lockParents,
  sortParentIds,
  withParentLock,
  type ParentLock,
  type ParentLockTransaction,
} from './parentLock.js'

export * from './bind.js'
export { among } from './among.js'
export { isRow } from './pointsAt.js'
export { checkConstraints, entityChecks, type EntityCheckOptions } from './checks.js'
export type {
  RemoteDrizzleDiagnostic,
  ServerOnlyRules,
  StatementFailed,
  WriteUndone,
} from './diagnostics.js'
export * from './compile.js'
export * from './binding.js'
export * from './columns.js'
export * from './cursor.js'
export * from './operators.js'
export * from './database.js'
export * from './page.js'
export * from './pagination.js'
export {
  lockParents,
  sortParentIds,
  withParentLock,
  type ParentLock,
  type ParentLockTransaction,
} from './parentLock.js'
export { isSerializationFailure } from './serializable.js'
export { queryPlans, type PlanVerdict, type QueryPlan } from './plans.js'
export * from './window.js'
export * from './poll.js'

/**
 * What `principal` may see of each table a body's paths, exists and links reach,
 * resolved once per request, so the compiled subqueries read only those rows: of a
 * table a path or an exists reaches, those whose members the body reads they may read
 * (`rules`).
 * An Entity the body did not name here is a compiler's mistake, refused.
 */
const reachedVisibility = (
  binding: AnyEntityBinding,
  body: AnyQuery,
  rules: ReturnType<typeof reachedRules>,
  principal: unknown,
): Effect.Effect<Required<Pick<CompileTarget, 'visibleOf' | 'linkVisible'>>, RemoteServerError> =>
  Effect.gen(function* () {
    const seen = new Map<symbol, Option.Option<SQL>>()
    for (const owner of Query.reached(body)) {
      // An Entity not bound beside this one has no rule to read: compiling refuses it.
      const reached = Option.flatMap(Option.fromUndefinedOr(binding.reach), reach => reach(owner))
      if (Option.isSome(reached)) {
        const { visible } = reached.value
        const admits = yield* admitted(reached.value, principal, [visible, ...rules.of(owner)])
        seen.set(owner.token, Option.fromUndefinedOr(admits))
      }
    }
    const linked = new Map<CompileTarget, Option.Option<SQL>>()
    for (const { owner, key } of membersRead(body)) {
      const from =
        body.entity.identity.token === owner.token
          ? Option.some(binding)
          : Option.flatMap(Option.fromUndefinedOr(binding.reach), reach => reach(owner))
      const link = Option.getOrUndefined(from)?.relations[key]
      if (link?.kind === 'one' && !linked.has(link.entity))
        linked.set(link.entity, Option.fromUndefinedOr(yield* visibleFor(link.entity, principal)))
    }
    const resolved = <A>(from: ReadonlyMap<A, Option.Option<SQL>>, at: A, name: string) =>
      Option.getOrThrowWith(
        Option.fromUndefinedOr(from.get(at)),
        () => new QueryCompileError(`${name}'s visibility was not resolved for this request`),
      )
    return {
      visibleOf: owner => resolved(seen, owner.token, owner.name),
      linkVisible: to => resolved(linked, to, getTableName(to.table)),
    }
  })

/**
 * An own-property lookup. Request field names are client-supplied and relation
 * names are developer-supplied, so an inherited member like `toString` must not
 * satisfy the lookup.
 */
const pick = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined

/**
 * Where a collection relation's children are read from: the table holding the
 * parent key (the target itself for `many`, the join table for `manyToMany`),
 * the join to the target when there is one, and the parent-side column the
 * children are grouped under.
 */
const childSide = (
  binding: AnyEntityBinding,
  relation: ManyRelation<AnyEntityBinding> | ManyToManyRelation<AnyEntityBinding>,
): {
  readonly table: Table
  readonly parent: AnyColumn
  readonly child: AnyColumn
  /** The child's id as `table` holds it: `child` itself, or a through table's column. */
  readonly held: AnyColumn
  readonly join: { readonly table: Table; readonly on: SQL } | undefined
  readonly parentKey: AnyColumn
} => {
  const child = idColumn(relation.entity)
  return relation.kind === 'many'
    ? {
        table: relation.entity.table,
        parent: relation.foreignKey,
        child,
        held: child,
        join: undefined,
        parentKey: relation.localKey,
      }
    : {
        table: relation.through,
        parent: relation.localColumn,
        child,
        held: relation.foreignColumn,
        join: { table: relation.entity.table, on: pointsAt(relation.foreignColumn, child) },
        parentKey: idColumn(binding),
      }
}

/**
 * A whole id batch as one `IN (...)` — the normalized-store advantage. A column that folds case finds
 * the row "A" by the id "a" too: `askedFor` leaves out what was not asked for.
 */
export const whereIds = (binding: AnyEntityBinding, ids: ReadonlyArray<string>): SQL =>
  among(idColumn(binding), ids)

/** Of rows read by `whereIds`, those whose id is one of `ids` letter for letter. */
const askedFor = (
  ids: ReadonlyArray<string>,
  rows: ReadonlyArray<Record<string, unknown>>,
): ReadonlyArray<Record<string, unknown>> => {
  const asked = new Set(ids)
  return rows.filter(row => asked.has(String(row['id'])))
}

export interface SourceQuery {
  readonly columns: Record<string, AnyColumn>
  readonly where: SQL
}

/**
 * The column map for the requested scalar and relation fields. The primary key
 * is always selected: normalization needs it even when the client did not ask
 * for an `id` field. A relation field selects its foreign key under the
 * relation's own name, which `reader` rewrites to a ref.
 */
export const selectColumns = (
  binding: AnyEntityBinding,
  fields: readonly string[],
): Record<string, AnyColumn> => {
  const columns: Record<string, AnyColumn> = { id: idColumn(binding) }
  for (const field of fields) {
    const column = binding.columns[field]
    if (column !== undefined) {
      columns[field] = column
      continue
    }
    const relation = binding.relations[field]
    if (relation !== undefined) {
      columns[field] =
        relation.kind === 'one'
          ? relation.field
          : relation.kind === 'many'
            ? relation.localKey
            : idColumn(binding)
    }
  }
  return columns
}

/** Replaces each selected relation's foreign key with the ref wire key it encodes. */
const relationRefs = (
  binding: AnyEntityBinding,
  fields: readonly string[],
  row: Record<string, unknown>,
): Record<string, unknown> => {
  const values = { ...row }
  for (const field of fields) {
    const column = binding.columns[field]
    if (column !== undefined && Object.hasOwn(row, field))
      values[field] = sentValue(column, givenOf(binding, field), row[field])
    const relation = binding.relations[field]
    if (relation === undefined) continue
    if (relation.kind !== 'one') {
      // The injected-executor path cannot load children. Leave the raw key: the
      // client's array schema rejects it instead of reporting a false absence,
      // which would refetch forever. Use `source` for relations.
      continue
    }
    const id = row[field]
    values[field] =
      id === null || id === undefined
        ? null
        : Entity.refKey({ entity: relation.entity.name, id: String(id) })
  }
  return values
}

/**
 * Maps rows a mutation returned (e.g. Drizzle `returning`) to entity patches,
 * rewriting a `one` relation's foreign key to its ref key. `fields` is the set
 * of columns the query selected (see `selectColumns`). A collection relation is
 * left as its raw key; load it with `source`.
 */
export const normalize = (
  binding: AnyEntityBinding,
  rows: ReadonlyArray<Record<string, unknown>>,
  fields: readonly string[],
): ReadonlyArray<NormalizedPatch> =>
  rows.map(row => ({
    entity: binding.name,
    id: String(row.id),
    values: relationRefs(binding, fields, row),
  }))

/**
 * The `returning` columns for `fields` and the normalization of the rows they
 * yield. `columns` are the table's own dialect's, so Drizzle's `returning`
 * takes them as they are.
 */
export interface Returning<Column extends AnyColumn = AnyColumn> {
  readonly columns: Record<string, Column>
  readonly patches: (rows: ReadonlyArray<Record<string, unknown>>) => ReadonlyArray<NormalizedPatch>
}

// Postgres first: a `PgTable` is structurally a `SQLiteTable`, so the SQLite
// signature would take a Postgres binding and give it columns Postgres refuses.
function returningOf(
  binding: AnyEntityBinding & { readonly table: PgTable },
  fields: readonly string[],
): Returning<PgColumn>
function returningOf(
  binding: AnyEntityBinding & { readonly table: SQLiteTable },
  fields: readonly string[],
): Returning<SQLiteColumn>
function returningOf(binding: AnyEntityBinding, fields: readonly string[]): Returning {
  return {
    columns: selectColumns(binding, fields),
    patches: rows => normalize(binding, rows, fields),
  }
}

/**
 * The `returning` columns for `fields` and the normalization of the rows they
 * yield, paired so a mutation cannot select one set of columns and normalize
 * another.
 */
export const returning = Object.assign(returningOf, {
  /**
   * Every column of row `id` as it now is, with each `one` relation as its ref,
   * as patches: what a mutation handler returns in `entities` so the client's
   * store learns all it wrote, not only the fields it patched. Empty when there
   * is no such row. A collection relation is not read; load it with `source`.
   */
  row: (
    binding: AnyEntityBinding,
    id: string,
  ): Effect.Effect<ReadonlyArray<NormalizedPatch>, RemoteServerError, DrizzleDatabase> =>
    Effect.gen(function* () {
      // Every column, and each `one` relation as the ref its foreign key encodes.
      const fields = [
        ...Object.keys(binding.columns),
        ...Object.entries(binding.relations).flatMap(([field, relation]) =>
          relation.kind === 'one' ? [field] : [],
        ),
      ]
      const columns = selectColumns(binding, fields)
      const database = yield* DrizzleDatabase
      const rows = yield* runStatement(
        () =>
          database
            .select(columns)
            .from(binding.table)
            .where(isRow(idColumn(binding), id)),
        'Database query failed',
      )
      return normalize(binding, rows, fields)
    }),
})

/**
 * A pruned reader backed by an injected executor. Use it when the database is
 * not an Effect service, or to test the projection without one.
 *
 * Field authorization still holds: only `context.fields` (already intersected
 * with the principal's allowed fields by `RemoteServer`) become columns.
 */
export const reader =
  <E, R = never, P = unknown>(
    binding: AnyEntityBinding,
    run: (query: SourceQuery) => Effect.Effect<ReadonlyArray<Record<string, unknown>>, E, R>,
  ) =>
  (context: EntitySourceContext<P>): Effect.Effect<ReadonlyArray<EntityRecord>, E, R> =>
    Effect.gen(function* () {
      if (context.ids.length === 0) return []
      if (!projectsAny(binding, context.fields)) return []
      const columns = selectColumns(binding, context.fields)
      const rows = yield* run({ columns, where: whereIds(binding, context.ids) })
      return askedFor(context.ids, rows).map(row => ({
        id: String(row['id']),
        values: relationRefs(binding, context.fields, row),
      }))
    })

const selectRows = (
  database: DrizzleDatabaseService,
  table: Table | SQL,
  columns: Record<string, AnyColumn | SQL>,
  options: {
    readonly where?: SQL | undefined
    readonly innerJoin?: { readonly table: Table; readonly on: SQL } | undefined
    readonly groupBy?: readonly (AnyColumn | SQL)[] | undefined
    readonly orderBy?: readonly SQL[] | undefined
    readonly limit?: number | undefined
  } = {},
): Effect.Effect<ReadonlyArray<Record<string, unknown>>, RemoteServerError> => {
  let statement = database.select(columns).from(table)
  if (options.where !== undefined) statement = statement.where(options.where)
  if (options.innerJoin !== undefined) {
    statement = statement.innerJoin(options.innerJoin.table, options.innerJoin.on)
  }
  if (options.groupBy !== undefined) statement = statement.groupBy(...options.groupBy)
  if (options.orderBy !== undefined) statement = statement.orderBy(...options.orderBy)
  if (options.limit !== undefined) statement = statement.limit(options.limit)
  return runStatement(() => statement, 'Database query failed')
}

/**
 * A statement, failing as a `RemoteServerError` whose message is `failed` and
 * whose `cause` is the driver's error. That error carries the SQL and its
 * parameters: it is reported for operators (`StatementFailed`, and the
 * server's `ServerDefect`), and the caller reads "Internal error". Run every
 * statement a handler makes through it.
 *
 * ```ts
 * yield* runStatement(() => db.update(posts).set({ title }).where(eq(posts.id, id)), 'Database write failed')
 * ```
 */
export const runStatement = <A>(
  statement: () => PromiseLike<A>,
  failed: string,
): Effect.Effect<A, RemoteServerError> =>
  Effect.flatMap(ObservedStatements, observe =>
    Effect.tryPromise({
      try: () => {
        // A Drizzle statement is a builder that runs when awaited, so it can
        // be noted for `queryPlans` first.
        const built = statement()
        if (Option.isSome(observe)) observe.value(built)
        return Promise.resolve(built)
      },
      catch: error => error,
    }),
  ).pipe(
    Effect.tapError(error => Diagnostics.report(statementFailed(failed, error))),
    Effect.mapError(cause => new RemoteServerError({ message: failed, cause })),
  )

/** What `compile` builds, or the body it could not compile, refused as the server's error. */
const compileFor = <A>(compile: () => A): Effect.Effect<A, RemoteServerError> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(compile())
    } catch (error) {
      if (error instanceof QueryCompileError)
        // Its words name the query, its operators and the dialect: for the report, never told.
        return Effect.fail(new RemoteServerError({ message: error.message, cause: error }))
      throw error
    }
  })

/** Why `compile` is refused, as `refuses` says it, before any request. */
const compileProblems = (compile: () => unknown): ReadonlyArray<string> => {
  try {
    compile()
    return []
  } catch (error) {
    if (error instanceof QueryCompileError) return [error.message]
    throw error
  }
}

/**
 * A value a write sets as the column it is stored in would hold it, where a
 * statement reads it as an expression: encoded by the column, and typed by it
 * on Postgres, which gives a bare parameter the type of whatever it meets. A
 * `case` takes its type and collation from the column whatever that type is
 * named, and never reads it. SQLite's drivers bind every number as REAL, so an
 * integer in a column that is not real is said to be one.
 */
const asColumn = (column: AnyColumn, value: unknown): SQL => {
  const held = sql`${sql.param(taken(column, value), column)}`
  if (isPostgresColumn(column)) return sql`(case when true then ${held} else ${column} end)`
  return Number.isSafeInteger(value) && column.getSQLType() !== 'real'
    ? sql`cast(${held} as integer)`
    : held
}

const withFilters = (base: SQL, ...filters: ReadonlyArray<SQL | undefined>): SQL => {
  const conditions: SQL[] = [base]
  for (const filter of filters) if (filter !== undefined) conditions.push(filter)
  return conditions.length === 1 ? base : and(...conditions)!
}

/** The id a relation cursor names: it is the key of the page's last ref (`"Entity:id"`), and nothing else is one. */
const cursorId = (entity: string, cursor: string): Option.Option<string> => {
  const { id } = Entity.refParts(cursor)
  return Entity.refKey({ entity, id }) === cursor ? Option.some(id) : Option.none()
}

const REVISION_ALIAS = '\u0000revision'
/** Before a field's key: what its column stores, beside the value read of it. */
const STORED_ALIAS = '\u0000stored '

/**
 * A `RemoteServer.entity` source backed by the `DrizzleDatabase` service. It
 * selects the requested columns in one batch, then resolves each selected
 * relation: a `one` relation becomes a ref key, and a `many` relation loads the
 * target ids in one statement, at most `options.maxCollection` (100) a row
 * unless the read asks a window: a row holding more is refused, as a whole
 * list cannot say it was cut short. `options.policies` adds a principal-scoped filter
 * to a collection relation (e.g. only rows this principal may see), and
 * `options.filter` decides what a principal sees of each record, as
 * `RemoteServer.entity`'s does.
 *
 * A `Derived.exists` of the binding is answered for whoever reads, as the
 * server it is mounted in says (`RemoteServer.make`'s `viewer`), which is
 * refused without one; a read made outside a server is refused it.
 */
export const source = <P = unknown, B extends AnyEntityBinding = AnyEntityBinding>(
  binding: B,
  options?: {
    readonly authorize?: EntitySource<P, DrizzleDatabase>['authorize'] | undefined
    readonly filter?: EntitySource<P, DrizzleDatabase>['filter'] | undefined
    /** The fields every principal reads alike, of every row: see `EntitySource.shared`. */
    readonly shared?: ReadonlyArray<string> | undefined
    readonly policies?:
      | Readonly<Record<string, ((principal: P) => SQL | undefined) | undefined>>
      | undefined
    /**
     * The most rows a collection relation read whole (with no window) may
     * hold for one row; a read finding more is refused. Default 100.
     */
    readonly maxCollection?: number | undefined
    /**
     * The field holding the row's revision: every read sends it with each
     * row (`EntityRecord.revision`), asked for or not, so a client never lets
     * an older answer over a newer row. It must be a column holding a number.
     */
    readonly revision?: (keyof B['fields'] & string) | undefined
    /**
     * The members a list of a relation may tell of though its reader is not
     * shown them: a field, a link, or a column no field is bound to, as a link
     * table's. The `orderBy` of a relation says how its rows compare by each
     * member it reads, so `RemoteServer.make` refuses one no source serves, and
     * a reader who may not read one is not shown the relation. A list, a count or
     * an exists also tells what its rows are found by: the link that points here,
     * those of a table between, and what its `where` reads. A row whose such
     * member the reader may not read is left out, unless it is named here.
     */
    readonly discloses?: ReadonlyArray<Discloses | AnyColumn> | undefined
  },
): EntitySource<P, DrizzleDatabase> => {
  checkVisible(binding, binding.visible)
  const maxCollection = options?.maxCollection ?? 100
  const revisionColumn =
    options?.revision === undefined || !Object.hasOwn(binding.columns, options.revision)
      ? undefined
      : binding.columns[options.revision]
  if (options?.revision !== undefined && revisionColumn === undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] ${binding.name} has no column for its revision "${options.revision}"`,
    )
  }
  if (
    revisionColumn !== undefined &&
    !String((revisionColumn as { readonly dataType?: unknown }).dataType).startsWith('number')
  ) {
    throw new Error(
      `[foldkit-remote-drizzle] ${binding.name}'s revision "${options?.revision}" is not a number column`,
    )
  }
  if (!Number.isInteger(maxCollection) || maxCollection < 1) {
    throw new Error(
      `[foldkit-remote-drizzle] ${binding.name}'s maxCollection must be a whole number above 0`,
    )
  }
  for (const field of Object.keys(options?.policies ?? {})) {
    const relation = binding.relations[field]
    if (relation === undefined || relation.kind === 'one') {
      throw new Error(
        `[foldkit-remote-drizzle] policy "${field}" on entity "${binding.name}" needs a collection relation`,
      )
    }
  }
  const unserved = (options?.shared ?? []).filter(field => !Object.hasOwn(binding.fields, field))
  if (unserved.length > 0) {
    throw new Error(
      `[foldkit-remote-drizzle] ${binding.name}'s shared fields name no member: ${unserved.join(', ')}`,
    )
  }
  const perViewer = Object.keys(binding.computed).filter(
    field => binding.computed[field]!.viewer !== undefined,
  )
  // A shared field's written value goes to every subscriber as it is, and this one is each reader's own.
  const sharedPerViewer = perViewer.filter(field => options?.shared?.includes(field) === true)
  if (sharedPerViewer.length > 0) {
    throw new Error(
      `[foldkit-remote-drizzle] ${binding.name}'s ${sharedPerViewer.join(', ')} depend on who reads them, so none is shared`,
    )
  }
  // The inverse of a `one` lists one row, which no order places.
  const lists = Object.entries(binding.relations).flatMap(([field, relation]) =>
    relation.kind === 'one' || (relation.kind === 'many' && relation.single === true)
      ? []
      : [{ field, relation, binding: relation.entity, terms: relation.orderBy ?? [] }],
  )
  const orders = Object.fromEntries(
    lists.map(({ field, relation, ...ordered }) => {
      const { child, held, parent } = childSide(binding, relation)
      return [field, orderAsks(ordered, [child, held, parent])]
    }),
  )
  const ordering = Object.values(orders).flat()
  const discloses = options?.discloses ?? []
  const seen = seenThrough(binding, discloses)
  const asks = RemoteServer.relationAsks(
    binding,
    orders,
    // One that a link is found by is not stale for being no order's.
    discloses.flatMap(said =>
      disclosed([said], [...lists, { binding, terms: [] }]).filter(
        ({ owner, key }) =>
          !seen.discloses(said) ||
          ordering.some(asked => asked.entity === owner.name && asked.key === key),
      ),
    ),
  )
  const through = answeredThrough(binding)
  return {
    entity: binding.name,
    judges: true,
    sharedMembers: sharedMembersOf(binding),
    ...(through.size === 0 ? {} : { through }),
    tellsOf: entitiesTold(binding, Object.keys(options?.policies ?? {})),
    fields: new Set(Object.keys(binding.fields)),
    ...(asks.size === 0 ? {} : { asks }),
    ...(options?.shared === undefined ? {} : { shared: new Set(options.shared) }),
    ...(perViewer.length === 0 ? {} : { perViewer }),
    read: context =>
      Effect.gen(function* () {
        const unmounted = perViewer.filter(field => context.fields.includes(field))
        if (context.viewer === undefined && unmounted.length > 0) {
          return yield* new RemoteServerError({
            message: `${binding.name}'s ${unmounted.join(', ')} depend on who reads them, and this read was given no viewer: read it through the server it is mounted in`,
          })
        }
        if (context.ids.length === 0) return []
        // What a rule is judged over is a column of the row or a link it holds: a member
        // that is neither (a list, a count) is left out, and so unknown to the rule.
        const judged = (context.judged ?? []).filter(
          member =>
            Object.hasOwn(binding.columns, member) ||
            pick(binding.relations, member)?.kind === 'one',
        )
        if (!projectsAny(binding, [...context.fields, ...judged])) return []
        const database = yield* DrizzleDatabase
        const columns = selectColumns(binding, [...context.fields, ...judged])
        // Under a name no field has, so a revision not asked for is never sent as a value.
        if (revisionColumn !== undefined) columns[REVISION_ALIAS] = revisionColumn
        for (const field of context.fields) {
          const computed = binding.computed[field]
          if (computed === undefined) continue
          const relation = computed.over ?? binding.relations[computed.relation]
          if (relation === undefined || relation.kind === 'one') continue
          const { parentKey } = childSide(binding, relation)
          columns[parentKey.name] = parentKey
        }
        // A row the principal may not see is not read, so it is not there to them.
        const read = yield* selectRows(database, binding.table, columns, {
          where: withFilters(
            whereIds(binding, context.ids),
            yield* visibleFor(binding, context.principal),
          ),
        })
        const rows = askedFor(context.ids, read)

        // The rows as stored, before a link to a row this principal may not see is hidden below.
        const stored =
          context.judged === undefined
            ? undefined
            : rows.map(row => relationRefs(binding, judged, row))
        const unsure = rows.map((): Array<string> => [])

        for (const field of new Set([...context.fields, ...judged])) {
          const relation = binding.relations[field]
          if (relation === undefined) continue

          const window = pick(context.windows, field)
          if (relation.kind === 'one') {
            if (window !== undefined) {
              return yield* new RemoteServerError({
                message: `Relation "${field}" is singular and cannot be windowed`,
              })
            }
            const targetVisible = yield* visibleFor(relation.entity, context.principal)
            // A ref to a row this principal may not see would say the row exists, and
            // which one. One read finds the targets they may see; the rest read as none.
            const held = [
              ...new Set(rows.map(row => row[field]).filter(id => id !== null && id !== undefined)),
            ]
            const seen =
              targetVisible === undefined || held.length === 0
                ? undefined
                : new Set(
                    (yield* selectRows(
                      database,
                      relation.entity.table,
                      { id: idColumn(relation.entity) },
                      { where: and(among(idColumn(relation.entity), held), targetVisible) },
                    )).map(target => String(target.id)),
                  )
            rows.forEach((row, index) => {
              const id = row[field]
              row[field] =
                id === null || id === undefined || seen?.has(String(id)) === false
                  ? null
                  : Entity.refKey({ entity: relation.entity.name, id: String(id) })
              if (row[field] === null && targetVisible !== undefined) unsure[index]!.push(field)
            })
            continue
          }

          if (relation.kind === 'many' && relation.single === true && window !== undefined) {
            return yield* new RemoteServerError({
              message: `Relation "${field}" is singular and cannot be windowed`,
            })
          }
          const side = childSide(binding, relation)
          const targetId = side.child
          // The target id is the final tie-breaker, so ranking and ordering
          // agree and a page never drops a row that ties on the order columns.
          const declared = relation.orderBy ?? []
          const order: ReadonlyArray<OrderTerm> = declared.some(term => term.key === targetId)
            ? declared
            : [...declared, { key: targetId, direction: 'asc' }]
          // The same order with the child's id read off the table holding the
          // parent column, which a join leaves equal: SQLite cannot read an order
          // of the target's id from an index of a through table, and sorts every
          // child of the parent to find the first.
          const heldOrder = placedBy(
            order.map(term => (term.key === targetId ? { ...term, key: side.held } : term)),
            side.held,
          )
          const naturalOrder = orderByTerms(heldOrder, 'forward')
          const parentKeys = [
            ...new Set(
              rows.map(row => row[field]).filter(key => key !== null && key !== undefined),
            ),
          ]
          /** What a child of a parent must hold to be shown there. */
          const shown = [
            relation.where,
            pick(options?.policies, field)?.(context.principal),
            yield* seen.rows(field, context.principal),
          ]
          // One statement for every parent, keeping the first `keep` children of
          // each in `order`: the statement count does not grow with the parents,
          // nor its rows with their children. Each parent's children are asked
          // with their own `limit`, rather than all ranked and the rest dropped, so
          // with an index on the parent column and `order` the database stops after
          // `keep` of them however many the parent holds. Postgres reads them by a
          // lateral join, which leaves it no order of joins to choose; SQLite has
          // none, and finds each row again through a correlated `in`.
          const firstOf = (
            parents: ReadonlyArray<unknown>,
            filters: ReadonlyArray<SQL | undefined>,
            order: ReadonlyArray<SQL>,
            keep: number,
          ) => {
            const joined =
              side.join === undefined
                ? sql`${side.table}`
                : sql`${side.table} inner join ${side.join.table} on ${side.join.on}`
            const isPostgres = isPostgresColumn(side.parent)
            const once = isPostgres ? sql`distinct on (${letters(side.parentKey)}) ` : sql``
            const each = sql`(select ${once}${side.parentKey} as p from ${binding.table} where ${among(side.parentKey, [...parents])}) as foldkit_parents`
            const own = withFilters(pointsAt(side.parent, sql`foldkit_parents.p`), ...filters)
            const ordered = sql`order by ${sql.join([...order], sql`, `)}`
            const first = (read: SQL) =>
              sql`select ${read} from ${joined} where ${own} ${ordered} limit ${keep}`
            if (isPostgres) {
              const rows = sql.identifier('foldkit_first')
              return selectRows(
                database,
                sql`${each}, lateral (${first(sql`${targetId}, ${side.parent}, row_number() over (${ordered})`)}) as ${rows}(child, parent, place)`,
                {
                  child: sql`${rows}.child`.mapWith(targetId),
                  parent: sql`${rows}.parent`.mapWith(side.parent),
                },
                { orderBy: [sql`${rows}.place`] },
              )
            }
            const kept = sql`(select foldkit_parents.p, foldkit_parents.p, ${targetId}, ${letters(targetId)} from ${each}, ${joined} where ${pointsAt(side.parent, sql`foldkit_parents.p`)} and (${targetId}, ${letters(targetId)}) in (${first(sql`${targetId}, ${letters(targetId)}`)}))`
            return selectRows(
              database,
              side.table,
              { child: targetId, parent: side.parent },
              {
                where: sql`(${side.parent}, ${letters(side.parent)}, ${targetId}, ${letters(targetId)}) in ${kept}`,
                innerJoin: side.join,
                orderBy: order,
              },
            )
          }

          if (window !== undefined) {
            const shape = shapeWindow(window, { defaultSize: 20 })
            if (shape.cursor !== undefined && context.ids.length !== 1) {
              return yield* RemoteServer.tell(`Relation "${field}" cursor needs a single parent`)
            }
            const empty = { refs: [] as ReadonlyArray<string>, hasNext: false, hasPrevious: false }
            const traversalOrder = orderByTerms(heldOrder, shape.traversal)

            let keyset: SQL | undefined
            if (shape.cursor !== undefined) {
              const at = Option.filter(cursorId(relation.entity.name, shape.cursor), id =>
                canHoldId(targetId, id),
              )
              if (Option.isNone(at))
                return yield* RemoteServer.tell(
                  `Relation "${field}" cursor is not the key of a "${relation.entity.name}" ref`,
                )
              // Only a row the page could show places it, by where this parent has it: one hidden
              // by the target's Read rule or the relation's policy, or of another parent, answers
              // as an unknown one does, so a cursor tells neither that it exists nor where it
              // sorts, nor what else points at it. A policy may read a through table.
              const cursorRows = yield* selectRows(database, side.table, cursorSelection(order), {
                where: and(isRow(targetId, at.value), pointsAny(side.parent, parentKeys), ...shown),
                innerJoin: side.join,
                limit: 1,
              })
              const cursorRow = cursorRows[0]
              if (cursorRow === undefined) {
                return yield* RemoteServer.tell(`Relation "${field}" cursor no longer resolves`)
              }
              keyset = keysetWhere(heldOrder, keysOf(order, cursorRow), shape.traversal)
            }

            const byParent = new Map<string, Array<Record<string, unknown>>>()
            if (parentKeys.length > 0) {
              const childRows = yield* firstOf(
                parentKeys,
                [...shown, keyset],
                traversalOrder,
                shape.pageSize + 1,
              )
              for (const child of childRows) {
                const rows_ = byParent.get(String(child.parent)) ?? []
                rows_.push(child)
                byParent.set(String(child.parent), rows_)
              }
            }

            for (const row of rows) {
              const key = row[field]
              if (key === null || key === undefined) {
                row[field] = empty
                continue
              }
              // An empty page under a cursor still has its cursor-side boundary.
              const childRows = byParent.get(String(key)) ?? []
              const natural = shape.traversal === 'backward' ? [...childRows].reverse() : childRows
              const page = buildPage({
                rows: natural,
                pageSize: shape.pageSize,
                traversal: shape.traversal,
                cursor: shape.cursor,
                cursorOf: child => String(child.child),
              })
              row[field] = {
                refs: page.rows.map(child =>
                  Entity.refKey({ entity: relation.entity.name, id: String(child.child) }),
                ),
                hasNext: page.hasNext,
                hasPrevious: page.hasPrevious,
              }
            }
            continue
          }

          // The inverse side of a one-to-one reads as the one ref, or none.
          const single = relation.kind === 'many' && relation.single === true
          const byParent = new Map<string, string[]>()
          if (parentKeys.length > 0) {
            // A list read whole has no `hasNext` to say it was cut short: one past
            // the bound is read, so a parent holding more is refused, not truncated.
            const childRows = yield* firstOf(
              parentKeys,
              shown,
              naturalOrder,
              single ? 1 : maxCollection + 1,
            )
            for (const child of childRows) {
              const refs = byParent.get(String(child.parent)) ?? []
              refs.push(Entity.refKey({ entity: relation.entity.name, id: String(child.child) }))
              byParent.set(String(child.parent), refs)
            }
          }
          for (const row of rows) {
            const key = row[field]
            const refs = key === null || key === undefined ? [] : (byParent.get(String(key)) ?? [])
            if (refs.length > maxCollection) {
              return yield* new RemoteServerError({
                message: `${binding.name}.${field} holds more than ${maxCollection} rows for one ${binding.name}, more than a read of it whole may: read it with a window (Entity.page), or raise the source's maxCollection`,
              })
            }
            row[field] = single ? (refs[0] ?? null) : refs
          }
        }

        for (const field of context.fields) {
          const computed = binding.computed[field]
          if (computed === undefined) continue
          const relation = computed.over ?? binding.relations[computed.relation]
          if (relation === undefined || relation.kind === 'one') {
            return yield* new RemoteServerError({
              message: `Computed field "${field}" needs collection relation "${computed.relation}"`,
            })
          }
          const side = childSide(binding, relation)
          const parentKeys = [
            ...new Set(
              rows
                .map(row => row[side.parentKey.name])
                .filter(key => key !== null && key !== undefined),
            ),
          ]
          // A count of rows the principal may not see would say how many there are.
          const shown = [
            pick(options?.policies, computed.relation)?.(context.principal),
            yield* seen.rows(field, context.principal),
          ]
          const keyOf = (row: Record<string, unknown>): Option.Option<string> =>
            Option.map(Option.fromNullishOr(row[side.parentKey.name]), String)
          const viewing = computed.viewer
          if (viewing !== undefined) {
            // A Derived.exists: the least id among the rows pointing here and at the reader.
            // `Expr.viewer` of the Entity the viewer relation points at; a read
            // given no viewer was refused above.
            const reader = Option.flatMap(Option.fromUndefinedOr(context.viewer), viewer =>
              viewerIdOf({ name: viewing.entity }, { viewer }),
            )
            const found = new Map<string, string>()
            if (parentKeys.length > 0 && Option.isSome(reader)) {
              const witness = sql<string>`min(${side.child})`
              const witnessRows = yield* selectRows(
                database,
                side.table,
                { witness, parent: letters(side.parent) },
                {
                  where: withFilters(
                    among(side.parent, parentKeys),
                    pointsAt(viewing.column, reader.value),
                    ...shown,
                  ),
                  innerJoin: side.join,
                  groupBy: [letters(side.parent)],
                },
              )
              for (const witnessRow of witnessRows)
                found.set(String(witnessRow.parent), String(witnessRow.witness))
            }
            for (const row of rows)
              row[field] = Option.getOrNull(
                Option.flatMap(keyOf(row), key => Option.fromUndefinedOr(found.get(key))),
              )
            continue
          }
          const counts = new Map<string, number>()
          if (parentKeys.length > 0) {
            const count = sql<number>`count(*)`.mapWith(Number)
            const countRows = yield* selectRows(
              database,
              side.table,
              { count, parent: letters(side.parent) },
              {
                where: withFilters(among(side.parent, parentKeys), computed.where, ...shown),
                innerJoin: side.join,
                groupBy: [letters(side.parent)],
              },
            )
            for (const countRow of countRows) {
              counts.set(String(countRow.parent), Number(countRow.count))
            }
          }
          for (const row of rows)
            row[field] = Option.match(keyOf(row), {
              onNone: () => 0,
              onSome: key => counts.get(key) ?? 0,
            })
        }

        const shown = new Set(['id', ...context.fields])
        const unshown = judged.filter(member => !shown.has(member))
        const records = rows.map((row, index) => {
          const revision = row[REVISION_ALIAS]
          for (const member of unshown) delete row[member]
          return {
            id: String(row.id),
            values: row,
            ...(typeof revision === 'number' ? { revision } : {}),
            ...(stored === undefined
              ? {}
              : { stored: StoredRow.read(stored[index]!, judged, unsure[index]) }),
          }
        })
        return RemoteServer.inOrder(context.ids, records)
      }),
    ...(options?.authorize === undefined ? {} : { authorize: options.authorize }),
    ...(options?.filter === undefined ? {} : { filter: options.filter }),
    ...(binding.visible === undefined ? {} : { visible: binding.visible }),
  }
}

/**
 * A `RemoteServer.query` source over a keyset-paginated table. The connection's
 * cursor is the row identity; a requested cursor's ordering tuple is re-read
 * before the page query, so the wire cursor stays a string.
 */
export const query = <P = unknown, Input = unknown>(
  descriptor: QueryDescriptor<string, Input, ConnectionSpec>,
  options: {
    readonly entity: AnyEntityBinding
    /**
     * The order of the rows, ending on a unique column. As a function it reads the
     * query's input, which is how a list sorts by what the user chose: the input is
     * part of the connection's identity, so each order pages on its own cursors. A
     * computed order that leaves the id out is tie-broken by it.
     *
     * Omitted when the descriptor carries a body (`Query.define`), whose own
     * ordering is compiled instead.
     */
    readonly orderBy?:
      | readonly OrderTerm[]
      | ((input: Input, principal: P) => readonly OrderTerm[])
      | undefined
    /**
     * Extra SQL this server adds, in its own dialect. With a body it is
     * conjoined with what the body compiled to rather than replacing it, so a
     * binding can narrow a query it did not write.
     */
    readonly where?: ((input: Input, principal: P) => SQL | undefined) | undefined
    /**
     * The members the list may tell of though its reader is not shown them: a
     * field, a link or, in an `orderBy`, a column no field is bound to. The
     * order of the rows, or which of them answer the input, says what such a
     * member holds, so `RemoteServer.make` refuses a query that orders by, or
     * compares its input with, one its source does not serve, and a reader who
     * may not read one is `Forbidden`. A list ordered by one named here pages on
     * cursors that name a row and hold no value. A body's path or exists reaches no
     * row by a link, or for a field, its reader may not read, unless it is named here.
     */
    readonly discloses?: ReadonlyArray<Discloses | AnyColumn> | undefined
    readonly defaultPageSize?: number | undefined
    readonly maxPageSize?: number | undefined
  },
): QuerySource<P, DrizzleDatabase> => {
  const body = descriptor.body
  if (options.orderBy === undefined && body === undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] query "${descriptor.name}" needs an orderBy, or a descriptor declared with Query.define whose body has one`,
    )
  }
  if (typeof options.orderBy !== 'function' && options.orderBy?.length === 0) {
    throw new Error(
      `[foldkit-remote-drizzle] query "${descriptor.name}" needs a non-empty, stable orderBy; add a unique tie-breaker column`,
    )
  }
  // What a body reads, its ordering's fields among it, is checked against the
  // binding at registration; an ordering the input chooses is resolved per
  // request.
  if (body !== undefined) checkFields(body, options.entity, descriptor.name)
  checkVisible(options.entity, options.entity.visible)
  const linkRules =
    body === undefined ? undefined : reachedRules(options.entity, body, options.discloses ?? [])
  if (body !== undefined && body.orderBy.length === 0 && options.orderBy === undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] query "${descriptor.name}" has a body with no ordering; a connection pages on a stable order, so give it one`,
    )
  }
  // One order, read by both sides: a client places rows by the body's.
  if (body !== undefined && body.orderBy.length > 0 && options.orderBy !== undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] query "${descriptor.name}" declares its order in its body, so an orderBy here would order it otherwise than the client reads it`,
    )
  }
  // A live list's rows are read as the entity its query lists: a table of
  // another would answer ids that name no row of it.
  if (descriptor.Result.entity !== options.entity.name) {
    throw new Error(
      `[foldkit-remote-drizzle] query "${descriptor.name}" lists "${descriptor.Result.entity}", but is bound to ${options.entity.name}'s table`,
    )
  }
  // A body reads its inputs as rows are stored; the server gives a source the input decoded.
  const encodeInput = Schema.encodeUnknownEffect(
    descriptor.StoredInput as unknown as Schema.Codec<unknown, Readonly<Record<string, unknown>>>,
  )
  const { orderBy: ownOrder } = options
  const askedBy = (terms: ReadonlyArray<OrderTerm>) =>
    orderAsks({ binding: options.entity, terms }, [idColumn(options.entity)])
  const asks = RemoteServer.queryAsks<P>(descriptor, {
    discloses: disclosed(options.discloses ?? [], [{ binding: options.entity, terms: [] }]),
    ...(ownOrder === undefined
      ? {}
      : {
          order:
            typeof ownOrder === 'function'
              ? (input, principal) => askedBy(ownOrder(input as Input, principal))
              : askedBy(ownOrder),
        }),
  })
  const declared: QuerySource<P, DrizzleDatabase> = {
    query: descriptor.name,
    entity: options.entity.name,
    asks,
    Input: descriptor.Input,
    ...(options.entity.visible === undefined ? {} : { visible: options.entity.visible }),
    run: ({ input, window, principal, viewer }) =>
      Effect.gen(function* () {
        if (
          (window.after !== undefined && window.before !== undefined) ||
          (window.first !== undefined && window.last !== undefined)
        ) {
          return yield* RemoteServer.tell(
            'A query window cannot combine after with before, or first with last',
          )
        }

        const binding = options.entity
        // The body compiles with what its `Expr.viewer` and `Expr.now` read, for this request.
        const target =
          body === undefined || linkRules === undefined
            ? binding
            : {
                ...binding,
                context: exprContext(body, viewer, yield* Clock.currentTimeMillis),
                ...(yield* reachedVisibility(binding, body, linkRules, principal)),
              }
        const stored =
          body === undefined
            ? {}
            : yield* encodeInput(input).pipe(
                Effect.mapError(
                  () =>
                    new RemoteServerError({
                      message: `Invalid input of query "${descriptor.name}"`,
                    }),
                ),
              )
        const shape = shapeWindow(window, {
          defaultSize: options.defaultPageSize,
          maxSize: options.maxPageSize,
        })
        const database = yield* DrizzleDatabase
        const id = idColumn(binding)
        // What the body reads is checked at registration, so a compile error
        // here is the request's input (a search holding NUL, a sort naming no
        // order offered): the client's to be told, as a query error, not a
        // defect. Anything else is a bug.
        const computed =
          typeof options.orderBy === 'function'
            ? options.orderBy(input as Input, principal)
            : (options.orderBy ??
              (body === undefined
                ? []
                : yield* compileFor(() => compileOrderBy(body, target, stored, descriptor.name))))
        // What the input asks for may not be unique, and neither is what a body
        // asks for: both say what the rows mean rather than how a cursor walks
        // them, so the id makes either stable. A literal order written here is
        // this binding's own, and stays exactly as it was given.
        const tieBreak = typeof options.orderBy === 'function' || options.orderBy === undefined
        const orderBy = placedBy(
          !tieBreak || computed.some(term => term.key === id)
            ? computed
            : [...computed, { key: id, direction: 'asc' }],
          id,
        )
        // The body's question, this server's own extra question, and the
        // binding's visibility rule are conjoined: a body can narrow what a
        // principal may see and never widen it.
        const compiled =
          body === undefined
            ? []
            : yield* compileFor(() => compileWhere(body, target, stored, descriptor.name))
        const asked = options.where?.(input as Input, principal)
        // A row is listed by a link the body follows from it only where its reader may read the link.
        const visible = yield* admitted(binding, principal, [
          binding.visible,
          ...(linkRules?.followed ?? []),
        ])
        const baseWhere = and(...compiled, asked, visible)
        let where = baseWhere
        // SQL this binding orders by may read anything, so its value is kept from the cursor too.
        const byId =
          asks.ordersByDisclosed ||
          (ownOrder !== undefined && orderBy.some(({ key }) => !is(key, Column)))
        const unminted = RemoteServer.tell(
          'The query cursor is not one this server minted for this order: send the cursor a page of it gave (`end.cursor`, or `start.cursor` to page back), not a row’s id',
        )

        if (shape.cursor !== undefined) {
          const cursor = shape.cursor
          /** The order's keys at the row `cursorId` names, as it is now; none when it is not there. */
          const keysAt = (cursorId: string) =>
            Effect.map(
              selectRows(database, binding.table, cursorSelection(orderBy), {
                where: and(baseWhere, isRow(id, cursorId)),
                limit: 1,
              }),
              rows => Option.map(Option.fromUndefinedOr(rows[0]), row => keysOf(orderBy, row)),
            )
          const gone = RemoteServer.tell('The query cursor no longer resolves to a row')
          const values = yield* CursorRead.$match(readCursor(cursor, orderBy), {
            // Values where none was minted are a guess at what the order hides.
            Keys: ({ values }) => (byId ? Effect.fail(unminted) : Effect.succeed(values)),
            Id: ({ id: cursorId }) =>
              canHoldId(id, cursorId)
                ? Effect.flatMap(
                    keysAt(cursorId),
                    Option.match({ onNone: () => Effect.fail(gone), onSome: Effect.succeed }),
                  )
                : Effect.fail(unminted),
            Invalid: () => Effect.fail(unminted),
          })
          const predicate = keysetWhere(orderBy, values, shape.traversal)
          where =
            where === undefined
              ? predicate
              : predicate === undefined
                ? where
                : and(where, predicate)
        }

        // Each order term under a key of its own, unless it is the id column,
        // which may be named anything and is selected once.
        const own: Record<string, AnyColumn | SQL> = { id }
        const columns = cursorSelection(orderBy, own)
        const rows = yield* selectRows(database, binding.table, columns, {
          where,
          orderBy: orderByTerms(orderBy, shape.traversal),
          limit: shape.pageSize + 1,
        })
        const natural = shape.traversal === 'backward' ? [...rows].reverse() : rows
        return toQueryPage({
          entity: binding.name,
          rows: natural,
          pageSize: shape.pageSize,
          traversal: shape.traversal,
          cursor: shape.cursor,
          idOf: row => String(row.id),
          cursorOf: row =>
            Option.getOrElse(byId ? Option.none() : keyCursor(keysOf(orderBy, row, own)), () =>
              idCursor(String(row.id)),
            ),
        })
      }),
  }
  declarations.set(declared, {
    name: descriptor.name,
    body: Option.fromUndefinedOr(body),
    binding: options.entity,
  })
  return declared
}

/**
 * Where a declared `Write` lands in this table, for `RemoteServer.write`: one
 * `update ... returning` of the row by id, setting each field's column to its
 * value as the store encodes it, and answering the written fields as they now
 * are. With `expect`, the row is written only while its revision column still
 * holds that value, and the column moves on by one in the same statement, so of
 * two writes from one revision one finds nothing to write. A binding with a
 * `visible` rule reads back through it (`read`), so an answer shows its writer
 * only a row they may read.
 */
/**
 * The SQL that makes a database move `binding`'s revision on every update that
 * does not move it itself: a handler's, `applyEdits`', raw SQL. A guarded
 * writer pinned to the revision then sees every change, not only those of
 * writers that cooperate. An update that sets the revision itself (a declared
 * write's, by one; a journal's, to a sequence) is left as it set it, so nothing
 * moves twice. Migrate with it once:
 *
 * ```ts
 * sqlite.exec(revisionTrigger(Db.Todo, 'revision'))
 * ```
 *
 * Not for a table Sync writes: `applyEdits` sets the revision to a commit
 * sequence, and a second change in one operation keeps it, which the trigger
 * would move past that sequence.
 */
export const revisionTrigger = (binding: AnyEntityBinding, revision: string): string => {
  const column = binding.columns[revision]
  if (column === undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] revisionTrigger: ${binding.name} has no column for its revision "${revision}"`,
    )
  }
  const moved = quoted(column.name)
  const tableName = getTableName(binding.table)
  // One name per database (a Postgres function's, per schema): `a_b` and `c` would join
  // as `a` and `b_c` do, so a name holding `_` says where the table's name ends.
  const trigger =
    tableName.includes('_') || column.name.includes('_')
      ? `${tableName}_${column.name}_moves_${tableName.length}`
      : `${tableName}_${column.name}_moves`
  // Postgres cuts a longer name to 63 bytes, and two cut alike would be one again.
  if (!is(binding.table, SQLiteTable) && new TextEncoder().encode(trigger).length > 63) {
    throw new Error(
      `[foldkit-remote-drizzle] revisionTrigger: ${binding.name}'s trigger "${trigger}" is longer than Postgres's 63 bytes`,
    )
  }
  // Run again, it keeps (SQLite) or replaces (Postgres) what it made, rather than failing.
  if (is(binding.table, SQLiteTable)) {
    const table = quoted(getTableName(binding.table))
    const id = quoted(idColumn(binding).name)
    return `create trigger if not exists ${quoted(trigger)} after update on ${table} for each row when new.${moved} = old.${moved}
begin update ${table} set ${moved} = old.${moved} + 1 where ${id} = new.${id}; end;`
  }
  // A table in a `pgSchema` is named by it, and so is its function.
  const schema = postgresOperations().tableConfig(binding.table).schema
  const within = (name: string) =>
    schema === undefined ? quoted(name) : `${quoted(schema)}.${quoted(name)}`
  const table = within(getTableName(binding.table))
  const name = within(trigger)
  return `create or replace function ${name}() returns trigger language plpgsql as $$
begin if new.${moved} = old.${moved} then new.${moved} := old.${moved} + 1; end if; return new; end $$;
create or replace trigger ${quoted(trigger)} before update on ${table} for each row execute function ${name}();`
}

/**
 * Where a writer records each update and insert it lands, by the operation that
 * asked for it, so a retry of that operation is answered from the record rather
 * than written again. Without one, a create of an id already taken is refused,
 * retry or not. A table the application migrates:
 *
 * ```sql
 * create table write_ledger (
 *   scope text not null, operation text not null, target text not null,
 *   answer text not null, at bigint not null, request text,
 *   primary key (scope, operation, target)
 * );
 * create index write_ledger_at on write_ledger (at);
 * ```
 *
 * `target` is the row (`Entity:id`), so one operation that updates two rows
 * records each, and an operation id sent again for another row is not that
 * row's retry. `at` is milliseconds, past a Postgres `integer`. `request` is
 * a SHA-256 digest of what the operation asked (its mutation, keys and
 * input): an operation id sent again with another request is refused rather
 * than answered as a retry. A ledger made before it gains the column with
 * `alter table write_ledger add column request text`; a record without one
 * is answered as a retry, as before, until its retention passes.
 */
export interface WriteLedger<P> {
  /** The ledger table, its columns named `scope`, `operation`, `target`, `answer`, `at` and `request`. */
  readonly table: Table & {
    readonly scope: AnyColumn
    readonly operation: AnyColumn
    readonly target: AnyColumn
    readonly answer: AnyColumn
    readonly at: AnyColumn
    readonly request: AnyColumn
  }
  /** Whose operations they are (a principal's key), so no one is answered with another's write. */
  readonly scope: (principal: P) => string
  /** How long an answer is kept, in milliseconds: a day unless given. A later retry is new. */
  readonly retention?: number
}

/** A SQLite statement, run where its transaction is: no await between it and the commit. */
interface SyncStatement {
  all(): ReadonlyArray<Record<string, unknown>>
  run(): unknown
}

type Rows = ReadonlyArray<Record<string, unknown>>

/** A ledger transaction's builders, typed only as far as the ledger uses them. */
interface LedgerTx {
  select(columns: Record<string, AnyColumn | SQL | SQL.Aliased>): {
    from(source: Table | SQL): PromiseLike<ReadonlyArray<Record<string, unknown>>> & {
      where(
        condition: SQL | undefined,
      ): SyncStatement & PromiseLike<ReadonlyArray<Record<string, unknown>>>
    }
  }
  insert(table: Table): {
    values(values: Record<string, unknown>): SyncStatement & PromiseLike<unknown>
  }
  delete(table: Table): { where(condition: SQL | undefined): SyncStatement & PromiseLike<unknown> }
  /** Postgres's only: the advisory lock that orders a retry behind its own original. */
  execute(query: SQL): PromiseLike<unknown>
}

/** The provided Drizzle database, as far as a ledger needs it: a transaction or a batch, and its kind. */
interface LedgerDatabase extends LedgerTx {
  /** `'sync'` for a driver whose statements run where they are called (node-sqlite, better-sqlite3). */
  readonly resultKind?: string
  transaction<A>(body: (tx: LedgerTx) => A): A
  /** D1's: statements run in order as one transaction, each one's result in its place. */
  batch(statements: ReadonlyArray<unknown>): PromiseLike<ReadonlyArray<unknown>>
  run(query: SQL): unknown
}

/** A cascading delete's builders, typed only as far as it uses them. */
interface CascadeTx {
  select(columns: Record<string, AnyColumn | SQL | SQL.Aliased>): {
    from(table: Table | SQL): SyncStatement &
      PromiseLike<ReadonlyArray<Record<string, unknown>>> & {
        where(condition: SQL): SyncStatement & PromiseLike<ReadonlyArray<Record<string, unknown>>>
      }
  }
  delete(table: Table): {
    where(condition: SQL | undefined): {
      returning(
        columns: Record<string, AnyColumn>,
      ): SyncStatement & PromiseLike<ReadonlyArray<Record<string, unknown>>>
    }
  }
  update(table: Table): {
    set(values: Record<string, null>): {
      where(condition: SQL): {
        returning(
          columns: Record<string, AnyColumn | SQL.Aliased>,
        ): SyncStatement & PromiseLike<ReadonlyArray<Record<string, unknown>>>
      }
    }
  }
  /** Postgres's only: a statement run as written (the row lock a cascade holds). */
  execute(query: SQL): PromiseLike<unknown>
}

/** The provided Drizzle database, as far as a cascading delete needs it. */
interface CascadeDatabase extends CascadeTx {
  readonly resultKind?: string
  transaction<A>(body: (tx: CascadeTx) => A): A
  batch(
    statements: ReadonlyArray<unknown>,
  ): PromiseLike<ReadonlyArray<ReadonlyArray<Record<string, unknown>>>>
}

/**
 * The rows of one Entity a cascading delete would take that its requirement
 * refuses (`refused`, a select of their ids), and what a refusal says.
 */
interface CascadeRefusal {
  readonly entity: string
  readonly step: AnyEntityBinding
  readonly reason: Option.Option<string>
  readonly refused: SQL
  /** What the refusal says the delete would do: `delete a Like you may not delete`. */
  readonly would: string
}

/** What fails a D1 batch with `mark` in its message, where it is evaluated. */
const failsAs = (mark: string) => sql`json_extract('{}', ${sql.raw(`'${mark}'`)})`
/**
 * What a D1 batch fails with to be undone: it runs its statements to the end
 * unless one fails, so a delete that missed evaluates a JSON path SQLite
 * refuses, whose error holds the path.
 */
const MISSED = 'foldkit_remote_delete_missed'
const undone = failsAs(MISSED)
/** A delete that took no row along and cleared no link. */
const goneAlone = DeleteOutcome.Deleted({
  cascaded: [],
  cleared: [],
  unseen: { cascaded: [], cleared: [] },
})
/** As `MISSED`, of a write that left a row not holding what it must after, by the rule's place. */
const unheldAs = (at: number) => `foldkit_remote_write_unheld_${at}`

/** As `MISSED`, of a delete whose rows to unlink are others than those read before it. */
const MOVED = 'foldkit_remote_clear_moved'
/** As `unheldAs`, of the rows of one Entity a delete unlinked. */
const unlinkedAs = (at: number) => `foldkit_remote_clear_unheld_${at}`

/**
 * What the rows of one Entity must hold once a delete has cleared their links
 * through `edges`, and how the delete is refused where one does not.
 */
interface Unlinking {
  readonly step: AnyEntityBinding
  readonly edges: ReadonlyArray<PointerEdge>
  /** The rule over the row left, given the ids of the rows each link was cleared of. */
  readonly holds: (cleared: (edge: PointerEdge) => ReadonlyArray<unknown>) => SQL
  /** What the delete is answered with where a row does not hold it. */
  readonly refusal: Effect.Effect<Option.Option<DeleteOutcome>, RemoteForbidden>
}

/** A delete refused for the rows it would change, named by their Entity alone. */
const wouldRefuse = (would: string, reason: Option.Option<string>): RemoteForbidden =>
  RemoteServer.forbid(
    Option.match(reason, {
      onNone: () => `It would ${would}`,
      onSome: said => `It would ${would}: ${said}`,
    }),
  )

/**
 * A rule asked of the row a write leaves, over every row as the write leaves them, and how a write
 * that left one not holding it is refused: a guard's (`requires.after`), or an invariant that reads
 * another row.
 */
interface Leaving {
  /** The row's id once written. */
  readonly id: string
  readonly holds: SQL
  readonly refusal: RemoteForbidden | RemoteInvalid
  /** Where Postgres is to hold the rows it is decided by until the write commits. */
  readonly holding: Option.Option<Holding>
}
/**
 * Whether SQLite refused `failsAs(mark)`, by the sentence it says of that alone: an error may
 * hold the statement too, which holds the mark, and a trigger may raise it.
 */
const failedOn = (mark: string, error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes(`bad JSON path: '${mark}'`) || failedOn(mark, error.cause))
const isMissed = (error: unknown): boolean => failedOn(MISSED, error)

/** Whether the database is D1's, which refuses the `BEGIN` its Drizzle `transaction` sends. */
const isD1 = (database: unknown): boolean =>
  (database as { readonly constructor: { readonly [entityKind]?: string } }).constructor[
    entityKind
  ] === 'D1Database'

/** An answer as a ledger keeps it: JSON, a bigint as its digits. */
const answerText = (answer: unknown): string =>
  JSON.stringify(answer, (_, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  )

const STEP = sql.raw('foldkit_remote_step')

/**
 * `body` on a synchronous SQLite driver as one step, undone where it throws. A savepoint
 * made by hand and not Drizzle's `transaction`, which begins one: this is a transaction where
 * none is open, and a part of the one a handler has begun itself, whose other writes stay.
 */
const insideSavepoint = <A>(database: Pick<LedgerDatabase, 'run'>, body: () => A): A => {
  database.run(sql`savepoint ${STEP}`)
  try {
    const done = body()
    database.run(sql`release ${STEP}`)
    return done
  } catch (error) {
    try {
      database.run(sql`rollback to ${STEP}`)
      database.run(sql`release ${STEP}`)
    } catch {
      // SQLite has undone the whole transaction itself (a full disk, `RAISE(ROLLBACK)`):
      // no savepoint is left, and what is told is why.
    }
    throw error
  }
}

/** What one update did inside its ledger's transaction. */
type Ledgered =
  | { readonly _tag: 'Recorded'; readonly answer: string }
  | { readonly _tag: 'Written'; readonly rows: ReadonlyArray<Record<string, unknown>> }

const DAY = 24 * 60 * 60 * 1000

/** What an operation asked, as its ledger keeps it: the SHA-256 of the request, in hex. */
const digestOf = (request: string): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(request))),
    hash => Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''),
  )

/**
 * Whether a ledger's record is of this request: one recorded before the ledger
 * kept requests holds none, and is taken as it, as it was before.
 */
const recordedFor = (found: Record<string, unknown>, digest: string): boolean =>
  found['request'] === null || found['request'] === digest

/**
 * Each binding's `ServerOnlyRules` report: the rules no CHECK can hold, worked
 * out once, as its first writer is built, and reported on its first write and
 * no other. Nothing when every rule has a CHECK.
 */
const serverOnlyReports = new WeakMap<AnyEntityBinding, Effect.Effect<void>>()
const serverOnlyReport = (binding: AnyEntityBinding): Effect.Effect<void> => {
  const known = serverOnlyReports.get(binding)
  if (known !== undefined) return known
  const { serverOnly } = checkConstraints(binding)
  let reported = false
  const report =
    serverOnly.length === 0
      ? Effect.void
      : Effect.suspend(() => {
          if (reported) return Effect.void
          reported = true
          return Diagnostics.report(
            serverOnlyRules(binding.name, getTableName(binding.table), serverOnly),
          )
        })
  serverOnlyReports.set(binding, report)
  return report
}

/** Whether a column holds integers: Drizzle names it `number int32`, `number int53`, `number uint16`… */
const holdsIntegers = (column: AnyColumn | undefined): boolean =>
  column !== undefined && /^number u?int\d+$/.test(column.dataType)

/** Whether an invariant is asked of the rows a write leaves, rather than of the one row it writes. */
const readsElsewhere = (held: Invariant): boolean => held.elsewhere.length > 0
/** Invariants by what they are judged over: the row itself, or others beside it. */
const byRow = (judged: ReadonlyArray<Invariant>) => ({
  own: judged.filter(held => !readsElsewhere(held)),
  elsewhere: judged.filter(readsElsewhere),
})

/**
 * What a write's precondition and its Entity's invariants may use: a writer is
 * given no viewer and no time yet, so neither context term.
 */
const writeOperations = supported.filter(operation => operation !== 'viewer' && operation !== 'now')

/**
 * What the database behind `table` guarantees of concurrent writes, as the
 * writer uses it. SQLite runs one writing transaction at a time. A SQLite
 * table may be D1's, which the writer learns only per request: D1 is SQLite
 * behind one writer, so a statement, and a batch, which is one transaction,
 * runs as if alone: serializable. But D1 has no transaction a read and a
 * later write share, so that isolation reaches one statement or batch, and
 * nothing spans two round trips. That is all the writer uses: it judges every
 * rule in the statement, or the batch, that writes (`judgesInStatement`). The
 * durable journal declares D1 the same way. Postgres runs transactions at
 * once under READ COMMITTED unless it is set otherwise, each transaction one
 * unit, and the writer locks no row but the one it writes.
 */
const storeOf = (table: Table, serializable: boolean, parentRowLock: boolean): StoreCapabilities =>
  is(table, SQLiteTable)
    ? { name: 'SQLite', isolation: 'serializable', isolates: 'statement', parentRowLock: false }
    : {
        name: 'Postgres',
        isolation: serializable ? 'serializable' : 'read-committed',
        isolates: 'transaction',
        parentRowLock,
      }

/** What an update asks of a writer. */
type WriteRequest<P = unknown> = Parameters<EntityWriter<P, DrizzleDatabase>['update']>[0]
/** What an update writes: the values it sets, the links it points, the fields it moves or computes. */
type Bound = Pick<WriteRequest, 'values' | 'links' | 'increments' | 'assignments'>

/** What the Entity a write is declared on says of its rows, compiled once for the table it lands in. */
interface Ruled {
  readonly entity: AnyEntity
  readonly invariants: ReadonlyArray<Invariant>
  /**
   * Each field's column and stored-Schema rules over the value an update leaves in it: stated
   * in its statement where SQL states them all, as the field's CHECK would; none where it cannot.
   */
  readonly stored: Readonly<
    Record<
      string,
      {
        readonly column: AnyColumn
        readonly rule: Option.Option<(value: AnyColumn | SQL) => ReadonlyArray<SQL>>
        /** Whether it may hold a null, so one a computation leaves is no sign it was refused. */
        readonly nullable: boolean
      }
    >
  >
  /** The fields it sets from the write's clock, which a retry stamps anew. */
  readonly clocked: ReadonlySet<string>
}

/** What an update's statement holds of the fields it writes, and what was read to judge them. */
interface Storable {
  readonly holds: ReadonlyArray<SQL>
  /** The fields the statement holds to what was read; none when no field was judged in memory. */
  readonly pins: ReadonlyArray<string>
  /** The row as read for that judgement: none when it was not there, or not read. */
  readonly read: Option.Option<Readonly<Record<string, unknown>>>
}

/** How many times an update is tried again when the row moved between its statement and what it was judged by, before or after. */
const RETRIES = 8

export const writer = <P = unknown, B extends AnyEntityBinding = AnyEntityBinding>(
  binding: B,
  options: {
    readonly ledger?: WriteLedger<P>
    /**
     * Runs each write in a serializable Postgres transaction, whatever level
     * the database is set to, and again when Postgres rolls it back because
     * another write ran beside it. `RemoteServer.write` then lets a rule that
     * reads other rows through, which it refuses on Postgres otherwise. Given a
     * transaction you opened as its database, it writes in that one, and
     * refuses one that is not serializable. SQLite needs none.
     */
    readonly isolation?: 'serializable'
    /**
     * Postgres-only parent-row lock (`SELECT ... FOR UPDATE` in ascending id
     * order) and optional transactional stored-total update (`onWrite`). When
     * set, the writer declares `store.parentRowLock = true`.
     */
    readonly parentLock?: ParentLock<keyof B['fields'] & string> | undefined
    /**
     * The column holding the row's revision, a number: every update moves it
     * on by one in its statement, whatever it `expect`s, and answers it
     * (`EntityWriter.revision`). Beside `revisionTrigger` it moves once: the
     * trigger leaves an update that moved the revision itself.
     */
    readonly revision?: (keyof B['fields'] & string) | undefined
    /**
     * What lets the writer answer from an operator's `commutative` and
     * `associative` claims, to let `field := op(field, amount)` land in any
     * order (`EntityWriter.commutes`). With none it applies no claim, and such
     * a write with no `expect` is refused where it is served.
     * `RewritePolicy.verified(evidence)` applies the claims tested of this
     * binding's memory implementation (`Conformance.claims` of
     * `foldkit-entity/conformance`); `RewritePolicy.trusted` applies them as
     * declared.
     */
    readonly rewritePolicy?: ForeignRewritePolicy | undefined
  } = {},
): EntityWriter<P, DrizzleDatabase> => {
  const asked = checkReaderOptions(options)
  if (!asked.ok) throw asked.refusal
  const ledger = options.ledger
  const parentLock = options.parentLock
  if (parentLock !== undefined && is(binding.table, SQLiteTable)) {
    throw new Error(
      `[foldkit-remote-drizzle] writer: parentLock on ${binding.name} is supported on Postgres only; SQLite/D1 has no SELECT ... FOR UPDATE.`,
    )
  }
  const existingParentIds = async (tx: unknown, id: string): Promise<ReadonlyArray<string>> => {
    if (parentLock === undefined) return []
    const cols: Record<string, AnyColumn> = {}
    for (const field of parentLock.by) {
      const col = binding.columns[field]
      if (col !== undefined) cols[field] = col
      else {
        const rel = binding.relations[field]
        if (rel !== undefined && rel.kind === 'one') cols[field] = rel.field
      }
    }
    if (Object.keys(cols).length === 0) return []
    const rows = await (tx as ParentLockTransaction)
      .select(cols)
      .from(binding.table as unknown as PgTable)
      .where(isRow(idColumn(binding), id))
    const row = rows[0]
    if (row === undefined) return []
    const ids: Array<string> = []
    for (const field of Object.keys(cols)) {
      const val = row[field]
      if (val !== null && val !== undefined) ids.push(String(val))
    }
    return ids
  }

  const parentIdsFrom = (
    values: Readonly<Record<string, unknown>>,
    links: Readonly<Record<string, Option.Option<EntityRef>>>,
  ): ReadonlyArray<string> => {
    if (parentLock === undefined) return []
    const ids: Array<string> = []
    for (const field of parentLock.by) {
      if (Object.hasOwn(links, field)) {
        const ref = links[field]
        if (ref !== undefined && Option.isSome(ref)) ids.push(ref.value.id)
      } else if (Object.hasOwn(values, field)) {
        const val = values[field]
        if (val !== null && val !== undefined) ids.push(String(val))
      }
    }
    return sortParentIds(ids)
  }
  // `set` is keyed by the table's own property names, not by its columns' SQL names.
  const keys = new Map<unknown, string>(
    Object.entries(getTableColumns(binding.table)).map(([key, column]) => [column, key]),
  )
  const keyOf = (field: string): string | undefined => {
    const column = binding.columns[field]
    return column === undefined ? undefined : keys.get(column)
  }
  const revisionField = options.revision
  const revisionColumn = revisionField === undefined ? undefined : binding.columns[revisionField]
  const revisionKey = revisionField === undefined ? undefined : keyOf(revisionField)
  if (revisionField !== undefined && (revisionColumn === undefined || revisionKey === undefined)) {
    throw new Error(
      `[foldkit-remote-drizzle] writer: ${binding.name} has no column for its revision "${revisionField}"`,
    )
  }
  if (revisionColumn !== undefined && !String(revisionColumn.dataType).startsWith('number')) {
    throw new Error(
      `[foldkit-remote-drizzle] writer: ${binding.name}'s revision "${revisionField}" is not a number column`,
    )
  }
  const missing = (what: string) =>
    new RemoteServerError({ message: `${binding.name} has no ${what}` })
  // The rows as a principal may read them, under the binding's `visible`. A
  // writer reads stored fields (what it wrote, what a rule reads), never a
  // member answered per reader, so it reads with no viewer.
  const readable = source<P>(binding)

  const { invariants } = binding
  const invariantName = (held: Invariant) => `${binding.name}'s invariant "${held.id}"`
  /** The Entity's invariants and, after them, the write's own postcondition, when it has one. */
  const judging = (of: Ruled, ensures: Invariant | undefined): ReadonlyArray<Invariant> =>
    ensures === undefined ? of.invariants : [...of.invariants, ensures]
  /**
   * An invariant that reads another row, asked of the row a write left: a column is the row after,
   * `before` holds its own fields as they were, and what it reads elsewhere is every row there is,
   * whoever may see it, since the server decides by it.
   */
  const elsewhereSql = (
    held: Invariant,
    over: AnyEntityBinding,
    before: Readonly<Record<string, AnyColumn | SQL>>,
    named: string,
  ): SQL =>
    and(
      ...compileWhere(held.body, { ...over, before, visibleOf: () => Option.none() }, {}, named),
    ) ?? sql`true`
  /** `held`'s own fields of the row before as its columns: the row a write that sets nothing leaves. */
  const unmoved = (held: Invariant, over: AnyEntityBinding, named: string) =>
    Object.fromEntries(held.before.map(key => [key, columnFor(over, key, named)]))
  const compileInvariant = (held: Invariant) => {
    const named = invariantName(held)
    // An invariant reads the row after the write (`next`), which a query does not.
    requireOperators([held.predicate], binding, named, [
      ...writeOperations,
      'next',
      'path',
      'exists',
    ])
    if (readsElsewhere(held)) {
      checkRule(held.body, binding, named)
      elsewhereSql(held, binding, unmoved(held, binding, named), named)
    } else compilePredicates([held.predicate], binding, {}, named)
  }
  // Checked and compiled once, so one this binding cannot run, in SQL or in
  // memory, fails where the writer is built.
  invariants.forEach(compileInvariant)
  // After the invariants are checked, so one this binding cannot run is refused by name first.
  const serverOnly = serverOnlyReport(binding)
  const fieldsOf = (entity: AnyEntity) =>
    Object.entries(entity.fields as Readonly<Record<string, { readonly schema: Schema.Top }>>)
  const ruled = new WeakMap<AnyEntity, Ruled>()
  /** What `entity` says of a row of this table: worked out where a write of it is served, once. */
  const ruledBy = (entity: AnyEntity): Ruled => {
    const known = ruled.get(entity)
    if (known !== undefined) return known
    const held = DomainEntity.invariants(entity)
    held.forEach(compileInvariant)
    const of: Ruled = {
      entity,
      invariants: held,
      stored: Object.assign(
        Object.create(null),
        Object.fromEntries(
          fieldsOf(entity).flatMap(([field, { schema }]) => {
            const column = binding.columns[field]
            return column === undefined
              ? []
              : [
                  [
                    field,
                    {
                      column,
                      rule: storedRule(schema.ast, column),
                      nullable: Schema.is(Schema.toEncoded(schema))(null),
                    },
                  ],
                ]
          }),
        ),
      ),
      clocked: new Set(
        Object.entries(entity.sets).flatMap(([field, set]) =>
          set.value.term === 'now' ? [field] : [],
        ),
      ),
    }
    ruled.set(entity, of)
    return of
  }
  /**
   * Why a write of `entity` cannot land here: a field the binding was given
   * another Schema for, or one its column cannot hold. The Entity's Schema is
   * the one rule of a field, so a second is refused rather than judged beside it.
   */
  const disagreements = (entity: AnyEntity): ReadonlyArray<string> =>
    fieldsOf(entity).flatMap(([field, { schema }]) => {
      if (Object.hasOwn(binding.given, field) && binding.given[field]!.ast !== schema.ast)
        return [
          `its binding was given a Schema for "${field}" that is not ${entity.name}'s own; take it from the Entity (${entity.name}.fields.${field}.schema) or leave "${field}" out of the binding's fields`,
        ]
      const column = binding.columns[field]
      return column === undefined
        ? []
        : Option.toArray(columnProblem(entity.name, field, schema, column))
    })

  /**
   * What an update leaves in each field it moves or computes, as SQL over the
   * row it writes: the column moved by the amount, or the computation.
   */
  const movedOf = (
    of: Ruled,
    increments: Readonly<Record<string, number>>,
    assignments: Readonly<Record<string, Computation>>,
  ): Effect.Effect<Readonly<Record<string, SQL>>, RemoteServerError> =>
    compileFor(() => {
      const moved: Record<string, SQL> = Object.create(null)
      const target = { ...binding, of: of.entity }
      const named = (field: string) => `${binding.name}'s "${field}"`
      for (const [field, amount] of Object.entries(increments))
        moved[field] = sql`(${movedSql(field, amount, target, named(field))})`
      for (const [field, computation] of Object.entries(assignments))
        moved[field] = Computation.$is('Value')(computation)
          ? asColumn(binding.columns[field]!, computation.value)
          : sql`(${assignedSql(field, computation, target, named(field))})`
      for (const [field, value] of Object.entries(moved))
        for (const name of storedNames.others(field)) moved[name] = value
      return moved
    })

  /**
   * What an update leaves is held to of the invariants that read another row, and what its own
   * statement holds so that the row they are asked of moved from the one read here: the fields of the
   * row before they read are gone once it is written.
   */
  const leftElsewhere = (
    id: string,
    judged: ReadonlyArray<Invariant>,
  ): Effect.Effect<
    {
      readonly rules: ReadonlyArray<Omit<Leaving, 'id'> & { readonly ofChange: boolean }>
      readonly pins: ReadonlyArray<SQL>
    },
    RemoteServerError,
    DrizzleDatabase
  > =>
    Effect.gen(function* () {
      const fields = [...new Set(judged.flatMap(held => held.before))]
      const columns = yield* compileFor(() =>
        fields.map(key => [key, columnFor(binding, key, `${binding.name}'s invariants`)] as const),
      )
      const read = fields.length === 0 ? Option.none() : yield* storedNow(id, columns)
      const row = Option.map(read, ({ values }) => judgedRow(values))
      const rules = yield* Effect.forEach(judged, held =>
        compileFor(() => {
          const named = invariantName(held)
          const holds = elsewhereSql(
            held,
            binding,
            Option.match(row, {
              // No row, so nothing is written, and nothing asked.
              onNone: () => unmoved(held, binding, named),
              onSome: values =>
                Object.fromEntries(
                  held.before.map(key => [
                    key,
                    asColumn(columnFor(binding, key, named), values[key] ?? null),
                  ]),
                ),
            }),
            named,
          )
          return {
            ofChange: DomainEntity.readsBefore(held),
            holds,
            refusal: invalidBy(held),
            holding: locksRead ? holdingRule(held.body, holds, binding, named) : Option.none(),
          }
        }),
      )
      return {
        rules,
        pins:
          fields.length === 0
            ? []
            : Option.match(read, { onNone: () => [sql`false`], onSome: ({ still }) => still }),
      }
    })

  /**
   * Row `id`'s `fields` as they are now, and what holds while each still stores what was read; none
   * where it is not there.
   */
  const storedNow = (
    id: string,
    fields: ReadonlyArray<readonly [key: string, column: AnyColumn]>,
  ) =>
    Effect.gen(function* () {
      const answered = returning(
        binding,
        fields.map(([key]) => key),
      )
      const rows = yield* selectRows(
        yield* DrizzleDatabase,
        binding.table,
        {
          ...answered.columns,
          ...Object.fromEntries(
            fields.map(([key, column]) => [`${STORED_ALIAS}${key}`, storedText(column)]),
          ),
        },
        { where: isRow(idColumn(binding), id) },
      )
      return Option.map(answeredOf(rows, answered), values => ({
        values,
        still: fields.map(([key, column]) =>
          stillStores(column, rows[0]?.[`${STORED_ALIAS}${key}`]),
        ),
      }))
    })

  /**
   * Each invariant over the change an update makes, for its `where`: a field
   * before is its column; after, a field the write sets is its new value as its
   * column types it (`asColumn`), one it moves or computes its expression
   * (`movedOf`), and any other its column, which the write leaves as it is. The
   * rows the statement writes are the rows judged.
   */
  const holdingInvariants = (
    judged: ReadonlyArray<Invariant>,
    values: Readonly<Record<string, unknown>>,
    moved: Readonly<Record<string, SQL>>,
  ): Effect.Effect<ReadonlyArray<SQL>, RemoteServerError> =>
    compileFor(() => {
      // Drizzle's operators take an expression where they take a column.
      const next: Record<string, SQL> = Object.assign(Object.create(null), moved)
      for (const { name, column } of members)
        if (Object.hasOwn(values, name)) next[name] = asColumn(column, values[name])
      const target = {
        table: binding.table,
        columns: binding.columns,
        given: binding.given,
        relations: binding.relations,
        next,
        operators: binding.operators,
      }
      return judged.flatMap(held =>
        compilePredicates([held.predicate], target, {}, invariantName(held)),
      )
    })

  /**
   * The row an update would leave, as `Write.apply` works it out: what a
   * guard judges and the statement writes, so a miss is explained by the
   * same row.
   */
  const proposedOf = (
    row: Readonly<Record<string, unknown>>,
    bound: Parameters<typeof Write.apply>[1],
  ): Readonly<Record<string, unknown>> =>
    Write.apply(row, bound, { operators: binding.operators.memory }).row

  /**
   * Whether `assignment` lands as one result in any order: `field := op(field,
   * amount)`, the amount reading no field, `op` implemented by both of this
   * binding's tables, and its `commutative` and `associative` claims, over
   * every value (a law narrowed by `Law.within` holds of less than a column
   * may store), applied under the rewrite policy given.
   */
  const commutes = (assignment: WriteAssignment): boolean => {
    const { expr, field } = assignment
    const node = Path.nodeOf(expr)
    if (!Node.$is('Call')(node) || node.args.length !== 2) return false
    const [own, amount] = node.args
    if (own === undefined || amount === undefined) return false
    if (!Option.contains(ownFieldKey(own), field.key)) return false
    const amountReads = dependenciesOf(wrap<EntityEnv, unknown>(amount))
    if (amountReads.fields.length > 0) return false
    // The operator the call is of: the one it calls that its amount does not, when one is.
    const [operator, ...others] = dependenciesOf(expr).operators.filter(
      each => !amountReads.operators.includes(each),
    )
    if (operator === undefined || others.length > 0) return false
    if (
      !binding.operators.memory.has(operator) ||
      !binding.operators.sql.has(operator) ||
      operator.claims.associative !== true
    )
      return false
    const op = foreignOpOf(operator)
    // Evidence names the implementation it tested, so it is asked of this binding's.
    const bound = foreignOf(readingOf([expr]), binding.operators.memory)
    return (
      RewritePolicy.applies(asked.rewritePolicy, op, 'commutative', bound) &&
      RewritePolicy.applies(asked.rewritePolicy, op, 'associative', bound)
    )
  }

  /** Each link a write points, as the id an invariant reads it as: null for none. */
  const linkIds = (
    links: Readonly<Record<string, Option.Option<EntityRef>>>,
  ): Readonly<Record<string, string | null>> =>
    Object.fromEntries(
      Object.entries(links).map(([key, link]) => [
        key,
        Option.getOrNull(Option.map(link, ref => ref.id)),
      ]),
    )
  /** Each member stored in the column another is stored in (`authorId` beside `author`), by name. */
  const members = storedMembers(binding)
  const shared = sharedMembersOf(binding)
  const storedNames = memberNames(shared)
  /**
   * What is written, with each value also under every other member stored in its
   * column, since writing one writes them all: a rule reads whichever it names.
   */
  const throughout = underEachName(shared, holdsOf(binding), 'id')
  /**
   * All an update changes in its row, each field once: what it asked for, with
   * its revision moved on by one as an amount beside the others (a write that
   * names the revision is refused where it is served). The statement
   * sets it, and every rule and every explanation of a miss reads it, so
   * nothing the statement writes goes unjudged.
   */
  const landing = ({ values, links, increments, assignments, expect }: WriteRequest<P>): Bound => ({
    values,
    links,
    increments: {
      ...increments,
      ...Option.match(expect, { onNone: () => ({}), onSome: ({ field }) => ({ [field]: 1 }) }),
      ...(revisionField === undefined ? {} : { [revisionField]: 1 }),
    },
    assignments,
  })
  /** What a write sets, under every member it writes: each value, and each link as its id. */
  const setIn = ({ values, links }: Pick<Bound, 'values' | 'links'>) =>
    throughout({ ...values, ...linkIds(links) })
  /**
   * Refused when what the write sets is not what its column would store, so every rule after it
   * judges the stored value: a link's text id a number column reads as another number (`1e3`, or
   * past the safe range), or two members of one column given two values.
   */
  const refuseUnheld = (
    id: string,
    { values, links }: Pick<Bound, 'values' | 'links'>,
  ): Effect.Effect<void, RemoteInvalid> => {
    const ids = linkIds(links)
    const refused = (name: string, why: string) =>
      Effect.fail(
        RemoteServer.invalid(`${binding.name} ${id}: ${name} ${why}`, Option.none(), [name]),
      )
    const inexact = members.find(
      ({ name, column, link }) =>
        link &&
        Object.hasOwn(ids, name) &&
        ids[name] !== null &&
        !exactId(column, String(ids[name])),
    )
    if (inexact !== undefined)
      return refused(inexact.name, 'names an id its column would not hold as given')
    const asked = { ...values, ...ids }
    const torn = Object.entries(asked).find(([name, value]) =>
      storedNames
        .others(name)
        .some(
          other =>
            Object.hasOwn(asked, other) &&
            !StoredRow.same(throughout({ [other]: asked[other] })[name], value),
        ),
    )
    return torn === undefined
      ? Effect.void
      : refused(torn[0], 'is stored in the column of another member the write gives another value')
  }
  /** A row as answered (each link its ref key) with each link as the id an invariant reads. */
  const judgedRow = (row: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
    const read: Record<string, unknown> = { ...row }
    for (const [key, relation] of Object.entries(binding.relations))
      if (relation.kind === 'one' && typeof row[key] === 'string')
        read[key] = idOfRef(row[key], `${binding.name}.${key}`)
    return read
  }

  /**
   * For each relation that restricts deleting a row of this Entity (#467):
   * whether another row points at `id` through it. The delete's own statement holds
   * `not exists` of each, so a row pointed at is never removed, and no check
   * runs apart from the delete. On Postgres a link committed while the
   * delete runs is not seen (#521): only a foreign key holds against it.
   */
  const pointedAt = (id: string) =>
    (binding.restricts ?? []).map(edge => ({
      edge,
      exists: sql`exists (select 1 from ${edge.owner.table} where ${and(
        pointsAt(edge.column, id),
        // The row named goes, and its own link with it.
        ...(edge.owner === binding ? [sql`not ${isRow(idColumn(binding), id)}`] : []),
      )})`,
    }))

  /**
   * For each link a write sets through a relation declared `onDelete`, to a
   * other row: whether that row is there. The statement that writes holds each, so
   * a link never points at a row that is gone (`EntityWriter.checksTargets`). Row
   * `id` itself is there once written, so its link to itself asks nothing.
   */
  const targetsOf = (id: string, links: Readonly<Record<string, Option.Option<EntityRef>>>) =>
    (binding.guards ?? []).flatMap(key => {
      const relation = binding.relations[key]
      const link = Object.hasOwn(links, key) ? links[key] : undefined
      if (relation?.kind !== 'one' || link === undefined || Option.isNone(link)) return []
      const target = relation.entity
      if (link.value.id === id && idColumn(target) === idColumn(binding)) return []
      const at = isRow(idColumn(target), link.value.id)
      const column = relation.field
      return [
        {
          key,
          column,
          target,
          at,
          exists: sql`exists (select 1 from ${target.table} where ${at})`,
        },
      ]
    })

  /**
   * The row `set` makes, selected from the row its first link points at and
   * only while every link's row is there: an insert that lands with its links
   * pointing at rows, or lands nothing, in one statement. A column `set` leaves
   * out gets what Drizzle's own insert computes for it (`$defaultFn`,
   * `$onUpdate`, and on SQLite a declared `default`); any other is left out of
   * the insert, so the database gives it its own default (a serial, an
   * identity, a default only the table declares), as Drizzle's `default` does
   * on Postgres.
   */
  const insertedWhile =
    (
      set: Readonly<Record<string, unknown>>,
      [first, ...rest]: Arr.NonEmptyReadonlyArray<ReturnType<typeof targetsOf>[number]>,
    ) =>
    (query: InsertSelect) => {
      const columns: Readonly<Record<string, Column>> = getTableColumns(binding.table as Table)
      const sqlite = is(binding.table, SQLiteTable)
      const fields: Record<string, SQL> = {}
      for (const [key, column] of Object.entries(columns)) {
        const value =
          set[key] !== undefined
            ? set[key]
            : column.defaultFn !== undefined
              ? column.defaultFn()
              : sqlite && column.default !== null && column.default !== undefined
                ? column.default
                : column.onUpdateFn !== undefined && (sqlite || !column.default)
                  ? column.onUpdateFn()
                  : undefined
        if (value !== undefined)
          fields[key] = is(value, SQL) ? value : sql`${sql.param(value, column)}`
      }
      return query
        .select(fields)
        .from(first.target.table)
        .where(and(first.at, ...rest.map(({ exists }) => exists)))
    }

  /**
   * Read after a write of row `id` missed: refuses the first link of `targets`
   * whose row is not there, named by the relation alone.
   */
  const refuseGone = (id: string, targets: ReturnType<typeof targetsOf>) =>
    Effect.gen(function* () {
      const database = yield* DrizzleDatabase
      for (const { key, target, at } of targets) {
        const found = yield* selectRows(
          database,
          target.table,
          { id: idColumn(target) },
          { where: at, limit: 1 },
        )
        if (found.length === 0) return yield* goneRefusal(id, key)
      }
    })

  /** Row `id`'s link `key` points at a row that is not there: named by the relation alone. */
  const goneRefusal = (id: string, key: string) =>
    RemoteServer.invalid(
      `${binding.name} ${id} links "${key}" to a row that is not there`,
      Option.none(),
      [key],
    )

  /**
   * `write` of row `id`, refused where a target the statement found there is deleted before its
   * foreign key looks: by `rule`, where one is asked of what the write leaves, so that the two
   * answers do not say which ids exist. A serializable write is run again instead, and finds it gone.
   */
  const whileThere =
    (
      id: string,
      targets: ReturnType<typeof targetsOf>,
      rule: Option.Option<RemoteForbidden> = Option.none(),
    ) =>
    <A, E, R>(write: Effect.Effect<A, E, R>) =>
      refusingGone(
        binding.table,
        options.isolation === 'serializable'
          ? []
          : targets.map(({ key, column, target }) => ({
              column,
              target: target.table,
              refusal: Option.getOrElse(rule, () => goneRefusal(id, key)),
            })),
        write,
      )

  /**
   * Whether a foreign key holds the links of `relation` (`EntityWriter.foreignKey`):
   * its table declares one on the link's column, and is Postgres's, which always
   * enforces one. SQLite enforces one only under a pragma the writer cannot see.
   */
  const foreignKey = (relation: LinkRelation): boolean => {
    const reached = new Set<AnyEntityBinding>([binding])
    const reach = (at: AnyEntityBinding): void => {
      for (const { owner } of at.cascades ?? [])
        if (!reached.has(owner)) {
          reached.add(owner)
          reach(owner)
        }
    }
    reach(binding)
    for (const { owner } of [...(binding.restricts ?? []), ...(binding.clears ?? [])])
      reached.add(owner)
    const owner = [...reached].find(at => at.name === relation.owner.name)
    return (
      owner !== undefined &&
      !is(owner.table, SQLiteTable) &&
      (owner.keyed ?? []).includes(relation.key)
    )
  }

  // What a delete takes with it (`onDelete: 'cascade'`), worked out once: a cycle is refused here.
  const plan =
    (binding.cascades ?? []).length === 0 ? Option.none() : Option.some(cascadePlan(binding))

  const clears = binding.clears ?? []
  /** Each declared link to a row a delete removes: the one named, or one that goes with it. */
  const pointers = [
    binding,
    ...Option.match(plan, {
      onNone: () => [],
      onSome: ({ steps }) => steps.map(step => step.binding),
    }),
  ].flatMap(({ table: target, cascades = [], restricts = [], clears = [] }) =>
    [...cascades, ...restricts, ...clears].map(({ owner, column }) => ({
      table: owner.table,
      column,
      target,
    })),
  )
  // Each Entity whose links a delete clears and that holds invariants, with each such relation of its.
  const judgedClears = Object.values(Arr.groupBy(clears, edge => edge.entity)).filter(
    ([{ owner }]) => owner.invariants.some(held => !readsElsewhere(held)),
  )
  /** Each cleared link's column by its key in its table, which `update().set` names. */
  const clearedKey = (edge: PointerEdge): string =>
    Object.entries(getTableColumns(edge.owner.table)).find(
      ([, column]) => column === edge.column,
    )?.[0] ?? edge.relation

  /** The rows whose links through `edges` a delete of `id` clears: those pointing at it that stay. */
  const clearedBy = (edges: Arr.NonEmptyReadonlyArray<PointerEdge>, id: string): SQL => {
    const [{ owner }] = edges
    const own = idColumn(owner)
    const going = Option.flatMap(plan, held =>
      Option.map(
        Option.fromUndefinedOr(held.steps.find(step => step.binding === owner)),
        step => sql`not ${pointsAmong(own, held.removed(step, id))}`,
      ),
    )
    return sql.join(
      [
        sql`(${sql.join(
          edges.map(edge => pointsAt(edge.column, id)),
          sql` or `,
        )})`,
        ...(owner === binding ? [sql`not ${isRow(own, id)}`] : []),
        ...Option.toArray(going),
      ],
      sql` and `,
    )
  }

  /**
   * The row deleted, every row declared to go with it, and every link to it
   * declared cleared, in one transaction, or on D1 in one batch: first what
   * each Entity's removal will take and each row whose link it clears, as the
   * principal may see them (`visible`); then whether the row named is there and
   * holds all the delete asks, judged once, over the rows as they were; then
   * each link cleared, the rest removed, leaves first, and the row itself. A
   * delete that missed is undone whole. So is one whose statements report
   * other rows than those read before it was judged (one linked meanwhile, or
   * one a trigger kept): what is answered as gone or cleared is what went. Last,
   * each row unlinked is held to `unlinking` over the rows the delete left, and one
   * that does not hold it undoes the delete, answered by its refusal.
   */
  const withCascade = (
    plan: Option.Option<CascadePlan>,
    id: string,
    where: SQL | undefined,
    refusing: ReadonlyArray<CascadeRefusal>,
    unlinking: ReadonlyArray<Unlinking>,
    principal: P,
  ): Effect.Effect<
    Option.Option<DeleteOutcome>,
    RemoteServerError | RemoteForbidden,
    DrizzleDatabase
  > =>
    Effect.gen(function* () {
      const database = (yield* DrizzleDatabase) as unknown as CascadeDatabase
      const steps = Option.match(plan, { onNone: () => [], onSome: held => held.steps })
      const seen = yield* Effect.forEach(steps, step =>
        Effect.map(visibleFor(step.binding, principal), visible => ({ step, visible })),
      )
      const clearing = yield* Effect.forEach(clears, edge =>
        Effect.map(visibleFor(edge.owner, principal), visible => ({ edge, visible })),
      )
      const seenFlag = (visible: SQL | undefined) =>
        // Named: D1 hands a batch's rows back keyed by column name, and a column named `1`
        // sorts before every other key, so its values would land on the wrong fields.
        (visible === undefined ? sql`1` : sql`case when ${visible} then 1 else 0 end`).as('seen')
      const rootWhere = and(where, ...refusing.map(({ refused }) => sql`not exists (${refused})`))
      // One row, whether the delete lands. On D1 a miss fails the batch, which undoes it.
      const judging = (db: CascadeTx, holds: SQL, fails = undone) =>
        db
          .select({
            holds: sql`case when ${holds} then 1 else ${isD1(database) ? fails : sql`0`} end`.as(
              'holds',
            ),
          })
          .from(sql`(select 1) as asked`)
      const removedBy = (step: CascadeStep) =>
        Option.match(plan, {
          onNone: () => sql`select null where false`,
          onSome: held => held.removed(step, id),
        })
      const links = (step: CascadeStep) =>
        Object.entries(step.binding.relations).flatMap(([key, relation]) =>
          relation.kind === 'one' ? [[key, relation] as const] : [],
        )
      const statements = (db: CascadeTx) => [
        ...seen.map(({ step, visible }) =>
          db
            .select({
              id: idColumn(step.binding),
              ...Object.fromEntries(links(step).map(([key, relation]) => [key, relation.field])),
              seen: seenFlag(visible),
            })
            .from(step.binding.table)
            .where(pointsAmong(idColumn(step.binding), removedBy(step))),
        ),
        // Whether the principal may see each row to be cleared, judged before
        // its link is cleared, since `visible` may read that link (#518).
        ...clearing.map(({ edge, visible }) =>
          db
            .select({ id: idColumn(edge.owner), seen: seenFlag(visible) })
            .from(edge.owner.table)
            .where(clearedBy([edge], id)),
        ),
        judging(db, sql`exists (select 1 from ${binding.table} where ${rootWhere ?? sql`1 = 1`})`),
        ...clearing.map(({ edge }) =>
          db
            .update(edge.owner.table)
            .set({ [clearedKey(edge)]: null })
            .where(clearedBy([edge], id))
            .returning({ id: idColumn(edge.owner) }),
        ),
        // The leaves go first, while the rows they are reached through are there.
        ...steps.map(step =>
          db
            .delete(step.binding.table)
            .where(pointsAmong(idColumn(step.binding), removedBy(step)))
            .returning({ id: idColumn(step.binding) }),
        ),
        db
          .delete(binding.table)
          .where(isRow(idColumn(binding), id))
          .returning({ id: idColumn(binding) }),
      ]
      const failed = 'Database write failed'
      const judgedAt = seen.length + clearing.length
      type Rows = ReadonlyArray<Record<string, unknown>>
      /** The ids of the rows `unlinking` is asked of, of those read for each edge that clears. */
      const unlinkedBy = ({ edges }: Pick<Unlinking, 'edges'>, read: ReadonlyArray<Rows>) => [
        ...new Set(
          clearing.flatMap(({ edge }, at) =>
            edges.includes(edge) ? (read[at] ?? []).map(row => row['id']) : [],
          ),
        ),
      ]
      /** Whether each row of `ids` holds what it must now that its link is cleared. */
      const unlinked = (db: CascadeTx, each: Unlinking, read: ReadonlyArray<Rows>, at = 0) =>
        judging(
          db,
          sql`not exists (select 1 from ${each.step.table} where ${amongRows(idColumn(each.step), unlinkedBy(each, read))} and (${each.holds(edge => unlinkedBy({ edges: [edge] }, read))}) is not true)`,
          failsAs(unlinkedAs(at)),
        )
      /**
       * A D1 batch, each write followed by a statement that fails it where a row it was to
       * change is still as it was: once the batch has run it cannot be undone.
       */
      const batched = (db: CascadeTx, read: ReadonlyArray<Rows>) => {
        const left = [
          ...clearing.map(({ edge }) => [edge.owner, clearedBy([edge], id)] as const),
          ...steps.map(
            step => [step.binding, pointsAmong(idColumn(step.binding), removedBy(step))] as const,
          ),
          [binding, isRow(idColumn(binding), id)] as const,
        ]
        const asked = (statement: unknown) => ({ statement, answers: false })
        const counted = ({ edge }: (typeof clearing)[number], ids: ReadonlyArray<unknown>) =>
          sql`(select count(*) from ${edge.owner.table} where ${clearedBy([edge], id)}) = ${ids.length} and (select count(*) from ${edge.owner.table} where ${clearedBy([edge], id)} and ${amongRows(idColumn(edge.owner), ids)}) = ${ids.length}`
        return [
          // Nothing tells a row unlinked in this batch from one that pointed nowhere, so they
          // are named by a read before it, which must still be all of them.
          ...clearing.flatMap((each, at) =>
            unlinking.some(({ edges }) => edges.includes(each.edge))
              ? [
                  asked(
                    judging(
                      db,
                      counted(
                        each,
                        (read[at] ?? []).map(row => row['id']),
                      ),
                      failsAs(MOVED),
                    ),
                  ),
                ]
              : [],
          ),
          ...statements(db).flatMap((statement, at) => {
            const write = left[at - judgedAt - 1]
            if (write === undefined) return [{ statement, answers: true }]
            const [{ table }, still] = write
            return [
              { statement, answers: true },
              asked(judging(db, sql`not exists (select 1 from ${table} where ${still})`)),
            ]
          }),
          ...unlinking.map((each, at) => asked(unlinked(db, each, read, at))),
        ]
      }
      const holds = (rows: Rows | undefined) => Number(rows?.[0]?.['holds']) === 1
      /** Each write's rows, beside those read of it before it was judged. */
      const written = (results: ReadonlyArray<Rows>) => {
        const [taken, shown] = [results.slice(0, seen.length), results.slice(seen.length, judgedAt)]
        const [cleared, removed] = [
          results.slice(judgedAt + 1, judgedAt + 1 + clearing.length),
          results.slice(judgedAt + 1 + clearing.length),
        ]
        return { taken, shown, cleared, removed, root: removed[steps.length] ?? [] }
      }
      const idsOf = (rows: Rows) => rows.map(row => String(row['id'])).sort()
      /** Whether the row named went, and with it the rows read before and no other. */
      const landed = (results: ReadonlyArray<Rows>): boolean => {
        const { taken, shown, cleared, removed, root } = written(results)
        const same = (read: ReadonlyArray<Rows>, reported: ReadonlyArray<Rows>) =>
          read.every((rows, at) => Equal.equals(idsOf(rows), idsOf(reported[at] ?? [])))
        return root.length > 0 && same(taken, removed) && same(shown, cleared)
      }
      const rolledBack = Symbol('withCascade.rollback')
      const lockedCount = (result: unknown): number =>
        Array.isArray(result)
          ? result.length
          : typeof result === 'object' &&
              result !== null &&
              'rows' in result &&
              Array.isArray(result.rows)
            ? result.rows.length
            : 0
      /** The one of `unlinking` a delete was undone for: thrown in its transaction as itself. */
      const unheldBy = (error: unknown) => unlinking.find(each => each === error)
      /** One batch, over the rows `read` before it: `moved` where those to unlink are others by now. */
      const inBatch = Effect.fnUntraced(function* () {
        for (let attempt = 0; attempt <= RETRIES; attempt++) {
          const read: Array<Rows> = []
          if (unlinking.length > 0)
            for (const { edge } of clearing)
              read.push(
                yield* runStatement(
                  () =>
                    database
                      .select({ id: idColumn(edge.owner) })
                      .from(edge.owner.table)
                      .where(clearedBy([edge], id)),
                  failed,
                ),
              )
          const done = yield* runStatement(() => {
            const asked = batched(database, read)
            return Promise.resolve(database.batch(asked.map(each => each.statement))).then(
              (results): ReadonlyArray<Rows> | Unlinking | 'moved' | undefined =>
                results.filter((_, at) => asked[at]!.answers),
              error => {
                if (isMissed(error)) return undefined
                if (failedOn(MOVED, error)) return 'moved' as const
                const unheld = unlinking.find((_, at) => failedOn(unlinkedAs(at), error))
                if (unheld !== undefined) return unheld
                throw error
              },
            )
          }, failed)
          if (done !== 'moved') return done
        }
        return yield* new RemoteServerError({
          message: `${binding.name} ${id}: the rows pointing at it kept changing while its delete was judged`,
        })
      })
      const results: ReadonlyArray<Rows> | Unlinking | undefined = isD1(database)
        ? yield* inBatch()
        : database.resultKind === 'sync'
          ? // A synchronous driver's transaction commits as its body returns: no await in it.
            // Throw `rolledBack` where the delete missed, which undoes what it wrote.
            yield* runStatement(
              () =>
                Promise.resolve().then(() => {
                  try {
                    return database.transaction(tx => {
                      const done = statements(tx).map((each, at) => {
                        const rows = each.all()
                        if (at === judgedAt && !holds(rows)) throw rolledBack
                        return rows
                      })
                      if (!landed(done)) throw rolledBack
                      for (const each of unlinking)
                        if (!holds(unlinked(tx, each, written(done).shown).all())) throw each
                      return done
                    })
                  } catch (error) {
                    const unheld = unheldBy(error)
                    if (error === rolledBack || unheld !== undefined) return unheld
                    throw error
                  }
                }),
              failed,
            )
          : yield* runStatement(
              () =>
                database
                  .transaction(async tx => {
                    // Postgres: lock the root row first, then every row the cascade takes
                    // (parents before children) and every row whose link it clears, all
                    // `for update`, before any statement reads or writes. With a foreign key
                    // on each edge, locking a parent blocks new children from linking to it;
                    // locking children blocks concurrent updates to non-FK columns checked
                    // by `cascading`, `clearing`, or `clearBreaks`.
                    if (!is(binding.table, SQLiteTable)) {
                      const rootLocked = lockedCount(
                        await tx.execute(
                          sql`select 1 from ${binding.table} where ${isRow(idColumn(binding), id)} for update`,
                        ),
                      )
                      if (rootLocked === 0) throw rolledBack
                      for (const step of [...steps].reverse()) {
                        const lockStep = () =>
                          tx.execute(
                            sql`select 1 from ${step.binding.table} where ${pointsAmong(idColumn(step.binding), removedBy(step))} order by ${idColumn(step.binding)} for update`,
                          )
                        if (step.self.length === 0) {
                          await lockStep()
                        } else {
                          // A self-cascade can grow while deeper rows are not yet locked; repeat
                          // until the locked set stops growing (locked rows cannot be modified
                          // or deleted, so the count is monotonically non-decreasing).
                          let locked = lockedCount(await lockStep())
                          while (locked > 0) {
                            const next = lockedCount(await lockStep())
                            if (next === locked) break
                            locked = next
                          }
                        }
                      }
                      for (const edges of Object.values(Arr.groupBy(clears, edge => edge.entity))) {
                        const owner = edges[0].owner
                        const pointing = or(...edges.map(edge => pointsAt(edge.column, id)))
                        await tx.execute(
                          sql`select 1 from ${owner.table} where ${pointing} order by ${idColumn(owner)} for update`,
                        )
                      }
                    }
                    const done: Array<Rows> = []
                    for (const each of statements(tx)) {
                      const rows = await each
                      if (done.push(rows) === judgedAt + 1 && !holds(rows)) throw rolledBack
                    }
                    // Under READ COMMITTED a row linked since the rows were read is one nothing judged.
                    if (!landed(done)) throw rolledBack
                    for (const each of unlinking)
                      if (!holds(await unlinked(tx, each, written(done).shown))) throw each
                    return done
                  })
                  .catch(error => {
                    const unheld = unheldBy(error)
                    if (error === rolledBack || unheld !== undefined) return unheld
                    throw error
                  }),
              failed,
            )
      if (results === undefined) return Option.none()
      if ('refusal' in results) return yield* results.refusal
      // Held by each statement of D1's batch, which is committed by now: no refusal, a fault of ours.
      if (!landed(results))
        return yield* new RemoteServerError({
          message: `a delete of ${binding.name} reported other rows than it was to change`,
        })
      const { taken, shown, cleared: reported } = written(results)
      const cascadedOf = (visible: boolean) =>
        seen.flatMap(({ step }, at) =>
          (taken[at] ?? [])
            .filter(row => (Number(row['seen']) === 1) === visible)
            .map((row): CascadedRow => ({
              entity: step.binding.name,
              id: String(row['id']),
              links: Object.fromEntries(
                links(step).map(([key, relation]) => [
                  key,
                  Option.map(Option.fromNullishOr(row[key]), target => ({
                    entity: relation.entity.name,
                    id: String(target),
                  })),
                ]),
              ),
            })),
        )
      // What was cleared, by whether the principal saw it before.
      const clearedOf = (visible: boolean) =>
        clearing.flatMap(({ edge }, at): ReadonlyArray<EntityRef> => {
          const known = new Set(
            (shown[at] ?? [])
              .filter(row => Number(row['seen']) === 1)
              .map(row => String(row['id'])),
          )
          return (reported[at] ?? [])
            .map(row => String(row['id']))
            .filter(cleared => known.has(cleared) === visible)
            .map(cleared => ({ entity: edge.entity, id: cleared }))
        })
      return Option.some(
        DeleteOutcome.Deleted({
          cascaded: cascadedOf(true),
          cleared: clearedOf(true),
          unseen: { cascaded: cascadedOf(false), cleared: clearedOf(false) },
        }),
      )
    })

  /** The first of the invariants broken, as the refusal a writer answers it with. */
  const refusalOf = (failures: ReadonlyArray<Invariant>) =>
    Option.map(Arr.head(failures), invalidBy)
  const invalidBy = (held: Invariant) =>
    RemoteServer.invalid(held.message, Option.some(held.id), held.path)

  // A refused transition can explain a miss even when the row itself is valid.
  // Keep that refusal in the failure channel so an unledgered retry can judge the row.
  const judgeOwn = (judged: ReadonlyArray<Invariant>, change: Change) =>
    Effect.suspend(() => {
      try {
        return Effect.succeed(DomainEntity.judgeAgainst(judged, change, binding.operators.memory))
      } catch (cause) {
        if (!(cause instanceof QueryEvaluateError)) throw cause
        return Effect.fail(
          new RemoteServerError({
            message: `${binding.name}: an invariant could not be judged`,
            cause,
          }),
        )
      }
    })

  /** The refusal for the first invariant a row or a change breaks; none for what it cannot judge. */
  const brokenIn = (judged: ReadonlyArray<Invariant>, change: Change) =>
    Effect.map(judgeOwn(judged, change), verdict =>
      Match.value(verdict).pipe(
        Match.tagsExhaustive({
          Valid: () => Option.none(),
          Undecided: () => Option.none(),
          Invalid: ({ failures }) => refusalOf(failures),
        }),
      ),
    )

  /** The columns a write sets: each field's value, and each `one` relation's foreign key. */
  const setOf = (
    values: Readonly<Record<string, unknown>>,
    links: Readonly<Record<string, Option.Option<EntityRef>>>,
  ): Effect.Effect<Record<string, unknown>, RemoteServerError> =>
    Effect.gen(function* () {
      const set: Record<string, unknown> = {}
      for (const [field, value] of Object.entries(values)) {
        const key = keyOf(field)
        if (key === undefined) return yield* missing(`column for "${field}" to write`)
        set[key] = taken(binding.columns[field]!, value)
      }
      for (const [field, link] of Object.entries(links)) {
        const relation = binding.relations[field]
        const key = relation?.kind === 'one' ? keys.get(relation.field) : undefined
        if (key === undefined) return yield* missing(`foreign key for "${field}" to write`)
        set[key] = Option.match(link, { onNone: () => null, onSome: ref => ref.id })
      }
      return set
    })

  /** Of the row an update leaves, `fields` where it holds them: what their stored Schemas judge. */
  const fieldsIn = (
    after: Readonly<Record<string, unknown>>,
    fields: ReadonlyArray<string>,
  ): Readonly<Record<string, unknown>> =>
    Object.fromEntries(
      fields.flatMap(field => (Object.hasOwn(after, field) ? [[field, after[field]]] : [])),
    )

  /**
   * The row an update leaves over `row` (`proposedOf`), each link as the id an
   * invariant reads. A sum out of range is refused by its field, and any other value
   * the evaluator refuses is the writer's error, as the memory writer has them.
   */
  const afterOf = (
    id: string,
    row: Readonly<Record<string, unknown>>,
    bound: Bound,
  ): Effect.Effect<Readonly<Record<string, unknown>>, RemoteServerError | RemoteInvalid> =>
    Effect.suspend(
      (): Effect.Effect<Readonly<Record<string, unknown>>, RemoteServerError | RemoteInvalid> => {
        const { increments, assignments } = bound
        try {
          const after = proposedOf(judgedRow(row), {
            values: setIn(bound),
            increments,
            assignments,
          })
          const moved = [...Object.keys(increments), ...Object.keys(assignments)]
          return Effect.succeed({ ...after, ...throughout(fieldsIn(after, moved)) })
        } catch (error) {
          if (error instanceof OutOfRangeError)
            return Effect.fail(RemoteServer.unstorable(binding.name, id, error.field))
          if (!(error instanceof QueryEvaluateError)) throw error
          return Effect.fail(
            new RemoteServerError({
              message: `${binding.name}: the write was refused while working out its row`,
            }),
          )
        }
      },
    )

  /**
   * Refused for who asks when a field of the row the update leaves, written or
   * not, would hold a value its stored Schema refuses: the whole row, as the
   * memory writer and the transition's Written stage judge it.
   */
  const refuseUnstorable = (
    of: Ruled,
    id: string,
    after: Readonly<Record<string, unknown>>,
  ): Effect.Effect<void, RemoteInvalid> => {
    const [field] = DomainEntity.refusedFields(of.entity, fieldsIn(after, Object.keys(of.stored)))
    return field === undefined
      ? Effect.void
      : Effect.fail(RemoteServer.unstorable(binding.name, id, field))
  }

  /**
   * What the update's statement holds so it leaves no field a value its stored
   * Schema refuses (#759): the whole row, written or not. A value set is judged
   * here, whatever the row holds; any other field by its rules stated over what
   * it is moved or computed to, or over its column (`storedRules`), as its CHECK
   * would hold them. A sum past the safe range is null to SQL, which a field that
   * holds none is never left. A field whose rules SQL cannot state, or one moved
   * that may be null, is judged in memory
   * over the row read now, and the statement writes only while the row still
   * holds what that judgement read (`pins`): one statement, so D1 holds it too.
   * Refused, the statement holds `false` and its miss is explained.
   */
  const storableOf = (
    of: Ruled,
    id: string,
    request: Bound,
    moved: Readonly<Record<string, SQL>>,
  ): Effect.Effect<Storable, RemoteServerError | RemoteInvalid, DrizzleDatabase> =>
    Effect.gen(function* () {
      const holds: Array<SQL> = []
      const set = setIn(request)
      if (DomainEntity.refusedFields(of.entity, set).length > 0) holds.push(sql`false`)
      const inMemory: Array<string> = []
      for (const [field, { column, rule, nullable }] of Object.entries(of.stored)) {
        // A value set is judged above; any other field is what it is moved to, or what it holds.
        if (Object.hasOwn(set, field)) continue
        const left = moved[field]
        if (left !== undefined) {
          // SQL's null is a computation evaluation refuses, or a null it gives: told apart in memory.
          if (nullable) {
            inMemory.push(field)
            continue
          }
          holds.push(sql`${left} is not null`)
        }
        Option.match(rule, {
          onSome: held => holds.push(...held(left ?? column)),
          onNone: () => inMemory.push(field),
        })
      }
      if (inMemory.length === 0) return { holds, pins: [], read: Option.none() }
      // Only what decides those fields is read and held: another writer moving the rest, the
      // revision among it, does not make this one judge again.
      const decides = (field: string) =>
        storedNames.all([field]).some(name => inMemory.includes(name))
      const only = <A>(record: Readonly<Record<string, A>>): Readonly<Record<string, A>> =>
        Object.fromEntries(Object.entries(record).filter(([field]) => decides(field)))
      const deciding: Bound = {
        ...request,
        increments: only(request.increments),
        assignments: only(request.assignments),
      }
      const pins = [...new Set([...inMemory, ...Write.boundReads(deciding)])]
      const stored: Array<readonly [key: string, column: AnyColumn]> = []
      for (const key of pins) {
        const column = binding.columns[key]
        if (column === undefined) return yield* missing(`column for "${key}" to read`)
        stored.push([key, column])
      }
      const now = yield* storedNow(id, stored)
      const read = Option.map(now, ({ values }) => values)
      if (Option.isNone(now)) return { holds: [...holds, sql`false`], pins, read }
      const after = yield* afterOf(id, now.value.values, deciding)
      const refused = DomainEntity.refusedFields(of.entity, fieldsIn(after, inMemory))
      if (refused.length > 0) holds.push(sql`false`)
      else holds.push(...now.value.still)
      return { holds, pins, read }
    })

  /**
   * The row by id, while it is still at the expected revision when one is, and
   * while it holds the write's precondition when there is one: all in the
   * statement that writes it.
   */
  const rowOf = (
    id: string,
    expect: Option.Option<{ readonly field: string; readonly revision: unknown }>,
    when: Option.Option<WriteWhen>,
  ): Effect.Effect<SQL | undefined, RemoteServerError, DrizzleDatabase> =>
    Effect.gen(function* () {
      const holding = Option.isNone(when)
        ? []
        : yield* compileFor(() =>
            compileWhere(
              when.value.body,
              binding,
              when.value.input,
              `${binding.name}'s write precondition`,
            ),
          )
      if (Option.isNone(expect)) {
        return and(isRow(idColumn(binding), id), ...holding)
      }
      const { field, revision } = expect.value
      const column = binding.columns[field]
      if (column === undefined || keyOf(field) === undefined) {
        return yield* missing(`column for its revision "${field}"`)
      }
      const at = isRow(idColumn(binding), id)
      if (!isComparedAsRead(column)) return and(at, isSentAs(binding, field, revision), ...holding)
      // Judged as it is read, and written only while the row stores what was judged.
      const answered = returning(binding, [field])
      const rows = yield* selectRows(
        yield* DrizzleDatabase,
        binding.table,
        { ...answered.columns, [STORED_ALIAS]: storedText(column) },
        { where: at },
      )
      const isExpected = Option.exists(answeredOf(rows, answered), read =>
        StoredRow.same(read[field], revision),
      )
      const still = isExpected ? stillStores(column, rows[0]?.[STORED_ALIAS]) : sql`false`
      return and(at, still, ...holding)
    })

  /**
   * What a write requires of its row (a guard's rule that reads another row),
   * as SQL over the row's table: each body compiled as a Read rule is, over
   * the rows it reaches as they are, since it is the server's decision. `named`
   * is what a statement calls the row's columns where not by the table's name.
   */
  const requiredOf = (
    requires: WriteRequirement | undefined,
    over: AnyEntityBinding = binding,
    named: Partial<Pick<CompileTarget, 'columns' | 'relations'>> = {},
  ): Effect.Effect<ReadonlyArray<SQL>, RemoteServerError> => {
    if (requires === undefined) return Effect.succeed([])
    const compile = RowRequirement.$match({
      Body: ({ query, input, context }): SQL =>
        and(
          ...compileWhere(
            query,
            { ...over, ...named, context, visibleOf: () => Option.none() },
            input,
            `${over.name}'s write rule`,
          ),
        ) ?? sql`true`,
      All: ({ of }): SQL => and(...of.map(compile)) ?? sql`true`,
      Any: ({ of }): SQL => or(...of.map(compile)) ?? sql`false`,
    })
    return compileFor(() => [compile(requires.holds)])
  }

  /** Whether row `id` is there and holds `holds` as it is now. */
  const holdsNow = (id: string, holds: SQL) =>
    Effect.gen(function* () {
      const holding = yield* selectRows(
        yield* DrizzleDatabase,
        binding.table,
        { id: idColumn(binding) },
        { where: and(isRow(idColumn(binding), id), holds) },
      )
      return holding.length > 0
    })

  /**
   * Refused for who asks when the row is there and does not hold what the
   * write requires: read once the write missed, so a gone or moved row is
   * told as before.
   */
  const refusedBy = (
    id: string,
    requires: WriteRequirement | undefined,
    required: ReadonlyArray<SQL>,
  ) =>
    Effect.gen(function* () {
      if (requires === undefined) return
      if (yield* holdsNow(id, and(...required) ?? sql`true`)) return
      return yield* Effect.fail(RemoteServer.forbid(Option.getOrUndefined(requires.reason)))
    })

  /**
   * Each Entity's rows a cascade would take that do not hold its requirement:
   * those reached through a relation that holds them to their own rule
   * (`authorizedBy: 'child'`), as a select of their ids. A rule that is unknown
   * for a row (a null it compares) refuses it. A requirement for rows the
   * cascade takes none of under their own rule is a mistake of its caller,
   * refused rather than dropped.
   */
  const cascadeRefusals = (
    held: Option.Option<CascadePlan>,
    id: string,
    cascading: ReadonlyArray<CascadeRequirement>,
  ): Effect.Effect<ReadonlyArray<CascadeRefusal>, RemoteServerError> =>
    Effect.forEach(cascading, ({ entity, requires }) =>
      Effect.gen(function* () {
        const found = Option.flatMap(held, plan =>
          Option.flatMap(
            Option.fromUndefinedOr(plan.steps.find(step => step.binding.name === entity)),
            step => Option.map(plan.judged(step, id), judged => ({ step: step.binding, judged })),
          ),
        )
        if (Option.isNone(found))
          return yield* new RemoteServerError({
            message: `${binding.name}'s writer was asked to hold ${entity}'s rows to their Delete rule, but a delete of ${binding.name} takes none of them under it`,
          })
        const { step, judged } = found.value
        const rule = and(...(yield* requiredOf(requires, step))) ?? sql`true`
        return {
          entity,
          step,
          reason: requires.reason,
          refused: sql`select ${idColumn(step)} as id from ${step.table} where ${pointsAmong(idColumn(step), judged)} and (${rule}) is not true`,
          would: `delete a ${entity} you may not delete`,
        }
      }),
    )

  /**
   * The rows whose link through `edge` a delete of `id` clears, as it would leave them
   * with that one link kept: a table in a `from`, whose `others` are none where they
   * point at `id`, and its columns and links by the name it has there.
   */
  const clearedRows = (edge: PointerEdge, others: ReadonlyArray<PointerEdge>, id: string) => {
    const { owner } = edge
    const name = 'foldkit_cleared'
    const cleared = new Set(others.map(({ column }) => column))
    const read = Object.values<AnyColumn>(getTableColumns(owner.table)).map(
      column =>
        sql`${cleared.has(column) ? sql`case when ${pointsAt(column, id)} then null else ${column} end` : column} as ${sql.identifier(column.name)}`,
    )
    return {
      left: sql`(select ${sql.join(read, sql`, `)} from ${owner.table} where ${clearedBy([edge], id)}) as ${sql.identifier(name)}`,
      at: named(owner, name),
    }
  }

  /**
   * Of each Entity's rows whose link a delete would clear under their own rule
   * (`authorizedBy: 'child'`): those that do not hold its requirement before the
   * delete, or with one link kept of all it clears, as selects of their ids, and
   * what they must hold after it. A rule
   * unknown for a row refuses it, as a cascade's does. A requirement for an Entity
   * the delete clears no such link of is refused.
   */
  const heldClears = (
    id: string,
    clearing: ReadonlyArray<ClearRequirement>,
  ): Effect.Effect<
    ReadonlyArray<{
      readonly before: ReadonlyArray<CascadeRefusal>
      readonly after: Option.Option<Unlinking>
    }>,
    RemoteServerError
  > =>
    Effect.forEach(clearing, ({ entity, requires, kept = [] }) =>
      Effect.gen(function* () {
        const edges = clears.filter(
          edge => edge.entity === entity && DomainEntity.heldToItsOwn(edge),
        )
        if (!Arr.isReadonlyArrayNonEmpty(edges))
          return yield* new RemoteServerError({
            message: `${binding.name}'s writer was asked to hold ${entity}'s rows to their Update rules, but a delete of ${binding.name} clears no link of theirs under them`,
          })
        const step = edges[0].owner
        const would = `clear the link of a ${entity} you may not change`
        const ruleOf = (half: Option.Option<WriteRequirement>) =>
          Effect.map(
            requiredOf(Option.getOrUndefined(half), step),
            rule => and(...rule) ?? sql`true`,
          )
        const asIs = yield* ruleOf(requires.before)
        const asLeft = yield* ruleOf(requires.after)
        const keeping = yield* Effect.forEach(kept, ({ relation, requires }) =>
          Effect.gen(function* () {
            const edge = edges.find(each => each.relation === relation)
            if (edge === undefined)
              return yield* new RemoteServerError({
                message: `${binding.name}'s writer was asked to hold ${entity}'s rows to a rule of their link "${relation}", but a delete of ${binding.name} clears no such link under it`,
              })
            const others = clears.filter(
              ({ owner, column }) => owner === step && column !== edge.column,
            )
            // With no other link cleared it is the row as it is, judged as `before`.
            if (others.length === 0) return []
            const { left, at } = clearedRows(edge, others, id)
            const rule = and(...(yield* requiredOf(requires, step, at)))
            return [
              {
                entity,
                step,
                reason: requires.reason,
                refused: sql`select ${at.columns['id']!} as id from ${left} where (${rule ?? sql`true`}) is not true`,
                would,
              },
            ]
          }),
        )
        return {
          before: [
            ...Option.toArray(
              Option.map(requires.before, ({ reason }) => ({
                entity,
                step,
                reason,
                refused: sql`select ${idColumn(step)} as id from ${step.table} where ${clearedBy(edges, id)} and (${asIs}) is not true`,
                would,
              })),
            ),
            ...keeping.flat(),
          ],
          after: Option.map(requires.after, ({ reason }) => ({
            step,
            edges,
            holds: () => asLeft,
            refusal: Effect.fail(wouldRefuse(would, reason)),
          })),
        }
      }),
    )

  /**
   * Each relation whose links a delete clears, as the rows pointing at `id`
   * through it that would break one of their Entity's invariants once cleared
   * (#516): a link through each relation of theirs that clears reads null
   * where it points at `id`, and as it is elsewhere. A rule unknown for a row
   * refuses it, as in an update. Such a row keeps the row it points at, as a
   * restriction does, and the refusal names the relation alone: the rows and
   * the invariant may read what the deleter may not see.
   */
  const clearBreaks = (
    id: string,
  ): Effect.Effect<
    ReadonlyArray<{ readonly edge: PointerEdge; readonly refused: SQL }>,
    RemoteServerError
  > =>
    Effect.map(
      Effect.forEach(judgedClears, edges =>
        compileFor(() => {
          const [{ owner, entity }] = edges
          const next: Record<string, SQL> = Object.create(null)
          for (const edge of edges)
            next[edge.relation] =
              sql`(case when ${pointsAt(edge.column, id)} then null else ${edge.column} end)`
          const target = {
            table: owner.table,
            columns: owner.columns,
            given: owner.given,
            relations: owner.relations,
            next,
            operators: owner.operators,
          }
          const holds = and(
            ...owner.invariants
              .filter(held => !readsElsewhere(held))
              .flatMap(held =>
                compilePredicates(
                  [held.predicate],
                  target,
                  {},
                  `${entity}'s invariant "${held.id}"`,
                ),
              ),
          )
          return edges.map(edge => ({
            edge,
            refused: sql`select ${idColumn(owner)} as id from ${owner.table} where ${clearedBy([edge], id)} and (${holds}) is not true`,
          }))
        }),
      ),
      Arr.flatten,
    )

  /**
   * As `clearBreaks`, of the invariants that read another row: asked of each row a delete unlinked,
   * once it has, since the rows the delete takes are among those the rule may read. A cleared link
   * pointed at `id` before.
   */
  const clearsElsewhere = (
    id: string,
  ): Effect.Effect<ReadonlyArray<Unlinking>, RemoteServerError> =>
    compileFor(() =>
      clears.flatMap(edge => {
        const { owner, entity, relation } = edge
        return owner.invariants.filter(readsElsewhere).map((held): Unlinking => {
          const named = `${entity}'s invariant "${held.id}"`
          const asWas = unmoved(held, owner, named)
          return {
            step: owner,
            edges: [edge],
            holds: cleared =>
              elsewhereSql(
                held,
                owner,
                Records.map(asWas, (column, key) => {
                  const link = clears.find(each => each.owner === owner && each.relation === key)
                  return link === undefined
                    ? column
                    : sql`(case when ${amongRows(idColumn(owner), cleared(link))} then ${asColumn(column, id)} else ${column} end)`
                }),
                named,
              ),
            refusal: Effect.succeed(Option.some(DeleteOutcome.Referenced({ entity, relation }))),
          }
        })
      }),
    )

  /** Each field a write moves or computes as the statement sets it: the expression its rules were judged of. */
  const setMoved = (
    { increments, assignments }: Pick<Bound, 'increments' | 'assignments'>,
    moved: Readonly<Record<string, SQL>>,
  ): Effect.Effect<Record<string, SQL>, RemoteServerError> =>
    Effect.gen(function* () {
      const set: Record<string, SQL> = {}
      for (const field of [...Object.keys(increments), ...Object.keys(assignments)]) {
        const key = keyOf(field)
        if (key === undefined) return yield* missing(`column for "${field}" to write`)
        set[key] = moved[field]!
      }
      return set
    })

  /**
   * Whether `row` holds what a write set: each value, and each link as its ref.
   * A field set from the write's clock is left out: a retry is stamped anew, and
   * its time is no evidence the write differs (#291).
   */
  const holdsWritten = (
    of: Ruled,
    row: Readonly<Record<string, unknown>>,
    values: Readonly<Record<string, unknown>>,
    links: Readonly<Record<string, Option.Option<EntityRef>>>,
  ): boolean =>
    Object.entries(values).every(
      ([key, value]) => of.clocked.has(key) || StoredRow.same(row[key], value),
    ) &&
    Object.entries(links).every(([key, link]) =>
      StoredRow.same(
        row[key],
        Option.match(link, { onNone: () => null, onSome: ref => Entity.refKey(ref) }),
      ),
    )

  const answeredOf = (
    rows: ReadonlyArray<Record<string, unknown>>,
    answered: Returning,
  ): Option.Option<Readonly<Record<string, unknown>>> =>
    Option.map(Option.fromUndefinedOr(answered.patches(rows)[0]), patch => patch.values)

  /** Whether `row` holds a write's `when`: one evaluation refuses is the server's error, not an answer. */
  const meets = (
    when: Option.Option<WriteWhen>,
    row: Readonly<Record<string, unknown>>,
  ): Effect.Effect<boolean, RemoteServerError> =>
    Option.match(when, {
      onNone: () => Effect.succeed(true),
      onSome: ({ body, input }) =>
        Effect.try({
          try: () =>
            evaluate(body, input, [row], { operators: binding.operators.memory }).length > 0,
          catch: cause =>
            new RemoteServerError({
              message: `${binding.name}'s write precondition could not be judged`,
              cause,
            }),
        }),
    })

  /** A ledger's record of `operation`, unless past its retention, pruned yet or not: a retry that late is new. */
  const recordOf = (
    book: WriteLedger<P>,
    scope: string,
    operation: string,
    id: string,
    cutoff: number,
  ) =>
    and(
      eq(book.table.scope, scope),
      eq(book.table.operation, operation),
      eq(book.table.target, Entity.refKey({ entity: binding.name, id })),
      gte(book.table.at, cutoff),
    )

  /**
   * An operation id the ledger holds for another request: never answered as
   * its retry. Told in the caller's own terms (the id it sent, the rule a retry
   * keeps), with nothing of the request recorded or of who made it.
   */
  const reused = (operation: string) =>
    RemoteServer.tell(
      `Operation "${operation}" cannot be sent again with another mutation, keys or input: a retry sends the same ones`,
    )

  /** The row an update left, where it holds what it must: no row, and the update is undone. */
  const leaves = (database: LedgerTx, { id, holds }: Leaving) =>
    database
      .select({ id: idColumn(binding) })
      .from(binding.table)
      .where(and(isRow(idColumn(binding), id), holds))

  /**
   * The same in a D1 batch, right behind the update: fails the batch, which undoes it, where
   * the write wrote the row (`changes()`, which a select leaves as it was) and left it not holding
   * the rule at `at`.
   */
  const leavesOrFails = (database: LedgerDatabase, { id, holds }: Leaving, at: number) =>
    database
      .select({
        holds: sql`case when changes() = 0 or exists (select 1 from ${binding.table} where ${and(
          isRow(idColumn(binding), id),
          holds,
        )}) then 1 else ${failsAs(unheldAs(at))} end`.as('holds'),
      })
      .from(sql`(select 1) as asked`)

  /**
   * `body` as one step, in a transaction of its own or a savepoint of the one open, given the
   * write to run: where it left a row not holding one of `leaving`, that one is thrown, which
   * undoes all of it. On a synchronous driver the write and its checks run in one callback that
   * awaits nothing, and on an asynchronous one (libsql, Postgres) Drizzle's transaction awaits them.
   */
  const transacted = <A>(
    database: LedgerDatabase,
    update: (database: unknown) => unknown,
    leaving: ReadonlyArray<Leaving>,
    body: {
      readonly sync: (tx: LedgerTx, write: () => Rows) => A
      readonly async: (tx: LedgerTx, write: () => Promise<Rows>) => Promise<A>
    },
  ): Effect.Effect<A, RemoteServerError | RemoteForbidden | RemoteInvalid> =>
    Effect.flatMap(ObservedStatements, observe => {
      const held = (tx: LedgerTx, asked: Leaving) => {
        const statement = leaves(tx, asked)
        if (Option.isSome(observe)) observe.value(statement)
        return statement
      }
      return Effect.tryPromise({
        try: async () =>
          database.resultKind === 'sync'
            ? insideSavepoint(database, () =>
                body.sync(database, () => {
                  const rows = (update(database) as SyncStatement).all()
                  if (rows.length === 0) return rows
                  for (const asked of leaving)
                    if (held(database, asked).all().length === 0) throw asked
                  return rows
                }),
              )
            : await database.transaction(tx =>
                body.async(tx, async () => {
                  const rows = await (update(tx) as PromiseLike<Rows>)
                  if (rows.length === 0) return rows
                  for (const asked of leaving) {
                    const { id, holding } = asked
                    const holds = Option.isSome(holding)
                      ? await holdsLocked(tx, binding, isRow(idColumn(binding), id), holding.value)
                      : (await held(tx, asked)).length > 0
                    if (!holds) throw asked
                  }
                  return rows
                }),
              ),
        catch: error => error,
      }).pipe(
        Effect.catch(
          (error): Effect.Effect<never, RemoteServerError | RemoteForbidden | RemoteInvalid> => {
            const unheld = leaving.find(each => each === error)
            return unheld === undefined ? databaseFailed(error) : Effect.fail(unheld.refusal)
          },
        ),
      )
    })

  /** The one of `leaving` a D1 batch failed by. */
  const batchUnheld = (leaving: ReadonlyArray<Leaving>, error: unknown) =>
    leaving.find((_, at) => failedOn(unheldAs(at), error))

  /**
   * Whether an insert or an update locks what its rule read. Only on Postgres below serializable:
   * SQLite writes one at a time, and a parent lock is the application's own order of its writers.
   */
  const locksRead =
    isPostgresTable(binding.table) &&
    options.isolation !== 'serializable' &&
    parentLock === undefined

  /**
   * What to lock so that `requires`, compiled to `required`, holds until the write commits. None
   * for a rule that reads no other row, or that locks cannot hold (`restsOnMissing`): it is asked
   * once, as its statement finds the rows.
   */
  const lockable = (
    requires: WriteRequirement | undefined,
    required: ReadonlyArray<SQL>,
  ): Effect.Effect<Option.Option<Holding>, RemoteServerError> =>
    requires === undefined || !locksRead
      ? Effect.succeed(Option.none())
      : compileFor(() =>
          Option.filter(
            holdingOf(
              requires.holds,
              and(...required) ?? sql`true`,
              binding,
              `${binding.name}'s write rule`,
            ),
            ({ reads }) => reads.length > 0,
          ),
        )

  /** A write of one row and what it must leave, as one step: undone, and refused, where it leaves another. */
  const inOneStep = (
    update: (database: unknown) => unknown,
    leaving: ReadonlyArray<Leaving>,
  ): Effect.Effect<Rows, RemoteServerError | RemoteForbidden | RemoteInvalid, DrizzleDatabase> =>
    Effect.gen(function* () {
      const database = (yield* DrizzleDatabase) as unknown as LedgerDatabase
      if (!isD1(database)) {
        if (hasNoTransactions(database) || typeof database.transaction !== 'function') {
          return yield* new RemoteServerError({
            message: `[foldkit-remote-drizzle] a write of ${binding.name} is judged after it is written, and undone where its rule refuses the row it left, and its database's driver has no transactions; use one that has (for Neon, drizzle-orm/neon-serverless)`,
          })
        }
        return yield* transacted(database, update, leaving, {
          sync: (_, write) => write(),
          async: (_, write) => write(),
        })
      }
      const done = yield* Effect.result(
        Effect.tryPromise({
          try: () =>
            Promise.resolve(
              database.batch([
                update(database),
                ...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
              ]),
            ),
          catch: error => error,
        }),
      )
      if (Result.isSuccess(done)) return done.success[0] as Rows
      const unheld = batchUnheld(leaving, done.failure)
      return yield* unheld === undefined
        ? databaseFailed(done.failure)
        : Effect.fail(unheld.refusal)
    })

  /**
   * One update in a transaction with its ledger: the recorded answer when the
   * operation already landed, else the update, recorded when it writes a row.
   * The operation's id sent with another request (its mutation, keys and
   * input) is refused. The record's target is the id asked (`id`), and the row it
   * records is the one at `leftAt`, where the update leaves it. SQLite's transaction is synchronous, so its body uses
   * `.all()` and `.run()` and awaits nothing; Postgres's is awaited.
   */
  const inLedger = (
    book: WriteLedger<P>,
    scope: string,
    operation: string,
    request: string,
    id: string,
    leftAt: string,
    update: (database: unknown) => unknown,
    answered: Returning,
    leaving: ReadonlyArray<Leaving>,
  ): Effect.Effect<
    Ledgered,
    RemoteServerError | RemoteForbidden | RemoteInvalid,
    DrizzleDatabase
  > =>
    Effect.gen(function* () {
      const digest = yield* digestOf(request)
      const now = yield* Clock.currentTimeMillis
      const cutoff = now - (book.retention ?? DAY)
      const key = recordOf(book, scope, operation, id, cutoff)
      const expired = lt(book.table.at, cutoff)
      const target = Entity.refKey({ entity: binding.name, id })
      const answerOf = (rows: ReadonlyArray<Record<string, unknown>>) => answeredOf(rows, answered)
      const record = (answer: unknown) => ({
        scope,
        operation,
        target,
        answer: answerText(answer),
        at: now,
        request: digest,
      })
      const recordedOf = (
        found: ReadonlyArray<Record<string, unknown>>,
      ): Option.Option<Ledgered | { readonly _tag: 'Reused' }> =>
        Option.map(Option.fromUndefinedOr(found[0]), row =>
          recordedFor(row, digest)
            ? { _tag: 'Recorded', answer: String(row['answer']) }
            : { _tag: 'Reused' },
        )
      const asked = { answer: book.table.answer, request: book.table.request }
      // The database is the application's Drizzle one; its builders are not nameable by dialect.
      const database = (yield* DrizzleDatabase) as unknown as LedgerDatabase
      // D1 refuses the `BEGIN` its Drizzle `transaction` sends, but runs a batch as one
      // transaction, with no read between its statements. So the record is read first, and the
      // row and its record are written in one batch: the record only where the write changed a
      // row (`changes()`), holding the row as the write left it. A copy sent alongside found no
      // record either; whichever batch runs second meets the first's record, as a key its own
      // collides with (rolling its whole batch back) or as a write that misses, and is answered
      // from that record.
      const batched = Effect.gen(function* () {
        const lookup = Effect.map(
          runStatement(
            () => database.select(asked).from(book.table).where(key),
            'Database write failed',
          ),
          recordedOf,
        )
        const known = yield* lookup
        if (Option.isSome(known)) return known.value
        const { table } = book
        const recording = sql`insert into ${table} (${sql.join(
          [table.scope, table.operation, table.target, table.answer, table.at, table.request].map(
            column => sql.identifier(column.name),
          ),
          sql`, `,
        )}) select ${scope}, ${operation}, ${target}, json_object(${sql.join(
          Object.entries(answered.columns).map(([field, column]) => sql`${field}, ${column}`),
          sql`, `,
        )}), ${now}, ${digest} from ${binding.table} where ${isRow(idColumn(binding), leftAt)} and changes() > 0`
        const written = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              Promise.resolve(
                database.batch([
                  database.delete(table).where(expired),
                  update(database),
                  ...leaving.map((asked, at) => leavesOrFails(database, asked, at)),
                  database.run(recording),
                ]),
              ),
            catch: error => error,
          }),
        )
        if (Result.isSuccess(written)) {
          const rows = written.success[1] as ReadonlyArray<Record<string, unknown>>
          if (rows.length > 0) return { _tag: 'Written', rows } satisfies Ledgered
        }
        const after = yield* lookup
        if (Option.isSome(after)) return after.value
        if (Result.isFailure(written)) {
          const unheld = batchUnheld(leaving, written.failure)
          return yield* unheld === undefined
            ? databaseFailed(written.failure)
            : Effect.fail(unheld.refusal)
        }
        return { _tag: 'Written', rows: [] } satisfies Ledgered
      })
      if (!isD1(database) && typeof database.transaction !== 'function') {
        return yield* new RemoteServerError({
          message: `${binding.name}'s ledger needs a database with transactions`,
        })
      }
      const done = isD1(database)
        ? yield* batched
        : yield* transacted<Ledgered | { readonly _tag: 'Reused' }>(database, update, leaving, {
            sync: (tx, write) =>
              Option.getOrElse(
                recordedOf(tx.select(asked).from(book.table).where(key).all()),
                (): Ledgered => {
                  const rows = write()
                  Option.map(answerOf(rows), answer => {
                    tx.delete(book.table).where(expired).run()
                    tx.insert(book.table).values(record(answer)).run()
                  })
                  return { _tag: 'Written', rows }
                },
              ),
            async: async (tx, write) => {
              // Under READ COMMITTED a retry racing its original would find no record
              // either, write too, and fail on the record's key: so the second waits
              // here until the first commits, and then finds its record. Two keys that
              // hash alike only share a lock.
              if (!is(book.table, SQLiteTable)) {
                await tx.execute(
                  sql`select pg_advisory_xact_lock(hashtextextended(${`${scope}:${operation}:${target}`}, 0))`,
                )
              }
              const found = recordedOf(await tx.select(asked).from(book.table).where(key))
              if (Option.isSome(found)) return found.value
              const rows = await write()
              const answer = answerOf(rows)
              if (Option.isSome(answer)) {
                await tx.delete(book.table).where(expired)
                await tx.insert(book.table).values(record(answer.value))
              }
              return { _tag: 'Written', rows } satisfies Ledgered
            },
          })
      return yield* Match.valueTags(done, {
        Reused: () => reused(operation),
        Recorded: recorded => Effect.succeed(recorded),
        Written: written => Effect.succeed(written),
      })
    })

  /**
   * A record's answer as the write answered it. D1's batch records the row as its
   * columns held it (`json_object`), so each value is selected back through its column,
   * read as Drizzle reads that column (a boolean from 1), and kept as JSON, as the
   * other ledgers keep their answers.
   */
  const recordedAnswer = (
    database: DrizzleDatabaseService,
    record: string,
  ): Effect.Effect<Readonly<Record<string, unknown>>, RemoteServerError> => {
    const stored = JSON.parse(record) as Readonly<Record<string, unknown>>
    if (!isD1(database)) return Effect.succeed(stored)
    const fields = Object.keys(stored)
    const read = Object.fromEntries(
      Object.entries(selectColumns(binding, fields)).map(([field, column]) => [
        field,
        sql`json_extract(${record}, ${`$."${field}"`})`.mapWith(column),
      ]),
    )
    return Effect.map(
      runStatement(
        () => (database as unknown as LedgerDatabase).select(read).from(sql`(select 1)`),
        'Database query failed',
      ),
      // One row: `(select 1)` holds one.
      rows =>
        JSON.parse(answerText(relationRefs(binding, fields, rows[0]!))) as Readonly<
          Record<string, unknown>
        >,
    )
  }

  /**
   * A recorded operation's answer: the row as it now is, since the record's
   * values may be older than a later write; the record only if the row is gone.
   */
  const answerOfRecord = (
    id: string,
    answered: Returning,
    record: string,
  ): Effect.Effect<Readonly<Record<string, unknown>>, RemoteServerError, DrizzleDatabase> =>
    Effect.gen(function* () {
      const database = yield* DrizzleDatabase
      const now = answeredOf(
        yield* selectRows(database, binding.table, answered.columns, {
          where: isRow(idColumn(binding), id),
        }),
        answered,
      )
      return Option.isSome(now) ? now.value : yield* recordedAnswer(database, record)
    })

  const made: EntityWriter<P, DrizzleDatabase> = {
    entity: binding.name,
    preconditions: true,
    increments: true,
    assignments: true,
    requires: 'before-and-after',
    refusesRule: ({ name, body }) =>
      compileProblems(() =>
        checkRule(
          body,
          // Its own rows, or those of an Entity bound beside it that a delete takes or clears.
          body.entity.name === binding.name
            ? binding
            : reachedTable(binding, body.entity.identity, name),
          name,
        ),
      ),
    ...(locksRead
      ? {
          mayLapse: (body, write) =>
            (write !== 'delete'
              ? Option.toArray(restsOnMissing(body))
              : [`it reads ${placesOf(body)}, and a delete locks no row its rule reads`]
            ).map(why => `${why}; make the writer with isolation: 'serializable' or a parentLock`),
        }
      : {}),
    revision: revisionField,
    store: storeOf(binding.table, options.isolation === 'serializable', parentLock !== undefined),
    // `when`, `requires`, invariants and the postcondition are clauses of the UPDATE or
    // DELETE; what a cascade or a cleared link must hold gates each statement of its batch.
    judgesInStatement: true,
    operators: binding.operators.memory,
    commutes,
    sharedMembers: entity => {
      const of =
        entity === binding.name ? binding : clears.find(edge => edge.entity === entity)?.owner
      return of === undefined ? [] : sharedMembersOf(of)
    },
    // The very list each update and insert is judged by (`judging`), so it cannot name one they skip.
    invariants: entity => ruledBy(entity).invariants,
    postconditions: true,
    cascades: true,
    restricts: true,
    clears: true,
    // A link through a relation declared onDelete is written only while its row is there.
    ...(binding.guards === undefined ? {} : { checksTargets: true }),
    foreignKey,
    // A fraction added to an integer column splits the dialects: Postgres refuses the
    // statement, SQLite stores the fraction. A field declared Schema.Number hides the column.
    refuses: write => [
      ...disagreements(write.input.entity),
      ...write.increments.flatMap(({ key, field, integer }) =>
        !integer && holdsIntegers(binding.columns[field.key])
          ? [
              `"${key}" may not be an integer, but the column for "${field.key}" holds integers; give the amount Schema.Int`,
            ]
          : [],
      ),
      // Its precondition compiles into the statement and explains a miss in memory.
      ...Option.match(write.when, {
        onNone: () => [],
        onSome: body => {
          const problems = operatorProblems(
            body.where,
            binding,
            'its precondition',
            writeOperations,
          )
          if (problems.length > 0) return problems
          // Each input as one left out: what it is given is judged where it is sent.
          const nothing = Object.fromEntries(
            Object.keys(write.input.schema.fields).map(key => [key, null]),
          )
          return compileProblems(() => compileWhere(body, binding, nothing, 'its precondition'))
        },
      }),
      // So does its postcondition, which is judged beside the invariants.
      ...Option.match(write.ensures, {
        onNone: () => [],
        onSome: held => {
          const named = `its postcondition "${held.id}"`
          const problems = operatorProblems([held.predicate], binding, named, [
            ...writeOperations,
            'next',
          ])
          if (problems.length > 0) return problems
          return compileProblems(() => compilePredicates([held.predicate], binding, {}, named))
        },
      }),
      // So does each assignment, which a miss's row is worked out by.
      ...write.assignments.flatMap(({ field, expr }) => {
        const what = `its assignment to "${field.key}"`
        if (keyOf(field.key) === undefined) return [`${what} has no column in its table`]
        const problems = isCopy(Path.nodeOf(expr), field.key, binding)
          ? []
          : operatorProblems([expr], { ...binding, exactNumbers: true }, what)
        if (problems.length > 0) return problems
        // Compiled here, so no request is the first to find it does not.
        return Option.toArray(assignmentProblem(field.key, expr, binding, what))
      }),
      // A fraction assigned to an integer column splits the dialects as an increment's does.
      ...write.assignments.flatMap(assignment =>
        !assignment.integer && holdsIntegers(binding.columns[assignment.field.key])
          ? [
              `its assignment to "${assignment.field.key}" may not be an integer, but the column for it holds integers; compute it with an operator, input or literal that is (Schema.Int)`,
            ]
          : [],
      ),
      ...contextOverwrites(write, binding),
      ...columnClashes(write, binding, revisionField),
    ],
    ...(ledger === undefined
      ? {}
      : {
          ledger: true,
          recorded: ({ operation, request, principal, id }) =>
            Effect.gen(function* () {
              const cutoff = (yield* Clock.currentTimeMillis) - (ledger.retention ?? DAY)
              const database = yield* DrizzleDatabase
              const found = yield* selectRows(
                database,
                ledger.table,
                { answer: ledger.table.answer, request: ledger.table.request },
                { where: recordOf(ledger, ledger.scope(principal), operation, id, cutoff) },
              )
              const record = Option.fromUndefinedOr(found[0])
              const digest = yield* digestOf(request)
              if (Option.isSome(record) && !recordedFor(record.value, digest)) {
                return yield* reused(operation)
              }
              if (Option.isNone(record)) return Option.none()
              return Option.some(yield* recordedAnswer(database, String(record.value['answer'])))
            }),
        }),
    // Named, and told how many times it has run: a row judged in memory that moves before the
    // statement writes is judged again (`storableOf`).
    update: function update(
      asked: WriteRequest<P>,
      attempt = 0,
    ): ReturnType<EntityWriter<P, DrizzleDatabase>['update']> {
      const {
        id,
        values,
        increments,
        assignments,
        links,
        expect,
        when,
        requires,
        ensures,
        operation,
        request,
        principal,
      } = asked
      return Effect.gen(function* () {
        yield* serverOnly
        const of = ruledBy(yield* writtenEntity(asked, binding.name))
        yield* refuseUnheld(id, asked)
        const judged = judging(of, ensures)
        const { own: ownRules, elsewhere } = byRow(judged)
        const change = landing(asked)
        const halves = Option.fromUndefinedOr(requires)
        const asIs = Option.getOrUndefined(Option.flatMap(halves, half => half.before))
        const asLeft = Option.getOrUndefined(Option.flatMap(halves, half => half.after))
        const required = yield* requiredOf(asIs)
        const leftHolding = yield* requiredOf(asLeft)
        const targets = targetsOf(id, links)
        const beside = yield* leftElsewhere(id, elsewhere)
        // SQL cannot state what evaluation refuses of the input alone (a sum of two inputs past the
        // safe range): nothing is written, and the row still answers first, gone or moved or unmet.
        const stated = yield* Effect.result(
          Effect.gen(function* () {
            const at = yield* rowOf(id, expect, when)
            const moved = yield* movedOf(of, change.increments, change.assignments)
            const storable = yield* storableOf(of, id, change, moved)
            const holding = yield* holdingInvariants(ownRules, setIn(change), moved)
            return {
              storable,
              set: yield* setMoved(change, moved),
              where: and(
                at,
                ...required,
                ...targets.map(({ exists }) => exists),
                ...holding,
                ...storable.holds,
                ...beside.pins,
              ),
            }
          }),
        )
        const {
          storable,
          where,
          set: movedSet,
        } = Result.getOrElse(stated, () => ({
          storable: { holds: [], pins: [], read: Option.none() } satisfies Storable,
          set: {},
          where: sql`false`,
        }))
        const set = {
          ...(yield* setOf(change.values, links)),
          ...movedSet,
        }
        const idKey = keys.get(idColumn(binding))
        const newId = idKey === undefined ? undefined : set[idKey]
        // Where the row is once written: the write may give it another id.
        const leftAt = newId === undefined ? id : String(newId)
        const leftLocked = yield* lockable(asLeft, leftHolding)
        const ruledLeaving = Option.map(Option.fromUndefinedOr(asLeft), ({ reason }) => ({
          id: leftAt,
          holds: and(...leftHolding) ?? sql`true`,
          refusal: RemoteServer.forbid(Option.getOrUndefined(reason)),
          holding: leftLocked,
        }))
        // Who may write it is refused first, as a guard refuses before all else.
        const leaving: ReadonlyArray<Leaving> = [
          ...Option.toArray(ruledLeaving),
          ...beside.rules.map(rule => ({ id: leftAt, ...rule })),
        ]
        // What the rule read of the row as it was is held too, or one other write could take away
        // the right to the row and grant the right to what this one leaves, between the two.
        const asIsLocked = Option.isSome(ruledLeaving)
          ? yield* lockable(asIs, required)
          : Option.none<Holding>()
        // A row a revision on could be another's increment or computation: only the
        // write itself says it landed, since neither repeats without effect.
        const incrementing = Object.keys(increments).length + Object.keys(assignments).length > 0
        const answeredFields = [
          ...Object.keys(values),
          ...Object.keys(increments),
          ...Object.keys(assignments),
          ...Object.keys(links),
          ...Option.match(expect, { onNone: () => [], onSome: ({ field }) => [field] }),
          ...(revisionField === undefined ? [] : [revisionField]),
        ]
        const answered = returning(binding, answeredFields)
        // An operation the ledger knows is answered from it; a recorded write is never repeated.
        const book =
          ledger !== undefined && Object.keys(set).length > 0
            ? Option.map(operation, op => ({ ledger, op }))
            : Option.none()
        // Unrecorded and unrevisioned, a retry of an increment would add twice: whoever calls.
        if (incrementing && Option.isNone(expect) && Option.isNone(book)) {
          return yield* new RemoteServerError({
            message: `${binding.name} ${id}: an increment or computation with no revision is written only under a ledgered operation`,
          })
        }
        const runUpdate = (tx: unknown) =>
          (tx as DrizzleWrites)
            .update(binding.table)
            .set(set)
            .where(where)
            .returning(answered.columns)
        const holdingFirst = Option.match(asIsLocked, {
          onNone: () => runUpdate,
          onSome: held => async (tx: unknown) => {
            const itself = isRow(idColumn(binding), id)
            await (tx as LedgerTx).execute(
              sql`select 1 from ${binding.table} where ${itself} for update`,
            )
            // Not held, it writes nothing, and is told as an update its rule kept from the row.
            return (await holdsLocked(tx, binding, itself, held))
              ? await (runUpdate(tx) as PromiseLike<Rows>)
              : []
          },
        })
        const updating =
          parentLock === undefined
            ? holdingFirst
            : async (tx: unknown) => {
                const allParentIds = sortParentIds([
                  ...(await existingParentIds(tx, id)),
                  ...parentIdsFrom(values, links),
                ])
                const lockedIds = await lockParents(
                  tx,
                  parentLock.table,
                  parentLock.id,
                  allParentIds,
                )
                const updated = await (runUpdate(tx) as PromiseLike<Rows>)
                if (updated.length > 0 && parentLock.onWrite !== undefined) {
                  await parentLock.onWrite({
                    parentIds: lockedIds,
                    tx: tx as ParentLockTransaction,
                  })
                }
                return updated
              }
        const there = whileThere(
          id,
          targets,
          Option.map(ruledLeaving, ({ refusal }) => refusal),
        )
        let rows: Rows
        /** How an invariant over other rows refused what the write left, which was undone. */
        let brokeElsewhere = Option.none<RemoteServerError | RemoteForbidden | RemoteInvalid>()
        if (Option.isSome(book)) {
          const done = yield* there(
            inLedger(
              book.value.ledger,
              book.value.ledger.scope(principal),
              book.value.op,
              request,
              id,
              leftAt,
              updating,
              answered,
              leaving,
            ),
          )
          // Landed already: not written again.
          if (done._tag === 'Recorded')
            return Option.some(yield* answerOfRecord(leftAt, answered, done.answer))
          rows = done.rows
        } else if (Object.keys(set).length === 0) {
          // Nothing to set: the row as it is, if it is there.
          // What it must hold once written is what it holds now.
          rows = yield* selectRows(yield* DrizzleDatabase, binding.table, answered.columns, {
            where: and(where, ...leaving.map(({ holds }) => holds)),
          })
        } else if (parentLock !== undefined || leaving.length > 0) {
          // Not answered yet: the row read below may be one this write left when it landed before.
          rows = yield* Effect.catchIf(
            there(inOneStep(updating, leaving)),
            error => beside.rules.some(({ refusal }) => refusal === error),
            error => {
              brokeElsewhere = Option.some(error)
              return Effect.succeed([])
            },
          )
        } else {
          rows = yield* there(
            Effect.flatMap(drizzleWrites, writes =>
              runStatement(
                () =>
                  writes.update(binding.table).set(set).where(where).returning(answered.columns),
                'Database write failed',
              ),
            ),
          )
        }
        const written = answeredOf(rows, answered)
        const conditioned =
          Result.isFailure(stated) ||
          Option.isSome(expect) ||
          Option.isSome(when) ||
          judged.length > 0 ||
          requires !== undefined ||
          targets.length > 0 ||
          storable.holds.length > 0
        if (Option.isSome(written) || !conditioned) return written
        // The write missed. Why is read from the row as it is now: gone, moved
        // past the expected revision, not holding the precondition, or else
        // leaving a row that breaks an invariant or the postcondition. What those read is read too.
        const explained = returning(binding, [
          ...new Set([
            ...answeredFields,
            ...Option.match(when, {
              onNone: () => [],
              onSome: ({ body }) => Query.dependencies(body).predicate.map(field => field.key),
            }),
            ...judged.flatMap(held => [...held.before, ...held.after]),
            // Every field, since its stored Schema judges the whole row the write leaves. What
            // an amount or an assignment is worked out from is among them.
            ...Object.keys(of.stored),
          ]),
        ])
        const current = yield* selectRows(
          yield* DrizzleDatabase,
          binding.table,
          explained.columns,
          { where: isRow(idColumn(binding), id) },
        )
        const whole = answeredOf(current, explained)
        if (Option.isNone(whole)) return whole
        // Who may write it is refused first, as a guard refuses before all else.
        yield* refusedBy(id, asIs, required)
        if (Object.keys(set).length === 0) {
          yield* refusedBy(id, asLeft, leftHolding)
        }
        // A rule over the row it leaves refuses a target not there as it does one out of reach:
        // telling the two apart would say which ids exist.
        yield* Option.match(ruledLeaving, {
          onNone: () => refuseGone(id, targets),
          onSome: ({ refusal }) =>
            Effect.mapError(refuseGone(id, targets), error =>
              error instanceof RemoteServerError ? error : refusal,
            ),
        })
        const row = whole.value
        // The same row with only what this write answers with: a patch keeps every column read.
        const answers = new Set(['id', ...answeredFields])
        const now = Option.some(
          Object.fromEntries(Object.entries(row).filter(([key]) => answers.has(key))),
        )
        if (
          Option.isSome(expect) &&
          !StoredRow.same(row[expect.value.field], expect.value.revision)
        ) {
          // One revision past the expected one and holding these values, this
          // write landed already and its answer was lost: a retry answers the
          // row rather than conflicting with itself. A ledger consulted for it
          // would have answered such a retry, so with one this is another write.
          const { field, revision } = expect.value
          if (incrementing || Option.isSome(book)) return Option.none()
          return Option.filter(
            now,
            row =>
              typeof revision === 'number' &&
              row[field] === revision + 1 &&
              holdsWritten(of, row, values, links),
          )
        }
        const holdsWhen = yield* meets(when, row)
        // Agreement suggests an unledgered retry only if the row explains the miss.
        // Another writer may have inserted that very row since the statement ran.
        const sets = Object.keys(values).length + Object.keys(links).length > 0
        const agrees =
          Option.isNone(book) && sets && !incrementing && holdsWritten(of, row, values, links)
        if (holdsWhen) {
          const judge = (retried: boolean) =>
            Effect.gen(function* () {
              // A retry's revision moved on when it landed. Only the row must still hold.
              const after = yield* afterOf(id, row, retried ? asked : change)
              yield* refuseUnstorable(of, id, after)
              const before = judgedRow(row)
              const broken = yield* brokenIn(ownRules, retried ? { after } : { before, after })
              if (Option.isSome(broken)) return yield* broken.value
              if (retried || Object.keys(set).length === 0) {
                for (const { ofChange, holds, refusal } of beside.rules)
                  if (!(retried && ofChange) && !(yield* holdsNow(id, holds))) return yield* refusal
              } else if (Option.isSome(brokeElsewhere)) return yield* brokeElsewhere.value
              if (Result.isFailure(stated)) return yield* stated.failure
            })
          const verdict = yield* Effect.result(judge(false))
          if (Result.isFailure(verdict)) {
            if (!agrees) return yield* verdict.failure
            yield* judge(true)
            return now
          }
        }
        const retried = agrees && !holdsWhen
        if (retried) return now
        if (!holdsWhen)
          return yield* RemoteServer.unmet(
            `${binding.name} ${id} does not hold what the write asks of it`,
          )
        // Nothing in the row read explains the miss, so it is not the row the statement met: another
        // write moved it between the two, or before the statement and after it was judged in memory.
        // Judged again, as the row it is now.
        if (attempt < RETRIES) return yield* update(asked, attempt + 1)
        if (Option.isSome(expect)) return Option.none()
        return yield* new RemoteServerError({
          message: `${binding.name} ${id}: the row kept changing while the write was judged`,
        })
      })
    },
    insert: ({ entity, id, values, links, ensures, operation, request, principal }) =>
      Effect.gen(function* () {
        yield* serverOnly
        const of = ruledBy(yield* writtenEntity({ entity, id }, binding.name))
        yield* refuseUnheld(id, { values, links })
        yield* refuseUnstorable(of, id, setIn({ values, links }))
        // There is no row yet: the row it would make is its values, judged before it is written.
        const { own: ownRules, elsewhere } = byRow(
          judging(of, ensures).filter(held => !DomainEntity.readsBefore(held)),
        )
        const leaving = (yield* leftElsewhere(id, elsewhere)).rules.map(rule => ({ id, ...rule }))
        const verdict = yield* judgeOwn(ownRules, { after: { ...setIn({ values, links }), id } })
        yield* Match.value(verdict).pipe(
          Match.tagsExhaustive({
            Valid: () => Effect.void,
            Invalid: ({ failures }) =>
              Option.match(refusalOf(failures), { onNone: () => Effect.void, onSome: Effect.fail }),
            Undecided: ({ fields, operators }) =>
              Effect.fail(
                new RemoteServerError({
                  message: `${binding.name} ${id}: ${[
                    ...(fields.length > 0
                      ? [`an invariant reads ${fields.join(', ')}, which the insert does not set`]
                      : []),
                    ...(operators.length > 0
                      ? [
                          `an invariant calls ${operators.join(', ')}, which this server does not run`,
                        ]
                      : []),
                  ].join('; ')}`,
                }),
              ),
          }),
        )
        const idKey = keys.get(idColumn(binding))
        if (idKey === undefined) return yield* missing('id column to insert')
        const set = { ...(yield* setOf(values, links)), [idKey]: id }
        const answered = returning(binding, [...Object.keys(values), ...Object.keys(links)])
        const targets = targetsOf(id, links)
        const statement = (database: unknown) => {
          const into = (database as DrizzleWrites).insert(binding.table)
          return (
            Arr.isReadonlyArrayNonEmpty(targets)
              ? into.select(insertedWhile(set, targets))
              : into.values(set)
          )
            .onConflictDoNothing()
            .returning(answered.columns)
        }
        // Only the ledger tells a retry from another create of a taken id. The row
        // there is never compared with this one, since it may hold what the asker
        // may not read, and a different answer per value would tell them.
        const there = whileThere(id, targets)
        const inserting =
          parentLock === undefined
            ? statement
            : async (tx: unknown) => {
                const lockedIds = await lockParents(
                  tx,
                  parentLock.table,
                  parentLock.id,
                  parentIdsFrom(values, links),
                )
                const rows = await (statement(tx) as PromiseLike<Rows>)
                if (rows.length > 0 && parentLock.onWrite !== undefined) {
                  await parentLock.onWrite({
                    parentIds: lockedIds,
                    tx: tx as ParentLockTransaction,
                  })
                }
                return rows
              }
        let inserted: ReadonlyArray<Record<string, unknown>>
        if (ledger !== undefined && Option.isSome(operation)) {
          const done = yield* there(
            inLedger(
              ledger,
              ledger.scope(principal),
              operation.value,
              request,
              id,
              id,
              inserting,
              answered,
              leaving,
            ),
          )
          if (done._tag === 'Recorded') return yield* answerOfRecord(id, answered, done.answer)
          inserted = done.rows
        } else if (parentLock !== undefined || leaving.length > 0) {
          inserted = yield* there(inOneStep(inserting, leaving))
        } else {
          inserted = yield* there(
            Effect.flatMap(drizzleWrites, writes =>
              runStatement(() => statement(writes), 'Database write failed'),
            ),
          )
        }
        // Nothing inserted: the id is taken, and every such create is answered alike; or
        // else a row it links to was gone when the statement ran, named by the relation alone.
        if (inserted.length === 0 && Arr.isReadonlyArrayNonEmpty(targets)) {
          const taken = yield* selectRows(
            yield* DrizzleDatabase,
            binding.table,
            { id: idColumn(binding) },
            { where: isRow(idColumn(binding), id), limit: 1 },
          )
          if (taken.length === 0) {
            yield* refuseGone(id, targets)
            // Back since the statement ran: it still found the row gone.
            return yield* goneRefusal(id, targets[0].key)
          }
        }
        return yield* Option.match(answeredOf(inserted, answered), {
          onNone: () => Effect.fail(RemoteServer.taken(`${binding.name} ${id} is already taken`)),
          onSome: Effect.succeed,
        })
      }),
    delete: ({ id, expect, when, requires, cascading = [], clearing = [], principal }) =>
      Effect.gen(function* () {
        yield* serverOnly
        const stated = yield* Effect.result(rowOf(id, expect, when))
        const required = yield* requiredOf(requires)
        const restricted = pointedAt(id)
        const breaking = yield* clearBreaks(id)
        const where = and(
          Result.getOrElse(stated, () => sql`false`),
          ...required,
          ...restricted.map(({ exists }) => sql`not ${exists}`),
          ...breaking.map(({ refused }) => sql`not exists (${refused})`),
        )
        const held = yield* heldClears(id, clearing)
        const refusing = [
          ...(yield* cascadeRefusals(plan, id, cascading)),
          ...held.flatMap(({ before }) => before),
        ]
        // Who may change the rows is refused first, as a guard refuses before all else.
        const unlinking = [
          ...Arr.getSomes(held.map(({ after }) => after)),
          ...(yield* clearsElsewhere(id)),
        ]
        // One statement unless the delete takes rows with it or clears links to it.
        const removal =
          Option.isNone(plan) && clears.length === 0
            ? parentLock !== undefined
              ? yield* withParentLock(parentLock.table, parentLock.id, [], async tx => {
                  const parentIds = sortParentIds(await existingParentIds(tx, id))
                  const lockedIds = await lockParents(
                    tx,
                    parentLock.table,
                    parentLock.id,
                    parentIds,
                  )
                  const rows = (await tx
                    .delete(binding.table)
                    .where(where)
                    .returning({ id: idColumn(binding) })) as ReadonlyArray<Record<string, unknown>>
                  if (rows.length > 0 && parentLock.onWrite !== undefined) {
                    await parentLock.onWrite({ parentIds: lockedIds, tx })
                  }
                  return rows.length > 0 ? Option.some(goneAlone) : Option.none()
                })
              : yield* Effect.gen(function* () {
                  const writes = yield* drizzleWrites
                  const rows = yield* runStatement(
                    () =>
                      writes
                        .delete(binding.table)
                        .where(where)
                        .returning({ id: idColumn(binding) }),
                    'Database write failed',
                  )
                  return rows.length > 0 ? Option.some(goneAlone) : Option.none()
                })
            : yield* withCascade(plan, id, where, refusing, unlinking, principal)
        if (Option.isSome(removal)) return removal.value
        // The delete missed: gone is gone (a retry of this delete, or another's), once the
        // row is read to be;
        // still there, it moved past the revision this delete expected, or else
        // does not hold its precondition.
        const revisionField = Option.map(expect, ({ field }) => field)
        const still = yield* selectRows(
          yield* DrizzleDatabase,
          binding.table,
          {
            id: idColumn(binding),
            ...Option.match(revisionField, {
              onNone: () => ({}),
              onSome: field => {
                const column = binding.columns[field]
                return column === undefined ? {} : { revision: column }
              },
            }),
          },
          { where: isRow(idColumn(binding), id) },
        )
        const row = still[0]
        if (row === undefined) return DeleteOutcome.Absent()
        yield* refusedBy(id, requires, required)
        // Named by its Entity alone: what the row holds is not the asker's to read.
        for (const { step, reason, refused, would } of refusing) {
          const found = yield* selectRows(
            yield* DrizzleDatabase,
            step.table,
            { id: idColumn(step) },
            { where: pointsAmong(idColumn(step), refused) },
          )
          if (found.length > 0) return yield* wouldRefuse(would, reason)
        }
        if (Option.isSome(expect) && !StoredRow.same(row['revision'], expect.value.revision))
          return DeleteOutcome.Moved()
        // Named by the relation alone: which rows point here is not the asker's to read.
        for (const { edge, exists } of restricted) {
          const found = yield* selectRows(
            yield* DrizzleDatabase,
            binding.table,
            { id: idColumn(binding) },
            { where: and(isRow(idColumn(binding), id), exists) },
          )
          if (found.length > 0)
            return DeleteOutcome.Referenced({ entity: edge.entity, relation: edge.relation })
        }
        for (const { edge, refused } of breaking) {
          const found = yield* selectRows(
            yield* DrizzleDatabase,
            edge.owner.table,
            { id: idColumn(edge.owner) },
            { where: pointsAmong(idColumn(edge.owner), refused) },
          )
          if (found.length > 0)
            return DeleteOutcome.Referenced({ entity: edge.entity, relation: edge.relation })
        }
        if (Option.isNone(when)) return DeleteOutcome.Moved()
        // Unknown to the statement may be a rule evaluation refuses, which is no answer.
        const reads = returning(
          binding,
          Query.dependencies(when.value.body).predicate.map(field => field.key),
        )
        const judged = answeredOf(
          yield* selectRows(yield* DrizzleDatabase, binding.table, reads.columns, {
            where: isRow(idColumn(binding), id),
          }),
          reads,
        )
        if (Option.isNone(judged)) return DeleteOutcome.Absent()
        // It holds now, so it is the row, or what it was judged by, that changed since.
        if (yield* meets(when, judged.value))
          return Result.isFailure(stated) ? yield* stated.failure : DeleteOutcome.Moved()
        return yield* RemoteServer.unmet(
          `${binding.name} ${id} does not hold what the delete asks of it`,
        )
      }),
    linked: ({ id, relations }) =>
      Effect.gen(function* () {
        const answered = returning(binding, relations)
        const rows = yield* selectRows(yield* DrizzleDatabase, binding.table, answered.columns, {
          where: isRow(idColumn(binding), id),
        })
        return answeredOf(rows, answered)
      }),
    ...(binding.visible === undefined
      ? {}
      : {
          judges: true as const,
          read: ({ id, fields, judged, principal }) =>
            Effect.map(readable.read({ ids: [id], fields, judged, principal }), records =>
              Option.fromUndefinedOr(records.find(record => record.id === id)),
            ),
        }),
  }
  // SQLite runs one write at a time: none is undone for another.
  if (is(binding.table, SQLiteTable)) return made
  const whole = options.isolation === undefined ? undisturbed : serializably(binding.name)
  return {
    ...made,
    update: asked => whole(made.update(asked)),
    insert: asked => whole(made.insert(asked)),
    delete: asked => whole(made.delete(asked), linkedSince(pointers)),
  }
}

/**
 * A journal's `apply` for `foldkit-sync`'s `editsJournal`: one committed cell
 * edit, written to its column with the sequence it committed at as the row's
 * revision, in one statement that never moves a row back. An older edit run
 * after a newer one (recovery runs an intent again) changes nothing; `<=`, not
 * `<`, so a second change to one row in one operation lands too. The column is
 * the binding's for the member, never one named by the change's text.
 *
 * Here the revision is the journal's sequence. A table a journal writes this
 * way should not also take writes that `expect` a counter there.
 */
export const applyEdits = <P = unknown, B extends AnyEntityBinding = AnyEntityBinding>(
  binding: B,
  options: {
    /** The field holding the row's revision, `revision` when omitted; it must have a column. */
    readonly revision?: keyof B['fields'] & string
    /**
     * A hub to tell of each edit applied, so a Remote reader following the row
     * live hears it once the journal applies it. An edit the row had already
     * passed (recovery running it again) changes nothing and is not told.
     */
    readonly live?: LiveHub<P, DrizzleDatabase>
  } = {},
) => {
  const revisionField = options.revision ?? 'revision'
  const keys = new Map<unknown, string>(
    Object.entries(getTableColumns(binding.table)).map(([key, column]) => [column, key]),
  )
  const revision = binding.columns[revisionField]
  const revisionKey = revision === undefined ? undefined : keys.get(revision)
  if (revision === undefined || revisionKey === undefined) {
    throw new Error(
      `[foldkit-remote-drizzle] applyEdits: ${binding.name} has no column for its revision "${revisionField}"`,
    )
  }
  const fields = binding.fields as Readonly<Record<string, Schema.Top | undefined>>
  return (
    change: { readonly id: string; readonly member: string; readonly value: unknown },
    at: number,
  ): Effect.Effect<void, RemoteServerError, DrizzleDatabase> =>
    Effect.gen(function* () {
      const column = binding.columns[change.member]
      const key = column === undefined ? undefined : keys.get(column)
      const schema = fields[change.member]
      if (column === undefined || key === undefined || schema === undefined) {
        return yield* new RemoteServerError({
          message: `${binding.name} has no column for "${change.member}" to apply`,
        })
      }
      const writes = yield* drizzleWrites
      const value = yield* Effect.mapError(
        Effect.fromOption(
          heldValue(
            Schema.encodeUnknownSync(schema as Schema.Codec<unknown, unknown>)(change.value),
          ),
        ),
        () =>
          new RemoteServerError({
            message: `${binding.name}: ${change.member} would hold two keys that are the same text once stored`,
          }),
      )
      const written = yield* runStatement(
        () =>
          writes
            .update(binding.table)
            .set({ [key]: value, [revisionKey]: at })
            .where(and(isRow(idColumn(binding), change.id), lte(revision, at)))
            .returning({ id: idColumn(binding) }),
        'Database write failed',
      )
      const hub = options.live
      if (hub !== undefined && written.length > 0) {
        yield* hub.changed({ entity: binding.name, id: change.id }, [change.member, revisionField])
      }
    })
}
