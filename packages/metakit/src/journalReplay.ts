/**
 * Evaluator-free journal replay (`Journal.replay`).
 *
 * Rebuilds state at any retained revision by folding observed writes from the
 * latest checkpoint/boundary segment without loading expression evaluators,
 * transition steps, or `build.ts`, while verifying in-process branding and
 * normalizing persisted redacted markers to Schema-valid absent values.
 */
import { Effect, Option } from 'effect'
import type { Schema } from 'effect'
import { isBrandedHistory, ReplayError } from './historyTypes.js'
import {
  normalizeRedactedByPlan,
  redactedPlanOf,
  type RedactedPlan,
} from './journalRedactNormalize.js'
import { JournalStore } from './journalStore.js'
import {
  JournalNotFoundError,
  JournalStoreError,
  RevisionCompactedError,
  RevisionOutOfRangeError,
  type JournalSegment,
  type StreamId,
} from './journalTypes.js'
import { applyObserved, type ObservedPlan } from './loweredObserved.js'
import { holdInterp, observedPlanOf } from './transitionObservePlan.js'

/** Required replay schema or pre-computed cold-page plans (never silent unnormalized `S`). */
export type ReplayOptions<S> =
  | {
      readonly upTo?: number | undefined
      readonly schema: Schema.Codec<S, unknown, unknown, unknown>
    }
  | {
      readonly upTo?: number | undefined
      readonly plan: ObservedPlan | undefined
      readonly redactedPlan: Option.Option<RedactedPlan>
    }

/** Result of `Journal.replay`. */
export interface ReplayResult<S> {
  readonly revision: number
  readonly state: S
}

const selectSegment = (
  segments: ReadonlyArray<JournalSegment>,
  target: number,
): JournalSegment | undefined => {
  let chosen: JournalSegment | undefined
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!
    if (seg.baseRevision <= target) {
      chosen = seg
    }
  }
  return chosen
}

/**
 * Rebuild stream state at `options.upTo` (defaulting to `headRevision`) using
 * only observed writes and redaction normalization — zero transition code runs.
 */
export const replay = <S>(
  stream: StreamId,
  options: ReplayOptions<S>,
): Effect.Effect<
  ReplayResult<S>,
  | JournalNotFoundError
  | RevisionCompactedError
  | RevisionOutOfRangeError
  | ReplayError
  | JournalStoreError,
  JournalStore
> =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const snapshot = yield* store.read(stream)
    const target = options.upTo ?? snapshot.headRevision

    if (!Number.isInteger(target) || target < 0 || target > snapshot.headRevision) {
      return yield* Effect.fail(
        new RevisionOutOfRangeError({
          stream: stream.name,
          requested: target,
          headRevision: snapshot.headRevision,
        }),
      )
    }

    if (target < snapshot.floorRevision) {
      return yield* Effect.fail(
        new RevisionCompactedError({
          stream: stream.name,
          requested: target,
          floor: snapshot.floorRevision,
        }),
      )
    }

    const segment = selectSegment(snapshot.segments, target)
    if (segment === undefined) {
      return yield* Effect.fail(
        new RevisionOutOfRangeError({
          stream: stream.name,
          requested: target,
          headRevision: snapshot.headRevision,
        }),
      )
    }

    if (!isBrandedHistory(segment.recorded)) {
      return yield* Effect.fail(new ReplayError({ reason: 'unbranded', at: [] }))
    }

    if (segment.recorded._tag !== 'Recorded') {
      return yield* Effect.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
    }

    const entryCount = target - segment.baseRevision
    if (entryCount > segment.recorded.entries.length) {
      return yield* Effect.fail(new ReplayError({ reason: 'out-of-range', at: [] }))
    }

    const plan: ObservedPlan | undefined =
      'schema' in options ? observedPlanOf(options.schema) : options.plan
    const rPlan: Option.Option<RedactedPlan> =
      'schema' in options ? redactedPlanOf(options.schema) : options.redactedPlan

    let current: unknown =
      plan === undefined
        ? segment.recorded.start
        : applyObserved(segment.recorded.start, [], { plan })

    for (let i = 0; i < entryCount; i++) {
      const entry = segment.recorded.entries[i]!
      if (entry.command._tag === 'Rejected') continue
      if (entry.outcome._tag === 'Refused') continue
      const { writes } = entry.outcome
      if (writes.length === 0) continue
      try {
        current = applyObserved(current, writes, { plan })
      } catch {
        return yield* Effect.fail(
          new ReplayError({
            reason: 'write-failed',
            entry: i,
            at: [],
          }),
        )
      }
    }

    if (plan !== undefined) {
      current = holdInterp(current, plan)
    }

    const state = normalizeRedactedByPlan(current as S, rPlan)
    return { revision: target, state }
  })
