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
import type * as Path from './path.js'
import type { ForeignLowerings } from './operationSql.js'
import {
  defaultRowPrefix,
  literal,
  SqlPiece,
  type Sql,
  type SqlDialect,
  type SqlUnsupportedError,
} from './sqlLowering.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import { postgresArrayType, sqliteCollation, unsupported } from './sqlPieces.js'
import {
  lowerCheckExact,
  lowerUpdate,
  lowerWhere,
  lowerWherePredicate,
  namingTransition,
  totalUnder,
  updateGuard,
  updateProblem,
  type ClaimOptions,
} from './sqlStatements.js'
import type { ReadinessTarget } from './languageReadiness.js'
import {
  defaultColumn,
  quoteIdent,
  renderer,
  type ColumnName,
  type RelationTables,
  type SqlFragment,
} from './sqlText.js'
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
export type { ColumnName, RelationTable, RelationTables, SqlFragment, SqlParam } from './sqlText.js'
export type { ClaimOptions } from './sqlStatements.js'
export { toKeyedTable, toKeyedUpdate, toKeyWhere, type KeyedSqlTable } from './sqlKeyed.js'

/**
 * The dialect `options` names, `postgres` where it names none.
 * cast: `D` is inferred from `options.dialect`, and defaults to `postgres` where it is absent.
 */
const dialectOf = <D extends SqlDialect>(options?: { readonly dialect?: D }): D =>
  (options?.dialect ?? 'postgres') as D

export interface SqlOptions<D extends SqlDialect = SqlDialect> {
  /** Default `postgres`; it also types what the statement binds (`SqlParam`). */
  readonly dialect?: D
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

/**
 * A SQL target for `Language.readiness` and `Tooling.explain` that also asks
 * of a transition what `toUpdate` asks, through its own lowering, with every
 * path read as a column of its Schema so the answer holds of every input:
 * a transition whose `UPDATE` `toUpdate` refuses is reported at the path
 * `update` with `toUpdate`'s reason. `lowerings`, `rewritePolicy` and
 * `implementations` are what `toUpdate` would be given.
 */
export const target = (
  dialect: SqlDialect,
  options?: { readonly lowerings?: ForeignLowerings } & ClaimOptions,
): ReadinessTarget => {
  const total = totalUnder(options?.rewritePolicy, options?.implementations)
  return {
    _tag: 'sql',
    dialect,
    ...(options?.lowerings === undefined ? {} : { lowerings: options.lowerings }),
    update: transition =>
      Option.map(updateProblem(transition, dialect, total), ({ reason }) => reason),
  }
}

/** Rendered SQL `CHECK (...)` clause alongside every Schema check that could not be lowered into it. */
export interface SqlCheck {
  readonly sql: string
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
}

/**
 * Every rule of `schema` as a SQL `CHECK (...)` clause, plus `omitted`:
 * every Schema check `Expr.rulesOfExact` could not express as an `Expr`
 * (such as `effect/schema/isPattern` or `effect/schema/isMaxLength` on strings).
 * The check fails where a rule is unknown of a null, as the Schema refuses
 * that value. Literals are written into the text, since DDL takes no parameters.
 */
export const toCheckExact = <S extends Schema.Top>(
  schema: S,
  options?: { readonly dialect?: SqlDialect; readonly column?: ColumnName },
): Result.Result<SqlCheck, SqlUnsupportedError> => {
  const dialect = options?.dialect ?? 'postgres'
  const { render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: true,
  })
  return Result.flatMap(lowerCheckExact(schema, dialect), ({ sql, omitted }) =>
    Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted })),
  )
}

/**
 * Every rule of `schema` as a SQL `CHECK (...)` clause. The check fails where
 * a rule is unknown of a null, as the Schema refuses that value. Literals are
 * written into the text, since DDL takes no parameters.
 */
export const toCheck = <S extends Schema.Top>(
  schema: S,
  options?: { readonly dialect?: SqlDialect; readonly column?: ColumnName },
): Result.Result<string, SqlUnsupportedError> =>
  Result.map(toCheckExact(schema, options), ({ sql }) => sql)

/**
 * A boolean `Expr` as a parameterized SQL `WHERE` predicate. Only true keeps
 * a row. Where an enclosing operator could read refusal as a value, lowering
 * tests for refusal or names the operand in `SqlUnsupportedError`.
 */
export const toWhere = <Env, D extends SqlDialect = 'postgres'>(
  expr: Expr.Expr<Env, boolean | null>,
  options?: SqlOptions<D>,
): Result.Result<SqlFragment<D>, SqlUnsupportedError> => fragment(expr, options, 'truth')

/**
 * An `Expr` as a parameterized SQL value, for a `SELECT` list: null is
 * `NULL`, a boolean stays apart from null, and a refusal is `NULL` or an
 * error the database raises. That `NULL` is an answer only where nothing uses
 * it as a value: an aggregate, an `UPDATE` and an operation that handles null
 * itself would, so there the lowering writes the test of refusal beside the
 * value, and refuses a term it cannot write that test for. A SQL value has one
 * type, so a conditional whose arms are different kinds of value (a number and
 * text) is refused, and SQL keeps no order of rows, so a related `sum` of a
 * value that may hold a fraction, whose total depends on that order, is too.
 */
export const toValue = <Env, D extends SqlDialect = 'postgres'>(
  expr: Expr.Expr<Env, unknown>,
  options?: SqlOptions<D>,
): Result.Result<SqlFragment<D>, SqlUnsupportedError> => fragment(expr, options, 'value')

const fragment = <Env, D extends SqlDialect>(
  expr: Expr.Expr<Env, unknown>,
  options: SqlOptions<D> | undefined,
  observe: 'truth' | 'value',
): Result.Result<SqlFragment<D>, SqlUnsupportedError> => {
  const dialect = dialectOf(options)
  const { params, render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: false,
    foreign: options?.foreign,
    table: options?.table,
    relations: options?.relations,
  })
  const lowered =
    observe === 'truth'
      ? lowerWherePredicate(expr, {
          dialect,
          rowPrefix: options?.rowPrefix ?? defaultRowPrefix,
          env: options?.env,
        })
      : lowerWhere(expr, {
          dialect,
          rowPrefix: options?.rowPrefix ?? defaultRowPrefix,
          env: options?.env,
          observe,
        })
  const finalized = Result.flatMap(lowered, sql => {
    if (observe !== 'value' || dialect !== 'postgres') return Result.succeed(sql)
    if (sql.length === 1 && SqlPiece.$is('Value')(sql[0]!) && Array.isArray(sql[0]!.value)) {
      if (Option.isNone(postgresArrayType(sql[0]!.value))) {
        return unsupported(
          'cannot type an empty, all-null, or mixed-kind array literal in a Postgres value expression',
        )
      }
      if (sql[0]!.cast === undefined) {
        return Result.succeed([SqlPiece.Value({ value: sql[0]!.value, cast: 'operand' })])
      }
      return Result.succeed(sql)
    }
    // Postgres `DOUBLE PRECISION` keeps `-0.0`; normalize non-integer numeric values and refuse unknown kinds.
    return normalizeNegativeZero(dialect, expr.node, sql, { context: 'Sql.toValue' })
  })
  return Result.map(
    Result.flatMap(finalized, sql => render(sql)),
    text => ({ text, params }),
  )
}

/**
 * A `Transition` and one `input` as a guarded, parameterized SQL `UPDATE` of
 * `table`: it writes only the rows the guard holds of and whose step does not
 * refuse, each row being its own step (a refused one is left as it was, as
 * `Transition.run` leaves it; ask `Transition.run` why). `whereId` narrows it
 * to the row whose key field holds a value (`{ field: state => state.id,
 * value }`, a null value the row whose key is null), written as the column
 * `column` names for it. A write under a struct that may hold null refuses the
 * step where it does, told by a field under it that is never null otherwise;
 * a struct with no such field, or a write inside an `Option`, is
 * `SqlUnsupportedError`. An input the transition's input Schema refuses is
 * `Refused`. A written value that calls a custom operation is refused, since
 * SQL cannot tell where the operation refuses, unless `rewritePolicy` lets
 * the lowering read the operation's `total` claim (`ClaimOptions`).
 * Where `transition` is a machine's arm, a `SqlUnsupportedError`
 * names it: `the transition "ApiSpend": [metakit/sql] no sqlite lowering of …`.
 */
export const toUpdate = <
  State,
  Input,
  Emit,
  K extends keyof State & string,
  D extends SqlDialect = 'postgres',
>(
  table: string,
  transition: Transition<State, Input, Emit>,
  input: Input,
  options?: {
    /** Default `postgres`; it also types what the statement binds (`SqlParam`). */
    readonly dialect?: D
    readonly column?: ColumnName
    readonly whereId?: {
      readonly field: Path.Selector<NoInfer<State>, K>
      readonly value: NoInfer<State[K]>
    }
    readonly foreign?: ForeignLowerings
  } & ClaimOptions,
): Result.Result<SqlFragment<D>, SqlUnsupportedError | Refused> => {
  const dialect = dialectOf(options)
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
  const total = totalUnder(options?.rewritePolicy, options?.implementations)
  const lowered = Result.flatMap(lowerUpdate(transition, input, dialect, total), update => {
    const when = updateGuard(update)
    const assignments: Array<string> = []
    for (const [target, value] of update.sets) {
      const name = column(target)
      if (Result.isFailure(name)) return Result.fail(name.failure)
      const rhs = render(value)
      if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
      assignments.push(`${name.success} = ${rhs.success}`)
    }
    const where: Result.Result<Sql, SqlUnsupportedError> = Option.match(key, {
      onNone: () => Result.succeed(when),
      // A key that holds null is the row's key as evaluation compares it, where null equals null.
      onSome: ({ field, value }) =>
        Result.map(
          value === null || value === undefined
            ? Result.succeed([SqlPiece.Text({ text: ' IS NULL' })])
            : Result.map(literal(value), bound => [
                SqlPiece.Text({
                  text: `${sqliteCollation(dialect, typeof value === 'string')} = `,
                }),
                ...bound,
              ]),
          test => [
            SqlPiece.Column({ segments: [field] }),
            ...test,
            SqlPiece.Text({ text: ' AND ' }),
            ...when,
          ],
        ),
    })
    if (Result.isFailure(where)) return Result.fail(where.failure)
    return Result.map(render(where.success), predicate => ({
      text: `UPDATE ${quoteIdent(table)} SET ${assignments.join(', ')} WHERE ${predicate}`,
      params,
    }))
  })
  return namingTransition(transition, lowered)
}
