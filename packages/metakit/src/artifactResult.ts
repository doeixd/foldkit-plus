/**
 * Whether a decoded expression's every value fits the result Schema the
 * receiver names: a literal is checked against it, and any other term must
 * be proven to fit, since nothing checks the value when it is evaluated.
 */
import { Effect, Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { hasWrapperChecks, holdCompatible } from './writeHoldsJoin.js'
import { arrayElementAst } from './artifactKinds.js'
import * as Node from './node.js'
import { astFitsTarget, nodeFitsForeignArg } from './passes/shapeKind.js'
import { optionInner, readerAst } from './path.js'
import { keyedListOf } from './pathSchema.js'
import { present, unwrapSuspend } from './schemaAdmits.js'
import { interfaceOfAst } from './schemaInterface.js'
import { joinBranches } from './schemaJoin.js'
import { isPlainOptionPlan } from './writeHolds.js'
import { writePlanOf } from './writeHoldsOf.js'
import { readFieldHold } from './writeHoldRun.js'

const acceptsAny = (ast: SchemaAST.AST): boolean => {
  const at = unwrapSuspend(ast)
  return (
    SchemaAST.isUnknown(at) ||
    SchemaAST.isAny(at) ||
    (SchemaAST.isUnion(at) && at.types.some(acceptsAny))
  )
}

/** Both or either undecided: `undefined` where neither side decides. */
const some = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
  answers.includes(true) ? true : answers.includes(undefined) ? undefined : false
const every = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
  answers.includes(false) ? false : answers.includes(undefined) ? undefined : true

/**
 * Whether `value`, as evaluation gives it (an `Option` read as its value or
 * null, a held list or set as the list of its elements), is one `declared`
 * holds; `undefined` where its checks cannot be read here.
 */
export const valueFits = (value: unknown, declared: SchemaAST.AST): boolean | undefined => {
  const ast = readerAst(unwrapSuspend(declared))
  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) return true
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return value === null || valueFits(value, inner.value)
  if (SchemaAST.isUnion(ast)) return some(ast.types.map(member => valueFits(value, member)))
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)) return value === null
  if (value === null) return false
  if (SchemaAST.isLiteral(ast)) return value === ast.literal
  if (SchemaAST.isNumber(ast) || SchemaAST.isString(ast) || SchemaAST.isBoolean(ast)) {
    return Schema.is(Schema.make(ast))(value)
  }
  if (SchemaAST.isArrays(ast)) {
    if (!Array.isArray(value)) return false
    const { elements, rest } = ast
    const [element, ...after] = rest
    if (value.length < elements.length) return false
    const items = every(
      value.map((item, i) => {
        const slot = elements[i] ?? element
        return slot !== undefined && valueFits(item, slot)
      }),
    )
    // A check on the list (a length, a key's uniqueness) or a tail after the rest is not read here.
    return items === false
      ? false
      : (ast.checks ?? []).length > 0 || after.length > 0
        ? undefined
        : items
  }
  if (SchemaAST.isObjects(ast)) {
    if (typeof value !== 'object' || Array.isArray(value)) return false
    const declaredNames = new Set(
      ast.propertySignatures.flatMap(({ name }) => (typeof name === 'string' ? [name] : [])),
    )
    if (
      ast.indexSignatures.length === 0 &&
      Object.keys(value).some(key => !declaredNames.has(key))
    ) {
      return false
    }
    const fields = every(
      ast.propertySignatures.map(({ name, type }) =>
        typeof name !== 'string'
          ? undefined
          : Object.hasOwn(value, name)
            ? valueFits(Reflect.get(value, name), type)
            : absenceOf(type).forms.omitted,
      ),
    )
    return fields === false
      ? false
      : (ast.checks ?? []).length > 0 || ast.indexSignatures.length > 0
        ? undefined
        : fields
  }
  return undefined
}

export const sameInterface = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  const of = (ast: SchemaAST.AST) =>
    Effect.runSync(Effect.option(Effect.map(interfaceOfAst(ast), value => JSON.stringify(value))))
  const left = of(a)
  return Option.isSome(left) && Option.contains(of(b), left.value)
}

/** The operations whose value is their first argument's list with elements of its Schema. */
const keepsList: ReadonlySet<string> = new Set([
  'arr.with',
  'arr.append',
  'arr.include',
  'arr.exclude',
  'arr.move',
  'set.union',
  'set.intersect',
  'set.difference',
])

/**
 * The list Schema `node` gives, where it is a list it reads: a path's, or
 * that of the list a list operation, a `keep` or a `patch` starts from.
 * `readOf` gives the receiver's Schema at a path that carries none.
 */
export const listAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => {
  if (Node.$is('Path')(node)) return Option.orElse(node.ast, () => readOf(node))
  if (Node.$is('Call')(node)) {
    const [first] = node.args
    return !Node.isForeign(node.op) && keepsList.has(node.op.id) && first !== undefined
      ? listAstOf(first, readOf)
      : Option.none()
  }
  if (
    Node.$is('Rows')(node) &&
    (node.fold.id === 'keep' || node.fold.id === 'patch') &&
    Node.RowsOver.$is('List')(node.over)
  ) {
    return listAstOf(node.over.list, readOf)
  }
  return Option.none()
}

/**
 * The element Schema of a list-producing expression, handling paths, list-preserving
 * operators, `keep`/`patch` folds, `null.coalesce`, `If`, and `Match` branches.
 */
export const elementAstOf = (
  node: Node.Node,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> => {
  const visit = (at: Node.Node): Option.Option<SchemaAST.AST> =>
    Node.$match(at, {
      Path: path =>
        Option.flatMap(
          Option.orElse(path.ast, () => readOf(path)),
          arrayElementAst,
        ),
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) return Option.none()
        if (keepsList.has(op.id) && args.length > 0) return visit(args[0]!)
        if (op.id === 'null.coalesce' && args.length === 2) {
          return joinBranches(visit, args[0]!, args[1]!)
        }
        return Option.none()
      },
      Rows: rows =>
        (rows.fold.id === 'keep' || rows.fold.id === 'patch') &&
        Node.RowsOver.$is('List')(rows.over)
          ? visit(rows.over.list)
          : Option.none(),
      If: ({ then: t, otherwise }) => joinBranches(visit, t, otherwise),
      Match: ({ cases, otherwise }) => {
        const arms = [
          ...cases.map(([, arm]) => arm),
          ...(Option.isSome(otherwise) ? [otherwise.value] : []),
        ]
        let acc: Option.Option<SchemaAST.AST> = Option.none()
        for (const arm of arms) {
          const next = visit(arm)
          if (Option.isNone(next)) {
            if (Node.$is('Lit')(arm) && arm.value === null) continue
            return Option.none()
          }
          acc = Option.isNone(acc)
            ? next
            : Option.some(
                acc.value === next.value ? acc.value : new SchemaAST.Union([acc.value, next.value]),
              )
        }
        return acc
      },
      Lit: () => Option.none(),
      Opaque: () => Option.none(),
    })
  return visit(node)
}

/** `node` with each path that carries no Schema given the receiver's there, for a proof to read. */
const withReads = (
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

/**
 * Whether every value `node` gives, other than null and a refusal, is proven
 * to fit `target`. `readOf` gives the Schema the receiver reads at a path that
 * carries none, which a path's value fits since the environment is checked
 * against it.
 */
export const fitsResult = (
  node: Node.Node,
  target: SchemaAST.AST,
  readOf: (path: Node.PathNode) => Option.Option<SchemaAST.AST>,
): boolean => {
  const memo = new Map<Node.Node, Map<SchemaAST.AST, boolean>>()
  const readMemo = new Map<Node.Node, Node.Node>()

  const astFits = (source: SchemaAST.AST, into: SchemaAST.AST) => {
    const reader = readerAst(into)
    return (
      source === reader ||
      sameInterface(readerAst(source), reader) ||
      astFitsTarget(source, reader, value => valueFits(value, reader) === true)
    )
  }

  // A list field `Arr.keyed` declares is held by the record's hold, which refuses a repeated key:
  // its rows need only fit the row.
  const rowsFit = (value: Node.Node, row: SchemaAST.AST) =>
    Node.$is('Lit')(value)
      ? Array.isArray(value.value) && value.value.every(item => valueFits(item, row) === true)
      : Option.exists(elementAstOf(value, readOf), element => astFits(element, row))

  /** Homogeneous list members of `ast` carrying no length, uniqueness, refinement, or wrapper checks. */
  const uncheckedListMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
    const at = unwrapSuspend(ast)
    if ((at.checks ?? []).length > 0) return []
    const inner = optionInner(at)
    if (Option.isSome(inner)) return uncheckedListMembers(inner.value)
    if (SchemaAST.isUnion(at)) return at.types.flatMap(uncheckedListMembers)
    const reader = readerAst(at)
    if (!SchemaAST.isArrays(reader)) return []
    if (
      (reader.checks ?? []).length > 0 ||
      reader.elements.length > 0 ||
      reader.rest.length !== 1
    ) {
      return []
    }
    return [at]
  }

  const fits = (at: Node.Node, target: SchemaAST.AST): boolean => {
    if (acceptsAny(target)) return true
    let byTarget = memo.get(at)
    const known = byTarget?.get(target)
    if (known !== undefined) return known
    const elementFits = (list: Node.Node) =>
      Option.exists(elementAstOf(list, readOf), element => astFits(element, target))
    const fieldFits = (value: Node.Node, field: SchemaAST.AST): boolean =>
      (Node.$is('Lit')(value) ? valueFits(value.value, field) === true : fits(value, field)) ||
      Option.exists(keyedListOf(field), ({ list }) => {
        const [row] = list.rest
        return row !== undefined && rowsFit(value, row)
      })
    // `rec.make(fields, ...values)`: a struct of the target that declares each field, carries
    // no unchecked struct/wrapper checks, and matches the target field's absence/Option/hold plan.
    const recordFits = (spec: Node.Node, values: ReadonlyArray<Node.Node>) => {
      if (!Node.$is('Lit')(spec) || !Array.isArray(spec.value)) return false
      if (hasWrapperChecks(unwrapSuspend(target))) return false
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
            return targetAbsence.mayBeAbsent
          }
          if (option) {
            return Option.exists(optionInner(type), inner => fieldFits(value, inner))
          }
          return fieldFits(value, type)
        })
      })
    }
    const byKind = (term: Node.Node) =>
      nodeFitsForeignArg(withReads(term, readOf, readMemo), Schema.make(target), {
        is: value => valueFits(value, target) === true,
        issue: () => '',
      })
    const result = Node.$match(at, {
      Lit: ({ value }) => value === null || valueFits(value, target) === true,
      Path: path =>
        Option.exists(
          Option.orElse(path.ast, () => readOf(path)),
          source => astFits(source, target),
        ),
      If: ({ then: t, otherwise }) => fits(t, target) && fits(otherwise, target),
      Match: ({ cases, otherwise }) =>
        cases.every(([, arm]) => fits(arm, target)) &&
        Option.match(otherwise, { onNone: () => true, onSome: arm => fits(arm, target) }),
      Opaque: () => false,
      Call: call => {
        const { op, args } = call
        if (Node.isForeign(op)) return byKind(call)
        const [first, second, third] = args
        switch (op.id) {
          case 'arr.at':
            return first !== undefined && elementFits(first)
          case 'arr.with':
            return (
              first !== undefined &&
              third !== undefined &&
              uncheckedListMembers(target).some(
                list =>
                  fits(first, list) &&
                  Option.exists(arrayElementAst(list), element => fieldFits(third, element)),
              )
            )
          case 'arr.append':
            return (
              args.length === 2 &&
              first !== undefined &&
              second !== undefined &&
              uncheckedListMembers(target).some(
                list =>
                  fits(first, list) &&
                  Option.exists(arrayElementAst(list), element => fieldFits(second, element)),
              )
            )
          case 'arr.include':
            return (
              args.length === 2 &&
              first !== undefined &&
              second !== undefined &&
              uncheckedListMembers(target).some(
                list =>
                  fits(first, list) &&
                  Option.exists(arrayElementAst(list), element => fits(second, element)),
              )
            )
          case 'arr.exclude':
          case 'arr.move':
          case 'set.intersect':
          case 'set.difference':
            return (
              first !== undefined && uncheckedListMembers(target).some(list => fits(first, list))
            )
          case 'set.union':
            return (
              args.length > 0 &&
              uncheckedListMembers(target).some(list => args.every(arg => fits(arg, list)))
            )
          case 'null.coalesce':
            return args.every(arg => fits(arg, target))
          case 'rec.make':
            return first !== undefined && recordFits(first, args.slice(1))
          case 'rec.get':
            return false
          default:
            return byKind(call)
        }
      },
      Rows: rows => {
        const list = Node.RowsOver.$is('List')(rows.over)
          ? Option.some(rows.over.list)
          : Option.none()
        const relatedElement =
          Node.RowsOver.$is('Related')(rows.over) &&
          rows.over.ref !== undefined &&
          'from' in rows.over.ref &&
          Schema.isSchema(rows.over.ref.from)
            ? Option.some(rows.over.ref.from.ast)
            : Option.none()
        const rowElementFits = () =>
          Option.exists(list, elementFits) ||
          Option.exists(relatedElement, element => astFits(element, target))
        switch (rows.fold.id) {
          case 'keep':
            return Option.exists(list, source =>
              uncheckedListMembers(target).some(member => fits(source, member)),
            )
          case 'find':
            return rowElementFits()
          case 'the':
            return Option.isSome(rows.value) ? fits(rows.value.value, target) : rowElementFits()
          case 'patch':
            return false
          default:
            return byKind(rows)
        }
      },
    })
    if (byTarget === undefined) memo.set(at, (byTarget = new Map()))
    byTarget.set(target, result)
    return result
  }

  return fits(node, target)
}
