/**
 * Helpers for `lowerCheckPartial` (`sqlStatements.ts`): attaching Schema ASTs
 * to unbound rule paths, matching built-in Effect Schema checks whose dialect
 * behavior differs from `Expr.holds` (`isLessThan`/`isLessThanOrEqualTo` on
 * `NaN` in Postgres, and string checks on NUL-admitting `Schema.String` in
 * SQLite), the checks of a value's kind (`kindRule`) and the rules a Schema's
 * literal members state (`literalRules`).
 */
import { Data, Match, Option, Result, Schema, SchemaAST, String as Str } from 'effect'
import { absenceOf, CheckMeaning, readCheck, type CheckKind } from './build.js'
import { structsOf } from './abstract/readers.js'
import type * as Expr from './expr.js'
import * as Node from './node.js'
import { inOp } from './ops/eq.js'
import type { LowerUnsupportedError } from './passes/error.js'
import { madeFrom } from './passes/origin.js'
import * as Path from './path.js'
import { present } from './schemaAdmits.js'
import {
  NumericCheck,
  readNumericCheck,
  readSqliteTextCheck,
  SqliteTextCheck,
} from './schemaNumericChecks.js'
import { literal, lowerNode, type Sql, type SqlDialect } from './sqlLowering.js'
import { q } from './sqlPieces.js'
import { mayBeNaN, mayHoldNul } from './passes/shape.js'

type BuiltinCheckKind = Data.TaggedEnum<{
  readonly Text: { readonly check: SqliteTextCheck }
  readonly Upper: { readonly bound: number; readonly exclusive: boolean }
}>

const BuiltinCheckKind = Data.taggedEnum<BuiltinCheckKind>()

export interface BuiltinCheckEntry {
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

const attachAst = (node: Node.Node, root: SchemaAST.AST, prefix: ReadonlyArray<string>) =>
  Node.$match(node, {
    Lit: () => node,
    Opaque: () => node,
    Path: path => {
      if (path.bound !== undefined || Option.isSome(path.ast)) return path
      if (!Path.isPrefix(prefix, path.segments)) return path
      const rel = path.segments.slice(prefix.length)
      if (rel.length === 0) return path
      const found = singleAstAt(Option.some(root), rel)
      return Option.isSome(found) ? Node.Path({ segments: path.segments, ast: found }) : path
    },
    Call: ({ op, args }) =>
      Node.Call({ op, args: args.map(arg => withSchemaAst(arg, root, prefix)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond: withSchemaAst(cond, root, prefix),
        then: withSchemaAst(then, root, prefix),
        otherwise: withSchemaAst(otherwise, root, prefix),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: withSchemaAst(on, root, prefix),
        cases: cases.map(
          ([label, branch]) => [label, withSchemaAst(branch, root, prefix)] as const,
        ),
        otherwise: Option.map(otherwise, branch => withSchemaAst(branch, root, prefix)),
      }),
    Rows: rows =>
      Node.mapRows(
        rows,
        source => withSchemaAst(source, root, prefix),
        body => withSchemaAst(body, root, prefix),
      ),
  })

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
      const members = present(ast)
      if (members.length === 1 && members[0] !== ast) {
        walkAst(members[0]!, at)
      }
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
  const take = (matches: (check: SqliteTextCheck) => boolean): Option.Option<BuiltinCheckEntry> => {
    const entry = entries.find(
      e => e.remaining > 0 && BuiltinCheckKind.$is('Text')(e.kind) && matches(e.kind.check),
    )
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
      return take(check => SqliteTextCheck.$is('StartsWith')(check) && check.value === right.value)
    }
    if (core.op.id === 'str.endsWith') {
      return take(check => SqliteTextCheck.$is('EndsWith')(check) && check.value === right.value)
    }
    if (core.op.id === 'str.contains') {
      return take(check => SqliteTextCheck.$is('Includes')(check) && check.value === right.value)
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
          take(check => SqliteTextCheck.$is('MinCodePoints')(check) && check.value === right.value),
          () =>
            take(
              check => SqliteTextCheck.$is('BetweenCodePoints')(check) && check.min === right.value,
            ),
        )
      }
      return Option.orElse(
        take(check => SqliteTextCheck.$is('MaxCodePoints')(check) && check.value === right.value),
        () =>
          take(
            check => SqliteTextCheck.$is('BetweenCodePoints')(check) && check.max === right.value,
          ),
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
      BuiltinCheckKind.$is('Upper')(e.kind) &&
      e.kind.bound === bound &&
      e.kind.exclusive === exclusive,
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
): Result.Result<Sql, LowerUnsupportedError> => {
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

const SAFE = String(Number.MAX_SAFE_INTEGER)
const LARGEST = String(Number.MAX_VALUE)

/**
 * SQL true where `value` is a safe integer, as `Number.isSafeInteger`: whole
 * and within ±(2^53−1). A range, not `ABS`, which overflows on the least
 * Postgres `integer`; Postgres orders NaN above every number.
 */
export const safeInteger = (value: Sql): Sql =>
  q`(${value} = ROUND(${value}) AND ${value} BETWEEN -${SAFE} AND ${SAFE})`

/**
 * The Schema checks of a value's kind, which `Expr.rulesOfExact` leaves
 * unread, by id: the Schema a column holding the value is read as, and the
 * SQL true where `value` is of the kind (none where the dialect's column
 * cannot hold a value that is not).
 */
const kindChecks: Readonly<
  Record<
    CheckKind,
    {
      readonly kind: SchemaAST.AST
      readonly holds: (value: Sql, dialect: SqlDialect) => Option.Option<Sql>
    }
  >
> = {
  int: {
    kind: Schema.Number.ast,
    holds: value => Option.some(safeInteger(value)),
  },
  finite: {
    kind: Schema.Number.ast,
    holds: value => Option.some(q`(${value} BETWEEN -${LARGEST} AND ${LARGEST})`),
  },
  // Postgres text cannot hold a NUL.
  noNul: {
    kind: Schema.String.ast,
    holds: (value, dialect) =>
      dialect === 'sqlite' ? Option.some(q`instr(${value}, char(0)) = 0`) : Option.none(),
  },
}

const kindOfCheckId = (id: string): Option.Option<CheckKind> =>
  CheckMeaning.$match(
    readCheck(
      { annotations: { representation: { id, payload: {} } } } as SchemaAST.Check<unknown>,
      Node.Lit({ value: null }),
      Schema.Unknown.ast,
    ),
    {
      Kind: ({ kind }) => Option.some(kind),
      Term: () => Option.none(),
      Refused: () => Option.none(),
    },
  )

/**
 * `check`, a check of a value's kind on a column, as SQL true where the
 * column holds null or a value of the kind (no rule where the dialect's
 * column cannot hold another); none where it is no such check, which then
 * stays omitted.
 */
export const kindRule = (
  check: Expr.UnreadCheck,
  dialect: SqlDialect,
): Option.Option<Result.Result<ReadonlyArray<Sql>, LowerUnsupportedError>> => {
  const known = Option.map(Option.flatMap(check.id, kindOfCheckId), kind => kindChecks[kind])
  if (Option.isNone(known) || check.at.length === 0) return Option.none()
  const { kind, holds } = known.value
  const column = lowerNode(Node.Path({ segments: check.at, ast: Option.some(kind) }), {
    dialect,
    rowPrefix: wholeEnv,
    observe: 'value',
    check: true,
  })
  return Option.some(
    Result.map(column, value =>
      Option.match(holds(value, dialect), {
        onNone: () => [],
        onSome: rule => [q`(${value} IS NULL OR ${rule})`],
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

/** Whether `ast` holds a literal member anywhere a flattened column does not read it alone. */
const containsLiteral = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  return absenceOf(ast).present.some(
    member =>
      isLiteralMember(member) ||
      (SchemaAST.isObjects(member) &&
        member.propertySignatures.some(prop => containsLiteral(prop.type, seen))) ||
      (SchemaAST.isArrays(member) &&
        [...member.elements, ...member.rest].some(element => containsLiteral(element, seen))),
  )
}

/** Whether `ast` carries any Schema check on itself, a property, an element, or a union member. */
const containsCheck = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const resolved = Path.readerAst(ast)
  if (
    (ast.checks !== undefined && ast.checks.length > 0) ||
    (resolved.checks !== undefined && resolved.checks.length > 0)
  ) {
    return true
  }
  if (SchemaAST.isArrays(resolved)) {
    return [...resolved.elements, ...resolved.rest].some(element => containsCheck(element, seen))
  }
  return absenceOf(resolved).present.some(member => {
    const inner = Path.readerAst(member)
    return (
      (member.checks !== undefined && member.checks.length > 0) ||
      (inner.checks !== undefined && inner.checks.length > 0) ||
      (SchemaAST.isObjects(inner) &&
        inner.propertySignatures.some(prop => containsCheck(prop.type, seen))) ||
      (SchemaAST.isArrays(inner) &&
        [...inner.elements, ...inner.rest].some(element => containsCheck(element, seen)))
    )
  })
}

/** Whether `ast` is a list, tuple, or set whose elements carry checks SQL CHECK does not enforce. */
const hasElementCheck = (ast: SchemaAST.AST): boolean => {
  const resolved = Path.readerAst(ast)
  return (
    SchemaAST.isArrays(resolved) &&
    [...resolved.elements, ...resolved.rest].some(element => containsCheck(element, new Set()))
  )
}

/**
 * The rules a Schema's literal members state, which `Expr.rulesOfExact` does
 * not read since they are its type, not its checks: each column whose
 * members are all literals of one kind is one of them (`Eq.in`, null among
 * them where the column may be null), and a literal a column does not hold
 * alone (inside a list, a union of structs, or beside members of another
 * kind) is named in `omitted`, as are element checks inside a list, tuple, or set.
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
    const info = absenceOf(ast)
    const members = info.present
    const mayBeNull = nullable || info.mayBeAbsent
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
    const literals = members.filter(isLiteralMember)
    if (literals.length === 0) {
      if (members.some(member => containsLiteral(member, new Set()))) {
        omit(at, 'a literal inside a list or a union of structs: its column is not checked')
      }
      return
    }
    const values = literals.flatMap(literalValues)
    const kinds = new Set(values.map(value => typeof value))
    const others = members.filter(member => !isLiteralMember(member))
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
    const unstorable = values.find(value => typeof value === 'string' && !Str.isWellFormed(value))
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
          Node.Path({ segments: at, ast: Option.some(kindAst) }),
          Node.Lit({ value: mayBeNull ? [...values, null] : values }),
        ],
      }),
    ])
  }
  walk(root, [], false)
  return { rules, omitted }
}
