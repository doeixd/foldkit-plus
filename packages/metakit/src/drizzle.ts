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
import { LowerUnsupportedError } from './passes/error.js'
import { lowerings, type ForeignLowerings } from './operationSql.js'
import { run as runFront, standard as defaultFront, type Front } from './passes/front.js'
import { joinCollation } from './sqlExact.js'
import { specializeUnder } from './sqlParameters.js'
import {
  defaultRowPrefix,
  lowerPredicate,
  literal,
  type Sql,
  type SqlDialect,
  type SqlPiece,
} from './sqlLowering.js'
import {
  matchSqlPiece,
  sqlLowerPass,
  sqlTargetId,
  unsupported,
  unsupportedError,
} from './sqlPieces.js'
import {
  claimUnder,
  exactCheck,
  lowerCheckPartial,
  lowerUpdate,
  namingTransition,
  totalUnder,
  updateGuard,
  type ClaimOptions,
  type PartialCheck,
} from './sqlStatements.js'
import {
  PARAMETER_LIMIT,
  bound,
  columnNames,
  inlineLiteral,
  listParameter,
  parameterCast,
  relatedSubquery,
  relationSql,
  relationTables,
  selfAliases,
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

/**
 * A Postgres column type whose comparison of text is not the driver's read
 * of it: `char(n)` pads with spaces it then ignores, `citext` folds case, and
 * a declared collation may be nondeterministic. No collation on the
 * comparison repairs `char(n)`, so a column of these is refused where it is read.
 */
const inexactText = /^\s*(?:(?:char|character)\b(?!\s+varying)|bpchar\b|citext\b)|\bcollate\b/i

/**
 * `chunk`, a column the lowering reads (by its table key `key`, else its
 * name), refused where it compares text otherwise than evaluation.
 */
const exactColumn = (
  dialect: SqlDialect,
  chunk: SQLChunk,
  key?: string,
): Result.Result<SQLChunk, LowerUnsupportedError> => {
  if (dialect !== 'postgres' || !is(chunk, Column)) return Result.succeed(chunk)
  const type = chunk.getSQLType()
  const name = key ?? chunk.name
  return inexactText.test(type)
    ? Result.fail(
        new LowerUnsupportedError({
          target: sqlTargetId,
          pass: sqlLowerPass,
          parts: [
            {
              at: [name],
              node: Option.none(),
              detail: `the column "${name}" is ${type}, which compares text otherwise than the driver reads it`,
              fix: 'declare the column text or varchar, under a deterministic collation',
            },
          ],
        }),
      )
    : Result.succeed(chunk)
}

/**
 * `rendered`, the column `chunk` read where a term reads it: a Postgres `uuid`
 * or enum column as its text (`"u"::text`), which is what the driver reads.
 * A `uuid` compares case-blind and an enum orders by its declaration, and
 * either raises on text it cannot hold or a text function, where evaluation
 * compares the text by code point.
 */
const readColumn = (dialect: SqlDialect, chunk: SQLChunk, rendered: SQLChunk): SQLChunk =>
  dialect === 'postgres' &&
  is(chunk, Column) &&
  (chunk.dataType === 'string uuid' || chunk.dataType === 'string enum')
    ? sql`${rendered}::text`
    : rendered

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
  const columns: Readonly<Record<string, SQLChunk>> = getTableColumns(table)
  const foreign = options.foreign ?? lowerings()
  const relations = relationTables(options.relations ?? [])
  const freshAlias = selfAliases([
    outerName,
    ...Array.from(relations.values(), related => getTableName(related.table)),
  ])
  const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`
  const aliasedCol = (col: SQLChunk, alias: string): SQLChunk => {
    const colName = (col as { readonly name?: string }).name
    return colName !== undefined ? sql.raw(`${quoteIdent(alias)}.${quoteIdent(colName)}`) : col
  }
  const key = columnNames(segments => segments.join('_'))
  const relatedColumnNames = new Map<Table, ReturnType<typeof columnNames>>()
  const column = (segments: ReadonlyArray<string>): Result.Result<string, LowerUnsupportedError> =>
    Result.flatMap(key(segments), name => Result.map(columnOf(columns, name), () => name))
  type AliasEntry = {
    readonly rel: DrizzleRelation
    readonly key: ReturnType<typeof columnNames>
    readonly alias: string
  }
  const render = (
    pieces: Sql,
    aliasStack: ReadonlyArray<AliasEntry> = [],
  ): Result.Result<SQL, LowerUnsupportedError> => {
    const chunks: Array<SQLChunk> = []
    for (const piece of pieces) {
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
          if (options.inline) return Result.map(inlineLiteral(value), text => sql.raw(text))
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
            : Result.flatMap(entry.key(segments), name =>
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
      const selfRef = related.table === table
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
      let relKey = selfRef ? key : relatedColumnNames.get(related.table)
      if (relKey === undefined) {
        relKey = columnNames(segments => segments.join('_'))
        relatedColumnNames.set(related.table, relKey)
      }
      const nextStack: ReadonlyArray<AliasEntry> = [
        ...aliasStack,
        { rel: related, key: relKey, alias },
      ]
      const body = (part: Option.Option<Sql>) =>
        Option.match(part, {
          onNone: () => Result.succeed(Option.none<SQL>()),
          onSome: each => Result.map(render(each, nextStack), Option.some),
        })
      const reduced = piece.fold === 'reduce'
      const aggregateOf = (): Result.Result<Option.Option<SQL>, LowerUnsupportedError> => {
        const op = piece.op
        if (!reduced || op === undefined) return Result.succeed(Option.none())
        if (Option.isNone(piece.value)) {
          return unsupported('rows.reduce over related rows has no value to fold')
        }
        const identity = op.claims?.identity
        if (identity === undefined) {
          return unsupported('rows.reduce over related rows has no identity')
        }
        return Result.flatMap(literal(identity.value), idPieces =>
          Result.flatMap(render(idPieces, nextStack), idSql =>
            Result.map(
              foreign.renderAggregate(
                options.dialect,
                op,
                sql.raw('"v"'),
                each => Result.succeed(each),
                parts =>
                  sql.join(parts.map(part => (typeof part === 'string' ? sql.raw(part) : part))),
              ),
              agg => Option.some(sql`CASE WHEN COUNT("v") = 0 THEN ${idSql} ELSE ${agg} END`),
            ),
          ),
        )
      }
      const own =
        pkColumns === undefined
          ? [columnOf(targetCols, 'id')]
          : pkColumns.map(pk => belongsTo(targetCols, pk, piece.relation, 'key'))
      // A join compares its keys as a WHERE compares a column it reads.
      const exactKeys = (keys: ReadonlyArray<Result.Result<SQLChunk, LowerUnsupportedError>>) =>
        Result.flatMap(Result.all(keys), cols =>
          Result.all(cols.map(col => exactColumn(options.dialect, col))),
        )
      return Result.flatMap(
        exactKeys(fkColumns.map(fk => belongsTo(relCols, fk, piece.relation, 'foreignKey'))),
        foreignCols =>
          Result.flatMap(exactKeys(own), ownCols =>
            Result.flatMap(aggregateOf(), aggregate =>
              Result.flatMap(body(piece.where), where =>
                Result.flatMap(body(piece.value), value =>
                  relatedSubquery<SQL>(
                    piece.fold,
                    {
                      dialect: options.dialect,
                      from: sql`${related.table} AS ${sql.raw(quoteIdent(alias))}`,
                      matches: sql.join(
                        foreignCols.map((fc, i) => {
                          const left = aliasedCol(fc, alias)
                          const right = aliasedCol(ownCols[i]!, targetAlias)
                          const text = is(fc, Column) && fc.dataType === 'string'
                          const joinEq = sql.raw(`${joinCollation(options.dialect, text)} = `)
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

/**
 * Every rule of `schema` as a Drizzle `SQL` expression for `check(name, sql)`,
 * as `Sql.toCheck` writes it: a check SQL cannot state the same way is a
 * failure naming each one, never a weaker constraint.
 */
export const toCheck = <S extends Schema.Top>(
  schema: S,
  table: Table,
  options?: { readonly dialect?: SqlDialect },
): Result.Result<SQL, LowerUnsupportedError> =>
  Result.flatMap(toCheckPartial(schema, table, options), exactCheck)

/**
 * `toCheck`'s expression with the checks SQL cannot state left out, and
 * `omitted` naming each one, as `Sql.toCheckPartial` gives them.
 */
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
  const env = options?.env
  const specialized =
    env === undefined
      ? Result.succeed(expr.node)
      : Result.mapError(specializeUnder(env, expr.node, options), refused =>
          unsupportedError(refused, expr.node),
        )
  if (Result.isFailure(specialized)) return Result.fail(specialized.failure)
  const dialect = options?.dialect ?? 'postgres'
  const { render } = renderer(table, {
    dialect,
    inline: false,
    foreign: options?.foreign,
    relations: options?.relations,
  })
  const node = runFront(options?.front ?? defaultFront, specialized.success)
  const total = totalUnder(options?.rewritePolicy, options?.implementations)
  const claim = claimUnder(options?.rewritePolicy, options?.implementations)
  const at = { dialect, rowPrefix: options?.rowPrefix ?? defaultRowPrefix, total, claim }
  return Result.mapError(
    Result.flatMap(lowerPredicate(node, at, 'toWhere'), pieces => render(pieces)),
    error => atNode(error, expr.node, node),
  )
}

/**
 * A `Transition` and one `input` as `{ set, where }` for
 * `db.update(table).set(set).where(where)`, `set` keyed by the table's column
 * keys. `where` holds of a row only where the guard does and its step does
 * not refuse. An input the transition's input Schema refuses is `Refused`.
 * Where `transition` is a machine's arm, a `LowerUnsupportedError` names it.
 */
export const toUpdate = <State, Input, Emit>(
  transition: Transition<State, Input, Emit>,
  input: Input,
  table: Table,
  options?: {
    readonly dialect?: SqlDialect
    readonly foreign?: ForeignLowerings
    /** As `Sql.toUpdate`'s `front`. */
    readonly front?: Front
  } & ClaimOptions,
): Result.Result<
  { readonly set: Readonly<Record<string, SQL>>; readonly where: SQL },
  LowerUnsupportedError | Refused
> => {
  const dialect = options?.dialect ?? 'postgres'
  const { column, render } = renderer(table, {
    dialect,
    inline: false,
    foreign: options?.foreign,
  })
  const total = totalUnder(options?.rewritePolicy, options?.implementations)
  const lowered = Result.flatMap(
    lowerUpdate(transition, input, dialect, total, options?.front, options),
    update => {
      const set: Record<string, SQL> = Object.create(null)
      for (const [target, value, source] of update.sets) {
        const name = column(target)
        if (Result.isFailure(name)) return Result.fail(atNode(name.failure, source))
        const rhs = render(value)
        if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
        set[name.success] = rhs.success
      }
      return Result.map(render(updateGuard(update)), where => ({ set, where }))
    },
  )
  return namingTransition(transition, lowered)
}
