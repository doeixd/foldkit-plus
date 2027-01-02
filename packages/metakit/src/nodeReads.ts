/** What a node holds that a walk over its parts finds: a first unbound read, a read outside some roots, an opaque term, a foreign call. */
import { Option } from 'effect'
import type { ForeignOp } from './nodeOps.js'
import { isForeign } from './nodeOps.js'
import { $is, type Binder, type Node, type PathNode } from './nodeTree.js'
import { partsOf, rowsBody, rowsSource } from './nodeWalks.js'

/** The binder of a read in `node` that no fold or write inside `node` holds: none where `node` is closed. */
export const unbound = (node: Node): Option.Option<Binder> =>
  firstRead(node, ({ bound }, scope) =>
    bound !== undefined && !scope.includes(bound) ? Option.some(bound) : Option.none(),
  )

/** The first read of the environment in `node` whose first segment is not one of `roots`. */
export const outsideRoots = (node: Node, roots: ReadonlyArray<string>): Option.Option<PathNode> =>
  firstRead(node, path => {
    const [root] = path.segments
    return path.bound === undefined && root !== undefined && !roots.includes(root)
      ? Option.some(path)
      : Option.none()
  })

/** What `pick` answers for the first read in `node` it picks, given the binders around the read. */
const firstRead = <A>(
  node: Node,
  pick: (path: PathNode, scope: ReadonlyArray<Binder>) => Option.Option<A>,
): Option.Option<A> => {
  // The answer depends on the binders around a node, so a node shared in two scopes is
  // asked once in each: keyed by scope, then node. A scope is made once per fold visited.
  const memo = new WeakMap<ReadonlyArray<Binder>, WeakMap<Node, Option.Option<A>>>()
  const visit = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<A> => {
    let inScope = memo.get(scope)
    if (inScope === undefined) {
      inScope = new WeakMap()
      memo.set(scope, inScope)
    }
    const known = inScope.get(current)
    if (known !== undefined) return known
    const found = ask(current, scope)
    inScope.set(current, found)
    return found
  }
  const ask = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<A> => {
    if ($is('Path')(current)) return pick(current, scope)
    if (!$is('Rows')(current)) return first(partsOf(current), part => visit(part, scope))
    const inside = [...scope, current.binder]
    return Option.orElse(visit(rowsSource(current.over), scope), () =>
      first(rowsBody(current), part => visit(part, inside)),
    )
  }
  return visit(node, [])
}

const first = <Item, A>(
  items: ReadonlyArray<Item>,
  find: (item: Item) => Option.Option<A>,
): Option.Option<A> => {
  for (const item of items) {
    const found = find(item)
    if (Option.isSome(found)) return found
  }
  return Option.none()
}

/** Whether `node` holds an opaque term. */
export const holdsOpaque = (node: Node): boolean =>
  $is('Opaque')(node) || partsOf(node).some(holdsOpaque)

/** The foreign operations `root` calls, each once: with `defined`, those a derived one is defined by too. */
const foreignOps = (root: Node, defined: boolean): ReadonlyArray<ForeignOp> => {
  const found = new Set<ForeignOp>()
  const seen = new Set<Node>()
  const operation = (op: ForeignOp): void => {
    if (found.has(op)) return
    found.add(op)
    if (!defined || op.definition === undefined) return
    const { body, where, obligations, ensures } = op.definition
    for (const node of [body, ...where, ...ensures]) visit(node)
    for (const { expr, when, ensures: ensured } of obligations) {
      for (const node of [expr, ...Option.toArray(when), ...ensured]) visit(node)
    }
  }
  const visit = (node: Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    const op = $is('Call')(node) || $is('Rows')(node) ? node.op : undefined
    if (op !== undefined && isForeign(op)) operation(op)
    partsOf(node).forEach(visit)
  }
  visit(root)
  return [...found]
}

/** Each foreign operation `node` itself calls, a reduction's included, in the order a walk meets them. */
export const foreignCallsIn = (node: Node): ReadonlyArray<ForeignOp> => foreignOps(node, false)

/** Each foreign operation a run of `node` may call: its own, and those that define a derived one, which run as they are implemented now. */
export const foreignRunBy = (node: Node): ReadonlyArray<ForeignOp> => foreignOps(node, true)
