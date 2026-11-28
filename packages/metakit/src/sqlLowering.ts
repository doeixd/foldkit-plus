/**
 * The one lowering of expressions to SQL, shared by `@doeixd/metakit/sql` (text and
 * parameters) and `@doeixd/metakit/drizzle` (Drizzle `SQL`).
 *
 * It produces pieces (text, a value to bind, a column read) in the order they
 * are written, so a term written twice binds its values twice and a
 * placeholder can never part from its parameter. A reader renders the pieces
 * with its own column and bind strategy.
 */
import { Data, Option, Result, SchemaAST } from 'effect'
import { isFraction, isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { isFiniteNumber, isSafeRead, isText, maxAbsOfAst, present } from './ops/kind.js'
import * as Node from './node.js'
import { isShift } from './ops/mulScaled.js'
import { isOnZero, isRoundingMode } from './ops/divRem.js'
import * as Path from './path.js'
import { mulScaledChunks, LEFT } from './sqlMulScaled.js'

export type SqlDialect = 'postgres' | 'sqlite'

export class SqlUnsupportedError extends Data.TaggedError('SqlUnsupportedError')<{
  readonly reason: string
}> {}

/** One piece of lowered SQL. */
export type SqlPiece = Data.TaggedEnum<{
  Text: { readonly text: string }
  /** A value the reader binds as a parameter or inlines; never null. */
  Value: { readonly value: unknown }
  /** A column, by its path under the row. */
  Column: { readonly segments: ReadonlyArray<string> }
  /** A call of a foreign operation over its lowered arguments, which the renderer's own table writes. */
  Foreign: { readonly op: Node.ForeignOp; readonly args: ReadonlyArray<ReadonlyArray<SqlPiece>> }
  /** A column of the related row a `Rows` body reads, by its path under the row. */
  Each: { readonly segments: ReadonlyArray<string> }
  /**
   * A question asked of the rows pointing through `relation` at the row (at
   * `of` under it: none is the row itself), which the renderer writes as a
   * correlated subquery from its own table of relations.
   */
  Rows: {
    readonly fold: RelatedFold
    readonly relation: string
    readonly of: ReadonlyArray<string>
    readonly where: Option.Option<ReadonlyArray<SqlPiece>>
    readonly value: Option.Option<ReadonlyArray<SqlPiece>>
    readonly op?: Node.ForeignOp | undefined
  }
}>

/** The folds SQL asks of related rows: the others answer in an order, or with a list. */
export type RelatedFold = Extract<
  Node.RowsFold,
  'any' | 'every' | 'count' | 'sum' | 'min' | 'max' | 'reduce'
>

const relatedFolds: ReadonlySet<string> = new Set<RelatedFold>([
  'any',
  'every',
  'count',
  'sum',
  'min',
  'max',
  'reduce',
])

const isRelatedFold = (fold: Node.RowsFold): fold is RelatedFold => relatedFolds.has(fold)

export const SqlPiece = Data.taggedEnum<SqlPiece>()

/** Lowered SQL: its pieces in the order they are written. */
export type Sql = ReadonlyArray<SqlPiece>

type Lowered = Result.Result<Sql, SqlUnsupportedError>

const unsupported = (reason: string): Result.Result<never, SqlUnsupportedError> =>
  Result.fail(new SqlUnsupportedError({ reason }))

/** Lowered SQL from a template whose holes are lowered SQL or plain text. */
const q = (strings: TemplateStringsArray, ...holes: ReadonlyArray<Sql | string>): Sql => {
  const out: Array<SqlPiece> = []
  strings.forEach((text, index) => {
    if (text !== '') out.push(SqlPiece.Text({ text }))
    const hole = holes[index]
    if (typeof hole === 'string') out.push(SqlPiece.Text({ text: hole }))
    else if (hole !== undefined) out.push(...hole)
  })
  return out
}

const joined = (parts: ReadonlyArray<Sql>, separator: string): Sql =>
  parts.flatMap((part, index) => (index === 0 ? part : [...q`${separator}`, ...part]))

/**
 * A constant. Postgres refuses a NUL in text, and neither dialect stores NaN
 * or an infinity as JavaScript compares them, nor a number past ±(2^53−1) as
 * a double holds it, so those are refused here, for a bound parameter as for
 * an inlined literal.
 */
export const literal = (value: unknown): Lowered => {
  if (value === null || value === undefined) return Result.succeed(q`NULL`)
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return unsupported(`non-finite number literal: ${value}`)
  }
  if (typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    return unsupported(`number literal past ±(2^53−1): ${value}`)
  }
  if (typeof value === 'string' && value.includes('\u0000')) {
    return unsupported('text literal holds a NUL character')
  }
  return Result.succeed([SqlPiece.Value({ value: Object.is(value, -0) ? 0 : value })])
}

/**
 * Refuse a fraction beside an integer term. Postgres types a parameter by the
 * column it meets, so `"n" + $1` with 0.5 is an error there and a number in
 * SQLite; a conversion would have to name a rounding, and none is declared.
 */
const fractionBesideInteger = (): Result.Result<never, SqlUnsupportedError> =>
  unsupported(
    'a fraction beside an integer column: declare the column a non-integer number, or scale the constant to an integer',
  )

const noFractionBesideInteger = (
  left: Node.Node,
  right: Node.Node,
): Result.Result<void, SqlUnsupportedError> => {
  const mixed = (term: Node.Node, other: Node.Node) =>
    isIntegerTerm(term) && Node.$is('Lit')(other) && isFraction(other.value)
  return mixed(left, right) || mixed(right, left)
    ? fractionBesideInteger()
    : Result.succeed(undefined)
}

export interface SqlContext {
  readonly dialect: SqlDialect
  readonly lower: (node: Node.Node) => Lowered
}

export type SqlLowerer = (args: ReadonlyArray<Node.Node>, ctx: SqlContext) => Lowered

const both = (
  args: ReadonlyArray<Node.Node>,
  ctx: SqlContext,
  write: (left: Sql, right: Sql) => Sql,
): Lowered =>
  Result.flatMap(ctx.lower(args[0]!), left =>
    Result.map(ctx.lower(args[1]!), right => write(left, right)),
  )

const one = (
  args: ReadonlyArray<Node.Node>,
  ctx: SqlContext,
  write: (inner: Sql) => Sql,
): Lowered => Result.map(ctx.lower(args[0]!), write)

const infix =
  (operator: string): SqlLowerer =>
  (args, ctx) =>
    both(args, ctx, (left, right) => q`(${left} ${operator} ${right})`)

/** An infix operator over numbers: a fraction may not meet an integer term. */
const numeric =
  (operator: (dialect: SqlDialect) => string): SqlLowerer =>
  (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      infix(operator(ctx.dialect))(args, ctx),
    )

/** The first integer past the safe range, which no safe integer reaches: the clamp's stop. */
const PAST_SAFE = String(Number.MAX_SAFE_INTEGER + 1)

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

const clampedOps: ReadonlySet<string> = new Set<Node.CoreOpId>([
  'num.add',
  'num.sub',
  'num.mul',
  'time.addDays',
  'time.daysBetween',
])

/**
 * Whether `node` is already proven within ±(2^53−1) (or null): a literal
 * (screened by `literal`), a safe-integer path (`Schema.Int`, `Money`,
 * `Decimal`), a bounded numeric path, or an already-clamped arithmetic call.
 */
const isBoundedSafe = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) ||
  isSafeRead(node) ||
  (Node.$is('Path')(node) &&
    Option.exists(node.ast, ast =>
      Option.exists(maxAbsOfAst(ast), bound => bound <= Number.MAX_SAFE_INTEGER),
    )) ||
  (Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    (node.op.id === 'num.mulScaled' ||
      node.op.id === 'num.neg' ||
      (clampedOps.has(node.op.id) && !node.args.every(Node.$is('Lit')))))

const safeOperand = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql =>
  isBoundedSafe(node) ? sql : clampSafe(dialect, sql)

/** Whether `node` can evaluate to text holding a NUL character on SQLite. */
const mayHoldNul = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) =>
      Option.exists(ast, value =>
        present(value).some(
          member =>
            (SchemaAST.isString(member) && !isText(member)) ||
            (SchemaAST.isLiteral(member) &&
              typeof member.literal === 'string' &&
              member.literal.includes('\u0000')),
        ),
      ),
    Call: ({ op, args }) =>
      (op.returns === 'text' || op.returns === 'operand') && args.some(mayHoldNul),
    If: ({ then, otherwise }) => mayHoldNul(then) || mayHoldNul(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayHoldNul(branch)) || Option.exists(otherwise, mayHoldNul),
    Opaque: () => false,
    Rows: ({ fold, value }) =>
      (fold === 'min' || fold === 'max') && Option.exists(value, mayHoldNul),
  })

/** Whether `node` can evaluate to NaN on Postgres. */
const mayBeNaN = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ ast }) =>
      Option.exists(ast, value =>
        present(value).some(member => SchemaAST.isNumber(member) && !isFiniteNumber(member)),
      ),
    Call: ({ op, args }) => !Node.isForeign(op) && op.returns === 'operand' && args.some(mayBeNaN),
    If: ({ then, otherwise }) => mayBeNaN(then) || mayBeNaN(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, branch]) => mayBeNaN(branch)) || Option.exists(otherwise, mayBeNaN),
    Opaque: () => false,
    Rows: ({ fold, value }) =>
      (fold === 'sum' || fold === 'min' || fold === 'max') && Option.exists(value, mayBeNaN),
  })

/**
 * Guard `body` with `NULL` where an operand holds a value evaluation refuses:
 * NUL text on SQLite or NaN on Postgres. Identical operands are deduplicated
 * by node key so a column compared with itself is checked once.
 */
const guardOperands = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  body: Sql,
  screen: { readonly nul: boolean; readonly nan: boolean },
): Sql => {
  const seen = new Set<string>()
  const checks: Array<Sql> = []
  for (const [node, sql] of operands) {
    const k = Node.key(node)
    if (seen.has(k)) continue
    seen.add(k)
    if (screen.nul && dialect === 'sqlite' && mayHoldNul(node)) {
      checks.push(q`instr(${sql}, char(0)) > 0`)
    }
    if (screen.nan && dialect === 'postgres' && mayBeNaN(node)) {
      checks.push(q`(${sql} = 'NaN'::float8)`)
    }
  }
  return checks.length === 0
    ? body
    : q`(CASE WHEN ${joined(checks, ' OR ')} THEN NULL ELSE ${body} END)`
}

/**
 * `+`, `-` or `*` as evaluation gives it: NULL where a row-dependent operand
 * or result leaves ±(2^53−1). When every operand is an integer term or integer
 * literal (at least one a term), Postgres forms the result as `numeric` so
 * `int4`/`int8` arithmetic cannot raise on overflow, then casts back to
 * `bigint`. Non-integer terms (`Schema.Finite`, etc.) stay in their own type
 * and clamp both unbounded operands and the result to NULL past ±(2^53−1),
 * while refusing a fraction literal beside an integer column.
 * Literal-only arithmetic is folded and refused before SQL is written.
 */
const exact =
  (operator: '+' | '-' | '*'): SqlLowerer =>
  (args, ctx) => {
    const left = args[0]!
    const right = args[1]!
    if (Node.$is('Lit')(left) && Node.$is('Lit')(right)) {
      return numeric(() => operator)(args, ctx)
    }
    const integers = [left, right].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))
    if (integers) {
      return both(args, ctx, (l, r) => {
        const sl = safeOperand(ctx.dialect, left, l)
        const sr = safeOperand(ctx.dialect, right, r)
        return ctx.dialect === 'postgres'
          ? q`CAST(${clampSafe('postgres', q`(CAST(${sl} AS numeric) ${operator} ${sr})`)} AS bigint)`
          : clampSafe('sqlite', q`(${sl} ${operator} ${sr})`)
      })
    }
    return Result.flatMap(noFractionBesideInteger(left, right), () =>
      both(args, ctx, (l, r) =>
        clampSafe(
          ctx.dialect,
          q`(${safeOperand(ctx.dialect, left, l)} ${operator} ${safeOperand(ctx.dialect, right, r)})`,
        ),
      ),
    )
  }

/** A numeric ordering operator: refuses fractions beside integers and screens NaN on Postgres. */
const numberOrder =
  (operator: string): SqlLowerer =>
  (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (left, right) =>
        guardOperands(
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

const byDialect =
  <A>(postgres: A, sqlite: A) =>
  (dialect: SqlDialect): A =>
    dialect === 'postgres' ? postgres : sqlite

/** Text compared by code point: SQLite's default `BINARY`, Postgres's `C` collation. */
const textOrder =
  (operator: string): SqlLowerer =>
  (args, ctx) =>
    both(args, ctx, (left, right) =>
      ctx.dialect === 'postgres'
        ? q`(${left} ${operator} ${right} COLLATE "C")`
        : q`(${left} COLLATE BINARY ${operator} ${right})`,
    )

/**
 * `=`, `IS`: exact identity. A SQLite column may declare a collation that
 * matches text the expression does not (`NOCASE`, `RTRIM`), so its side is
 * pinned to `BINARY`; Postgres compares text exactly unless the database
 * declares a nondeterministic collation, which is its own choice.
 */
const textEqual =
  (operator: (dialect: SqlDialect) => string): SqlLowerer =>
  (args, ctx) => {
    const text = needleKind(args[0]!) === 'text' || needleKind(args[1]!) === 'text'
    return Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (left, right) => {
        const cmp =
          text && ctx.dialect === 'sqlite'
            ? q`(${left} COLLATE BINARY ${operator(ctx.dialect)} ${right})`
            : q`(${left} ${operator(ctx.dialect)} ${right})`
        return guardOperands(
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

/** A list a transition writes is held in the state, never in a column this phase writes. */
const listWrite = (id: Node.CoreOpId): Lowered =>
  unsupported(`${id}: a list held in a column is not written by SQL`)

/** An array is a Postgres array or SQLite JSON text; both give null for a null one. */
const arrayLength = byDialect('cardinality', 'json_array_length')

type NeedleKind = 'boolean' | 'number' | 'text' | 'unknown'

const needleKind = (node: Node.Node): NeedleKind =>
  Node.$match(node, {
    Lit: ({ value }): NeedleKind =>
      typeof value === 'boolean'
        ? 'boolean'
        : typeof value === 'number'
          ? 'number'
          : typeof value === 'string'
            ? 'text'
            : 'unknown',
    Path: ({ ast }): NeedleKind => {
      if (Option.isNone(ast)) return 'unknown'
      const members = present(ast.value)
      if (members.length === 0) return 'unknown'
      if (members.every(SchemaAST.isBoolean)) return 'boolean'
      if (members.every(SchemaAST.isNumber)) return 'number'
      if (members.every(SchemaAST.isString)) return 'text'
      return 'unknown'
    },
    Call: ({ op }): NeedleKind =>
      op.returns === 'boolean'
        ? 'boolean'
        : op.returns === 'number'
          ? 'number'
          : op.returns === 'text'
            ? 'text'
            : 'unknown',
    If: ({ then }): NeedleKind => needleKind(then),
    Match: ({ cases }): NeedleKind => (cases.length > 0 ? needleKind(cases[0]![1]) : 'unknown'),
    Opaque: (): NeedleKind => 'unknown',
    Rows: ({ fold }): NeedleKind =>
      fold === 'any' || fold === 'every'
        ? 'boolean'
        : fold === 'count' || fold === 'sum' || fold === 'min' || fold === 'max'
          ? 'number'
          : 'unknown',
  })

/** The lowering of every primitive: a new one fails to compile until it has a row here. */
export const sqlOps: Readonly<Record<Node.CoreOpId, SqlLowerer>> = {
  'bool.and': infix('AND'),
  'bool.or': infix('OR'),
  'bool.not': (args, ctx) => one(args, ctx, inner => q`(NOT ${inner})`),
  'eq.is': textEqual(byDialect('IS NOT DISTINCT FROM', 'IS')),
  'eq.isNot': textEqual(byDialect('IS DISTINCT FROM', 'IS NOT')),
  'eq.in': (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.in requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    return Result.flatMap(ctx.lower(args[0]!), needle => {
      const target =
        ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
          ? q`${needle} COLLATE BINARY`
          : needle
      const present = candidates.filter(item => item !== null && item !== undefined)
      if (isIntegerTerm(args[0]!) && present.some(isFraction)) return fractionBesideInteger()
      const items: Array<Sql> = []
      for (const item of present) {
        const lowered = literal(item)
        if (Result.isFailure(lowered)) return lowered
        items.push(lowered.success)
      }
      // Unlike `eq.among`, membership refuses NUL text and NaN even among no candidate.
      const guarded = (body: Sql) =>
        Result.succeed(
          guardOperands(ctx.dialect, [[args[0]!, needle]], body, { nul: true, nan: true }),
        )
      if (candidates.length === 0) return guarded(q`FALSE`)
      if (items.length === 0) return guarded(q`(${target} IS NULL)`)
      const among = q`(${target} IN (${joined(items, ', ')}))`
      // `IN` is unknown of a null needle; membership answers false, so `NOT` of it holds.
      return guarded(
        present.length < candidates.length
          ? q`(${among} OR (${target} IS NULL))`
          : q`((${target} IS NOT NULL) AND ${among})`,
      )
    })
  },
  'eq.equals': textEqual(() => '='),
  'eq.among': (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.among requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    return Result.flatMap(ctx.lower(args[0]!), needle => {
      const target =
        ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
          ? q`${needle} COLLATE BINARY`
          : needle
      if (isIntegerTerm(args[0]!) && candidates.some(isFraction)) return fractionBesideInteger()
      const items: Array<Sql> = []
      for (const item of candidates) {
        const lowered = literal(item)
        if (Result.isFailure(lowered)) return lowered
        items.push(lowered.success)
      }
      // No candidate is false whatever the value, as SQLite answers `x IN ()` and Drizzle writes an empty `inArray`.
      if (items.length === 0) return Result.succeed(q`FALSE`)
      return Result.succeed(
        guardOperands(
          ctx.dialect,
          [[args[0]!, needle]],
          q`(${target} IN (${joined(items, ', ')}))`,
          { nul: true, nan: true },
        ),
      )
    })
  },
  'null.isNull': (args, ctx) => one(args, ctx, inner => q`(${inner} IS NULL)`),
  'null.coalesce': (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      both(args, ctx, (value, fallback) => q`COALESCE(${value}, ${fallback})`),
    ),
  // Postgres's `C` collation lowers/uppers A to Z alone, as SQLite's `lower`/`upper` do.
  'str.lowerAscii': (args, ctx) =>
    one(args, ctx, s => (ctx.dialect === 'postgres' ? q`lower(${s} COLLATE "C")` : q`lower(${s})`)),
  'str.upperAscii': (args, ctx) =>
    one(args, ctx, s => (ctx.dialect === 'postgres' ? q`upper(${s} COLLATE "C")` : q`upper(${s})`)),
  'str.trim': (args, ctx) =>
    one(args, ctx, s =>
      ctx.dialect === 'postgres'
        ? q`btrim(${s}, chr(32) || chr(9) || chr(10) || chr(13))`
        : q`trim(${s}, char(32, 9, 10, 13))`,
    ),
  'str.concat': (args, ctx) => both(args, ctx, (a, b) => q`(${a} || ${b})`),
  'str.lt': textOrder('<'),
  'str.lte': textOrder('<='),
  'str.gt': textOrder('>'),
  'str.gte': textOrder('>='),
  'ord.lt': numberOrder('<'),
  'ord.lte': numberOrder('<='),
  'ord.gt': numberOrder('>'),
  'ord.gte': numberOrder('>='),
  'num.add': exact('+'),
  'num.sub': exact('-'),
  'num.mul': exact('*'),
  // Postgres negates an `int4` in int4 arithmetic before any later cast, and raises on -2147483648.
  'num.neg': (args, ctx) =>
    ctx.dialect === 'postgres' && isIntegerTerm(args[0]!)
      ? one(
          args,
          ctx,
          inner =>
            q`(CAST((- CAST(${safeOperand(ctx.dialect, args[0]!, inner)} AS numeric)) AS bigint))`,
        )
      : one(args, ctx, inner => q`(- ${safeOperand(ctx.dialect, args[0]!, inner)})`),
  'num.mulScaled': (args, ctx) => {
    const shift = args[2]
    if (!Node.$is('Lit')(shift) || !isShift(shift.value)) {
      return unsupported('num.mulScaled: the shift is not a literal number of places')
    }
    const places = shift.value
    if (![args[0]!, args[1]!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.mulScaled needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    return both(args, ctx, (left, right) =>
      mulScaledChunks(ctx.dialect, places).flatMap(chunk =>
        typeof chunk === 'string' ? q`${chunk}` : chunk === LEFT ? left : right,
      ),
    )
  },
  'num.div': (args, ctx) => {
    const [nNode, dNode, modeNode, onZeroNode] = args
    if (!Node.$is('Lit')(modeNode) || !isRoundingMode(modeNode.value)) {
      return unsupported('num.div: rounding mode is not a literal')
    }
    if (!Node.$is('Lit')(onZeroNode) || !isOnZero(onZeroNode.value)) {
      return unsupported('num.div: onZero policy is not a literal')
    }
    if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.div needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    const mode = modeNode.value
    const onZero = onZeroNode.value
    const literalDivisor =
      Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
        ? dNode.value
        : undefined
    if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
      return unsupported('num.div with a non-literal divisor requires { onZero: "null" } in SQL')
    }
    return both([nNode!, dNode!], ctx, (rawN, rawD) => {
      const wideN = ctx.dialect === 'postgres' ? q`CAST(${rawN} AS bigint)` : rawN
      const wideD = ctx.dialect === 'postgres' ? q`CAST(${rawD} AS bigint)` : rawD
      const n =
        literalDivisor !== undefined && literalDivisor > 0
          ? wideN
          : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideN}) ELSE ${wideN} END)`
      const d =
        literalDivisor !== undefined && literalDivisor > 0
          ? wideD
          : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideD}) ELSE ${wideD} END)`
      const r = q`(((${n} % ${d}) + ${d}) % ${d})`
      const qFloor = q`((${n} - ${r}) / ${d})`
      const body =
        mode === 'floor'
          ? qFloor
          : mode === 'ceiling'
            ? q`(${qFloor} + (CASE WHEN ${r} = 0 THEN 0 ELSE 1 END))`
            : mode === 'toward-zero'
              ? q`((${n} - (${n} % ${d})) / ${d})`
              : mode === 'half-even'
                ? q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND (${qFloor} % 2) != 0 THEN 1 ELSE 0 END))`
                : q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND ${n} >= 0 THEN 1 ELSE 0 END))`
      if (literalDivisor !== undefined && literalDivisor !== 0) return body
      return q`(CASE WHEN ${wideD} = 0 THEN NULL ELSE ${body} END)`
    })
  },
  'num.rem': (args, ctx) => {
    const [nNode, dNode, onZeroNode] = args
    const onZero =
      Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value) ? onZeroNode.value : 'refuse'
    if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.rem needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    const literalDivisor =
      Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
        ? dNode.value
        : undefined
    if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
      return unsupported('num.rem with a non-literal divisor requires { onZero: "null" } in SQL')
    }
    return both([nNode!, dNode!], ctx, (left, right) =>
      literalDivisor !== undefined && literalDivisor !== 0
        ? q`(${left} % ${right})`
        : q`(CASE WHEN ${right} = 0 THEN NULL ELSE (${left} % ${right}) END)`,
    )
  },
  'time.addDays': exact('+'),
  'time.daysBetween': exact('-'),
  'time.startOfMonth': (args, ctx) =>
    one(args, ctx, d =>
      ctx.dialect === 'postgres'
        ? q`(date_trunc('month', DATE '1970-01-01' + (${d})::integer)::date - DATE '1970-01-01')`
        : q`CAST(round(julianday(date('1970-01-01', (${d}) || ' days', 'start of month')) - 2440587.5) AS INTEGER)`,
    ),
  // Valid over CalendarDay range 0001-01-01..9999-12-31 (-719162..2932896); SQLite guards 9999-12 month-end overflow.
  'time.addMonths': (args, ctx) =>
    both(args, ctx, (d, n) => {
      if (ctx.dialect === 'postgres') {
        return q`(((DATE '1970-01-01' + (${d})::integer) + make_interval(months => (${n})::integer))::date - DATE '1970-01-01')`
      }
      const targetStart = q`date(date('1970-01-01', (${d}) || ' days'), 'start of month', (${n}) || ' months')`
      const sameDom = q`date(${targetStart}, (CAST(strftime('%d', date('1970-01-01', (${d}) || ' days')) AS INTEGER) - 1) || ' days')`
      const monthEnd = q`(CASE WHEN strftime('%Y-%m', ${targetStart}) = '9999-12' THEN '9999-12-31' ELSE date(${targetStart}, '+1 month', '-1 day') END)`
      return q`CAST(round(julianday(min(${sameDom}, ${monthEnd})) - 2440587.5) AS INTEGER)`
    }),
  'time.overlaps': (args, ctx) => {
    const [s1, e1, s2, e2] = args
    if (s1 === undefined || e1 === undefined || s2 === undefined || e2 === undefined) {
      return unsupported('time.overlaps takes 4 arguments')
    }
    if (args.some(arg => Node.$is('Lit')(arg) && (arg.value === null || arg.value === undefined))) {
      return Result.succeed(q`NULL`)
    }
    return Result.flatMap(ctx.lower(s1), a =>
      Result.flatMap(ctx.lower(e1), b =>
        Result.flatMap(ctx.lower(s2), c =>
          Result.map(ctx.lower(e2), d => {
            // Skip `IS NULL` on non-null literals so Postgres never sees an untyped `($n) IS NULL`.
            const checks = (
              [
                [s1, a],
                [e1, b],
                [s2, c],
                [e2, d],
              ] as const
            )
              .filter(([node]) => !Node.$is('Lit')(node))
              .map(([, sql]) => q`(${sql}) IS NULL`)
            const cmp = q`((${a}) < (${d}) AND (${c}) < (${b}))`
            return checks.length === 0
              ? cmp
              : q`(CASE WHEN ${joined(checks, ' OR ')} THEN NULL ELSE ${cmp} END)`
          }),
        ),
      ),
    )
  },
  'str.len': (args, ctx) =>
    one(args, ctx, s => q`${byDialect('char_length', 'length')(ctx.dialect)}(${s})`),
  'str.startsWith': (args, ctx) =>
    both(args, ctx, (s, prefix) =>
      ctx.dialect === 'postgres'
        ? q`(LEFT(${s}, char_length(${prefix})) = ${prefix})`
        : q`(substr(${s}, 1, length(${prefix})) COLLATE BINARY = ${prefix})`,
    ),
  'str.endsWith': (args, ctx) =>
    both(args, ctx, (s, suffix) =>
      ctx.dialect === 'postgres'
        ? q`(RIGHT(${s}, char_length(${suffix})) = ${suffix})`
        : q`(CASE WHEN (${s}) IS NULL OR (${suffix}) IS NULL THEN NULL ELSE (length(${suffix}) = 0 OR substr(${s}, -length(${suffix})) COLLATE BINARY = ${suffix}) END)`,
    ),
  'str.contains': (args, ctx) =>
    both(
      args,
      ctx,
      (s, sub) => q`(${byDialect('strpos', 'instr')(ctx.dialect)}(${s}, ${sub}) > 0)`,
    ),
  'arr.count': (args, ctx) => one(args, ctx, a => q`${arrayLength(ctx.dialect)}(${a})`),
  'arr.isEmpty': (args, ctx) => one(args, ctx, a => q`(${arrayLength(ctx.dialect)}(${a}) = 0)`),
  'arr.has': (args, ctx) =>
    both(args, ctx, (list, value) => {
      if (ctx.dialect === 'postgres') {
        return q`(CASE WHEN (${list}) IS NULL OR (${value}) IS NULL THEN NULL ELSE COALESCE(${value} = ANY(${list}), FALSE) END)`
      }
      const kind = needleKind(args[1]!)
      const match =
        kind === 'boolean'
          ? q`type = (CASE WHEN ${value} THEN 'true' ELSE 'false' END)`
          : kind === 'number'
            ? q`type IN ('integer', 'real') AND value = ${value}`
            : kind === 'text'
              ? q`type = 'text' AND value = ${value}`
              : q`((typeof(${value}) IN ('integer', 'real') AND type IN ('integer', 'real')) OR type = typeof(${value})) AND value = ${value}`
      return q`(CASE WHEN (${list}) IS NULL OR (${value}) IS NULL THEN NULL ELSE EXISTS (SELECT 1 FROM json_each(${list}) WHERE ${match}) END)`
    }),
  'arr.append': () => listWrite('arr.append'),
  'arr.include': () => listWrite('arr.include'),
  'arr.exclude': () => listWrite('arr.exclude'),
  'arr.move': () => listWrite('arr.move'),
  'set.union': () => listWrite('set.union'),
  'set.intersect': () => listWrite('set.intersect'),
  'set.difference': () => listWrite('set.difference'),
  'set.subset': () => listWrite('set.subset'),
  'set.disjoint': () => listWrite('set.disjoint'),
}

/**
 * Lower `node`, reading a path under `rowPrefix` as a column. An empty prefix
 * reads every path as a column.
 */
export const lowerNode = (
  node: Node.Node,
  options: { readonly dialect: SqlDialect; readonly rowPrefix: ReadonlyArray<string> },
  inBody = false,
): Lowered => {
  const ctx: SqlContext = {
    dialect: options.dialect,
    lower: current =>
      Node.$match(current, {
        Lit: ({ value }) => literal(value),
        Path: ({ segments }) => {
          if (inBody && Node.readsEach(segments)) {
            return segments.length === 1
              ? unsupported('cannot lower a whole related row to a single SQL column')
              : Result.succeed([SqlPiece.Each({ segments: segments.slice(1) })])
          }
          if (inBody && Path.isPrefix(options.rowPrefix, segments)) {
            return unsupported(
              `a body over related rows reads the row it is asked of ("${Path.format(segments)}")`,
            )
          }
          if (!Path.isPrefix(options.rowPrefix, segments)) {
            return unsupported(
              `unbound path "${Path.format(segments)}" outside row prefix "${Path.format(options.rowPrefix)}"`,
            )
          }
          const rel = segments.slice(options.rowPrefix.length)
          return rel.length === 0
            ? unsupported('cannot lower the whole row to a single SQL column')
            : Result.succeed([SqlPiece.Column({ segments: rel })])
        },
        Call: ({ op, args }) => {
          if (!Node.isForeign(op)) return sqlOps[op.id](args, ctx)
          const lowered: Array<Sql> = []
          for (const arg of args) {
            const each = ctx.lower(arg)
            if (Result.isFailure(each)) return each
            lowered.push(each.success)
          }
          return Result.succeed([SqlPiece.Foreign({ op, args: lowered })])
        },
        // A condition that is null chooses neither branch: `ELSE` would take the second.
        If: ({ cond, then, otherwise }) => {
          const isNullLit = (node: Node.Node): boolean =>
            Node.$is('Lit')(node) && (node.value === null || node.value === undefined)
          const typedArm = (node: Node.Node, sql: Sql): Sql =>
            ctx.dialect === 'postgres' && Node.$is('Lit')(node) && typeof node.value === 'boolean'
              ? q`CAST(${sql} AS boolean)`
              : sql
          return Result.flatMap(ctx.lower(cond), c =>
            Result.flatMap(ctx.lower(then), t =>
              Result.map(ctx.lower(otherwise), e =>
                // Postgres types an all-NULL CASE as `text`, which breaks boolean/numeric callers;
                // a bare NULL stays `unknown` and coerces to any surrounding SQL type.
                isNullLit(then) && isNullLit(otherwise)
                  ? q`NULL`
                  : q`(CASE WHEN ${c} THEN ${typedArm(then, t)} WHEN NOT ${c} THEN ${typedArm(otherwise, e)} END)`,
              ),
            ),
          )
        },
        Match: ({ on, cases, otherwise }) => {
          const isNullLit = (node: Node.Node): boolean =>
            Node.$is('Lit')(node) && (node.value === null || node.value === undefined)
          const typedArm = (node: Node.Node, sql: Sql): Sql =>
            ctx.dialect === 'postgres' && Node.$is('Lit')(node) && typeof node.value === 'boolean'
              ? q`CAST(${sql} AS boolean)`
              : sql
          return Result.flatMap(ctx.lower(on), rawTarget => {
            const target =
              ctx.dialect === 'sqlite' && needleKind(on) === 'text'
                ? q`(${rawTarget} COLLATE BINARY)`
                : rawTarget
            const allNull =
              cases.every(([, branch]) => isNullLit(branch)) &&
              Option.match(otherwise, { onNone: () => true, onSome: isNullLit })
            const arms: Array<Sql> = []
            for (const [value, branch] of cases) {
              const when = literal(value)
              if (Result.isFailure(when)) return when
              const then = ctx.lower(branch)
              if (Result.isFailure(then)) return then
              arms.push(q`WHEN ${when.success} THEN ${typedArm(branch, then.success)}`)
            }
            const rest = Option.match(otherwise, {
              onNone: (): Lowered => Result.succeed([]),
              onSome: fallback =>
                Result.map(ctx.lower(fallback), f => q` ELSE ${typedArm(fallback, f)}`),
            })
            return Result.map(rest, e =>
              allNull
                ? q`NULL`
                : guardOperands(
                    ctx.dialect,
                    [[on, rawTarget]],
                    q`(CASE ${target} ${joined(arms, ' ')}${e} END)`,
                    { nul: true, nan: false },
                  ),
            )
          })
        },
        Opaque: ({ name }) => unsupported(`cannot lower opaque term "${name}" to SQL`),
        Rows: rows =>
          inBody ? unsupported('nested rows are not lowered to SQL') : lowerRows(rows, options),
      }),
  }
  return ctx.lower(node)
}

/**
 * A `Rows` node over related rows as a piece the renderer writes as a
 * subquery, its body lowered with the related row's columns as `Each`. A
 * list held in a column, and a fold whose answer is ordered or a list, are
 * refused by name.
 */
const lowerRows = (
  rows: Node.Rows,
  options: { readonly dialect: SqlDialect; readonly rowPrefix: ReadonlyArray<string> },
): Lowered =>
  Node.RowsOver.$match(rows.over, {
    List: () =>
      unsupported(`rows.${rows.fold} over a list: a list held in a column is not lowered to SQL`),
    Related: ({ of, relation }) => {
      const fold = rows.fold
      if (!isRelatedFold(fold)) {
        return unsupported(
          `rows.${fold} over related rows: SQL has no order or list for its answer`,
        )
      }
      if (!Node.$is('Path')(of) || !Path.isPrefix(options.rowPrefix, of.segments)) {
        return unsupported(`rows.${fold} over related rows of a row that is not the one asked of`)
      }
      const body = (part: Option.Option<Node.Node>) =>
        Option.match(part, {
          onNone: (): Result.Result<Option.Option<Sql>, SqlUnsupportedError> =>
            Result.succeed(Option.none()),
          onSome: each => Result.map(lowerNode(each, options, true), Option.some),
        })
      return Result.flatMap(body(rows.where), where =>
        Result.map(body(rows.value), value => [
          SqlPiece.Rows({
            fold,
            relation,
            of: of.segments.slice(options.rowPrefix.length),
            where,
            value,
            ...(rows.op === undefined ? {} : { op: rows.op }),
          }),
        ]),
      )
    },
  })
