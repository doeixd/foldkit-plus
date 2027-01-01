/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit-drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { nodeOf } from './term.js'
import { type AskedOptions, checkReaderOptions, givenOption } from './optionReads.js'
import { madeApart } from './ops/passedOn.js'
import { atNode, sourced } from './sqlSource.js'
import { Option, Result, Schema, SchemaAST } from 'effect'
import { leftOut } from './absenceWrite.js'
import { KeyLeftOut } from './placeBefore.js'
import { holdPlanOf } from './writeHoldsOf.js'
import { absenceOf, admission, nullWriteOf, readSegments } from './build.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { joinedReadForms } from './pathReadOf.js'
import { structsOf } from './abstract/readers.js'
import { checkOf } from './checkOf.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { inOp } from './ops/eq.js'
import { isAlwaysInteger } from './ops/integerTerm.js'
import { isNullOp } from './ops/optOps.js'
import { gteOp, gtOp, lteOp, ltOp } from './ops/ord.js'
import { mayBeNaN, mayHoldNul } from './passes/shape.js'
import { numberShape } from './passes/shapeSchema.js'
import { checksApart } from './sqlChecksApart.js'
import { admits, Check, portableCheck, Rule, type PortableCheck } from './valueCheck.js'
import { recordFields } from './ops/rec.js'
import { heldRecord } from './sqlHeldRecord.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { LowerUnsupportedError, within, type UnsupportedPart } from './passes/error.js'
import { run as runFront, standard as defaultFront, type Front } from './passes/front.js'
import { specializingFront } from './passes/specialize.js'
import * as Path from './path.js'
import { withValues } from './replaceReads.js'
import { openedInTerm } from './pathStore.js'
import { membersDroppingChecks, membersOf } from './absenceShape.js'
import {
  astsAt,
  collectBuiltinChecks,
  kindCheckPredicate,
  kindRule,
  literalRules,
  lowerPgNanUpperBound,
  matchPgNanUpperBound,
  matchSqliteNulTextCheck,
  peelNullGuards,
  singleAstAt,
  withSchemaAst,
} from './sqlCheckExact.js'
import { storedFormRules } from './sqlStoredForm.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import {
  lowerKept,
  lowerNode,
  lowerPredicate,
  lowerRefusal,
  type SqlDialect,
} from './sqlLowering.js'
import { checkArgDomain, describeOperand, sameKind, type SameKindProof } from './sqlOperandKinds.js'
import {
  columnPiece,
  holdsSymbol,
  joined,
  literal,
  q,
  Sql,
  sqlBool,
  sqlIsFalse,
  sqlIsTrue,
  sqlLowerPass,
  sqlTargetId,
  unsupportedError,
} from './sqlPieces.js'
import { isNull, nullOr } from './sqlNull.js'
import { exactValue, notEmptyPredicate, sqliteCollation } from './sqlExact.js'
import { foldRefusalIn } from './sqlRelatedRows.js'
import { operandKind, type OperandKind } from './passes/shapeKind.js'
import { fieldsOf, finiteColumns, mayHoldNoValue, presence, witnesses } from './sqlPresence.js'
import type { Refused, Transition } from './transition.js'
import { destinationOf } from './transitionEmit.js'
import { owedBeyond, owedReason } from './transitionOwed.js'
import type { Owner } from './transitionShape.js'
import { collapsedTextTags, taggedUnion, variantChecks } from './variantWrite.js'
import { StepOrder } from './writeStepOrder.js'
import type { Authentic } from './made.js'

type Lowered = Result.Result<Sql, LowerUnsupportedError>

const wholeEnv = Path.root()
const stateRow = Path.of<{ readonly state: object }>().state

/** A `CHECK` condition alongside every check of its Schema it leaves out. */
export interface PartialCheck<Text> {
  readonly sql: Text
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
}

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true, plus `omitted` for every check `Expr.rulesOfExact` could not express
 * as an `Expr` or that SQL cannot enforce faithfully on `dialect`.
 */
export const lowerCheckPartial = (
  schema: Schema.Top,
  dialect: SqlDialect,
): Result.Result<PartialCheck<Sql>, LowerUnsupportedError> => {
  const finite = finiteColumns(schema.ast)
  if (Result.isFailure(finite)) return Result.fail(finite.failure)
  const { rules: schemaRules, unread: baseUnread } = Expr.rulesOfExact(schema)
  const unread: Array<Expr.UnreadCheck> = []
  const kinds: Array<Sql> = []
  for (const check of baseUnread) {
    const kind = kindRule(check, dialect)
    if (Option.isNone(kind)) unread.push(check)
    else if (Result.isFailure(kind.value)) return Result.fail(kind.value.failure)
    else kinds.push(...kind.value.success)
  }
  const builtins = collectBuiltinChecks(schema.ast)
  const rules: Array<Sql> = []
  for (const rule of schemaRules) {
    const original = nodeOf(rule.expr)
    const annotated = withSchemaAst(original, schema.ast)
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
            return Result.fail(atNode(nanSafe.failure, original, annotated))
          rules.push(sourced(nanSafe.success, original, annotated))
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
    if (Result.isFailure(lowered)) return Result.fail(atNode(lowered.failure, original, annotated))
    rules.push(sourced(lowered.success, original, annotated))
  }
  const literals = literalRules(schema.ast)
  unread.push(...literals.omitted)
  for (const [, rule] of literals.rules) {
    const lowered = lowerPredicate(rule, { dialect, rowPrefix: wholeEnv, check: true }, 'toCheck')
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    rules.push(lowered.success)
  }
  rules.push(...kinds)
  const stored = storedFormRules(schema.ast, dialect)
  rules.push(...stored.rules)
  unread.push(...stored.omitted)
  if (rules.length === 0) return Result.succeed({ sql: sqlBool(dialect, true), omitted: unread })
  const all = joined(rules, ' AND ')
  return Result.succeed({ sql: sqlIsTrue(dialect, all), omitted: unread })
}

/**
 * `check`'s condition where it leaves no check of its Schema out; otherwise
 * the refusal naming each one, so a `CHECK` weaker than its Schema is only
 * ever stored by asking for it (`toCheckPartial`).
 */
export const exactCheck = <Text>(
  check: PartialCheck<Text>,
): Result.Result<Text, LowerUnsupportedError> => {
  const [first, ...rest] = check.omitted.map((omitted): UnsupportedPart => ({
    at: omitted.at.length === 0 ? [] : [Path.format(omitted.at)],
    node: Option.none(),
    detail: `${omitted.describe}: SQL does not state this check here, so a CHECK without it stores values the Schema refuses`,
    fix: 'toCheckPartial writes the CHECK without it and lists it in omitted',
  }))
  return first === undefined
    ? Result.succeed(check.sql)
    : Result.fail(
        new LowerUnsupportedError({
          target: sqlTargetId,
          pass: sqlLowerPass,
          parts: [first, ...rest],
        }),
      )
}

/**
 * A transition for one input: what each written column becomes, the guard,
 * and the SQL true where the step refuses (empty where it cannot).
 */
interface LoweredUpdate {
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
    checks.push(isNull(columnPiece(column.value)))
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
    const tagged = taggedUnion(membersDroppingChecks(ast))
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
    const tagged = taggedUnion(membersDroppingChecks(ast))
    if (Option.isNone(tagged)) continue
    const collision = collapsedTextTags(tagged.value)
    if (Option.isSome(collision)) return collision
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
  q`NOT COALESCE(${columnPiece([...at, tag])}${sqliteCollation(dialect, isText)} = (${exactValue(dialect, value)}), ${sqlBool(dialect, false)})`

/** Single emitter for a variant `allowed` tag check: validates every tag through `literal()` and `SameKindProof`. */
const emitAllowedTags = (
  at: ReadonlyArray<string>,
  tag: string,
  allowed: ReadonlyArray<unknown>,
  _proof: SameKindProof,
  dialect: SqlDialect,
): Lowered => {
  if (allowed.length === 0) return Result.succeed(sqlBool(dialect, true))
  const items: Array<Sql> = []
  for (const value of allowed) {
    const bound = literal(value)
    if (Result.isFailure(bound)) return bound
    items.push(exactValue(dialect, bound.success))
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
  if (Option.isNone(state)) return Result.succeed(Sql.empty)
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
              value: openedInTerm(readSegments(held, rest)),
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
        ? Result.succeed(
            Node.Path({
              segments: [...path.segments, ...rest],
              ast: Option.none(),
              ...joinedReadForms(Node.formsAlong(path), rest, Option.none()),
            }),
          )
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

/** The policy and implementations of `options`, read once; a refusal where MetaKit did not make one of them. */
export const askClaims = (
  options: ClaimOptions | undefined,
): Result.Result<AskedOptions<'implementations'>, LowerUnsupportedError> => {
  const asked = checkReaderOptions(options, 'implementations')
  return asked.ok ? Result.succeed(asked) : Result.fail(unsupportedError(asked.refusal.message))
}

/** The claims that were asked, as the options a pipeline is run with. */
export const claimsOf = ({
  implementations,
  rewritePolicy,
}: AskedOptions<'implementations'>): ClaimOptions => ({
  ...(rewritePolicy === undefined ? {} : { rewritePolicy }),
  ...(implementations === undefined ? {} : { implementations }),
})

/**
 * Which custom operations' `total` claim the policy lets SQL read, for the
 * implementations a `verified` policy's evidence was issued for: the gate
 * every reader of a claim passes (`RewritePolicy.applies`), so with no policy
 * no claim is read.
 */
export const totalUnder =
  ({ rewritePolicy, implementations }: AskedOptions<'implementations'>) =>
  (op: Node.ForeignOp): boolean =>
    RewritePolicy.applies(rewritePolicy, op, 'total', implementations)

/**
 * Which custom operations' declared claims the policy lets SQL read, for the
 * implementations a `verified` policy's evidence was issued for.
 */
export const claimUnder =
  ({ rewritePolicy, implementations }: AskedOptions<'implementations'>) =>
  (op: Node.ForeignOp, kind: RewritePolicy.ForeignClaimKind): boolean =>
    RewritePolicy.applies(rewritePolicy, op, kind, implementations)

/** The rows an update writes: those its guard holds of and whose step does not refuse. */
export const updateGuard = (
  { when, refused }: LoweredUpdate,
  dialect: SqlDialect = 'postgres',
): Sql =>
  refused.length === 0
    ? when
    : q`(${when}) AND NOT COALESCE((${refused}), ${sqlBool(dialect, false)})`

/**
 * The options a SQL door for a transition or a migration takes last:
 * `supplied`, typed by the definition, is required where it declares supplied
 * values and not taken where it declares none, as `Transition.run` takes them.
 */
export type SuppliedOptionsArgs<Supplied, Options> = [keyof Supplied] extends [never]
  ? [options?: Options]
  : [options: Options & { readonly supplied: NoInfer<Supplied> }]

/** The supplied values a door's options carry (`SuppliedOptionsArgs`), where they carry any. */
export const suppliedOf = (
  options: object | undefined,
): Result.Result<unknown, LowerUnsupportedError> => {
  const supplied = givenOption(options, 'supplied', 'supplied')
  return supplied.ok
    ? Result.succeed(supplied.value)
    : Result.fail(unsupportedError(supplied.refusal.message))
}

/**
 * Lower `transition` for `input` and the values it is `supplied`. Both are
 * checked against the transition's Schemas first: the guard and the proofs
 * take their rules as given, so an update built from values that break them
 * is refused. `total` says which custom operations' `total` claim the
 * caller's policy lets the lowering read (`totalUnder`).
 */
export const lowerUpdate = <State, Input, Emit, Supplied, InputServices>(
  transition: Authentic<Transition<State, Input, Emit, Supplied, InputServices>>,
  input: Input,
  supplied: unknown,
  dialect: SqlDialect,
  total?: (op: Node.ForeignOp) => boolean,
  front: Front = defaultFront,
  claim?: AskedOptions<'implementations'>,
): Result.Result<LoweredUpdate, LowerUnsupportedError | Refused> =>
  Result.flatMap(stepAdmits(transition, input, supplied), admitted => {
    if (holdsSymbol(admitted.input)) {
      return Result.fail(
        unsupportedError('the input holds a symbol, which is not a value a column holds'),
      )
    }
    if (holdsSymbol(admitted.supplied)) {
      return Result.fail(
        unsupportedError('a supplied value holds a symbol, which is not a value a column holds'),
      )
    }
    return lowerStep(
      transition,
      specializingFront(
        {
          partial: { input: admitted.input, supplied: admitted.supplied },
          foreign: claim?.implementations,
          rewritePolicy: claim?.rewritePolicy,
        },
        front,
      ),
      {
        dialect,
        rowPrefix: stateRow,
        ...(total === undefined ? {} : { total }),
        ...(claim === undefined ? {} : { claim: claimUnder(claim) }),
      },
    )
  })

/**
 * What the step's `UPDATE` checks before it lowers anything: a write to make,
 * the input and the supplied values against their Schemas (absent supplied
 * values are none, as `Transition.run` reads them). It gives the copies the
 * checks made. Stored SQL runs it before the store, so a kept statement never
 * answers values this refuses.
 */
export const stepAdmits = <State, Input, Emit, Supplied, InputServices>(
  transition: Authentic<Transition<State, Input, Emit, Supplied, InputServices>>,
  input: Input,
  supplied: unknown,
): Result.Result<
  { readonly input: Input; readonly supplied: unknown },
  LowerUnsupportedError | Refused
> => {
  if (transition.writes.length === 0) return Result.fail(noWrites())
  let admittedInput: Input = input
  let admittedSupplied: unknown = supplied ?? {}
  for (const stage of StepOrder) {
    switch (stage) {
      case 'Input': {
        const admitted = admission(transition, stage, admittedInput)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)
        // cast: the copy the input's whole check made, of the input's type
        admittedInput = admitted.success as Input
        break
      }
      case 'Supplied': {
        const admitted = admission(transition, stage, admittedSupplied)
        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)
        admittedSupplied = admitted.success
        break
      }
      // A row is read by the database, never by caller code: there is no value to copy.
      case 'State':
      // Decided per row by the update's screen (`updateGuard`), which leaves a row unwritten
      // where any of them refuses: their order picks only which refusal is first.
      case 'Guard':
      case 'WriteValues':
      case 'EmitValues':
      case 'Writes':
      // The update's `Written` screen (`writtenScreen`), or a decline where it cannot state it.
      case 'Written':
        break
      default:
        return stage satisfies never
    }
  }
  return Result.succeed({ input: admittedInput, supplied: admittedSupplied })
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
  transition: Authentic<Transition<State, Input, Emit, Supplied, InputServices>>,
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

/** The arithmetic whose result is finite, null or refused: an operand past ±(2^53−1) or non-finite refuses. */
const finiteArithmetic: ReadonlySet<string> = new Set(['num.add', 'num.sub', 'num.mul', 'num.neg']) // state: a fixed set read once, never written

/** Whether `term` gives a finite number, null or a refusal on every row, by its shape alone. */
const isAlwaysFinite = (term: Node.Node): boolean =>
  isAlwaysInteger(term) ||
  Node.$match(term, {
    Lit: ({ value }) => value === null || (typeof value === 'number' && Number.isFinite(value)),
    Path: ({ ast }) =>
      Option.exists(ast, each => Option.exists(numberShape(each), shape => shape.finite)),
    Call: ({ op }) => finiteArithmetic.has(op.id),
    If: ({ then, otherwise }) => isAlwaysFinite(then) && isAlwaysFinite(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, branch]) => isAlwaysFinite(branch)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isAlwaysFinite }),
    Opaque: () => false,
    Rows: () => false,
  })

const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>): Node.Node => Node.Call({ op, args })
const lit = (value: unknown): Node.Node => Node.Lit({ value })
const isNullNode = (term: Node.Node) => call(isNullOp, term)
const allOf = (conditions: ReadonlyArray<Node.Node>): Node.Node =>
  conditions.length === 0 ? lit(true) : conditions.reduce((all, each) => call(andOp, all, each))

/**
 * What a column's check asks of the term written to it: `conditions` that
 * must all be true, and whether the term must be a safe integer where its
 * shape does not show one (`integer`), and whether it must hold no NUL where
 * its shape does not show that (`noNul`), and whether a text must not be empty
 * (`notEmpty`): each stated in SQL by the screen, true of null.
 */
interface NanUpperBound {
  readonly bound: number
  readonly exclusive: boolean
  readonly nullable: boolean
}

interface Fit {
  readonly conditions: ReadonlyArray<Node.Node>
  readonly integer: boolean
  readonly noNul: boolean
  readonly notEmpty: boolean
  readonly nanUpperBounds: ReadonlyArray<NanUpperBound>
}

/** A fit that asks nothing of the term. */
const fitsWhole: Fit = {
  conditions: [],
  integer: false,
  noNul: false,
  notEmpty: false,
  nanUpperBounds: [],
}

/**
 * The fit of a column that also takes null, which a column of an `Option`
 * holds its none as: `value`'s fit of a term that holds one (`held`), nothing
 * where that asks nothing.
 */
const orNull = (
  term: Node.Node,
  held: boolean,
  value: (held: boolean) => Option.Option<Fit>,
): Option.Option<Fit> =>
  Option.map(value(true), fit =>
    held || (fit.conditions.length === 0 && fit.nanUpperBounds.length === 0)
      ? fit
      : {
          ...fit,
          conditions:
            fit.conditions.length === 0
              ? []
              : [call(orOp, isNullNode(term), allOf(fit.conditions))],
          nanUpperBounds: fit.nanUpperBounds.map(each => ({ ...each, nullable: true })),
        },
  )

/**
 * What a column's portable check asks of `term`, written to it (`Fit`): a
 * literal domain, a number's bounds and kind, a text's kind, and that it is
 * not null unless `held` says it never is, and that a text holds no NUL
 * (`Text.schema`), or is not empty. None where SQL cannot state the check
 * exactly: any other length of a text (it counts UTF-16 units, which SQLite
 * cannot), a pattern, a
 * finite rule of a term whose shape does not show it, a struct, a list, a
 * set, or a union of more than literals and one other member.
 */
const fitOf = (
  check: PortableCheck,
  term: Node.Node,
  held: boolean,
  dialect: SqlDialect,
): Option.Option<Fit> => {
  const notNull = held ? [] : [call(notOp, isNullNode(term))]
  const kind = operandKind(term)
  return Check.$match(check, {
    Anything: () => Option.some(fitsWhole),
    Literals: ({ values }) => {
      const present = values.filter(value => value !== null && value !== undefined)
      const among = present.length === 0 ? lit(false) : call(inOp, term, lit(present))
      return Option.some({
        ...fitsWhole,
        conditions: [values.includes(null) && !held ? call(orOp, isNullNode(term), among) : among],
      })
    },
    Number: ({ rules }) => {
      if (kind !== 'number' && kind !== 'null') return Option.none()
      const int = rules.some(Rule.$is('Int'))
      const nanAllowed =
        dialect === 'postgres' &&
        mayBeNaN(term) &&
        !int &&
        !rules.some(rule => Rule.$is('Finite')(rule) || Rule.$is('Min')(rule))
      const nanUpperBounds: Array<NanUpperBound> = []
      return Option.map(
        Option.all(
          rules.flatMap(rule =>
            Rule.$match(rule, {
              // Stated apart (`Fit.integer`).
              Int: () => [],
              // A safe integer is finite.
              Finite: () => (int || isAlwaysFinite(term) ? [] : [Option.none()]),
              Min: ({ bound, exclusive }) => [
                Option.some(call(exclusive ? gtOp : gteOp, term, lit(bound))),
              ],
              Max: ({ bound, exclusive }) => {
                if (nanAllowed) {
                  nanUpperBounds.push({ bound, exclusive, nullable: false })
                  return []
                }
                return [Option.some(call(exclusive ? ltOp : lteOp, term, lit(bound)))]
              },
              MinLength: () => [Option.none()],
              MaxLength: () => [Option.none()],
              Pattern: () => [Option.none()],
              NoNul: () => [Option.none()],
            }),
          ),
        ),
        bounds => ({
          conditions: [...notNull, ...bounds],
          integer: int && !isAlwaysInteger(term),
          noNul: false,
          notEmpty: false,
          nanUpperBounds,
        }),
      )
    },
    Text: ({ rules }) => {
      if (kind !== 'text' && kind !== 'null') return Option.none()
      const notEmpty = Rule.$is('MinLength')
      const stated = rules.every(
        rule => Rule.$is('NoNul')(rule) || (notEmpty(rule) && rule.length <= 1),
      )
      return stated
        ? Option.some({
            conditions: notNull,
            integer: false,
            noNul: rules.some(Rule.$is('NoNul')) && mayHoldNul(term),
            notEmpty: rules.some(rule => notEmpty(rule) && rule.length === 1),
            nanUpperBounds: [],
          })
        : Option.none()
    },
    Union: ({ members }) => {
      const literals = members.filter(Check.$is('Literals'))
      const values = literals.flatMap(member => member.values)
      const rest = members.filter(member => !Check.$is('Literals')(member))
      // Literal members are one domain; beside one other member, only null is stated apart.
      if (rest.length === 0) return fitOf(Check.Literals({ values }), term, held, dialect)
      if (rest.length !== 1 || values.some(value => value !== null && value !== undefined)) {
        return Option.none()
      }
      // fitTaking already handles absence. A union of one member need not admit null.
      return fitOf(rest[0]!, term, held, dialect)
    },
    Option: ({ value }) => orNull(term, held, each => fitOf(value, term, each, dialect)),
    Struct: () => Option.none(),
    List: () => Option.none(),
    // SQL writes no set.
    Set: () => Option.none(),
    Tested: () => Option.none(),
  })
}

/** `check` of a value held: an `Option`'s some, as its column holds it. */
const heldCheck = (check: Check): Check =>
  Check.$is('Option')(check) ? heldCheck(check.value) : check

/**
 * Whether a check admits a value as its plain JavaScript form: nothing in it
 * is held otherwise (an `Option`, a set, a keyed list).
 */
const heldPlainly = (check: Check): boolean =>
  Check.$match(check, {
    Anything: () => true,
    Literals: () => true,
    Number: () => true,
    Text: () => true,
    Struct: ({ fields }) => fields.every(field => heldPlainly(field.check)),
    List: ({ keyed, elements, rest }) =>
      keyed === undefined &&
      elements.every(element => heldPlainly(element.check)) &&
      rest.every(heldPlainly),
    Union: ({ members }) => members.every(heldPlainly),
    Option: () => false,
    Set: () => false,
    Tested: () => false,
  })

/**
 * What a write of `value` stores at `at` of `owner`: the writer's hold plan
 * run on it (`holdPlanOf`), as a step's write runs it, so SQL and the step
 * cannot disagree on it. A null stores the place's absence (`leftOut` where
 * its key is left out) or a refusal, a value under an `Option` its `Some`.
 * The row's value before is not known here: a null takes the absence the
 * place stores afresh, which its Schema admits as any other it holds.
 */
const storedAt =
  (owner: SchemaAST.AST, at: ReadonlyArray<string>) =>
  (value: unknown): unknown =>
    Option.match(holdPlanOf(owner, at), {
      onNone: () => value,
      onSome: ({ hold }) => hold(value, KeyLeftOut),
    })

/**
 * Whether a literal `term` fits `check`, decided here by the value the write
 * stores (`stored`): a plain value, a null, or a list whose check holds each
 * element plainly, which the column holds as written. None where it is a
 * record, whose fit SQL states.
 */
const literalFits = (
  check: Check,
  term: Node.Node,
  stored: (value: unknown) => unknown,
): Option.Option<boolean> => {
  if (!Node.$is('Lit')(term)) return Option.none()
  const { value } = term
  if (!(
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    (Array.isArray(value) && heldPlainly(heldCheck(check)))
  ))
    return Option.none()
  return Option.some(storedFits(check, stored, value))
}

/** Whether what a write of `value` stores (`stored`) fits `check`. */
const storedFits = (check: Check, stored: (value: unknown) => unknown, value: unknown): boolean => {
  const held = stored(value)
  // A key is left out only where its Schema lets it be (`absentWriteOf`).
  if (held === leftOut) return true
  return !Node.isRefusal(held) && admits(check, held)
}

/** `ast` with its suspensions followed and its encoding dropped: the type a value of it holds. */
const typeOf = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  while (SchemaAST.isSuspend(current)) current = current.thunk()
  return SchemaAST.toType(current)
}

/**
 * Whether every place on the way to `rel` under `root` is a struct's required
 * field holding one struct, so a read of `rel` meets the value its place
 * holds on every row, never a null left by a place above it or a variant
 * that lacks it.
 */
const reachedThrough = (root: SchemaAST.AST, rel: ReadonlyArray<string>): boolean => {
  let current = root
  for (const name of rel) {
    const type = typeOf(current)
    if (!SchemaAST.isObjects(type)) return false
    const field = type.propertySignatures.find(each => each.name === name)
    if (field === undefined || absenceOf(field.type).forms.omitted) return false
    current = field.type
  }
  return true
}

/** The place under the state Schema a read of the row's state meets on every row (`reachedThrough`), and its Schema. */
const statePlace = (
  term: Node.Node,
  root: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  if (!Node.$is('Path')(term) || term.bound !== undefined) return Option.none()
  if (!Path.isPrefix(prefix, term.segments)) return Option.none()
  const rel = term.segments.slice(prefix.length)
  return rel.length > 0 && reachedThrough(root, rel)
    ? singleAstAt(Option.some(root), rel)
    : Option.none()
}

/**
 * Whether `term` is not null on any row the step does not refuse for it: a
 * literal value, a read of a place that holds one on every row, arithmetic of
 * those (whose overflow refuses).
 */
const neverNull = (term: Node.Node, root: SchemaAST.AST, prefix: ReadonlyArray<string>): boolean =>
  Node.$match(term, {
    Lit: ({ value }) => value !== null && value !== undefined,
    Path: () => Option.exists(statePlace(term, root, prefix), witnesses),
    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      finiteArithmetic.has(op.id) &&
      args.every(arg => neverNull(arg, root, prefix)),
    If: () => false,
    Match: () => false,
    Opaque: () => false,
    Rows: () => false,
  })

/**
 * The fit of a column of Schema `ast` that reads as null where `none` says:
 * for the column written, where the write stores a null, and for the place a
 * read copies, where it may hold no value, in whichever form.
 */
const fitTaking = (
  ast: SchemaAST.AST,
  none: boolean,
  term: Node.Node,
  held: boolean,
  dialect: SqlDialect,
): Option.Option<Fit> => {
  const fit = (each: boolean) => fitOfSchema(ast, term, each, dialect)
  return none ? orNull(term, held, fit) : fit(held)
}

/**
 * Whether a read `term` fits as `fit` asks by its own place's check, which
 * the row held before the step: every condition of `fit` is one the place's
 * own check asks of it, and an integer it asks the place's check asks too.
 */
const fitsByOwn = (
  term: Node.Node,
  fit: Fit,
  held: boolean,
  root: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  dialect: SqlDialect,
): boolean =>
  Option.exists(statePlace(term, root, prefix), ast =>
    Option.exists(fitTaking(ast, mayHoldNoValue(ast), term, held, dialect), own => {
      const asked = new Set(own.conditions.map(Node.termKey))
      return (
        fit.conditions.every(each => asked.has(Node.termKey(each))) &&
        (!fit.integer || own.integer) &&
        (!fit.noNul || own.noNul) &&
        (!fit.notEmpty || own.notEmpty) &&
        fit.nanUpperBounds.every(bound =>
          own.nanUpperBounds.some(
            other =>
              other.bound === bound.bound &&
              other.exclusive === bound.exclusive &&
              other.nullable === bound.nullable,
          ),
        )
      )
    }),
  )

/**
 * Whether `node` reads nothing outside itself: no environment path, no opaque
 * or custom operation, so it has one value. A fold over a closed source is
 * closed when it reads only its own binders (`inFold`: a read of a binder is
 * checked at the fold, `Node.unbound`).
 */
const isClosed = (node: Node.Node, inFold = false): boolean => {
  const closed = (part: Node.Node): boolean => isClosed(part, inFold)
  return Node.$match(node, {
    Lit: () => true,
    Path: path => inFold && path.bound !== undefined,
    Call: ({ op, args }) => !Node.isForeign(op) && args.every(closed),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].every(closed),
    Match: ({ on, cases, otherwise }) =>
      closed(on) &&
      cases.every(([, arm]) => closed(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: closed }),
    Opaque: () => false,
    Rows: rows =>
      isClosed(Node.rowsSource(rows.over)) &&
      Node.rowsBody(rows).every(part => isClosed(part, true)) &&
      Option.isNone(Node.unbound(node)),
  })
}

/**
 * `conditions` with each that reads nothing decided: one true dropped, one
 * false or null kept as false. One that refuses stays, as the write it reads
 * refuses the step first.
 */
const settled = (conditions: ReadonlyArray<Node.Node>): ReadonlyArray<Node.Node> =>
  conditions.flatMap(condition => {
    if (!isClosed(condition)) return [condition]
    const value = evalNode(condition, {})
    return Node.isRefusal(value) ? [condition] : value === true ? [] : [lit(false)]
  })

/**
 * The fit of a column of Schema `ast`: its portable check's (`fitOf`), or that
 * of the checks no term states with the terms of the others (`checksApart`),
 * asked of the one Schema a value of it has. A null is `orNull`'s to take.
 */
const fitOfSchema = (
  ast: SchemaAST.AST,
  term: Node.Node,
  held: boolean,
  dialect: SqlDialect,
): Option.Option<Fit> => {
  const whole = Option.flatMap(portableCheck(checkOf(Schema.make(ast))), check =>
    fitOf(check, term, held, dialect),
  )
  if (Option.isSome(whole)) return whole
  const { members, checks } = membersOf(typeOf(ast))
  if (members.length !== 1 || checks.length > 0) return Option.none()
  return Option.flatMap(checksApart(typeOf(members[0]!), term), ({ rest, terms }) =>
    Option.map(
      Option.flatMap(portableCheck(checkOf(rest)), check => fitOf(check, term, held, dialect)),
      fit => ({ ...fit, conditions: [...fit.conditions, ...terms] }),
    ),
  )
}

/**
 * Whether `term` reads another place of the very Schema `target` has, on
 * every row: a value of the row, which the step takes valid, so one `target`
 * takes whatever its checks are, stated in SQL or not. Where the place may
 * hold none, what a null stores must fit too.
 */
const copiesItsOwn = (
  term: Node.Node,
  target: SchemaAST.AST,
  check: Check,
  stored: (value: unknown) => unknown,
  root: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
): boolean =>
  Option.exists(
    statePlace(term, root, prefix),
    source =>
      typeOf(source) === typeOf(target) && (witnesses(source) || storedFits(check, stored, null)),
  )

/**
 * What the column owes of `term` written there (`Fit`), judged by what the
 * write stores there (`stored`), as the step judges it: a literal's fit
 * decided (`literalFits`), a read whose own place's check asks as much
 * nothing, else its check's fit, where a null fits wherever what the write
 * stores for one does; none where SQL cannot state it.
 */
const owedAt = (
  check: Check,
  ast: Option.Option<SchemaAST.AST>,
  term: Node.Node,
  stored: (value: unknown) => unknown,
  root: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  dialect: SqlDialect,
): Option.Option<Fit> => {
  if (Node.$is('Lit')(term) && Node.isRefusal(term.value)) return Option.some(fitsWhole)
  const decided = literalFits(check, term, stored)
  if (Option.isSome(decided)) {
    return Option.some(decided.value ? fitsWhole : { ...fitsWhole, conditions: [lit(false)] })
  }
  if (Option.exists(ast, each => copiesItsOwn(term, each, check, stored, root, prefix))) {
    return Option.some(fitsWhole)
  }
  const held = neverNull(term, root, prefix)
  const nullFits = storedFits(check, stored, null)
  const fit = Option.match(ast, {
    onNone: () => {
      const fitIn = (each: boolean): Option.Option<Fit> =>
        Option.flatMap(portableCheck(check), own => fitOf(own, term, each, dialect))
      return nullFits ? orNull(term, held, fitIn) : fitIn(held)
    },
    onSome: own => fitTaking(own, nullFits, term, held, dialect),
  })
  return Option.map(fit, each =>
    fitsByOwn(term, each, held, root, prefix, dialect) ? fitsWhole : each,
  )
}

/**
 * The struct a record written whole at a place of Schema `place` holds: the
 * place's one struct, or the member of a tagged union whose tag the record
 * gives as a literal. None where a condition or a read gives the tag.
 */
const recordMember = (
  place: SchemaAST.AST,
  record: Node.Node,
): Option.Option<SchemaAST.Objects> => {
  const members = structsOf(place)
  if (members.length === 1) return Option.some(members[0]!)
  return Option.flatMap(taggedUnion(members), ({ members: structs, tag, tags }) => {
    const given: Option.Option<unknown> = Node.$is('Lit')(record)
      ? Option.some(readSegments(record.value, [tag]))
      : Option.flatMap(recordFields(record), fields =>
          Option.flatMap(Option.fromNullishOr(fields.find(([name]) => name === tag)), ([, value]) =>
            Node.$is('Lit')(value) ? Option.some(value.value) : Option.none(),
          ),
        )
    return Option.flatMap(given, value =>
      Option.fromNullishOr(structs[tags.findIndex(each => each === value)]),
    )
  })
}

/**
 * Whether a node from `from` down to `to`'s parent checks more than its
 * columns: a check of its own on the place, or on a union member or struct
 * on the way. Where none does, a check read nowhere above (a union's members'
 * checks, which `Expr.rulesOfExact` leaves unread) is a check of each column.
 */
const checkedBetween = (
  root: SchemaAST.AST,
  from: ReadonlyArray<string>,
  to: ReadonlyArray<string>,
): boolean =>
  Array.from({ length: to.length - from.length }, (_, i) => to.slice(0, from.length + i)).some(at =>
    astsAt(root, at).some(ast => {
      const type = SchemaAST.toType(ast)
      const members = SchemaAST.isUnion(type) ? [type, ...type.types] : [type]
      return members.some(member => SchemaAST.toType(member).checks !== undefined)
    }),
  )

/**
 * The check of the column at `at`, and the Schema it is of: its own, where every variant
 * a union above it may hold types it alike; a union's tag, which each variant
 * types as its own literal, as the literals of them all, since the update
 * keeps the variant a row holds (`variantRefusal`). None where the variants
 * type it apart otherwise.
 */
const columnCheck = (
  root: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<{ readonly check: Check; readonly ast: Option.Option<SchemaAST.AST> }> => {
  const ast = singleAstAt(Option.some(root), at)
  if (Option.isSome(ast)) {
    return Option.some({ check: checkOf(Schema.make(ast.value)), ast })
  }
  const each = astsAt(root, at).map(SchemaAST.toType)
  return each.length > 0 && each.every(SchemaAST.isLiteral)
    ? Option.some({
        check: Check.Literals({ values: each.map(literal => literal.literal) }),
        ast: Option.none(),
      })
    : Option.none()
}

/** What the state a write leaves owes its Schema: conditions held true, and SQL stated apart, true where it holds. */
interface Owed {
  readonly conditions: ReadonlyArray<Node.Node>
  readonly pieces: ReadonlyArray<Sql>
}

const noneOwed: Owed = { conditions: [], pieces: [] }
const isNoneOwed = (owed: Owed): boolean => owed.conditions.length + owed.pieces.length === 0

/** A column the update writes: its place, the term written there, and the whole record write it is part of, if any. */
interface WrittenColumn {
  readonly at: ReadonlyArray<string>
  readonly term: Node.Node
  /** The term as the update's `SET` writes it. */
  readonly sql: Sql
  readonly under: Option.Option<{ readonly at: ReadonlyArray<string>; readonly term: Node.Node }>
}

/**
 * The `Written` stage as an update's screen: SQL true on a row
 * the update would leave outside its state Schema, so `updateGuard` leaves
 * that row unwritten as the step refuses it.
 * - Each written column's term fits the column's own check (`owedAt`); a
 *   column of a whole record written null holds no value, so it owes nothing
 *   where the record may hold none, and the record is held not null where
 *   it may not. A record a condition chooses owes, on each row, what the
 *   record it chooses there owes (`recordOwes`).
 * - Every other rule the Schema states (`Expr.rulesOfExact`) that reads a
 *   written column is held, with every written column's term put for its
 *   column at once. A rule at a written column is one of that column's
 *   checks, which its fit states whole, since a check `portableCheck` cannot
 *   state has no fit.
 * The conditions are held `IS TRUE`, those that read nothing decided here
 * (`settled`), so an update that cannot leave an invalid row has no screen.
 * A check SQL cannot state of a written place declines by name. A rule or
 * check that reads no written place held of the row before the step, which
 * the step takes valid.
 */
const writtenScreenOver = (
  transition: {
    readonly stateSchema: Option.Option<Schema.Top>
    readonly carried: ReadonlyArray<Owner>
  },
  written: ReadonlyArray<WrittenColumn>,
  options: { readonly dialect: SqlDialect; readonly rowPrefix: Path.AnyPath },
): Lowered => {
  if (Option.isNone(transition.stateSchema) || written.length === 0)
    return Result.succeed(Sql.empty)
  const schema = transition.stateSchema.value
  // A carried Schema checks the value its place holds where it holds one (`writtenRefusal`): where
  // that place's one held member is the carried Schema itself (a lift over `Path.from(Outer)`, along
  // a nullable child too), the state Schema's check below states it; any other is a check SQL does not.
  const apart = transition.carried.find(owner => {
    const here = astsAt(schema.ast, owner.at)
    const own = typeOf(owner.schema.ast)
    return (
      here.length === 0 ||
      here.some(ast => {
        const held = absenceOf(typeOf(ast)).present
        return held.length !== 1 || typeOf(held[0]!) !== own
      })
    )
  })
  if (apart !== undefined) {
    return Result.fail(
      unsupportedError(
        `a step that keeps a Schema at ${Path.format(apart.at)} other than its state Schema's there (a lifted child’s): SQL does not state its check`,
      ),
    )
  }
  const root = Option.some(schema.ast)
  const prefix = Path.segmentsOf(options.rowPrefix)
  const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
    a.length === b.length && Path.isPrefix(a, b)
  const termAt = (at: ReadonlyArray<string>): Option.Option<Node.Node> =>
    Option.map(
      Option.fromNullishOr(written.find(column => same(column.at, at))),
      ({ term }) => term,
    )
  const declined = (at: ReadonlyArray<string>, what: string) =>
    Result.fail(
      unsupportedError(
        `the write of ${Path.format(at)}: SQL does not state ${what}, which the step checks of the state it leaves`,
      ),
    )
  const { rules, unread } = Expr.rulesOfExact(schema)
  // A check of a written column is its fit below; one above a written column reads more than SQL
  // states, but for a union whose members check only their own columns (`checkedBetween`).
  for (const check of unread) {
    const above = written.find(
      column =>
        Path.isPrefix(check.at, column.at) &&
        !same(check.at, column.at) &&
        checkedBetween(schema.ast, check.at, column.at),
    )
    if (above !== undefined) return declined(above.at, `the check ${check.describe} above it`)
  }
  /** What `column`, holding `term`, owes the check of `owner` at `at`: conditions, and SQL stated apart. */
  const owes = (
    owner: SchemaAST.AST,
    at: ReadonlyArray<string>,
    column: WrittenColumn,
    term: Node.Node,
  ): Result.Result<Owed, LowerUnsupportedError> => {
    const fit = Option.flatMap(columnCheck(owner, at), ({ check, ast }) =>
      owedAt(check, ast, term, storedAt(owner, at), schema.ast, prefix, options.dialect),
    )
    if (Option.isNone(fit)) return declined(column.at, 'the check of its Schema')
    const value = column.sql
    const nanPieces: Array<Sql> = []
    for (const { bound, exclusive, nullable } of fit.value.nanUpperBounds) {
      const loweredBound = literal(bound)
      if (Result.isFailure(loweredBound)) return Result.fail(loweredBound.failure)
      const op = exclusive ? '<' : '<='
      const checkSql = q`(((${value}) = 'NaN'::float8) OR ((${value}) ${op} ${loweredBound.success}))`
      nanPieces.push(nullable ? nullOr(q`(${value})`, checkSql) : checkSql)
    }
    return Result.succeed({
      conditions: fit.value.conditions,
      pieces: [
        ...nanPieces,
        // `Schema.Int` and `Text.schema` kind checks via the shared check-kind lowerer.
        ...Option.toArray(
          fit.value.integer
            ? Option.map(kindCheckPredicate('int', q`(${value})`, options.dialect), rule =>
                nullOr(q`(${value})`, rule),
              )
            : Option.none(),
        ),
        ...Option.toArray(
          fit.value.noNul
            ? Option.map(kindCheckPredicate('noNul', value, options.dialect), rule =>
                nullOr(q`(${value})`, rule),
              )
            : Option.none(),
        ),
        ...(fit.value.notEmpty
          ? [nullOr(q`(${value})`, notEmptyPredicate(value, options.dialect))]
          : []),
      ],
    })
  }
  /** `owed` as SQL, each piece true where it holds: its conditions held, then the pieces stated apart. */
  const stated = (owed: Owed): Result.Result<ReadonlyArray<Sql>, LowerUnsupportedError> => {
    const lowered: Array<Sql> = []
    for (const condition of settled(owed.conditions)) {
      const each = lowerPredicate(condition, { ...options, check: true }, 'the state check')
      if (Result.isFailure(each)) return Result.fail(each.failure)
      lowered.push(each.success)
    }
    return Result.succeed([...lowered, ...owed.pieces])
  }
  const allStated = (owed: Owed): Result.Result<Sql, LowerUnsupportedError> =>
    Result.map(stated(owed), each =>
      each.length === 0 ? sqlBool(options.dialect, true) : joined(each, ' AND '),
    )
  /**
   * What the columns under a record written whole at `at` owe, the record
   * being `record`: a literal or `Rec.make` owes its variant's check of each
   * column, and nothing where the variant has no such field (the record holds
   * none there, which its check ignores); a null owes nothing where the place
   * takes one; a condition owes what the record it chooses does, and a null
   * condition writes no record (`ifArm`). A record nested in it owes the same
   * of its own place: its columns alone cannot tell a null from a record of nulls.
   */
  const recordOwes = (
    record: Node.Node,
    place: Option.Option<SchemaAST.AST>,
    at: ReadonlyArray<string>,
    columns: ReadonlyArray<WrittenColumn>,
    chosen = false,
  ): Result.Result<Owed, LowerUnsupportedError> => {
    const onNull = Option.map(place, each => nullWriteOf(each))
    if (Option.contains(onNull, 'unknown')) {
      return declined(at, 'whether a record takes a null, which its own check does not say')
    }
    const refusesNull = Option.contains(onNull, 'refused')
    if (Node.$is('If')(record)) {
      const arms = Result.all([
        recordOwes(record.then, place, at, columns, true),
        recordOwes(record.otherwise, place, at, columns, true),
      ])
      if (Result.isFailure(arms)) return Result.fail(arms.failure)
      const [then, otherwise] = arms.success
      if (!refusesNull && [then, otherwise].every(isNoneOwed)) return Result.succeed(noneOwed)
      const sql = Result.all([
        lowerPredicate(record.cond, { ...options, check: true }, 'the state check'),
        allStated(then),
        allStated(otherwise),
      ])
      if (Result.isFailure(sql)) return Result.fail(sql.failure)
      const [cond, kept, other] = sql.success
      const none = sqlBool(options.dialect, !refusesNull)
      return Result.succeed({
        conditions: [],
        pieces: [
          q`(CASE WHEN ${sqlIsTrue(options.dialect, cond)} THEN (${kept}) WHEN ${sqlIsFalse(options.dialect, cond)} THEN (${other}) ELSE ${none} END)`,
        ],
      })
    }
    switch (heldRecord(record)) {
      case 'none':
        // The arm of a condition that writes null where none is taken leaves a state the step refuses.
        if (!refusesNull) return Result.succeed(noneOwed)
        return chosen
          ? Result.succeed({ conditions: [lit(false)], pieces: [] })
          : declined(at, 'a null written to a record that takes none')
      case 'unknown':
        return declined(columns[0]!.at, 'the check of a column of a record a condition chooses')
      case 'some':
        break
    }
    const member = Option.flatMap(place, each => recordMember(each, record))
    if (Option.isNone(member)) return declined(at, 'which variant the record written whole holds')
    const owed: Array<Owed> = []
    const nested = new Set<string>()
    for (const column of columns) {
      const rel = column.at.slice(at.length)
      const name = rel[0]!
      const field = member.value.propertySignatures.find(each => each.name === name)
      if (field === undefined || nested.has(name)) continue
      if (rel.length > 1 && !reachedThrough(member.value, rel)) {
        return declined(column.at, 'the check of a column of a record nested in one written whole')
      }
      const part = columnOf(record, [name], at)
      if (Result.isFailure(part)) return declined(column.at, 'a field of the record written whole')
      if (rel.length > 1) nested.add(name)
      const under = [...at, name]
      const each =
        rel.length > 1
          ? recordOwes(
              part.success,
              Option.some(field.type),
              under,
              columns.filter(other => Path.isPrefix(under, other.at)),
              chosen,
            )
          : owes(member.value, rel, column, withSchemaAst(part.success, schema.ast, prefix))
      if (Result.isFailure(each)) return each
      owed.push(each.success)
    }
    return Result.succeed({
      conditions: owed.flatMap(each => each.conditions),
      pieces: owed.flatMap(each => each.pieces),
    })
  }
  const conditions: Array<Node.Node> = []
  const pieces: Array<Sql> = []
  for (const column of written) {
    if (Option.isSome(column.under)) continue
    const each = owes(schema.ast, column.at, column, column.term)
    if (Result.isFailure(each)) return Result.fail(each.failure)
    conditions.push(...each.success.conditions)
    pieces.push(...each.success.pieces)
  }
  // Each record written whole, once, with the columns under it.
  const records = new Map<
    string,
    { at: ReadonlyArray<string>; term: Node.Node; columns: Array<WrittenColumn> }
  >()
  for (const column of written) {
    if (Option.isNone(column.under)) continue
    const { at, term } = column.under.value
    const key = Path.format(at)
    const record = records.get(key) ?? { at, term, columns: [] }
    record.columns.push(column)
    records.set(key, record)
  }
  for (const { at, term, columns } of records.values()) {
    const each = recordOwes(term, singleAstAt(root, at), at, columns)
    if (Result.isFailure(each)) return Result.fail(each.failure)
    conditions.push(...each.success.conditions)
    pieces.push(...each.success.pieces)
  }
  const prefixForms = Node.formsAlong(nodeOf(options.rowPrefix))
  for (const rule of rules) {
    if (written.some(column => same(column.at, rule.at))) continue
    let reads = false
    let through: Option.Option<ReadonlyArray<string>> = Option.none()
    const overRow = Node.mapPaths(nodeOf(rule.expr), path => {
      if (Option.isSome(termAt(path.segments))) reads = true
      else if (written.some(column => Path.meets(path.segments, column.at))) {
        through = Option.some(path.segments)
      }
      return Node.Path({
        segments: [...prefix, ...path.segments],
        ast: path.ast,
        ...Node.placedRead(prefixForms, path),
      })
    })
    if (Option.isSome(through)) return declined(through.value, 'a rule that reads past it')
    if (!reads) continue
    const substituted = withValues(overRow, path => termAt(path.segments.slice(prefix.length)))
    if (Result.isFailure(substituted))
      return declined(rule.at, `a rule of it: ${substituted.failure}`)
    conditions.push(withSchemaAst(substituted.success, schema.ast, prefix))
  }
  return Result.map(stated({ conditions, pieces }), lowered =>
    lowered.length === 0
      ? Sql.empty
      : q`NOT (${sqlIsTrue(options.dialect, joined(lowered, ' AND '))})`,
  )
}

/**
 * `writtenScreenOver` for the state Schema and for each Schema the step
 * carries at the root beside it (a machine's, over an arm bound to its own):
 * the step keeps every one, so a row any of them rejects is left unwritten.
 */
const writtenScreen = (
  transition: {
    readonly stateSchema: Option.Option<Schema.Top>
    readonly carried: ReadonlyArray<Owner>
  },
  written: ReadonlyArray<WrittenColumn>,
  options: { readonly dialect: SqlDialect; readonly rowPrefix: Path.AnyPath },
): Lowered => {
  if (Option.isNone(transition.stateSchema)) return Result.succeed(Sql.empty)
  const own = typeOf(transition.stateSchema.value.ast)
  const beside = (owner: Owner) => owner.at.length === 0 && typeOf(owner.schema.ast) !== own
  const screens = Result.all([
    writtenScreenOver(
      { stateSchema: transition.stateSchema, carried: transition.carried.filter(o => !beside(o)) },
      written,
      options,
    ),
    ...transition.carried
      .filter(beside)
      .map(owner =>
        writtenScreenOver(
          { stateSchema: Option.some(owner.schema), carried: [] },
          written,
          options,
        ),
      ),
  ])
  return Result.map(screens, each => {
    const refused = each.filter(sql => sql !== Sql.empty)
    return refused.length === 0 ? Sql.empty : joined(refused, ' OR ')
  })
}

export const lowerStep = <State, Input, Emit, Supplied, InputServices>(
  transition: Authentic<Transition<State, Input, Emit, Supplied, InputServices>>,
  front: Front,
  options: {
    readonly dialect: SqlDialect
    readonly rowPrefix: Path.AnyPath
    readonly total?: (op: Node.ForeignOp) => boolean
    readonly claim?: (op: Node.ForeignOp, kind: RewritePolicy.ForeignClaimKind) => boolean
    readonly resolveParam?: (read: Node.PathNode) => Option.Option<Lowered>
  },
): Result.Result<LoweredUpdate, LowerUnsupportedError> => {
  // The statement states the live Schemas' checks and holds alone.
  // The input is admitted by the recorded checks too (`transitionOwed.ts`).
  const owed = owedBeyond(transition, ['state'])
  if (Option.isSome(owed)) return Result.fail(unsupportedError(owedReason(owed.value)))
  // A step refuses where any value it computes does (`Transition.run`): each write's,
  // each emit's condition, and the fields of an emit whose condition holds.
  const guardNode = nodeOf(transition.when)
  for (const node of [
    guardNode,
    ...transition.writes.map(write => nodeOf(write.value)),
    ...transition.emits.flatMap(entry => [
      ...entry.fields.map(([, field]) => field),
      ...Option.toArray(entry.when),
    ]),
  ]) {
    const refused = foldRefusalIn(node)
    if (Option.isSome(refused)) return Result.fail(refused.value)
  }
  const refusals: Array<Sql> = []
  const keptRefusals: Array<Sql> = []
  const sets: Array<LoweredUpdate['sets'][number]> = []
  // Each column the update writes, with the term it writes there, for the `Written` screen.
  const written: Array<WrittenColumn> = []
  const state = Option.map(transition.stateSchema, schema => schema.ast)
  const prefix = Path.segmentsOf(options.rowPrefix)
  const prepare = (node: Node.Node): Node.Node => {
    const folded = runFront(front, node)
    return Option.isSome(state) ? withSchemaAst(folded, state.value, prefix) : folded
  }
  for (const write of transition.writes) {
    const source = nodeOf(write.value)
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
    const loses = Option.flatMap(singleAstAt(state, write.target), place =>
      madeApart(place, value, operator),
    )
    if (Option.isSome(loses)) return Result.fail(unsupportedError(loses.value, source))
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
          ? withSchemaAst(part.success, state.value, prefix)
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
        written.push({
          at: targetPath,
          term: fieldNode,
          sql: fromWrite(normalized.success),
          under: Option.some({ at: write.target, term: value }),
        })
        if (kept.success.refused.length > 0) {
          const keptRefused = fromWrite(kept.success.refused)
          refusals.push(keptRefused)
          keptRefusals.push(keptRefused)
        }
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
    if (kept.success.refused.length > 0) keptRefusals.push(fromWrite(kept.success.refused))
    if (variant.success.length > 0 && kept.success.refused.length > 0) {
      refusals.push(
        fromWrite(
          q`(CASE WHEN ${kept.success.refused} THEN ${sqlBool(options.dialect, true)} ELSE ${variant.success} END)`,
        ),
      )
    } else {
      refusals.push(fromWrite(variant.success), fromWrite(kept.success.refused))
    }
    sets.push([write.target, fromWrite(normalized.success), source])
    written.push({
      at: write.target,
      term: value,
      sql: fromWrite(normalized.success),
      under: Option.none(),
    })
  }
  const screen = writtenScreen(transition, written, options)
  if (Result.isFailure(screen)) return Result.fail(screen.failure)
  if (screen.success.length > 0 && keptRefusals.length > 0) {
    refusals.push(
      q`(CASE WHEN (${joined(keptRefusals, ' OR ')}) THEN ${sqlBool(options.dialect, true)} ELSE ${screen.success} END)`,
    )
  } else {
    refusals.push(screen.success)
  }
  for (const entry of transition.emits) {
    const operator = `the emit of "${entry.tag}"`
    if (destinationOf(entry) !== undefined) {
      return Result.fail(
        unsupportedError(`${operator}: SQL cannot check placement in a declared record Schema`),
      )
    }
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
      q`(${sqlIsTrue(options.dialect, sourced(fires.success, entry.when.value, when))} AND COALESCE((${fieldsRefused}), ${sqlBool(options.dialect, false)}))`,
    )
  }
  const guard = prepare(guardNode)
  const lowered = lowerPredicate(guard, options, 'transition.when')
  if (Result.isFailure(lowered)) return Result.fail(atNode(lowered.failure, guardNode, guard))
  return Result.succeed({
    sets,
    when: sourced(lowered.success, guardNode, guard),
    refused: joined(
      refusals.filter(each => each.length > 0),
      ' OR ',
    ),
  })
}
