/**
 * Specialize, the rewrite a front starts with where the target knows part of
 * the environment (SQL's update knows its input, a `WHERE` its parameters):
 * `Expr.residualize` under what is known, and `Expr.specialize` where facts
 * are assumed too. Either records the nodes it builds, so a term this pass
 * gave back answers `Expr.isSpecialized` after the whole front.
 */
import { Result } from 'effect'
import { residualize, specialize, type PartialEnv } from '../exprRead.js'
import type * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import type { FactSources } from '../ops/factSource.js'
import { pass as normalizePass } from './normalize.js'
import * as Pass from './pass.js'
import * as Pipeline from './pipeline.js'

/** What a specializing front knows of the environment its term runs under. */
export interface Options<Env> {
  /** The values known: a path given here is read once, now; one left out stays a read. */
  readonly partial: NoInfer<PartialEnv<Env>>
  /**
   * Facts every environment the term runs under is taken to hold
   * (`Abstract.facts`). The residual equals the term only on those
   * environments: the caller answers for them.
   */
  readonly assumptions?: FactSources<Env> | undefined
}

/** The rewrite that partially evaluates a term under `options`. */
export const under = <Env>(options: Options<Env>) =>
  Pass.rewrite<Node.Node>({
    id: 'metakit.specialize',
    version: 1,
    run: node => {
      const term = wrap<Env, unknown>(node)
      return Result.succeed(
        options.assumptions === undefined
          ? residualize(term, options.partial).node
          : specialize(term, options.partial, { facts: options.assumptions }).expr.node,
      )
    },
  })

/** The front of a target that knows part of the environment: specialize under `options`, then normalize. */
export const specializingFront = <Env>(options: Options<Env>) =>
  Pipeline.start(under(options)).pipe(Pipeline.andThen(normalizePass))
