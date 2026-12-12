/**
 * A rewrite of a whole term from a rule about one node: the rule is asked of
 * every node, children first, so it sees each child already rewritten. A
 * node whose children and rule changed nothing comes back as the same node,
 * a node shared by two parents is rewritten once and stays shared, and a
 * rebuilt node keeps the label its original carried. Each node it builds
 * records the node it stands for (`originOf`), so a refusal of it names the
 * author's node.
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { madeFrom } from './origin.js'

const same = (a: ReadonlyArray<Node.Node>, b: ReadonlyArray<Node.Node>): boolean =>
  a.every((node, index) => node === b[index])

/** `node` with its children replaced by `each` of them; the same node where none changed. */
const children = (node: Node.Node, each: (child: Node.Node) => Node.Node): Node.Node =>
  Node.$match(node, {
    Lit: lit => lit,
    Path: path => path,
    Opaque: opaque => opaque,
    Call: call => {
      const args = call.args.map(each)
      return same(args, call.args) ? call : Node.Call({ op: call.op, args })
    },
    If: branch => {
      const parts = [branch.cond, branch.then, branch.otherwise]
      const [cond, then, otherwise] = parts.map(each)
      return same([cond!, then!, otherwise!], parts)
        ? branch
        : Node.If({ cond: cond!, then: then!, otherwise: otherwise! })
    },
    Match: match => {
      const parts = [
        match.on,
        ...match.cases.map(([, arm]) => arm),
        ...Option.toArray(match.otherwise),
      ]
      return same(parts.map(each), parts)
        ? match
        : Node.Match({
            on: each(match.on),
            cases: match.cases.map(([value, arm]) => [value, each(arm)] as const),
            otherwise: Option.map(match.otherwise, each),
          })
    },
    Rows: rows => {
      const parts = [Node.rowsSource(rows.over), ...Node.rowsBody(rows)]
      return same(parts.map(each), parts) ? rows : Node.mapRows(rows, each, each)
    },
  })

const relabelled = (from: Node.Node, to: Node.Node): Node.Node =>
  to === from || from.label === undefined || to.label === from.label
    ? to
    : Object.freeze(
        Object.assign(Object.create(Object.getPrototypeOf(to)) as Node.Node, to, {
          label: from.label,
        }),
      )

/**
 * The rewrite of a whole term that asks `rule` of each node, children first.
 * `rule` returns the node it was given where it has nothing to change.
 */
export const bottomUp = (
  rule: (node: Node.Node) => Node.Node,
): ((node: Node.Node) => Node.Node) => {
  const known = new WeakMap<Node.Node, Node.Node>() // state: each node's rewrite, kept once worked out (a node never changes)
  const rewrite = (node: Node.Node): Node.Node => {
    const found = known.get(node)
    if (found !== undefined) return found
    const ruled = rule(children(node, rewrite))
    // A node already asked is a child of `node` the rule handed back; it stands for itself.
    const kept = known.has(ruled) ? ruled : madeFrom(ruled, node)
    const rewritten = madeFrom(relabelled(node, kept), kept)
    known.set(node, rewritten)
    return rewritten
  }
  return rewrite
}
