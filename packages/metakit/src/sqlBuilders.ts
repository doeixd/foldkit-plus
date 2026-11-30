/** SQL built from lowered operands: operator forms, the safe-integer clamp, refusal screens and comparisons. */
import { Option, Result } from 'effect'
import { addOp, mulOp, subOp } from './ops/arith.js'
import { isIntegerLiteral } from './ops/integerTerm.js'
import { EARLIEST_DAY, LATEST_DAY } from './ops/time.js'
import { LEFT, type Chunk } from './sqlMulScaled.js'
import * as Node from './node.js'
import {
  type SqlDialect,
  type Sql,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  noFractionBesideInteger,
  type SqlContext,
  type SqlLowerer,
  type LoweringContext,
  type InternalLowerer,
} from './sqlPieces.js'
import { isBoundedSafe, mayHoldNul, mayBeNaN, integerArithmetic, needleKind } from './sqlShapes.js'

export type RefusalCheck = readonly [key: string, sql: Sql]

export type RefusalChecks = ReadonlyArray<RefusalCheck>

export const combineChecks = (checks: RefusalChecks): Sql =>
  joined([...new Map(checks).values()], ' OR ')

export const nullOnRefusal = (check: Sql, body: Sql): Sql =>
  check.length === 0 ? body : q`(CASE WHEN ${check} THEN NULL ELSE ${body} END)`

/**
 * Type scalar literal `CASE` arms on Postgres so parameter-only `CASE`
 * expressions do not default to `text` and fail against `bigint`, `float8`,
 * or `boolean` callers.
 */
export const typedArm = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql => {
  if (dialect !== 'postgres' || !Node.$is('Lit')(node)) return sql
  if (typeof node.value === 'boolean') return q`CAST(${sql} AS boolean)`
  if (typeof node.value === 'number') {
    return isIntegerLiteral(node) ? q`CAST(${sql} AS bigint)` : q`CAST(${sql} AS double precision)`
  }
  if (typeof node.value === 'string') return q`CAST(${sql} AS text)`
  return sql
}

export const both = (
  args: ReadonlyArray<Node.Node>,
  ctx: SqlContext,
  write: (left: Sql, right: Sql) => Sql,
): Lowered =>
  Result.flatMap(ctx.lower(args[0]!), left =>
    Result.map(ctx.lower(args[1]!), right => write(left, right)),
  )

export const one = (
  args: ReadonlyArray<Node.Node>,
  ctx: SqlContext,
  write: (inner: Sql) => Sql,
): Lowered => Result.map(ctx.lower(args[0]!), write)

const infix =
  (operator: string): SqlLowerer =>
  (args, ctx) =>
    both(args, ctx, (left, right) => q`(${left} ${operator} ${right})`)

/** An infix operator over numbers: a fraction may not meet an integer term. */
export const numeric =
  (operator: (dialect: SqlDialect) => string): SqlLowerer =>
  (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      infix(operator(ctx.dialect))(args, ctx),
    )

/** The first integer past the safe range, which no safe integer reaches: the clamp's stop. */
const PAST_SAFE = String(Number.MAX_SAFE_INTEGER + 1)

const SAFE = String(Number.MAX_SAFE_INTEGER)

export const outsideSafe = (expr: Sql): Sql => q`(${expr} NOT BETWEEN -${SAFE} AND ${SAFE})`

/**
 * Clamp a numeric expression to ±2^53 and turn those stops into NULL, writing
 * the expression once. Every finite IEEE 754 double past ±(2^53−1) is an
 * integer that evaluation refuses (`unsafe-integer`). On Postgres a NULL
 * result clamps to -2^53 (`GREATEST` ignores NULL) and becomes NULL again.
 */
const clampSafe = (dialect: SqlDialect, expr: Sql): Sql =>
  dialect === 'postgres'
    ? q`NULLIF(NULLIF(LEAST(GREATEST(${expr}, -${PAST_SAFE}), ${PAST_SAFE}), ${PAST_SAFE}), -${PAST_SAFE})`
    : q`NULLIF(NULLIF(max(min(${expr}, ${PAST_SAFE}), -${PAST_SAFE}), ${PAST_SAFE}), -${PAST_SAFE})`

export const safeOperand = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql =>
  isBoundedSafe(node) ? sql : clampSafe(dialect, sql)

/** Screen NUL and NaN at the operations that refuse them. Node keys deduplicate shared reads. */
export const operandScreens = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  screen: { readonly nul: boolean; readonly nan: boolean },
): RefusalChecks => {
  const checks: Array<RefusalCheck> = []
  for (const [node, sql] of operands) {
    if (screen.nul && dialect === 'sqlite' && mayHoldNul(node)) {
      checks.push([`nul:${Node.key(node)}`, q`instr(${sql}, char(0)) > 0`])
    }
    if (screen.nan && dialect === 'postgres' && mayBeNaN(node)) {
      checks.push([`nan:${Node.key(node)}`, q`(${sql} = 'NaN'::float8)`])
    }
  }
  return checks
}

export const guardOperands = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  body: Sql,
  screen: Parameters<typeof operandScreens>[2],
): Sql => nullOnRefusal(combineChecks(operandScreens(dialect, operands, screen)), body)

export const nonFiniteScreens = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [Node.Node, Sql]>,
): RefusalChecks => {
  const checks = [...operandScreens(dialect, operands, { nul: false, nan: true })]
  const infinity = byDialect("'Infinity'::float8", '9e999')(dialect)
  for (const [node, sql] of operands) {
    if (mayBeNaN(node))
      checks.push([`infinite:${Node.key(node)}`, q`(${sql} IN (${infinity}, -${infinity}))`])
  }
  return checks
}

export const known = (checks: RefusalChecks = []): Option.Option<RefusalChecks> =>
  Option.some(checks)

export const refusalOf = (node: Node.Node, test: Sql): Option.Option<RefusalChecks> =>
  known([[`refusal:${Node.key(node)}`, test]])

export const falseIfNull = (check: Sql): Sql =>
  check.length === 0 ? q`FALSE` : q`COALESCE((${check}), FALSE)`

export const bare = (ctx: LoweringContext, node: Node.Node): Lowered =>
  (ctx.lowerCovered ?? ctx.lower)(node, 'value')

export const wideArithmetic = (
  dialect: SqlDialect,
  args: ReadonlyArray<Node.Node>,
  left: Sql,
  right: Sql,
  operator: string,
): Sql =>
  dialect === 'postgres' && integerArithmetic(args)
    ? q`(CAST(${left} AS numeric) ${operator} ${right})`
    : q`(${left} ${operator} ${right})`

const arithmetic = { '+': addOp, '-': subOp, '*': mulOp } as const

export const writeMulScaled = (chunks: ReadonlyArray<Chunk>, left: Sql, right: Sql): Sql =>
  chunks.flatMap(chunk => (typeof chunk === 'string' ? q`${chunk}` : chunk === LEFT ? left : right))

/**
 * `+`, `-` or `*` as evaluation gives it: NULL where a row-dependent operand
 * or result leaves ±(2^53−1). When every operand is an integer term or integer
 * literal (at least one a term), Postgres forms the result as `numeric` so
 * `int4`/`int8` arithmetic cannot raise on overflow, then casts back to
 * `bigint`. Non-integer terms (`Schema.Finite`, etc.) stay in their own type
 * and clamp both unbounded operands and the result to NULL past ±(2^53−1),
 * while refusing a fraction literal beside an integer column.
 * Arithmetic over two number literals is folded as evaluation does it, and a
 * result evaluation refuses is refused before SQL is written.
 */
export const exact =
  (operator: '+' | '-' | '*'): InternalLowerer =>
  (args, ctx) => {
    const left = args[0]!
    const right = args[1]!
    if (Node.$is('Lit')(left) && Node.$is('Lit')(right)) {
      return typeof left.value === 'number' && typeof right.value === 'number'
        ? literal(arithmetic[operator].evaluate([left.value, right.value]))
        : numeric(() => operator)(args, ctx)
    }
    const integers = integerArithmetic(args)
    if (integers) {
      return both(args, ctx, (l, r) => {
        if (ctx.covered) {
          const wide = wideArithmetic(ctx.dialect, args, l, r, operator)
          return ctx.dialect === 'postgres' ? q`CAST(${wide} AS bigint)` : wide
        }
        const sl = safeOperand(ctx.dialect, left, l)
        const sr = safeOperand(ctx.dialect, right, r)
        return ctx.dialect === 'postgres'
          ? q`CAST(${clampSafe('postgres', q`(CAST(${sl} AS numeric) ${operator} ${sr})`)} AS bigint)`
          : clampSafe('sqlite', q`(${sl} ${operator} ${sr})`)
      })
    }
    return Result.flatMap(noFractionBesideInteger(left, right), () =>
      both(args, ctx, (l, r) =>
        ctx.covered
          ? q`(${l} ${operator} ${r})`
          : clampSafe(
              ctx.dialect,
              q`(${safeOperand(ctx.dialect, left, l)} ${operator} ${safeOperand(ctx.dialect, right, r)})`,
            ),
      ),
    )
  }

/** A numeric ordering operator: refuses fractions beside integers and screens NaN on Postgres. */
export const numberOrder =
  (operator: string): InternalLowerer =>
  (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (left, right) =>
        ctx.covered
          ? q`(${left} ${operator} ${right})`
          : guardOperands(
              ctx.dialect,
              [
                [args[0]!, left],
                [args[1]!, right],
              ],
              q`(${left} ${operator} ${right})`,
              { nul: false, nan: true },
            ),
      ),
    )

export const byDialect =
  <A>(postgres: A, sqlite: A) =>
  (dialect: SqlDialect): A =>
    dialect === 'postgres' ? postgres : sqlite

/** Screen NUL characters on SQLite for text operations evaluation refuses on NUL. */
export const guardNul = (
  ctx: LoweringContext,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  body: Sql,
): Sql =>
  ctx.covered ? body : guardOperands(ctx.dialect, operands, body, { nul: true, nan: false })

/** Text compared by code point: SQLite's default `BINARY`, Postgres's `C` collation, with NUL screened on SQLite. */
export const textOrder =
  (operator: string): InternalLowerer =>
  (args, ctx) =>
    both(args, ctx, (left, right) =>
      guardNul(
        ctx,
        [
          [args[0]!, left],
          [args[1]!, right],
        ],
        ctx.dialect === 'postgres'
          ? q`(${left} ${operator} ${right} COLLATE "C")`
          : q`(${left} COLLATE BINARY ${operator} ${right})`,
      ),
    )

/**
 * `=`, `IS`: exact identity. A SQLite column may declare a collation that
 * matches text the expression does not (`NOCASE`, `RTRIM`), so its side is
 * pinned to `BINARY`; Postgres compares text exactly unless the database
 * declares a nondeterministic collation, which is its own choice.
 */
export const textEqual =
  (operator: (dialect: SqlDialect) => string): InternalLowerer =>
  (args, ctx) => {
    const text = needleKind(args[0]!) === 'text' || needleKind(args[1]!) === 'text'
    return Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (left, right) => {
        const cmp =
          text && ctx.dialect === 'sqlite'
            ? q`(${left} COLLATE BINARY ${operator(ctx.dialect)} ${right})`
            : q`(${left} ${operator(ctx.dialect)} ${right})`
        return ctx.covered
          ? cmp
          : guardOperands(
              ctx.dialect,
              [
                [args[0]!, left],
                [args[1]!, right],
              ],
              cmp,
              { nul: true, nan: true },
            )
      }),
    )
  }

/** A list a transition writes is held in the state, never in a column SQL writes. */
export const listWrite = (id: Node.CoreOpId): Lowered =>
  unsupported(`${id}: a list held in a column is not written by SQL`)

/**
 * The length of a list, null for a null one. A Postgres list is an array, whose
 * first dimension is the list (`cardinality` counts every cell of a nested one,
 * and `array_length` gives null for an empty one); a SQLite list is JSON text.
 */
export const arrayLength = (dialect: SqlDialect, list: Sql): Sql =>
  dialect === 'postgres'
    ? q`(CASE WHEN (${list}) IS NULL THEN NULL ELSE COALESCE(array_length(${list}, 1), 0) END)`
    : q`json_array_length(${list})`

/** `value` where `holds` is true, and NULL elsewhere. */
const onlyWhere = (holds: Sql, value: Sql): Sql => q`(CASE WHEN ${holds} THEN ${value} END)`

/** Whether a day is one of the calendar evaluation holds days to (`ops/time.ts`). */
const inCalendar = (day: Sql): Sql =>
  q`((${day}) BETWEEN ${String(EARLIEST_DAY)} AND ${String(LATEST_DAY)})`

/**
 * `time.startOfMonth` of a day, NULL where the day is null or outside the
 * calendar, which evaluation refuses. The start of a month of the calendar is in it.
 */
export const startOfMonthSql = (dialect: SqlDialect, d: Sql): Sql => {
  const day = onlyWhere(inCalendar(d), d)
  return dialect === 'postgres'
    ? q`(date_trunc('month', DATE '1970-01-01' + (${day})::integer)::date - DATE '1970-01-01')`
    : q`CAST(round(julianday(date('1970-01-01', (${day}) || ' days', 'start of month')) - 2440587.5) AS INTEGER)`
}

/**
 * `time.addMonths` of a day and a count, NULL where either is null, or where the
 * day or the month it reaches is outside the calendar, which evaluation refuses.
 * Both are held to the calendar before any date is formed from them: Postgres
 * raises on a count past `integer` and on a timestamp before 4714 BC, and SQLite
 * reads no year past 9999 or before 0. SQLite's month end of 9999-12 is written
 * out, as `+1 month` from it leaves the years it reads.
 */
export const addMonthsSql = (dialect: SqlDialect, d: Sql, n: Sql): Sql => {
  const day = onlyWhere(inCalendar(d), d)
  const date =
    dialect === 'postgres'
      ? q`(DATE '1970-01-01' + (${day})::integer)`
      : q`date('1970-01-01', (${day}) || ' days')`
  // The month the day is in, counted from 0000-01, as `ops/time.ts` counts it.
  const month =
    dialect === 'postgres'
      ? q`(EXTRACT(YEAR FROM ${date}) * 12 + EXTRACT(MONTH FROM ${date}) - 1)`
      : q`(CAST(strftime('%Y', ${date}) AS INTEGER) * 12 + CAST(strftime('%m', ${date}) AS INTEGER) - 1)`
  // 0001-01 is month 12 and 9999-12 is month 119999.
  const count = onlyWhere(q`((${month} + (${n})) BETWEEN 12 AND 119999)`, n)
  if (dialect === 'postgres') {
    return q`((${date} + make_interval(months => (${count})::integer))::date - DATE '1970-01-01')`
  }
  const targetStart = q`date(${date}, 'start of month', (${count}) || ' months')`
  const sameDom = q`date(${targetStart}, (CAST(strftime('%d', ${date}) AS INTEGER) - 1) || ' days')`
  const monthEnd = q`(CASE WHEN strftime('%Y-%m', ${targetStart}) = '9999-12' THEN '9999-12-31' ELSE date(${targetStart}, '+1 month', '-1 day') END)`
  return q`CAST(round(julianday(min(${sameDom}, ${monthEnd})) - 2440587.5) AS INTEGER)`
}
