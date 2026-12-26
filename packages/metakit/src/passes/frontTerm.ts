import { openCopy } from '../copiedWith.js'
import { made } from '../made.js'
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
  return node === held ? expression : made('term', openCopy(expression, { node }))
}
