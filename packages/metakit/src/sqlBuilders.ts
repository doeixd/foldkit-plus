/** SQL built from lowered operands: operator forms, the safe-integer clamp, refusal screens and comparisons. */
import { Option, Result, type SchemaAST } from 'effect'
import { addOp, mulOp, subOp } from './ops/arith.js'
import { isAlwaysInteger, isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { EARLIEST_DAY, LATEST_DAY } from './ops/time.js'
import { LEFT, type Chunk } from './sqlMulScaled.js'
import * as Node from './node.js'
import { readForms } from './pathSchema.js'
import {
  type SqlDialect,
  Sql,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  isBareNull,
  isUncastValue,
  markUntyped,
  noFractionBesideInteger,
  postgresArrayType,
  sqlBool,
  type SqlContext,
  type LoweringContext,
} from './sqlPieces.js'
import { exactMatch, exactText, exactValue, sqliteCollation } from './sqlExact.js'
import { isSafeBounded, mayHoldNul, mayBeNaN } from './passes/shape.js'
import { astOperandKind, operandKind } from './passes/shapeKind.js'
import { integerArithmetic, needleKind } from './sqlShapes.js'
import {
  astMatchesDomain,
  describeOperand,
  isListNode,
  type CheckedLowerer,
  type SameKindLowerer,
} from './sqlOperandKinds.js'

export type RefusalCheck = readonly [key: string, sql: Sql]

export type RefusalChecks = ReadonlyArray<RefusalCheck>

export const combineChecks = (checks: RefusalChecks): Sql =>
  joined([...new Map(checks).values()], ' OR ')

export const nullOnRefusal = (check: Sql, body: Sql): Sql =>
  check.length === 0 || isBareNull(body)
    ? body
    : q`(CASE WHEN ${markUntyped(check)} THEN NULL ELSE ${markUntyped(body)} END)`

/**
 * Whether a number `term` computes may be `-0` where evaluation reads `0`: a
 * Postgres `DOUBLE PRECISION` keeps `-0.0`, and an integer term is held in an
 * integer column or cast to one (`docs/targets.md`); a SQLite column with no
 * declared type keeps `-0.0` whatever the Schema says of it.
 */
const mayBeNegativeZero = (dialect: SqlDialect, integer: boolean): boolean =>
  dialect === 'sqlite' || !integer

/**
 * Single emitter, for both dialects, of `-0` normalization where a value
 * leaves SQL (evaluation reads `-0` as `0`): wraps a number that may be `-0`
 * (`mayBeNegativeZero`) in `(<sql> + 0)` and refuses an unknown-kind
 * non-list expression whose destination Schema is unknown: on Postgres
 * everywhere, and on SQLite where the value is given back to the caller
 * (`leaving`, `Sql.toValue`), as a SQLite write or argument of unknown kind
 * is stored or passed as it is.
 */
export const normalizeNegativeZero = (
  dialect: SqlDialect,
  node: Node.Node,
  sql: Sql,
  options?: {
    readonly targetAst?: Option.Option<SchemaAST.AST>
    readonly context?: string
    readonly leaving?: boolean
  },
): Lowered => {
  if (isBareNull(sql) || Node.$is('Lit')(node)) return Result.succeed(sql)
  const nodeKind = operandKind(node)
  if (nodeKind === 'number') {
    return Result.succeed(mayBeNegativeZero(dialect, isAlwaysInteger(node)) ? q`(${sql} + 0)` : sql)
  }
  if (nodeKind !== 'unknown' || isListNode(node)) return Result.succeed(sql)
  if (dialect === 'sqlite' && options?.leaving !== true) return Result.succeed(sql)
  const targetAst = options?.targetAst ?? Option.none()
  if (Option.isSome(targetAst)) {
    const targetKind = astOperandKind(targetAst.value)
    if (targetKind === 'number') {
      const integer = isIntegerTerm(
        Node.Path({ segments: [], ast: targetAst, ...readForms([], targetAst) }),
      )
      return Result.succeed(mayBeNegativeZero(dialect, integer) ? q`(${sql} + 0)` : sql)
    }
    if (targetKind !== 'unknown' || astMatchesDomain(targetAst.value, 'list')) {
      return Result.succeed(sql)
    }
  }
  return unsupported(
    `${options?.context ?? 'toValue'}: "${describeOperand(node)}" has unknown kind on ${dialect === 'postgres' ? 'Postgres' : 'SQLite'}, so SQL cannot tell whether to normalize -0; provide a Schema-typed Path`,
    node,
  )
}

/**
 * Type scalar and array literal `CASE` arms on Postgres so parameter-only `CASE`
 * expressions do not default to `text` and fail against `bigint`, `float8`,
 * `boolean`, or `text[]` callers.
 */
export const typedArm = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql => {
  if (dialect !== 'postgres' || !Node.$is('Lit')(node)) return sql
  if (typeof node.value === 'boolean') return q`CAST(${sql} AS boolean)`
  if (typeof node.value === 'number') {
    return isIntegerLiteral(node) ? q`CAST(${sql} AS bigint)` : q`CAST(${sql} AS double precision)`
  }
  if (typeof node.value === 'string') return q`CAST(${sql} AS text)`
  if (Array.isArray(node.value) && isUncastValue(sql)) {
    return Option.match(postgresArrayType(node.value), {
      onNone: () => sql,
      onSome: pgType => q`CAST(${sql} AS ${pgType})`,
    })
  }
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
  isSafeBounded(node) ? sql : clampSafe(dialect, sql)

/** Screen NUL and NaN at the operations that refuse them. Node keys deduplicate shared reads. */
export const operandScreens = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  screen: { readonly nul: boolean; readonly nan: boolean },
): RefusalChecks => {
  const checks: Array<RefusalCheck> = []
  for (const [node, sql] of operands) {
    if (screen.nul && dialect === 'sqlite' && mayHoldNul(node)) {
      checks.push([`nul:${Node.termKey(node)}`, q`instr(${sql}, char(0)) > 0`])
    }
    if (screen.nan && dialect === 'postgres' && mayBeNaN(node)) {
      checks.push([`nan:${Node.termKey(node)}`, q`(${sql} = 'NaN'::float8)`])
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

/**
 * Single emitter screening a foreign call or `rows.reduce` result where it
 * enters the SQL value space (`applyForeign` refuses non-finite numbers and
 * NUL text, and normalizes `-0` to `0`):
 * - `number`: single-evaluation `NULLIF` chain rejecting `NaN`/`±Infinity` on
 *   Postgres (with `+ 0` to clear `-0.0`) and `±9e999` on SQLite.
 * - `text` on SQLite: single-evaluation `instr(..., char(0)) > 0 -> NULL`.
 */
export const screenForeignResult = (
  ctx: Pick<LoweringContext, 'dialect' | 'check'>,
  op: Node.ForeignOp,
  sql: Sql,
): Sql => {
  if (op.returns === 'number') {
    return ctx.dialect === 'postgres'
      ? q`(NULLIF(NULLIF(NULLIF(${sql}, 'NaN'::float8), 'Infinity'::float8), '-Infinity'::float8) + 0)`
      : q`NULLIF(NULLIF(${sql}, 9e999), -9e999)`
  }
  if (op.returns === 'text' && ctx.dialect === 'sqlite') {
    if (ctx.check === true) {
      return q`(CASE WHEN instr(${sql}, char(0)) > 0 THEN NULL ELSE ${sql} END)`
    }
    return q`(SELECT CASE WHEN instr("__v", char(0)) > 0 THEN NULL ELSE "__v" END FROM (SELECT ${sql} AS "__v"))`
  }
  return sql
}

export const nonFiniteScreens = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [Node.Node, Sql]>,
): RefusalChecks => {
  const checks = [...operandScreens(dialect, operands, { nul: false, nan: true })]
  const infinity = byDialect("'Infinity'::float8", '9e999')(dialect)
  for (const [node, sql] of operands) {
    if (mayBeNaN(node))
      checks.push([`infinite:${Node.termKey(node)}`, q`(${sql} IN (${infinity}, -${infinity}))`])
  }
  return checks
}

export const known = (checks: RefusalChecks = []): Option.Option<RefusalChecks> =>
  Option.some(checks)

export const refusalOf = (node: Node.Node, test: Sql): Option.Option<RefusalChecks> =>
  known([[`refusal:${Node.termKey(node)}`, test]])

export const falseIfNull = (dialect: SqlDialect, check: Sql): Sql =>
  check.length === 0 ? sqlBool(dialect, false) : q`COALESCE((${check}), ${sqlBool(dialect, false)})`

export const bare = (ctx: LoweringContext, node: Node.Node): Lowered =>
  (ctx.lowerCovered ?? ctx.lower)(node, 'value')

/**
 * Widen a Postgres numeric operand before `+`, `-`, `*`, or unary `-` so `int4`/`int8`
 * columns never overflow: `numeric` when proven all-integer, `double precision` otherwise.
 */
export const widenPostgresOperand = (dialect: SqlDialect, sql: Sql, integer: boolean): Sql =>
  dialect === 'postgres'
    ? integer
      ? q`CAST(${sql} AS numeric)`
      : q`CAST(${sql} AS double precision)`
    : sql

export const wideArithmetic = (
  dialect: SqlDialect,
  args: ReadonlyArray<Node.Node>,
  left: Sql,
  right: Sql,
  operator: string,
): Sql => {
  const integer = integerArithmetic(args)
  return q`(${widenPostgresOperand(dialect, left, integer)} ${operator} ${widenPostgresOperand(dialect, right, integer)})`
}

const arithmetic = { '+': addOp, '-': subOp, '*': mulOp } as const

const float = (value: number): string => `CAST('${value}' AS double precision)`

/**
 * `l * r` over doubles on Postgres, which raises "underflow" where a product of
 * two operands that are not zero rounds to zero; evaluation gives 0. The operands
 * are written once, into a derived table. A product of an operand of at least 1,
 * or of two of at least 2^-537, is at least the smallest subnormal and is formed
 * as it is. Otherwise both are below 1, and scaled by 2^537 they are exact and
 * their product `s` neither underflows nor overflows: the product rounds to zero
 * where `s` is at most 1/2 (2^-1075, the tie that rounds to the even zero, scaled
 * by 2^1074), and where `s` rounds to 1/2 itself Dekker's exact product (each
 * operand split at 27 bits) tells which side the exact `s` is on. Postgres folds
 * a constant in a branch whose condition is not, so a scaling that could
 * overflow sits under a `CASE` whose condition is the operand's own.
 */
const postgresProduct = (l: Sql, r: Sql): Sql => {
  const split = (x: string): readonly [high: string, low: string] => {
    const high = `(${float(2 ** 27 + 1)} * ${x} - (${float(2 ** 27 + 1)} * ${x} - ${x}))`
    return [high, `(${x} - ${high})`]
  }
  const [ah, al] = split('"__a"')
  const [bh, bl] = split('"__b"')
  const error = `((((${ah} * ${bh} - 0.5) + ${ah} * ${bl}) + ${al} * ${bh}) + ${al} * ${bl})`
  const tiny = `abs("__l") < 1 AND abs("__r") < 1 AND (abs("__l") < ${float(2 ** -537)} OR abs("__r") < ${float(2 ** -537)})`
  const scaled = (x: string) =>
    `(CASE WHEN ${tiny} THEN (CASE WHEN abs(${x}) < 1 THEN abs(${x}) * ${float(2 ** 537)} END) END)`
  return q`(SELECT CASE WHEN "__a" IS NULL THEN "__l" * "__r" WHEN "__a" * "__b" > 0.5 THEN "__l" * "__r" WHEN "__a" * "__b" < 0.5 THEN 0 WHEN ${error} > 0 THEN "__l" * "__r" ELSE 0 END FROM (SELECT "__l", "__r", ${scaled('"__l"')} AS "__a", ${scaled('"__r"')} AS "__b" FROM (SELECT CAST(${l} AS double precision) AS "__l", CAST(${r} AS double precision) AS "__r" OFFSET 0) AS "__m" OFFSET 0) AS "__m")`
}

const doubles = new Float64Array(1)
const bits = new BigUint64Array(doubles.buffer)
/** The double next to a double that is not negative: above it by 1, below by -1. */
const nextTo = (x: number, by: 1n | -1n): number => {
  doubles[0] = x
  bits[0] = bits[0]! + by
  return doubles[0]
}

/**
 * The largest double whose product with `c` rounds to zero: 0 where `|c|` is
 * above 1/2, as the smallest subnormal times it rounds up to itself. Found in
 * JavaScript, whose product is evaluation's, from an estimate within an ulp.
 */
const zeroBelow = (c: number): number => {
  const scale = Math.abs(c)
  let x = 2 ** -1074 / scale / 2
  while (x > 0 && x * scale !== 0) x = nextTo(x, -1n)
  while (nextTo(x, 1n) * scale === 0) x = nextTo(x, 1n)
  return x
}

/**
 * `l * r` over doubles on Postgres. A term that is an integer is 0 or at least
 * 1 in size, so its product with a double that is not zero is not zero, nor is
 * a literal's above 1/2; a smaller literal has a size below which the product
 * is zero, written beside it. A product of two terms takes `postgresProduct`.
 */
const postgresFloatProduct = (
  ctx: LoweringContext,
  [left, l]: readonly [Node.Node, Sql],
  [right, r]: readonly [Node.Node, Sql],
): Lowered => {
  const plain = q`(${l} * ${r})`
  if (isIntegerTerm(left) || isIntegerTerm(right)) return Result.succeed(plain)
  const literalOf = (node: Node.Node) =>
    Node.$is('Lit')(node) && typeof node.value === 'number'
      ? Option.some(node.value)
      : Option.none()
  const factor = Option.orElse(literalOf(left), () => literalOf(right))
  if (Option.isSome(factor)) {
    const below = factor.value === 0 ? 0 : zeroBelow(factor.value)
    const other = Option.isSome(literalOf(left)) ? r : l
    return Result.succeed(
      below === 0
        ? plain
        : q`(CASE WHEN abs(${other}) <= ${float(below)} THEN 0 ELSE ${plain} END)`,
    )
  }
  return ctx.check === true
    ? unsupported(
        'num.mul of two numbers that may hold a fraction, in a CHECK: Postgres raises where the product underflows, and the test for it is a subquery, which a CHECK cannot hold',
      )
    : Result.succeed(postgresProduct(l, r))
}

/**
 * `+`, `-` or `*` over doubles, widened through `widenPostgresOperand` so an
 * `int4`/`int8` column without a proven integer AST never overflows, with `-0`
 * cleared as evaluation clears it (`-0 + 0` is `0`).
 */
const floatArithmetic = (
  ctx: LoweringContext,
  operator: '+' | '-' | '*',
  left: readonly [Node.Node, Sql],
  right: readonly [Node.Node, Sql],
): Lowered => {
  const wl = widenPostgresOperand(ctx.dialect, left[1], false)
  const wr = widenPostgresOperand(ctx.dialect, right[1], false)
  return Result.map(
    operator === '*' && ctx.dialect === 'postgres'
      ? postgresFloatProduct(ctx, [left[0], wl], [right[0], wr])
      : Result.succeed(q`(${wl} ${operator} ${wr})`),
    result => q`(${result} + 0)`,
  )
}

export const writeMulScaled = (chunks: ReadonlyArray<Chunk>, left: Sql, right: Sql): Sql =>
  Sql.of(
    chunks.map(chunk => (typeof chunk === 'string' ? q`${chunk}` : chunk === LEFT ? left : right)),
  )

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
  (operator: '+' | '-' | '*'): CheckedLowerer =>
  ({ args }, ctx) => {
    const left = args[0]!
    const right = args[1]!
    if (Node.$is('Lit')(left) && Node.$is('Lit')(right)) {
      if (
        left.value === null ||
        left.value === undefined ||
        right.value === null ||
        right.value === undefined
      ) {
        return Result.succeed(q`NULL`)
      }
      return typeof left.value === 'number' && typeof right.value === 'number'
        ? literal(arithmetic[operator].evaluate([left.value, right.value]))
        : unsupported(
            `num.${operator}: non-numeric literal operand`,
            typeof left.value === 'number' ? right : left,
          )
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
        const wide = wideArithmetic(ctx.dialect, args, sl, sr, operator)
        return ctx.dialect === 'postgres'
          ? q`CAST(${clampSafe('postgres', wide)} AS bigint)`
          : clampSafe('sqlite', wide)
      })
    }
    return Result.flatMap(noFractionBesideInteger(left, right), () =>
      Result.flatMap(ctx.lower(left), l =>
        Result.flatMap(ctx.lower(right), r =>
          ctx.covered
            ? floatArithmetic(ctx, operator, [left, l], [right, r])
            : Result.map(
                floatArithmetic(
                  ctx,
                  operator,
                  [left, safeOperand(ctx.dialect, left, l)],
                  [right, safeOperand(ctx.dialect, right, r)],
                ),
                result => clampSafe(ctx.dialect, result),
              ),
        ),
      ),
    )
  }

/** A numeric ordering operator: refuses fractions beside integers and screens NaN on Postgres. */
export const numberOrder =
  (operator: string): CheckedLowerer =>
  ({ args }, ctx) =>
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
  (operator: string): CheckedLowerer =>
  ({ args }, ctx) =>
    both(args, ctx, (left, right) =>
      guardNul(
        ctx,
        [
          [args[0]!, left],
          [args[1]!, right],
        ],
        // Order needs the code-point collation between two terms too, so Postgres pins the right side always.
        ctx.dialect === 'postgres'
          ? q`(${left} ${operator} ${exactText(ctx.dialect, right)})`
          : q`(${left}${sqliteCollation(ctx.dialect)} ${operator} ${right})`,
      ),
    )

/**
 * `=`, `IS`: exact identity. A column may declare a collation that matches
 * text the expression does not (SQLite's `NOCASE`, `RTRIM`; a Postgres
 * nondeterministic collation), so the comparison is pinned to code points:
 * the term on SQLite, the bound value on Postgres (`exactValue`, beside the
 * plain test an index can serve: `exactMatch`).
 */
export const textEqual =
  (operator: (dialect: SqlDialect) => string): SameKindLowerer =>
  ({ args }, _proof, ctx) => {
    const text = needleKind(args[0]!) === 'text' || needleKind(args[1]!) === 'text'
    return Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (left, right) => {
        const compare = (l: Sql, r: Sql) =>
          q`(${l}${sqliteCollation(ctx.dialect, text)} ${operator(ctx.dialect)} ${r})`
        const cmp = exactMatch(
          compare(left, right),
          compare(exactValue(ctx.dialect, left), exactValue(ctx.dialect, right)),
        )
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
