/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { Option, Result, Schema } from 'effect'
import * as Expr from './expr.js'
import type * as Node from './node.js'
import { residualizeNode } from './ops/residualize.js'
import * as Path from './path.js'
import {
  lowerNode,
  SqlPiece,
  SqlUnsupportedError,
  type Sql,
  type SqlDialect,
} from './sqlLowering.js'
import { Refused, Why, type Transition } from './transition.js'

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
    const lowered = lowerNode(rule.expr.node, { dialect, rowPrefix: wholeEnv, observe: 'truth' })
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

/** A transition for one input: what each written column becomes, and the guard. */
export interface LoweredUpdate {
  readonly sets: ReadonlyArray<readonly [target: ReadonlyArray<string>, value: Sql]>
  readonly when: Sql
}

/**
 * Lower `transition` for `input`. The input is checked against the
 * transition's input Schema first: the guard and the proofs take its rules as
 * given, so an update built from an input that breaks them is refused.
 */
export const lowerUpdate = <State, Input, Emit>(
  transition: Transition<State, Input, Emit>,
  input: Input,
  dialect: SqlDialect,
): Result.Result<LoweredUpdate, SqlUnsupportedError | Refused> => {
  if (transition.writes.length === 0) {
    return Result.fail(
      new SqlUnsupportedError({
        reason: 'cannot lower a transition with no writes to a SQL UPDATE',
      }),
    )
  }
  if (Option.isSome(transition.inputSchema) && !Schema.is(transition.inputSchema.value)(input)) {
    return Result.fail(new Refused({ why: Why.Input() }))
  }
  const lower = (node: Node.Node, observe: 'truth' | 'value') =>
    lowerNode(residualizeNode(node, { input }), { dialect, rowPrefix: stateRow, observe })
  const sets: Array<readonly [ReadonlyArray<string>, Sql]> = []
  for (const write of transition.writes) {
    const value = lower(write.value.node, 'value')
    if (Result.isFailure(value)) return Result.fail(value.failure)
    sets.push([write.target, value.success])
  }
  return Result.map(lower(transition.when.node, 'truth'), when => ({ sets, when }))
}
