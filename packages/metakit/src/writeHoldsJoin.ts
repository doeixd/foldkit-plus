/**
 * The hold plan of an element of a list-yielding node, compiled from the
 * Schema the node yields (`nodeListAst.ts`). A conditional's Schema is the
 * union of its branches', whose plan holds only where the branches' plans
 * agree (`agreedHoldPlan` over its members, in `writeHoldsOf.ts`).
 * `Arr.with` and `Arr.append` find their element's plan here.
 */
import { Option } from 'effect'
import type * as Node from './node.js'
import { elementAstOfList, nodeListAst } from './nodeListAst.js'
import { compileHoldPlan, type CompiledHold } from './writeHoldsOf.js'

/** Compile the hold plan for an element of `listNode` (at tuple position `index` when given). */
export const compileNodeElementHold = (
  listNode: Node.Node,
  index?: number,
): Option.Option<CompiledHold> =>
  Option.flatMap(nodeListAst(listNode), ast =>
    Option.flatMap(elementAstOfList(ast, index), el => compileHoldPlan(el, [])),
  )
