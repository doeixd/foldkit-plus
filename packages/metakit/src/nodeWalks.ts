/** The nodes a node holds, and a node made again with others in their place. */
import { Option } from 'effect'
import { madeBy, noteMade } from './madeBy.js'
import { list, option, pair, text } from './nodeParts.js'
import { $match, finished, type Node, ownNode, type Rows, RowsOver } from './nodeTree.js'
import { freeze } from './platform.js'

/**
 * `node`, one made here, made again with `change` in place of what it held there, each part taken.
 * What is known of `node` by its identity goes with it here, so no rewrite has to remember it: the
 * Schema a record was made by (`madeBy`) says how each field is held and nothing of the term that
 * gives the field, so it holds whatever stands in the fields now.
 */
const again = <N extends Node>(node: N, change: Partial<N>): N => {
  // cast: a spread keeps every part `N` has, and types it as the union of kinds.
  const next = finished({ ...ownNode(node), ...change } as N)
  const maker = madeBy(node)
  if (maker !== undefined) noteMade(next, maker)
  return next
}

const nothing = (): Partial<Node> => ({})

/**
 * `node`, one made here, with each node it holds given by `each`; `node`
 * itself where `each` gave them all back. What else it holds is kept, its
 * label included.
 */
export const mapNodes = (node: Node, each: (held: Node) => Node): Node => {
  let moved = false
  const given = (held: Node): Node => {
    const now = ownNode(each(held))
    moved ||= now !== held
    return now
  }
  const change = $match(ownNode(node), {
    Lit: nothing,
    Path: nothing,
    Opaque: nothing,
    Call: ({ args }) => ({ args: list(given)(args, 'args') }),
    If: ({ cond, then, otherwise }) => ({
      cond: given(cond),
      then: given(then),
      otherwise: given(otherwise),
    }),
    Match: ({ on, cases, otherwise }) => ({
      on: given(on),
      cases: list(pair(text, given))(cases, 'cases'),
      otherwise: option(given)(otherwise, 'otherwise'),
    }),
    Rows: rows => rowsThrough(rows, given, given),
  })
  return moved ? again(node, change) : node
}

/**
 * `node` under `label`, all it holds kept; `node` itself where there is no
 * label or it has that one. A rewrite that builds a labelled node again gives
 * it its label back here.
 */
export const labelled = (node: Node, label: string | undefined): Node => {
  ownNode(node)
  if (label === undefined || node.label === label) return node
  return again(node, { label: text(label, 'label') })
}

/** A node that holds what `node` holds and is another one, for a note of its own (`notes`). */
export const twin = (node: Node): Node => again(node, {})

/** The node a `Rows` node asks its question of: the list, or the row the related rows point at. */
export const rowsSource = (over: RowsOver): Node =>
  RowsOver.$match(over, { List: ({ list }) => list, Related: ({ of }) => of })

/** What `rows` holds of nodes, its source passed through `source` and its body through `body`. */
const rowsThrough = (
  rows: Rows,
  source: (node: Node) => Node,
  body: (node: Node) => Node,
): Partial<Rows> => ({
  over: freeze<RowsOver>(
    RowsOver.$match(rows.over, {
      List: (over): RowsOver => ({ ...over, list: source(over.list) }),
      Related: (over): RowsOver => ({ ...over, of: source(over.of) }),
    }),
  ),
  where: option(body)(rows.where, 'where'),
  value: option(body)(rows.value, 'value'),
  set: list(pair(text, body))(rows.set, 'set'),
})

/** `rows` with its source passed through `source` and each node of its body through `body`. */
export const mapRows = (
  rows: Rows,
  source: (node: Node) => Node,
  body: (node: Node) => Node,
): Rows => {
  const given = (by: (node: Node) => Node) => (held: Node) => ownNode(by(held))
  return again(rows, rowsThrough(rows, given(source), given(body)))
}

/** The nodes of a `Rows` body: its test, its value and what `set` writes. */
export const rowsBody = (rows: Pick<Rows, 'where' | 'value' | 'set'>): ReadonlyArray<Node> => [
  ...Option.toArray(rows.where),
  ...Option.toArray(rows.value),
  ...rows.set.map(([, value]) => value),
]

/**
 * The nodes directly inside `node`, in the order it holds them: a fold's
 * source, then its body. A walk that treats every kind alike asks here.
 */
export const partsOf = (node: Node): ReadonlyArray<Node> =>
  $match(node, {
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, then]) => then),
      ...Option.toArray(otherwise),
    ],
    Rows: rows => [rowsSource(rows.over), ...rowsBody(rows)],
  })
