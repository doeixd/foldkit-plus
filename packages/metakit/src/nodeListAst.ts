/**
 * The Schema a node yields, where it is known statically: a list- or
 * record-yielding node's AST, a conditional's the union of its branches',
 * never one branch's by object identity. The evaluator and the judge read it
 * (`ops/judge.ts`, `ops/arrIndex.ts`, `ops/folds.ts`), so it imports no
 * hold-plan compiler; `writeHoldsJoin.ts` compiles a plan from it.
 */
import { Option, SchemaAST } from 'effect'
import * as Node from './node.js'
import { elementAstOfList } from './listElement.js'
import { propertyOf } from './schemaAdmits.js'
import { structAstOf } from './schemaAt.js'
import { joinBranches, unionAst } from './schemaJoin.js'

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
