/**
 * Specialize, the rewrite a front starts with where the target knows part of
 * the environment (SQL's update knows its input, a `WHERE` its parameters):
 * `Expr.residualize` under what is known, and `Expr.specialize` where facts
 * are assumed too. Either records the nodes it builds, so a term this pass
 * gave back answers `Expr.isSpecialized` after the whole front.
 */
import { nodeOf } from '../term.js'
import { residualize, specialize, type PartialEnv } from '../exprRead.js'
import type * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import type { ForeignImplementations } from '../ops/eval.js'
import type { FactSources } from '../ops/factSource.js'
import type { ForeignRewritePolicy } from '../ops/rewritePolicy.js'
import { standard, type Front } from './front.js'
import { givenOption, orThrow, readerOptions } from '../optionReads.js'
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
  readonly foreign?: ForeignImplementations | undefined
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

/** The rewrite that partially evaluates a term under `options`. */
export const under = <Env>(options: Options<Env>) => {
  const asked = readerOptions(options)
  const { partial } = options
  const { value } = orThrow(givenOption(options, 'assumptions', 'the assumptions'))
  // cast: `assumptions` is as the options type it
  const assumptions = value as FactSources<Env> | undefined
  return Pass.rewrite<Node.Node>({
    id: 'metakit.specialize',
    version: 5,
    rewrite: node => {
      const term = wrap<Env, unknown>(node)
      return assumptions === undefined
        ? nodeOf(residualize(term, partial, asked))
        : nodeOf(specialize(term, partial, { ...asked, facts: assumptions }).expr)
    },
  })
}

/**
 * The front of a target that knows part of the environment: specialize under
 * `options`, then `front` (the standard front where none is given), so a
 * language's rewrites also see what specializing left.
 */
export const specializingFront = <Env>(options: Options<Env>, front: Front = standard): Front =>
  front.passes.reduce<Front>(
    // cast: every pass of a front rewrites a term to a term and cannot fail (`Front`)
    (pipeline, pass) =>
      pipeline.pipe(Pipeline.andThen(pass as Pass.SyncPass<Node.Node, Node.Node>)),
    Pipeline.start(under(options)),
  )
