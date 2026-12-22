/**
 * Evaluator-free journal replay (`Journal.replay`): the state a stream had at
 * any retained revision, from the log alone. It loads no expression
 * evaluator, no transition step and no `build.ts`.
 */
import { Effect } from 'effect'
import type { Schema } from 'effect'
import type { HistorySchemaError } from './historyTypes.js'
import { foldSegment, type Applier } from './journalFold.js'
import { floorRevision, headRevision } from './journalSegment.js'
import { JournalStore, readStream } from './journalStore.js'
import { ownStream } from './journalTake.js'
import {
  RevisionCompactedError,
  RevisionOutOfRangeError,
  numberOf,
  type JournalFoldError,
  type JournalLogError,
  type JournalNotFoundError,
  type JournalSegment,
  type JournalStoreError,
  type StreamId,
} from './journalTypes.js'
import { applyObserved } from './loweredObserved.js'
import { holdInterp } from './transitionObservePlan.js'

/** Options of `Journal.replay`. */
export interface ReplayOptions<S> {
  /** The revision to give the state of; the head's where it is left out. */
  readonly upTo?: number | undefined
  /** The state Schema the segment holding that revision was written under. */
  readonly schema: Schema.Codec<S, unknown, unknown, unknown>
}

/** Result of `Journal.replay`. */
export interface ReplayResult<S> {
  readonly revision: number
  readonly state: S
}

/** The lowered applier, whose tables are then held as the interpreter holds them. */
const apply: Applier = (state, writes, { plan }) => {
  const applied = applyObserved(state, writes, { plan })
  // cast: holding a state changes how its lists are kept, not what it is
  return plan === undefined ? applied : (holdInterp(applied, plan) as typeof state)
}

/**
 * The stream's state at `options.upTo`, every secret absent. It is an
 * observation: no invariant of the machine is checked and no transition runs.
 */
export const replay = <S>(
  stream: StreamId,
  options: ReplayOptions<S>,
): Effect.Effect<
  ReplayResult<S>,
  | JournalNotFoundError
  | JournalStoreError
  | JournalLogError
  | JournalFoldError
  | HistorySchemaError
  | RevisionCompactedError
  | RevisionOutOfRangeError,
  JournalStore
> =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const log = yield* readStream(store, ownStream(stream))
    const head = headRevision(log)
    const target = numberOf('upTo', options.upTo) ?? head
    if (!Number.isInteger(target) || target < 0 || target > head) {
      return yield* new RevisionOutOfRangeError({
        stream: log.stream.name,
        requested: target,
        headRevision: head,
      })
    }
    const floor = floorRevision(log)
    if (target < floor) {
      return yield* new RevisionCompactedError({
        stream: log.stream.name,
        requested: target,
        floor,
      })
    }
    // The last segment that had begun: the first retained one begins at the floor, so there is one.
    let segment: JournalSegment = log.segments[0]!
    for (const each of log.segments) if (each.baseRevision <= target) segment = each
    const count = target - segment.baseRevision
    return { revision: target, state: yield* foldSegment(segment, options.schema, apply, count) }
  })
