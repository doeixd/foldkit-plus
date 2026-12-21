/**
 * The hold plan of an element of a list-yielding node, compiled from the
 * Schema the node yields (`nodeListAst.ts`). A conditional's Schema is the
 * union of its branches', whose plan holds only where the branches' plans
 * agree (`agreedHoldPlan` over its members, in `writeHoldsOf.ts`).
 * `Arr.with` and `Arr.append` find their element's plan here.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import type * as Node from './node.js'
import { elementAstOfList, nodeListAst } from './nodeListAst.js'
import { describeHoldPlan, type FieldHoldMeta } from './writeHolds.js'
import { compileHoldPlan, writePlanOf, type CompiledHold } from './writeHoldsOf.js'

/** Compile the hold plan for an element of `listNode` (at tuple position `index` when given). */
export const compileNodeElementHold = (
  listNode: Node.Node,
  index?: number,
): Option.Option<CompiledHold> =>
  Option.flatMap(nodeListAst(listNode), ast =>
    Option.flatMap(elementAstOfList(ast, index), el => compileHoldPlan(el, [])),
  )

/** Whether a `rec.make` field's hold is the writer's plan of `targetAst` (`writePlanOf`), which `Rec.make` and `Transition.replace` both attach. */
export const holdCompatible = (hold: FieldHoldMeta, targetAst: SchemaAST.AST): boolean =>
  Option.exists(
    writePlanOf(targetAst, []),
    compiled => JSON.stringify(describeHoldPlan(compiled.plan)) === JSON.stringify(hold.descriptor),
  )

/** Whether a union, `Option`, or `Suspend` wrapper around a record carries checks of its own. */
export const hasWrapperChecks = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST> = new Set(),
): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (SchemaAST.isObjects(ast)) return false
  if ((ast.checks ?? []).length > 0) return true
  if (SchemaAST.isSuspend(ast)) return hasWrapperChecks(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return ast.types.some(m => hasWrapperChecks(m, seen))
  return Option.exists(optionInner(ast), inner => hasWrapperChecks(inner, seen))
}
