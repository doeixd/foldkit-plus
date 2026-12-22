/**
 * Declarative, serializable retention policies and floor calculation for
 * MetaKit history journals.
 */
import { Option, Schema } from 'effect'
import { isEffectOption } from './effectValue.js'
import type { JournalSegment } from './journalTypes.js'

/** Serializable Schema for a journal stream's retention policy. */
export const RetentionPolicySchema = Schema.Struct({
  /** Minimum trailing entries kept across compactions. `None` keeps all history. */
  maxEntries: Schema.Option(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Automatically cut a new checkpointed `Recorded<M>` segment every N appended entries. */
  checkpointEvery: Schema.Option(Schema.Int.check(Schema.isGreaterThan(0))),
  /** Whether refused and step-1 rejected entries are retained in the segment (default: true). */
  keepRefused: Schema.Boolean,
  /** Run compaction automatically every N appended entries (bounds unbounded live feeds). */
  compactEvery: Schema.Option(Schema.Int.check(Schema.isGreaterThan(0))),
  /**
   * When true, `Journal.append` cuts a checkpoint segment whenever its typed
   * `collapseOnExit(before, after)` predicate returns true.
   */
  collapseStreamsOnExit: Schema.Boolean,
})

/** Retention policy value governing checkpointing and compaction. */
export type RetentionPolicy = typeof RetentionPolicySchema.Type

/** Typed state-transition predicate for `collapseStreamsOnExit`. */
export type CollapseOnExitPredicate<S> = (before: S, after: S) => boolean

/** Default retention policy keeping all segments and refused entries without auto-checkpointing. */
export const keepAll: RetentionPolicy = Object.freeze({
  maxEntries: Option.none(),
  checkpointEvery: Option.none(),
  keepRefused: true,
  compactEvery: Option.none(),
  collapseStreamsOnExit: false,
})

/** `value` read once, as an `Option` nothing can change: Effect's own `Some` can be written to. */
const countOption = (
  field: string,
  value: Option.Option<number> | undefined,
  min: number,
): Option.Option<number> => {
  if (value === undefined) return Option.none()
  if (!isEffectOption(value)) {
    throw new Error(`[metakit/journal] retention.${field} must be an Option`)
  }
  if (Option.isNone(value)) return Option.none()
  const n = value.value
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min) {
    throw new Error(`[metakit/journal] retention.${field} must be a safe integer >= ${min}`)
  }
  return Object.freeze(Option.some(n))
}

const flag = (field: string, value: boolean | undefined, otherwise: boolean): boolean => {
  if (value === undefined) return otherwise
  if (typeof value !== 'boolean') {
    throw new Error(`[metakit/journal] retention.${field} must be a boolean`)
  }
  return value
}

/** Construct a validated `RetentionPolicy`, filling unspecified fields from `keepAll`. */
export const make = (partial?: Partial<RetentionPolicy>): RetentionPolicy =>
  partial === undefined
    ? keepAll
    : Object.freeze({
        maxEntries: countOption('maxEntries', partial.maxEntries, 0),
        checkpointEvery: countOption('checkpointEvery', partial.checkpointEvery, 1),
        keepRefused: flag('keepRefused', partial.keepRefused, keepAll.keepRefused),
        compactEvery: countOption('compactEvery', partial.compactEvery, 1),
        collapseStreamsOnExit: flag(
          'collapseStreamsOnExit',
          partial.collapseStreamsOnExit,
          keepAll.collapseStreamsOnExit,
        ),
      })

/** Whether an append step should cut a checkpoint segment under `policy`. */
export const shouldCheckpointOnAppend = <S>(
  policy: RetentionPolicy,
  headEntryCount: number,
  before: S,
  after: S,
  collapseOnExit?: CollapseOnExitPredicate<S>,
): boolean => {
  if (Option.exists(policy.checkpointEvery, k => headEntryCount >= k)) return true
  if (policy.collapseStreamsOnExit && collapseOnExit !== undefined) {
    return collapseOnExit(before, after) === true
  }
  return false
}

/** Result of computing which leading segments may be dropped during compaction. */
export interface RetentionFloor {
  readonly floorSegmentIndex: number
  readonly floorRevision: number
  readonly droppedSegments: number
}

/**
 * Compute the latest segment that preserves every revision in
 * `[max(0, headRevision - maxEntries), headRevision]`. Returns `None` when
 * retention is unbounded or no leading segments can be dropped.
 */
export const computeRetentionFloor = (
  segments: ReadonlyArray<Pick<JournalSegment, 'index' | 'baseRevision'>>,
  headRevision: number,
  policy: RetentionPolicy,
): Option.Option<RetentionFloor> => {
  if (Option.isNone(policy.maxEntries) || segments.length <= 1) return Option.none()
  const targetFloor = Math.max(0, headRevision - policy.maxEntries.value)
  let chosenPos = 0
  for (let i = 0; i < segments.length; i++) {
    if (segments[i]!.baseRevision <= targetFloor) {
      chosenPos = i
    } else {
      break
    }
  }
  if (chosenPos === 0) return Option.none()
  const chosen = segments[chosenPos]!
  return Option.some({
    floorSegmentIndex: chosen.index,
    floorRevision: chosen.baseRevision,
    droppedSegments: chosenPos,
  })
}
