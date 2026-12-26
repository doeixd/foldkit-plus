/** What a history says of itself beside its entries, and the seal of one a verification passed. */
import { Effect, Match, Option, Result } from 'effect'
import { hashAny } from './historyEncode.js'
import { resolveRequiredForeign } from './historyRecord.js'
import { snapshotHistory } from './historyReplay.js'
import { containsMutableBuiltin } from './historySnapshot.js'
import {
  brandVerified,
  type AnyMachine,
  type Decoded,
  type HistoryMode,
  type Outcome,
  type Pins,
  type RawCommand,
  type RejectedOutcome,
  type Runner,
  type StatePredicate,
  type TagOf,
  type Verified,
  type WitnessClaim,
} from './historyTypes.js'
import type { Unverified } from './historyVerdict.js'
import { dispatched } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'

/** What a history is held to, whichever way it was made. */
interface HeldTo<M> {
  readonly pins: Option.Option<Pins>
  readonly invariants: ReadonlyArray<StatePredicate<M>>
  readonly claim: Option.Option<WitnessClaim<M>>
}

export const heldTo = <M extends AnyMachine>(history: Decoded<M>): HeldTo<M> => {
  const pinned = (
    pins: Pins,
    claim: Option.Option<WitnessClaim<M>> = Option.none(),
  ): HeldTo<M> => ({ pins: Option.some(pins), invariants: [], claim })
  return Match.valueTags(history, {
    Authored: ({ invariants }): HeldTo<M> => ({
      pins: Option.none(),
      invariants: invariants as ReadonlyArray<StatePredicate<M>>,
      claim: Option.none(),
    }),
    Recorded: ({ pins }) => pinned(pins),
    Generated: ({ pins }) => pinned(pins),
    Witness: ({ pins, claim }) => pinned(pins, Option.some(claim)),
  })
}

/** The arm a raw command is routed to, as the reference runner routes it; none where no arm takes it. */
export const rawArm = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  { message, supplied }: RawCommand,
): Option.Option<Transition<unknown, unknown, unknown, unknown>> => {
  const routed = dispatched(
    machine.transitions,
    message,
    supplied === undefined ? undefined : { supplied },
    arm => mode !== 'client' || isClientArm(arm),
  )
  // cast: an arm of a machine is a transition, whatever its types
  return routed.ok
    ? Option.some(routed.arm as Transition<unknown, unknown, unknown, unknown>)
    : Option.none()
}

/** Every arm a history runs, those its raw commands reach included, each once. */
export const armsRun = <M extends AnyMachine>(
  machine: M,
  history: Decoded<M>,
): ReadonlyArray<TagOf<M>> => {
  const run = new Set<string>()
  for (const entry of history.entries) {
    // What is asked of one, whatever the machine: a match over its own type names no variant.
    const command:
      | { readonly _tag: 'Sent'; readonly arm: string }
      | { readonly _tag: 'Rejected' }
      | RawCommand = entry.command
    Match.valueTags(command, {
      Rejected: () => {},
      Sent: ({ arm }) => void run.add(arm),
      Raw: raw => {
        const reached = rawArm(machine, history.mode, raw)
        // One transition may stand under two tags, and either is run by its definition.
        for (const [tag, arm] of Object.entries(machine.transitions)) {
          if (Option.contains(reached, arm)) run.add(tag)
        }
      },
    })
  }
  // cast: each names an arm of `machine`, or is found missing by who reads it
  return [...run] as ReadonlyArray<TagOf<M>>
}

/** The outcome an entry says its step had; none where it says only what is expected of it. */
export const saidOutcome = <M extends AnyMachine>(
  entry: Decoded<M>['entries'][number],
): Option.Option<Outcome<M> | RejectedOutcome> =>
  'outcome' in entry
    ? Option.some(entry.outcome)
    : Match.valueTags(entry.expect, {
        Exact: ({ outcome }) => Option.some(outcome),
        Admitted: () => Option.none(),
        Refused: () => Option.none(),
      })

/** What a step of this outcome wrote; none where it was refused. */
export const writesOf = <M extends AnyMachine>(
  outcome: Outcome<M> | RejectedOutcome,
): Option.Option<ReadonlyArray<ObservedWrite>> =>
  Match.valueTags(outcome, {
    Admitted: ({ writes }) => Option.some(writes),
    Refused: () => Option.none(),
  })

/** `history` as one that passed, or why it is not one that can be kept. */
export const sealed = <M extends AnyMachine>(
  machine: M,
  history: Decoded<M>,
  arms: ReadonlyArray<TagOf<M>>,
  given: Parameters<typeof resolveRequiredForeign>[2],
  target: Runner['target'],
): Effect.Effect<Result.Result<Verified<M>, Unverified>> => {
  const foreignIdentities = resolveRequiredForeign(machine, arms, given)
  if (Result.isFailure(foreignIdentities)) {
    return Effect.succeed(
      Result.fail({ _tag: 'Unidentified', operations: foreignIdentities.failure }),
    )
  }
  return Effect.map(Effect.result(hashAny(machine, history)), hashed =>
    Result.mapBoth(hashed, {
      onFailure: (refusal): Unverified => ({ _tag: 'Unstorable', refusal }),
      onSuccess: hash =>
        brandVerified<M>(
          { history, hash, target, foreignIdentities: foreignIdentities.success },
          containsMutableBuiltin(history) ? copy => snapshotHistory(copy, machine) : undefined,
        ),
    }),
  )
}
