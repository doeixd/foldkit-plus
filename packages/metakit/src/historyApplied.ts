/** The state a history's writes make, with no rule run: what a replay and a verifier fold. */
import { Option, Result, type Schema } from 'effect'
import { encodeWriteWire } from './historyEntryEncode.js'
import {
  type AnyMachine,
  isBrandedHistory,
  ReplayError,
  type Replayable,
  type StateOf,
} from './historyTypes.js'
import { decodeAppliedWrite } from './historyValueCodec.js'
import { stopStringPathAtRedacted } from './historyWire.js'
import { holdsStandIn } from './redactedStandIn.js'
import { applyObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/**
 * `state` with the writes of an entry applied. A secret whose content they do not hold is
 * absent there, as where the history was written as a text and read back. It throws on a write that does not fit.
 */
export const applyRecorded = <S>(
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  state: S,
  writes: ReadonlyArray<ObservedWrite>,
): S => {
  const absent = holdsStandIn(writes)
    ? writes.map(write =>
        Result.getOrThrow(
          decodeAppliedWrite(
            schema.ast,
            // cast: an encoded write has the shape of a write
            encodeWriteWire(schema.ast, write) as unknown as ObservedWrite,
          ),
        ),
      )
    : writes
  return applyObserved(state, absent, { schema })
}

/** Why `history` is not replayed, which only one made in this process by an origin of `origins` is. */
export const notReplayed = (
  history: { readonly _tag: string },
  origins: ReadonlyArray<string>,
): Option.Option<ReplayError> => {
  if (!isBrandedHistory(history)) {
    return Option.some(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  return origins.includes(history._tag)
    ? Option.none()
    : Option.some(new ReplayError({ reason: 'invalid-origin', at: [] }))
}

/** `start` after `entries`, each entry's writes put in it by `apply`, which throws on one that does not fit. */
export const foldEntries = <M extends AnyMachine>(
  machine: M,
  start: StateOf<M>,
  entries: Replayable<M>['entries'],
  apply: typeof applyRecorded,
): Result.Result<StateOf<M>, ReplayError> => {
  let current = start
  for (const [i, { command, outcome }] of entries.entries()) {
    if (command._tag === 'Rejected' || outcome._tag === 'Refused') continue
    const { writes } = outcome
    if (writes.length === 0) continue
    try {
      current = apply(machine.stateSchema, current, writes)
    } catch {
      return Result.fail(
        new ReplayError({
          reason: 'write-failed',
          entry: i,
          at: stopStringPathAtRedacted(machine.stateSchema.ast, writes[0]?.path ?? []),
        }),
      )
    }
  }
  return Result.succeed(current)
}
