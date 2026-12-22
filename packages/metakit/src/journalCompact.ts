/**
 * Whether two neighbouring segments agree, and what a compaction may drop:
 * only what the log it keeps was found to follow from.
 */
import { Effect, Match, Option, Result, type Schema } from 'effect'
import type { HistorySchemaError } from './historyTypes.js'
import { logData } from './journalData.js'
import { applyStored, startOf, type StateSchema } from './journalFold.js'
import { admit, headOf, placeText, samePersisted, schemaHash, segmentHash } from './journalHead.js'
import { computeRetentionFloor } from './journalRetention.js'
import { partedPlaces } from './journalSame.js'
import { floorRevision, fromLog, headRevision, isCount } from './journalSegment.js'
import {
  JournalContinuityError,
  type BoundaryFailure,
  type ContinuityReason,
  type JournalFoldError,
  type JournalLog,
  type JournalSegment,
} from './journalTypes.js'
import { every, includes, isArray } from './platform.js'
import { applyObserved } from './transitionObserve.js'

/** Whether `segment` names `previous`, whole, as the segment before it. */
export const linkFailure = (
  previous: JournalSegment,
  segment: JournalSegment,
): Effect.Effect<Option.Option<BoundaryFailure>> =>
  segmentHash(previous).pipe(
    Effect.map(hash => Option.contains(fromLog(segment.previous), hash)),
    Effect.catch(() => Effect.succeed(false)),
    Effect.map(same =>
      same
        ? Option.none()
        : Option.some({ _tag: 'PreviousHashMismatch', segmentIndex: segment.index }),
    ),
  )

/**
 * Whether `segment`, which opened with a checkpoint or an install, starts from
 * the state the one before it ended in, `before`. A migration's start cannot
 * be worked out from the log: nothing here vouches for it.
 */
export const startFailure = <S>(
  schema: StateSchema<S>,
  before: S,
  segment: JournalSegment,
  start: S,
): Effect.Effect<Option.Option<BoundaryFailure>, HistorySchemaError> =>
  Effect.gen(function* () {
    const { index: segmentIndex } = segment
    /** Where the segment starts apart from `expected`, as `mismatch` says it. */
    const heldTo = (
      expected: S,
      mismatch: (places: ReadonlyArray<ReadonlyArray<string>>) => BoundaryFailure,
    ) =>
      Effect.map(samePersisted(schema, expected, start), same => {
        if (Option.isNone(same)) {
          return Option.some<BoundaryFailure>({ _tag: 'Incomparable', segmentIndex })
        }
        return same.value ? Option.none() : Option.some(mismatch(partedPlaces(expected, start)))
      })
    const notWorkedOut = () => Effect.succeed(Option.none<BoundaryFailure>())
    return yield* Match.valueTags(segment.boundary, {
      Initial: notWorkedOut,
      Migration: notWorkedOut,
      Checkpoint: () =>
        heldTo(before, places => ({ _tag: 'CheckpointStateMismatch', segmentIndex, places })),
      Installed: ({ writes }) => {
        const failed = (
          reason: Extract<BoundaryFailure, { readonly _tag: 'InstallMismatch' }>['reason'],
          at: ReadonlyArray<string>,
        ): BoundaryFailure => ({ _tag: 'InstallMismatch', segmentIndex, reason, at })
        const installed = applyStored(schema, before, writes, applyObserved)
        if (Result.isFailure(installed)) {
          const { reason, at } = installed.failure
          const why = reason === 'write-failed' ? reason : 'invalid-write'
          return Effect.succeed(Option.some(failed(why, at)))
        }
        const admitted = admit(schema, installed.success)
        if (Result.isFailure(admitted)) {
          const at = placeText(admitted.failure)
          return Effect.succeed(Option.some(failed('invalid-state', at)))
        }
        return heldTo(admitted.success, places => failed('state-mismatch', places[0] ?? []))
      },
    })
  })

/** What a compaction did. */
export interface Compacted {
  readonly droppedSegments: number
  readonly floorRevision: number
  /** The indexes of the segments that a migration began and whose earlier state is gone. */
  readonly crossedMigrations: ReadonlyArray<number>
}

/** Why a compaction refused; nothing was dropped. */
export type CompactError = JournalContinuityError | HistorySchemaError

/** Options of `Journal.compact`. */
export interface CompactOptions {
  /** The indexes of the segments a migration began that the caller has checked (`Journal.replayAcross`); the floor passes no other. */
  readonly acceptMigrations?: ReadonlyArray<number>
  /** The state Schemas of segments from before a migration. */
  readonly earlier?: ReadonlyArray<Schema.Codec<unknown, unknown, unknown, unknown>>
}

interface Plan {
  readonly compacted: Compacted
  readonly dropBefore: Option.Option<number>
}

/** The segments `given` names, read once: an accessor or a method of the caller's accepts nothing. */
const acceptedOf = (given: ReadonlyArray<number> | undefined): ReadonlyArray<number> => {
  const read = logData(given ?? [])
  if (Result.isFailure(read) || !isArray(read.success) || !every(read.success, isCount)) {
    throw new Error('[metakit/journal] acceptMigrations must be a plain array of segment indexes')
  }
  return read.success
}

/** The position of the first segment to keep: the policy's, moved back before the earliest migration not accepted. */
const keptFrom = (log: JournalLog, accepted: ReadonlyArray<number>): number => {
  const floor = Option.match(computeRetentionFloor(log.segments, headRevision(log), log.policy), {
    onNone: () => 0,
    onSome: ({ droppedSegments }) => droppedSegments,
  })
  const barred = log.segments.findIndex(
    ({ boundary, index }, at) =>
      at > 0 && at <= floor && boundary._tag === 'Migration' && !includes(accepted, index),
  )
  return barred === -1 ? floor : barred - 1
}

/** What compacting `log` drops, each segment dropped having been folded, hashed and compared with the one after it. */
export const planCompaction = <S>(
  log: JournalLog,
  schema: StateSchema<S>,
  options?: CompactOptions,
): Effect.Effect<Plan, CompactError> =>
  Effect.gen(function* () {
    const kept = keptFrom(log, acceptedOf(options?.acceptMigrations))
    if (kept === 0) {
      return {
        compacted: {
          droppedSegments: 0,
          floorRevision: floorRevision(log),
          crossedMigrations: [],
        },
        dropBefore: Option.none(),
      }
    }
    const refuse = (segmentIndex: number, reason: ContinuityReason) =>
      Effect.fail(new JournalContinuityError({ stream: log.stream.name, segmentIndex, reason }))

    const schemas = new Map<string, StateSchema<unknown>>()
    for (const each of [schema, ...(options?.earlier ?? [])]) {
      const hash = yield* Effect.option(schemaHash(each))
      if (Option.isSome(hash)) schemas.set(hash.value, each)
    }
    const schemaOf = (segment: JournalSegment) => {
      const { stateSchema } = segment.pins
      const found = schemas.get(stateSchema)
      return found === undefined
        ? refuse(segment.index, { _tag: 'SchemaMissing', stateSchema })
        : Effect.succeed(found)
    }
    const folded = <A>(state: Effect.Effect<A, JournalFoldError | HistorySchemaError>) =>
      Effect.catchTag(state, 'JournalFoldError', error =>
        refuse(error.segmentIndex, { _tag: 'NotFolded', error }),
      )
    const crossed: Array<number> = []
    for (let at = 0; at < kept; at++) {
      const dropped = log.segments[at]!
      const next = log.segments[at + 1]!
      const own = yield* schemaOf(dropped)
      const before = yield* folded(headOf(dropped, own))
      const unlinked = yield* linkFailure(dropped, next)
      if (Option.isSome(unlinked)) return yield* refuse(next.index, unlinked.value)
      if (next.boundary._tag === 'Migration') {
        // Nothing vouches for this start, but one its Schema refuses would leave no state at all.
        yield* folded(startOf(next, yield* schemaOf(next)))
        crossed.push(next.index)
        continue
      }
      const start = yield* folded(startOf(next, own))
      const parted = yield* startFailure(own, before, next, start)
      if (Option.isSome(parted)) return yield* refuse(next.index, parted.value)
    }
    const first = log.segments[kept]!
    return {
      compacted: {
        droppedSegments: kept,
        floorRevision: first.baseRevision,
        crossedMigrations: crossed,
      },
      dropBefore: Option.some(first.index),
    }
  })
