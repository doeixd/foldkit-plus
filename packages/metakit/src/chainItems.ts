/** What a chain of appends to the empty list is made of: a leaf, for every reader that hands each item its place. */
import { Option } from 'effect'
import * as Node from './node.js'

/** The items of a list built one position at a time (`Arr.make`, `For.tuple`); none for any other term. */
export const itemsOf = (node: Node.Node): Option.Option<ReadonlyArray<Node.Node>> => {
  const items: Array<Node.Node> = []
  let at = node
  while (Node.$is('Call')(at) && !Node.isForeign(at.op) && at.op.id === 'arr.append') {
    const [list, item, ...fields] = at.args
    if (list === undefined || item === undefined || fields.length > 0) return Option.none()
    items.push(item)
    at = list
  }
  return Node.$is('Lit')(at) && Array.isArray(at.value) && at.value.length === 0
    ? Option.some(items.reverse())
    : Option.none()
}
