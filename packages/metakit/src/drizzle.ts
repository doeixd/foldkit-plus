/**
 * Drizzle `SQL` (`@doeixd/metakit/drizzle`, optional peer `drizzle-orm`): a Schema's
 * rules for `check(name, sql)`, a boolean expression for `.where(...)`, and a
 * transition as `{ set, where }` for `db.update(table)`.
 *
 * The lowering is `sqlLowering.ts`, the one `@doeixd/metakit/sql` renders as text;
 * this module renders its pieces with the table's own columns and Drizzle's
 * parameters.
 */
import { atNode, atPiece } from './sqlSource.js'
import {
  aliasedTableColumn,
  Column,
  getTableColumns,
  getTableName,
  is,
  isTableAlias,
  sql,
  type AnyColumn,
  type SQL,
  type SQLChunk,
  type Table,
} from 'drizzle-orm'
import { Option, Result } from 'effect'
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import type * as Path from './path.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { lowerings, type ForeignLowerings } from './operationSql.js'
import {
  run as runFront,
  standard as defaultFront,
  transitionTerms,
  type Front,
} from './passes/front.js'
import { exactColumn, readColumn, textKey } from './drizzleColumns.js'
import { nodeOf } from './term.js'
import { nestingRefusal, termDepthRefusal } from './sqlDepth.js'
import { joinCollation } from './sqlExact.js'
import { specializeUnder } from './sqlParameters.js'
import {
  defaultRowPrefix,
  lowerPredicate,
  type Sql,
  type SqlDialect,
  type SqlPiece,
} from './sqlLowering.js'
import { matchSqlPiece, pieces, unsupported, unsupportedError } from './sqlPieces.js'
import {
  claimUnder,
  exactCheck,
  lowerCheckPartial,
  lowerUpdate,
  namingTransition,
  suppliedOf,
  totalUnder,
  updateGuard,
  type ClaimOptions,
  type PartialCheck,
  type SuppliedOptionsArgs,
} from './sqlStatements.js'
import {
  PARAMETER_LIMIT,
  bound,
  columnNames,
  identKey,
  inlineLiteral,
  listParameter,
  parameterCast,
  quoteIdentFor,
  reduceAggregate,
  relatedSubquery,
  relationSql,
  relationTables,
  sameIdent,
  selfAliases,
  snapshotRelations,
  type RelationName,
} from './sqlRender.js'
import type { Refused, Transition } from './transition.js'

/**
 * Where the rows related to a row through a relation are: their table, the
 * column of it that holds the id of the row they point at, and the column of
 * the row's own table that id is (default its `id`). A column that is not of
 * its table is refused when the relation is lowered.
 */
export interface DrizzleRelation {
  readonly table: Table
  readonly foreignKey: AnyColumn | ReadonlyArray<AnyColumn>
  readonly key?: AnyColumn | ReadonlyArray<AnyColumn>
}

/**
 * The table of each relation a `Rows` node over related rows names, as
 * `[relation, table]` pairs. A relation listed twice throws.
 */
export type DrizzleRelations = ReadonlyArray<readonly [RelationName, DrizzleRelation]>

export interface DrizzleOptions extends ClaimOptions {
  readonly dialect?: SqlDialect
  /** As `SqlOptions.rowPrefix`: default `row`, and `Path.root()` reads every path as a column. */
  readonly rowPrefix?: Path.AnyPath
  readonly env?: Readonly<Record<string, unknown>>
  /** As `SqlOptions.foreign`: the lowerings of the foreign operations called. */
  readonly foreign?: ForeignLowerings
  readonly relations?: DrizzleRelations
  /** As `SqlOptions.front`: the rewrites the term goes through before it is lowered. */
  readonly front?: Front
}

const columnOf = (
  columns: Readonly<Record<string, SQLChunk>>,
  name: string,
): Result.Result<SQLChunk, LowerUnsupportedError> =>
  Object.hasOwn(columns, name)
    ? Result.succeed(columns[name]!)
    : Result.fail(unsupportedError(`table has no column "${name}"`))

const isColumns = (
  value: AnyColumn | ReadonlyArray<AnyColumn>,
): value is ReadonlyArray<AnyColumn> => Array.isArray(value)

/** `column` itself, when it is one of `columns`: a relation's key names a column of its own table. */
const belongsTo = (
  columns: Readonly<Record<string, SQLChunk>>,
  column: AnyColumn,
  relation: string,
  role: 'foreignKey' | 'key',
): Result.Result<SQLChunk, LowerUnsupportedError> =>
  Object.values(columns).includes(column)
    ? Result.succeed(column)
    : Result.fail(
        unsupportedError(
          `relation ${relation} ${role} "${column.name}" is not a column of its table`,
        ),
      )

/** Renders pieces as Drizzle `SQL`, reading a path as the table's column of that key (segments joined by `_`). */
const renderer = (
  table: Table,
  options: {
    readonly dialect: SqlDialect
    readonly inline: boolean
    readonly foreign?: ForeignLowerings | undefined
    readonly relations?: DrizzleRelations | undefined
  },
) => {
  let paramCount = 0
  const outerName = getTableName(table)
  const tableIdent = quoteIdentFor(outerName, options.dialect, 'table name')
  const columns: Readonly<Record<string, SQLChunk>> = getTableColumns(table)
  const foreign = options.foreign ?? lowerings()
  const relations = relationTables(options.relations ?? [])
  const freshAlias = selfAliases(
    [outerName, ...Array.from(relations.values(), related => getTableName(related.table))],
    options.dialect,
  )
  const aliasedCol = (col: SQLChunk, alias: string): SQLChunk =>
    is(col, Column) ? aliasedTableColumn(col, alias) : col
  const validCol = (col: SQLChunk, role = 'column name') =>
    is(col, Column)
      ? Result.map(quoteIdentFor(col.name, options.dialect, role), () => col)
      : Result.succeed(col)
  const makeTracker = (cols: Readonly<Record<string, SQLChunk>>) => {
    const key = columnNames(s => s.join('_'))
    const phys = new Map<string, string>()
    return (segments: ReadonlyArray<string>): Result.Result<string, LowerUnsupportedError> =>
      Result.flatMap(key(segments), name =>
        Result.flatMap(columnOf(cols, name), col =>
          Result.flatMap(validCol(col), () => {
            if (!is(col, Column)) return Result.succeed(name)
            const pKey = identKey(col.name, options.dialect)
            const prior = phys.get(pKey)
            if (prior !== undefined && prior !== name) {
              return unsupported(`columns "${prior}" and "${name}" collide on "${col.name}"`)
            }
            phys.set(pKey, name)
            return Result.succeed(name)
          }),
        ),
      )
  }
  const column = makeTracker(columns)
  const relatedTrackers = new Map<Table, ReturnType<typeof makeTracker>>()
  type AliasEntry = {
    readonly rel: DrizzleRelation
    readonly column: ReturnType<typeof makeTracker>
    readonly alias: string
  }
  const render = (
    lowered: Sql,
    aliasStack: ReadonlyArray<AliasEntry> = [],
  ): Result.Result<SQL, LowerUnsupportedError> => {
    if (Result.isFailure(tableIdent)) return Result.fail(tableIdent.failure)
    if (aliasStack.length === 0) {
      const nested = nestingRefusal(options.dialect, lowered)
      if (Option.isSome(nested)) return Result.fail(nested.value)
    }
    const chunks: Array<SQLChunk> = []
    for (const piece of pieces(lowered)) {
      const chunk = matchSqlPiece(piece, {
        Text: ({ text }): Result.Result<SQLChunk, LowerUnsupportedError> =>
          Result.succeed(sql.raw(text)),
        Column: ({ segments }) =>
          Result.flatMap(column(segments), name =>
            Result.map(exactColumn(options.dialect, columns[name]!, name), exact =>
              readColumn(options.dialect, exact, exact),
            ),
          ),
        Value: ({ value, cast }) => {
          if (options.inline)
            return Result.map(inlineLiteral(value, options.dialect), text => sql.raw(text))
          const limit = PARAMETER_LIMIT[options.dialect]
          if (++paramCount > limit) {
            return Result.fail(
              unsupportedError(
                `${options.dialect} binds at most ${limit} parameters in one statement, and this one binds more`,
              ),
            )
          }
          if (listParameter(value, options.dialect)) {
            return Result.succeed(sql`json(${bound(value, options.dialect)})`)
          }
          const [before, after] = parameterCast(value, cast, options.dialect)
          // `sql.param`: Drizzle spreads a bare array into a parenthesized list.
          return Result.succeed(
            sql`${sql.raw(before)}${sql.param(bound(value, options.dialect))}${sql.raw(after)}`,
          )
        },
        Foreign: ({ op, args }) =>
          foreign.renderCall(
            options.dialect,
            op,
            args,
            arg => render(arg, aliasStack),
            parts => sql.join(parts.map(part => (typeof part === 'string' ? sql.raw(part) : part))),
          ),
        Each: ({ segments, depth }) => {
          const entry = aliasStack[aliasStack.length - 1 - depth]
          return entry === undefined
            ? Result.fail(unsupportedError('a related row is read outside its rows'))
            : Result.flatMap(entry.column(segments), name =>
                Result.flatMap(columnOf(getTableColumns(entry.rel.table), name), col =>
                  Result.map(exactColumn(options.dialect, col, name), exact =>
                    readColumn(options.dialect, exact, aliasedCol(exact, entry.alias)),
                  ),
                ),
              )
        },
        Rows: piece => renderRows(piece, aliasStack),
      })
      if (Result.isFailure(chunk)) return Result.fail(atPiece(chunk.failure, piece))
      chunks.push(chunk.success)
    }
    return Result.succeed(sql.join(chunks))
  }
  const renderRows = (
    piece: Extract<SqlPiece, { readonly _tag: 'Rows' }>,
    aliasStack: ReadonlyArray<AliasEntry>,
  ): Result.Result<SQLChunk, LowerUnsupportedError> => {
    if (piece.of.length > 0) {
      return Result.fail(
        unsupportedError(`rows related to a row reached through "${piece.of.join('.')}"`),
      )
    }
    let targetCols: Readonly<Record<string, SQLChunk>>
    let targetAlias: string
    if (piece.ofDepth === 'root') {
      targetCols = columns
      targetAlias = outerName
    } else {
      const parent = aliasStack[aliasStack.length - 1 - piece.ofDepth]
      if (parent === undefined) {
        return Result.fail(unsupportedError('a related row is read outside its rows'))
      }
      targetCols = getTableColumns(parent.rel.table)
      targetAlias = parent.alias
    }
    return Result.flatMap(relationSql(relations, piece.relation), related => {
      if (isTableAlias(related.table)) {
        return Result.fail(
          unsupportedError(
            `relation ${piece.relation} table "${getTableName(related.table)}" is a Drizzle alias; pass the base table`,
          ),
        )
      }
      const relTableName = getTableName(related.table)
      const validRelTable = quoteIdentFor(relTableName, options.dialect, 'relation table name')
      if (Result.isFailure(validRelTable)) return Result.fail(validRelTable.failure)
      const selfRef = related.table === table || sameIdent(relTableName, outerName, options.dialect)
      const alias = freshAlias()
      const relCols: Readonly<Record<string, SQLChunk>> = getTableColumns(related.table)
      const fkColumns: ReadonlyArray<AnyColumn> = isColumns(related.foreignKey)
        ? related.foreignKey
        : [related.foreignKey]
      if (fkColumns.length === 0) {
        return Result.fail(
          unsupportedError(`relation ${piece.relation} foreignKey must name at least one column`),
        )
      }
      const pkColumns: ReadonlyArray<AnyColumn> | undefined =
        related.key === undefined ? undefined : isColumns(related.key) ? related.key : [related.key]
      if (pkColumns !== undefined && fkColumns.length !== pkColumns.length) {
        return Result.fail(
          unsupportedError(
            `relation ${piece.relation} foreignKey (${fkColumns.length}) and key (${pkColumns.length}) column counts differ`,
          ),
        )
      }
      if (pkColumns === undefined && fkColumns.length !== 1) {
        return Result.fail(
          unsupportedError(
            `relation ${piece.relation} foreignKey names ${fkColumns.length} columns but no key, whose default is the single column "id"`,
          ),
        )
      }
      let relColumn = selfRef ? column : relatedTrackers.get(related.table)
      if (relColumn === undefined) {
        relColumn = makeTracker(relCols)
        relatedTrackers.set(related.table, relColumn)
      }
      const nextStack: ReadonlyArray<AliasEntry> = [
        ...aliasStack,
        { rel: related, column: relColumn, alias },
      ]
      const body = (part: Option.Option<Sql>) =>
        Option.match(part, {
          onNone: () => Result.succeed(Option.none<SQL>()),
          onSome: each => Result.map(render(each, nextStack), Option.some),
        })
      const own =
        pkColumns === undefined
          ? [columnOf(targetCols, 'id')]
          : pkColumns.map(pk => belongsTo(targetCols, pk, piece.relation, 'key'))
      // A join compares its keys as a WHERE compares a column it reads.
      const exactKeys = (keys: ReadonlyArray<Result.Result<SQLChunk, LowerUnsupportedError>>) =>
        Result.flatMap(Result.all(keys), cols =>
          Result.all(
            cols.map(col =>
              Result.flatMap(validCol(col, 'relation key'), c => exactColumn(options.dialect, c)),
            ),
          ),
        )
      return Result.flatMap(
        exactKeys(fkColumns.map(fk => belongsTo(relCols, fk, piece.relation, 'foreignKey'))),
        foreignCols =>
          Result.flatMap(exactKeys(own), ownCols =>
            Result.flatMap(
              reduceAggregate(
                piece,
                options.dialect,
                foreign,
                s => render(s, nextStack),
                t => sql.raw(t),
                parts => sql.join([...parts]),
              ),
              aggregate =>
                Result.flatMap(body(piece.where), where =>
                  Result.flatMap(body(piece.value), value =>
                    relatedSubquery<SQL>(
                      piece.fold,
                      {
                        dialect: options.dialect,
                        from: sql`${related.table} AS ${sql.identifier(alias)}`,
                        matches: sql.join(
                          foreignCols.map((fc, i) => {
                            const left = aliasedCol(fc, alias)
                            const right =
                              piece.ofDepth === 'root'
                                ? ownCols[i]!
                                : aliasedCol(ownCols[i]!, targetAlias)
                            const joinEq = sql.raw(
                              `${joinCollation(options.dialect, textKey(fc))} = `,
                            )
                            return sql`${left}${joinEq}${right}`
                          }),
                          sql.raw(' AND '),
                        ),
                        where,
                        value,
                        aggregate: Option.getOrUndefined(aggregate),
                        textDistinct: piece.textDistinct,
                      },
                      text => sql.raw(text),
                      parts => sql.join([...parts]),
                    ),
                  ),
                ),
            ),
          ),
      )
    })
  }
  return { column, render }
}

/** Check a Schema's rules as a Drizzle `SQL` expression for `check(name, sql)`; fails on any unlowerable check. */
export const toCheck = <S extends Schema.Top>(
  schema: S,
  table: Table,
  options?: { readonly dialect?: SqlDialect },
): Result.Result<SQL, LowerUnsupportedError> =>
  Result.flatMap(toCheckPartial(schema, table, options), exactCheck)

/** `toCheck`'s expression with unlowerable checks listed in `omitted`, as `Sql.toCheckPartial`. */
export const toCheckPartial = <S extends Schema.Top>(
  schema: S,
  table: Table,
  options?: { readonly dialect?: SqlDialect },
): Result.Result<PartialCheck<SQL>, LowerUnsupportedError> => {
  const dialect = options?.dialect ?? 'postgres'
  const { render } = renderer(table, { dialect, inline: true })
  return Result.flatMap(lowerCheckPartial(schema, dialect), ({ sql, omitted }) =>
    Result.map(render(sql), rendered => ({ sql: rendered, omitted })),
  )
}

/** A boolean `Expr` as a Drizzle `SQL` predicate for `.where(...)`, which keeps a row only where it is true. */
export const toWhere = <Env>(
  expr: Expr.Expr<Env, boolean | null>,
  table: Table,
  options?: DrizzleOptions,
): Result.Result<SQL, LowerUnsupportedError> => {
  const given = nodeOf(expr)
  const deep = termDepthRefusal(given)
  if (Option.isSome(deep)) return Result.fail(deep.value)
  const {
    dialect = 'postgres',
    env,
    rowPrefix = defaultRowPrefix,
    foreign,
    relations,
    front = defaultFront,
    rewritePolicy,
    implementations,
  } = options ?? {}
  const specialized =
    env === undefined
      ? Result.succeed(given)
      : Result.mapError(specializeUnder(env, given, { rewritePolicy, implementations }), refused =>
          unsupportedError(refused, given),
        )
  if (Result.isFailure(specialized)) return Result.fail(specialized.failure)
  const { render } = renderer(table, {
    dialect,
    inline: false,
    foreign,
    relations: snapshotRelations(relations),
  })
  const node = runFront(front, specialized.success)
  const at = {
    dialect,
    rowPrefix,
    total: totalUnder(rewritePolicy, implementations),
    claim: claimUnder(rewritePolicy, implementations),
  }
  return Result.mapError(
    Result.flatMap(lowerPredicate(node, at, 'toWhere'), pieces => render(pieces)),
    error => atNode(error, given, node),
  )
}

/**
 * A `Transition` and one `input` as `{ set, where }` for
 * `db.update(table).set(set).where(where)`, `set` keyed by the table's column
 * keys. `where` holds of a row only where the guard does and its step does
 * not refuse. Supplied values, Schema refusal (`Refused`), and machine arm
 * naming match `Sql.toUpdate`.
 */
export const toUpdate = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  input: NoInfer<Input>,
  table: Table,
  ...[options]: SuppliedOptionsArgs<
    Supplied,
    {
      readonly dialect?: SqlDialect
      readonly foreign?: ForeignLowerings
      /** As `Sql.toUpdate`'s `front`. */
      readonly front?: Front
    } & ClaimOptions
  >
): Result.Result<
  { readonly set: Readonly<Record<string, SQL>>; readonly where: SQL },
  LowerUnsupportedError | Refused
> => {
  for (const term of transitionTerms(transition)) {
    const deep = termDepthRefusal(term)
    if (Option.isSome(deep)) return namingTransition(transition, Result.fail(deep.value))
  }
  const { dialect = 'postgres', foreign, front, rewritePolicy, implementations } = options ?? {}
  const claimOpts: ClaimOptions | undefined =
    rewritePolicy === undefined && implementations === undefined
      ? undefined
      : {
          ...(rewritePolicy === undefined ? {} : { rewritePolicy }),
          ...(implementations === undefined ? {} : { implementations }),
        }
  const { column, render } = renderer(table, { dialect, inline: false, foreign })
  const lowered = Result.flatMap(
    lowerUpdate(
      transition,
      input,
      suppliedOf(options),
      dialect,
      totalUnder(rewritePolicy, implementations),
      front,
      claimOpts,
    ),
    update => {
      const set: Record<string, SQL> = Object.create(null)
      for (const [target, value, source] of update.sets) {
        const name = column(target)
        if (Result.isFailure(name)) return Result.fail(atNode(name.failure, source))
        const rhs = render(value)
        if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
        set[name.success] = rhs.success
      }
      return Result.map(render(updateGuard(update, dialect)), where => ({ set, where }))
    },
  )
  return namingTransition(transition, lowered)
}
