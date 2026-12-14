/**
 * Replaying (`History.replay`) and slicing (`History.cut`) run-produced
 * histories without running any rule.
 *
 * Both accept only `Recorded<M>` and `Generated<M>` constructed in-process:
 * `Decoded<M>`, `Authored<M>`, `Witness<M>`, `Verified<M>`, and plain object
 * literals are compile errors.
 */
import { Option, Result } from 'effect'
import { applyObserved } from './transitionObserve.js'
import {
  brandHistory,
  isBrandedHistory,
  ReplayError,
  type AnyMachine,
  type Generated,
  type Recorded,
  type Replayable,
  type StateOf,
} from './historyTypes.js'
import { stopStringPathAtRedacted } from './historyWire.js'

const replayPrefix = <M extends AnyMachine>(
  machine: M,
  history: Replayable<M>,
  count: number,
): Result.Result<StateOf<M>, ReplayError> => {
  if (!isBrandedHistory(history)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (history._tag === 'Recorded' && Option.isSome(history.previous)) {
    return Result.fail(new ReplayError({ reason: 'has-previous', at: [] }))
  }
  let current: StateOf<M> = history.start
  const stateAst = machine.stateSchema.ast
  for (let i = 0; i < count; i++) {
    const entry = history.entries[i]!
    if (entry.command._tag === 'Rejected' || entry.outcome._tag === 'Refused') continue
    const { writes } = entry.outcome
    if (writes.length === 0) continue
    try {
      current = applyObserved(current, writes, { schema: machine.stateSchema })
    } catch {
      const firstPath = writes[0]?.path ?? []
      return Result.fail(
        new ReplayError({
          reason: 'write-failed',
          entry: i,
          at: stopStringPathAtRedacted(stateAst, firstPath),
        }),
      )
    }
  }
  return Result.succeed(current)
}

/**
 * Rebuild the state of `machine` by folding every admitted entry's observed
 * writes onto `history.start`, without running any transition rule.
 *
 * Accepts only an in-process `Recorded<M>` (with `previous: Option.none()`)
 * or `Generated<M>` history. Returns a typed `ReplayError` (with places
 * stopped at redacted ancestors) if a write does not fit.
 */
export const replay = <M extends AnyMachine>(
  machine: M,
  history: Replayable<M>,
): Result.Result<StateOf<M>, ReplayError> => replayPrefix(machine, history, history.entries.length)

/**
 * Return the suffix of `history` after its first `n` entries, starting at the
 * state `replay` reaches after entry `n - 1`. Fails with `ReplayError` if `n`
 * is negative, non-integer, or past the end.
 */
export const cut = <M extends AnyMachine, H extends Replayable<M>>(
  machine: M,
  history: H,
  n: number,
): Result.Result<H, ReplayError> => {
  if (!isBrandedHistory(history)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (history._tag !== 'Recorded' && history._tag !== 'Generated') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  if (!Number.isInteger(n) || n < 0 || n > history.entries.length) {
    return Result.fail(new ReplayError({ reason: 'out-of-range', at: [] }))
  }
  return Result.map(replayPrefix(machine, history, n), nextStart => {
    if (history._tag === 'Recorded') {
      const next: Recorded<M> = brandHistory({
        _tag: 'Recorded' as const,
        format: history.format,
        mode: history.mode,
        pins: history.pins,
        previous: Option.none(),
        start: nextStart,
        entries: history.entries.slice(n),
      })
      return next as H
    }
    const next: Generated<M> = brandHistory({
      _tag: 'Generated' as const,
      format: history.format,
      mode: history.mode,
      pins: history.pins,
      seed: history.seed,
      bounds: history.bounds,
      assumptions: history.assumptions,
      start: nextStart,
      entries: history.entries.slice(n),
    })
    return next as H
  })
}
