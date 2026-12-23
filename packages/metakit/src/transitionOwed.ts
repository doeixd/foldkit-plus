/**
 * What a transition owes beyond its live Schemas. One loaded from a
 * definition and assembled beside Schemas keeps the definition's recorded
 * checks, what its writes must find and how they store a `null`, wherever the
 * Schemas do not say the same (`assemble` drops a part they do say). A reader
 * of the Schemas alone asks here first, and refuses by this name what it
 * cannot follow.
 *
 * Which parts it asks for follows what it says. One that states the checks
 * themselves, or that a step refuses nothing it says is admitted, asks for all
 * three. `Abstract`, `Pairs` and `Sql.toUpdate` ask for the state's alone.
 * The first two speak of every input the live Schemas admit, which holds every
 * one the recorded checks also admit; a step refused for its input is refused
 * in either order and leaves no state. The third is given one input, and
 * admits it by both before it prints.
 */
import { Option } from 'effect'
import type { Keeps } from './transitionShape.js'
import type { Authentic } from './made.js'

/** The parts of a transition whose checks may be recorded. */
type OwedPart = keyof Keeps['recorded']

/** Why a reader of Schemas alone does not answer for a transition that owes more in `part`. */
export const owedReason = (part: OwedPart): string =>
  `the transition carries recorded ${part} admission beyond its live ${part} Schema: assemble the loaded definition beside the Schemas it was written from, or write it again from the Schemas it has now with Artifact.encodeLoadable`

/** The first of `parts` in which `transition` owes more than its live Schemas say. */
export const owedBeyond = (
  transition: Authentic<{ readonly keeps: Pick<Keeps, 'recorded'> }>,
  parts: ReadonlyArray<OwedPart>,
): Option.Option<OwedPart> =>
  Option.fromUndefinedOr(
    parts.find(part => Option.isSome<unknown>(transition.keeps.recorded[part])),
  )
