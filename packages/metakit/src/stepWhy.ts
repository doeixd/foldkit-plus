/**
 * Why a step could not run: each reason and what it carries, written once for
 * the reference step and for a lowered one, whose refusals of an expression
 * are classes of their own. Nothing here loads Effect, so a page that runs a
 * lowered step carries only `underRow`.
 */
import type { Data } from 'effect'
import { concat } from './platform.js'
import type { Segment } from './storedPath.js'
import type { CheckingStage } from './writeStepOrder.js'

/**
 * What made a place owe the check that failed there: the first listed write
 * that reaches it (`target` as the transition lists it), or, where no write
 * does, the selection of the Schema's place.
 */
export type Origin = Data.TaggedEnum<{
  Write: { readonly target: ReadonlyArray<string> }
  Selection: { readonly place: ReadonlyArray<Segment> }
}>

export type WhyOf<Refusal> = Data.TaggedEnum<{
  Input: {}
  Supplied: {}
  /** The state the step was given is not a value of a Schema the step keeps, at the stored place `at`: the caller's fault, never the transition's. */
  State: { readonly at: ReadonlyArray<Segment> }
  UnknownMessage: { readonly tag: string }
  Guard: { readonly answer: false | null }
  GuardRefused: { readonly refusal: Refusal }
  Evaluation: { readonly refusal: Refusal }
  Unwritable: { readonly target: ReadonlyArray<string>; readonly detail: string }
  /** The next state is not a value of a Schema the step keeps, at the stored place `at`. */
  Invalid: { readonly origin: Origin; readonly at: ReadonlyArray<Segment> }
  /** The value a stage checks holds, at `at`, `kind`: a value no copy can rebuild (a function, an `Error`, an instance of a class its Schema does not declare), which a state never holds. */
  Unreadable: {
    readonly stage: CheckingStage
    readonly at: ReadonlyArray<Segment>
    readonly kind: string
  }
  /** A check the stage runs could not finish synchronously; `at` is the place it ran at (the root for `Input` and `Supplied`). */
  Unavailable: { readonly stage: CheckingStage; readonly at: ReadonlyArray<Segment> }
  /** An observed step wrote a value at `at` an observed write cannot carry exactly (`Machine.stepObserved`). */
  Unobservable: { readonly at: ReadonlyArray<Segment> }
}>

/**
 * `why`, a refusal of a row's own checks, as the step that wrote the row gives
 * it: each place under the row's `place`, and a failed check owed to the write
 * to `target`.
 */
export const underRow = <Why extends WhyOf<unknown>>(
  why: Why,
  place: ReadonlyArray<Segment>,
  target: ReadonlyArray<string>,
): Why => {
  switch (why._tag) {
    case 'Invalid':
      return { ...why, origin: { _tag: 'Write', target }, at: concat(place, why.at) }
    case 'State':
    case 'Unreadable':
    case 'Unavailable':
    case 'Unobservable':
      return { ...why, at: concat(place, why.at) }
    case 'Input':
    case 'Supplied':
    case 'UnknownMessage':
    case 'Guard':
    case 'GuardRefused':
    case 'Evaluation':
    case 'Unwritable':
      return why
  }
}
