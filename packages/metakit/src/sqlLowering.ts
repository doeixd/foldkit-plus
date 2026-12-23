/**
 * The one lowering of expressions to SQL, shared by `@doeixd/metakit/sql` (text and
 * parameters) and `@doeixd/metakit/drizzle` (Drizzle `SQL`).
 *
 * It produces pieces (text, a value to bind, a column read) in the order they
 * are written, so a term written twice binds its values twice and a
 * placeholder can never part from its parameter. A reader renders the pieces
 * with its own column and bind strategy.
 */
import { weightRefusal } from './sqlDepth.js'
import { atNode, sourced } from './sqlSource.js'
import { Option, Result, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import { run as runFront, standard as defaultFront } from './passes/front.js'
import { membersDroppingChecks } from './absenceShape.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { lowerPosition } from './sqlElementAt.js'
import {
  type SqlDialect,
  type Lowered,
  unsupported,
  q,
  joined,
  literal,
  columnPiece,
  eachPiece,
  foreignPiece,
  rowsPiece,
  isBareNull,
  markArgument,
  markUntyped,
  postgresArrayType,
  sqlBool,
  Sql,
  type SqlObserve,
  type SqlLowerer,
  type LoweringContext,
} from './sqlPieces.js'
import { exactValue } from './sqlExact.js'
import { isAlwaysInteger } from './ops/integerTerm.js'
import type { ForeignClaimKind } from './ops/rewritePolicy.js'
import { isInteger } from './schemaAdmits.js'
import {
  astOperandKind,
  foreignCallArgsWithin,
  operandKind,
  reduceInputWithin,
} from './passes/shapeKind.js'
import { elementKind, matchAllowNull, unwrapGuardBody } from './sqlShapes.js'
import { knownRefusal, absorb, matchTarget, eachRefusal } from './sqlRefusal.js'
import {
  checkArgDomain,
  checkOperandKinds,
  describeOperand,
  refuseAbsorbed,
  type CheckedNode,
} from './sqlOperandKinds.js'
import { relatedRows, numericFold, quantifiedStatus, anyBodyRefusal } from './sqlRelatedRows.js'
import {
  combineChecks,
  guardOperands,
  normalizeNegativeZero,
  nullOnRefusal,
  screenForeignResult,
  typedArm,
} from './sqlBuilders.js'
import { internalOps } from './sqlOperators.js'

export {
  literal,
  type RelatedFold,
  type Sql,
  type SqlContext,
  type SqlDialect,
  type SqlLowerer,
  type SqlObserve,
  type SqlPiece,
} from './sqlPieces.js'

/**
 * An operand's own refusal, where the operand the kind check refused is one SQL
 * does not lower: evaluation refuses an operand before its operator reads it,
 * so the operand's reason is the first (`Str.len(Rec.get(…))` is refused as
 * `rec.get`, not as a kind `str.len` cannot read). Else the kind refusal.
 */
const operandFirst = (
  refused: LowerUnsupportedError,
  args: ReadonlyArray<Node.Node>,
  ctx: LoweringContext,
): Result.Result<never, LowerUnsupportedError> => {
  const operand = args.find(arg =>
    refused.parts.some(part => Option.exists(part.node, node => node === arg)),
  )
  return operand === undefined || !Node.$is('Call')(operand)
    ? Result.fail(refused)
    : Result.flatMap(ctx.lower(operand), () => Result.fail(refused))
}

// Primitive lowerers receive arguments, never the call node. lowerAt supplies it
// for failures of the operation as a whole, preserving a more specific operand.
const lowerCoreOp = <Id extends Node.CoreOpId>(
  id: Id,
  args: ReadonlyArray<Node.Node>,
  ctx: LoweringContext,
): Lowered =>
  Result.flatMap(
    Result.orElse(checkOperandKinds(id, args), refused => operandFirst(refused, args, ctx)),
    checked => Result.map(internalOps[id](checked, ctx), markUntyped),
  )

export const sqlOps: Readonly<Record<Node.CoreOpId, SqlLowerer>> = Object.fromEntries(
  (Object.keys(internalOps) as ReadonlyArray<Node.CoreOpId>).map(id => [
    id,
    (args: ReadonlyArray<Node.Node>, ctx: LoweringContext): Lowered => lowerCoreOp(id, args, ctx),
  ]),
) as Readonly<Record<Node.CoreOpId, SqlLowerer>>

/** The row of an environment `{ row }`, where the lowerings read columns unless given another. */
export const defaultRowPrefix = Path.of<{ readonly row: object }>().row

/**
 * The term SQL lowers: `node` after the shared front. Each door below runs it,
 * so no lowering reaches a term another target would not see; a caller that
 * specializes runs `specializingFront` first, and this pass then finds nothing
 * to change.
 */
const fronted = (node: Node.Node): Node.Node => runFront(defaultFront, node)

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
    /** Which custom operations' declared claims the caller's policy lets the lowering read. */
    readonly claim?: (op: Node.ForeignOp, kind: ForeignClaimKind) => boolean
    /** Optional parameterized slot resolver for paths outside `rowPrefix` (used by `sqlTemplate.ts`). */
    readonly resolveParam?: (read: Node.PathNode) => Option.Option<Lowered>
  },
): Lowered => {
  const term = fronted(node)
  const result = lowerExpression(term, options, [])
  return Result.isFailure(result) ? Result.fail(atNode(result.failure, node, term)) : result
}

type LoweringOptions = Omit<Parameters<typeof lowerNode>[1], 'observe'>

/** Lower a boolean predicate whose domain has already been checked. */
const lowerCheckedPredicate = (
  checked: CheckedNode<'boolean'>,
  options: LoweringOptions,
): Lowered => lowerNode(checked.node, { ...options, observe: 'truth' })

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
  Result.flatMap(checkArgDomain(context, fronted(node), 'boolean'), checked =>
    lowerCheckedPredicate(checked, options),
  )

/**
 * The SQL true where `node` refuses, for a place that would use the NULL a
 * refusal lowers to as a value (an aggregate, an `UPDATE`, an operation that
 * handles null itself): empty where it cannot refuse, and `LowerUnsupportedError`
 * naming it under `operator` where the lowering cannot tell.
 */
export const lowerRefusal = (
  node: Node.Node,
  options: LoweringOptions,
  operator: string,
): Lowered =>
  Result.map(
    knownRefusal(operator, fronted(node), lowering(options, []).contextAt('value')),
    combineChecks,
  )

/** `node`'s value and `lowerRefusal` of it, the value lowered as that test covers it. */
export const lowerKept = (
  node: Node.Node,
  options: LoweringOptions,
  operator: string,
): Result.Result<{ readonly value: Sql; readonly refused: Sql }, LowerUnsupportedError> => {
  const term = fronted(node)
  return Result.flatMap(lowerRefusal(term, options, operator), refused =>
    Result.map(lowering(options, []).lowerAt(term, 'value', refused.length > 0), value => ({
      value,
      refused,
    })),
  )
}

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
): Result.Result<void, LowerUnsupportedError> => {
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
  membersDroppingChecks(ast).some(SchemaAST.isObjects)

/**
 * Whether the first `count` segments of `read` name a list or tuple by the
 * Schema its root carries, so its next segment is a position and not a field
 * a struct names by a number (`{ "4": … }`), which has a column of its own;
 * none where that Schema does not place them.
 */
const listAt = (read: Node.PathNode, count: number): Option.Option<boolean> => {
  const root = read.root
  if (root === undefined || !Path.isPrefix(root.at, read.segments.slice(0, count))) {
    return Option.none()
  }
  const parent = read.segments.slice(root.at.length, count).reduce(
    (at, segment) =>
      Option.flatMap(at, (ast: SchemaAST.AST) => {
        const [only, ...more] = membersDroppingChecks(ast).map(Path.readerAst)
        if (only === undefined || more.length > 0) return Option.none()
        if (SchemaAST.isObjects(only)) {
          return Option.fromUndefinedOr(
            only.propertySignatures.find(({ name }) => name === segment)?.type,
          )
        }
        return SchemaAST.isArrays(only) && Path.isPosition(segment)
          ? Option.fromUndefinedOr(only.elements[Number(segment)] ?? only.rest[0])
          : Option.none()
      }),
    Option.some<SchemaAST.AST>(root.ast),
  )
  return Option.map(parent, ast => {
    const members = membersDroppingChecks(ast).map(Path.readerAst)
    return members.length > 0 && members.every(SchemaAST.isArrays)
  })
}

const structRead = (segments: ReadonlyArray<string>): string =>
  `a read of the struct "${Path.format(segments)}": a flattened table has a column for each of its fields and none for the struct; read a field of it, or ask whether it is null`

/** Postgres array type derived from a Schema array AST, for empty/all-null array literal foreign arguments. */
const postgresArrayTypeOfAst = (ast: SchemaAST.AST): Option.Option<string> => {
  const members = membersDroppingChecks(ast).map(Path.readerAst)
  if (members.length === 0 || !members.every(SchemaAST.isArrays)) return Option.none()
  const elements = members.flatMap(member => [...member.elements, ...member.rest])
  if (elements.length === 0) return Option.none()
  const kinds = new Set(elements.map(astOperandKind).filter(kind => kind !== 'null'))
  if (kinds.size !== 1) return Option.none()
  const [only] = kinds
  if (only === 'text') return Option.some('text[]')
  if (only === 'boolean') return Option.some('boolean[]')
  if (only === 'number') {
    const allInt = elements.every(el => membersDroppingChecks(el).every(isInteger))
    return Option.some(allInt ? 'bigint[]' : 'double precision[]')
  }
  return Option.none()
}

/** Lower an `If` node after its condition has been verified boolean. */
const lowerIf = (
  { node: cond }: CheckedNode<'boolean'>,
  then: Node.Node,
  otherwise: Node.Node,
  observe: SqlObserve,
  ctx: LoweringContext,
): Lowered =>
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
  )

/** Lower a `Fn` contract guard after its condition has been verified boolean. */
const lowerGuard = (
  { node: cond }: CheckedNode<'boolean'>,
  body: Node.Node,
  observe: SqlObserve,
  ctx: LoweringContext,
): Lowered => {
  if (ctx.covered) {
    return Result.map(ctx.lower(body, observe), b => typedArm(ctx.dialect, body, b))
  }
  const allowNullCond = matchAllowNull(cond)
  const lowerGuardCond = (): Lowered => {
    if (
      Option.isSome(allowNullCond) &&
      Node.key(allowNullCond.value.target) === Node.key(unwrapGuardBody(body))
    ) {
      const targetNode = allowNullCond.value.target
      // When the guarded body itself refuses (SQL NULL), `allowNull` passes
      // only to yield that same NULL body, never absorbing the refusal.
      return Result.flatMap(ctx.lower(targetNode, 'value'), target =>
        Result.flatMap(ctx.lower(allowNullCond.value.cond, 'truth'), inner => {
          if (Node.$is('Lit')(targetNode)) {
            // Skip `IS NULL` on literals so Postgres never sees an untyped `($n IS NULL)`.
            if (targetNode.value !== null && targetNode.value !== undefined) {
              return Result.succeed(inner)
            }
            return Result.map(literal(true), t =>
              typedArm(ctx.dialect, Node.Lit({ value: true }), t),
            )
          }
          const typedTarget = markUntyped(typedArm(ctx.dialect, targetNode, target))
          return Result.map(
            literal(true),
            t =>
              q`(CASE WHEN (${typedTarget} IS NULL) THEN ${typedArm(ctx.dialect, Node.Lit({ value: true }), t)} WHEN NOT (${typedTarget} IS NULL) THEN ${inner} END)`,
          )
        }),
      )
    }
    return ctx.lower(cond, 'truth')
  }
  return Result.flatMap(lowerGuardCond(), c =>
    Result.map(ctx.lower(body, observe), b =>
      isBareNull(b) ? q`NULL` : q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, body, b)} END)`,
    ),
  )
}

/** Lower a `Match` node after its subject has been verified text (even when `cases` is empty). */
const lowerMatch = (
  { node: on }: CheckedNode<'text'>,
  cases: ReadonlyArray<readonly [string, Node.Node]>,
  otherwise: Option.Option<Node.Node>,
  observe: SqlObserve,
  ctx: LoweringContext,
): Lowered => {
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
        arms.push(
          q`WHEN ${exactValue(ctx.dialect, when.success)} THEN ${typedArm(ctx.dialect, branch, then.success)}`,
        )
      }
      const rest = Option.match(otherwise, {
        onNone: (): Lowered => Result.succeed(Sql.empty),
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
            : q`(CASE ${target} ${joined(arms, ' ')}${e.length === 0 ? Sql.empty : q` ELSE ${e}`} END)`
        return ctx.covered
          ? body
          : guardOperands(ctx.dialect, [[on, rawTarget]], body, { nul: true, nan: false })
      })
    }),
  )
}

const lowerExpression = (
  node: Node.Node,
  options: Parameters<typeof lowerNode>[1],
  scopes: ReadonlyArray<Node.Binder>,
  coveredBody?: boolean,
): Lowered => lowering(options, scopes).lowerAt(node, options.observe ?? 'truth', coveredBody)

const lowering = (options: LoweringOptions, scopes: ReadonlyArray<Node.Binder>) => {
  const contextAt = (observe: SqlObserve, covered?: boolean): LoweringContext => ({
    dialect: options.dialect,
    observe,
    ...(covered ? { covered } : {}),
    ...(options.check === true ? { check: true } : {}),
    ...(options.total === undefined ? {} : { total: options.total }),
    ...(options.claim === undefined ? {} : { claim: options.claim }),
    rowPrefix: options.rowPrefix.segments,
    scopes,
    lower: (child, childObserve = 'value') => lowerAt(child, childObserve, covered),
    lowerCovered: (child, childObserve = 'value') => lowerAt(child, childObserve, true),
    enterEach: binder => lowering(options, [...scopes, binder]).contextAt('value'),
  })
  const lowerAt = (current: Node.Node, observe: SqlObserve, covered?: boolean): Lowered => {
    const ctx = contextAt(observe, covered)
    const result = Node.$match(current, {
      Lit: ({ value }) => Result.map(literal(value), sql => sourced(sql, current)),
      Path: read => {
        const { segments, bound, ast } = read
        if (bound !== undefined) {
          const idx = scopes.lastIndexOf(bound)
          if (idx === -1) {
            return unsupported('a read of an element bound outside the body being lowered', current)
          }
          if (segments.length === 0) {
            return unsupported('cannot lower a whole related row to a single SQL column', current)
          }
          if (segments.some(Path.isPosition)) {
            return unsupported(
              `arr.at: "${Path.format(segments)}" reads a position of a list or tuple held in one column, which SQL does not read`,
            )
          }
          return Option.exists(ast, holdsStruct)
            ? unsupported(structRead(segments), current)
            : Result.succeed(sourced(eachPiece(segments, scopes.length - 1 - idx), current))
        }
        const rowPrefix = options.rowPrefix.segments
        if (!Path.isPrefix(rowPrefix, segments)) {
          if (options.resolveParam !== undefined) {
            const slot = options.resolveParam(read)
            if (Option.isSome(slot)) return Result.map(slot.value, sql => sourced(sql, current))
          }
          return unsupported(
            `unbound path "${Path.format(segments)}" outside row prefix "${Path.format(rowPrefix)}"`,
          )
        }
        const rel = segments.slice(rowPrefix.length)
        if (rel.length === 0)
          return unsupported('cannot lower the whole row to a single SQL column', current)
        // A tuple's position (`board.4`): the tuple is one column, held as a list is, and the
        // position its element read; a position under another, or a field under one, is not read.
        // A number whose parent the root's Schema does not place may be either: refused by name.
        const lists = rel.map((segment, j) =>
          Path.isPosition(segment) ? listAt(read, rowPrefix.length + j) : Option.some(false),
        )
        const at = lists.findIndex(list => !Option.contains(list, false))
        if (at !== -1) {
          return at === rel.length - 1 && at > 0 && Option.contains(lists[at]!, true)
            ? Result.map(
                lowerPosition(
                  () => Result.succeed(columnPiece(rel.slice(0, at))),
                  Number(rel[at]),
                  ast,
                  ctx,
                ),
                sql => sourced(sql, current),
              )
            : unsupported(
                `arr.at: "${Path.format(segments)}" reads inside a position of a list or tuple held in one column, which SQL does not read`,
              )
        }
        return Option.exists(ast, holdsStruct)
          ? unsupported(structRead(segments), current)
          : Result.succeed(sourced(columnPiece(rel), current))
      },
      Call: ({ op, args }) => {
        if (!Node.isForeign(op)) return lowerCoreOp(op.id, args, ctx)
        if (!foreignCallArgsWithin(op, args)) {
          return unsupported(
            `${Node.foreignName(op)}: an argument of it is not known to be within its argument Schema`,
            current,
          )
        }
        const call = (inner: LoweringContext): Lowered => {
          const lowered: Array<Sql> = []
          for (const [index, arg] of args.entries()) {
            const each = inner.lower(arg, 'value')
            if (Result.isFailure(each)) return each
            if (Node.$is('Lit')(arg)) {
              let marked = markArgument(each.success)
              if (
                ctx.dialect === 'postgres' &&
                Array.isArray(arg.value) &&
                Option.isNone(postgresArrayType(arg.value))
              ) {
                const declared = op.args?.[index]
                if (declared !== undefined) {
                  const pgType = postgresArrayTypeOfAst(declared.ast)
                  if (Option.isNone(pgType)) {
                    return unsupported(
                      `${Node.foreignName(op)}: cannot type an empty or all-null array literal argument on Postgres`,
                      arg,
                    )
                  }
                  marked = q`CAST(${marked} AS ${pgType.value})`
                }
              }
              lowered.push(marked)
            } else {
              const normalized = normalizeNegativeZero(ctx.dialect, arg, each.success, {
                targetAst: Option.fromUndefinedOr(op.args?.[index]?.ast),
                context: Node.foreignName(op),
              })
              if (Result.isFailure(normalized)) return normalized
              lowered.push(normalized.success)
            }
          }
          return Result.succeed(
            screenForeignResult(ctx, op, sourced(foreignPiece(op, lowered), current)),
          )
        }
        // An operation that handles null itself would read a refused argument's NULL as null.
        return op.nulls === 'own' ? absorb(Node.foreignName(op), args, ctx, call) : call(ctx)
      },
      // A condition that is null chooses neither branch: `ELSE` would take the second.
      If: ({ cond, then, otherwise }) =>
        Result.flatMap(checkArgDomain('if', cond, 'boolean'), checkedCond =>
          lowerIf(checkedCond, then, otherwise, observe, ctx),
        ),
      Match: matchNode => {
        const guard = guardOf(matchNode)
        if (Option.isSome(guard)) {
          const { cond, body } = guard.value
          return Result.flatMap(checkArgDomain('guard', cond, 'boolean'), checkedCond =>
            lowerGuard(checkedCond, body, observe, ctx),
          )
        }
        const { on, cases, otherwise } = matchNode
        return Result.flatMap(checkArgDomain('match', on, 'text'), checkedOn =>
          lowerMatch(checkedOn, cases, otherwise, observe, ctx),
        )
      },
      Opaque: ({ name }) => unsupported(`cannot lower opaque term "${name}" to SQL`, current),
      Rows: rows => lowerRows(rows, ctx),
    })
    if (Result.isFailure(result)) return Result.fail(atNode(result.failure, current))
    return Option.match(weightRefusal(result.success), {
      onNone: () => result,
      onSome: refused => Result.fail(atNode(refused, current)),
    })
  }
  return { lowerAt, contextAt }
}

/** Lower a related fold, keeping the refusal test in the scope of its related rows. */
const lowerRows = (rows: Node.Rows, ctx: LoweringContext): Lowered => {
  const { enterEach, rowPrefix, scopes } = ctx
  if (enterEach === undefined || rowPrefix === undefined)
    return unsupported('missing related row scope', rows)
  const result = relatedRows(rows, rowPrefix, scopes ?? [])
  if (Result.isFailure(result)) return Result.fail(result.failure)
  const related = result.success
  // Evaluation adds fractions in the order it holds the rows, and the total depends on it
  // (`1e16 + 1 - 1e16` is 0, `1e16 - 1e16 + 1` is 1); a sum of safe integers is exact.
  if (related.fold === 'sum' && Option.exists(rows.value, value => !isAlwaysInteger(value))) {
    return unsupported(
      'rows.sum over related rows of a value that may hold a fraction: its total depends on the order of the rows, which SQL does not keep',
      rows,
    )
  }
  if (related.fold === 'the' || related.fold === 'countDistinct') {
    if (Option.isNone(rows.value)) {
      return unsupported(`rows.${related.fold} over related rows requires a scalar value`, rows)
    }
    const kind = operandKind(rows.value.value)
    if (kind === 'unknown') {
      return unsupported(
        `rows.${related.fold} over related rows requires a scalar value, got ${kind}`,
        rows.value.value,
      )
    }
  }
  if ((related.fold === 'min' || related.fold === 'max') && Option.isSome(rows.value)) {
    const kind = operandKind(rows.value.value)
    if (kind !== 'number' && kind !== 'null') {
      return unsupported(
        `rows.${related.fold} over related rows requires a numeric value, got ${kind}`,
        rows.value.value,
      )
    }
  }
  if (related.fold === 'reduce') {
    const op = related.op
    const claims = op?.claims
    if (
      op === undefined ||
      claims?.commutative !== true ||
      claims.associative !== true ||
      claims.identity === undefined ||
      claims.identity.side !== 'both'
    ) {
      return unsupported(
        'rows.reduce over related rows requires an operation claiming commutative, associative, and a two-sided identity',
        rows,
      )
    }
    if (
      ctx.claim?.(op, 'commutative') !== true ||
      ctx.claim(op, 'associative') !== true ||
      ctx.claim(op, 'identity') !== true
    ) {
      return unsupported(
        `rows.reduce over "${Node.foreignName(op)}": requires rewritePolicy authorizing its commutative, associative, and identity claims`,
        rows,
      )
    }
    if (Option.isSome(rows.value) && !reduceInputWithin(op, rows.value)) {
      return unsupported(
        `rows.reduce over "${Node.foreignName(op)}": element "${describeOperand(rows.value.value)}" is not proven within its declared argument Schema`,
        rows.value.value,
      )
    }
  }
  const checkedWhereResult: Result.Result<
    Option.Option<CheckedNode<'boolean'>>,
    LowerUnsupportedError
  > = Option.match(rows.where, {
    onNone: () => Result.succeed(Option.none()),
    onSome: where => Result.map(checkArgDomain('rows.where', where, 'boolean'), Option.some),
  })
  if (Result.isFailure(checkedWhereResult)) return Result.fail(checkedWhereResult.failure)
  const checkedWhere = checkedWhereResult.success
  const quantified = related.fold === 'any' || related.fold === 'every'
  const each = enterEach(rows.binder)
  const bodyCheck = (
    part: Option.Option<Node.Node>,
    numeric = false,
    checkNul = false,
  ): Lowered => {
    if (Option.isNone(part)) return Result.succeed(Sql.empty)
    const check = eachRefusal(part.value, each, numeric, checkNul)
    return Option.isSome(check)
      ? Result.succeed(check.value)
      : refuseAbsorbed(`rows.${rows.fold.id}`, part.value)
  }
  const whereNode = Option.map(checkedWhere, checked => checked.node)
  const whereCheck =
    ctx.covered || (quantified && ctx.observe === 'truth')
      ? Result.succeed(Sql.empty)
      : bodyCheck(whereNode)
  if (Result.isFailure(whereCheck)) return whereCheck
  const valKind = Option.isSome(rows.value) ? operandKind(rows.value.value) : 'null'
  const screenPerRow = related.fold === 'countDistinct' || related.fold === 'reduce'
  const valueCheck =
    ctx.covered || quantified
      ? Result.succeed(Sql.empty)
      : bodyCheck(
          rows.value,
          numericFold(rows.fold.id) ||
            (screenPerRow && (valKind === 'number' || valKind === 'unknown')),
          screenPerRow && (valKind === 'text' || valKind === 'unknown'),
        )
  if (Result.isFailure(valueCheck)) return valueCheck
  const lowerPart = (
    part: Option.Option<Node.Node>,
    observe: SqlObserve,
    check: Sql,
    allowCovered = true,
  ) =>
    Option.match(part, {
      onNone: () => Result.succeed(Option.none<Sql>()),
      onSome: partNode => {
        const isCovered = allowCovered && (ctx.covered || check.length > 0)
        return Result.map(
          isCovered ? each.lowerCovered!(partNode, observe) : each.lower(partNode, observe),
          sql =>
            Option.some(
              observe === 'truth' || numericFold(rows.fold.id) || rows.fold.id === 'the'
                ? typedArm(ctx.dialect, partNode, sql)
                : sql,
            ),
        )
      },
    })
  const where = lowerPart(
    whereNode,
    'truth',
    whereCheck.success,
    !quantified || whereCheck.success.length > 0,
  )
  if (Result.isFailure(where)) return Result.fail(where.failure)
  const test = Option.getOrElse(where.success, () => Sql.empty)
  if (quantified && whereCheck.success.length > 0) {
    const status = quantifiedStatus(ctx.dialect, related, whereCheck.success, test)
    const decisive = related.fold === 'any'
    const t = sqlBool(ctx.dialect, true)
    const f = sqlBool(ctx.dialect, false)
    return Result.succeed(
      q`(CASE ${status} WHEN 1 THEN NULL WHEN 2 THEN ${decisive ? t : f} ELSE ${decisive ? f : t} END)`,
    )
  }
  return Result.flatMap(lowerPart(rows.value, 'value', valueCheck.success), rawValue => {
    const normalizedValue: Result.Result<
      Option.Option<Sql>,
      LowerUnsupportedError
    > = related.fold === 'reduce' && Option.isSome(rows.value) && Option.isSome(rawValue)
      ? Result.map(
          normalizeNegativeZero(ctx.dialect, rows.value.value, rawValue.value, {
            targetAst: Option.fromUndefinedOr(related.op?.args?.[1]?.ast),
            context:
              related.op === undefined
                ? 'rows.reduce'
                : `rows.reduce(${Node.foreignName(related.op)})`,
          }),
          Option.some,
        )
      : Result.succeed(rawValue)
    return Result.map(normalizedValue, value => {
      const piece = rowsPiece({
        ...related,
        where: where.success,
        value,
        ...(related.fold === 'countDistinct' && valKind === 'text' ? { textDistinct: true } : {}),
      })
      const body =
        related.fold === 'reduce' && related.op !== undefined
          ? screenForeignResult(ctx, related.op, piece)
          : piece
      const bodyRefusal = anyBodyRefusal(
        ctx.dialect,
        related,
        whereCheck.success,
        valueCheck.success,
        test,
      )
      const tooMany =
        related.fold === 'the' && !ctx.covered
          ? q`(${rowsPiece({ ...related, fold: 'count', where: where.success, value: Option.none() })} > 1)`
          : Sql.empty
      const refusal =
        bodyRefusal.length === 0
          ? tooMany
          : tooMany.length === 0
            ? bodyRefusal
            : q`(${bodyRefusal} OR ${tooMany})`
      return nullOnRefusal(refusal, body)
    })
  })
}
