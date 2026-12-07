/**
 * Helpers for `lowerCheckExact` (`sqlStatements.ts`): attaching Schema ASTs to
 * unbound rule paths and matching built-in Effect Schema checks whose dialect
 * behavior differs from `Expr.holds` (`isLessThan`/`isLessThanOrEqualTo` on
 * `NaN` in Postgres, and string checks on NUL-admitting `Schema.String` in
 * SQLite).
 */
import { Match, Option, Predicate, Result, SchemaAST } from 'effect'
import { structsOf } from './abstract/readers.js'
import * as Node from './node.js'
import * as Path from './path.js'
import {
  literal,
  lowerNode,
  type Sql,
  type SqlDialect,
  type SqlUnsupportedError,
} from './sqlLowering.js'
import { q } from './sqlPieces.js'
import { mayBeNaN, mayHoldNul } from './sqlShapes.js'

export interface BuiltinCheckEntry {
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

export const astsAt = (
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

/** Attach the Schema AST from `root` to unbound `Path` nodes that carry none (such as `Expr.rulesOfExact` nullable struct guards). */
export const withSchemaAst = (node: Node.Node, root: SchemaAST.AST): Node.Node =>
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

export const collectBuiltinChecks = (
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
  const walkChecks = (
    checks: ReadonlyArray<SchemaAST.Check<unknown>>,
    at: ReadonlyArray<string>,
  ) => {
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

export const peelNullGuards = (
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

export const matchSqliteNulTextCheck = (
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
        return Option.orElse(
          take('effect/schema/isMinCodePoints', 'minCodePoints', right.value),
          () => take('effect/schema/isBetweenCodePoints', 'minimum', right.value),
        )
      }
      return Option.orElse(
        take('effect/schema/isMaxCodePoints', 'maxCodePoints', right.value),
        () => take('effect/schema/isBetweenCodePoints', 'maximum', right.value),
      )
    }
  }
  return Option.none()
}

export const matchPgNanUpperBound = (
  core: Node.Node,
  at: ReadonlyArray<string>,
  entries: ReadonlyArray<BuiltinCheckEntry>,
): Option.Option<{
  readonly subject: Node.PathNode
  readonly op: '<' | '<='
  readonly bound: number
}> => {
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
      ((exclusive &&
        e.id === 'effect/schema/isLessThan' &&
        e.payload['exclusiveMaximum'] === bound) ||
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

const wholeEnv = Path.root()

/**
 * Lower a built-in Postgres upper bound (`isLessThan`/`isLessThanOrEqualTo`) on a field that
 * admits `NaN`: Effect's `Order.Number` places `NaN` below every number, so `NaN` must pass.
 */
export const lowerPgNanUpperBound = (
  upper: { readonly subject: Node.PathNode; readonly op: '<' | '<='; readonly bound: number },
  guards: ReadonlyArray<Node.Node>,
  dialect: SqlDialect,
): Result.Result<Sql, SqlUnsupportedError> => {
  const { subject, op, bound } = upper
  const loweredSubject = lowerNode(subject, {
    dialect,
    rowPrefix: wholeEnv,
    observe: 'value',
    check: true,
  })
  if (Result.isFailure(loweredSubject)) return Result.fail(loweredSubject.failure)
  const loweredBound = literal(bound)
  if (Result.isFailure(loweredBound)) return Result.fail(loweredBound.failure)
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
  return Result.succeed(clause)
}
