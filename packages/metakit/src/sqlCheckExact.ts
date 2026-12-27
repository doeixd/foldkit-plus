/**
 * Helpers for `lowerCheckPartial` (`sqlStatements.ts`): Schema AST attachment,
 * dialect-specific built-in check matching (Postgres NaN bounds, SQLite NUL text),
 * `kindRule`, and `literalRules`.
 */
import { Data, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, checkKindOfId, mayHold, type CheckKind } from './build.js'
import { structsOf } from './abstract/readers.js'
import type * as Expr from './expr.js'
import * as Node from './node.js'
import { readForms } from './pathReadOf.js'
import { inOp } from './ops/eq.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { madeFrom } from './passes/origin.js'
import * as Path from './path.js'
import { holdsLoneSurrogate } from './portable.js'
import { membersOf } from './absenceShape.js'
import {
  NumericCheck,
  readNumericCheck,
  readSqliteTextCheck,
  SqliteTextCheck,
} from './schemaNumericChecks.js'
import { literal, lowerNode, type Sql, type SqlDialect } from './sqlLowering.js'
import { nullOr } from './sqlNull.js'
import { q } from './sqlPieces.js'
import { mayBeNaN, mayHoldNul } from './passes/shape.js'

type BuiltinCheckKind = Data.TaggedEnum<{
  readonly Text: { readonly check: SqliteTextCheck }
  readonly Upper: { readonly bound: number; readonly exclusive: boolean }
}>

const BuiltinCheckKind = Data.taggedEnum<BuiltinCheckKind>()

interface BuiltinCheckEntry {
  readonly id: string
  readonly kind: BuiltinCheckKind
  remaining: number
  omitted: boolean
}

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

/** Resolve the single Schema AST at `segments` under `root`, if every matching union variant agrees. */
export const singleAstAt = (
  root: Option.Option<SchemaAST.AST>,
  segments: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> =>
  Option.flatMap(root, ast => {
    const unique = [...new Set(astsAt(ast, segments))]
    return unique.length === 1 ? Option.some(unique[0]!) : Option.none()
  })

/** Attach the Schema AST from `root` to unbound `Path` nodes under `prefix` that carry none. */
export const withSchemaAst = (
  node: Node.Node,
  root: SchemaAST.AST,
  prefix: ReadonlyArray<string> = [],
): Node.Node => madeFrom(attachAst(node, root, prefix), node)

const attachAst = (node: Node.Node, root: SchemaAST.AST, prefix: ReadonlyArray<string>) => {
  const rec = (n: Node.Node) => withSchemaAst(n, root, prefix)
  return Node.$match(node, {
    Lit: () => node,
    Opaque: () => node,
    Path: path => {
      if (path.bound !== undefined || Option.isSome(path.ast)) return path
      if (!Path.isPrefix(prefix, path.segments)) return path
      const rel = path.segments.slice(prefix.length)
      if (rel.length === 0) return path
      const found = singleAstAt(Option.some(root), rel)
      return Option.isSome(found)
        ? Node.Path({ segments: path.segments, ast: found, ...readForms(path.segments, found) })
        : path
    },
    Call: ({ op, args }) => Node.Call({ op, args: args.map(rec) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({ cond: rec(cond), then: rec(then), otherwise: rec(otherwise) }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: rec(on),
        cases: cases.map(([label, branch]) => [label, rec(branch)] as const),
        otherwise: Option.map(otherwise, rec),
      }),
    Rows: rows => Node.mapRows(rows, rec, rec),
  })
}

const readBuiltinKind = (check: SchemaAST.Check<unknown>): Option.Option<BuiltinCheckKind> => {
  const text = readSqliteTextCheck(check)
  if (Option.isSome(text)) return Option.some(BuiltinCheckKind.Text({ check: text.value }))
  return Option.flatMap(readNumericCheck(check), num =>
    NumericCheck.$match(num, {
      Kind: () => Option.none(),
      Refused: () => Option.none(),
      Bound: ({ comparison, value }) =>
        comparison === '<' || comparison === '<='
          ? Option.some(BuiltinCheckKind.Upper({ bound: value, exclusive: comparison === '<' }))
          : Option.none(),
      Between: ({ max, exclusiveMax }) =>
        Option.some(BuiltinCheckKind.Upper({ bound: max, exclusive: exclusiveMax })),
    }),
  )
}

export const collectBuiltinChecks = (
  root: SchemaAST.AST,
): ReadonlyMap<string, Array<BuiltinCheckEntry>> => {
  const byPath = new Map<string, Array<BuiltinCheckEntry>>()
  const push = (at: ReadonlyArray<string>, id: string, kind: BuiltinCheckKind) => {
    const key = JSON.stringify(at)
    const list = byPath.get(key) ?? []
    list.push({
      id,
      kind,
      remaining:
        BuiltinCheckKind.$is('Text')(kind) && SqliteTextCheck.$is('BetweenCodePoints')(kind.check)
          ? 2
          : 1,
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
      const kind = readBuiltinKind(check)
      Match.valueTags(check, {
        FilterGroup: group => {
          if (rep !== undefined && Option.isSome(kind)) {
            push(at, rep.id, kind.value)
            return
          }
          walkChecks(group.checks, at)
        },
        Filter: () => {
          if (rep !== undefined && Option.isSome(kind)) {
            push(at, rep.id, kind.value)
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
    } else {
      const { members, checks } = membersOf(ast)
      if (members.length === 1 && members[0] !== ast) {
        walkAst(members[0]!, at)
        walkChecks(checks, at)
        return
      }
    }
    if (ast.checks !== undefined) walkChecks(ast.checks, at)
  }
  walkAst(root, [])
  return byPath
}

const isCoreCall = (
  node: Node.Node,
  id: string,
  arity: number,
): node is Extract<Node.Node, { readonly _tag: 'Call' }> =>
  Node.$is('Call')(node) &&
  !Node.isForeign(node.op) &&
  node.op.id === id &&
  node.args.length === arity

export const peelNullGuards = (
  node: Node.Node,
): { readonly guards: ReadonlyArray<Node.Node>; readonly core: Node.Node } => {
  const guards: Array<Node.Node> = []
  let current = node
  while (isCoreCall(current, 'bool.or', 2)) {
    const left = current.args[0]!
    if (!isCoreCall(left, 'null.isNull', 1)) break
    guards.push(left)
    current = current.args[1]!
  }
  return { guards, core: current }
}

const sameSegments = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((seg, i) => seg === b[i])

const isUnboundNulPath = (node: Node.Node, at: ReadonlyArray<string>): boolean =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  sameSegments(node.segments, at) &&
  mayHoldNul(node)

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
  const take = (matches: (check: SqliteTextCheck) => boolean): Option.Option<BuiltinCheckEntry> => {
    const entry = entries.find(
      e => e.remaining > 0 && BuiltinCheckKind.$is('Text')(e.kind) && matches(e.kind.check),
    )
    if (entry === undefined) return Option.none()
    entry.remaining--
    return Option.some(entry)
  }
  const opId = core.op.id
  if (isUnboundNulPath(left, at)) {
    if (opId === 'str.startsWith')
      return take(c => SqliteTextCheck.$is('StartsWith')(c) && c.value === right.value)
    if (opId === 'str.endsWith')
      return take(c => SqliteTextCheck.$is('EndsWith')(c) && c.value === right.value)
    if (opId === 'str.contains')
      return take(c => SqliteTextCheck.$is('Includes')(c) && c.value === right.value)
  }
  if (
    (opId === 'ord.gte' || opId === 'ord.lte') &&
    isCoreCall(left, 'str.len', 1) &&
    isUnboundNulPath(left.args[0]!, at)
  ) {
    const isMin = opId === 'ord.gte'
    const tag = isMin ? 'MinCodePoints' : 'MaxCodePoints'
    return Option.orElse(
      take(c => SqliteTextCheck.$is(tag)(c) && c.value === right.value),
      () =>
        take(
          c =>
            SqliteTextCheck.$is('BetweenCodePoints')(c) && (isMin ? c.min : c.max) === right.value,
        ),
    )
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
      BuiltinCheckKind.$is('Upper')(e.kind) &&
      e.kind.bound === bound &&
      e.kind.exclusive === exclusive,
  )
  if (entry === undefined) return Option.none()
  entry.remaining--
  return Option.some({ subject, op: exclusive ? '<' : '<=', bound })
}

const wholeEnv = Path.root()

const lowerValueCheck = (node: Node.Node, dialect: SqlDialect) =>
  lowerNode(node, { dialect, rowPrefix: wholeEnv, observe: 'value', check: true })

/** Lower a Postgres upper bound on a NaN-admitting field (`Order.Number` places `NaN` lowest). */
export const lowerPgNanUpperBound = (
  upper: { readonly subject: Node.PathNode; readonly op: '<' | '<='; readonly bound: number },
  guards: ReadonlyArray<Node.Node>,
  dialect: SqlDialect,
): Result.Result<Sql, LowerUnsupportedError> => {
  const { subject, op, bound } = upper
  const loweredSubject = lowerValueCheck(subject, dialect)
  if (Result.isFailure(loweredSubject)) return Result.fail(loweredSubject.failure)
  const loweredBound = literal(bound)
  if (Result.isFailure(loweredBound)) return Result.fail(loweredBound.failure)
  let clause: Sql = q`((${loweredSubject.success} = 'NaN'::float8) OR (${loweredSubject.success} ${op} ${loweredBound.success}))`
  for (let i = guards.length - 1; i >= 0; i--) {
    const guardSql = lowerValueCheck(guards[i]!, dialect)
    if (Result.isFailure(guardSql)) return Result.fail(guardSql.failure)
    clause = q`(${guardSql.success} OR ${clause})`
  }
  return Result.succeed(clause)
}

const SAFE = String(Number.MAX_SAFE_INTEGER)
const LARGEST = String(Number.MAX_VALUE)

/** SQL true where `value` is a safe integer (±(2^53−1)); range avoids `ABS` overflow on Postgres `integer`. */
export const safeInteger = (value: Sql): Sql =>
  q`(${value} = ROUND(${value}) AND ${value} BETWEEN -${SAFE} AND ${SAFE})`

const kindAst: Readonly<Record<CheckKind, SchemaAST.AST>> = {
  int: Schema.Number.ast,
  finite: Schema.Number.ast,
  noNul: Schema.String.ast,
}

/**
 * The single SQL predicate for a Schema value-kind check (`int`, `finite`,
 * `noNul`) on `value`, or `None` where `dialect` enforces it by storage
 * (Postgres text cannot hold a NUL). Nullability is applied by the caller.
 */
export const kindCheckPredicate = (
  kind: CheckKind,
  value: Sql,
  dialect: SqlDialect,
): Option.Option<Sql> => {
  switch (kind) {
    case 'int':
      return Option.some(safeInteger(value))
    case 'finite':
      return Option.some(q`(${value} BETWEEN -${LARGEST} AND ${LARGEST})`)
    case 'noNul':
      // Postgres text cannot hold a NUL.
      return dialect === 'sqlite' ? Option.some(q`instr(${value}, char(0)) = 0`) : Option.none()
  }
}

/** Lower a Schema kind check by `checkId` against `value`, allowing SQL `NULL`. */
export const nullableKindCheck = (
  checkId: string,
  value: Sql,
  dialect: SqlDialect,
): Option.Option<ReadonlyArray<Sql>> =>
  Option.map(checkKindOfId(checkId), kind =>
    Option.match(kindCheckPredicate(kind, value, dialect), {
      onNone: () => [],
      onSome: rule => [nullOr(value, rule)],
    }),
  )

/** Lower a value-kind `check` on a column as SQL, or `None` if unrecognized. */
export const kindRule = (
  check: Expr.UnreadCheck,
  dialect: SqlDialect,
): Option.Option<Result.Result<ReadonlyArray<Sql>, LowerUnsupportedError>> => {
  const kind = Option.flatMap(check.id, checkKindOfId)
  if (Option.isNone(kind) || check.at.length === 0) return Option.none()
  const ast = kindAst[kind.value]
  const column = lowerValueCheck(
    Node.Path({
      segments: check.at,
      ast: Option.some(ast),
      ...readForms(check.at, Option.some(ast)),
    }),
    dialect,
  )
  return Option.some(
    Result.map(column, value =>
      Option.match(kindCheckPredicate(kind.value, value, dialect), {
        onNone: () => [],
        onSome: rule => [nullOr(value, rule)],
      }),
    ),
  )
}

const isLiteralMember = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isLiteral(ast) || SchemaAST.isEnum(ast)

const literalValues = (ast: SchemaAST.AST): ReadonlyArray<unknown> =>
  SchemaAST.isLiteral(ast)
    ? [ast.literal]
    : SchemaAST.isEnum(ast)
      ? ast.enums.map(([, value]) => value)
      : []

/** The Schema of the kind a column of these literals holds, by `typeof`; a path read carries it. */
const kindAsts: Readonly<Record<string, SchemaAST.AST>> = {
  string: Schema.String.ast,
  number: Schema.Number.ast,
  boolean: Schema.Boolean.ast,
}

const hasChecks = (ast: SchemaAST.AST): boolean => ast.checks !== undefined && ast.checks.length > 0
const arrayItems = (ast: SchemaAST.Arrays): ReadonlyArray<SchemaAST.AST> => [
  ...ast.elements,
  ...ast.rest,
]

const containsLiteral = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  return absenceOf(ast).present.some(
    member =>
      isLiteralMember(member) ||
      (SchemaAST.isObjects(member) &&
        member.propertySignatures.some(prop => containsLiteral(prop.type, seen))) ||
      (SchemaAST.isArrays(member) && arrayItems(member).some(el => containsLiteral(el, seen))),
  )
}

const containsCheck = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const resolved = Path.readerAst(ast)
  if (hasChecks(ast) || hasChecks(resolved)) return true
  if (SchemaAST.isArrays(resolved)) return arrayItems(resolved).some(el => containsCheck(el, seen))
  return absenceOf(resolved).present.some(member => {
    const inner = Path.readerAst(member)
    return (
      hasChecks(member) ||
      hasChecks(inner) ||
      (SchemaAST.isObjects(inner) &&
        inner.propertySignatures.some(prop => containsCheck(prop.type, seen))) ||
      (SchemaAST.isArrays(inner) && arrayItems(inner).some(el => containsCheck(el, seen)))
    )
  })
}

const hasElementCheck = (ast: SchemaAST.AST): boolean => {
  const resolved = Path.readerAst(ast)
  return (
    SchemaAST.isArrays(resolved) && arrayItems(resolved).some(el => containsCheck(el, new Set()))
  )
}

/**
 * Literal-member rules (`Eq.in`) for single-kind literal columns; reports
 * uncheckable literals and list/tuple/set element checks in `omitted`.
 */
export const literalRules = (
  root: SchemaAST.AST,
): {
  readonly rules: ReadonlyArray<readonly [at: ReadonlyArray<string>, rule: Node.Node]>
  readonly omitted: ReadonlyArray<Expr.UnreadCheck>
} => {
  const rules: Array<readonly [ReadonlyArray<string>, Node.Node]> = []
  const omitted: Array<Expr.UnreadCheck> = []
  const omit = (at: ReadonlyArray<string>, describe: string) =>
    omitted.push({ at, id: Option.none(), describe })
  const walk = (ast: SchemaAST.AST, at: ReadonlyArray<string>, nullable: boolean): void => {
    const members = absenceOf(ast).present
    const mayBeNull = nullable || mayHold(ast).noValue
    const [only] = members
    if (members.length === 1 && only !== undefined && SchemaAST.isObjects(only)) {
      for (const prop of only.propertySignatures) {
        if (typeof prop.name === 'string') walk(prop.type, [...at, prop.name], mayBeNull)
      }
      return
    }
    if (members.some(hasElementCheck)) {
      omit(at, 'element checks inside a list, tuple, or set')
    }
    // A Boolean is the literal set {true, false}: its column, which SQLite types by
    // nothing and holds a boolean as 0 or 1, is checked to hold one of them.
    const literals = members.filter(
      member => isLiteralMember(member) || SchemaAST.isBoolean(member),
    )
    if (literals.length === 0) {
      if (members.some(member => containsLiteral(member, new Set()))) {
        omit(at, 'a literal inside a list or a union of structs: its column is not checked')
      }
      return
    }
    const values = [
      ...new Set(
        literals.flatMap(member =>
          SchemaAST.isBoolean(member) ? [true, false] : literalValues(member),
        ),
      ),
    ]
    const kinds = new Set(values.map(value => typeof value))
    const others = members.filter(member => !literals.includes(member))
    if (others.length > 0) {
      // A literal beside the primitive of its own kind adds nothing to that primitive.
      const subsumed = [...kinds].every(kind =>
        others.some(
          other =>
            (kind === 'string' && SchemaAST.isString(other)) ||
            (kind === 'number' && SchemaAST.isNumber(other)) ||
            (kind === 'boolean' && SchemaAST.isBoolean(other)),
        ),
      )
      if (!subsumed) omit(at, 'a union of literals and other members: its literals are not checked')
      return
    }
    const [kind] = kinds
    const kindAst = kinds.size === 1 && kind !== undefined ? kindAsts[kind] : undefined
    if (kindAst === undefined) {
      omit(at, 'a union of literals of more than one kind, or of a kind SQL holds no literal of')
      return
    }
    // The database stores a lone surrogate as U+FFFD, so the column could not hold this literal
    // and would hold the different text it becomes, which `Schema.is` refuses.
    const unstorable = values.find(value => typeof value === 'string' && holdsLoneSurrogate(value))
    if (unstorable !== undefined) {
      omit(
        at,
        `the literal ${JSON.stringify(unstorable)} holds a lone surrogate, which the database stores as U+FFFD`,
      )
      return
    }
    rules.push([
      at,
      Node.Call({
        op: inOp,
        args: [
          Node.Path({
            segments: at,
            ast: Option.some(kindAst),
            ...readForms(at, Option.some(kindAst)),
          }),
          Node.Lit({ value: mayBeNull ? [...values, null] : values }),
        ],
      }),
    ])
  }
  walk(root, [], false)
  return { rules, omitted }
}
