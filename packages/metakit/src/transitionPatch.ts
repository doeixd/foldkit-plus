import { Option } from 'effect'
import { fieldTakes, readsTargetOf } from './listEdit.js'
import type * as Node from './node.js'
import type { WriteEquation } from './transition.js'

type Write = Pick<WriteEquation<never, never, unknown, never>, 'target' | 'value'>

export const readsList = (rows: Node.Rows, readsTarget: (node: Node.Node) => boolean): boolean =>
  rows.over._tag === 'List' && readsTarget(rows.over.list)

export const writeTakes = ({ target, value: { node } }: Write): Node.OpaqueGives['kind'] =>
  fieldTakes(node, target)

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
