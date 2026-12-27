/** What `History.verify` answers: the identity, the run, and each place the two differ. */
import { Option, Result } from 'effect'
import type { Digest, Unhashable } from './hash.js'
import type { RunFailed } from './historyFault.js'
import type { HistoryEncodeError, HistorySchemaError, Verified } from './historyTypes.js'
import type { ForeignFault } from './implementationTable.js'
import type { WhyPattern, WhyWire } from './historyWire.js'

/** Outcome counts recorded during `verify`. */
export interface Reached {
  readonly admitted: number
  readonly refused: Readonly<Record<string, number>>
}

/** Skipped entry counts during `verify`. */
export interface Skipped {
  readonly rejected: number
  readonly redacted: number
  readonly tainted: number
}

/**
 * What a `Partial` run did not compare, and why: a step whose command was not
 * understood (`rejected`), that was given a secret (`redacted`), or that reads
 * what an earlier one left unknown (`tainted`, a predicate too), so none of it;
 * or only the content of a secret it wrote (`withheld`), which the
 * history does not hold, while all else in that step agreed.
 */
export interface PassedOver {
  readonly entry: 'start' | number
  readonly because: 'rejected' | 'redacted' | 'tainted' | 'withheld'
}

/** How many of a run were passed over for each reason. */
export const skippedOf = (passedOver: ReadonlyArray<PassedOver>): Skipped => {
  const count = (...reasons: ReadonlyArray<PassedOver['because']>) =>
    passedOver.filter(({ because }) => reasons.includes(because)).length
  return {
    rejected: count('rejected'),
    redacted: count('redacted', 'withheld'),
    tainted: count('tainted'),
  }
}

/** One differing field reported by `verify`. */
export type Difference =
  | {
      readonly _tag: 'OutcomeKind'
      readonly expected: 'Admitted' | 'Refused'
      readonly actual: 'Admitted' | 'Refused'
    }
  | { readonly _tag: 'State'; readonly place: ReadonlyArray<string> }
  | { readonly _tag: 'Emitted'; readonly index: number }
  | { readonly _tag: 'Refusal'; readonly expected: WhyWire | WhyPattern; readonly actual: WhyWire }
  | { readonly _tag: 'Predicate'; readonly index: number }
  | { readonly _tag: 'Invariant'; readonly index: number }
  | { readonly _tag: 'WitnessClaim'; readonly claim: string }

/** Identity comparison between a history's pins and the running machine. */
export type VerificationIdentity =
  | { readonly _tag: 'Pinned' }
  | {
      readonly _tag: 'Drifted'
      readonly state: Option.Option<{
        readonly pinned: Digest<'schema'>
        /** None where the running state Schema has no hash. */
        readonly running: Option.Option<Digest<'schema'>>
        /** What in it has no identity, and at which field; none where it has a hash, or none for another reason. */
        readonly unidentified: Option.Option<string>
      }>
      readonly arms: ReadonlyArray<{
        readonly tag: string
        readonly pinned: Option.Option<Digest<'transition'>>
        readonly running: Option.Option<Digest<'transition'>>
      }>
      readonly foreign: ReadonlyArray<{
        readonly id: string
        readonly pinned: Option.Option<string>
        readonly running: Option.Option<string>
      }>
    }
  /**
   * Neither the history nor the running machine names a hash for these, so
   * nothing says whether they changed: an arm with code of the caller's own, a
   * foreign operation given no identity (`foreignLayer`, `finish`).
   */
  | {
      readonly _tag: 'Unknown'
      readonly arms: ReadonlyArray<string>
      readonly foreign: ReadonlyArray<string>
    }
  | { readonly _tag: 'Unpinned' }

/** Execution result of `verify`. */
export type VerificationRun =
  | {
      readonly _tag: 'Agreed'
      readonly fidelity: 'full' | 'state-only'
      readonly compared: number
      readonly reached: Reached
    }
  | {
      readonly _tag: 'Partial'
      readonly fidelity: 'full' | 'state-only'
      readonly compared: number
      /** `redacted` counts the `withheld` too. */
      readonly skipped: Skipped
      readonly passedOver: ReadonlyArray<PassedOver>
      readonly reached: Reached
    }
  | {
      readonly _tag: 'Differs'
      readonly entry: 'start' | number
      readonly fields: ReadonlyArray<Difference>
    }
  /**
   * The step answered a value of a kind no comparison can look into (bytes, a
   * pattern, an object of a caller's own), so nothing is said of whether it is
   * the one the history holds. The unaltered history answers the same. Give
   * the step's operation a result of a kind a history can hold. The state is
   * also unread at its root where the entry's writes do not fit what is known of
   * it, after a step whose own writes the history does not say.
   */
  | {
      readonly _tag: 'Incomparable'
      readonly entry: number
      readonly fields: ReadonlyArray<Extract<Difference, { readonly _tag: 'State' | 'Emitted' }>>
    }
  /**
   * The history holds an entry as an earlier version wrote it, so nothing is
   * said of whether the step gives it still: an emitted record spelled as one
   * was before `metakit-history@3` and `metakit-journal@4`, or an admitted null
   * at an Option of a value that may be absent, which the step now refuses by
   * name. `detail` names the entry and says what to do.
   */
  | {
      readonly _tag: 'SpelledOtherwise'
      readonly entry: number
      readonly arm: Option.Option<string>
      readonly detail: string
    }
  | {
      readonly _tag: 'Unsupported'
      readonly refusal: { readonly kind: string; readonly id: string }
    }
  | {
      readonly _tag: 'Missing'
      readonly arm: string
      readonly hash: Option.Option<Digest<'transition'>>
    }
  /** The runner says it was made from other definitions of these arms than the machine's, or does not say. */
  | { readonly _tag: 'OtherDefinitions'; readonly arms: ReadonlyArray<string> }
  | {
      readonly _tag: 'Exceeded'
      readonly budget: 'steps' | 'evaluations'
      readonly entry: number
      /** The limit that ran out. */
      readonly limit: number
      /** True when the caller gave no budget and `DEFAULT_BUDGET` was used. */
      readonly defaulted: boolean
    }
  | {
      readonly _tag: 'Failed'
      readonly entry: number
      readonly reason: RunFailed['reason']
      /** What an implementation did, where the reason is `implementation`. */
      readonly faults?: ReadonlyArray<ForeignFault>
    }

/**
 * Why a verification gives no `Verified` history. A run that passed can still
 * have one: `History.author` and `History.verify` test any machine, and a
 * history that `History.encode` refuses is `Unstorable`, for the reason it gives.
 */
export type Unverified =
  | { readonly _tag: 'NotPassed' }
  /** These foreign operations were given no identity, so nothing says which ones ran. */
  | { readonly _tag: 'Unidentified'; readonly operations: ReadonlyArray<string> }
  | {
      readonly _tag: 'Unstorable'
      readonly refusal: HistorySchemaError | HistoryEncodeError | Unhashable
    }

/** Result of `History.verify`. */
export interface Verification<M> {
  readonly identity: VerificationIdentity
  readonly run: VerificationRun
  readonly verified: Result.Result<Verified<M>, Unverified>
}

/** The identity of a verification that ended before any definition was compared. */
export const emptyDrifted: VerificationIdentity = {
  _tag: 'Drifted',
  state: Option.none(),
  arms: [],
  foreign: [],
}

/** A verification whose `run` did not pass, which gives no `Verified` history. */
export const notRun = <M>(
  identity: VerificationIdentity,
  run: VerificationRun,
): Verification<M> => ({
  identity,
  run,
  verified: Result.fail({ _tag: 'NotPassed' }),
})
