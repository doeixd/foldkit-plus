/**
 * A rewrite of a whole term from a rule about one node: the rule is asked of
 * every node, children first, so it sees each child already rewritten. A
 * node whose children and rule changed nothing comes back as the same node,
 * a node shared by two parents is rewritten once and stays shared, and a
 * rebuilt node keeps the label its original carried. Each node it builds
 * records the node it stands for (`originOf`), so a refusal of it names the
 * author's node.
 */
import * as Node from '../node.js'
import { labelled, mapNodes } from '../nodeWalks.js'
import { madeFrom } from './origin.js'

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
    const ruled = rule(mapNodes(node, rewrite))
    // A node already asked is a child of `node` the rule handed back; it stands for itself.
    const kept = known.has(ruled) ? ruled : madeFrom(ruled, node)
    const rewritten = madeFrom(labelled(kept, node.label), kept)
    known.set(node, rewritten)
    return rewritten
  }
  return rewrite
}
