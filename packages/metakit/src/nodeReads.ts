/** What a node holds that a walk over its parts finds: a first unbound read, a read outside some roots, an opaque term, a foreign call. */
import { Option } from 'effect'
import type { ForeignOp } from './nodeOps.js'
import { isForeign } from './nodeOps.js'
import { $match, rowsBody, rowsSource, type Binder, type Node, type PathNode } from './nodeTree.js'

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
  const ask = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<A> =>
    $match(current, {
      Lit: () => Option.none(),
      Path: path => pick(path, scope),
      Call: ({ args }) => first(args, arg => visit(arg, scope)),
      If: ({ cond, then, otherwise }) => first([cond, then, otherwise], part => visit(part, scope)),
      Match: ({ on, cases, otherwise }) =>
        first([on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)], part =>
          visit(part, scope),
        ),
      Opaque: () => Option.none(),
      Rows: rows =>
        Option.orElse(visit(rowsSource(rows.over), scope), () =>
          first(rowsBody(rows), part => visit(part, [...scope, rows.binder])),
        ),
    })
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
  $match(node, {
    Lit: () => false,
    Path: () => false,
    Call: ({ args }) => args.some(holdsOpaque),
    If: ({ cond, then, otherwise }) =>
      holdsOpaque(cond) || holdsOpaque(then) || holdsOpaque(otherwise),
    Match: ({ on, cases, otherwise }) =>
      holdsOpaque(on) ||
      cases.some(([, branch]) => holdsOpaque(branch)) ||
      Option.match(otherwise, { onNone: () => false, onSome: holdsOpaque }),
    Opaque: () => true,
    Rows: rows => [rowsSource(rows.over), ...rowsBody(rows)].some(holdsOpaque),
  })

/** Each foreign operation `node` calls, in the order a walk meets them. */
export const foreignCallsIn = (node: Node): ReadonlyArray<ForeignOp> =>
  $match(node, {
    Lit: () => [],
    Path: () => [],
    Call: ({ op, args }) => [...(isForeign(op) ? [op] : []), ...args.flatMap(foreignCallsIn)],
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(foreignCallsIn),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)].flatMap(
        foreignCallsIn,
      ),
    Opaque: () => [],
    Rows: rows => [rowsSource(rows.over), ...rowsBody(rows)].flatMap(foreignCallsIn),
  })
