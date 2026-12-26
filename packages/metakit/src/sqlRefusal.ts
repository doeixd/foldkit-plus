/** SQL refusal tests and the related rows they read. */
import { Option, Result } from 'effect'
import { guardOf } from './fnGuard.js'
import { isShift } from './ops/num.js'
import { mulScaledRefusalChunks } from './sqlMulScaled.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Node from './node.js'
import { foreignArgsWithin } from './build.js'
import {
  checkArgDomain,
  checkOperandKinds,
  describeOperand,
  kindsOf,
  refuseAbsorbed,
  sameKind,
} from './sqlOperandKinds.js'
import { anyBodyRefusal, numericFold, quantifiedStatus, relatedRows } from './sqlRelatedRows.js'
import {
  Sql,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  rowsPiece,
  sqlBool,
  sqlIsFalse,
  sqlIsTrue,
  type SqlObserve,
  type SqlContext,
  type LoweringContext,
} from './sqlPieces.js'
import { exactValue, withSqliteBinary } from './sqlExact.js'
import {
  arithmeticOperators,
  integerDivisionSafe,
  isNullLit,
  isSafeBounded,
  mayBeNaN,
  mayHoldNul,
  mayRefuse,
} from './passes/shape.js'
import { operandKind } from './passes/shapeKind.js'
import { integerArithmetic, needleKind } from './sqlShapes.js'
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

/**
 * `refusalChecks` of an operand whose NULL `operator` would use as a value:
 * where the lowering cannot tell, the operand is not lowered.
 */
export const knownRefusal = (
  operator: string,
  operand: Node.Node,
  ctx: LoweringContext,
): Result.Result<RefusalChecks, LowerUnsupportedError> => {
  const checks = refusalChecks(operand, ctx)
  if (Option.isSome(checks)) return Result.succeed(checks.value)
  // Report a more specific refusal from a nested absorbing position if it has one.
  const lowered = ctx.lower(operand)
  if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
  return Option.match(unknownForeign(operand, ctx), {
    onNone: () => refuseAbsorbed(operator, operand),
    onSome: ({ op, call }) =>
      unsupported(
        `${operator}: operand "${describeOperand(operand)}" may refuse where "${Node.foreignName(op)}" does, which SQL would read as NULL; ${totalAdvice(op, ctx)}`,
        call,
      ),
  })
}

/** The first call of a custom operation in `node` whose refusal the lowering cannot tell. */
const unknownForeign = (
  node: Node.Node,
  ctx: LoweringContext,
): Option.Option<{ op: Node.ForeignOp; call: Node.Call }> => {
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
        ? Option.some({ op: call.op, call })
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

const whenTrue = (cond: Sql, t: Sql): ReadonlyArray<Sql> =>
  cond.length === 0 ? [] : [q`WHEN ${cond} THEN ${t}`]

const whenClause = (cond: Sql, t: Sql): Sql =>
  cond.length === 0 ? Sql.empty : q` WHEN ${cond} THEN ${t}`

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
      args.map((arg, i) => [
        Node.termKey(arg),
        [arg, inputs[i]!] satisfies readonly [Node.Node, Sql],
      ]),
    ).values(),
  ]
  const inheritedSql = combineChecks(inherited)
  const nonFiniteSql = combineChecks(nonFiniteScreens(ctx.dialect, operands))
  const [left, right] = inputs
  const operator = arithmeticOperators.get(node.op.id)
  const scaled = node.op.id === 'num.mulScaled'
  const wide = scaled
    ? []
    : operands.filter(([arg]) => !isSafeBounded(arg)).map(([, sql]) => outsideSafe(sql))
  const absent =
    scaled || wide.length > 0
      ? operands
          .filter(([arg]) => !Node.$is('Lit')(arg) || isNullLit(arg))
          .map(([, sql]) => q`(${sql} IS NULL)`)
      : []
  const d = ctx.dialect
  const t = sqlBool(d, true)
  const f = sqlBool(d, false)
  let resultOutside = f
  if (operator !== undefined) {
    resultOutside = outsideSafe(wideArithmetic(d, args, left!, right!, operator))
    if (d === 'postgres' && operator === '*' && !integerArithmetic(args)) {
      resultOutside = q`(CASE WHEN abs(CAST(${left!} AS double precision)) < 1 AND abs(CAST(${right!} AS double precision)) < 1 THEN ${f} ELSE ${resultOutside} END)`
    }
  } else if (scaled) {
    const shift = node.args[2]
    if (!Node.$is('Lit')(shift) || !isShift(shift.value)) return Option.none()
    resultOutside = writeMulScaled(mulScaledRefusalChunks(d, shift.value), left!, right!)
  }
  const gates = [
    ...whenTrue(inheritedSql, t),
    ...whenTrue(nonFiniteSql, t),
    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN ${f}`]),
    ...(wide.length === 0 ? [] : [q`WHEN ${joined(wide, ' OR ')} THEN ${t}`]),
  ]
  if (gates.length === 0 && node.op.id === 'num.neg') return known()
  const condition = falseIfNull(d, resultOutside)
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
  const d = ctx.dialect
  const gates = [
    ...whenTrue(prior, sqlBool(d, true)),
    ...(absent.length === 0 ? [] : [q`WHEN ${joined(absent, ' OR ')} THEN ${sqlBool(d, false)}`]),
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
  const d = ctx.dialect
  const t = sqlBool(d, true)
  const f = sqlBool(d, false)
  const guard = guardOf(node)
  if (Option.isSome(guard)) {
    const { cond, body } = guard.value
    if (Result.isFailure(checkArgDomain('guard', cond, 'boolean'))) return Option.none()
    const check = refusedSql(cond, ctx)
    const guarded = refusedSql(body, ctx)
    const test = bare(ctx, cond)
    if (Option.isNone(check) || Option.isNone(guarded) || Result.isFailure(test))
      return Option.none()
    return refusalOf(
      node,
      q`(CASE${whenClause(check.value, t)} WHEN ${sqlIsTrue(d, typedArm(d, cond, test.success))} THEN ${falseIfNull(d, guarded.value)} ELSE ${t} END)`,
    )
  }
  return Node.$match(node, {
    Lit: () => refusalOf(node, t),
    Path: () => known(),
    Opaque: () => Option.none(),
    Rows: rows =>
      Option.map(rowsRefusal(rows, ctx), (check): RefusalChecks =>
        check.length === 0 ? [] : [[`refusal:${Node.termKey(rows)}`, check]],
      ),
    If: ({ cond, then, otherwise }) => {
      if (Result.isFailure(checkArgDomain('if', cond, 'boolean'))) return Option.none()
      const condition = refusedSql(cond, ctx)
      const yes = refusedSql(then, ctx)
      const no = refusedSql(otherwise, ctx)
      if (Option.isNone(condition) || Option.isNone(yes) || Option.isNone(no)) return Option.none()
      if (yes.value.length === 0 && no.value.length === 0) return refusalChecks(cond, ctx)
      const test = bare(ctx, cond)
      if (Result.isFailure(test)) return Option.none()
      const c = typedArm(d, cond, test.success)
      return refusalOf(
        node,
        q`(CASE${whenClause(condition.value, t)} WHEN ${sqlIsTrue(d, c)} THEN ${falseIfNull(d, yes.value)} WHEN ${sqlIsFalse(d, c)} THEN ${falseIfNull(d, no.value)} ELSE ${f} END)`,
      )
    },
    Match: match => matchRefusal(match, ctx),
    Call: call => {
      const { op, args } = call
      // A custom operation's own refusal is unknown to SQL, unless the caller's policy lets its
      // `total` claim say it refuses only where an argument does.
      if (Node.isForeign(op)) {
        if (ctx.total?.(op) !== true || !foreignArgsWithin(op, args)) {
          return Option.none()
        }
        return Option.map(Option.all(args.map(arg => refusalChecks(arg, ctx))), checks =>
          checks.flat(),
        )
      }
      if (Result.isFailure(checkOperandKinds(op.id, args))) return Option.none()
      if (
        (op.id === 'eq.is' ||
          op.id === 'eq.in' ||
          op.id === 'eq.equals' ||
          op.id === 'eq.among' ||
          op.id === 'null.coalesce' ||
          op.id === 'arr.has') &&
        Result.isFailure(sameKind(op.id, kindsOf(op.id, args)))
      ) {
        return Option.none()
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
          q`(CASE${whenClause(check, t)} WHEN ${typedArm(d, args[0]!, value.success)} IS NULL THEN ${falseIfNull(d, fallback.value)} ELSE ${f} END)`,
        )
      }
      if (op.id === 'time.startOfMonth' || op.id === 'time.addMonths') {
        return calendarRefusal(call, ctx)
      }
      const { screens } = op
      // An operator that refuses for its operands' values alone, and the two memberships, whose
      // second operand is known here to be a list.
      const screened =
        (screens.nul || screens.nan) &&
        (op.total !== undefined || op.id === 'eq.in' || op.id === 'eq.among')
      const arithmetic =
        arithmeticOperators.has(op.id) || op.id === 'num.neg' || op.id === 'num.mulScaled'
      // SQL division and remainder propagate operand refusals only when their policy and divisor cannot refuse.
      const integerDivision =
        (op.id === 'num.div' || op.id === 'num.rem') && integerDivisionSafe(op.id, args)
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
      for (const arg of args) {
        if (
          !(screens.nul && ctx.dialect === 'sqlite' && mayHoldNul(arg)) &&
          !(screens.nan && ctx.dialect === 'postgres' && mayBeNaN(arg))
        )
          continue
        const lowered = ctx.lower(arg)
        if (Result.isFailure(lowered)) return Option.none()
        operands.push([arg, lowered.success])
      }
      return known([...checks, ...operandScreens(ctx.dialect, operands, screens)])
    },
  })
}

export const matchTarget = (ctx: SqlContext, on: Node.Node, sql: Sql): Sql => {
  const kind = needleKind(on)
  return withSqliteBinary(ctx.dialect, sql, kind === 'text' || kind === 'unknown', true)
}

const matchRefusal = (node: Node.Match, ctx: LoweringContext): Option.Option<RefusalChecks> => {
  const { on, cases, otherwise } = node
  if (Result.isFailure(checkArgDomain('match', on, 'text'))) return Option.none()
  const subject = refusalChecks(on, ctx)
  const branchChecks = Option.all(cases.map(([, branch]) => refusedSql(branch, ctx)))
  const fallback = Option.isSome(otherwise)
    ? refusedSql(otherwise.value, ctx)
    : Option.some(Sql.empty)
  if (Option.isNone(subject) || Option.isNone(branchChecks) || Option.isNone(fallback))
    return Option.none()
  const lowered = bare(ctx, on)
  if (Result.isFailure(lowered)) return Option.none()
  const d = ctx.dialect
  const t = sqlBool(d, true)
  const raw = typedArm(d, on, lowered.success)
  const screens = operandScreens(d, [[on, raw]], { nul: true, nan: false })
  const subjectSql = combineChecks(subject.value)
  const screensSql = combineChecks(screens)
  const checks = [...subject.value, ...screens]
  if (
    Option.isSome(otherwise) &&
    fallback.value.length === 0 &&
    branchChecks.value.every(check => check.length === 0)
  ) {
    if (subjectSql.length > 0 && screensSql.length > 0) {
      return refusalOf(
        node,
        q`(CASE WHEN ${subjectSql} THEN ${t} ELSE ${falseIfNull(d, screensSql)} END)`,
      )
    }
    return known(checks)
  }
  const arms: Array<Sql> = []
  for (const [i, [label]] of cases.entries()) {
    const when = literal(label)
    if (Result.isFailure(when)) return Option.none()
    arms.push(q`WHEN ${exactValue(d, when.success)} THEN ${falseIfNull(d, branchChecks.value[i]!)}`)
  }
  const target = matchTarget(ctx, on, raw)
  const rest = Option.isSome(otherwise) ? falseIfNull(d, fallback.value) : q`(${raw} IS NOT NULL)`
  const branch =
    arms.length === 0 ? rest : q`(CASE ${target} ${joined(arms, ' ')} ELSE ${rest} END)`
  const gates = [...whenTrue(subjectSql, t), ...whenTrue(screensSql, t)]
  return refusalOf(
    node,
    gates.length === 0 ? branch : q`(CASE ${joined(gates, ' ')} ELSE ${branch} END)`,
  )
}

export const eachRefusal = (
  node: Node.Node,
  ctx: LoweringContext,
  numeric: boolean,
  checkNul = false,
): Option.Option<Sql> => {
  const check = refusedSql(node, ctx)
  if (Option.isNone(check)) return check
  const needNonFinite = numeric && mayBeNaN(node)
  const needNul = checkNul && ctx.dialect === 'sqlite' && mayHoldNul(node)
  if (!needNonFinite && !needNul) return check
  const sql = bare(ctx, node)
  if (Result.isFailure(sql)) return Option.none()
  const extraChecks: Array<RefusalCheck> = [
    ...(needNonFinite ? nonFiniteScreens(ctx.dialect, [[node, sql.success]]) : []),
    ...(needNul
      ? operandScreens(ctx.dialect, [[node, sql.success]], { nul: true, nan: false })
      : []),
  ]
  if (extraChecks.length === 0) return check
  const extra = combineChecks(extraChecks)
  return Option.some(
    check.value.length === 0
      ? extra
      : q`(CASE WHEN ${check.value} THEN ${sqlBool(ctx.dialect, true)} ELSE ${falseIfNull(ctx.dialect, extra)} END)`,
  )
}

const rowsRefusal = (rows: Node.Rows, ctx: LoweringContext): Option.Option<Sql> => {
  if (
    ctx.enterEach === undefined ||
    ctx.rowPrefix === undefined ||
    rows.fold.id === 'reduce' ||
    rows.fold.id === 'sum'
  ) {
    return Option.none()
  }
  const related = relatedRows(rows, ctx.rowPrefix, ctx.scopes ?? [])
  if (Result.isFailure(related)) return Option.none()
  const each = ctx.enterEach(rows.binder)
  const where = Option.isNone(rows.where)
    ? Option.some(Sql.empty)
    : eachRefusal(rows.where.value, each, false)
  const valKind = Option.isSome(rows.value) ? operandKind(rows.value.value) : 'null'
  const needNumeric =
    numericFold(rows.fold.id) ||
    (rows.fold.id === 'countDistinct' && (valKind === 'number' || valKind === 'unknown'))
  const needNul = rows.fold.id === 'countDistinct' && (valKind === 'text' || valKind === 'unknown')
  const value = Option.isNone(rows.value)
    ? Option.some(Sql.empty)
    : eachRefusal(rows.value.value, each, needNumeric, needNul)
  if (Option.isNone(where) || Option.isNone(value)) return Option.none()
  const test = Option.isNone(rows.where) ? Result.succeed(Sql.empty) : bare(each, rows.where.value)
  if (Result.isFailure(test)) return Option.none()
  if (rows.fold.id === 'any' || rows.fold.id === 'every') {
    return Option.some(
      where.value.length === 0
        ? Sql.empty
        : q`(${quantifiedStatus(ctx.dialect, related.success, where.value, test.success)} = 1)`,
    )
  }
  const body = anyBodyRefusal(ctx.dialect, related.success, where.value, value.value, test.success)
  if (rows.fold.id === 'the') {
    const tooMany = q`(${rowsPiece({
      ...related.success,
      fold: 'count',
      where: Option.isNone(rows.where) ? Option.none() : Option.some(test.success),
      value: Option.none(),
    })} > 1)`
    return Option.some(body.length === 0 ? tooMany : q`(${body} OR ${tooMany})`)
  }
  return Option.some(body)
}
