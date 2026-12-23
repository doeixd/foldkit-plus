/**
 * The front: the rewrites every target runs a term through before it lowers
 * it, so `Compile`, SQL and the prover see the same term. A front is a
 * pipeline of rewrites from a term to a term. `standard` holds one,
 * `Normalize.pass`; a language adds its own after it,
 * `Front.standard.pipe(Pipeline.after(Normalize.pass, yours))`, and hands the
 * front to each target as its `front` option. A definition holding several
 * terms (a transition, a machine) is run through one by `frontDefinition.ts`,
 * so a language of terms alone holds no transition.
 */
import { Result } from 'effect'
import type * as Node from '../node.js'
import { ownNode } from '../nodeTree.js'
import type { Expr } from '../path.js'
import { openCopy } from '../copiedWith.js'
import { made } from '../made.js'
import { nodeOf } from '../term.js'
import { pass as normalizePass } from './normalize.js'
import * as Pipeline from './pipeline.js'

export { bottomUp } from './bottomUp.js'

/** A front: rewrites from a term to a term that cannot fail. */
export type Front = Pipeline.SyncPipeline<Node.Node, Node.Node>

/** The front every target runs where it is given none: `Normalize.pass` alone. */
export const standard: Front = Pipeline.start(normalizePass)

/** `node` after `front`. */
export const run = (front: Front, node: Node.Node): Node.Node =>
  ownNode(Result.getOrThrow(Pipeline.runSync(front, ownNode(node))))

/** `expression` with its term run through `front`; the same expression where nothing changed. */
export const expr = <Env, A>(front: Front, expression: Expr<Env, A>): Expr<Env, A> => {
  const held = nodeOf(expression)
  const node = run(front, held)
  // A path rewritten to another term is one no more, so what comes out is a term.
  return node === held ? expression : made('term', openCopy(expression, { node }))
}
