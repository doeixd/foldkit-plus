/**
 * Schema invariant direction (`Prove.schemaDirection`): compares two Schemas
 * on their common carrier, declining unmodelled declarations, array-element
 * check differences, kind mismatches, and genuinely unread checks as `Unknown`.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, wrap, type CheckKind } from '../build.js'
import * as Expr from '../expr.js'
import { sameAst } from '../migrationAst.js'
import * as Node from '../node.js'
import { andOp } from '../ops/bool.js'
import { inOp } from '../ops/eq.js'
import * as Path from '../path.js'
import { create, protoOf } from '../platform.js'
import type { ProveOptions } from '../prove.js'
import { rebuilt } from '../schemaRebuild.js'
import * as Verdict from '../verdict.js'
import { ChangeDirection, direction } from './direction.js'
import type { SolverUnavailableError } from './solve.js'

const KIND_CHECK_IDS: ReadonlyMap<string, CheckKind> = new Map([
  ['effect/schema/isInt', 'int'],
  ['effect/schema/isFinite', 'finite'],
  ['metakit/text/noNul', 'noNul'],
])

const checkRepresentationId = (check: SchemaAST.Check<unknown>): Option.Option<string> => {
  const ann = check.annotations as Readonly<Record<string, unknown>> | undefined
  const rep = ann?.['representation'] as Readonly<Record<string, unknown>> | undefined
  const id = rep?.['id']
  return typeof id === 'string' ? Option.some(id) : Option.none()
}

const isKindCheck = (check: SchemaAST.Check<unknown>): boolean =>
  Option.exists(checkRepresentationId(check), id => KIND_CHECK_IDS.has(id))

const flattenChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check =>
    Match.valueTags(check, {
      FilterGroup: group => flattenChecks(group.checks),
      Filter: filter => [filter],
    }),
  )

const kindSetOf = (ast: SchemaAST.AST): ReadonlySet<CheckKind> => {
  const kinds = new Set<CheckKind>()
  for (const check of flattenChecks(ast.checks)) {
    const id = checkRepresentationId(check)
    if (Option.isSome(id)) {
      const kind = KIND_CHECK_IDS.get(id.value)
      if (kind !== undefined) kinds.add(kind)
    }
  }
  return kinds
}

const sameKindSets = (a: ReadonlySet<CheckKind>, b: ReadonlySet<CheckKind>): boolean => {
  if (a.size !== b.size) return false
  for (const k of a) if (!b.has(k)) return false
  return true
}

const keepOnlyKindChecks = (ast: SchemaAST.AST): SchemaAST.AST => {
  const kept = flattenChecks(ast.checks).filter(isKindCheck)
  if ((ast.checks ?? []).length === 0 && kept.length === 0) return ast
  return Object.assign(create(protoOf(ast)), ast, {
    checks: kept.length === 0 ? undefined : kept,
  })
}

const hasAnyChecks = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if ((ast.checks ?? []).length > 0) return true
  if (SchemaAST.isSuspend(ast)) return hasAnyChecks(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return ast.types.some(t => hasAnyChecks(t, seen))
  if (SchemaAST.isObjects(ast)) {
    return (
      ast.propertySignatures.some(p => hasAnyChecks(p.type, seen)) ||
      ast.indexSignatures.some(s => hasAnyChecks(s.parameter, seen) || hasAnyChecks(s.type, seen))
    )
  }
  if (SchemaAST.isArrays(ast)) {
    return (
      ast.elements.some(e => hasAnyChecks(e, seen)) || ast.rest.some(r => hasAnyChecks(r, seen))
    )
  }
  if (SchemaAST.isDeclaration(ast)) {
    return ast.typeParameters.some(tp => hasAnyChecks(tp, seen))
  }
  return false
}

type LiteralKind = 'string' | 'number' | 'boolean'

const extractLiteralSet = (
  ast: SchemaAST.AST,
): Option.Option<{
  readonly kind: LiteralKind
  readonly values: ReadonlyArray<string | number | boolean>
}> => {
  if ((ast.checks ?? []).length > 0) return Option.none()
  const members = SchemaAST.isUnion(ast) ? ast.types : [ast]
  if (members.length === 0) return Option.none()
  const values: Array<string | number | boolean> = []
  let kind: LiteralKind | undefined
  for (const member of members) {
    if (!SchemaAST.isLiteral(member) || (member.checks ?? []).length > 0) return Option.none()
    const v = member.literal
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
      return Option.none()
    }
    const k: LiteralKind =
      typeof v === 'string' ? 'string' : typeof v === 'number' ? 'number' : 'boolean'
    if (kind === undefined) kind = k
    else if (kind !== k) return Option.none()
    values.push(v)
  }
  return kind === undefined ? Option.none() : Option.some({ kind, values })
}

const formatPlace = (path: ReadonlyArray<string>): string =>
  path.length === 0 ? '<root>' : path.join('.')

const buildCarrier = (
  rawA: SchemaAST.AST,
  rawB: SchemaAST.AST,
  path: ReadonlyArray<string>,
  extraBefore: Array<Node.Node>,
  extraAfter: Array<Node.Node>,
): Result.Result<SchemaAST.AST, string> => {
  const a = SchemaAST.isSuspend(rawA) ? rawA.thunk() : rawA
  const b = SchemaAST.isSuspend(rawB) ? rawB.thunk() : rawB

  const absA = absenceOf(a)
  const absB = absenceOf(b)
  if (
    absA.forms.omitted !== absB.forms.omitted ||
    absA.forms.null !== absB.forms.null ||
    absA.forms.undefined !== absB.forms.undefined ||
    absA.isOption !== absB.isOption
  ) {
    return Result.fail(`absence forms differ at "${formatPlace(path)}"`)
  }

  if (absA.isOption && absB.isOption) {
    const innerA = Path.optionInner(a)
    const innerB = Path.optionInner(b)
    if (Option.isNone(innerA) || Option.isNone(innerB)) {
      return Result.fail(`unreadable Option at "${formatPlace(path)}"`)
    }
    if ((a.checks ?? []).length > 0 || (b.checks ?? []).length > 0) {
      return Result.fail(`Option wrapper carries checks at "${formatPlace(path)}"`)
    }
    return Result.map(
      buildCarrier(innerA.value, innerB.value, path, extraBefore, extraAfter),
      inner => Schema.Option(Schema.make<Schema.Top>(inner)).ast,
    )
  }

  if (absA.forms.null || absA.forms.undefined) {
    if ((a.checks ?? []).length > 0 || (b.checks ?? []).length > 0) {
      return Result.fail(`nullable union wrapper carries checks at "${formatPlace(path)}"`)
    }
    if (absA.present.length === 1 && absB.present.length === 1) {
      return Result.map(
        buildCarrier(absA.present[0]!, absB.present[0]!, path, extraBefore, extraAfter),
        inner => {
          let wrapped: Schema.Top = Schema.make<Schema.Top>(inner)
          if (absA.forms.null) wrapped = Schema.NullOr(wrapped)
          if (absA.forms.undefined) wrapped = Schema.UndefinedOr(wrapped)
          return wrapped.ast
        },
      )
    }
    return Result.fail(`multi-member nullable union at "${formatPlace(path)}"`)
  }

  if (SchemaAST.isDeclaration(a) || SchemaAST.isDeclaration(b)) {
    if (!sameAst(a, b) || hasAnyChecks(a) || hasAnyChecks(b)) {
      return Result.fail(`unmodelled declaration at "${formatPlace(path)}"`)
    }
    return Result.succeed(a)
  }

  if (SchemaAST.isObjects(a) && SchemaAST.isObjects(b)) {
    if (a.indexSignatures.length !== b.indexSignatures.length) {
      return Result.fail(`index signature mismatch at "${formatPlace(path)}"`)
    }
    for (let i = 0; i < a.indexSignatures.length; i++) {
      const sa = a.indexSignatures[i]!
      const sb = b.indexSignatures[i]!
      if (!sameAst(sa.parameter, sb.parameter) || !sameAst(sa.type, sb.type)) {
        return Result.fail(`index signature mismatch at "${formatPlace(path)}"`)
      }
    }
    const propsA = new Map(a.propertySignatures.map(p => [p.name, p] as const))
    const propsB = new Map(b.propertySignatures.map(p => [p.name, p] as const))
    if (propsA.size !== propsB.size) {
      return Result.fail(`struct keys differ at "${formatPlace(path)}"`)
    }
    const carrierFields: Record<string, Schema.Top> = {}
    for (const [name, pa] of propsA) {
      if (typeof name !== 'string') {
        return Result.fail(`symbol property at "${formatPlace(path)}"`)
      }
      const pb = propsB.get(name)
      if (pb === undefined) {
        return Result.fail(`struct key "${name}" missing at "${formatPlace(path)}"`)
      }
      const fieldCarrier = buildCarrier(pa.type, pb.type, [...path, name], extraBefore, extraAfter)
      if (Result.isFailure(fieldCarrier)) return fieldCarrier
      const baseSchema = Schema.make<Schema.Top>(fieldCarrier.success)
      carrierFields[name] = absenceOf(pa.type).forms.omitted
        ? Schema.optionalKey(baseSchema)
        : baseSchema
    }
    return Result.succeed(Schema.Struct(carrierFields).ast)
  }

  if (SchemaAST.isArrays(a) && SchemaAST.isArrays(b)) {
    if (a.elements.length !== b.elements.length || a.rest.length !== b.rest.length) {
      return Result.fail(`array shape differs at "${formatPlace(path)}"`)
    }
    for (let i = 0; i < a.elements.length; i++) {
      if (!sameAst(a.elements[i]!, b.elements[i]!)) {
        return Result.fail(`array element differs at "${formatPlace([...path, String(i)])}"`)
      }
    }
    for (let i = 0; i < a.rest.length; i++) {
      if (!sameAst(a.rest[i]!, b.rest[i]!)) {
        return Result.fail(`array element differs at "${formatPlace([...path, '*'])}"`)
      }
    }
    return Result.succeed(keepOnlyKindChecks(a))
  }

  const litA = extractLiteralSet(a)
  const litB = extractLiteralSet(b)
  if (Option.isSome(litA) && Option.isSome(litB) && litA.value.kind === litB.value.kind) {
    const merged = [...new Set([...litA.value.values, ...litB.value.values])]
    const sameSet =
      litA.value.values.length === litB.value.values.length &&
      litA.value.values.every(v => litB.value.values.includes(v))
    if (!sameSet) {
      const subject = Node.Path({ segments: path, ast: Option.none() })
      extraBefore.push(
        Node.Call({ op: inOp, args: [subject, Node.Lit({ value: litA.value.values })] }),
      )
      extraAfter.push(
        Node.Call({ op: inOp, args: [subject, Node.Lit({ value: litB.value.values })] }),
      )
    }
    return Result.succeed(Schema.Literals(merged).ast)
  }

  const samePrimitive =
    (SchemaAST.isString(a) && SchemaAST.isString(b)) ||
    (SchemaAST.isNumber(a) && SchemaAST.isNumber(b)) ||
    (SchemaAST.isBoolean(a) && SchemaAST.isBoolean(b))
  if (samePrimitive) {
    if (!sameKindSets(kindSetOf(a), kindSetOf(b))) {
      return Result.fail(`scalar kind checks differ at "${formatPlace(path)}"`)
    }
    return Result.succeed(keepOnlyKindChecks(a))
  }

  return Result.fail(`incompatible schema types at "${formatPlace(path)}"`)
}

const conjoinNodes = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 0
    ? Node.Lit({ value: true })
    : nodes.reduce((acc, next) => Node.Call({ op: andOp, args: [acc, next] }))

const unknownDirection = (reason: string, detail: string): ChangeDirection => {
  const unk = Verdict.Unknown(reason, Option.some({ kind: 'unsupported', detail }))
  return ChangeDirection.Unknown({ forward: unk, backward: unk, reason })
}

/**
 * Compare the invariant strength of two Schemas (`beforeSchema` vs `afterSchema`)
 * on their common carrier, returning `Equal`, `Weaker`, `Stronger`, `Incomparable`,
 * or `Unknown`.
 *
 * Passes both Schemas through `rebuilt(...)`, performs a recursive structural
 * compatibility walk (declining unmodelled declarations, array-element check
 * differences, and kind mismatches as `Unknown`), and declines any genuinely
 * unread check as `Unknown` — never returning a false `Equal`.
 */
export const schemaDirection = (
  beforeSchema: Schema.Top,
  afterSchema: Schema.Top,
  options?: ProveOptions,
): Effect.Effect<ChangeDirection, SolverUnavailableError> =>
  Effect.suspend(() => {
    const beforeRebuilt = rebuilt(beforeSchema)
    const afterRebuilt = rebuilt(afterSchema)

    const extraBefore: Array<Node.Node> = []
    const extraAfter: Array<Node.Node> = []
    const carrierResult = buildCarrier(
      beforeRebuilt.ast,
      afterRebuilt.ast,
      [],
      extraBefore,
      extraAfter,
    )
    if (Result.isFailure(carrierResult)) {
      return Effect.succeed(unknownDirection(carrierResult.failure, carrierResult.failure))
    }

    const beforeExtracted = Expr.rulesOfExact(beforeRebuilt)
    const afterExtracted = Expr.rulesOfExact(afterRebuilt)
    const isGenuineUnread = (check: Expr.UnreadCheck): boolean =>
      !Option.exists(check.id, id => KIND_CHECK_IDS.has(id))

    const unreadBefore = beforeExtracted.unread.find(isGenuineUnread)
    if (unreadBefore !== undefined) {
      const reason = `before schema has unread check "${unreadBefore.describe}" at "${formatPlace(unreadBefore.at)}"`
      return Effect.succeed(unknownDirection(reason, unreadBefore.describe))
    }
    const unreadAfter = afterExtracted.unread.find(isGenuineUnread)
    if (unreadAfter !== undefined) {
      const reason = `after schema has unread check "${unreadAfter.describe}" at "${formatPlace(unreadAfter.at)}"`
      return Effect.succeed(unknownDirection(reason, unreadAfter.describe))
    }

    const carrier = Schema.make<Schema.Top>(carrierResult.success)
    const beforeExpr = wrap<unknown, boolean | null>(
      conjoinNodes([...beforeExtracted.rules.map(r => r.expr.node), ...extraBefore]),
    )
    const afterExpr = wrap<unknown, boolean | null>(
      conjoinNodes([...afterExtracted.rules.map(r => r.expr.node), ...extraAfter]),
    )
    return direction(carrier, beforeExpr, afterExpr, options)
  })
