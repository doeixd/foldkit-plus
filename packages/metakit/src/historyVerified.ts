/** What a history says of itself beside its entries, and the seal of one a verification passed. */
import { Effect, Match, Option } from 'effect'
import { hashAny } from './historyEncode.js'
import { resolveRequiredForeign } from './historyRecord.js'
import { snapshotHistory } from './historyReplay.js'
import { containsMutableBuiltin } from './historySnapshot.js'
import {
  brandVerified,
  type AnyMachine,
  type Decoded,
  type Pins,
  type Runner,
  type StatePredicate,
  type TagOf,
  type Verified,
  type WitnessClaim,
} from './historyTypes.js'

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

/** `history` as one that passed; none where an operation it needs is not identified, or it has no hash. */
export const sealed = <M extends AnyMachine>(
  machine: M,
  history: Decoded<M>,
  arms: ReadonlyArray<TagOf<M>>,
  given: Parameters<typeof resolveRequiredForeign>[2],
  target: Runner['target'],
): Effect.Effect<Option.Option<Verified<M>>> => {
  const foreignIdentities = resolveRequiredForeign(machine, arms, given)
  if (Option.isNone(foreignIdentities)) return Effect.succeed(Option.none())
  return Effect.map(Effect.option(hashAny(machine, history)), hashed =>
    Option.map(hashed, hash =>
      brandVerified<M>(
        { history, hash, target, foreignIdentities: foreignIdentities.value },
        containsMutableBuiltin(history) ? copy => snapshotHistory(copy, machine) : undefined,
      ),
    ),
  )
}
