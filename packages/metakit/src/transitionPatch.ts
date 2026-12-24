import { Option } from 'effect'
import type * as Node from './node.js'
import { every } from './platform.js'
import type { WriteEquation } from './transition.js'

type Write = Pick<WriteEquation<never, never, unknown, never>, 'target' | 'value'>

/** Whether `node` reads the list at `target` from the state, which is what makes a write to it a rewrite of that list. */
export const readsTargetOf =
  (target: ReadonlyArray<string>) =>
  (node: Node.Node): boolean =>
    node._tag === 'Path' &&
    node.bound === undefined &&
    node.segments.length === target.length + 1 &&
    node.segments[0] === 'state' &&
    every(target, (segment, index) => node.segments[index + 1] === segment)

export const readsList = (rows: Node.Rows, readsTarget: (node: Node.Node) => boolean): boolean =>
  rows.over._tag === 'List' && readsTarget(rows.over.list)

/** A filter of the destination changes membership and leaves the surviving rows in storage. */
export const writeTakes = ({ target, value: { node } }: Write): Node.OpaqueGives['kind'] => {
  if (node._tag === 'Rows' && node.fold.id === 'keep' && !readsList(node, readsTargetOf(target)))
    return 'term'
  return 'state'
}

/**
 * The fields a write sets of the rows it patches, or `undefined` for any other write. It is the
 * part of `wayOf` that `Transition.footprint` needs, kept apart so a page that builds a Machine
 * does not load the list, string and number evaluators `wayOf` recognises writes by.
 */
export const patchedFields = ({
  target,
  value: { node },
}: Write): ReadonlyArray<readonly [string, Node.Node]> | undefined => {
  if (
    node._tag === 'Rows' &&
    node.fold.id === 'patch' &&
    Option.isSome(node.where) &&
    readsList(node, readsTargetOf(target))
  )
    return node.set
  return undefined
}
