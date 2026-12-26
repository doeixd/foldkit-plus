/**
 * Which values are transitions this copy of MetaKit built. One is frozen and
 * recorded as it is built, with the obligations it carries, and every reader that runs one or
 * takes its obligations asks for the record, so none is ever run whose
 * checks, guard or writes are not the ones it was built with: a spread, a
 * proxy or an object with its prototype is no transition. A leaf, so the page
 * that steps holds no builder.
 */
import { openCopy } from './copiedWith.js'
import { authentic, isAuthentic, made, type Authentic } from './made.js'
import { descriptorOf, ownKeys } from './platform.js'
import type { Transition } from './transitionShape.js'

/** What a refusal of a transition, or of a part of one, says of where it must come from. */
export const FORGED =
  'must come from a Transition or transform of this copy of MetaKit. Rebuild a changed copy with Transition.assemble; if you changed nothing, load every entry from one version of @doeixd/metakit'

/**
 * Whether `u` is a `Transition` MetaKit built (through `Transition.make`,
 * `assemble` or `Interpreter.load`; a machine's arm is a copy of one), not a
 * value of the same shape such as a transition bundle, whose `_tag` is also
 * `'Transition'`, nor a copy a caller made of one.
 */
export const isTransition = (
  u: unknown,
): u is Transition<unknown, unknown, unknown, unknown, unknown> => isAuthentic('transition', u)

/**
 * `transition`, refused where MetaKit did not build it. What reads a
 * transition takes the type this gives, so a published function that takes one
 * and does not ask here does not compile.
 */
export const ownTransition = <T extends object>(transition: T): Authentic<T> =>
  authentic('transition', transition, `[metakit] Transition: untrusted or forged; it ${FORGED}`)

type Part = Exclude<keyof Transition<never, never>, 'pipe' | '_emit' | '_supplied'>

/** Every part of a transition: what a copy of one may not change. */
const PARTS: Readonly<Record<Part, true>> = {
  _tag: true,
  stateSchema: true,
  inputSchema: true,
  suppliedSchema: true,
  carried: true,
  accepts: true,
  keeps: true,
  when: true,
  writes: true,
  emits: true,
  ensures: true,
}

/** What MetaKit notes beside a transition's parts: never one of the parts. */
type Note<T> = { readonly [K in Part]?: never } & T

/**
 * `copy`, a copy of `transition`, recorded as one and frozen, refused
 * where a part of it is not `transition`'s own. The copy is asked and not what
 * went into it, so a note that reads otherwise the second time names no part either.
 */
const madeLike = <T extends object>(transition: object, copy: T): T => {
  const own = ownTransition<{ readonly [K in Part]?: unknown }>(transition)
  // cast: `PARTS` has the parts and nothing else
  const parts = ownKeys(PARTS) as ReadonlyArray<Part>
  for (let at = 0; at < parts.length; at++)
    if (descriptorOf(copy, parts[at]!)?.value !== own[parts[at]!])
      throw new Error(
        `[metakit] Transition: "${parts[at]}" is a part, and no note beside them; it ${FORGED}`,
      )
  return made('transition', copy)
}

/** `transition` with what `arm` holds beside its parts, a carried reader too; every part is `transition`'s. */
export const notedAs = <T extends object>(transition: T, arm: object): T =>
  madeLike(transition, openCopy(arm, transition))

/** A frozen copy of `transition` with `note` beside its parts. */
export const noted = <T extends object, N extends object>(transition: T, note: Note<N>): T & N =>
  madeLike(transition, openCopy(transition, note))
