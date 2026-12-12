/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { atNode, sourced } from './sqlSource.js'
import { Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, readSegments } from './build.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { structsOf } from './abstract/readers.js'
import { recordFields } from './ops/rec.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { LowerUnsupportedError, within } from './passes/error.js'
import { run as runFront, standard as defaultFront, type Front } from './passes/front.js'
import { specializingFront } from './passes/specialize.js'
import * as Path from './path.js'
import { present } from './schemaAdmits.js'
import {
  astsAt,
  collectBuiltinChecks,
  literalRules,
  lowerPgNanUpperBound,
  matchPgNanUpperBound,
  matchSqliteNulTextCheck,
  peelNullGuards,
  singleAstAt,
  withSchemaAst,
} from './sqlCheckExact.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import {
  lowerKept,
  lowerNode,
  lowerPredicate,
  lowerRefusal,
  type Sql,
  type SqlDialect,
} from './sqlLowering.js'
import { checkArgDomain, describeOperand, sameKind, type SameKindProof } from './sqlOperandKinds.js'
import {
  columnPiece,
  joined,
  literal,
  q,
  sqliteCollation,
  textPiece,
  unsupportedError,
} from './sqlPieces.js'
import { foldRefusalIn } from './sqlRelatedRows.js'
import { operandKind, type OperandKind } from './passes/shapeKind.js'
import { fieldsOf, mayHoldNoValue, presence } from './sqlPresence.js'
import { Refused, Why, type Transition } from './transition.js'
import { taggedUnion, variantChecks } from './variantWrite.js'
import { StepOrder } from './writeStepOrder.js'

type Lowered = Result.Result<Sql, LowerUnsupportedError>

const wholeEnv = Path.root()
const stateRow = Path.of<{ readonly state: object }>().state

/** A lowered Schema `CHECK` alongside every check `Expr.rulesOfExact` left unread. */
export interface LoweredCheckExact {
  readonly sql: Sql
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
}

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true, plus `omitted` for every check `Expr.rulesOfExact` could not express
 * as an `Expr` or that SQL cannot enforce faithfully on `dialect`.
 */
export const lowerCheckExact = (
  schema: Schema.Top,
  dialect: SqlDialect,
): Result.Result<LoweredCheckExact, LowerUnsupportedError> => {
  const { rules: schemaRules, unread: baseUnread } = Expr.rulesOfExact(schema)
  const unread: Array<Expr.UnreadCheck> = [...baseUnread]
  const builtins = collectBuiltinChecks(schema.ast)
  const rules: Array<Sql> = []
  for (const rule of schemaRules) {
    const annotated = withSchemaAst(rule.expr.node, schema.ast)
    const entries = builtins.get(JSON.stringify(rule.at))
    if (entries !== undefined) {
      const { guards, core } = peelNullGuards(annotated)
      if (dialect === 'sqlite') {
        const skipped = matchSqliteNulTextCheck(core, rule.at, entries)
        if (Option.isSome(skipped)) {
          if (!skipped.value.omitted) {
            skipped.value.omitted = true
            unread.push({
              at: rule.at,
              id: Option.some(skipped.value.id),
              describe: `${skipped.value.id}: requires Text.schema (noNul) on SQLite because SQLite TEXT may contain NUL characters`,
            })
          }
          continue
        }
      }
      if (dialect === 'postgres') {
        const upper = matchPgNanUpperBound(core, rule.at, entries)
        if (Option.isSome(upper)) {
          const nanSafe = lowerPgNanUpperBound(upper.value, guards, dialect)
          if (Result.isFailure(nanSafe))
            return Result.fail(atNode(nanSafe.failure, rule.expr.node, annotated))
          rules.push(sourced(nanSafe.success, rule.expr.node, annotated))
          continue
        }
      }
    }
    const lowered = lowerPredicate(
      annotated,
      {
        dialect,
        rowPrefix: wholeEnv,
        check: true,
      },
      'toCheck',
    )
    if (Result.isFailure(lowered))
      return Result.fail(atNode(lowered.failure, rule.expr.node, annotated))
    rules.push(sourced(lowered.success, rule.expr.node, annotated))
  }
  const literals = literalRules(schema.ast)
  unread.push(...literals.omitted)
  for (const [, rule] of literals.rules) {
    const lowered = lowerPredicate(rule, { dialect, rowPrefix: wholeEnv, check: true }, 'toCheck')
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    rules.push(lowered.success)
  }
  if (rules.length === 0) return Result.succeed({ sql: textPiece('TRUE'), omitted: unread })
  const all = joined(rules, ' AND ')
  return Result.succeed({ sql: q`(${all}) IS TRUE`, omitted: unread })
}

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true: a rule that is unknown of a null fails the check, as the Schema
 * refuses the value.
 */
export const lowerCheck = (schema: Schema.Top, dialect: SqlDialect): Lowered =>
  Result.map(lowerCheckExact(schema, dialect), ({ sql }) => sql)

/** The front of a `WHERE`: specializing under its parameters where it has any, then `front`. */
export const frontFor = (
  env: Readonly<Record<string, unknown>> | undefined,
  front: Front = defaultFront,
): Front => (env === undefined ? front : specializingFront({ partial: env }, front))

/**
 * A transition for one input: what each written column becomes, the guard,
 * and the SQL true where the step refuses (empty where it cannot).
 */
export interface LoweredUpdate {
  readonly sets: ReadonlyArray<
    readonly [target: ReadonlyArray<string>, value: Sql, source: Node.Node]
  >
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
        unsupportedError(
          `${operator}: the Schema does not say whether "${Path.format(at)}" may hold no value`,
        ),
      )
    }
    if (absenceOf(ast.value).forms.none) {
      return Result.fail(
        unsupportedError(
          `${operator} is inside the Option at "${Path.format(at)}", which the step refuses`,
        ),
      )
    }
    if (!mayHoldNoValue(ast.value)) continue
    const column = presence(ast.value, at)
    if (Option.isNone(column)) {
      return Result.fail(
        unsupportedError(
          `${operator}: "${Path.format(at)}" may hold no value, which refuses the step, and no field under it says when it holds no value`,
        ),
      )
    }
    checks.push(q`${columnPiece(column.value)} IS NULL`)
  }
  return Result.succeed(joined(checks, ' OR '))
}

const tagLiteralKind = (value: unknown): OperandKind =>
  typeof value === 'string'
    ? 'text'
    : typeof value === 'number'
      ? 'number'
      : typeof value === 'boolean'
        ? 'boolean'
        : 'unknown'

/** The single declared kind of a tagged union's discriminant at `at`, or `'unknown'` if mixed/absent. */
const unionTagKind = (state: SchemaAST.AST, at: ReadonlyArray<string>): OperandKind => {
  const kinds = new Set<OperandKind>()
  for (const ast of astsAt(state, at)) {
    const tagged = taggedUnion(present(ast))
    if (Option.isNone(tagged)) continue
    for (const tag of tagged.value.tags) kinds.add(tagLiteralKind(tag))
  }
  if (kinds.size !== 1 || kinds.has('unknown')) return 'unknown'
  const [only] = kinds
  return only ?? 'unknown'
}

/**
 * Two tags of the union at `at` that the database holds as one text: it
 * stores each lone surrogate as U+FFFD (`Node.wellFormed`), so its tag column
 * cannot tell apart variants the step does (`Object.is` on the tag held).
 */
const collapsedTags = (
  state: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<readonly [string, string]> => {
  for (const ast of astsAt(state, at)) {
    const tagged = taggedUnion(present(ast))
    if (Option.isNone(tagged)) continue
    const stored = new Map<string, string>()
    for (const tag of tagged.value.tags) {
      if (typeof tag !== 'string') continue
      const text = Node.wellFormed(tag)
      const other = stored.get(text)
      if (other !== undefined) return Option.some([other, tag])
      stored.set(text, tag)
    }
  }
  return Option.none()
}

/** Single emitter for a `tagWrite` refusal check: requires `SameKindProof` from `sameKind`. */
const emitTagWrite = (
  at: ReadonlyArray<string>,
  tag: string,
  value: Sql,
  _proof: SameKindProof,
  dialect: SqlDialect,
  isText: boolean,
): Sql =>
  q`NOT COALESCE(${columnPiece([...at, tag])}${sqliteCollation(dialect, isText)} = (${value}), FALSE)`

/** Single emitter for a variant `allowed` tag check: validates every tag through `literal()` and `SameKindProof`. */
const emitAllowedTags = (
  at: ReadonlyArray<string>,
  tag: string,
  allowed: ReadonlyArray<unknown>,
  _proof: SameKindProof,
  dialect: SqlDialect,
): Lowered => {
  if (allowed.length === 0) return Result.succeed(textPiece('TRUE'))
  const items: Array<Sql> = []
  for (const value of allowed) {
    const bound = literal(value)
    if (Result.isFailure(bound)) return bound
    items.push(bound.success)
  }
  const isText = allowed.some(each => typeof each === 'string')
  return Result.succeed(
    q`${columnPiece([...at, tag])}${sqliteCollation(dialect, isText)} NOT IN (${joined(items, ', ')})`,
  )
}

/**
 * The SQL true where a union `target` passes through holds a variant that
 * does not declare the field written, where `Transition.run` refuses the
 * write (`variantChecks`): its tag column is none of the tags that do. A
 * write of the tag, `rhs`, refuses where the tag column holds another.
 */
const variantRefusal = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
  rhs: Option.Option<readonly [node: Node.Node, sql: Sql]>,
  dialect: SqlDialect,
): Lowered => {
  if (Option.isNone(state)) return Result.succeed([])
  const operator = `the write of ${Path.format(target)}`
  const walked = variantChecks(state.value, target)
  if (Result.isFailure(walked)) {
    return Result.fail(unsupportedError(`${operator}: "${Path.format(target)}" ${walked.failure}`))
  }
  const { checks, tagWrite } = walked.success
  for (const { at } of [...Option.toArray(tagWrite), ...checks]) {
    const collapsed = collapsedTags(state.value, at)
    if (Option.isSome(collapsed)) {
      const [one, other] = collapsed.value
      return Result.fail(
        unsupportedError(
          `${operator}: the tags ${JSON.stringify(one)} and ${JSON.stringify(other)} of "${Path.format(at)}" are one text once each lone surrogate is U+FFFD, as the database stores it, so it stores as one the variants the step tells apart`,
        ),
      )
    }
  }
  const parts: Array<Sql> = []
  if (Option.isSome(tagWrite)) {
    if (Option.isNone(rhs)) {
      return Result.fail(unsupportedError(`${operator}: tag write missing RHS expression`))
    }
    const { at, tag } = tagWrite.value
    const [rhsNode, rhsSql] = rhs.value
    const tagKind = unionTagKind(state.value, at)
    const checked = sameKind(operator, [
      [Path.format([...at, tag]), tagKind],
      [describeOperand(rhsNode), operandKind(rhsNode)],
    ])
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    parts.push(emitTagWrite(at, tag, rhsSql, checked.success, dialect, tagKind === 'text'))
  }
  for (const { at, tag, allowed } of checks) {
    const tagKind = unionTagKind(state.value, at)
    const checked = sameKind(operator, [
      [Path.format([...at, tag]), tagKind],
      ...allowed.map(each => [String(each), tagLiteralKind(each)] as const),
    ])
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    const checkSql = emitAllowedTags(at, tag, allowed, checked.success, dialect)
    if (Result.isFailure(checkSql)) return checkSql
    parts.push(checkSql.success)
  }
  return Result.succeed(joined(parts, ' OR '))
}

/** Whether `ast` is or contains an empty struct (`Schema.Struct({})`), which has no SQL column. */
const hasEmptyStruct = (ast: SchemaAST.AST): boolean =>
  structsOf(ast).some(
    member =>
      member.propertySignatures.length === 0 ||
      member.propertySignatures.some(
        field => typeof field.name === 'string' && hasEmptyStruct(field.type),
      ),
  )

/**
 * Verify that every field constructed by `Rec.make` in a whole-struct write
 * (including inside `If` and `Match` arms) maps to a column in `allowed`, so
 * refusing extra fields are never silently dropped.
 */
const checkWholeRecordFields = (
  value: Node.Node,
  allowed: ReadonlyArray<ReadonlyArray<string>>,
  prefix: ReadonlyArray<string> = [],
): Result.Result<void, string> =>
  Node.$match(value, {
    Lit: () => Result.succeed(undefined),
    Path: () => Result.succeed(undefined),
    Rows: () => Result.succeed(undefined),
    Opaque: () => Result.succeed(undefined),
    Call: call =>
      Option.match(recordFields(call), {
        onNone: () => Result.succeed(undefined),
        onSome: fields => {
          for (const [name, fieldNode] of fields) {
            const sub = allowed.filter(col => col[0] === name).map(col => col.slice(1))
            if (sub.length === 0) {
              return Result.fail(
                `record field "${Path.format([...prefix, name])}" has no column under the target struct`,
              )
            }
            if (sub.some(rest => rest.length > 0)) {
              const nested = checkWholeRecordFields(fieldNode, sub, [...prefix, name])
              if (Result.isFailure(nested)) return nested
            }
          }
          return Result.succeed(undefined)
        },
      }),
    If: ({ then, otherwise }) =>
      Result.flatMap(checkWholeRecordFields(then, allowed, prefix), () =>
        checkWholeRecordFields(otherwise, allowed, prefix),
      ),
    Match: ({ cases, otherwise }) => {
      for (const [, arm] of cases) {
        const checked = checkWholeRecordFields(arm, allowed, prefix)
        if (Result.isFailure(checked)) return checked
      }
      return Option.match(otherwise, {
        onNone: () => Result.succeed(undefined),
        onSome: arm => checkWholeRecordFields(arm, allowed, prefix),
      })
    },
  })

/**
 * The columns a row keeps under a value of Schema `ast`, from it: one per
 * field of every struct it may hold, a field holding a struct by that
 * struct's, in the order the members declare them.
 */
const columnsUnder = (ast: SchemaAST.AST): ReadonlyArray<ReadonlyArray<string>> => {
  const seen = new Map<string, ReadonlyArray<string>>()
  for (const member of structsOf(ast)) {
    for (const field of member.propertySignatures) {
      if (typeof field.name !== 'string') continue
      const inner = columnsUnder(field.type)
      for (const rest of inner.length === 0 ? [[]] : inner) {
        const column = [field.name, ...rest]
        seen.set(JSON.stringify(column), column)
      }
    }
  }
  return [...seen.values()]
}

/**
 * The columns under `target` where its Schema holds a struct or a union of
 * structs, written whole: none where it is one column, or where the Schema
 * does not say (members that give a field on the way two Schemas).
 */
const wholeColumns = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> => {
  let ast = state
  for (const name of target) {
    ast = Option.flatMap(ast, parent => {
      const types = new Set(
        structsOf(parent).flatMap(member =>
          member.propertySignatures.filter(field => field.name === name).map(field => field.type),
        ),
      )
      const [only] = types
      return types.size === 1 && only !== undefined ? Option.some(only) : Option.none()
    })
  }
  return Option.flatMap(ast, held => {
    const columns = columnsUnder(held)
    return columns.length === 0 ? Option.none() : Option.some(columns)
  })
}

/** Whether `target` resolves to distinct Schemas across union variants where at least one is a struct. */
const isHeterogeneousStruct = (state: SchemaAST.AST, target: ReadonlyArray<string>): boolean => {
  const targets = new Set(astsAt(state, target))
  return targets.size > 1 && [...targets].some(ast => columnsUnder(ast).length > 0)
}

/**
 * What a value written whole at `target` puts in the column `rest` under it:
 * a field of a record `Transition.replace` builds (null where it lacks the
 * field), of a literal, or of each branch of a conditional; the column itself
 * where the value is the target's own (a branch that keeps it). Any other
 * value is refused, with why.
 */
const columnOf = (
  value: Node.Node,
  rest: ReadonlyArray<string>,
  target: ReadonlyArray<string>,
): Result.Result<Node.Node, string> => {
  const [name, ...under] = rest
  if (name === undefined) return Result.succeed(value)
  const inner = (node: Node.Node) => columnOf(node, rest, target)
  return Node.$match(value, {
    Lit: ({ value: held }) =>
      Node.isRefusal(held)
        ? Result.succeed(value)
        : Result.succeed(
            Node.Lit({
              value: Path.readable(readSegments(held, rest)),
            }),
          ),
    Call: call =>
      Option.match(recordFields(call), {
        onNone: () =>
          Result.fail(
            'a value written whole is held in a column per field, so SQL writes one from its fields (Transition.replace) or a literal',
          ),
        onSome: fields => {
          const field = fields.find(([each]) => each === name)
          return field === undefined
            ? Result.succeed(Node.Lit({ value: null }))
            : columnOf(field[1], under, target)
        },
      }),
    If: ({ cond, then, otherwise }) =>
      Result.map(Result.all([inner(then), inner(otherwise)]), ([kept, other]) =>
        Node.If({ cond, then: kept, otherwise: other }),
      ),
    Match: ({ on, cases, otherwise }) =>
      Result.map(
        Result.all([
          Result.all(
            cases.map(([label, arm]) => Result.map(inner(arm), each => [label, each] as const)),
          ),
          Option.match(otherwise, {
            onNone: () => Result.succeed(Option.none<Node.Node>()),
            onSome: arm => Result.map(inner(arm), Option.some),
          }),
        ]),
        ([arms, rest]) => Node.Match({ on, cases: arms, otherwise: rest }),
      ),
    Path: path =>
      path.bound === undefined && Path.format(path.segments) === Path.format(['state', ...target])
        ? Result.succeed(Node.Path({ segments: [...path.segments, ...rest], ast: Option.none() }))
        : Result.fail(
            `"${Path.format(path.segments)}" is copied whole, and a struct read whole has no column`,
          ),
    Rows: ({ fold }) => Result.fail(`rows.${fold.id} gives a value SQL holds in no column`),
    Opaque: () => Result.fail('an opaque value is not lowered to SQL'),
  })
}

/**
 * `result` with its `LowerUnsupportedError` placed under `transition` where it
 * is a machine's arm, which carries the tag it was registered under as `name`
 * (`Machine.make`, `compose`, `lift`): in a machine of many arms each part
 * then says which arm SQL cannot lower, not only which term.
 */
export const namingTransition = <A, E extends LowerUnsupportedError | Refused>(
  transition: object,
  result: Result.Result<A, E>,
): Result.Result<A, E | LowerUnsupportedError> => {
  if (!('name' in transition) || typeof transition.name !== 'string') return result
  const name = transition.name
  return Result.mapError(result, (error): E | LowerUnsupportedError =>
    error instanceof LowerUnsupportedError ? within(error, `the transition "${name}"`) : error,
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
  refused.length === 0 ? when : q`${when} AND NOT COALESCE((${refused}), FALSE)`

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
  front: Front = defaultFront,
): Result.Result<LoweredUpdate, LowerUnsupportedError | Refused> =>
  Result.flatMap(stepAdmits(transition, input), () =>
    lowerStep(transition, specializingFront({ partial: { input, supplied: {} } }, front), {
      dialect,
      rowPrefix: stateRow,
      ...(total === undefined ? {} : { total }),
    }),
  )

/**
 * What the step's `UPDATE` checks before it lowers anything: a write to make,
 * the input against its Schema and the supplied values. Stored SQL runs it
 * before the store, so a kept statement never answers an input this refuses.
 */
export const stepAdmits = <State, Input, Emit>(
  transition: Transition<State, Input, Emit>,
  input: Input,
): Result.Result<void, LowerUnsupportedError | Refused> => {
  if (transition.writes.length === 0) return Result.fail(noWrites())
  for (const stage of StepOrder) {
    switch (stage) {
      case 'Input':
        if (
          Option.isSome(transition.inputSchema) &&
          !Schema.is(transition.inputSchema.value)(input)
        ) {
          return Result.fail(new Refused({ why: Why.Input() }))
        }
        break
      case 'Supplied':
        if (Option.exists(transition.suppliedSchema, schema => !Schema.is(schema)({}))) {
          return Result.fail(new Refused({ why: Why.Supplied() }))
        }
        break
      // Decided per row by the update's screen (`updateGuard`), which leaves a row unwritten
      // where any of them refuses: their order picks only which refusal is first.
      case 'Guard':
      case 'WriteValues':
      case 'EmitValues':
      case 'Writes':
        break
      default:
        return stage satisfies never
    }
  }
  return Result.void
}

// No write exists to name. A guard is not the missing assignment.
const noWrites = () => unsupportedError('cannot lower a transition with no writes to a SQL UPDATE')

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
  front: Front = defaultFront,
): Option.Option<LowerUnsupportedError> => {
  if (transition.writes.length === 0) return Option.some(noWrites())
  return Result.match(
    lowerStep(transition, front, {
      dialect,
      rowPrefix: wholeEnv,
      ...(total === undefined ? {} : { total }),
    }),
    { onFailure: Option.some, onSuccess: () => Option.none() },
  )
}

const lowerStep = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  front: Front,
  options: {
    readonly dialect: SqlDialect
    readonly rowPrefix: Path.AnyPath
    readonly total?: (op: Node.ForeignOp) => boolean
  },
): Result.Result<LoweredUpdate, LowerUnsupportedError> => {
  // A step refuses where any value it computes does (`Transition.run`): each write's,
  // each emit's condition, and the fields of an emit whose condition holds.
  for (const node of [
    transition.when.node,
    ...transition.writes.map(write => write.value.node),
    ...transition.emits.flatMap(entry => [
      ...entry.fields.map(([, field]) => field),
      ...Option.toArray(entry.when),
    ]),
  ]) {
    const refused = foldRefusalIn(node)
    if (Option.isSome(refused)) return Result.fail(refused.value)
  }
  const refusals: Array<Sql> = []
  const sets: Array<LoweredUpdate['sets'][number]> = []
  const state = Option.map(transition.stateSchema, schema => schema.ast)
  const prepare = (node: Node.Node): Node.Node => {
    const folded = runFront(front, node)
    return Option.isSome(state)
      ? withSchemaAst(folded, state.value, options.rowPrefix.segments)
      : folded
  }
  for (const write of transition.writes) {
    const source = write.value.node
    if (write.holds !== undefined) {
      return Result.fail(
        unsupportedError(
          `the write of ${Path.format(write.target)}: a declared set or keyed list column is not written by SQL`,
          source,
        ),
      )
    }
    const parents = parentRefusal(state, write.target)
    if (Result.isFailure(parents)) return Result.fail(atNode(parents.failure, source))
    refusals.push(sourced(parents.success, source))
    const value = prepare(source)
    const fromWrite = (sql: Sql) => sourced(sql, source, value)
    const failed = (error: LowerUnsupportedError) => Result.fail(atNode(error, source, value))
    const operator = `the write of ${Path.format(write.target)}`
    if (Option.isSome(state) && astsAt(state.value, write.target).some(hasEmptyStruct)) {
      return Result.fail(
        unsupportedError(
          `${operator}: an empty struct has no SQL column and cannot be written by SQL`,
          source,
        ),
      )
    }
    const columns = wholeColumns(state, write.target)
    if (
      Option.isNone(columns) &&
      Option.isSome(state) &&
      isHeterogeneousStruct(state.value, write.target)
    ) {
      return Result.fail(
        unsupportedError(
          `${operator}: distinct struct Schemas across union variants are not written whole by SQL`,
          source,
        ),
      )
    }
    if (Option.isSome(columns)) {
      const fieldsValid = checkWholeRecordFields(value, columns.value)
      if (Result.isFailure(fieldsValid)) {
        return Result.fail(unsupportedError(`${operator}: ${fieldsValid.failure}`, source))
      }
      // A struct or variant written whole: each column of the row under it, from its field.
      const variant = variantRefusal(state, write.target, Option.none(), options.dialect)
      if (Result.isFailure(variant)) return failed(variant.failure)
      refusals.push(fromWrite(variant.success))
      for (const rest of columns.value) {
        const part = columnOf(value, rest, write.target)
        if (Result.isFailure(part)) {
          return Result.fail(unsupportedError(`${operator}: ${part.failure}`, source))
        }
        const fieldNode = Option.isSome(state)
          ? withSchemaAst(part.success, state.value, options.rowPrefix.segments)
          : part.success
        const kept = lowerKept(fieldNode, options, operator)
        if (Result.isFailure(kept)) return failed(kept.failure)
        const targetPath = [...write.target, ...rest]
        const normalized = normalizeNegativeZero(options.dialect, fieldNode, kept.success.value, {
          targetAst: singleAstAt(state, targetPath),
          context: operator,
        })
        if (Result.isFailure(normalized)) return failed(normalized.failure)
        sets.push([targetPath, fromWrite(normalized.success), source])
        refusals.push(fromWrite(kept.success.refused))
      }
      continue
    }
    const kept = lowerKept(value, options, operator)
    if (Result.isFailure(kept)) return failed(kept.failure)
    const normalized = normalizeNegativeZero(options.dialect, value, kept.success.value, {
      targetAst: singleAstAt(state, write.target),
      context: operator,
    })
    if (Result.isFailure(normalized)) return failed(normalized.failure)
    const variant = variantRefusal(
      state,
      write.target,
      Option.some([value, normalized.success] as const),
      options.dialect,
    )
    if (Result.isFailure(variant)) return failed(variant.failure)
    // `kept.success.value` is lowered with `covered = true`, so `kept.success.refused`
    // must gate `variant.success` inside CASE rather than sitting beside it in OR.
    if (variant.success.length > 0 && kept.success.refused.length > 0) {
      refusals.push(
        fromWrite(q`(CASE WHEN ${kept.success.refused} THEN TRUE ELSE ${variant.success} END)`),
      )
    } else {
      refusals.push(fromWrite(variant.success), fromWrite(kept.success.refused))
    }
    sets.push([write.target, fromWrite(normalized.success), source])
  }
  for (const entry of transition.emits) {
    const operator = `the emit of "${entry.tag}"`
    const fields: Array<Sql> = []
    for (const [, field] of entry.fields) {
      const term = prepare(field)
      const refused = lowerRefusal(term, options, operator)
      if (Result.isFailure(refused)) return Result.fail(atNode(refused.failure, field, term))
      fields.push(sourced(refused.success, field, term))
    }
    const fieldsRefused = joined(
      fields.filter(each => each.length > 0),
      ' OR ',
    )
    if (Option.isNone(entry.when)) {
      refusals.push(fieldsRefused)
      continue
    }
    const when = prepare(entry.when.value)
    const whenDomain = checkArgDomain(operator, when, 'boolean')
    if (Result.isFailure(whenDomain))
      return Result.fail(atNode(whenDomain.failure, entry.when.value, when))
    const whenRefused = lowerRefusal(when, options, operator)
    if (Result.isFailure(whenRefused))
      return Result.fail(atNode(whenRefused.failure, entry.when.value, when))
    refusals.push(sourced(whenRefused.success, entry.when.value, when))
    if (fieldsRefused.length === 0) continue
    const fires = lowerNode(when, { ...options, observe: 'value' })
    if (Result.isFailure(fires)) return Result.fail(atNode(fires.failure, entry.when.value, when))
    refusals.push(
      q`((${sourced(fires.success, entry.when.value, when)}) IS TRUE AND COALESCE((${fieldsRefused}), FALSE))`,
    )
  }
  const guard = prepare(transition.when.node)
  const lowered = lowerPredicate(guard, options, 'transition.when')
  if (Result.isFailure(lowered))
    return Result.fail(atNode(lowered.failure, transition.when.node, guard))
  return Result.succeed({
    sets,
    when: sourced(lowered.success, transition.when.node, guard),
    refused: joined(
      refusals.filter(each => each.length > 0),
      ' OR ',
    ),
  })
}
