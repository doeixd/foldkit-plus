/**
 * A front's passes over a definition a target lowers: each pass of the front,
 * under its own name and version, run over every term the definition holds.
 * A target's pipeline holds these, so its identity (`Pipeline.identity`)
 * names each rewrite its terms went through, a language's own included.
 */
import type * as Node from '../node.js'
import type { Front } from './front.js'
import * as Pass from './pass.js'
import * as Pipeline from './pipeline.js'

const lifted = <Def>(
  front: Front,
  through: (front: Front, definition: Def) => Def,
): ReadonlyArray<Pass.SyncPass<Def, Def>> =>
  front.passes.map(pass => {
    // cast: every pass of a front rewrites a term to a term and cannot fail (`Front`)
    const alone: Front = Pipeline.start(pass as Pass.SyncPass<Node.Node, Node.Node>)
    return Pass.rewrite<Def>({ ...pass.meta, rewrite: definition => through(alone, definition) })
  })

/** `pipeline` followed by each of `front`'s passes, run by `through` over a definition's terms. */
export const thenOver =
  <Def>(front: Front, through: (front: Front, definition: Def) => Def) =>
  <In, E>(pipeline: Pipeline.SyncPipeline<In, Def, E>): Pipeline.SyncPipeline<In, Def, E> =>
    lifted(front, through).reduce<Pipeline.SyncPipeline<In, Def, E>>(
      (sofar, pass) => sofar.pipe(Pipeline.andThen(pass)),
      pipeline,
    )

/** `front` as a pipeline over `Def`: each of its passes run by `through` over a definition's terms. */
export const over = <Def>(
  front: Front,
  through: (front: Front, definition: Def) => Def,
): Pipeline.SyncPipeline<Def, Def> => {
  const [first, ...rest] = lifted(front, through)
  return rest.reduce<Pipeline.SyncPipeline<Def, Def>>(
    (sofar, pass) => sofar.pipe(Pipeline.andThen(pass)),
    Pipeline.start(first!),
  )
}
