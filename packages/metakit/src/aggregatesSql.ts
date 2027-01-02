/**
 * `@doeixd/metakit/aggregates/sql`: compile a `@doeixd/metakit/aggregates` aggregate to SQL
 * for Postgres or SQLite: its value and whether `evaluate` refuses the rows.
 * Kept apart from `@doeixd/metakit/aggregates` so a page that evaluates
 * aggregates carries no SQL lowering.
 *
 * - `sum` accumulates integers exactly and is refused when the final total is
 *   outside JavaScript's safe integer range. SQLite needs bounds that keep
 *   every intermediate sum within its integer accumulator. A contribution
 *   that is not a safe integer (a fraction or an integer past the safe range
 *   in a column whose Schema rejects it) also refuses it, though `evaluate`
 *   answers: `evaluate` adds such values as doubles in the order it holds the
 *   rows, which SQL does not keep. Postgres lowers integer arithmetic over a
 *   column in integers, so a fraction read through `$.a + 1` is rounded
 *   before the sum sees it.
 * - `min` and `max` skip nulls; Postgres casts each to `DOUBLE PRECISION`.
 *   `sum`, `min` and `max` are refused where a value is NaN or an infinity, as
 *   `evaluate` is. SQLite holds no NaN: it stores one as NULL, which they skip.
 * - `count` is `COUNT(*)`, or a sum of `CASE WHEN p THEN 1 ELSE 0 END`; Postgres
 *   casts it to `INTEGER`.
 * - `every` counts an unknown predicate as failing on both dialects
 *   (`coalesce(p, false)`; Postgres's `BOOL_AND` alone would skip it), and `any`
 *   as not holding. SQLite answers `0` or `1`.
 *
 * SQL has no refusal: a row whose contribution refuses lowers to NULL, which an
 * aggregate would skip where `evaluate` throws. So beside the value the
 * lowering writes the test of refusal, and the value is NULL where it holds.
 * A row whose predicate refuses refuses `any` only where no row holds, and
 * `every` only where no row fails, as `evaluate` settles them.
 * A contribution whose refusal it cannot test (a custom operation's own) is
 * `LowerUnsupportedError`.
 */
import { nodeOf } from './term.js'
import { atNode } from './sqlSource.js'
import { Match, Option, Result } from 'effect'
import type { Aggregate } from './aggregates.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import { combineChecks, nonFiniteScreens } from './sqlBuilders.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { lowerNode, lowerRefusal, type SqlDialect } from './sqlLowering.js'
import { checkArgDomain } from './sqlOperandKinds.js'
import { joined, Sql, unsupportedError } from './sqlPieces.js'
import * as Front from './passes/front.js'
import { rowsOfTerm } from './sqlPresence.js'
import { parameterRefusal, type ParameterOptions } from './sqlBinding.js'
import { defaultColumn, renderer, type ColumnName, type SqlFragment } from './sqlText.js'

export interface AggregateSqlOptions<D extends SqlDialect = SqlDialect> extends ParameterOptions {
  /** Rewrites shared by the value and the test of refusal. */
  readonly front?: Front.Front
  /** Default `'postgres'`; it also types what the statement binds (`SqlParam`). */
  readonly dialect?: D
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
export interface AggregateSql<D extends SqlDialect = SqlDialect> {
  /** The aggregate's value, `NULL` where `refused` holds. */
  readonly value: SqlFragment<D>
  /**
   * True (SQLite: `1`) where `evaluate` refuses the rows, false (`0`) where it
   * answers. None where nothing can refuse: no contribution, and no total
   * past the safe range. A sum is also refused where a contribution is not a
   * safe integer, whose total `evaluate` gives by the order of the rows.
   */
  readonly refused: Option.Option<SqlFragment<D>>
}

const SQLITE_MAX_INTEGER = (1n << 63n) - 1n
const MAX_SAFE = Number.MAX_SAFE_INTEGER

/** Compile `aggregate` to SQL aggregate expressions over the rows' columns. */
export const toSql = <Row, D extends SqlDialect = 'postgres'>(
  aggregate: Aggregate<Row>,
  options?: AggregateSqlOptions<D>,
): Result.Result<AggregateSql<D>, LowerUnsupportedError> => {
  // cast: `options.dialect` is `D`, defaulting to `'postgres'` when absent.
  const dialect = (options?.dialect ?? 'postgres') as D
  const parameterLimit = options?.parameterLimit
  const postgres = dialect === 'postgres'
  const fold = aggregate._tag.toLowerCase()
  /**
   * `shape` of `expr`'s SQL (and, for a sum, the test that its total leaves
   * the safe range), held to `evaluate` where a row's `expr` refuses. A
   * numeric fold also refuses a value that is not finite. `settles` is the
   * test of a row that decides `any` or `every` whatever another refused.
   */
  const kept = (
    expr: Expr<Row, unknown>,
    shape: (x: SqlFragment<D>) => {
      readonly value: SqlFragment<D>
      readonly outside?: SqlFragment<D>
    },
    reading: {
      readonly domain: 'number' | 'boolean'
      readonly numeric?: true
      readonly settles?: (x: string) => string
    },
  ): Result.Result<AggregateSql<D>, LowerUnsupportedError> => {
    const { params, render } = renderer({
      dialect,
      column: options?.column ?? defaultColumn,
      rows: rowsOfTerm(nodeOf(expr), []),
      inline: false,
      parameterLimit,
    })
    // One renderer for both fragments, so Postgres numbers their parameters apart.
    const rendered = (sql: Sql): Result.Result<SqlFragment<D>, LowerUnsupportedError> => {
      const start = params.length
      return Result.map(render(sql), text => ({ text, params: params.slice(start) }))
    }
    const at = { dialect, rowPrefix: Path.root() }
    const node = Front.run(options?.front ?? Front.standard, nodeOf(expr))
    const locate = (error: LowerUnsupportedError) => atNode(error, nodeOf(expr), node)
    const checked = checkArgDomain(`Rows.${fold}`, node, reading.domain)
    if (Result.isFailure(checked)) return Result.fail(locate(checked.failure))
    const lowered = lowerNode(node, at)
    if (Result.isFailure(lowered)) return Result.fail(locate(lowered.failure))
    const x = rendered(lowered.success)
    if (Result.isFailure(x)) return Result.fail(locate(x.failure))
    const { value, outside } = shape(x.success)
    const check = lowerRefusal(node, at, `Rows.${fold}`)
    if (Result.isFailure(check)) return Result.fail(locate(check.failure))
    // `numberOf` in `ops/folds.ts`: NaN (Postgres; SQLite stores it as NULL) and an infinity.
    const nonFinite = reading.numeric
      ? combineChecks(nonFiniteScreens(dialect, [[node, lowered.success]]))
      : Sql.empty
    const refusal = joined(
      [check.success, nonFinite].filter(part => part.length > 0),
      ' OR ',
    )
    const checkParamLimit = (
      built: AggregateSql<D>,
    ): Result.Result<AggregateSql<D>, LowerUnsupportedError> => {
      const total =
        built.value.params.length +
        Option.match(built.refused, { onNone: () => 0, onSome: r => r.params.length })
      return Option.match(parameterRefusal(dialect, total, parameterLimit), {
        onNone: () => Result.succeed(built),
        onSome: past => Result.fail(locate(past)),
      })
    }
    if (refusal.length === 0) {
      return checkParamLimit({ value, refused: Option.fromUndefinedOr(outside) })
    }
    return Result.flatMap(Result.mapError(rendered(refusal), locate), r => {
      const { settles } = reading
      // 1 where some row refuses, and, for `any` and `every`, 2 where a row decides
      // the fold, which a refused row then does not change (`quantifiedStatus`).
      const status =
        settles === undefined
          ? `MAX(CASE WHEN ${r.text} THEN 1 ELSE 0 END)`
          : `MAX(CASE WHEN ${r.text} THEN 1 WHEN ${settles(x.success.text)} THEN 2 ELSE 0 END)`
      const statusParams = settles === undefined ? r.params : [...r.params, ...x.success.params]
      const refusedText = `COALESCE(${status}, 0) = 1`
      return checkParamLimit({
        value: {
          text: `(CASE WHEN ${status} = 1 THEN NULL ELSE ${value.text} END)`,
          params: postgres ? [...value.params, ...r.params] : [...statusParams, ...value.params],
        },
        refused: Option.some({
          text: outside === undefined ? refusedText : `(${refusedText} OR ${outside.text})`,
          // Postgres: `value` binds every number the text names.
          params: postgres ? [] : [...statusParams, ...(outside?.params ?? [])],
        }),
      })
    })
  }
  const around =
    (text: (inner: string) => string) =>
    (x: SqlFragment<D>): { readonly value: SqlFragment<D> } => ({
      value: { text: text(x.text), params: x.params },
    })
  const numeric = { domain: 'number', numeric: true } as const
  const boolean = { domain: 'boolean' } as const
  // Postgres casts so an integer column's extreme reads as a number, and `+ 0` normalizes `-0.0` to `0`.
  const extremum =
    (fold: 'MIN' | 'MAX') =>
    (x: string): string =>
      postgres ? `(${fold}(${x})::DOUBLE PRECISION + 0)` : `${fold}(${x})`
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
            unsupportedError(
              'SQLite sum needs sqliteSum bounds whose product fits a signed 64-bit integer',
              nodeOf(contribution),
            ),
          )
        }
      }
      return kept(
        contribution,
        ({ text, params }) => {
          // A value its Schema rejects (a fraction, an integer past the safe range) `evaluate`
          // adds as doubles in the order it holds the rows, and the total depends on it
          // (`1e16 + 1 - 1e16` is 0, `1e16 - 1e16 + 1` is 1). SQL keeps no order, so the sum is
          // refused there, as a related sum is (`sumParts` in `sqlRender.ts`).
          const x = postgres ? `CAST(${text} AS DOUBLE PRECISION)` : text
          const fraction = postgres ? `${x} <> trunc(${x})` : `${x} <> CAST(${x} AS INTEGER)`
          const unsafe = `COALESCE(MAX(CASE WHEN ${fraction} OR ${x} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN 1 END), 0) = 1`
          const total = postgres
            ? `COALESCE(SUM(CAST(${text} AS NUMERIC)), 0)`
            : `COALESCE(SUM(CASE WHEN ${text} BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN CAST(${text} AS INTEGER) END), 0)`
          const value = postgres ? `${total}::DOUBLE PRECISION` : total
          // PostgreSQL reuses its numbered placeholders. SQLite binds each occurrence:
          // `unsafe` names the contribution three times, `total` twice.
          const each = (times: number) =>
            postgres ? [] : Array.from({ length: times }, () => params).flat()
          return {
            value: {
              text: `(CASE WHEN NOT (${unsafe}) AND ${total} BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN ${value} END)`,
              params: postgres ? params : each(7),
            },
            outside: {
              text: `(${unsafe} OR ${total} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE})`,
              params: each(5),
            },
          }
        },
        numeric,
      )
    },
    Count: ({ predicate }) =>
      Option.match(predicate, {
        onNone: () =>
          Result.succeed({
            value: { text: postgres ? 'COUNT(*)::INTEGER' : 'COUNT(*)', params: [] },
            refused: Option.none(),
          }),
        onSome: p => kept(p, around(counted), boolean),
      }),
    Min: ({ expr }) => kept(expr, around(extremum('MIN')), numeric),
    Max: ({ expr }) => kept(expr, around(extremum('MAX')), numeric),
    Every: ({ expr }) =>
      kept(
        expr,
        around(x =>
          postgres
            ? `COALESCE(BOOL_AND(COALESCE(${x}, FALSE)), TRUE)`
            : `COALESCE(MIN(CASE WHEN ${x} THEN 1 ELSE 0 END), 1)`,
        ),
        { domain: 'boolean', settles: x => (postgres ? `(${x}) IS NOT TRUE` : `(${x}) IS NOT 1`) },
      ),
    Any: ({ expr }) =>
      kept(
        expr,
        around(x =>
          postgres
            ? `COALESCE(BOOL_OR(${x}), FALSE)`
            : `COALESCE(MAX(CASE WHEN ${x} THEN 1 ELSE 0 END), 0)`,
        ),
        { domain: 'boolean', settles: x => (postgres ? `(${x}) IS TRUE` : `(${x}) IS 1`) },
      ),
  })
}
