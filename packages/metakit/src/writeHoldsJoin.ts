/**
 * The hold plan of an element of a list-yielding node, compiled from the
 * Schema the node yields (`nodeListAst.ts`). A conditional's Schema is the
 * union of its branches', whose plan holds only where the branches' plans
 * agree (`agreedHoldPlan` over its members, in `writeHoldsOf.ts`).
 * `Arr.with` and `Arr.append` find their element's plan here.
 */
import { Option, SchemaAST } from 'effect'
import type * as Node from './node.js'
import { elementAstOfList, nodeListAst } from './nodeListAst.js'
import { sameData } from './sameData.js'
import { describeHoldPlan, type FieldHoldMeta } from './writeHolds.js'
import { compileHoldPlan, fieldPlanOf, type CompiledHold } from './writeHoldsOf.js'

/** Compile the hold plan for an element of `listNode` (at tuple position `index` when given). */
export const compileNodeElementHold = (
  listNode: Node.Node,
  index?: number,
): Option.Option<CompiledHold> =>
  Option.flatMap(nodeListAst(listNode), ast =>
    Option.flatMap(elementAstOfList(ast, index), el => compileHoldPlan(el, [])),
  )

/**
 * Whether a `rec.make` field's hold is the writer's plan of `targetAst` (`fieldPlanOf`), which
 * `Rec.make` and `Transition.replace` both attach.
 * Asked of the descriptor, which names neither a symbol key nor the Schema a union tests a value
 * beside an `Option` of. `agreedHoldPlan` compares those too, and by identity, so it would refuse a
 * record made of an equal Schema written twice. Two plans that differ there alone give no wrong
 * answer: a reader that goes on still asks whether the value is one of the target's.
 */
export const holdCompatible = (hold: FieldHoldMeta, targetAst: SchemaAST.AST): boolean =>
  Option.exists(fieldPlanOf(targetAst, []), compiled =>
    sameData(describeHoldPlan(compiled.plan), hold.descriptor),
  )
