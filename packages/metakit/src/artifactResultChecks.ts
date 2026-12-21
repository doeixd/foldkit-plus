/** Pure Schema AST check/wrapper and record-fit helpers shared by `artifactResult.ts`. */
import { Effect, Match, Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import * as Node from './node.js'
import { optionInner, readerAst } from './path.js'
import { present } from './schemaAdmits.js'
import { interfaceOfAst } from './schemaInterface.js'
import { readTextCheck, TextCheck } from './schemaNumericChecks.js'
import { isPlainOptionPlan } from './writeHolds.js'
import { hasWrapperChecks, holdCompatible } from './writeHoldsJoin.js'
import { writePlanOf } from './writeHoldsOf.js'
import { readFieldHold } from './writeHoldRun.js'

/** Unwrap Suspend layers while recording whether any Suspend or target node carries checks. */
export const unwrapChecking = (
  ast: SchemaAST.AST,
): { readonly ast: SchemaAST.AST; readonly checked: boolean } => {
  let current = ast
  let checked = false
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    if ((current.checks ?? []).length > 0) checked = true
    seen.add(current)
    current = current.thunk()
  }
  if ((current.checks ?? []).length > 0) checked = true
  return { ast: current, checked }
}

/** Whether any `Suspend`, `Option`, or `Union` wrapper around `ast` carries checks of its own. */
export const hasOuterWrapperCheck = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST> = new Set(),
): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) {
    return (ast.checks ?? []).length > 0 || hasOuterWrapperCheck(ast.thunk(), seen)
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    return (ast.checks ?? []).length > 0 || hasOuterWrapperCheck(inner.value, seen)
  }
  if (SchemaAST.isUnion(ast)) {
    return (ast.checks ?? []).length > 0 || ast.types.some(m => hasOuterWrapperCheck(m, seen))
  }
  return false
}

export const acceptsAny = (ast: SchemaAST.AST): boolean => {
  const { ast: at, checked } = unwrapChecking(ast)
  if (checked) return false
  return (
    SchemaAST.isUnknown(at) ||
    SchemaAST.isAny(at) ||
    (SchemaAST.isUnion(at) && at.types.some(acceptsAny))
  )
}

/** Whether every check on a list Schema is a pure length bound (`isMinLength`, `isMaxLength`, `isBetweenLength`). */
const onlyLengthChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined): boolean =>
  (checks ?? []).every(check =>
    Match.valueTags(check, {
      FilterGroup: group => onlyLengthChecks(group.checks),
      Filter: () => Option.exists(readTextCheck(check), TextCheck.$is('Length')),
    }),
  )

/** Homogeneous list members of `ast`, permitting pure length bounds only when `preserveLength` is true. */
export const listMembers = (
  ast: SchemaAST.AST,
  preserveLength: boolean,
): ReadonlyArray<SchemaAST.AST> => {
  const { ast: at, checked } = unwrapChecking(ast)
  const inner = optionInner(at)
  if (Option.isSome(inner)) return checked ? [] : listMembers(inner.value, preserveLength)
  if (SchemaAST.isUnion(at))
    return checked ? [] : at.types.flatMap(m => listMembers(m, preserveLength))
  const reader = readerAst(at)
  if (!SchemaAST.isArrays(reader) || reader.elements.length > 0 || reader.rest.length !== 1) {
    return []
  }
  const checksOk = preserveLength
    ? (!checked || onlyLengthChecks(at.checks)) && onlyLengthChecks(reader.checks)
    : !checked && (reader.checks ?? []).length === 0
  return checksOk ? [at] : []
}

export const sameInterface = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  const of = (ast: SchemaAST.AST) =>
    Effect.runSync(Effect.option(Effect.map(interfaceOfAst(ast), value => JSON.stringify(value))))
  const left = of(a)
  return Option.isSome(left) && Option.contains(of(b), left.value)
}

/** `node` with each path that carries no Schema given the receiver's there, for a proof to read. */
export const withReads = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
  memo: Map<Node.Node, Node.Node> = new Map(),
): Node.Node => {
  const known = memo.get(node)
  if (known !== undefined) return known
  const under = (child: Node.Node) => withReads(child, readOf, memo)
  const out: Node.Node = Node.$match(node, {
    Lit: () => node,
    Path: path =>
      Option.isSome(path.ast) || Option.isNone(readOf(path))
        ? node
        : Node.Path({ ...path, ast: readOf(path) }),
    Call: call => Node.Call({ ...call, args: call.args.map(under) }),
    If: ({ cond, then: t, otherwise }) =>
      Node.If({ cond: under(cond), then: under(t), otherwise: under(otherwise) }),
    Match: match =>
      Node.Match({
        ...match,
        on: under(match.on),
        cases: match.cases.map(([label, arm]) => [label, under(arm)] as const),
        otherwise: Option.map(match.otherwise, under),
      }),
    Opaque: () => node,
    Rows: () => node,
  })
  memo.set(node, out)
  return out
}

/** Whether every field assignment of a `Rows.patch` preserves an unchecked struct element Schema. */
export const patchPreservesElement = (
  set: ReadonlyArray<readonly [string, Node.Node]>,
  element: SchemaAST.AST,
  fieldFits: (value: Node.Node, field: SchemaAST.AST, allowNull: boolean) => boolean,
): boolean => {
  if (hasOuterWrapperCheck(element)) return false
  const { ast: unwrapped, checked } = unwrapChecking(element)
  const struct = readerAst(unwrapped)
  if (checked || !SchemaAST.isObjects(struct) || (struct.checks ?? []).length > 0) return false
  const declared = new Map(struct.propertySignatures.map(({ name, type }) => [name, type]))
  return set.every(([field, expr]) => {
    const type = declared.get(field)
    if (type === undefined) return false
    const opt = optionInner(type)
    return Option.isSome(opt)
      ? !hasOuterWrapperCheck(type) && fieldFits(expr, opt.value, true)
      : fieldFits(expr, type, false)
  })
}

/**
 * Check `rec.make(spec, ...values)` against `target`: a struct member declaring
 * every field, carrying no unchecked struct/wrapper checks, matching each field's
 * absence/Option/hold plan, and admitting absence explicitly when a field's write
 * plan refuses or wraps it.
 */
export const recordCallFits = (
  spec: Node.Node,
  values: ReadonlyArray<Node.Node>,
  target: SchemaAST.AST,
  valueFitsNull: (ast: SchemaAST.AST) => boolean,
  fieldFits: (value: Node.Node, field: SchemaAST.AST, allowNull: boolean) => boolean,
): boolean => {
  if (!Node.$is('Lit')(spec) || !Array.isArray(spec.value) || hasWrapperChecks(target)) {
    return false
  }
  const fields: ReadonlyArray<unknown> = spec.value
  if (fields.length !== values.length) return false
  const seenNames = new Set<string>()
  for (const field of fields) {
    if (
      !Array.isArray(field) ||
      typeof field[0] !== 'string' ||
      typeof field[1] !== 'boolean' ||
      (field.length !== 2 && (field.length !== 3 || typeof field[2] !== 'boolean')) ||
      seenNames.has(field[0])
    ) {
      return false
    }
    seenNames.add(field[0])
  }
  return present(readerAst(target)).some(member => {
    if (!SchemaAST.isObjects(member) || (member.checks ?? []).length > 0) return false
    const declared = new Map(member.propertySignatures.map(({ name, type }) => [name, type]))
    if (
      member.propertySignatures.some(
        p => !absenceOf(p.type).forms.omitted && !seenNames.has(String(p.name)),
      )
    ) {
      return false
    }
    return fields.every((field, i) => {
      const [name, option, omitNull] = field as readonly [string, boolean, boolean?]
      const type = declared.get(name)
      const value = values[i]
      if (value === undefined || type === undefined) return false
      const targetAbsence = absenceOf(type)
      if (option !== targetAbsence.isOption) return false
      if (Boolean(omitNull) !== (targetAbsence.absentWrite === 'omit')) return false
      const hold = readFieldHold(field)
      const expected = writePlanOf(type, [])
      const needsHold = Option.isSome(expected) && !isPlainOptionPlan(expected.value.plan)
      if (needsHold) {
        if (hold === undefined || !holdCompatible(hold, type)) return false
      } else if (hold !== undefined) {
        return false
      }
      if (Node.$is('Lit')(value) && value.value === null) {
        return (
          targetAbsence.mayBeAbsent &&
          (targetAbsence.absentWrite === 'omit' ||
            (option && !hasOuterWrapperCheck(type)) ||
            valueFitsNull(type))
        )
      }
      if (option) {
        return (
          !hasOuterWrapperCheck(type) &&
          Option.exists(optionInner(type), inner => fieldFits(value, inner, true))
        )
      }
      const holdAllowsNull =
        (hold !== undefined && targetAbsence.absentWrite === 'refused') ||
        targetAbsence.absentWrite === 'omit'
      return fieldFits(value, type, holdAllowsNull)
    })
  })
}
