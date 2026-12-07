/**
 * The one lowering of expressions to SQL, shared by `@doeixd/metakit/sql` (text and
 * parameters) and `@doeixd/metakit/drizzle` (Drizzle `SQL`).
 *
 * It produces pieces (text, a value to bind, a column read) in the order they
 * are written, so a term written twice binds its values twice and a
 * placeholder can never part from its parameter. A reader renders the pieces
 * with its own column and bind strategy.
 */
import { Option, Result, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import { present } from './schemaAdmits.js'
import * as Path from './path.js'
import {
  type SqlDialect,
  SqlPiece,
  type Sql,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  isBareNull,
  markArgument,
  markUntyped,
  type SqlObserve,
  type SqlLowerer,
  type SqlUnsupportedError,
  type LoweringContext,
} from './sqlPieces.js'
import { isAlwaysInteger } from './ops/integerTerm.js'
import {
  elementKind,
  foreignCallArgsWithin,
  matchAllowNull,
  operandKind,
  reduceInputWithin,
  unwrapGuardBody,
} from './sqlShapes.js'
import { knownRefusal, absorb, matchTarget, eachRefusal } from './sqlRefusal.js'
import {
  checkArgDomain,
  checkOperandKinds,
  describeOperand,
  refuseAbsorbed,
} from './sqlOperandKinds.js'
import {
  relatedRows,
  eachContext,
  numericFold,
  quantifiedStatus,
  anyBodyRefusal,
} from './sqlRelatedRows.js'
import { combineChecks, nullOnRefusal, typedArm, guardOperands } from './sqlBuilders.js'
import { internalOps } from './sqlOperators.js'

export {
  literal,
  SqlPiece,
  SqlUnsupportedError,
  type RelatedFold,
  type Sql,
  type SqlContext,
  type SqlDialect,
  type SqlLowerer,
  type SqlObserve,
} from './sqlPieces.js'

export const sqlOps: Readonly<Record<Node.CoreOpId, SqlLowerer>> = internalOps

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
    /** The SQL is a `CHECK`, which holds no subquery. */
    readonly check?: boolean
    /** Which custom operations' `total` claim the caller's policy lets the lowering read. */
    readonly total?: (op: Node.ForeignOp) => boolean
  },
): Lowered => lowerExpression(node, options, Option.none())

type LoweringOptions = Omit<Parameters<typeof lowerNode>[1], 'observe'>

/**
 * Single emitter for boolean SQL predicate positions (`toWhere`, `toCheck`,
 * `transition.when`, `rows.where`): checks that `node` has boolean domain
 * before lowering in truth-observing context.
 */
export const lowerPredicate = (
  node: Node.Node,
  options: LoweringOptions,
  context = 'predicate',
): Lowered =>
  Result.flatMap(checkArgDomain(context, node, 'boolean'), () =>
    lowerNode(node, { ...options, observe: 'truth' }),
  )

/**
 * The SQL true where `node` refuses, for a place that would use the NULL a
 * refusal lowers to as a value (an aggregate, an `UPDATE`, an operation that
 * handles null itself): empty where it cannot refuse, and `SqlUnsupportedError`
 * naming it under `operator` where the lowering cannot tell.
 */
export const lowerRefusal = (
  node: Node.Node,
  options: LoweringOptions,
  operator: string,
): Lowered =>
  Result.map(
    knownRefusal(operator, node, lowering(options, Option.none()).contextAt('value')),
    combineChecks,
  )

/** `node`'s value and `lowerRefusal` of it, the value lowered as that test covers it. */
export const lowerKept = (
  node: Node.Node,
  options: LoweringOptions,
  operator: string,
): Result.Result<{ readonly value: Sql; readonly refused: Sql }, SqlUnsupportedError> =>
  Result.flatMap(lowerRefusal(node, options, operator), refused =>
    Result.map(
      lowering(options, Option.none()).lowerAt(node, 'value', refused.length > 0),
      value => ({ value, refused }),
    ),
  )

const armKind = (node: Node.Node): string => {
  const base = operandKind(node)
  if (base !== 'unknown') return base
  const element = elementKind(node)
  return element === 'unknown' ? 'unknown' : `list:${element}`
}

const isStructPath = (node: Node.Node): boolean =>
  Node.$is('Path')(node) && Option.exists(node.ast, holdsStruct)

/**
 * Refuse a conditional whose arms are known to differ in kind (a number and
 * text), mix lists with scalars, or carry an unknown kind: a SQL value has one
 * type, so Postgres refuses the `CASE` and a cast to a common type would change
 * the value evaluation gives.
 */
const oneKind = (
  operator: string,
  arms: ReadonlyArray<Node.Node>,
): Result.Result<void, SqlUnsupportedError> => {
  const nonNull = arms.map(armKind).filter(kind => kind !== 'null')
  const hasList = nonNull.some(kind => kind.startsWith('list:'))
  const kinds = new Set(
    hasList && nonNull.every(kind => kind.startsWith('list:'))
      ? nonNull.filter(kind => kind !== 'list:null')
      : nonNull,
  )
  if (hasList && kinds.size === 0) {
    return unsupported(
      `${operator}: its list arms hold no typed element, and SQL has no element type for an empty list`,
    )
  }
  if (kinds.has('unknown') && kinds.size === 1 && !arms.some(isStructPath)) {
    return unsupported(
      `${operator}: its arms have an unknown kind of value, and a SQL value has one type`,
    )
  }
  return kinds.size > 1
    ? unsupported(
        `${operator}: its arms are different kinds of value (${[...kinds].join(', ')}), and a SQL value has one type`,
      )
    : Result.succeed(undefined)
}

/**
 * A flattened table keeps a struct's fields as columns and none for the struct,
 * and evaluation's equality and null handling of a record (missing optional
 * keys, a struct that holds null) have no one column to lower to: only
 * `null.isNull` reads a struct, through `sqlPresence`, before it reaches here.
 */
const holdsStruct = (ast: SchemaAST.AST): boolean =>
  present(ast).some(member => SchemaAST.isObjects(member) && member.propertySignatures.length > 0)

/** A segment naming a position of a list, as a path into a tuple does: `0`, `1`, … */
const POSITION = /^(0|[1-9]\d*)$/

const structRead = (segments: ReadonlyArray<string>): string =>
  `a read of the struct "${Path.format(segments)}": a flattened table has a column for each of its fields and none for the struct; read a field of it, or ask whether it is null`

const lowerExpression = (
  node: Node.Node,
  options: Parameters<typeof lowerNode>[1],
  body: Option.Option<Node.Binder>,
  coveredBody?: boolean,
): Lowered => lowering(options, body).lowerAt(node, options.observe ?? 'truth', coveredBody)

const lowering = (options: LoweringOptions, body: Option.Option<Node.Binder>) => {
  const contextAt = (observe: SqlObserve, covered?: boolean): LoweringContext => ({
    dialect: options.dialect,
    observe,
    ...(covered ? { covered } : {}),
    ...(options.check === true ? { check: true } : {}),
    ...(options.total === undefined ? {} : { total: options.total }),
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
  })
  const lowerAt = (current: Node.Node, observe: SqlObserve, covered?: boolean): Lowered => {
    const ctx = contextAt(observe, covered)
    return Node.$match(current, {
      Lit: ({ value }) => literal(value),
      Path: ({ segments, bound, ast }) => {
        if (bound !== undefined) {
          if (!Option.exists(body, binder => binder === bound)) {
            return unsupported('a read of an element bound outside the body being lowered')
          }
          if (segments.length === 0) {
            return unsupported('cannot lower a whole related row to a single SQL column')
          }
          if (segments.some(segment => POSITION.test(segment))) {
            return unsupported(
              `arr.at: "${Path.format(segments)}" reads a position of a list or tuple held in one column, which SQL does not read`,
            )
          }
          return Option.exists(ast, holdsStruct)
            ? unsupported(structRead(segments))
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
        if (rel.length === 0)
          return unsupported('cannot lower the whole row to a single SQL column')
        // A tuple's position (`pair.0`): the tuple is one column, held as a list is.
        if (rel.some(segment => POSITION.test(segment))) {
          return unsupported(
            `arr.at: "${Path.format(segments)}" reads a position of a list or tuple held in one column, which SQL does not read`,
          )
        }
        return Option.exists(ast, holdsStruct)
          ? unsupported(structRead(segments))
          : Result.succeed([SqlPiece.Column({ segments: rel })])
      },
      Call: ({ op, args }) => {
        if (!Node.isForeign(op)) {
          return Result.flatMap(checkOperandKinds(op.id, args), () =>
            Result.map(internalOps[op.id](args, ctx), markUntyped),
          )
        }
        if (!foreignCallArgsWithin(op, args)) {
          return unsupported(
            `${Node.foreignName(op)}: an argument of it is not known to be within its argument Schema`,
          )
        }
        const call = (inner: LoweringContext): Lowered => {
          const lowered: Array<Sql> = []
          for (const arg of args) {
            const each = inner.lower(arg, 'value')
            if (Result.isFailure(each)) return each
            lowered.push(Node.$is('Lit')(arg) ? markArgument(each.success) : each.success)
          }
          return Result.succeed(markUntyped([SqlPiece.Foreign({ op, args: lowered })]))
        }
        // An operation that handles null itself would read a refused argument's NULL as null.
        return op.nulls === 'own' ? absorb(Node.foreignName(op), args, ctx, call) : call(ctx)
      },
      // A condition that is null chooses neither branch: `ELSE` would take the second.
      If: ({ cond, then, otherwise }) =>
        Result.flatMap(checkArgDomain('if', cond, 'boolean'), () =>
          Result.flatMap(
            Result.flatMap(oneKind('if', [then, otherwise]), () => ctx.lower(cond, 'value')),
            c =>
              Result.flatMap(ctx.lower(then, observe), t =>
                Result.map(ctx.lower(otherwise, observe), e =>
                  // Postgres types an all-NULL CASE as `text`, which breaks boolean/numeric callers;
                  // a bare NULL stays `unknown` and coerces to any surrounding SQL type.
                  isBareNull(t) && isBareNull(e)
                    ? q`NULL`
                    : q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, then, t)} WHEN NOT ${c} THEN ${typedArm(ctx.dialect, otherwise, e)} END)`,
                ),
              ),
          ),
        ),
      Match: matchNode => {
        const guard = guardOf(matchNode)
        if (Option.isSome(guard)) {
          const { cond, body } = guard.value
          const condDomain = checkArgDomain('guard', cond, 'boolean')
          if (Result.isFailure(condDomain)) return Result.fail(condDomain.failure)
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
              isBareNull(b)
                ? q`NULL`
                : q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, body, b)} END)`,
            ),
          )
        }
        const { on, cases, otherwise } = matchNode
        if (cases.length > 0) {
          const subjectKind = checkArgDomain('match', on, 'text')
          if (Result.isFailure(subjectKind)) return Result.fail(subjectKind.failure)
        }
        const kinds = oneKind('match', [
          ...cases.map(([, branch]) => branch),
          ...Option.toArray(otherwise),
        ])
        if (Result.isFailure(kinds)) return Result.fail(kinds.failure)
        return absorb('match', Option.isSome(otherwise) ? [on] : [], ctx, inner =>
          Result.flatMap(inner.lower(on, 'value'), rawTarget => {
            const target = matchTarget(ctx, on, rawTarget)
            const arms: Array<Sql> = []
            let allNull = true
            for (const [value, branch] of cases) {
              const when = literal(value)
              if (Result.isFailure(when)) return when
              const then = ctx.lower(branch, observe)
              if (Result.isFailure(then)) return then
              if (!isBareNull(then.success)) allNull = false
              arms.push(q`WHEN ${when.success} THEN ${typedArm(ctx.dialect, branch, then.success)}`)
            }
            const rest = Option.match(otherwise, {
              onNone: (): Lowered => Result.succeed([]),
              onSome: fallback =>
                Result.map(ctx.lower(fallback, observe), f => {
                  if (!isBareNull(f)) allNull = false
                  return typedArm(ctx.dialect, fallback, f)
                }),
            })
            return Result.map(rest, e => {
              if (allNull) return q`NULL`
              // With no case the default is the answer: `CASE x ELSE … END` is not SQL.
              const body =
                arms.length === 0
                  ? e
                  : q`(CASE ${target} ${joined(arms, ' ')}${e.length === 0 ? [] : q` ELSE ${e}`} END)`
              return ctx.covered
                ? body
                : guardOperands(ctx.dialect, [[on, rawTarget]], body, { nul: true, nan: false })
            })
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
  return { lowerAt, contextAt }
}

/** Lower a related fold, keeping the refusal test in the scope of its related rows. */
const lowerRows = (rows: Node.Rows, ctx: LoweringContext): Lowered => {
  const { lowerEach, rowPrefix } = ctx
  if (lowerEach === undefined || rowPrefix === undefined)
    return unsupported('missing related row scope')
  const result = relatedRows(rows, rowPrefix)
  if (Result.isFailure(result)) return Result.fail(result.failure)
  const related = result.success
  // Evaluation adds fractions in the order it holds the rows, and the total depends on it
  // (`1e16 + 1 - 1e16` is 0, `1e16 - 1e16 + 1` is 1); a sum of safe integers is exact.
  if (related.fold === 'sum' && Option.exists(rows.value, value => !isAlwaysInteger(value))) {
    return unsupported(
      'rows.sum over related rows of a value that may hold a fraction: its total depends on the order of the rows, which SQL does not keep',
    )
  }
  if ((related.fold === 'min' || related.fold === 'max') && Option.isSome(rows.value)) {
    const kind = operandKind(rows.value.value)
    if (kind !== 'number' && kind !== 'null') {
      return unsupported(
        `rows.${related.fold} over related rows requires a numeric value, got ${kind}`,
      )
    }
  }
  if (related.fold === 'reduce') {
    const claims = related.op?.claims
    if (
      related.op === undefined ||
      claims?.commutative !== true ||
      claims.associative !== true ||
      claims.identity === undefined ||
      claims.identity.side !== 'both'
    ) {
      return unsupported(
        'rows.reduce over related rows requires an operation claiming commutative, associative, and a two-sided identity',
      )
    }
    if (Option.isSome(rows.value) && !reduceInputWithin(related.op, rows.value)) {
      return unsupported(
        `rows.reduce over "${Node.foreignName(related.op)}": element "${describeOperand(rows.value.value)}" is not proven within its declared argument Schema`,
      )
    }
  }
  if (Option.isSome(rows.where)) {
    const whereDomain = checkArgDomain('rows.where', rows.where.value, 'boolean')
    if (Result.isFailure(whereDomain)) return Result.fail(whereDomain.failure)
  }
  const quantified = related.fold === 'any' || related.fold === 'every'
  const each = eachContext(ctx, lowerEach, rows.binder)
  const bodyCheck = (part: Option.Option<Node.Node>, numeric = false): Lowered => {
    if (Option.isNone(part)) return Result.succeed([])
    const check = eachRefusal(part.value, each, numeric)
    return Option.isSome(check)
      ? Result.succeed(check.value)
      : refuseAbsorbed(`rows.${rows.fold.id}`, part.value)
  }
  const whereCheck =
    ctx.covered || (quantified && ctx.observe === 'truth')
      ? Result.succeed([])
      : bodyCheck(rows.where)
  if (Result.isFailure(whereCheck)) return whereCheck
  const valueCheck =
    ctx.covered || quantified
      ? Result.succeed([])
      : bodyCheck(rows.value, numericFold(rows.fold.id))
  if (Result.isFailure(valueCheck)) return valueCheck
  const lowerPart = (
    part: Option.Option<Node.Node>,
    observe: SqlObserve,
    check: Sql,
    allowCovered = true,
  ) =>
    Option.match(part, {
      onNone: () => Result.succeed(Option.none<Sql>()),
      onSome: each =>
        Result.map(
          lowerEach(rows.binder, each, observe, allowCovered && (ctx.covered || check.length > 0)),
          sql =>
            Option.some(
              observe === 'truth' || numericFold(rows.fold.id)
                ? typedArm(ctx.dialect, each, sql)
                : sql,
            ),
        ),
    })
  const where = lowerPart(
    rows.where,
    'truth',
    whereCheck.success,
    !quantified || whereCheck.success.length > 0,
  )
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
