/**
 * SQL text for Postgres and SQLite (`@doeixd/metakit/sql`): a Schema's rules as a
 * `CHECK`, a boolean expression as a `WHERE` predicate with its parameters,
 * and a transition as a guarded `UPDATE`.
 *
 * The lowering itself is `sqlLowering.ts`, which `@doeixd/metakit/drizzle` renders
 * too; this module renders its pieces as text.
 */
import { Option, Result } from 'effect'
import type { Schema } from 'effect'
import type * as Expr from './expr.js'
import { fieldOf } from './fieldSelector.js'
import * as Path from './path.js'
import { lowerings, type ForeignLowerings } from './operationSql.js'
import {
  defaultRowPrefix,
  literal,
  SqlPiece,
  SqlUnsupportedError,
  type Sql,
  type SqlDialect,
} from './sqlLowering.js'
import { unsupported } from './sqlPieces.js'
import { lowerCheck, lowerUpdate, lowerWhere } from './sqlStatements.js'
import {
  bound,
  columnNames,
  inlineLiteral,
  listParameter,
  parameterCast,
  relatedSubquery,
  relationSql,
  relationTables,
  type RelationName,
} from './sqlRender.js'
import type { Refused, Transition } from './transition.js'

export {
  lowerNode,
  sqlOps,
  SqlPiece,
  SqlUnsupportedError,
  type RelatedFold,
  type Sql,
  type SqlContext,
  type SqlDialect,
  type SqlLowerer,
} from './sqlLowering.js'
export { relatedSubquery } from './sqlRender.js'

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

export interface SqlFragment {
  readonly text: string
  readonly params: ReadonlyArray<unknown>
}

/** How a path under the row becomes SQL for its column; the default quotes its segments joined by `_`. */
export type ColumnName = (segments: ReadonlyArray<string>) => string

export interface SqlOptions {
  readonly dialect?: SqlDialect
  /**
   * The slice of the environment that is the row: a path under it is a
   * column, any other must be given in `env`. Default `row`; `Path.root()`
   * reads every path as a column.
   */
  readonly rowPrefix?: Path.AnyPath
  readonly column?: ColumnName
  readonly env?: Readonly<Record<string, unknown>>
  /**
   * The SQL of each foreign operation called, from `lowerings(...)` in
   * `@doeixd/metakit/operation/sql`; a call it has no lowering of for the
   * dialect is refused by its `id@version`.
   */
  readonly foreign?: ForeignLowerings
  /** The table of the row the predicate is asked of, which a subquery over its related rows names. */
  readonly table?: string
  readonly relations?: RelationTables
}

const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`

const defaultColumn: ColumnName = segments => quoteIdent(segments.join('_'))

/** Renders pieces as text. One per statement: its parameters number in the order written. */
const renderer = (options: {
  readonly dialect: SqlDialect
  readonly column: ColumnName
  readonly inline: boolean
  readonly foreign?: ForeignLowerings | undefined
  readonly table?: string | undefined
  readonly relations?: RelationTables | undefined
}) => {
  const params: Array<unknown> = []
  let aliasCount = 0
  const column = columnNames(options.column)
  const foreign = options.foreign ?? lowerings()
  const relations = relationTables(options.relations ?? [])
  const render = (
    sql: Sql,
    related?: { readonly alias: string },
  ): Result.Result<string, SqlUnsupportedError> => {
    let text = ''
    for (const piece of sql) {
      const part = SqlPiece.$match(piece, {
        Text: ({ text }) => Result.succeed(text),
        Column: ({ segments }) => column(segments),
        Value: ({ value, cast }) => {
          if (options.inline) return inlineLiteral(value)
          params.push(bound(value, options.dialect))
          if (options.dialect === 'postgres') {
            return Result.succeed(`$${params.length}${parameterCast(value, cast, options.dialect)}`)
          }
          return Result.succeed(listParameter(value, options.dialect) ? 'json(?)' : '?')
        },
        // Each argument is rendered where the lowering writes it: SQLite's `?` binds in text order.
        Foreign: ({ op, args }) =>
          foreign.renderCall(
            options.dialect,
            op,
            args,
            arg => render(arg, related),
            parts => parts.join(''),
          ),
        Each: ({ segments }) =>
          related === undefined
            ? Result.fail(
                new SqlUnsupportedError({ reason: 'a related row is read outside its rows' }),
              )
            : Result.succeed(`${quoteIdent(related.alias)}.${options.column(segments)}`),
        Rows: piece => renderRows(piece, render),
      })
      if (Result.isFailure(part)) return part
      text += part.success
    }
    return Result.succeed(text)
  }
  const renderRows = (
    piece: Extract<SqlPiece, { readonly _tag: 'Rows' }>,
    render: (
      sql: Sql,
      related?: { readonly alias: string },
    ) => Result.Result<string, SqlUnsupportedError>,
  ): Result.Result<string, SqlUnsupportedError> => {
    const outer = options.table
    if (piece.of.length > 0) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `rows related to a row reached through "${piece.of.join('.')}"`,
        }),
      )
    }
    if (outer === undefined) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `rows related through ${piece.relation} need the table they point at`,
        }),
      )
    }
    return Result.flatMap(relationSql(relations, piece.relation), related => {
      const selfRef = related.table === outer
      const alias = selfRef ? `__rel_${aliasCount++}` : related.table
      const fkCols = Array.isArray(related.foreignKey) ? related.foreignKey : [related.foreignKey]
      const pkCols =
        related.key === undefined
          ? ['id']
          : Array.isArray(related.key)
            ? related.key
            : [related.key]
      if (fkCols.length !== pkCols.length) {
        return Result.fail(
          new SqlUnsupportedError({
            reason: `relation ${piece.relation} foreignKey (${fkCols.length}) and key (${pkCols.length}) column counts differ`,
          }),
        )
      }
      const matches = fkCols
        .map(
          (fk, i) =>
            `${quoteIdent(alias)}.${quoteIdent(fk)} = ${quoteIdent(outer)}.${quoteIdent(pkCols[i]!)}`,
        )
        .join(' AND ')
      const relCtx = { alias }
      const body = (part: Option.Option<Sql>) =>
        Option.match(part, {
          onNone: () => Result.succeed(Option.none<string>()),
          onSome: each => Result.map(render(each, relCtx), Option.some),
        })
      // The value, or a reduce's aggregate, before the filter: the subquery writes SELECT's
      // value ahead of WHERE's filter, and SQLite's `?` takes parameters in the order the text
      // names them. A reduce renders its value inside the aggregate, where the lowering writes it.
      const reduced = piece.fold === 'reduce'
      const aggregate = (): Result.Result<Option.Option<string>, SqlUnsupportedError> => {
        const op = piece.op
        if (!reduced || op === undefined) return Result.succeed(Option.none())
        const rowValue = piece.value
        if (Option.isNone(rowValue)) {
          return unsupported('rows.reduce over related rows has no value to fold')
        }
        const identity = op.claims?.identity?.value
        return Result.flatMap(literal(identity), idPieces =>
          Result.flatMap(
            foreign.renderAggregate(
              options.dialect,
              op,
              rowValue.value,
              each => render(each, relCtx),
              parts => parts.join(''),
            ),
            agg =>
              Result.map(render(idPieces, relCtx), idSql =>
                Option.some(`COALESCE(${agg}, ${idSql})`),
              ),
          ),
        )
      }
      return Result.flatMap(
        reduced ? Result.succeed(Option.none<string>()) : body(piece.value),
        value =>
          Result.flatMap(aggregate(), agg =>
            Result.flatMap(body(piece.where), where =>
              relatedSubquery(
                piece.fold,
                {
                  dialect: options.dialect,
                  from: selfRef
                    ? `${quoteIdent(related.table)} AS ${quoteIdent(alias)}`
                    : quoteIdent(related.table),
                  matches,
                  where,
                  value,
                  aggregate: Option.getOrUndefined(agg),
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

/**
 * Every rule of `schema` as a SQL `CHECK (...)` clause. The check fails where
 * a rule is unknown of a null, as the Schema refuses that value. Literals are
 * written into the text, since DDL takes no parameters.
 */
export const toCheck = <S extends Schema.Top>(
  schema: S,
  options?: { readonly dialect?: SqlDialect; readonly column?: ColumnName },
): Result.Result<string, SqlUnsupportedError> => {
  const dialect = options?.dialect ?? 'postgres'
  const { render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: true,
  })
  return Result.map(
    Result.flatMap(lowerCheck(schema, dialect), sql => render(sql)),
    text => `CHECK (${text})`,
  )
}

/**
 * A boolean `Expr` as a parameterized SQL `WHERE` predicate. Only true keeps
 * a row. Where an enclosing operator could read refusal as a value, lowering
 * tests for refusal or names the operand in `SqlUnsupportedError`.
 */
export const toWhere = <Env>(
  expr: Expr.Expr<Env, boolean | null>,
  options?: SqlOptions,
): Result.Result<SqlFragment, SqlUnsupportedError> => fragment(expr, options, 'truth')

/**
 * An `Expr` as a parameterized SQL value, for a `SELECT` list: null is
 * `NULL`, a boolean stays apart from null, and a refusal is `NULL` or an
 * error the database raises.
 */
export const toValue = <Env>(
  expr: Expr.Expr<Env, unknown>,
  options?: SqlOptions,
): Result.Result<SqlFragment, SqlUnsupportedError> => fragment(expr, options, 'value')

const fragment = <Env>(
  expr: Expr.Expr<Env, unknown>,
  options: SqlOptions | undefined,
  observe: 'truth' | 'value',
): Result.Result<SqlFragment, SqlUnsupportedError> => {
  const dialect = options?.dialect ?? 'postgres'
  const { params, render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: false,
    foreign: options?.foreign,
    table: options?.table,
    relations: options?.relations,
  })
  const lowered = lowerWhere(expr, {
    dialect,
    rowPrefix: options?.rowPrefix ?? defaultRowPrefix,
    env: options?.env,
    observe,
  })
  return Result.map(
    Result.flatMap(lowered, sql => render(sql)),
    text => ({ text, params }),
  )
}

/**
 * A `Transition` and one `input` as a guarded, parameterized SQL `UPDATE` of
 * `table`: it writes only the rows the guard holds of. `whereId` narrows it
 * to the row whose key field holds a value (`{ field: state => state.id,
 * value }`), written as the column `column` names for it. An input the
 * transition's input Schema refuses is `Refused`.
 */
export const toUpdate = <State, Input, Emit, K extends keyof State & string>(
  table: string,
  transition: Transition<State, Input, Emit>,
  input: Input,
  options?: {
    readonly dialect?: SqlDialect
    readonly column?: ColumnName
    readonly whereId?: {
      readonly field: Path.Selector<NoInfer<State>, K>
      readonly value: NoInfer<State[K]>
    }
    readonly foreign?: ForeignLowerings
  },
): Result.Result<SqlFragment, SqlUnsupportedError | Refused> => {
  const dialect = options?.dialect ?? 'postgres'
  const key = Option.map(Option.fromUndefinedOr(options?.whereId), ({ field, value }) => ({
    field: fieldOf(
      Option.map(transition.stateSchema, schema => schema.ast),
      field,
      'Sql.toUpdate',
    ),
    value,
  }))
  const { params, column, render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: false,
    foreign: options?.foreign,
  })
  return Result.flatMap(lowerUpdate(transition, input, dialect), ({ sets, when }) => {
    const assignments: Array<string> = []
    for (const [target, value] of sets) {
      const name = column(target)
      if (Result.isFailure(name)) return Result.fail(name.failure)
      const rhs = render(value)
      if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
      assignments.push(`${name.success} = ${rhs.success}`)
    }
    const where: Sql = Option.match(key, {
      onNone: () => when,
      onSome: ({ field, value }) => [
        SqlPiece.Column({ segments: [field] }),
        SqlPiece.Text({ text: ' = ' }),
        SqlPiece.Value({ value }),
        SqlPiece.Text({ text: ' AND ' }),
        ...when,
      ],
    })
    return Result.map(render(where), predicate => ({
      text: `UPDATE ${quoteIdent(table)} SET ${assignments.join(', ')} WHERE ${predicate}`,
      params,
    }))
  })
}
