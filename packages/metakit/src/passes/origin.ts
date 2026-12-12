/**
 * Which node of the author's term a rewritten node stands for. A rewrite
 * (`Front.bottomUp`, the specializer) records it for each node it builds, at
 * the moment it builds it, so a target that refuses a rewritten node can name
 * the node the definition holds. The record composes: a node rebuilt by two
 * passes answers the node the first pass was given.
 */
import type * as Node from '../node.js'

const origins = new WeakMap<Node.Node, Node.Node>() // state: each built node's original, read when a refusal names its term

/** The node `node` stands for: itself where no rewrite built it. */
export const originOf = (node: Node.Node): Node.Node => origins.get(node) ?? node

/** Whether a rewrite built `node` and recorded what it stands for. */
export const hasOrigin = (node: Node.Node): boolean => origins.has(node)

/**
 * `made`, recorded as standing for what `from` stands for. A node that
 * already has a record keeps it: it is a child the rewrite handed back, which
 * stands for something more precise.
 */
export const madeFrom = (made: Node.Node, from: Node.Node): Node.Node => {
  const source = originOf(from)
  if (made !== source && !origins.has(made)) origins.set(made, source)
  return made
}
