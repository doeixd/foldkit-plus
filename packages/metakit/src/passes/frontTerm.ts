import { openReplacement } from '../copiedWith.js'
import { made } from '../made.js'
import { wrap } from '../termPrototype.js'
import type { Node } from '../nodeTree.js'
import type { Expr } from '../path.js'
import { nodeOf } from '../term.js'

/** Rewriting a path can produce an expression that no longer denotes a place. */
export const mapTerm = <Env, A>(
  expression: Expr<Env, A>,
  rewrite: (held: Node) => Node,
): Expr<Env, A> => {
  const held = nodeOf(expression)
  const node = rewrite(held)
  if (node === held) return expression
  // A new node needs the general expression prototype, even for a literal or path input.
  return made('term', openReplacement(expression, wrap<Env, A>(node)))
}
