/** A tuple's binder reads a different place at each position, even for the same object. */
import { memoized } from '../memoized.js'
import { Option, type SchemaAST } from 'effect'
import { positionOf, positionalList } from '../listElement.js'
import * as Node from '../node.js'
import { mapNodes } from '../nodeWalks.js'
import { formOf, readerAst } from '../pathSchema.js'
import { fieldPlace } from '../placeParts.js'
import { append } from '../platform.js'
import { endingAt } from '../readPlan.js'

/** Specialize only this binder's reads, including its reads inside another fold. */
export const tupleBody = (binder: Node.Binder, slot: SchemaAST.AST) => {
  const read = (path: Node.PathNode): Node.PathNode => {
    let place = Option.some(slot)
    const positions = [formOf(slot)]
    for (let i = 0; i < path.segments.length; i++) {
      place = fieldPlace(place, path.segments[i]!)
      append(positions, Option.isSome(place) ? formOf(place.value) : 'storage')
    }
    const ast = Option.map(place, readerAst)
    return Node.Path({ ...path, ast, forms: endingAt(positions, ast) })
  }
  const visit: (node: Node.Node) => Node.Node = memoized((node: Node.Node): Node.Node =>
    Node.$is('Path')(node) && node.bound === binder ? read(node) : mapNodes(node, visit),
  )
  return visit
}

type BodyAt = (body: Node.Node, length: number, index: number) => Node.Node
const unchanged: BodyAt = body => body

/** A repeating part has one body however many rows it holds. */
const plan = ({ over, binder }: Node.Rows): BodyAt => {
  if (
    !Node.RowsOver.$is('List')(over) ||
    !Node.$is('Path')(over.list) ||
    over.list.forms.terminal !== 'declared'
  )
    return unchanged
  const list = Option.flatMap(over.list.ast, positionalList)
  if (Option.isNone(list)) return unchanged
  const byPlace = memoized((slot: SchemaAST.AST) => tupleBody(binder, slot))
  return (body, length, index) => {
    const slot = positionOf(list.value, length, index)
    if (Option.isNone(slot)) return body
    return byPlace(slot.value)(body)
  }
}

export const bodyAt = /* @__PURE__ */ memoized(plan) // state: one plan per fold, independent of the rows it reads
