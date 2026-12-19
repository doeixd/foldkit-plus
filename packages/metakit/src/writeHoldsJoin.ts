/**
 * The Schema a node yields, read for the hold plan: a list- or
 * record-yielding node's AST, a conditional's the union of its branches',
 * never one branch's by object identity. The plan of that union holds
 * only where the branches' plans agree (`agreedHoldPlan` over its members, in
 * `writeHoldsOf.ts`). `Arr.with` and `Arr.append` find their element's plan here.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from './node.js'
import { keyedListOf } from './pathSchema.js'
import { present } from './schemaAdmits.js'
import { joinBranches, unionAst } from './schemaJoin.js'
import { compileHoldPlan, propertyOf, unwrapSuspend, type CompiledHold } from './writeHoldsOf.js'

/** Element AST of a list/tuple/keyed AST (at fixed position `index` when given, or rest element otherwise). */
export const elementAstOfList = (
  ast: SchemaAST.AST,
  index?: number,
): Option.Option<SchemaAST.AST> => {
  const arrays: Array<SchemaAST.Arrays> = []
  for (const member of present(unwrapSuspend(ast))) {
    const current = unwrapSuspend(member)
    if (SchemaAST.isArrays(current)) {
      arrays.push(current)
      continue
    }
    const keyed = keyedListOf(current)
    if (Option.isSome(keyed)) arrays.push(keyed.value.list)
  }
  // A union of lists (a conditional's join among them) holds an element of any of them.
  const elements: Array<SchemaAST.AST> = []
  for (const list of arrays) {
    const element =
      index !== undefined && Number.isInteger(index) && index >= 0 && index < list.elements.length
        ? list.elements[index]
        : list.rest.length === 1
          ? list.rest[0]
          : undefined
    if (element === undefined) return Option.none()
    if (!elements.includes(element)) elements.push(element)
  }
  if (elements.length === 0) return Option.none()
  return Option.some(elements.length === 1 ? elements[0]! : new SchemaAST.Union(elements))
}

const structAstOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const members = present(unwrapSuspend(ast)).map(unwrapSuspend)
  return members.length === 1 && SchemaAST.isObjects(members[0]!)
    ? Option.some(members[0]!)
    : Option.none()
}

/** Resolve the Schema AST of a list- or record-yielding `Node`, where statically known. */
export const nodeListAst = (node: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$match(node, {
    Lit: () => Option.none(),
    Opaque: () => Option.none(),
    Path: ({ ast }) => ast,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (
        (op.id === 'arr.append' ||
          op.id === 'arr.move' ||
          op.id === 'arr.with' ||
          op.id === 'arr.include' ||
          op.id === 'arr.exclude' ||
          op.id === 'set.union' ||
          op.id === 'set.intersect' ||
          op.id === 'set.difference') &&
        args.length > 0
      ) {
        return nodeListAst(args[0]!)
      }
      if (op.id === 'arr.at' && args.length >= 2) {
        const idx =
          Node.$is('Lit')(args[1]!) && typeof args[1].value === 'number' ? args[1].value : undefined
        return Option.flatMap(nodeListAst(args[0]!), ast => elementAstOfList(ast, idx))
      }
      if (
        op.id === 'rec.get' &&
        args.length >= 2 &&
        Node.$is('Lit')(args[1]!) &&
        typeof args[1].value === 'string'
      ) {
        const fieldName = args[1].value
        return Option.flatMap(nodeListAst(args[0]!), ast =>
          Option.flatMap(structAstOf(ast), struct =>
            Option.map(propertyOf(struct, fieldName), prop => prop.type),
          ),
        )
      }
      if (op.id === 'null.coalesce' && args.length === 2) {
        return joinBranches(nodeListAst, args[0]!, args[1]!)
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => joinBranches(nodeListAst, then, otherwise),
    Match: ({ cases, otherwise }) => {
      const branches = [
        ...cases.map(([, arm]) => arm),
        ...(Option.isSome(otherwise) ? [otherwise.value] : []),
      ]
      let current: Option.Option<SchemaAST.AST> = Option.none()
      for (const branch of branches) {
        const found = nodeListAst(branch)
        if (Option.isSome(found)) {
          current = Option.isNone(current)
            ? found
            : Option.some(unionAst(current.value, found.value))
        } else if (!(Node.$is('Lit')(branch) && branch.value === null)) {
          return Option.none()
        }
      }
      return current
    },
    Rows: rows => {
      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return nodeListAst(Node.rowsSource(rows.over))
      }
      if (rows.fold.id === 'find') {
        return Option.isSome(rows.value)
          ? nodeListAst(rows.value.value)
          : Option.flatMap(nodeListAst(Node.rowsSource(rows.over)), ast => elementAstOfList(ast))
      }
      return Option.none()
    },
  })

/** Compile the hold plan for an element of `listNode` (at tuple position `index` when given). */
export const compileNodeElementHold = (
  listNode: Node.Node,
  index?: number,
): Option.Option<CompiledHold> =>
  Option.flatMap(nodeListAst(listNode), ast =>
    Option.flatMap(elementAstOfList(ast, index), el => compileHoldPlan(el, [])),
  )
