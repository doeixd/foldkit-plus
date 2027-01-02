/** The source and bodies that a row change can update, for extraction and change planning. */
import { Option } from 'effect'
import * as Node from './node.js'
import { readsOfNode } from './ops/reads.js'
import { meets } from './pathSegments.js'

interface KeptRows {
  readonly path: Node.PathNode
  readonly filters: ReadonlyArray<{ readonly node: Node.Node; readonly binder: Node.Binder }>
  readonly rowTerms: ReadonlyArray<Node.Node>
}

/** A keep's predicate runs for each changed row, just as the final fold's body does. */
export const keptRows = (
  list: Node.Node,
  own: ReadonlyArray<Node.Node>,
): Option.Option<KeptRows> => {
  const filters: Array<{ node: Node.Node; binder: Node.Binder }> = []
  while (
    Node.$is('Rows')(list) &&
    list.fold.id === 'keep' &&
    Node.RowsOver.$is('List')(list.over)
  ) {
    if (Option.isSome(list.where)) filters.push({ node: list.where.value, binder: list.binder })
    list = list.over.list
  }
  if (!Node.$is('Path')(list) || list.bound !== undefined) return Option.none()
  filters.reverse()
  return Option.some({ path: list, filters, rowTerms: [...own, ...filters.map(test => test.node)] })
}

/** A row term may depend on its own element and fixed outer values. An unbounded read can see the whole list. */
export const readsSource = (
  list: ReadonlyArray<string>,
  terms: ReadonlyArray<Node.Node>,
): boolean =>
  terms.some(
    term => !Option.exists(readsOfNode(term), paths => paths.every(path => !meets(path, list))),
  )
