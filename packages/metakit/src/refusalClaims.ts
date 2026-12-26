/**
 * Which of a step's refusals break a claim made of it, written once. A
 * refusal alone is no counterexample: a guard that says no is the step doing
 * its work, and a check that could not finish (`Unavailable`, `Unreadable`)
 * decided nothing, so it leaves a claim undecided and never false. The table
 * is keyed by the step's own reasons, so a reason added to `Why` does not
 * compile until each claim says whether it breaks it. It imports types alone.
 */
import type { Why } from './transitionStep.js'

type Reason = Why['_tag']

const broken = {
  /** A step that goes through leaves a value of the state's Schema. */
  TransitionKeepsSchema: {
    Input: false,
    Supplied: false,
    State: false,
    UnknownMessage: false,
    Guard: false,
    GuardRefused: false,
    Evaluation: false,
    Unwritable: false,
    Invalid: true,
    Unreadable: false,
    Unavailable: false,
    Unobservable: false,
  },
  /** A migration whose guard holds gives a value of its target's Schema for every value admitted by its source's. */
  MigrationNeverRefuses: {
    Input: false,
    Supplied: false,
    State: false,
    UnknownMessage: false,
    Guard: false,
    GuardRefused: false,
    Evaluation: true,
    Unwritable: false,
    Invalid: true,
    Unreadable: false,
    Unavailable: false,
    Unobservable: false,
  },
  /** A step begins wherever the contract it refines says it does: its input, supplied values and guard admit all the contract's do. */
  RefinementBegins: {
    Input: true,
    Supplied: true,
    State: false,
    UnknownMessage: false,
    Guard: true,
    GuardRefused: true,
    Evaluation: false,
    Unwritable: false,
    Invalid: false,
    Unreadable: false,
    Unavailable: false,
    Unobservable: false,
  },
} as const satisfies Readonly<Record<string, Readonly<Record<Reason, boolean>>>>

/** A claim made of a step or a migration, which some of its refusals break. */
export type Claim = keyof typeof broken

/** The reasons that break `C`, as the table says. */
type Breaking<C extends Claim> = {
  [R in Reason]: (typeof broken)[C][R] extends true ? R : never
}[Reason]

/** Whether a refusal for `why` breaks `claim`: a step's own reason, a migration's or one off the wire. A reason this version does not know breaks none. */
export const breaksClaim = <C extends Claim, W extends { readonly _tag: Reason }>(
  claim: C,
  why: W,
): why is Extract<W, { readonly _tag: Breaking<C> }> => broken[claim][why._tag] === true
