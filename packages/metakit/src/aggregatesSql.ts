/**
 * `@doeixd/metakit/aggregates/sql`: compile a `@doeixd/metakit/aggregates` aggregate to SQL
 * for Postgres or SQLite: its value and whether `evaluate` refuses the rows.
 * Kept apart from `@doeixd/metakit/aggregates` so a page that evaluates
 * aggregates carries no SQL lowering.
 *
 * - `sum` accumulates integers exactly and is refused when the final total is
 *   outside JavaScript's safe integer range. SQLite needs bounds that keep
 *   every intermediate sum within its integer accumulator.
 * - `min` and `max` skip nulls. Postgres casts each to `DOUBLE PRECISION`
 *   and answers NaN where any value is NaN, as `evaluate` does. SQLite holds
 *   no NaN: it stores and computes one as NULL, which both skip as a null.
 * - `count` is `COUNT(*)`, or a sum of `CASE WHEN p THEN 1 ELSE 0 END`; Postgres
 *   casts it to `INTEGER`.
 * - `every` counts an unknown predicate as failing on both dialects
 *   (`coalesce(p, false)`; Postgres's `BOOL_AND` alone would skip it), and `any`
 *   as not holding. SQLite answers `0` or `1`.
 *
 * SQL has no refusal: a row whose contribution refuses lowers to NULL, which an
 * aggregate would skip where `evaluate` throws. So beside the value the
 * lowering writes the test of refusal, and the value is NULL where it holds.
 * A contribution whose refusal it cannot test (a custom operation's own) is
 * `SqlUnsupportedError`.
 */
import { Match, Option, Result } from 'effect'
import type { Aggregate } from './aggregates.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import type { Sql as Pieces } from './sqlLowering.js'
import { lowerRefusal, SqlUnsupportedError, type SqlDialect } from './sqlLowering.js'
import { lowerWhere } from './sqlStatements.js'
import { defaultColumn, renderer, type ColumnName, type SqlFragment } from './sqlText.js'

export interface AggregateSqlOptions {
  readonly dialect?: SqlDialect
  readonly column?: ColumnName
  /** Required for SQLite sums. The caller must enforce both bounds per aggregate group. */
  readonly sqliteSum?: {
    readonly maxRows: number
    readonly maxAbsContribution: number
  }
}

/**
 * An aggregate as two expressions for one `SELECT` list. Write `refused`
 * after `value` and bind `[...value.params, ...refused.params]`: SQLite binds
 * in the order of the text, and Postgres numbers `refused`'s parameters among
 * `value`'s.
 */
export interface AggregateSql {
  /** The aggregate's value, `NULL` where `refused` holds. */
  readonly value: SqlFragment
  /**
   * True (SQLite: `1`) where `evaluate` refuses the rows, false (`0`) where it
   * answers. None where nothing can refuse: no contribution, and no total
   * past the safe range.
   */
  readonly refused: Option.Option<SqlFragment>
}

const SQLITE_MAX_INTEGER = (1n << 63n) - 1n
const MAX_SAFE = Number.MAX_SAFE_INTEGER

/**
 * A Postgres extremum that answers NaN where any value is NaN, as `evaluate`
 * does: Postgres orders NaN above every number, so `MAX` already gives it and
 * `MIN` skips it. `x` is written twice; Postgres reuses its numbered placeholders.
 */
const nanWins = (fold: 'MIN' | 'MAX', x: string): string =>
  `(CASE WHEN BOOL_OR((${x})::DOUBLE PRECISION = 'NaN'::DOUBLE PRECISION) THEN 'NaN'::DOUBLE PRECISION ELSE ${fold}(${x})::DOUBLE PRECISION END)`

/** Compile `aggregate` to SQL aggregate expressions over the rows' columns. */
export const toSql = <Row>(
  aggregate: Aggregate<Row>,
  options?: AggregateSqlOptions,
): Result.Result<AggregateSql, SqlUnsupportedError> => {
  const dialect = options?.dialect ?? 'postgres'
  const postgres = dialect === 'postgres'
  const { params, render } = renderer({
    dialect,
    column: options?.column ?? defaultColumn,
    inline: false,
  })
  // One renderer for both fragments, so Postgres numbers their parameters apart.
  const rendered = (sql: Pieces): Result.Result<SqlFragment, SqlUnsupportedError> => {
    const start = params.length
    return Result.map(render(sql), text => ({ text, params: params.slice(start) }))
  }
  const fold = aggregate._tag.toLowerCase()
  /**
   * `shape` of `expr`'s SQL (and, for a sum, the test that its total leaves
   * the safe range), held to `evaluate` where a row's `expr` refuses.
   */
  const kept = (
    expr: Expr<Row, unknown>,
    shape: (x: SqlFragment) => {
      readonly value: SqlFragment
      readonly outside?: SqlFragment
    },
  ): Result.Result<AggregateSql, SqlUnsupportedError> => {
    const at = { dialect, rowPrefix: Path.root() }
    const x = Result.flatMap(lowerWhere(expr, { ...at, observe: 'truth' }), rendered)
    if (Result.isFailure(x)) return Result.fail(x.failure)
    const { value, outside } = shape(x.success)
    const check = lowerRefusal(expr.node, at, `Rows.${fold}`)
    if (Result.isFailure(check)) return Result.fail(check.failure)
    if (check.success.length === 0) {
      return Result.succeed({ value, refused: Option.fromUndefinedOr(outside) })
    }
    return Result.map(rendered(check.success), r => {
      const any = `MAX(CASE WHEN ${r.text} THEN 1 ELSE 0 END)`
      const refusedText = `COALESCE(${any}, 0) = 1`
      return {
        value: {
          text: `(CASE WHEN ${any} = 1 THEN NULL ELSE ${value.text} END)`,
          params: postgres ? [...value.params, ...r.params] : [...r.params, ...value.params],
        },
        refused: Option.some({
          text: outside === undefined ? refusedText : `(${refusedText} OR ${outside.text})`,
          // Postgres: `value` binds every number the text names.
          params: postgres ? [] : [...r.params, ...(outside?.params ?? [])],
        }),
      }
    })
  }
  const around =
    (text: (inner: string) => string) =>
    (x: SqlFragment): { readonly value: SqlFragment } => ({
      value: { text: text(x.text), params: x.params },
    })
  const counted = (inner: string): string => {
    const total = `COALESCE(SUM(CASE WHEN ${inner} THEN 1 ELSE 0 END), 0)`
    return postgres ? `${total}::INTEGER` : total
  }
  return Match.valueTags(aggregate, {
    Sum: ({ contribution }) => {
      if (!postgres) {
        const bounds = options?.sqliteSum
        if (
          bounds === undefined ||
          !Number.isSafeInteger(bounds.maxRows) ||
          bounds.maxRows < 0 ||
          !Number.isSafeInteger(bounds.maxAbsContribution) ||
          bounds.maxAbsContribution < 0 ||
          BigInt(bounds.maxRows) * BigInt(bounds.maxAbsContribution) > SQLITE_MAX_INTEGER
        ) {
          return Result.fail(
            new SqlUnsupportedError({
              reason:
                'SQLite sum needs sqliteSum bounds whose product fits a signed 64-bit integer',
            }),
          )
        }
      }
      return kept(contribution, ({ text, params }) => {
        const total = `COALESCE(SUM(CAST(${text} AS ${postgres ? 'NUMERIC' : 'INTEGER'})), 0)`
        const value = postgres ? `${total}::DOUBLE PRECISION` : total
        return {
          value: {
            text: `(CASE WHEN ${total} BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN ${value} END)`,
            // PostgreSQL reuses its numbered placeholders. SQLite binds each occurrence.
            params: postgres ? params : [...params, ...params],
          },
          outside: {
            text: `${total} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE}`,
            params: postgres ? [] : params,
          },
        }
      })
    },
    Count: ({ predicate }) =>
      Option.match(predicate, {
        onNone: () =>
          Result.succeed({
            value: { text: postgres ? 'COUNT(*)::INTEGER' : 'COUNT(*)', params: [] },
            refused: Option.none(),
          }),
        onSome: p => kept(p, around(counted)),
      }),
    Min: ({ expr }) =>
      kept(
        expr,
        around(x => (postgres ? nanWins('MIN', x) : `MIN(${x})`)),
      ),
    Max: ({ expr }) =>
      kept(
        expr,
        around(x => (postgres ? nanWins('MAX', x) : `MAX(${x})`)),
      ),
    Every: ({ expr }) =>
      kept(
        expr,
        around(x =>
          postgres
            ? `COALESCE(BOOL_AND(COALESCE(${x}, FALSE)), TRUE)`
            : `COALESCE(MIN(CASE WHEN ${x} THEN 1 ELSE 0 END), 1)`,
        ),
      ),
    Any: ({ expr }) =>
      kept(
        expr,
        around(x =>
          postgres
            ? `COALESCE(BOOL_OR(${x}), FALSE)`
            : `COALESCE(MAX(CASE WHEN ${x} THEN 1 ELSE 0 END), 0)`,
        ),
      ),
  })
}
