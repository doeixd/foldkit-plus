/** What partial evaluation asks of a call before it puts a literal in its place: what the call makes of its operands, and whether one of them decides it. */
import { Option } from 'effect'
import * as Node from '../node.js'
import { givesNone } from '../recordFields.js'

/** Whether a call of `op` on `args` makes a record with a field its author gave nothing. */
export const makesShort = (op: Node.Op, args: ReadonlyArray<Node.Node>): boolean =>
  (op.id === 'rec.make' && givesNone(args[0])) ||
  (op.id === 'arr.append' && args.length > 2 && givesNone(args[1]))

/** Whether what `op` gives may hold an operand as it was made, for a write to store. */
export const passesOn = (op: Node.Op): boolean =>
  op.id === 'rec.make' ||
  op.id === 'rec.get' ||
  op.id === 'null.coalesce' ||
  op.id === 'value.as' ||
  op.id.startsWith('arr.')

/** `node` where it is a record or a list made of literals alone, which only a field given nothing keeps from being one. */
export const madeOfLiterals = (node: Node.Node): Option.Option<Node.Call> =>
  Node.$is('Call')(node) &&
  !Node.isForeign(node.op) &&
  (node.op.id === 'rec.make' || node.op.id === 'arr.append') &&
  node.args.every(arg => Node.$is('Lit')(arg) || Option.isSome(madeOfLiterals(arg)))
    ? Option.some(node)
    : Option.none()

export const hasAbsorbingLit = (op: Node.Op, args: ReadonlyArray<Node.Node>): boolean => {
  const absorbing = op.properties.absorbing
  if (absorbing === undefined || args.length !== 2) return false
  const isLit = (node: Node.Node): boolean =>
    Node.$is('Lit')(node) &&
    (Object.is(node.value, absorbing.value) || (node.value === 0 && absorbing.value === 0))
  return (
    ((absorbing.side === 'left' || absorbing.side === 'both') && isLit(args[0]!)) ||
    ((absorbing.side === 'right' || absorbing.side === 'both') && isLit(args[1]!))
  )
}
