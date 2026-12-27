/**
 * What a write of a `value.as` is lowered from: the place each value it reads again is read from, so
 * that a page gives the write the value as it is held there, and not what the first read gave of it.
 */
import { Option, type SchemaAST } from 'effect'
import { declaredBy } from './compileGiven.js'
import type { Scope } from './compileScope.js'
import { elementAstOfList } from './listElement.js'
import * as Node from './node.js'
import { movesAsHeld } from './placeGuide.js'
import { inOption } from './placeParts.js'

/** What a `value.as` reads again, and the guide it reads it by. */
export const readAgainOf = (value: Node.Node): Option.Option<readonly [Node.Node, unknown]> => {
  if (!Node.$is('Call')(value) || Node.isForeign(value.op) || value.op.id !== 'value.as')
    return Option.none()
  const [read, place] = value.args
  return read !== undefined && place !== undefined && Node.$is('Lit')(place)
    ? Option.some([read, place.value])
    : Option.none()
}

/** The Schema of the place `value` is read from, where a write is given what stands there as it is held. */
export const heldAst = (scope: Scope, value: Node.Node): Option.Option<SchemaAST.AST> => {
  const again = readAgainOf(value)
  if (Option.isSome(again)) return heldAst(scope, again.value[0])
  const from = Node.$is('Path')(value)
    ? declaredBy(scope, value)
    : Node.$is('Rows')(value) &&
        value.fold.id === 'find' &&
        Option.isNone(value.value) &&
        Node.RowsOver.$is('List')(value.over)
      ? Option.flatMap(heldAst(scope, value.over.list), list => elementAstOfList(list))
      : Option.none()
  return Option.filter(from, ast => movesAsHeld(inOption(ast), ast))
}

/** A term that gives one of others, with `as` of each in its place: every one is read by its own Schema. */
export const ofEach = (
  value: Node.Node,
  as: (one: Node.Node) => Node.Node,
): Option.Option<Node.Node> => {
  if (Node.$is('If')(value))
    return Option.some(
      Node.If({ cond: value.cond, then: as(value.then), otherwise: as(value.otherwise) }),
    )
  if (Node.$is('Match')(value))
    return Option.some(
      Node.Match({
        on: value.on,
        cases: value.cases.map(([label, then]) => [label, as(then)] as const),
        otherwise: Option.map(value.otherwise, as),
      }),
    )
  return Node.$is('Call')(value) && value.op.id === 'null.coalesce'
    ? Option.some(Node.Call({ op: value.op, args: value.args.map(as) }))
    : Option.none()
}
