/** Pure Schema AST check/wrapper and record-fit helpers shared by `artifactResult.ts`. */
import { Match, Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { mayHold } from './mayHold.js'
import { resultOf } from './logicalSchema.js'
import * as Node from './node.js'
import { listedFields } from './recordFields.js'
import { optionInner, readerAst } from './path.js'
import { isLengthCheck } from './passes/shapeSchema.js'
import { membersDroppingChecks, membersOf } from './absenceShape.js'
import { unwrapSuspend } from './schemaAdmits.js'

/** Whether a Suspend, `Option` or union around the members of `ast` carries checks of its own. */
export const hasOuterWrapperCheck = (ast: SchemaAST.AST): boolean =>
  membersOf(ast).checks.length > 0

export const acceptsAny = (ast: SchemaAST.AST): boolean => {
  const { members, checks } = membersOf(ast)
  return (
    checks.length === 0 &&
    !absenceOf(ast).forms.none &&
    members.some(
      member =>
        (SchemaAST.isUnknown(member) || SchemaAST.isAny(member)) &&
        (member.checks ?? []).length === 0,
    )
  )
}

/** Whether every check on a list Schema is a pure length bound (`isMinLength`, `isMaxLength`, `isBetweenLength`). */
const onlyLengthChecks = (checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined): boolean =>
  (checks ?? []).every(check =>
    Match.valueTags(check, {
      FilterGroup: group => onlyLengthChecks(group.checks),
      Filter: isLengthCheck,
    }),
  )

/** Homogeneous list members of `ast`, permitting pure length bounds only when `preserveLength` is true. */
export const listMembers = (
  ast: SchemaAST.AST,
  preserveLength: boolean,
): ReadonlyArray<SchemaAST.AST> => {
  const { members, checks } = membersOf(ast)
  return members.filter(member => {
    const list = readerAst(member)
    if (!SchemaAST.isArrays(list) || list.elements.length > 0 || list.rest.length !== 1)
      return false
    const asked = [
      ...checks,
      ...(member.checks ?? []),
      ...(list === member ? [] : (list.checks ?? [])),
    ]
    return preserveLength ? onlyLengthChecks(asked) : asked.length === 0
  })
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
    Path: path => {
      const ast = readOf(path)
      return Option.isNone(ast) ? node : Node.Path({ ...path, ast: resultOf(path.forms, ast) })
    },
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
        Option.match(readOf(path), {
          onNone: () => true,
          onSome: ast => mayHold(ast).noValue,
        }),
      If: ({ cond, then: t, otherwise }) => mayBeNull(cond) || mayBeNull(t) || mayBeNull(otherwise),
      Match: ({ on, cases, otherwise }) =>
        (Option.isNone(otherwise) && mayBeNull(on)) ||
        cases.some(([, arm]) => mayBeNull(arm)) ||
        Option.exists(otherwise, mayBeNull),
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) {
          return (
            op.result === undefined ||
            mayHold(op.result.ast).noValue ||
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
            (rows.op.result !== undefined && mayHold(rows.op.result.ast).noValue) ||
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
  const struct = unwrapSuspend(element)
  if (!SchemaAST.isObjects(struct) || (struct.checks ?? []).length > 0) return false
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
 * every field, carrying no unchecked struct/wrapper checks, each value one its
 * field reads as, and null only where the field may hold no value: a record is
 * answered with the plain values it was given, whatever a write would store.
 */
export const recordCallFits = (
  spec: Node.Node,
  values: ReadonlyArray<Node.Node>,
  target: SchemaAST.AST,
  valueFitsNull: (ast: SchemaAST.AST) => boolean,
  fieldFits: (value: Node.Node, field: SchemaAST.AST, allowNull: boolean) => boolean,
): boolean => {
  const listed = listedFields(spec, values)
  if (Option.isNone(listed) || hasOuterWrapperCheck(target)) return false
  const fields = listed.value
  const seenNames = new Set(fields.map(([name]) => name))
  if (seenNames.size !== fields.length) return false
  return membersDroppingChecks(target).some(member => {
    if (!SchemaAST.isObjects(member) || (member.checks ?? []).length > 0) return false
    const declared = new Map(member.propertySignatures.map(({ name, type }) => [name, type]))
    if (
      member.propertySignatures.some(
        p => !absenceOf(p.type).forms.omitted && !seenNames.has(String(p.name)),
      )
    ) {
      return false
    }
    return fields.every(([name, value]) => {
      const type = declared.get(name)
      if (type === undefined) return false
      const target = mayHold(type)
      const { isOption } = absenceOf(type)
      if (Node.$is('Lit')(value) && value.value === null) {
        return (
          target.noValue &&
          (target.absentWrite === 'omit' ||
            (isOption && !hasOuterWrapperCheck(type)) ||
            valueFitsNull(type))
        )
      }
      if (isOption) {
        return (
          !hasOuterWrapperCheck(type) &&
          Option.exists(optionInner(type), inner => fieldFits(value, inner, true))
        )
      }
      return fieldFits(value, type, target.absentWrite === 'omit')
    })
  })
}
