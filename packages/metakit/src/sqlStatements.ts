/**
 * What `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` lower whole: a Schema's rules as
 * one condition, a predicate as a `WHERE`, and a transition for one input as
 * the columns it sets and its guard.
 */
import { Match, Option, Predicate, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, readSegments } from './build.js'
import * as Expr from './expr.js'
import * as Node from './node.js'
import { structsOf } from './abstract/readers.js'
import { recordFields } from './ops/rec.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import { residualizeNode } from './ops/residualize.js'
import * as Path from './path.js'
import { present } from './schemaAdmits.js'
import {
  literal,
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
import { mayBeNaN, mayHoldNul } from './sqlShapes.js'
import { Refused, Why, type Transition } from './transition.js'
import { taggedUnion, variantChecks } from './variantWrite.js'

type Lowered = Result.Result<Sql, SqlUnsupportedError>

const wholeEnv = Path.root()
const stateRow = Path.of<{ readonly state: object }>().state

const text = (sql: string): SqlPiece => SqlPiece.Text({ text: sql })

/** A lowered Schema `CHECK` alongside every check `Expr.rulesOfExact` left unread. */
export interface LoweredCheckExact {
  readonly sql: Sql
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
}

/** Attach the Schema AST from `root` to unbound `Path` nodes that carry none (such as `Expr.rulesOfExact` nullable struct guards). */
const withSchemaAst = (node: Node.Node, root: SchemaAST.AST): Node.Node =>
  Node.$match(node, {
    Lit: () => node,
    Opaque: () => node,
    Path: path => {
      if (path.bound !== undefined || Option.isSome(path.ast)) return path
      const found = astsAt(root, path.segments)
      return found.length === 1
        ? Node.Path({ segments: path.segments, ast: Option.some(found[0]!) })
        : path
    },
    Call: ({ op, args }) => Node.Call({ op, args: args.map(arg => withSchemaAst(arg, root)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond: withSchemaAst(cond, root),
        then: withSchemaAst(then, root),
        otherwise: withSchemaAst(otherwise, root),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: withSchemaAst(on, root),
        cases: cases.map(([label, branch]) => [label, withSchemaAst(branch, root)] as const),
        otherwise: Option.map(otherwise, branch => withSchemaAst(branch, root)),
      }),
    Rows: rows =>
      Node.mapRows(
        rows,
        source => withSchemaAst(source, root),
        body => withSchemaAst(body, root),
      ),
  })

interface BuiltinCheckEntry {
  readonly id: string
  readonly payload: Readonly<Record<string, unknown>>
  remaining: number
  omitted: boolean
}

const SQLITE_TEXT_CHECK_IDS: ReadonlySet<string> = new Set([
  'effect/schema/isStartingWith',
  'effect/schema/isEndingWith',
  'effect/schema/isIncluding',
  'effect/schema/isMinCodePoints',
  'effect/schema/isMaxCodePoints',
  'effect/schema/isBetweenCodePoints',
]) // state: immutable set of built-in string check ids read once, never written

const PG_UPPER_CHECK_IDS: ReadonlySet<string> = new Set([
  'effect/schema/isLessThan',
  'effect/schema/isLessThanOrEqualTo',
  'effect/schema/isBetween',
]) // state: immutable set of built-in upper-bound check ids read once, never written

const collectBuiltinChecks = (
  root: SchemaAST.AST,
): ReadonlyMap<string, Array<BuiltinCheckEntry>> => {
  const byPath = new Map<string, Array<BuiltinCheckEntry>>()
  const push = (at: ReadonlyArray<string>, id: string, payload: unknown) => {
    const key = JSON.stringify(at)
    const list = byPath.get(key) ?? []
    const fields = Predicate.isObject(payload) ? (payload as Readonly<Record<string, unknown>>) : {}
    list.push({
      id,
      payload: fields,
      remaining: id === 'effect/schema/isBetweenCodePoints' ? 2 : 1,
      omitted: false,
    })
    byPath.set(key, list)
  }
  const walkChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>>, at: ReadonlyArray<string>) => {
    for (const check of checks) {
      const ann = check.annotations
      if (ann !== undefined && 'metakit/expr' in ann) continue
      const rep = ann?.representation
      Match.valueTags(check, {
        FilterGroup: group => {
          if (
            rep !== undefined &&
            (SQLITE_TEXT_CHECK_IDS.has(rep.id) || PG_UPPER_CHECK_IDS.has(rep.id))
          ) {
            push(at, rep.id, rep.payload)
            return
          }
          walkChecks(group.checks, at)
        },
        Filter: () => {
          if (
            rep !== undefined &&
            (SQLITE_TEXT_CHECK_IDS.has(rep.id) || PG_UPPER_CHECK_IDS.has(rep.id))
          ) {
            push(at, rep.id, rep.payload)
          }
        },
      })
    }
  }
  const walkAst = (ast: SchemaAST.AST, at: ReadonlyArray<string>) => {
    if (SchemaAST.isObjects(ast)) {
      for (const prop of ast.propertySignatures) {
        if (typeof prop.name === 'string') walkAst(prop.type, [...at, prop.name])
      }
    } else if (SchemaAST.isUnion(ast)) {
      const nullish = ast.types.filter(t => SchemaAST.isNull(t) || SchemaAST.isUndefined(t))
      const nonNull = ast.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))
      if (nullish.length > 0 && nonNull.length === 1) walkAst(nonNull[0]!, at)
    } else {
      const inner = Path.optionInner(ast)
      if (Option.isSome(inner)) walkAst(inner.value, at)
    }
    if (ast.checks !== undefined) walkChecks(ast.checks, at)
  }
  walkAst(root, [])
  return byPath
}

const peelNullGuards = (
  node: Node.Node,
): { readonly guards: ReadonlyArray<Node.Node>; readonly core: Node.Node } => {
  const guards: Array<Node.Node> = []
  let current = node
  while (
    Node.$is('Call')(current) &&
    !Node.isForeign(current.op) &&
    current.op.id === 'bool.or' &&
    current.args.length === 2
  ) {
    const left = current.args[0]!
    if (
      Node.$is('Call')(left) &&
      !Node.isForeign(left.op) &&
      left.op.id === 'null.isNull' &&
      left.args.length === 1
    ) {
      guards.push(left)
      current = current.args[1]!
      continue
    }
    break
  }
  return { guards, core: current }
}

const sameSegments = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((seg, i) => seg === b[i])

const matchSqliteNulTextCheck = (
  core: Node.Node,
  at: ReadonlyArray<string>,
  entries: ReadonlyArray<BuiltinCheckEntry>,
): Option.Option<BuiltinCheckEntry> => {
  if (!Node.$is('Call')(core) || Node.isForeign(core.op) || core.args.length !== 2) {
    return Option.none()
  }
  const [left, right] = [core.args[0]!, core.args[1]!]
  if (!Node.$is('Lit')(right)) return Option.none()
  const take = (id: string, key: string, value: unknown): Option.Option<BuiltinCheckEntry> => {
    const entry = entries.find(e => e.remaining > 0 && e.id === id && e.payload[key] === value)
    if (entry === undefined) return Option.none()
    entry.remaining--
    return Option.some(entry)
  }
  if (
    Node.$is('Path')(left) &&
    left.bound === undefined &&
    sameSegments(left.segments, at) &&
    mayHoldNul(left)
  ) {
    if (core.op.id === 'str.startsWith') {
      return take('effect/schema/isStartingWith', 'startsWith', right.value)
    }
    if (core.op.id === 'str.endsWith') {
      return take('effect/schema/isEndingWith', 'endsWith', right.value)
    }
    if (core.op.id === 'str.contains') {
      return take('effect/schema/isIncluding', 'includes', right.value)
    }
  }
  if (
    (core.op.id === 'ord.gte' || core.op.id === 'ord.lte') &&
    Node.$is('Call')(left) &&
    !Node.isForeign(left.op) &&
    left.op.id === 'str.len' &&
    left.args.length === 1
  ) {
    const subject = left.args[0]!
    if (
      Node.$is('Path')(subject) &&
      subject.bound === undefined &&
      sameSegments(subject.segments, at) &&
      mayHoldNul(subject)
    ) {
      if (core.op.id === 'ord.gte') {
        return Option.orElse(take('effect/schema/isMinCodePoints', 'minCodePoints', right.value), () =>
          take('effect/schema/isBetweenCodePoints', 'minimum', right.value),
        )
      }
      return Option.orElse(take('effect/schema/isMaxCodePoints', 'maxCodePoints', right.value), () =>
        take('effect/schema/isBetweenCodePoints', 'maximum', right.value),
      )
    }
  }
  return Option.none()
}

const matchPgNanUpperBound = (
  core: Node.Node,
  at: ReadonlyArray<string>,
  entries: ReadonlyArray<BuiltinCheckEntry>,
): Option.Option<{ readonly subject: Node.PathNode; readonly op: '<' | '<='; readonly bound: number }> => {
  if (
    !Node.$is('Call')(core) ||
    Node.isForeign(core.op) ||
    (core.op.id !== 'ord.lt' && core.op.id !== 'ord.lte') ||
    core.args.length !== 2
  ) {
    return Option.none()
  }
  const [subject, right] = [core.args[0]!, core.args[1]!]
  if (
    !Node.$is('Path')(subject) ||
    subject.bound !== undefined ||
    !sameSegments(subject.segments, at) ||
    !mayBeNaN(subject) ||
    !Node.$is('Lit')(right) ||
    typeof right.value !== 'number'
  ) {
    return Option.none()
  }
  const bound = right.value
  const exclusive = core.op.id === 'ord.lt'
  const entry = entries.find(
    e =>
      e.remaining > 0 &&
      ((exclusive && e.id === 'effect/schema/isLessThan' && e.payload['exclusiveMaximum'] === bound) ||
        (!exclusive &&
          e.id === 'effect/schema/isLessThanOrEqualTo' &&
          e.payload['maximum'] === bound) ||
        (e.id === 'effect/schema/isBetween' &&
          e.payload['maximum'] === bound &&
          (e.payload['exclusiveMaximum'] === true) === exclusive)),
  )
  if (entry === undefined) return Option.none()
  entry.remaining--
  return Option.some({ subject, op: exclusive ? '<' : '<=', bound })
}

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true, plus `omitted` for every check `Expr.rulesOfExact` could not express
 * as an `Expr` or that SQL cannot enforce faithfully on `dialect`.
 */
export const lowerCheckExact = (
  schema: Schema.Top,
  dialect: SqlDialect,
): Result.Result<LoweredCheckExact, SqlUnsupportedError> => {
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
          const { subject, op, bound } = upper.value
          const loweredSubject = lowerNode(subject, {
            dialect,
            rowPrefix: wholeEnv,
            observe: 'value',
            check: true,
          })
          if (Result.isFailure(loweredSubject)) return Result.fail(loweredSubject.failure)
          const loweredBound = literal(bound)
          if (Result.isFailure(loweredBound)) return Result.fail(loweredBound.failure)
          // Effect's Order.Number places NaN below every number, so isLessThan/isLessThanOrEqualTo accept NaN.
          let clause: Sql = q`((${loweredSubject.success} = 'NaN'::float8) OR (${loweredSubject.success} ${op} ${loweredBound.success}))`
          for (let i = guards.length - 1; i >= 0; i--) {
            const guardSql = lowerNode(guards[i]!, {
              dialect,
              rowPrefix: wholeEnv,
              observe: 'value',
              check: true,
            })
            if (Result.isFailure(guardSql)) return Result.fail(guardSql.failure)
            clause = q`(${guardSql.success} OR ${clause})`
          }
          rules.push(clause)
          continue
        }
      }
    }
    const lowered = lowerNode(withSchemaAst(rule.expr.node, schema.ast), {
      dialect,
      rowPrefix: wholeEnv,
      observe: 'truth',
      check: true,
    })
    if (Result.isFailure(lowered)) return Result.fail(lowered.failure)
    rules.push(lowered.success)
  }
  if (rules.length === 0) return Result.succeed({ sql: [text('TRUE')], omitted: unread })
  const all = rules.flatMap((rule, index) => (index === 0 ? rule : [text(' AND '), ...rule]))
  return Result.succeed({ sql: [text('('), ...all, text(') IS TRUE')], omitted: unread })
}

/**
 * Every rule of `schema` as one condition that holds only when each rule is
 * true: a rule that is unknown of a null fails the check, as the Schema
 * refuses the value.
 */
export const lowerCheck = (schema: Schema.Top, dialect: SqlDialect): Lowered =>
  Result.map(lowerCheckExact(schema, dialect), ({ sql }) => sql)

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
    if (absenceOf(ast.value).forms.none) {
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

const astsAt = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): ReadonlyArray<SchemaAST.AST> => {
  let current: ReadonlyArray<SchemaAST.AST> = [root]
  for (const name of segments) {
    current = current.flatMap(parent =>
      structsOf(parent).flatMap(member =>
        member.propertySignatures.filter(field => field.name === name).map(field => field.type),
      ),
    )
    if (current.length === 0) return []
  }
  return current
}

const hasStringTag = (state: SchemaAST.AST, at: ReadonlyArray<string>): boolean =>
  astsAt(state, at).some(ast =>
    Option.exists(taggedUnion(present(ast)), ({ tags }) =>
      tags.some(tag => typeof tag === 'string'),
    ),
  )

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
  dialect: SqlDialect,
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
          text(
            dialect === 'sqlite' && hasStringTag(state.value, at) ? ' COLLATE BINARY = (' : ' = (',
          ),
          ...value,
          text('), FALSE)'),
        ]),
        ...checks.map(({ at, tag, allowed }) =>
          allowed.length === 0
            ? [text('TRUE')]
            : [
                SqlPiece.Column({ segments: [...at, tag] }),
                text(
                  dialect === 'sqlite' && allowed.some(each => typeof each === 'string')
                    ? ' COLLATE BINARY NOT IN ('
                    : ' NOT IN (',
                ),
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
  if (Option.exists(transition.suppliedSchema, schema => !Schema.is(schema)({}))) {
    return Result.fail(new Refused({ why: Why.Supplied() }))
  }
  return lowerStep(transition, node => residualizeNode(node, { input, supplied: {} }), {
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
    if (write.holds !== undefined) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `the write of ${Path.format(write.target)}: a declared set or keyed list column is not written by SQL`,
        }),
      )
    }
    const parents = parentRefusal(state, write.target)
    if (Result.isFailure(parents)) return Result.fail(parents.failure)
    refusals.push(parents.success)
    const value = residual(write.value.node)
    const operator = `the write of ${Path.format(write.target)}`
    const columns = wholeColumns(state, write.target)
    if (
      Option.isNone(columns) &&
      Option.isSome(state) &&
      isHeterogeneousStruct(state.value, write.target)
    ) {
      return Result.fail(
        new SqlUnsupportedError({
          reason: `${operator}: distinct struct Schemas across union variants are not written whole by SQL`,
        }),
      )
    }
    if (Option.isSome(columns)) {
      // A struct or variant written whole: each column of the row under it, from its field.
      const variant = variantRefusal(state, write.target, [], options.dialect)
      if (Result.isFailure(variant)) return Result.fail(variant.failure)
      refusals.push(variant.success)
      for (const rest of columns.value) {
        const part = columnOf(value, rest, write.target)
        if (Result.isFailure(part)) {
          return Result.fail(new SqlUnsupportedError({ reason: `${operator}: ${part.failure}` }))
        }
        const kept = lowerKept(part.success, options, operator)
        if (Result.isFailure(kept)) return Result.fail(kept.failure)
        sets.push([[...write.target, ...rest], kept.success.value])
        refusals.push(kept.success.refused)
      }
      continue
    }
    const kept = lowerKept(value, options, operator)
    if (Result.isFailure(kept)) return Result.fail(kept.failure)
    const variant = variantRefusal(state, write.target, kept.success.value, options.dialect)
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
