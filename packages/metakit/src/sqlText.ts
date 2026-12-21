/**
 * Lowered pieces rendered as SQL text with numbered (`$1`) or positional
 * (`?`) parameters: what `@doeixd/metakit/sql` and
 * `@doeixd/metakit/aggregates/sql` write.
 */
import { atPiece } from './sqlSource.js'
import { Option, Result } from 'effect'
import type { LowerUnsupportedError } from './passes/error.js'
import { lowerings, type ForeignLowerings } from './operationSql.js'
import type { Sql, SqlDialect, SqlPiece } from './sqlLowering.js'
import { nestingRefusal } from './sqlDepth.js'
import { joinCollation } from './sqlExact.js'
import { astOperandKind } from './passes/shapeKind.js'
import { fieldsOf } from './sqlPresence.js'
import {
  matchSqlPiece,
  pieces,
  unsupported,
  unsupportedError,
  type ParameterCast,
} from './sqlPieces.js'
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
  type RelationName,
} from './sqlRender.js'

/**
 * Where the rows related to a row through a relation are: their table, the
 * column of it that holds the id of the row they point at, and the column of
 * the row's own table that id is (default `id`).
 */
export interface RelationTable {
  readonly table: string
  readonly foreignKey: string | ReadonlyArray<string>
  readonly key?: string | ReadonlyArray<string>
}

/**
 * The table of each relation a `Rows` node over related rows names, as
 * `[relation, table]` pairs. A relation listed twice throws.
 */
export type RelationTables = ReadonlyArray<readonly [RelationName, RelationTable]>

/**
 * A value a statement binds, as the driver of `D` takes it: on SQLite a number
 * or text (a boolean is bound as 1 or 0, a list as JSON text read through
 * `json(?)`), which `node:sqlite`'s `run` and better-sqlite3 take; on Postgres
 * also a boolean or a list of scalars and nulls, which PGlite and `pg` bind
 * as an array. Null is never bound: it is written `NULL` or `IS NULL`.
 */
export type SqlParam<D extends SqlDialect = SqlDialect> = D extends 'sqlite'
  ? string | number
  : string | number | boolean | ReadonlyArray<string | number | boolean | null>

/** A statement or a term of one, and the values it binds in the order its placeholders take them. */
export interface SqlFragment<D extends SqlDialect = SqlDialect> {
  readonly text: string
  readonly params: ReadonlyArray<SqlParam<D>>
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/**
 * `value` as a `SqlParam`. Every value a lowering binds passed `literal`, so
 * any other is a defect of the lowering, not of the caller's input.
 */
export const asParam = (value: unknown): SqlParam => {
  if (isScalar(value)) return value
  if (Array.isArray(value) && value.every(each => each === null || isScalar(each))) return value
  throw new Error(`[metakit/sql] a lowering bound ${String(value)}, which no SQL parameter holds`)
}

/** How a path under the row becomes SQL for its column; the default quotes its segments joined by `_`. */
export type ColumnName = (segments: ReadonlyArray<string>) => string

const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`

export const defaultColumn: ColumnName = segments => quoteIdent(segments.join('_'))

/** Renders pieces as text. One per statement: its parameters number in the order written. */
export const renderer = <D extends SqlDialect>(options: {
  readonly dialect: D
  readonly column: ColumnName
  readonly inline: boolean
  readonly foreign?: ForeignLowerings | undefined
  readonly table?: string | undefined
  readonly relations?: RelationTables | undefined
  readonly onValue?:
    | ((
        value: unknown,
        cast: ParameterCast | undefined,
        dialect: D,
      ) => Option.Option<Result.Result<string, LowerUnsupportedError>>)
    | undefined
}) => {
  const params: Array<SqlParam<D>> = []
  const makeColumn = (): ReturnType<typeof columnNames> => {
    const track = columnNames(options.column, options.dialect)
    if (options.column !== defaultColumn) return track
    return segments =>
      Result.flatMap(quoteIdentFor(segments.join('_'), options.dialect, 'column name'), () =>
        track(segments),
      )
  }
  const tableIdent =
    options.table === undefined
      ? Result.succeed<string | undefined>(undefined)
      : quoteIdentFor(options.table, options.dialect, 'table name')
  const column = makeColumn()
  const relatedColumnNames = new Map<string, ReturnType<typeof columnNames>>()
  const foreign = options.foreign ?? lowerings()
  const relations = relationTables(options.relations ?? [])
  const relationRows = new Map(
    (options.relations ?? []).map(([relation]) => [relation.name, relation.from.ast] as const),
  )
  const freshAlias = selfAliases(
    [
      ...(options.table === undefined ? [] : [options.table]),
      ...Array.from(relations.values(), related => related.table),
    ],
    options.dialect,
  )
  type AliasEntry = {
    readonly alias: string
    readonly column: ReturnType<typeof columnNames>
  }
  const render = (
    sql: Sql,
    aliasStack: ReadonlyArray<AliasEntry> = [],
  ): Result.Result<string, LowerUnsupportedError> => {
    if (Result.isFailure(tableIdent)) return Result.fail(tableIdent.failure)
    if (aliasStack.length === 0) {
      const nested = nestingRefusal(options.dialect, sql)
      if (Option.isSome(nested)) return Result.fail(nested.value)
    }
    let text = ''
    for (const piece of pieces(sql)) {
      const part = matchSqlPiece(piece, {
        Text: ({ text }) => Result.succeed(text),
        Column: ({ segments }) =>
          Result.map(column(segments), col =>
            aliasStack.length > 0 && options.table !== undefined
              ? `${quoteIdent(options.table)}.${col}`
              : col,
          ),
        Value: ({ value, cast }) => {
          if (options.onValue !== undefined) {
            const custom = options.onValue(value, cast, options.dialect)
            if (Option.isSome(custom)) return custom.value
          }
          if (options.inline) return inlineLiteral(value, options.dialect)
          // cast: `bound` gives SQLite a number or text for every value `asParam` takes.
          params.push(asParam(bound(value, options.dialect)) as SqlParam<D>)
          const limit = PARAMETER_LIMIT[options.dialect]
          if (params.length > limit) {
            return Result.fail(
              unsupportedError(
                `${options.dialect} binds at most ${limit} parameters in one statement, and this one binds more`,
              ),
            )
          }
          if (listParameter(value, options.dialect)) return Result.succeed('json(?)')
          const [before, after] = parameterCast(value, cast, options.dialect)
          const placeholder = options.dialect === 'postgres' ? `$${params.length}` : '?'
          return Result.succeed(`${before}${placeholder}${after}`)
        },
        // Each argument is rendered where the lowering writes it: SQLite's `?` binds in text order.
        Foreign: ({ op, args }) =>
          foreign.renderCall(
            options.dialect,
            op,
            args,
            arg => render(arg, aliasStack),
            parts => parts.join(''),
          ),
        Each: ({ segments, depth }) => {
          const entry = aliasStack[aliasStack.length - 1 - depth]
          return entry === undefined
            ? Result.fail(unsupportedError('a related row is read outside its rows'))
            : Result.map(entry.column(segments), col => `${quoteIdent(entry.alias)}.${col}`)
        },
        Rows: piece => renderRows(piece, aliasStack),
      })
      if (Result.isFailure(part)) return Result.fail(atPiece(part.failure, piece))
      text += part.success
    }
    return Result.succeed(text)
  }
  const renderRows = (
    piece: Extract<SqlPiece, { readonly _tag: 'Rows' }>,
    aliasStack: ReadonlyArray<AliasEntry>,
  ): Result.Result<string, LowerUnsupportedError> => {
    const outer = options.table
    if (piece.of.length > 0) {
      return Result.fail(
        unsupportedError(`rows related to a row reached through "${piece.of.join('.')}"`),
      )
    }
    if (outer === undefined) {
      return Result.fail(
        unsupportedError(`rows related through ${piece.relation} need the table they point at`),
      )
    }
    let targetAlias: string
    if (piece.ofDepth === 'root') {
      targetAlias = outer
    } else {
      const parent = aliasStack[aliasStack.length - 1 - piece.ofDepth]
      if (parent === undefined) {
        return Result.fail(unsupportedError('a related row is read outside its rows'))
      }
      targetAlias = parent.alias
    }
    return Result.flatMap(relationSql(relations, piece.relation), related => {
      const quotedRelTable = quoteIdentFor(related.table, options.dialect, 'relation table name')
      if (Result.isFailure(quotedRelTable)) return Result.fail(quotedRelTable.failure)
      const alias = freshAlias()
      const quotedAlias = quoteIdentFor(alias, options.dialect, 'relation alias')
      if (Result.isFailure(quotedAlias)) return Result.fail(quotedAlias.failure)
      const quotedTarget = quoteIdentFor(targetAlias, options.dialect, 'target table name')
      if (Result.isFailure(quotedTarget)) return Result.fail(quotedTarget.failure)
      const fkCols = Array.isArray(related.foreignKey) ? related.foreignKey : [related.foreignKey]
      if (fkCols.length === 0) {
        return Result.fail(
          unsupportedError(`relation ${piece.relation} foreignKey must name at least one column`),
        )
      }
      const pkCols =
        related.key === undefined
          ? ['id']
          : Array.isArray(related.key)
            ? related.key
            : [related.key]
      if (fkCols.length !== pkCols.length) {
        return Result.fail(
          unsupportedError(
            `relation ${piece.relation} foreignKey (${fkCols.length}) and key (${pkCols.length}) column counts differ`,
          ),
        )
      }
      const quotedFks = Result.all(
        fkCols.map(fk =>
          quoteIdentFor(fk, options.dialect, `relation ${piece.relation} foreignKey`),
        ),
      )
      if (Result.isFailure(quotedFks)) return Result.fail(quotedFks.failure)
      const quotedPks = Result.all(
        pkCols.map(pk => quoteIdentFor(pk, options.dialect, `relation ${piece.relation} key`)),
      )
      if (Result.isFailure(quotedPks)) return Result.fail(quotedPks.failure)
      const selfRef = sameIdent(related.table, outer, options.dialect)
      const relTableKey = identKey(related.table, options.dialect)
      let relColumn = selfRef ? column : relatedColumnNames.get(relTableKey)
      if (relColumn === undefined) {
        relColumn = makeColumn()
        relatedColumnNames.set(relTableKey, relColumn)
      }
      const rowFields = Option.getOrElse(
        Option.flatMap(Option.fromUndefinedOr(relationRows.get(piece.relation)), fieldsOf),
        () => [],
      )
      const named = relColumn
      // A key holds text where the field of the related rows its column is declares text.
      const holdsText = (quotedFk: string) =>
        rowFields.some(field => {
          if (typeof field.name !== 'string') return false
          const col = Result.getOrUndefined(named([field.name]))
          return (
            col !== undefined &&
            sameIdent(col, quotedFk, options.dialect) &&
            astOperandKind(field.type) === 'text'
          )
        })
      const matches = quotedFks.success
        .map(
          (quotedFk, i) =>
            `${quotedAlias.success}.${quotedFk}${joinCollation(options.dialect, holdsText(quotedFk))} = ${quotedTarget.success}.${quotedPks.success[i]!}`,
        )
        .join(' AND ')
      const nextStack: ReadonlyArray<AliasEntry> = [...aliasStack, { alias, column: relColumn }]
      const body = (part: Option.Option<Sql>) =>
        Option.match(part, {
          onNone: () => Result.succeed(Option.none<string>()),
          onSome: each => Result.map(render(each, nextStack), Option.some),
        })
      // The aggregate (with its identity), then the value, then the filter: SQLite's `?` takes
      // parameters in left-to-right text order, matching `(SELECT CASE WHEN COUNT("v") = 0 THEN
      // id ELSE agg("v") END FROM (SELECT value AS "v" FROM ... WHERE filter) AS "__reduce")`.
      return Result.flatMap(
        reduceAggregate(
          piece,
          options.dialect,
          foreign,
          s => render(s, nextStack),
          t => t,
          parts => parts.join(''),
        ),
        agg =>
          Result.flatMap(body(piece.value), value =>
            Result.flatMap(body(piece.where), where =>
              relatedSubquery(
                piece.fold,
                {
                  dialect: options.dialect,
                  from: `${quotedRelTable.success} AS ${quotedAlias.success}`,
                  matches,
                  where,
                  value,
                  aggregate: Option.getOrUndefined(agg),
                  textDistinct: piece.textDistinct,
                },
                text => text,
                chunks => chunks.join(''),
              ),
            ),
          ),
      )
    })
  }
  return { params, column, render }
}
