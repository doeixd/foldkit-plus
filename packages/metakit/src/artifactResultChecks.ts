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

/** Unwrap Suspend layers while preserving every check attached to traversed wrappers and the target AST. */
export const unwrapWithChecks = (
  ast: SchemaAST.AST,
): {
  readonly ast: SchemaAST.AST
  readonly wrapperChecks: ReadonlyArray<SchemaAST.Check<unknown>>
  readonly allChecks: ReadonlyArray<SchemaAST.Check<unknown>>
} => {
  let current = ast
  const wrapperChecks: Array<SchemaAST.Check<unknown>> = []
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    if (current.checks !== undefined) wrapperChecks.push(...current.checks)
    seen.add(current)
    current = current.thunk()
  }
  const ownChecks = current.checks ?? []
  return {
    ast: current,
    wrapperChecks,
    allChecks: wrapperChecks.length === 0 ? ownChecks : [...wrapperChecks, ...ownChecks],
  }
}

/** Collect every check attached to `Suspend`, `Option`, or `Union` wrappers around `ast`. */
const collectOuterWrapperChecks = (
  ast: SchemaAST.AST,
  out: Array<SchemaAST.Check<unknown>>,
  seen: Set<SchemaAST.AST>,
): void => {
  if (seen.has(ast)) return
  seen.add(ast)
  if (SchemaAST.isSuspend(ast)) {
    if (ast.checks !== undefined) out.push(...ast.checks)
    collectOuterWrapperChecks(ast.thunk(), out, seen)
    return
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    if (ast.checks !== undefined) out.push(...ast.checks)
    collectOuterWrapperChecks(inner.value, out, seen)
    return
  }
  if (SchemaAST.isUnion(ast)) {
    if (ast.checks !== undefined) out.push(...ast.checks)
    for (const member of ast.types) collectOuterWrapperChecks(member, out, seen)
  }
}

/** Whether any `Suspend`, `Option`, or `Union` wrapper around `ast` carries checks of its own. */
export const hasOuterWrapperCheck = (ast: SchemaAST.AST): boolean => {
  const checks: Array<SchemaAST.Check<unknown>> = []
  collectOuterWrapperChecks(ast, checks, new Set())
  return checks.length > 0
}

export const acceptsAny = (ast: SchemaAST.AST): boolean => {
  const { ast: at, allChecks } = unwrapWithChecks(ast)
  if (allChecks.length > 0) return false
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
  const { ast: at, allChecks } = unwrapWithChecks(ast)
  const inner = optionInner(at)
  if (Option.isSome(inner)) {
    return allChecks.length > 0 ? [] : listMembers(inner.value, preserveLength)
  }
  if (SchemaAST.isUnion(at)) {
    return allChecks.length > 0 ? [] : at.types.flatMap(m => listMembers(m, preserveLength))
  }
  const reader = readerAst(at)
  if (!SchemaAST.isArrays(reader) || reader.elements.length > 0 || reader.rest.length !== 1) {
    return []
  }
  const checks = reader === at ? allChecks : [...allChecks, ...(reader.checks ?? [])]
  const checksOk = preserveLength ? onlyLengthChecks(checks) : checks.length === 0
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

/** Whether `node` can evaluate to `null` at runtime (from literals, nullable paths, or partial ops). */
export const makeMayBeNull = (
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): ((node: Node.Node) => boolean) => {
  const nullMemo = new Map<Node.Node, boolean>()
  const mayBeNull = (node: Node.Node): boolean => {
    const known = nullMemo.get(node)
    if (known !== undefined) return known
    const answer: boolean = Node.$match(node, {
      Lit: ({ value }) => value === null,
      Path: path =>
        Option.match(
          Option.orElse(path.ast, () => readOf(path)),
          {
            onNone: () => true,
            onSome: ast => absenceOf(ast).mayBeAbsent,
          },
        ),
      If: ({ cond, then: t, otherwise }) => mayBeNull(cond) || mayBeNull(t) || mayBeNull(otherwise),
      Match: ({ on, cases, otherwise }) =>
        (Option.isNone(otherwise) && mayBeNull(on)) ||
        cases.some(([, arm]) => mayBeNull(arm)) ||
        Option.exists(otherwise, mayBeNull),
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) {
          return (
            op.result === undefined ||
            absenceOf(op.result.ast).mayBeAbsent ||
            (op.nulls === 'strict' && args.some(mayBeNull))
          )
        }
        switch (op.id) {
          case 'eq.is':
          case 'null.isNull':
          case 'rec.make':
            return false
          case 'null.coalesce':
            return args.every(mayBeNull)
          case 'arr.at':
            return true
          case 'arr.append':
          case 'arr.include':
          case 'arr.exclude':
          case 'arr.move':
            return args[0] === undefined || mayBeNull(args[0])
          case 'arr.with':
            return (
              args[0] === undefined ||
              args[1] === undefined ||
              mayBeNull(args[0]) ||
              mayBeNull(args[1])
            )
          default:
            return args.some(mayBeNull)
        }
      },
      Rows: rows => {
        if (
          rows.fold.id === 'find' ||
          rows.fold.id === 'the' ||
          rows.fold.id === 'min' ||
          rows.fold.id === 'max'
        ) {
          return true
        }
        if (rows.fold.id === 'reduce') {
          return (
            rows.op === undefined ||
            rows.op.claims?.identity === undefined ||
            (rows.op.result !== undefined && absenceOf(rows.op.result.ast).mayBeAbsent) ||
            (Node.RowsOver.$is('List')(rows.over) && mayBeNull(rows.over.list))
          )
        }
        return Node.RowsOver.$is('List')(rows.over) && mayBeNull(rows.over.list)
      },
      Opaque: () => true,
    })
    nullMemo.set(node, answer)
    return answer
  }
  return mayBeNull
}

/** Whether every field assignment of a `Rows.patch` preserves an unchecked struct element Schema. */
export const patchPreservesElement = (
  set: ReadonlyArray<readonly [string, Node.Node]>,
  element: SchemaAST.AST,
  fieldFits: (value: Node.Node, field: SchemaAST.AST, allowNull: boolean) => boolean,
): boolean => {
  if (hasOuterWrapperCheck(element)) return false
  const { ast: unwrapped, allChecks } = unwrapWithChecks(element)
  const struct = readerAst(unwrapped)
  if (allChecks.length > 0 || !SchemaAST.isObjects(struct) || (struct.checks ?? []).length > 0) {
    return false
  }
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
