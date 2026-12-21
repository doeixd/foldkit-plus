/**
 * A front's passes over a definition a target lowers: each pass of the front,
 * under its own name and version, run over every term the definition holds.
 * A target's pipeline holds these, so its identity (`Pipeline.identity`)
 * names each rewrite its terms went through, a language's own included.
 * `terms` reads a definition's terms, so `Law.trace` can check a pass of the
 * front on each term it was given and gave back.
 */
import type * as Node from '../node.js'
import type { Front } from './front.js'
import { pass as normalizePass } from './normalize.js'
import * as Pass from './pass.js'
import * as Pipeline from './pipeline.js'

/**
 * `front`, ended by `Normalize.pass` where it does not end so already: a
 * front a language wrote may leave the pass out, or fold to a `-0` after it,
 * and a target that reads literals as given needs them canonical.
 */
export const normalized = (front: Front): Front => {
  const last: unknown = front.passes[front.passes.length - 1]
  return last === normalizePass ? front : front.pipe(Pipeline.andThen(normalizePass))
}

const lifted = <Def>(
  front: Front,
  through: (front: Front, definition: Def) => Def,
  terms: (definition: Def) => ReadonlyArray<Node.Node>,
): ReadonlyArray<Pass.SyncPass<Def, Def>> =>
  front.passes.map(pass => {
    // cast: every pass of a front rewrites a term to a term and cannot fail (`Front`)
    const from = pass as Pass.SyncPass<Node.Node, Node.Node>
    const alone: Front = Pipeline.start(from)
    return Pass.lift({ from, terms, rewrite: definition => through(alone, definition) })
  })

/** `pipeline` followed by each of `front`'s passes, run by `through` over a definition's terms. */
export const thenOver =
  <Def>(
    front: Front,
    through: (front: Front, definition: Def) => Def,
    terms: (definition: Def) => ReadonlyArray<Node.Node>,
  ) =>
  <In, E>(pipeline: Pipeline.SyncPipeline<In, Def, E>): Pipeline.SyncPipeline<In, Def, E> =>
    lifted(front, through, terms).reduce<Pipeline.SyncPipeline<In, Def, E>>(
      (sofar, pass) => sofar.pipe(Pipeline.andThen(pass)),
      pipeline,
    )

/** `front` as a pipeline over `Def`: each of its passes run by `through` over a definition's terms. */
export const over = <Def>(
  front: Front,
  through: (front: Front, definition: Def) => Def,
  terms: (definition: Def) => ReadonlyArray<Node.Node>,
): Pipeline.SyncPipeline<Def, Def> => {
  const [first, ...rest] = lifted(front, through, terms)
  return rest.reduce<Pipeline.SyncPipeline<Def, Def>>(
    (sofar, pass) => sofar.pipe(Pipeline.andThen(pass)),
    Pipeline.start(first!),
  )
}
