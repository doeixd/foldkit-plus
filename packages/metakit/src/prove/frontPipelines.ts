import { Result } from 'effect'
import { nodeOf } from '../term.js'
import type { Expr } from '../path.js'
import type { Transition } from '../transitionShape.js'
import * as Front from '../passes/front.js'
import * as DefinitionFront from '../passes/frontDefinition.js'
import { over } from '../passes/frontOver.js'
import * as Pipeline from '../passes/pipeline.js'

// any: a transition is invariant in its types, and the front reads its terms whatever they are
type AnyTransition = Transition<any, any, any, any, any>

const pipelinesFor = (front: Front.Front) => ({
  invariant: over(front, Front.expr<any, any>, (goal: Expr<any, any>) => [nodeOf(goal)]),
  transition: over(
    front,
    DefinitionFront.transition<AnyTransition>,
    DefinitionFront.transitionTerms,
  ),
})

const built = new WeakMap<Front.Front, ReturnType<typeof pipelinesFor>>() // state: each front's pipelines, built on its first use

/**
 * The prover's pipelines for `front`: its passes, each under its own name and
 * version, over a goal's term or over a transition's terms (a machine is proved
 * arm by arm). A proof runs them before it checks anything, so a run of one
 * holds each term the proof reads, before and after the front.
 */
export const frontPipelines = (front: Front.Front): ReturnType<typeof pipelinesFor> => {
  const found = built.get(front)
  if (found !== undefined) return found
  const pipelines = pipelinesFor(front)
  built.set(front, pipelines)
  return pipelines
}

/** `definition` after `pipeline`, whose passes cannot fail. */
export const fronted = <Def>(pipeline: Pipeline.SyncPipeline<Def, Def>, definition: Def): Def =>
  Result.getOrThrow(Pipeline.runSync(pipeline, definition))
