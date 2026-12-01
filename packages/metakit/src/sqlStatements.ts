/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import * as Expr from './expr.js'
import type * as Node from './node.js'
import { present } from './ops/kind.js'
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

const mayHoldNoValue = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isOptional(ast) ||
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(mayHoldNoValue))

/** The fields of the one struct `ast` is, beside null and absence. */
const fieldsOf = (
  ast: SchemaAST.AST,
): Option.Option<ReadonlyArray<SchemaAST.PropertySignature>> => {
  const members = present(ast)
  const [only] = members
  return members.length === 1 && only !== undefined && SchemaAST.isObjects(only)
    ? Option.some(only.propertySignatures)
    : Option.none()
}

/**
 * A column of the struct at `at` that holds a value wherever the struct does:
 * a flattened row keeps no column for the struct itself, so a null struct is
 * told by such a field being null.
 */
const presence = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<string>> =>
  Option.flatMap(fieldsOf(ast), fields => {
    for (const field of fields) {
      if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue
      if (Option.isSome(Path.optionInner(field.type))) continue
      const segments = [...at, field.name]
      if (Option.isNone(fieldsOf(field.type))) return Option.some(segments)
      const inner = presence(field.type, segments)
      if (Option.isSome(inner)) return inner
    }
    return Option.none()
  })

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

/** The rows an update writes: those its guard holds of and whose step does not refuse. */
export const updateGuard = ({ when, refused }: LoweredUpdate): Sql =>
  refused.length === 0
    ? when
    : [...when, text(' AND NOT COALESCE(('), ...refused, text('), FALSE)')]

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
  const residual = (node: Node.Node) => residualizeNode(node, { input })
  const options = { dialect, rowPrefix: stateRow }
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
