/**
 * How a journal's segments are made and how a log is read. A segment is
 * frozen data this module made and knows by identity, so a caller can hold one
 * and cannot change it or put its own in one's place.
 */
import { Match, Option, Result } from 'effect'
import type { HistoryMode } from './historyTypes.js'
import { logData, type LogData, type NotLogData } from './journalData.js'
import { make as makeRetention, type RetentionPolicy } from './journalRetention.js'
import {
  JournalLogError,
  type JournalLog,
  type JournalLogReason,
  type JournalSegment,
  type LogOption,
  type SegmentBoundary,
  type SegmentEntry,
  type SegmentPins,
  type StreamId,
  type StreamSnapshot,
} from './journalTypes.js'
import { hasOwn, isArray, isSafeInteger, marks } from './platform.js'

const owned = marks() // state: the segments this module made; each dies with its segment

/** The one way a segment is made: of data, and counted by numbers that can be counted on from. */
const make = (parts: JournalSegment): Result.Result<JournalSegment, NotLogData> =>
  Result.flatMap(logData(parts), data => {
    // cast: `logData` copies the shape it is given
    const segment = data as unknown as JournalSegment
    const past = (at: string) =>
      Result.fail<NotLogData>({ at: [at], what: 'a count past what a number holds' })
    if (!isCount(segment.index)) return past('index')
    if (!isCount(segment.baseRevision) || !isCount(endRevision(segment)))
      return past('baseRevision')
    owned.add(segment)
    return Result.succeed(segment)
  })

const isPinned = (pins: SegmentPins, entry: SegmentEntry): boolean =>
  entry.command._tag !== 'Sent' || hasOwn(pins.arms, entry.command.arm)

/** The first entry whose arm the segment's pins do not name; none where each is named. */
const unpinned = (segment: JournalSegment): Option.Option<number> => {
  const at = segment.entries.findIndex(entry => !isPinned(segment.pins, entry))
  return at === -1 ? Option.none() : Option.some(at)
}

const none: LogOption = { _tag: 'None' }

/** An optional text a log holds, as an `Option`. */
export const fromLog = (held: LogOption): Option.Option<string> =>
  Match.valueTags(held, { None: () => Option.none(), Some: ({ value }) => Option.some(value) })

/** An optional text, as a log holds it. */
export const inLog = (held: Option.Option<string>): LogOption =>
  Option.match(held, {
    onNone: () => none,
    onSome: value => ({ _tag: 'Some', value }),
  })

/** The first segment of a stream. */
export const begin = (parts: {
  readonly mode: HistoryMode
  readonly pins: SegmentPins
  readonly start: LogData
}): Result.Result<JournalSegment, NotLogData> =>
  make({
    index: 0,
    baseRevision: 0,
    boundary: { _tag: 'Initial' },
    previous: none,
    mode: parts.mode,
    pins: parts.pins,
    start: parts.start,
    entries: [],
  })

/** `segment` with one more entry, run by the definitions `pins` names. */
export const extend = (
  segment: JournalSegment,
  entry: SegmentEntry,
  pins: SegmentPins,
): Result.Result<JournalSegment, NotLogData> =>
  make({ ...segment, pins, entries: [...segment.entries, entry] })

/** The segment after `previous`, whose hash is `hash`. */
export const follow = (
  previous: JournalSegment,
  hash: string,
  parts: {
    readonly boundary: SegmentBoundary
    readonly pins: SegmentPins
    readonly start: LogData
    readonly entries: ReadonlyArray<SegmentEntry>
  },
): Result.Result<JournalSegment, NotLogData> =>
  make({
    index: previous.index + 1,
    baseRevision: revisionAfter(previous, parts.boundary),
    boundary: parts.boundary,
    previous: { _tag: 'Some', value: hash },
    mode: previous.mode,
    pins: parts.pins,
    start: parts.start,
    entries: parts.entries,
  })

/** A segment read back from text whose shape was checked. */
export const restore = (parts: JournalSegment): Result.Result<JournalSegment, NotLogData> => {
  const at = unpinned(parts)
  return Option.isSome(at)
    ? Result.fail({ at: ['entries', `${at.value}`], what: 'an arm its pins do not name' })
    : make(parts)
}

/** Whether this process made or restored `segment`. */
export const isOwned = (segment: unknown): segment is JournalSegment =>
  typeof segment === 'object' && segment !== null && owned.has(segment)

/** The stream's revision after `segment`'s last entry. */
export const endRevision = (segment: JournalSegment): number =>
  segment.baseRevision + segment.entries.length

/** The revision a segment that opens with `boundary` after `previous` starts at: an install and a migration are revisions of their own. */
const revisionAfter = (previous: JournalSegment, boundary: SegmentBoundary): number =>
  endRevision(previous) +
  Match.valueTags(boundary, {
    Initial: () => 0,
    Checkpoint: () => 0,
    Installed: () => 1,
    Migration: () => 1,
  })

/** The last segment of a log, which holds at least one. */
export const lastSegment = (log: JournalLog): JournalSegment =>
  log.segments[log.segments.length - 1]!

/** The latest committed revision of a log. */
export const headRevision = (log: JournalLog): number => endRevision(lastSegment(log))

/** The earliest revision a log can still give a state for. */
export const floorRevision = (log: JournalLog): number => log.segments[0]!.baseRevision

/** What is wrong with where a segment stands. */
type PlaceFailure =
  /** An `Initial` segment that is not first, or a first one that is not `Initial`. */
  | 'initial'
  /** An `Initial` segment that names one before it, or another that names none. */
  | 'previous'
  | 'index'
  | 'revision'
  /** The state Schema changed with no migration, or its migration names another. */
  | 'schema'

/**
 * What is wrong with where `segment` stands, after `previous`, or first of the
 * retained ones. It reads places, links and pins, and no state: restoring,
 * reading, verifying and compacting a log all ask it.
 */
export const placeFailures = (
  segment: JournalSegment,
  previous: Option.Option<JournalSegment>,
): ReadonlyArray<PlaceFailure> => {
  const { boundary } = segment
  const out: Array<PlaceFailure> = []
  const expectRevision = (expected: number): void => {
    if (segment.baseRevision !== expected) out.push('revision')
  }
  const expectIndex = (expected: number): void => {
    if (segment.index !== expected) out.push('index')
  }
  const initial = boundary._tag === 'Initial'
  if (initial !== Option.isNone(fromLog(segment.previous))) out.push('previous')
  if (boundary._tag === 'Migration' && boundary.toStateSchema !== segment.pins.stateSchema) {
    out.push('schema')
  }
  if (Option.isNone(previous)) {
    if (initial) {
      expectIndex(0)
      expectRevision(0)
    } else if (segment.index === 0) out.push('initial')
    return out
  }
  const before = previous.value
  expectIndex(before.index + 1)
  if (initial) out.push('initial')
  else expectRevision(revisionAfter(before, boundary))
  const own = () => segment.pins.stateSchema
  const from = Match.valueTags(boundary, {
    Initial: own,
    Checkpoint: own,
    Installed: own,
    Migration: ({ fromStateSchema }) => fromStateSchema,
  })
  if (from !== before.pins.stateSchema) out.push('schema')
  return out
}

/** Whether a count the journal keeps is one it can go on adding to. */
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && isSafeInteger(value) && value >= 0

const placeReason = (failures: ReadonlyArray<PlaceFailure>): JournalLogReason =>
  failures.every(failure => failure === 'schema') ? 'schema-changed' : 'discontinuous'

/** The segments of a log given from outside, each read once: made or restored by this process, at least one, each in its place. */
export const readSegments = (
  stream: string,
  segments: unknown,
): Result.Result<ReadonlyArray<JournalSegment>, JournalLogError> => {
  const refuse = (segmentIndex: number, reason: JournalLogReason) =>
    Result.fail(new JournalLogError({ stream, segmentIndex, reason }))
  if (!isArray(segments)) return refuse(0, 'empty')
  const { length } = segments
  if (!isCount(length) || length === 0) return refuse(0, 'empty')
  const held: Array<JournalSegment> = []
  for (let i = 0; i < length; i++) {
    const segment: unknown = segments[i]
    if (!isOwned(segment)) return refuse(i, 'not-owned')
    const failures = placeFailures(segment, Option.fromUndefinedOr(held[i - 1]))
    if (failures.length > 0) return refuse(segment.index, placeReason(failures))
    held.push(segment)
  }
  return Result.succeed(Object.freeze(held))
}

/**
 * The log in a store's answer for `stream`, each of its fields read once. It
 * holds segments this process made or restored, each in its place.
 */
export const readLog = (
  stream: StreamId,
  snapshot: StreamSnapshot,
): Result.Result<StreamSnapshot, JournalLogError> => {
  const { stream: named, policy, segments, entriesSinceCompact, version } = snapshot
  const refuse = (reason: JournalLogReason) =>
    Result.fail(new JournalLogError({ stream: stream.name, segmentIndex: 0, reason }))
  if (named.name !== stream.name) return refuse('wrong-stream')
  return Result.flatMap(heldLog(stream, { policy, segments, entriesSinceCompact }), log =>
    typeof version === 'string' ? Result.succeed({ ...log, version }) : refuse('no-version'),
  )
}

/** The log of `stream` with these parts, given from outside; a store's answer and a log to be written are held to it alike. */
export const heldLog = (
  stream: StreamId,
  { policy, segments, entriesSinceCompact }: Omit<JournalLog, 'stream'>,
): Result.Result<JournalLog, JournalLogError> => {
  const refuse = (segmentIndex: number, reason: JournalLogReason) =>
    Result.fail(new JournalLogError({ stream: stream.name, segmentIndex, reason }))
  const held = readSegments(stream.name, segments)
  if (Result.isFailure(held)) return Result.fail(held.failure)
  if (!isCount(entriesSinceCompact)) return refuse(0, 'discontinuous')
  let safePolicy: RetentionPolicy
  try {
    safePolicy = makeRetention(policy)
  } catch {
    return refuse(0, 'invalid-policy')
  }
  return Result.succeed({
    stream,
    policy: safePolicy,
    segments: held.success,
    entriesSinceCompact,
  })
}
