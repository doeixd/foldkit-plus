/** The SQL test of when a term refuses, and the lowering of related rows that refusal reads. */
import { Option, Result } from 'effect'
import { guardOf } from './fnGuard.js'
import { isShift } from './ops/num.js'
import { mulScaledRefusalChunks } from './sqlMulScaled.js'
import * as Node from './node.js'
import { argsWithinSchemas } from './ops/lawsForeign.js'
import { baseView } from './ops/residualize.js'
import * as Path from './path.js'
import {
  SqlUnsupportedError,
  SqlPiece,
  isRelatedFold,
  type Sql,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  type SqlObserve,
  type SqlContext,
  type LoweringContext,
} from './sqlPieces.js'
import {
  isNullLit,
  mayRefuse,
  arithmeticOperators,
  isBoundedSafe,
  mayHoldNul,
  mayBeNaN,
  needleKind,
  operandKind,
  elementKind,
  type OperandKind,
} from './sqlShapes.js'
import {
  type RefusalCheck,
  type RefusalChecks,
  combineChecks,
  nullOnRefusal,
  typedArm,
  outsideSafe,
  operandScreens,
  nonFiniteScreens,
  known,
  refusalOf,
  falseIfNull,
  bare,
  wideArithmetic,
  writeMulScaled,
  startOfMonthSql,
  addMonthsSql,
} from './sqlBuilders.js'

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
    Rows: ({ fold: { id: fold } }) => `rows.${fold}`,
  })
}

export const refuseAbsorbed = (
  operator: string,
  operand: Node.Node,
): Result.Result<never, SqlUnsupportedError> =>
  unsupported(
    `${operator}: operand "${describeOperand(operand)}" may refuse, which SQL would read as NULL; bound its operands or use f.bare`,
  )

/**
 * Refuse a call whose operands are of different kinds, or of one its Schema
 * does not give: evaluation tells `1` from `true`, where SQLite stores true as
 * 1 and Postgres raises. Each operand is named with what it holds.
 */
export const sameKind = (
  operator: string,
  operands: ReadonlyArray<readonly [operand: string, kind: OperandKind]>,
): Result.Result<void, SqlUnsupportedError> => {
  const kinds = new Set(operands.map(([, kind]) => kind).filter(kind => kind !== 'null'))
  if (!kinds.has('unknown') && kinds.size <= 1) return Result.succeed(undefined)
  const listed = operands.map(([operand, kind]) => `"${operand}" (${kind})`).join(', ')
  return unsupported(
    kinds.has('unknown')
      ? `${operator}: the kind of an operand is not known from its Schema, which SQL needs to compare as evaluation does: ${listed}`
      : `${operator}: operands of different kinds, which evaluation tells apart and SQL does not: ${listed}`,
  )
}

/** Each operand of a call of `id` as `sameKind` names it, with its kind; a list's by its elements. */
export const kindsOf = (
  id: Node.CoreOpId,
  args: ReadonlyArray<Node.Node>,
): ReadonlyArray<readonly [operand: string, kind: OperandKind]> => {
  if (id === 'arr.has') {
    return [
      [`elements of ${describeOperand(args[0]!)}`, elementKind(args[0]!)],
      [describeOperand(args[1]!), operandKind(args[1]!)],
    ]
  }
  const named = (arg: Node.Node) => [describeOperand(arg), operandKind(arg)] as const
  if (id !== 'eq.in' && id !== 'eq.among') return args.map(named)
  // A list that is not a literal is refused by the lowering itself, and a needle beside no
  // candidate but null is compared with nothing.
  const list = args[1]!
  const candidates: ReadonlyArray<unknown> =
    Node.$is('Lit')(list) && Array.isArray(list.value) ? list.value : []
  if (candidates.every(value => value === null || value === undefined)) return []
  return [named(args[0]!), ...candidates.map(value => named(Node.Lit({ value })))]
}

/**
 * `refusalChecks` of an operand whose NULL `operator` would use as a value:
 * where the lowering cannot tell, the operand is not lowered.
 */
export const knownRefusal = (
  operator: string,
  operand: Node.Node,
  ctx: LoweringContext,
): Result.Result<RefusalChecks, SqlUnsupportedError> => {
  const checks = refusalChecks(operand, ctx)
  if (Option.isSome(checks)) return Result.succeed(checks.value)
  // Report a more specific refusal from a nested absorbing position if it has one.
  const lowered = ctx.lower(operand)
  if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
  return Option.match(unknownForeign(operand, ctx), {
    onNone: () => refuseAbsorbed(operator, operand),
    onSome: op =>
      unsupported(
        `${operator}: operand "${describeOperand(operand)}" may refuse where "${Node.foreignName(op)}" does, which SQL would read as NULL; ${totalAdvice(op, ctx)}`,
      ),
  })
}

/** The first call of a custom operation in `node` whose refusal the lowering cannot tell. */
const unknownForeign = (node: Node.Node, ctx: LoweringContext): Option.Option<Node.ForeignOp> => {
  const first = (nodes: ReadonlyArray<Node.Node>) =>
    Option.firstSomeOf(nodes.map(each => unknownForeign(each, ctx)))
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
    If: ({ cond, then, otherwise }) => first([cond, then, otherwise]),
    Match: ({ on, cases, otherwise }) =>
      first([on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]),
    Call: call =>
      Node.isForeign(call.op) && Option.isNone(refusalChecks(call, ctx))
        ? Option.some(call.op)
        : first(call.args),
  })
}

/** How the author of `op` and its caller let SQL write its result: a `total` claim the caller's policy reads. */
const totalAdvice = (op: Node.ForeignOp, ctx: LoweringContext): string => {
  const policy =
    'pass rewritePolicy: Expr.RewritePolicy.trusted, or Expr.RewritePolicy.verified(evidence) with the implementations Conformance.checkOperation checked'
  if (op.claims?.total !== true) {
    return `if it cannot refuse where its arguments are within their Schemas, declare claims: { total: true } on it and ${policy}`
  }
  if (ctx.total?.(op) !== true) return `to let SQL read its total claim, ${policy}`
  return 'an argument of it is not known to be within its argument Schema'
}

export const absorb = (
  operator: string,
  operands: ReadonlyArray<Node.Node>,
  ctx: LoweringContext,
  write: (ctx: LoweringContext) => Lowered,
): Lowered => {
  if (ctx.covered) return write(ctx)
  const checks: Array<RefusalCheck> = []
  const covered = new Set<Node.Node>()
  for (const operand of operands) {
    const each = knownRefusal(operator, operand, ctx)
    if (Result.isFailure(each)) return Result.fail(each.failure)
    if (each.success.length > 0) {
      covered.add(operand)
      checks.push(...each.success)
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

const refusedSql = (node: Node.Node, ctx: LoweringContext): Option.Option<Sql> =>
  Option.map(refusalChecks(node, ctx), combineChecks)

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

/**
 * Where `time.startOfMonth` or `time.addMonths` refuses: an operand refuses, or
 * none is null and the day or the result is outside the calendar, where the
 * lowering (`startOfMonthSql`, `addMonthsSql`) gives NULL.
 */
const calendarRefusal = (node: Node.Call, ctx: LoweringContext): Option.Option<RefusalChecks> => {
  const inherited = Option.all(node.args.map(arg => refusalChecks(arg, ctx)))
  const lowered = Result.all(node.args.map(arg => bare(ctx, arg)))
  if (Option.isNone(inherited) || Result.isFailure(lowered)) return Option.none()
  const [day, count] = lowered.success.map((sql, i) => typedArm(ctx.dialect, node.args[i]!, sql))
  const result =
    node.op.id === 'time.addMonths'
      ? addMonthsSql(ctx.dialect, day!, count!)
      : startOfMonthSql(ctx.dialect, day!)
  const prior = combineChecks(inherited.value.flat())
  // A literal that is not null is not tested: Postgres cannot type a parameter that only meets `IS NULL`.
  const absent = node.args
    .map((arg, i) => [arg, lowered.success[i]!] as const)
    .filter(([arg]) => !Node.$is('Lit')(arg) || isNullLit(arg))
    .map(([, sql]) => q`(${sql} IS NULL)`)
  const gates = [
    ...(prior.length === 0 ? [] : [q`WHEN ${prior} THEN TRUE`]),
    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN FALSE`]),
  ]
  const outside = q`(${result} IS NULL)`
  return refusalOf(
    node,
    gates.length === 0 ? outside : q`(CASE ${joined(gates, ' ')} ELSE ${outside} END)`,
  )
}

/**
 * The SQL true where `node` refuses: an empty list where its shape and Schema
 * bounds show it cannot, and none where the lowering cannot tell (a custom
 * operation's own refusal).
 */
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
      // A custom operation's own refusal is unknown to SQL, unless the caller's policy lets its
      // `total` claim say it refuses only where an argument does.
      if (Node.isForeign(op)) {
        if (ctx.total?.(op) !== true || !argsWithinSchemas(baseView, op, args)) {
          return Option.none()
        }
        return Option.map(Option.all(args.map(arg => refusalChecks(arg, ctx))), checks =>
          checks.flat(),
        )
      }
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
      if (op.id === 'time.startOfMonth' || op.id === 'time.addMonths') {
        return calendarRefusal(call, ctx)
      }
      const screened =
        op.id === 'eq.is' ||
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

export const matchTarget = (ctx: SqlContext, on: Node.Node, sql: Sql): Sql =>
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

export const relatedRows = (
  rows: Node.Rows,
  rowPrefix: ReadonlyArray<string>,
): Result.Result<
  Pick<Extract<SqlPiece, { readonly _tag: 'Rows' }>, 'fold' | 'relation' | 'of' | 'op'>,
  SqlUnsupportedError
> =>
  Node.RowsOver.$match(rows.over, {
    List: () =>
      unsupported(
        `rows.${rows.fold.id} over a list: a list held in a column is not lowered to SQL`,
      ),
    Related: ({ of, relation }) => {
      const fold = rows.fold.id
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

export const eachContext = (
  ctx: LoweringContext,
  lowerEach: NonNullable<LoweringContext['lowerEach']>,
  binder: Node.Binder,
): LoweringContext => ({
  dialect: ctx.dialect,
  observe: 'value',
  lower: (node, observe = 'value') => lowerEach(binder, node, observe),
  lowerCovered: (node, observe = 'value') => lowerEach(binder, node, observe, true),
})

export const numericFold = (fold: Node.RowsFold): boolean =>
  fold === 'sum' || fold === 'min' || fold === 'max'

export const eachRefusal = (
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
export const quantifiedStatus = (related: RelatedRows, check: Sql, test: Sql): Sql => [
  SqlPiece.Rows({
    ...related,
    fold: 'max',
    where: Option.none(),
    value: Option.some(
      q`(CASE WHEN ${check} THEN 1 WHEN (${test}) IS ${related.fold === 'any' ? 'TRUE' : 'NOT TRUE'} THEN 2 ELSE 0 END)`,
    ),
  }),
]

export const anyBodyRefusal = (related: RelatedRows, where: Sql, value: Sql, test: Sql): Sql => {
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
    rows.fold.id === 'reduce' ||
    rows.fold.id === 'sum'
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
    : eachRefusal(rows.value.value, each, numericFold(rows.fold.id))
  if (Option.isNone(where) || Option.isNone(value)) return Option.none()
  const test = Option.isNone(rows.where) ? Result.succeed([]) : bare(each, rows.where.value)
  if (Result.isFailure(test)) return Option.none()
  if (rows.fold.id === 'any' || rows.fold.id === 'every') {
    return Option.some(
      where.value.length === 0
        ? []
        : q`(${quantifiedStatus(related.success, where.value, test.success)} = 1)`,
    )
  }
  return Option.some(anyBodyRefusal(related.success, where.value, value.value, test.success))
}
