/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import * as Expr from './expr.js'
import type * as Node from './node.js'
import type { ForeignImplementations } from './ops/eval.js'
import { RewritePolicy, type ForeignRewritePolicy } from './ops/lawsForeign.js'
import { residualizeNode } from './ops/residualize.js'
import * as Path from './path.js'
import {
  lowerKept,
  lowerNode,
  lowerRefusal,
  SqlPiece,
  SqlUnsupportedError,
  type Sql,
  type SqlDialect,
} from './sqlLowering.js'
import { joined, q } from './sqlPieces.js'
import { fieldsOf, mayHoldNoValue, presence } from './sqlPresence.js'
import { Refused, Why, type Transition } from './transition.js'
import { variantChecks } from './variantWrite.js'

type Lowered = Result.Result<Sql, SqlUnsupportedError>

const wholeEnv = Path.root()
const stateRow = Path.of<{ readonly state: object }>().state

const text = (sql: string): SqlPiece => SqlPiece.Text({ text: sql })

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true: a rule that is unknown of a null fails the check, as the Schema
 * refuses the value.
 */
export const lowerCheck = (schema: Schema.Top, dialect: SqlDialect): Lowered => {
  const rules: Array<Sql> = []
  for (const rule of Expr.rulesOf(schema)) {
    const lowered = lowerNode(rule.expr.node, {
      dialect,
      rowPrefix: wholeEnv,
      observe: 'truth',
      check: true,
    })
    if (Result.isFailure(lowered)) return lowered
    rules.push(lowered.success)
  }
  if (rules.length === 0) return Result.succeed([text('TRUE')])
  const all = rules.flatMap((rule, index) => (index === 0 ? rule : [text(' AND '), ...rule]))
  return Result.succeed([text('('), ...all, text(') IS TRUE')])
}

export const lowerWhere = <Env>(
  expr: Expr.Expr<Env, unknown>,
  options: {
    readonly dialect: SqlDialect
    readonly rowPrefix: Path.AnyPath
    readonly env?: Readonly<Record<string, unknown>> | undefined
    /** `value` keeps null apart from false, for a `SELECT` list; default `truth`, for a `WHERE`. */
    readonly observe?: 'truth' | 'value'
  },
): Lowered =>
  lowerNode(options.env === undefined ? expr.node : residualizeNode(expr.node, options.env), {
    dialect: options.dialect,
    rowPrefix: options.rowPrefix,
    observe: options.observe ?? 'truth',
  })

/**
 * A transition for one input: what each written column becomes, the guard,
 * and the SQL true where the step refuses (empty where it cannot).
 */
export interface LoweredUpdate {
  readonly sets: ReadonlyArray<readonly [target: ReadonlyArray<string>, value: Sql]>
  readonly when: Sql
  readonly refused: Sql
}

/**
 * The SQL true where a parent of `target` holds no value, where `Transition.run`
 * refuses the write; refused where the Schema does not say how to tell.
 */
const parentRefusal = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
): Lowered => {
  const operator = `the write of ${Path.format(target)}`
  const checks: Array<Sql> = []
  let ast = state
  for (const [index, name] of target.slice(0, -1).entries()) {
    const at = target.slice(0, index + 1)
    ast = Option.flatMap(ast, parent =>
      Option.flatMap(fieldsOf(parent), fields =>
        Option.fromUndefinedOr(fields.find(field => field.name === name)?.type),
      ),
    )
    if (Option.isNone(ast)) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `${operator}: the Schema does not say whether "${Path.format(at)}" may hold no value`,
        }),
      )
    }
    if (Option.isSome(Path.optionInner(ast.value))) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `${operator} is inside the Option at "${Path.format(at)}", which the step refuses`,
        }),
      )
    }
    if (!mayHoldNoValue(ast.value)) continue
    const column = presence(ast.value, at)
    if (Option.isNone(column)) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `${operator}: "${Path.format(at)}" may hold no value, which refuses the step, and no field under it says when it holds no value`,
        }),
      )
    }
    checks.push([SqlPiece.Column({ segments: column.value }), text(' IS NULL')])
  }
  return Result.succeed(joined(checks, ' OR '))
}

/**
 * The SQL true where a union `target` passes through holds a variant that
 * does not declare the field written, where `Transition.run` refuses the
 * write (`variantChecks`): its tag column is none of the tags that do. A
 * write of the tag, `value`, refuses where the tag column holds another.
 */
const variantRefusal = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
  value: Sql,
): Lowered => {
  if (Option.isNone(state)) return Result.succeed([])
  const walked = variantChecks(state.value, target)
  if (Result.isFailure(walked)) {
    return Result.fail(
      new SqlUnsupportedError({
        reason: `the write of ${Path.format(target)}: "${Path.format(target)}" ${walked.failure}`,
      }),
    )
  }
  const { checks, tagWrite } = walked.success
  return Result.succeed(
    joined(
      [
        ...Option.toArray(tagWrite).map(({ at, tag }): Sql => [
          text('NOT COALESCE('),
          SqlPiece.Column({ segments: [...at, tag] }),
          text(' = ('),
          ...value,
          text('), FALSE)'),
        ]),
        ...checks.map(({ at, tag, allowed }) =>
          allowed.length === 0
            ? [text('TRUE')]
            : [
                SqlPiece.Column({ segments: [...at, tag] }),
                text(' NOT IN ('),
                ...allowed.flatMap((value, index) => [
                  ...(index === 0 ? [] : [text(', ')]),
                  SqlPiece.Value({ value }),
                ]),
                text(')'),
              ],
        ),
      ],
      ' OR ',
    ),
  )
}

/**
 * `result` with its `SqlUnsupportedError` naming `transition` where it is a
 * machine's arm, which carries the tag it was registered under as `name`
 * (`Machine.make`, `compose`, `lift`): in a machine of many arms the reason
 * then says which one SQL cannot lower, not only which term.
 */
export const namingTransition = <A, E extends SqlUnsupportedError | Refused>(
  transition: object,
  result: Result.Result<A, E>,
): Result.Result<A, E | SqlUnsupportedError> => {
  if (!('name' in transition) || typeof transition.name !== 'string') return result
  const name = transition.name
  return Result.mapError(result, (error): E | SqlUnsupportedError =>
    error instanceof SqlUnsupportedError
      ? new SqlUnsupportedError({ reason: `the transition "${name}": ${error.reason}` })
      : error,
  )
}

/**
 * What lets `toUpdate` write the result of a custom operation: its
 * `claims.total`, read only under a rewrite policy, as every reader of a
 * claim reads it (`Expr.ReaderOptions`).
 */
export interface ClaimOptions {
  /**
   * Lets the lowering read a custom operation's `total` claim: where it
   * applies and every argument is known, from its value or its Schema, to be
   * within its argument Schema, the call refuses only where an argument
   * does, so its result can be written to a column. Absent, no claim is read,
   * and a write of such a call is refused naming the operation and this option.
   */
  readonly rewritePolicy?: ForeignRewritePolicy
  /** The implementations a `verified` policy's evidence was issued for (`Conformance.checkOperation`). */
  readonly implementations?: ForeignImplementations
}

/**
 * Which custom operations' `total` claim `policy` lets SQL read, for the
 * `implementations` a `verified` policy's evidence was issued for: the gate
 * every reader of a claim passes (`RewritePolicy.applies`), so with no policy
 * no claim is read.
 */
export const totalUnder =
  (policy: ForeignRewritePolicy | undefined, implementations: ForeignImplementations | undefined) =>
  (op: Node.ForeignOp): boolean =>
    RewritePolicy.applies(policy, op, 'total', implementations)

/** The rows an update writes: those its guard holds of and whose step does not refuse. */
export const updateGuard = ({ when, refused }: LoweredUpdate): Sql =>
  refused.length === 0
    ? when
    : [...when, text(' AND NOT COALESCE(('), ...refused, text('), FALSE)')]

/**
 * Lower `transition` for `input`. The input is checked against the
 * transition's input Schema first: the guard and the proofs take its rules as
 * given, so an update built from an input that breaks them is refused.
 * `total` says which custom operations' `total` claim the caller's policy
 * lets the lowering read (`totalUnder`).
 */
export const lowerUpdate = <State, Input, Emit>(
  transition: Transition<State, Input, Emit>,
  input: Input,
  dialect: SqlDialect,
  total?: (op: Node.ForeignOp) => boolean,
): Result.Result<LoweredUpdate, SqlUnsupportedError | Refused> => {
  if (transition.writes.length === 0) return Result.fail(noWrites())
  if (Option.isSome(transition.inputSchema) && !Schema.is(transition.inputSchema.value)(input)) {
    return Result.fail(new Refused({ why: Why.Input() }))
  }
  return lowerStep(transition, node => residualizeNode(node, { input }), {
    dialect,
    rowPrefix: stateRow,
    ...(total === undefined ? {} : { total }),
  })
}

const noWrites = () =>
  new SqlUnsupportedError({ reason: 'cannot lower a transition with no writes to a SQL UPDATE' })

/**
 * Why `lowerUpdate` refuses `transition` for some input, asked by the same
 * lowering with every path read as a column of its Schema, `input` and
 * `supplied` included, so the answer holds of every input the Schema takes:
 * what `Tooling.explain` reports for a SQL target. A missing lowering of a
 * custom operation is not asked here; readiness asks it of the lowerings it holds.
 */
export const updateProblem = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  dialect: SqlDialect,
  total?: (op: Node.ForeignOp) => boolean,
): Option.Option<SqlUnsupportedError> => {
  if (transition.writes.length === 0) return Option.some(noWrites())
  return Result.match(
    lowerStep(transition, node => node, {
      dialect,
      rowPrefix: wholeEnv,
      ...(total === undefined ? {} : { total }),
    }),
    { onFailure: Option.some, onSuccess: () => Option.none() },
  )
}

const lowerStep = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  residual: (node: Node.Node) => Node.Node,
  options: {
    readonly dialect: SqlDialect
    readonly rowPrefix: Path.AnyPath
    readonly total?: (op: Node.ForeignOp) => boolean
  },
): Result.Result<LoweredUpdate, SqlUnsupportedError> => {
  // A step refuses where any value it computes does (`Transition.run`): each write's,
  // each emit's condition, and the fields of an emit whose condition holds.
  const refusals: Array<Sql> = []
  const sets: Array<readonly [ReadonlyArray<string>, Sql]> = []
  const state = Option.map(transition.stateSchema, schema => schema.ast)
  for (const write of transition.writes) {
    const parents = parentRefusal(state, write.target)
    if (Result.isFailure(parents)) return Result.fail(parents.failure)
    refusals.push(parents.success)
    const kept = lowerKept(
      residual(write.value.node),
      options,
      `the write of ${Path.format(write.target)}`,
    )
    if (Result.isFailure(kept)) return Result.fail(kept.failure)
    const variant = variantRefusal(state, write.target, kept.success.value)
    if (Result.isFailure(variant)) return Result.fail(variant.failure)
    refusals.push(variant.success)
    sets.push([write.target, kept.success.value])
    refusals.push(kept.success.refused)
  }
  for (const entry of transition.emits) {
    const operator = `the emit of "${entry.tag}"`
    const fields: Array<Sql> = []
    for (const [, field] of entry.fields) {
      const refused = lowerRefusal(residual(field), options, operator)
      if (Result.isFailure(refused)) return Result.fail(refused.failure)
      fields.push(refused.success)
    }
    const fieldsRefused = joined(
      fields.filter(each => each.length > 0),
      ' OR ',
    )
    if (Option.isNone(entry.when)) {
      refusals.push(fieldsRefused)
      continue
    }
    const when = residual(entry.when.value)
    const whenRefused = lowerRefusal(when, options, operator)
    if (Result.isFailure(whenRefused)) return Result.fail(whenRefused.failure)
    refusals.push(whenRefused.success)
    if (fieldsRefused.length === 0) continue
    const fires = lowerNode(when, { ...options, observe: 'value' })
    if (Result.isFailure(fires)) return Result.fail(fires.failure)
    refusals.push(q`((${fires.success}) IS TRUE AND COALESCE((${fieldsRefused}), FALSE))`)
  }
  return Result.map(
    lowerNode(residual(transition.when.node), { ...options, observe: 'truth' }),
    when => ({
      sets,
      when,
      refused: joined(
        refusals.filter(each => each.length > 0),
        ' OR ',
      ),
    }),
  )
}
