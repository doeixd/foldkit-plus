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
import { guardOf } from './fnGuard.js'
import { isFraction, isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import {
  cannotRefuse,
  isFiniteNumber,
  isSafeRead,
  isText,
  kindOf,
  maxAbsOfAst,
  present,
} from './ops/kind.js'
import * as Node from './node.js'
import { isOnZero, isRoundingMode, isShift } from './ops/num.js'
import * as Path from './path.js'
import { mulScaledChunks, mulScaledRefusalChunks, LEFT, type Chunk } from './sqlMulScaled.js'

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

/**
 * How an enclosing SQL position observes a node's result:
 * - `'truth'`: only TRUE matters (FALSE and NULL both fail to hold).
 * - `'falsity'`: only FALSE matters (TRUE and NULL both fail to hold under NOT).
 * - `'value'`: NULL is distinguished from concrete values.
 */
export type SqlObserve = 'truth' | 'falsity' | 'value'

const flipObserve = (observe: SqlObserve): SqlObserve =>
  observe === 'truth' ? 'falsity' : observe === 'falsity' ? 'truth' : 'value'

export interface SqlContext {
  readonly dialect: SqlDialect
  readonly observe: SqlObserve
  readonly lower: (node: Node.Node, observe?: SqlObserve) => Lowered
}

export type SqlLowerer = (args: ReadonlyArray<Node.Node>, ctx: SqlContext) => Lowered

interface LoweringContext extends SqlContext {
  /** The enclosing CASE already tests this term's refusal. */
  readonly covered?: boolean
  readonly lowerCovered?: SqlContext['lower']
  /** Lower a body of the fold that binds `binder`, its reads of that element as columns of the related row. */
  readonly lowerEach?: (
    binder: Node.Binder,
    node: Node.Node,
    observe: SqlObserve,
    covered?: boolean,
  ) => Lowered
  readonly rowPrefix?: ReadonlyArray<string>
}
type InternalLowerer = (args: ReadonlyArray<Node.Node>, ctx: LoweringContext) => Lowered

const isLitBool = (node: Node.Node, expected: boolean): boolean =>
  Node.$is('Lit')(node) && node.value === expected

const samePath = (left: Node.PathNode, right: Node.PathNode): boolean =>
  left.segments.length === right.segments.length &&
  left.segments.every((seg, index) => seg === right.segments[index])

/**
 * Whether `node` is guaranteed to evaluate to `null` (never a `Refusal`) whenever
 * `target` is `null`: used to allow `Null.isNull(p) || rule(p)` nullable Schema
 * guards, where `isNull(p)` is true only when `rule(p)` is null and false whenever
 * `rule(p)` could refuse.
 */
const nullWhenPathNull = (node: Node.Node, target: Node.PathNode): boolean => {
  if (Node.$is('Path')(node)) return samePath(node, target)
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.nulls !== 'strict') {
    return false
  }
  const op = node.op
  const hasNullArg = node.args.some(arg => nullWhenPathNull(arg, target))
  if (!hasNullArg) return false
  return node.args.every(
    arg =>
      nullWhenPathNull(arg, target) ||
      (!mayRefuse(arg) && (op.refuses === undefined || cannotRefuse(arg))),
  )
}

/** Whether `left` is `Null.isNull(p)` for a `Path` `p` such that `right` is null whenever `p` is null. */
const isNullGuardDisjunction = (left: Node.Node, right: Node.Node): boolean => {
  if (
    !Node.$is('Call')(left) ||
    Node.isForeign(left.op) ||
    left.op.id !== 'null.isNull' ||
    left.args.length !== 1 ||
    !Node.$is('Path')(left.args[0]!)
  ) {
    return false
  }
  return nullWhenPathNull(right, left.args[0]!)
}

/** Peel nested contract guards to reach the innermost guarded body. */
const unwrapGuardBody = (node: Node.Node): Node.Node => {
  let current = node
  for (;;) {
    const guard = guardOf(current)
    if (Option.isNone(guard)) return current
    current = guard.value.body
  }
}

/** Recognise `allowNull(target, cond)` (`If(isNull(target), true, cond)`). */
const matchAllowNull = (
  node: Node.Node,
): Option.Option<{ readonly target: Node.Node; readonly cond: Node.Node }> => {
  if (!Node.$is('If')(node) || !isLitBool(node.then, true)) return Option.none()
  const test = node.cond
  if (
    !Node.$is('Call')(test) ||
    Node.isForeign(test.op) ||
    test.op.id !== 'null.isNull' ||
    test.args.length !== 1
  ) {
    return Option.none()
  }
  return Option.some({ target: test.args[0]!, cond: node.otherwise })
}

const isSafeNumericFold = (node: Node.Node): boolean =>
  Node.$is('Rows')(node) &&
  Node.RowsOver.$is('Related')(node.over) &&
  ((node.fold === 'count' && !Option.exists(node.where, mayRefuse)) ||
    ((node.fold === 'min' || node.fold === 'max') &&
      !Option.exists(node.where, mayRefuse) &&
      Option.exists(
        node.value,
        value => cannotRefuse(value) && Option.exists(kindOf(value), kind => kind === 'number'),
      )))

const cannotYieldRefusalOrNonFinite = (node: Node.Node): boolean =>
  cannotRefuse(node) || isSafeNumericFold(node)

const isArrayRead = (node: Node.Node): boolean =>
  (Node.$is('Lit')(node) && Array.isArray(node.value)) ||
  (Node.$is('Path')(node) && Option.exists(node.ast, ast => present(ast).every(SchemaAST.isArrays)))

const isNullLit = (node: Node.Node): boolean =>
  Node.$is('Lit')(node) && (node.value === null || node.value === undefined)

const isNullOrKind = (node: Node.Node, expected: Node.ValueKind): boolean =>
  isNullLit(node) || Option.exists(kindOf(node), kind => kind === expected)

const isSafeIntReadOrNull = (node: Node.Node): boolean =>
  isNullLit(node) ||
  (Node.$is('Lit')(node)
    ? typeof node.value === 'number' && Number.isSafeInteger(node.value)
    : Node.$is('Path')(node) && isSafeRead(node))

/**
 * Whether evaluating `node` can return a `Refusal` (which SQL represents as `NULL`).
 * Reading a column (`Path`) never refuses itself, and SQL screens NUL/NaN at the
 * operation that refuses them; `null.isNull` and `null.coalesce` refuse only when
 * an operand refuses; `count`, `min`, and `max` over related rows refuse only when
 * their own body can refuse.
 */
const mayRefuse = (node: Node.Node): boolean => {
  if (cannotRefuse(node)) return false
  return Node.$match(node, {
    Lit: ({ value }) => Node.isRefusal(value),
    Path: () => false,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return true
      if (op.id === 'null.isNull') return args.length !== 1 || mayRefuse(args[0]!)
      if (op.id === 'null.coalesce') {
        return args.length !== 2 || mayRefuse(args[0]!) || mayRefuse(args[1]!)
      }
      if (op.id === 'bool.not') {
        return args.length !== 1 || mayRefuse(args[0]!) || !isNullOrKind(args[0]!, 'boolean')
      }
      if (op.id === 'bool.and' || op.id === 'bool.or') {
        return (
          args.length !== 2 || args.some(arg => mayRefuse(arg) || !isNullOrKind(arg, 'boolean'))
        )
      }
      if (op.id === 'ord.lt' || op.id === 'ord.lte' || op.id === 'ord.gt' || op.id === 'ord.gte') {
        return (
          args.length !== 2 ||
          args.some(arg => !cannotYieldRefusalOrNonFinite(arg) || !isNullOrKind(arg, 'number'))
        )
      }
      if (op.id === 'eq.is' || op.id === 'eq.isNot' || op.id === 'eq.equals') {
        return args.length !== 2 || args.some(arg => !cannotYieldRefusalOrNonFinite(arg))
      }
      if (op.id === 'time.overlaps') {
        return args.length !== 4 || args.some(arg => !isSafeIntReadOrNull(arg))
      }
      if (
        op.id === 'str.endsWith' ||
        op.id === 'str.upperAscii' ||
        op.id === 'str.concat' ||
        op.id === 'str.startsWith' ||
        op.id === 'str.contains' ||
        op.id === 'str.lowerAscii' ||
        op.id === 'str.trim' ||
        op.id === 'str.len' ||
        op.id === 'str.lt' ||
        op.id === 'str.lte' ||
        op.id === 'str.gt' ||
        op.id === 'str.gte'
      ) {
        return args.some(arg => !cannotRefuse(arg) || !isNullOrKind(arg, 'text'))
      }
      if (op.id === 'arr.count' || op.id === 'arr.isEmpty') {
        return args.length !== 1 || !isArrayRead(args[0]!)
      }
      if (op.id === 'num.div' || op.id === 'num.rem') {
        const [nNode, dNode] = args
        const onZeroNode = op.id === 'num.div' ? args[3] : args[2]
        const modeOk =
          op.id === 'num.rem' || (Node.$is('Lit')(args[2]) && isRoundingMode(args[2].value))
        const zeroSafe =
          (Node.$is('Lit')(onZeroNode) && onZeroNode.value === 'null') ||
          (Node.$is('Lit')(dNode) &&
            typeof dNode.value === 'number' &&
            Number.isSafeInteger(dNode.value) &&
            dNode.value !== 0)
        return !(
          modeOk &&
          zeroSafe &&
          nNode !== undefined &&
          dNode !== undefined &&
          isSafeRead(nNode) &&
          isSafeRead(dNode)
        )
      }
      return true
    },
    If: ({ cond, then, otherwise }) =>
      mayRefuse(cond) || !isNullOrKind(cond, 'boolean') || mayRefuse(then) || mayRefuse(otherwise),
    Match: ({ on, cases, otherwise }) => {
      if (!cannotRefuse(on)) return true
      if (cases.some(([, arm]) => mayRefuse(arm))) return true
      if (Option.isSome(otherwise)) return mayRefuse(otherwise.value)
      const labels = new Set(cases.map(([label]) => Node.wellFormed(label)))
      if (Node.$is('Lit')(on)) {
        return !(
          on.value === null ||
          on.value === undefined ||
          (typeof on.value === 'string' && labels.has(Node.wellFormed(on.value)))
        )
      }
      return !(
        Node.$is('Path')(on) &&
        Option.exists(on.ast, ast =>
          present(ast).every(
            member =>
              SchemaAST.isLiteral(member) &&
              typeof member.literal === 'string' &&
              labels.has(Node.wellFormed(member.literal)),
          ),
        )
      )
    },
    Opaque: () => true,
    Rows: rows => {
      if (!Node.RowsOver.$is('Related')(rows.over)) return true
      if (rows.fold === 'any' || rows.fold === 'every' || rows.fold === 'count') {
        return Option.exists(rows.where, mayRefuse)
      }
      if (rows.fold === 'min' || rows.fold === 'max') {
        return (
          Option.exists(rows.where, mayRefuse) ||
          !Option.exists(
            rows.value,
            value => cannotRefuse(value) && Option.exists(kindOf(value), kind => kind === 'number'),
          )
        )
      }
      return true
    },
  })
}

const describeOperand = (node: Node.Node): string => {
  const guard = guardOf(node)
  if (Option.isSome(guard)) return `guarded call (${guard.value.contract})`
  return Node.$match(node, {
    Lit: ({ value }) => String(value),
    Path: ({ segments }) => Path.format(segments),
    Call: ({ op }) => (Node.isForeign(op) ? Node.foreignName(op) : op.id),
    If: () => 'if',
    Match: () => 'match',
    Opaque: ({ name }) => `opaque(${name})`,
    Rows: ({ fold }) => `rows.${fold}`,
  })
}

const refuseAbsorbed = (
  operator: string,
  operand: Node.Node,
): Result.Result<never, SqlUnsupportedError> =>
  unsupported(
    `${operator}: operand "${describeOperand(operand)}" may refuse, which SQL would read as NULL; bound its operands or use f.bare`,
  )

type RefusalCheck = readonly [key: string, sql: Sql]
type RefusalChecks = ReadonlyArray<RefusalCheck>

const combineChecks = (checks: RefusalChecks): Sql => joined([...new Map(checks).values()], ' OR ')

const nullOnRefusal = (check: Sql, body: Sql): Sql =>
  check.length === 0 ? body : q`(CASE WHEN ${check} THEN NULL ELSE ${body} END)`

const absorb = (
  operator: string,
  operands: ReadonlyArray<Node.Node>,
  ctx: LoweringContext,
  write: (ctx: LoweringContext) => Lowered,
): Lowered => {
  if (ctx.covered) return write(ctx)
  const checks: Array<RefusalCheck> = []
  const covered = new Set<Node.Node>()
  for (const operand of operands) {
    const each = refusalChecks(operand, ctx)
    if (Option.isNone(each)) {
      // Report a more specific refusal from a nested absorbing position if it has one.
      const lowered = ctx.lower(operand)
      if (Result.isFailure(lowered)) return lowered
      return refuseAbsorbed(operator, operand)
    }
    if (each.value.length > 0) {
      covered.add(operand)
      checks.push(...each.value)
    }
  }
  const lower = ctx.lowerCovered
  const inner =
    lower === undefined || covered.size === 0
      ? ctx
      : {
          ...ctx,
          lower: (node: Node.Node, observe?: SqlObserve) =>
            covered.has(node) ? lower(node, observe) : ctx.lower(node, observe),
        }
  return Result.map(write(inner), body => nullOnRefusal(combineChecks(checks), body))
}

/**
 * Type scalar literal `CASE` arms on Postgres so parameter-only `CASE`
 * expressions do not default to `text` and fail against `bigint`, `float8`,
 * or `boolean` callers.
 */
const typedArm = (dialect: SqlDialect, node: Node.Node, sql: Sql): Sql => {
  if (dialect !== 'postgres' || !Node.$is('Lit')(node)) return sql
  if (typeof node.value === 'boolean') return q`CAST(${sql} AS boolean)`
  if (typeof node.value === 'number') {
    return isIntegerLiteral(node) ? q`CAST(${sql} AS bigint)` : q`CAST(${sql} AS double precision)`
  }
  if (typeof node.value === 'string') return q`CAST(${sql} AS text)`
  return sql
}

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
const SAFE = String(Number.MAX_SAFE_INTEGER)

const outsideSafe = (expr: Sql): Sql => q`(${expr} NOT BETWEEN -${SAFE} AND ${SAFE})`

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

const arithmeticOperators: ReadonlyMap<string, '+' | '-' | '*'> = new Map([
  ['num.add', '+'],
  ['num.sub', '-'],
  ['num.mul', '*'],
  ['time.addDays', '+'],
  ['time.daysBetween', '-'],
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
      (arithmeticOperators.has(node.op.id) && !node.args.every(Node.$is('Lit')))))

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
      (op.returns === 'operand' || (Node.isForeign(op) && op.returns === 'text')) &&
      args.some(mayHoldNul),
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

/** Screen NUL and NaN at the operations that refuse them. Node keys deduplicate shared reads. */
const operandScreens = (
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

const guardOperands = (
  dialect: SqlDialect,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  body: Sql,
  screen: Parameters<typeof operandScreens>[2],
): Sql => nullOnRefusal(combineChecks(operandScreens(dialect, operands, screen)), body)

const nonFiniteScreens = (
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

const known = (checks: RefusalChecks = []): Option.Option<RefusalChecks> => Option.some(checks)

const refusalOf = (node: Node.Node, test: Sql): Option.Option<RefusalChecks> =>
  known([[`refusal:${Node.key(node)}`, test]])

const falseIfNull = (check: Sql): Sql =>
  check.length === 0 ? q`FALSE` : q`COALESCE((${check}), FALSE)`

const refusedSql = (node: Node.Node, ctx: LoweringContext): Option.Option<Sql> =>
  Option.map(refusalChecks(node, ctx), combineChecks)

const bare = (ctx: LoweringContext, node: Node.Node): Lowered =>
  (ctx.lowerCovered ?? ctx.lower)(node, 'value')

const arithmeticRefusal = (
  node: Node.Call,
  ctx: LoweringContext,
  inherited: RefusalChecks,
): Option.Option<RefusalChecks> => {
  const args = node.args.slice(0, 2)
  const lowered = Result.all(args.map(arg => bare(ctx, arg)))
  if (Result.isFailure(lowered)) return Option.none()
  const inputs = lowered.success.map((sql, i) => typedArm(ctx.dialect, args[i]!, sql))
  const operands = [
    ...new Map(
      args.map((arg, i) => [Node.key(arg), [arg, inputs[i]!] satisfies readonly [Node.Node, Sql]]),
    ).values(),
  ]
  const prior = combineChecks([...inherited, ...nonFiniteScreens(ctx.dialect, operands)])
  const [left, right] = inputs
  const operator = arithmeticOperators.get(node.op.id)
  const scaled = node.op.id === 'num.mulScaled'
  const wide = scaled
    ? []
    : operands.filter(([arg]) => !isBoundedSafe(arg)).map(([, sql]) => outsideSafe(sql))
  const absent =
    scaled || wide.length > 0
      ? operands
          .filter(([arg]) => !Node.$is('Lit')(arg) || isNullLit(arg))
          .map(([, sql]) => q`(${sql} IS NULL)`)
      : []
  let resultOutside = q`FALSE`
  if (operator !== undefined) {
    resultOutside = outsideSafe(wideArithmetic(ctx.dialect, args, left!, right!, operator))
  } else if (scaled) {
    const shift = node.args[2]
    if (!Node.$is('Lit')(shift) || !isShift(shift.value)) return Option.none()
    resultOutside = writeMulScaled(mulScaledRefusalChunks(ctx.dialect, shift.value), left!, right!)
  }
  const gates = [
    ...(prior.length === 0 ? [] : [q`WHEN ${prior} THEN TRUE`]),
    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN FALSE`]),
    ...(wide.length === 0 ? [] : [q`WHEN ${joined(wide, ' OR ')} THEN TRUE`]),
  ]
  if (gates.length === 0 && node.op.id === 'num.neg') return known()
  const condition = falseIfNull(resultOutside)
  return refusalOf(
    node,
    gates.length === 0 ? condition : q`(CASE ${joined(gates, ' ')} ELSE ${condition} END)`,
  )
}

/** Known refusal tests. An empty list means the term can only yield values or null. */
const refusalChecks = (node: Node.Node, ctx: LoweringContext): Option.Option<RefusalChecks> => {
  if (!mayRefuse(node)) return known()
  const guard = guardOf(node)
  if (Option.isSome(guard)) {
    const { cond, body } = guard.value
    const check = refusedSql(cond, ctx)
    const guarded = refusedSql(body, ctx)
    const test = bare(ctx, cond)
    if (Option.isNone(check) || Option.isNone(guarded) || Result.isFailure(test))
      return Option.none()
    return refusalOf(
      node,
      q`(CASE${
        check.value.length === 0 ? [] : q` WHEN ${check.value} THEN TRUE`
      } WHEN ${typedArm(ctx.dialect, cond, test.success)} IS TRUE THEN ${falseIfNull(guarded.value)} ELSE TRUE END)`,
    )
  }
  return Node.$match(node, {
    Lit: () => refusalOf(node, q`TRUE`),
    Path: () => known(),
    Opaque: () => Option.none(),
    Rows: rows =>
      Option.map(rowsRefusal(rows, ctx), (check): RefusalChecks =>
        check.length === 0 ? [] : [[`refusal:${Node.key(rows)}`, check]],
      ),
    If: ({ cond, then, otherwise }) => {
      const condition = refusedSql(cond, ctx)
      const yes = refusedSql(then, ctx)
      const no = refusedSql(otherwise, ctx)
      if (Option.isNone(condition) || Option.isNone(yes) || Option.isNone(no)) return Option.none()
      if (yes.value.length === 0 && no.value.length === 0) return refusalChecks(cond, ctx)
      const test = bare(ctx, cond)
      if (Result.isFailure(test)) return Option.none()
      const c = typedArm(ctx.dialect, cond, test.success)
      return refusalOf(
        node,
        q`(CASE${
          condition.value.length === 0 ? [] : q` WHEN ${condition.value} THEN TRUE`
        } WHEN ${c} IS TRUE THEN ${falseIfNull(yes.value)} WHEN ${c} IS FALSE THEN ${falseIfNull(no.value)} ELSE FALSE END)`,
      )
    },
    Match: match => matchRefusal(match, ctx),
    Call: call => {
      const { op, args } = call
      if (Node.isForeign(op)) return Option.none()
      if (op.id === 'null.coalesce') {
        const first = refusalChecks(args[0]!, ctx)
        const fallback = refusedSql(args[1]!, ctx)
        if (Option.isNone(first) || Option.isNone(fallback)) return Option.none()
        if (fallback.value.length === 0) return first
        const value = bare(ctx, args[0]!)
        if (Result.isFailure(value)) return Option.none()
        const check = combineChecks(first.value)
        return refusalOf(
          node,
          q`(CASE${check.length === 0 ? [] : q` WHEN ${check} THEN TRUE`}
          WHEN ${typedArm(ctx.dialect, args[0]!, value.success)} IS NULL THEN ${falseIfNull(fallback.value)} ELSE FALSE END)`,
        )
      }
      const screened =
        op.id === 'eq.is' ||
        op.id === 'eq.isNot' ||
        op.id === 'eq.equals' ||
        op.id === 'eq.in' ||
        op.id === 'eq.among' ||
        op.id.startsWith('ord.') ||
        op.id.startsWith('str.')
      const arithmetic =
        arithmeticOperators.has(op.id) || op.id === 'num.neg' || op.id === 'num.mulScaled'
      // SQL division and remainder already require safe integers and a stated zero policy.
      const integerDivision = op.id === 'num.div' || op.id === 'num.rem'
      const propagates =
        screened ||
        arithmetic ||
        integerDivision ||
        op.id.startsWith('bool.') ||
        op.id === 'null.isNull'
      if (!propagates) return Option.none()
      const inherited = Option.all(args.map(arg => refusalChecks(arg, ctx)))
      if (Option.isNone(inherited)) return Option.none()
      const checks = inherited.value.flat()
      if (arithmetic) return arithmeticRefusal(call, ctx, checks)
      if (!screened) return known(checks)
      if (
        op.id === 'eq.among' &&
        Node.$is('Lit')(args[1]!) &&
        Array.isArray(args[1]!.value) &&
        args[1]!.value.length === 0
      ) {
        return known(checks)
      }
      const operands: Array<readonly [Node.Node, Sql]> = []
      const screen = { nul: !op.id.startsWith('ord.'), nan: !op.id.startsWith('str.') }
      for (const arg of args) {
        if (
          !(screen.nul && ctx.dialect === 'sqlite' && mayHoldNul(arg)) &&
          !(screen.nan && ctx.dialect === 'postgres' && mayBeNaN(arg))
        )
          continue
        const lowered = ctx.lower(arg)
        if (Result.isFailure(lowered)) return Option.none()
        operands.push([arg, lowered.success])
      }
      return known([...checks, ...operandScreens(ctx.dialect, operands, screen)])
    },
  })
}

const integerArithmetic = (args: ReadonlyArray<Node.Node>): boolean =>
  !args.every(Node.$is('Lit')) && args.every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))

const wideArithmetic = (
  dialect: SqlDialect,
  args: ReadonlyArray<Node.Node>,
  left: Sql,
  right: Sql,
  operator: string,
): Sql =>
  dialect === 'postgres' && integerArithmetic(args)
    ? q`(CAST(${left} AS numeric) ${operator} ${right})`
    : q`(${left} ${operator} ${right})`

const writeMulScaled = (chunks: ReadonlyArray<Chunk>, left: Sql, right: Sql): Sql =>
  chunks.flatMap(chunk => (typeof chunk === 'string' ? q`${chunk}` : chunk === LEFT ? left : right))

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
  (operator: '+' | '-' | '*'): InternalLowerer =>
  (args, ctx) => {
    const left = args[0]!
    const right = args[1]!
    if (Node.$is('Lit')(left) && Node.$is('Lit')(right)) {
      return numeric(() => operator)(args, ctx)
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
const numberOrder =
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

const byDialect =
  <A>(postgres: A, sqlite: A) =>
  (dialect: SqlDialect): A =>
    dialect === 'postgres' ? postgres : sqlite

/** Screen NUL characters on SQLite for text operations evaluation refuses on NUL. */
const guardNul = (
  ctx: LoweringContext,
  operands: ReadonlyArray<readonly [node: Node.Node, sql: Sql]>,
  body: Sql,
): Sql =>
  ctx.covered ? body : guardOperands(ctx.dialect, operands, body, { nul: true, nan: false })

/** Text compared by code point: SQLite's default `BINARY`, Postgres's `C` collation, with NUL screened on SQLite. */
const textOrder =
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
const textEqual =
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
const internalOps: Readonly<Record<Node.CoreOpId, InternalLowerer>> = {
  'bool.and': (args, ctx) => {
    if (ctx.observe === 'truth') {
      return Result.flatMap(ctx.lower(args[0]!, 'truth'), left =>
        Result.map(ctx.lower(args[1]!, 'truth'), right => q`(${left} AND ${right})`),
      )
    }
    const [leftNode, rightNode] = [args[0]!, args[1]!]
    const checked: Array<Node.Node> = []
    if (!isLitBool(rightNode, true)) checked.push(leftNode)
    if (!isLitBool(leftNode, true)) checked.push(rightNode)
    return absorb('bool.and', checked, ctx, inner =>
      both(args, inner, (left, right) => q`(${left} AND ${right})`),
    )
  },
  'bool.or': (args, ctx) => {
    if (ctx.observe === 'falsity') {
      return Result.flatMap(ctx.lower(args[0]!, 'falsity'), left =>
        Result.map(ctx.lower(args[1]!, 'falsity'), right => q`(${left} OR ${right})`),
      )
    }
    const [leftNode, rightNode] = [args[0]!, args[1]!]
    if (isNullGuardDisjunction(leftNode, rightNode)) {
      return Result.flatMap(ctx.lower(leftNode, 'value'), left =>
        Result.map(ctx.lower(rightNode, ctx.observe), right => q`(${left} OR ${right})`),
      )
    }
    const checked: Array<Node.Node> = []
    if (!isLitBool(rightNode, false)) checked.push(leftNode)
    if (!isLitBool(leftNode, false)) checked.push(rightNode)
    return absorb('bool.or', checked, ctx, inner =>
      both(args, inner, (left, right) => q`(${left} OR ${right})`),
    )
  },
  'bool.not': (args, ctx) =>
    Result.map(ctx.lower(args[0]!, flipObserve(ctx.observe)), inner => q`(NOT ${inner})`),
  'eq.is': (args, ctx) =>
    absorb('eq.is', args, ctx, inner =>
      textEqual(byDialect('IS NOT DISTINCT FROM', 'IS'))(args, inner),
    ),
  'eq.isNot': (args, ctx) =>
    absorb('eq.isNot', args, ctx, inner =>
      textEqual(byDialect('IS DISTINCT FROM', 'IS NOT'))(args, inner),
    ),
  'eq.in': (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.in requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    const present = candidates.filter(item => item !== null && item !== undefined)
    if (isIntegerTerm(args[0]!) && present.some(isFraction)) return fractionBesideInteger()
    return absorb('eq.in', [args[0]!], ctx, inner =>
      Result.flatMap(inner.lower(args[0]!), needle => {
        const target =
          ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
            ? q`${needle} COLLATE BINARY`
            : needle
        const items: Array<Sql> = []
        for (const item of present) {
          const lowered = literal(item)
          if (Result.isFailure(lowered)) return lowered
          items.push(lowered.success)
        }
        // Unlike `eq.among`, membership refuses NUL text and NaN even among no candidate.
        const guarded = (body: Sql) =>
          Result.succeed(
            ctx.covered
              ? body
              : guardOperands(ctx.dialect, [[args[0]!, needle]], body, { nul: true, nan: true }),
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
      }),
    )
  },
  'eq.equals': textEqual(() => '='),
  'eq.among': (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.among requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    if (candidates.length === 0) {
      // With no candidates, `eq.among` returns false before NUL/NaN screening
      // (matching SQL `IN ()`), while a needle computation that refuses must still
      // yield NULL rather than FALSE.
      return absorb('eq.among', [args[0]!], ctx, inner =>
        Result.map(inner.lower(args[0]!), () => q`FALSE`),
      )
    }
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
      if (ctx.covered) return Result.succeed(q`(${target} IN (${joined(items, ', ')}))`)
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
  'null.isNull': (args, ctx) =>
    // In `falsity` context (e.g., `NOT (x IS NULL)` in WHERE/guard), a refusal's NULL
    // makes `IS NULL` TRUE and `NOT TRUE` FALSE, so it does not hold — matching evaluation.
    ctx.observe === 'falsity'
      ? one(args, ctx, inner => q`(${inner} IS NULL)`)
      : absorb('null.isNull', args, ctx, inner => one(args, inner, value => q`(${value} IS NULL)`)),
  // Evaluation answers the first operand whenever it has a value, whatever the fallback is;
  // only the first operand's refusal can be absorbed by COALESCE turning NULL into the fallback.
  'null.coalesce': (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      absorb('null.coalesce', [args[0]!], ctx, inner =>
        Result.flatMap(inner.lower(args[0]!, 'value'), value =>
          Result.map(
            inner.lower(args[1]!, ctx.observe),
            fallback => q`COALESCE(${value}, ${fallback})`,
          ),
        ),
      ),
    ),
  // Postgres's `C` collation lowers/uppers A to Z alone, as SQLite's `lower`/`upper` do.
  'str.lowerAscii': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres' ? q`lower(${s} COLLATE "C")` : q`lower(${s})`,
      ),
    ),
  'str.upperAscii': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres' ? q`upper(${s} COLLATE "C")` : q`upper(${s})`,
      ),
    ),
  'str.trim': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres'
          ? q`btrim(${s}, chr(32) || chr(9) || chr(10) || chr(13))`
          : q`trim(${s}, char(32, 9, 10, 13))`,
      ),
    ),
  'str.concat': (args, ctx) =>
    both(args, ctx, (a, b) =>
      guardNul(
        ctx,
        [
          [args[0]!, a],
          [args[1]!, b],
        ],
        q`(${a} || ${b})`,
      ),
    ),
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
            q`(CAST((- CAST(${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)} AS numeric)) AS bigint))`,
        )
      : one(
          args,
          ctx,
          inner => q`(- ${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)})`,
        ),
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
      writeMulScaled(mulScaledChunks(ctx.dialect, places, ctx.covered), left, right),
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
    one(args, ctx, s =>
      guardNul(ctx, [[args[0]!, s]], q`${byDialect('char_length', 'length')(ctx.dialect)}(${s})`),
    ),
  'str.startsWith': (args, ctx) =>
    both(args, ctx, (s, prefix) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, prefix],
        ],
        ctx.dialect === 'postgres'
          ? q`(LEFT(${s}, char_length(${prefix})) = ${prefix})`
          : q`(substr(${s}, 1, length(${prefix})) COLLATE BINARY = ${prefix})`,
      ),
    ),
  'str.endsWith': (args, ctx) =>
    both(args, ctx, (s, suffix) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, suffix],
        ],
        ctx.dialect === 'postgres'
          ? q`(RIGHT(${s}, char_length(${suffix})) = ${suffix})`
          : q`(CASE WHEN (${s}) IS NULL OR (${suffix}) IS NULL THEN NULL ELSE (length(${suffix}) = 0 OR substr(${s}, -length(${suffix})) COLLATE BINARY = ${suffix}) END)`,
      ),
    ),
  'str.contains': (args, ctx) =>
    both(args, ctx, (s, sub) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, sub],
        ],
        q`(${byDialect('strpos', 'instr')(ctx.dialect)}(${s}, ${sub}) > 0)`,
      ),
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

export const sqlOps: Readonly<Record<Node.CoreOpId, SqlLowerer>> = internalOps

const matchTarget = (ctx: SqlContext, on: Node.Node, sql: Sql): Sql =>
  ctx.dialect === 'sqlite' && needleKind(on) === 'text' ? q`(${sql} COLLATE BINARY)` : sql

const matchRefusal = (node: Node.Match, ctx: LoweringContext): Option.Option<RefusalChecks> => {
  const { on, cases, otherwise } = node
  const subject = refusalChecks(on, ctx)
  const branchChecks = Option.all(cases.map(([, branch]) => refusedSql(branch, ctx)))
  const fallback = Option.isSome(otherwise) ? refusedSql(otherwise.value, ctx) : Option.some([])
  if (Option.isNone(subject) || Option.isNone(branchChecks) || Option.isNone(fallback))
    return Option.none()
  const lowered = bare(ctx, on)
  if (Result.isFailure(lowered)) return Option.none()
  const raw = typedArm(ctx.dialect, on, lowered.success)
  const screens = operandScreens(ctx.dialect, [[on, raw]], { nul: true, nan: false })
  const checks = [...subject.value, ...screens]
  if (
    Option.isSome(otherwise) &&
    fallback.value.length === 0 &&
    branchChecks.value.every(check => check.length === 0)
  ) {
    return known(checks)
  }
  const arms: Array<Sql> = []
  for (const [i, [label]] of cases.entries()) {
    const when = literal(label)
    if (Result.isFailure(when)) return Option.none()
    arms.push(q`WHEN ${when.success} THEN ${falseIfNull(branchChecks.value[i]!)}`)
  }
  const target = matchTarget(ctx, on, raw)
  const rest = Option.isSome(otherwise) ? falseIfNull(fallback.value) : q`(${raw} IS NOT NULL)`
  const branch =
    arms.length === 0 ? rest : q`(CASE ${target} ${joined(arms, ' ')} ELSE ${rest} END)`
  const prior = combineChecks(checks)
  return refusalOf(
    node,
    prior.length === 0 ? branch : q`(CASE WHEN ${prior} THEN TRUE ELSE ${branch} END)`,
  )
}

/** The row of an environment `{ row }`, where the lowerings read columns unless given another. */
export const defaultRowPrefix = Path.of<{ readonly row: object }>().row

/**
 * Lower `node`, reading a path under `rowPrefix` as a column. The root path
 * (`Path.root()`) reads every path as a column.
 */
export const lowerNode = (
  node: Node.Node,
  options: {
    readonly dialect: SqlDialect
    readonly rowPrefix: Path.AnyPath
    readonly observe?: SqlObserve
  },
): Lowered => lowerExpression(node, options, Option.none())

const lowerExpression = (
  node: Node.Node,
  options: Parameters<typeof lowerNode>[1],
  body: Option.Option<Node.Binder>,
  coveredBody?: boolean,
): Lowered => {
  const lowerAt = (current: Node.Node, observe: SqlObserve, covered?: boolean): Lowered => {
    const ctx: LoweringContext = {
      dialect: options.dialect,
      observe,
      ...(covered ? { covered } : {}),
      rowPrefix: options.rowPrefix.segments,
      lower: (child, childObserve = 'value') => lowerAt(child, childObserve, covered),
      lowerCovered: (child, childObserve = 'value') => lowerAt(child, childObserve, true),
      lowerEach: (binder, child, childObserve, childCovered) =>
        lowerExpression(
          child,
          { ...options, observe: childObserve },
          Option.some(binder),
          childCovered,
        ),
    }
    return Node.$match(current, {
      Lit: ({ value }) => literal(value),
      Path: ({ segments, bound }) => {
        if (bound !== undefined) {
          if (!Option.exists(body, binder => binder === bound)) {
            return unsupported('a read of an element bound outside the body being lowered')
          }
          return segments.length === 0
            ? unsupported('cannot lower a whole related row to a single SQL column')
            : Result.succeed([SqlPiece.Each({ segments })])
        }
        const rowPrefix = options.rowPrefix.segments
        if (Option.isSome(body) && Path.isPrefix(rowPrefix, segments)) {
          return unsupported(
            `a body over related rows reads the row it is asked of ("${Path.format(segments)}")`,
          )
        }
        if (!Path.isPrefix(rowPrefix, segments)) {
          return unsupported(
            `unbound path "${Path.format(segments)}" outside row prefix "${Path.format(rowPrefix)}"`,
          )
        }
        const rel = segments.slice(rowPrefix.length)
        return rel.length === 0
          ? unsupported('cannot lower the whole row to a single SQL column')
          : Result.succeed([SqlPiece.Column({ segments: rel })])
      },
      Call: ({ op, args }) => {
        if (!Node.isForeign(op)) return internalOps[op.id](args, ctx)
        const lowered: Array<Sql> = []
        for (const arg of args) {
          const each = ctx.lower(arg, 'value')
          if (Result.isFailure(each)) return each
          lowered.push(each.success)
        }
        return Result.succeed([SqlPiece.Foreign({ op, args: lowered })])
      },
      // A condition that is null chooses neither branch: `ELSE` would take the second.
      If: ({ cond, then, otherwise }) =>
        Result.flatMap(ctx.lower(cond, 'value'), c =>
          Result.flatMap(ctx.lower(then, observe), t =>
            Result.map(ctx.lower(otherwise, observe), e =>
              // Postgres types an all-NULL CASE as `text`, which breaks boolean/numeric callers;
              // a bare NULL stays `unknown` and coerces to any surrounding SQL type.
              isNullLit(then) && isNullLit(otherwise)
                ? q`NULL`
                : q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, then, t)} WHEN NOT ${c} THEN ${typedArm(ctx.dialect, otherwise, e)} END)`,
            ),
          ),
        ),
      Match: matchNode => {
        const guard = guardOf(matchNode)
        if (Option.isSome(guard)) {
          const { cond, body } = guard.value
          if (ctx.covered) {
            return Result.map(ctx.lower(body, observe), b => typedArm(ctx.dialect, body, b))
          }
          const allowNullCond = matchAllowNull(cond)
          const lowerGuardCond = (): Lowered => {
            if (
              Option.isSome(allowNullCond) &&
              Node.key(allowNullCond.value.target) === Node.key(unwrapGuardBody(body))
            ) {
              // When the guarded body itself refuses (SQL NULL), `allowNull` passes
              // only to yield that same NULL body, never absorbing the refusal.
              return Result.flatMap(ctx.lower(allowNullCond.value.target, 'value'), target =>
                Result.map(
                  ctx.lower(allowNullCond.value.cond, 'truth'),
                  inner =>
                    q`(CASE WHEN (${target} IS NULL) THEN ${typedArm(ctx.dialect, Node.Lit({ value: true }), [SqlPiece.Value({ value: true })])} WHEN NOT (${target} IS NULL) THEN ${inner} END)`,
                ),
              )
            }
            return ctx.lower(cond, 'truth')
          }
          return Result.flatMap(lowerGuardCond(), c =>
            Result.map(ctx.lower(body, observe), b =>
              isNullLit(body)
                ? q`NULL`
                : q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, body, b)} END)`,
            ),
          )
        }
        const { on, cases, otherwise } = matchNode
        return absorb('match', Option.isSome(otherwise) ? [on] : [], ctx, inner =>
          Result.flatMap(inner.lower(on, 'value'), rawTarget => {
            const target = matchTarget(ctx, on, rawTarget)
            const allNull =
              cases.every(([, branch]) => isNullLit(branch)) &&
              Option.match(otherwise, { onNone: () => true, onSome: isNullLit })
            const arms: Array<Sql> = []
            for (const [value, branch] of cases) {
              const when = literal(value)
              if (Result.isFailure(when)) return when
              const then = ctx.lower(branch, observe)
              if (Result.isFailure(then)) return then
              arms.push(q`WHEN ${when.success} THEN ${typedArm(ctx.dialect, branch, then.success)}`)
            }
            const rest = Option.match(otherwise, {
              onNone: (): Lowered => Result.succeed([]),
              onSome: fallback =>
                Result.map(
                  ctx.lower(fallback, observe),
                  f => q` ELSE ${typedArm(ctx.dialect, fallback, f)}`,
                ),
            })
            return Result.map(rest, e =>
              allNull
                ? q`NULL`
                : ctx.covered
                  ? q`(CASE ${target} ${joined(arms, ' ')}${e} END)`
                  : guardOperands(
                      ctx.dialect,
                      [[on, rawTarget]],
                      q`(CASE ${target} ${joined(arms, ' ')}${e} END)`,
                      { nul: true, nan: false },
                    ),
            )
          }),
        )
      },
      Opaque: ({ name }) => unsupported(`cannot lower opaque term "${name}" to SQL`),
      Rows: rows =>
        Option.isSome(body)
          ? unsupported('nested rows are not lowered to SQL')
          : lowerRows(rows, ctx),
    })
  }
  return lowerAt(node, options.observe ?? 'truth', coveredBody)
}

const relatedRows = (
  rows: Node.Rows,
  rowPrefix: ReadonlyArray<string>,
): Result.Result<
  Pick<Extract<SqlPiece, { readonly _tag: 'Rows' }>, 'fold' | 'relation' | 'of' | 'op'>,
  SqlUnsupportedError
> =>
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
      if (!Node.$is('Path')(of) || !Path.isPrefix(rowPrefix, of.segments)) {
        return unsupported(`rows.${fold} over related rows of a row that is not the one asked of`)
      }
      return Result.succeed({
        fold,
        relation,
        of: of.segments.slice(rowPrefix.length),
        ...(rows.op === undefined ? {} : { op: rows.op }),
      })
    },
  })

type RelatedRows = Result.Result.Success<ReturnType<typeof relatedRows>>

const eachContext = (
  ctx: LoweringContext,
  lowerEach: NonNullable<LoweringContext['lowerEach']>,
  binder: Node.Binder,
): LoweringContext => ({
  dialect: ctx.dialect,
  observe: 'value',
  lower: (node, observe = 'value') => lowerEach(binder, node, observe),
  lowerCovered: (node, observe = 'value') => lowerEach(binder, node, observe, true),
})

const numericFold = (fold: Node.RowsFold): boolean =>
  fold === 'sum' || fold === 'min' || fold === 'max'

const eachRefusal = (
  node: Node.Node,
  ctx: LoweringContext,
  numeric: boolean,
): Option.Option<Sql> => {
  const check = refusedSql(node, ctx)
  if (!numeric || !mayBeNaN(node) || Option.isNone(check)) return check
  // The fold rejects non-finite numeric contributions before it aggregates them.
  const sql = bare(ctx, node)
  if (Result.isFailure(sql)) return Option.none()
  const nonFinite = combineChecks(nonFiniteScreens(ctx.dialect, [[node, sql.success]]))
  return Option.some(
    check.value.length === 0
      ? nonFinite
      : q`(CASE WHEN ${check.value} THEN TRUE ELSE ${falseIfNull(nonFinite)} END)`,
  )
}

/** A decisive test wins over refusal, and refusal wins over every other test. */
const quantifiedStatus = (related: RelatedRows, check: Sql, test: Sql): Sql => [
  SqlPiece.Rows({
    ...related,
    fold: 'max',
    where: Option.none(),
    value: Option.some(
      q`(CASE WHEN ${check} THEN 1 WHEN (${test}) IS ${related.fold === 'any' ? 'TRUE' : 'NOT TRUE'} THEN 2 ELSE 0 END)`,
    ),
  }),
]

const anyBodyRefusal = (related: RelatedRows, where: Sql, value: Sql, test: Sql): Sql => {
  const check =
    value.length === 0
      ? where
      : test.length === 0
        ? value
        : q`(CASE${where.length === 0 ? [] : q` WHEN ${where} THEN TRUE`} WHEN (${test}) IS TRUE THEN ${falseIfNull(value)} ELSE FALSE END)`
  return check.length === 0
    ? []
    : [SqlPiece.Rows({ ...related, fold: 'any', where: Option.some(check), value: Option.none() })]
}

const rowsRefusal = (rows: Node.Rows, ctx: LoweringContext): Option.Option<Sql> => {
  if (
    ctx.lowerEach === undefined ||
    ctx.rowPrefix === undefined ||
    rows.fold === 'reduce' ||
    rows.fold === 'sum'
  ) {
    return Option.none()
  }
  const related = relatedRows(rows, ctx.rowPrefix)
  if (Result.isFailure(related)) return Option.none()
  const each = eachContext(ctx, ctx.lowerEach, rows.binder)
  const where = Option.isNone(rows.where)
    ? Option.some([])
    : eachRefusal(rows.where.value, each, false)
  const value = Option.isNone(rows.value)
    ? Option.some([])
    : eachRefusal(rows.value.value, each, numericFold(rows.fold))
  if (Option.isNone(where) || Option.isNone(value)) return Option.none()
  const test = Option.isNone(rows.where) ? Result.succeed([]) : bare(each, rows.where.value)
  if (Result.isFailure(test)) return Option.none()
  if (rows.fold === 'any' || rows.fold === 'every') {
    return Option.some(
      where.value.length === 0
        ? []
        : q`(${quantifiedStatus(related.success, where.value, test.success)} = 1)`,
    )
  }
  return Option.some(anyBodyRefusal(related.success, where.value, value.value, test.success))
}

/** Lower a related fold, keeping the refusal test in the scope of its related rows. */
const lowerRows = (rows: Node.Rows, ctx: LoweringContext): Lowered => {
  const { lowerEach, rowPrefix } = ctx
  if (lowerEach === undefined || rowPrefix === undefined)
    return unsupported('missing related row scope')
  const result = relatedRows(rows, rowPrefix)
  if (Result.isFailure(result)) return Result.fail(result.failure)
  const related = result.success
  const quantified = related.fold === 'any' || related.fold === 'every'
  const each = eachContext(ctx, lowerEach, rows.binder)
  const bodyCheck = (part: Option.Option<Node.Node>, numeric = false): Lowered => {
    if (Option.isNone(part)) return Result.succeed([])
    const check = eachRefusal(part.value, each, numeric)
    return Option.isSome(check)
      ? Result.succeed(check.value)
      : refuseAbsorbed(`rows.${rows.fold}`, part.value)
  }
  const whereCheck =
    ctx.covered || (quantified && ctx.observe === 'truth')
      ? Result.succeed([])
      : bodyCheck(rows.where)
  if (Result.isFailure(whereCheck)) return whereCheck
  const valueCheck =
    ctx.covered || quantified ? Result.succeed([]) : bodyCheck(rows.value, numericFold(rows.fold))
  if (Result.isFailure(valueCheck)) return valueCheck
  const lowerPart = (part: Option.Option<Node.Node>, observe: SqlObserve, check: Sql) =>
    Option.match(part, {
      onNone: () => Result.succeed(Option.none<Sql>()),
      onSome: each =>
        Result.map(lowerEach(rows.binder, each, observe, ctx.covered || check.length > 0), sql =>
          Option.some(
            observe === 'truth' || numericFold(rows.fold) ? typedArm(ctx.dialect, each, sql) : sql,
          ),
        ),
    })
  const where = lowerPart(rows.where, 'truth', whereCheck.success)
  if (Result.isFailure(where)) return Result.fail(where.failure)
  const test = Option.getOrElse(where.success, () => [])
  if (quantified && whereCheck.success.length > 0) {
    const status = quantifiedStatus(related, whereCheck.success, test)
    const decisive = related.fold === 'any'
    return Result.succeed(
      q`(CASE ${status} WHEN 1 THEN NULL WHEN 2 THEN ${decisive ? 'TRUE' : 'FALSE'} ELSE ${decisive ? 'FALSE' : 'TRUE'} END)`,
    )
  }
  return Result.map(lowerPart(rows.value, 'value', valueCheck.success), value =>
    nullOnRefusal(anyBodyRefusal(related, whereCheck.success, valueCheck.success, test), [
      SqlPiece.Rows({ ...related, where: where.success, value }),
    ]),
  )
}
