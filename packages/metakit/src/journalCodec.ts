/**
 * A journal's log as text (`metakit-journal@3`). A segment is written as it is
 * held, so writing one or reading one back takes no machine.
 */
import { Effect, Option, Result, Schema, SchemaIssue } from 'effect'
import { recordedEntryCodec } from './historySchema.js'
import { spellsAbsence } from './historyEscape.js'
import { takeText } from './historyTake.js'
import { absenceNotIn, HistoryDecodeError, type DecodeOptions } from './historyTypes.js'
import type { LogData } from './journalData.js'
import { make as makeRetention, RetentionPolicySchema } from './journalRetention.js'
import { heldLog, isCount, placeFailures, restore as restoreSegment } from './journalSegment.js'
import { ownStream } from './journalTake.js'
import {
  stream,
  numberOf,
  validateIdentifier,
  type JournalLog,
  type JournalSegment,
  type StreamId,
} from './journalTypes.js'
import { isPlainRecord, ObservedWrite } from './transitionObserveSchema.js'

/** Wire format identifier for MetaKit journals, as one is written now. */
export const JOURNAL_FORMAT = 'metakit-journal@3' as const

/** Each format a journal is read in. `@3` spells a value as `metakit-history@2` does, and reads `@2` as it was read. */
const readFormats = [JOURNAL_FORMAT, 'metakit-journal@2'] as const

const strict = { onExcessProperty: 'error' } as const

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const Authority = Schema.String.check(
  Schema.makeFilter(name =>
    Result.isSuccess(asked(() => validateIdentifier('authority', name), '')),
  ),
)

const PinSchema = Schema.Option(Schema.String)

const SegmentSchema = Schema.Struct({
  index: Count,
  baseRevision: Count,
  boundary: Schema.Union([
    Schema.TaggedStruct('Initial', {}),
    Schema.TaggedStruct('Checkpoint', {}),
    Schema.TaggedStruct('Migration', {
      migration: Schema.Option(Schema.String),
      fromStateSchema: Schema.String,
      toStateSchema: Schema.String,
    }),
    Schema.TaggedStruct('Installed', {
      authority: Authority,
      writes: Schema.Array(ObservedWrite),
    }),
  ]).pipe(Schema.toTaggedUnion('_tag')),
  previous: Schema.Option(Schema.String),
  mode: Schema.Literals(['host', 'client']),
  pins: Schema.Struct({
    stateSchema: Schema.String,
    arms: Schema.Record(Schema.String, PinSchema),
    foreign: Schema.Record(Schema.String, PinSchema),
  }),
  start: Schema.Unknown,
  entries: Schema.Array(Schema.Unknown),
})

const segmentCodec = /* @__PURE__ */ Schema.toCodecJson(SegmentSchema)
const issuesOf = /* @__PURE__ */ SchemaIssue.makeFormatterStandardSchemaV1()

/** `raw` as a segment's text is shaped, or the first of its fields that is not. Its start is any data here, and so is each entry. */
const shapeOf = (raw: unknown): Result.Result<typeof SegmentSchema.Type, string> =>
  Result.mapError(Schema.decodeUnknownResult(segmentCodec)(raw, strict), ({ issue }) => {
    const [place] = issuesOf(issue).issues[0]?.path ?? []
    return typeof place === 'string' && Object.hasOwn(SegmentSchema.fields, place) ? place : ''
  })

/**
 * The field of `segment` its text could not be read back with; none where
 * `restore` takes it. Every segment an operation makes is asked, so what is
 * committed can be restored. An entry was held to its own codec when it was
 * read back (`writtenEntry`).
 */
export const misshapen = (segment: JournalSegment): Option.Option<string> =>
  Result.getFailure(shapeOf({ ...segment, entries: [] }))

const policyCodec = /* @__PURE__ */ Schema.toCodecJson(RetentionPolicySchema)

const envelopeCodec = /* @__PURE__ */ Schema.toCodecJson(
  Schema.Struct({
    format: Schema.Literals(readFormats),
    stream: Schema.String,
    policy: RetentionPolicySchema,
    entriesSinceCompact: Count,
    segments: Schema.Array(Schema.Unknown),
  }),
)

const refuse = (phase: HistoryDecodeError['phase'], detail: string) =>
  new HistoryDecodeError({ phase, detail })

/**
 * The text of a stream's log, which `restore` reads back. The version a store
 * gave it is the store's own and is not in it. Throws a `JournalLogError` for
 * a log no store could have given.
 */
export const encode = (given: JournalLog, options?: { readonly space?: number }): string => {
  const log = Result.getOrThrow(heldLog(ownStream(given.stream).value, given))
  return JSON.stringify(
    {
      format: JOURNAL_FORMAT,
      stream: log.stream.name,
      policy: Schema.encodeSync(policyCodec)(log.policy),
      entriesSinceCompact: log.entriesSinceCompact,
      segments: log.segments,
    },
    undefined,
    numberOf('space', options?.space),
  )
}

/** Whether `write` is an observed write with its own fields and no other, as `restore` reads one. */
export const isWrite = (write: unknown): write is ObservedWrite =>
  Result.isSuccess(Schema.decodeUnknownResult(ObservedWrite)(write, strict))

/** What a constructor that throws gives, as a `Result`. */
const asked = <A>(read: () => A, label: string): Result.Result<A, HistoryDecodeError> =>
  Result.try({
    try: read,
    catch: error =>
      refuse('schema', `${label}: ${error instanceof Error ? error.message : String(error)}`),
  })

/** `raw`, parsed JSON, as segment `at` of a log: its shape is checked and its values stay as they are written. */
const segmentOf = (
  raw: unknown,
  at: number,
  previous: Option.Option<JournalSegment>,
): Effect.Effect<JournalSegment, HistoryDecodeError> =>
  Effect.gen(function* () {
    const { entries } = yield* Effect.fromResult(
      Result.mapError(shapeOf(raw), field =>
        refuse('schema', `segment ${at} does not match schema at "${field}"`),
      ),
    )
    for (let i = 0; i < entries.length; i++) {
      yield* Schema.decodeUnknownEffect(recordedEntryCodec)(entries[i], strict).pipe(
        Effect.mapError(() => refuse('schema', `segment ${at}: entry ${i} does not match schema`)),
      )
    }
    // cast: the codecs above hold `raw` to a segment's shape
    const segment = yield* Effect.fromResult(
      Result.mapError(restoreSegment(raw as JournalSegment), failure =>
        refuse('schema', `segment ${at}: ${failure.what} at ${failure.at.join('.')}`),
      ),
    )
    const misplaced = placeFailures(segment, previous)
    return misplaced.length === 0
      ? segment
      : yield* refuse('schema', `segment ${at} is out of place (${misplaced.join(', ')})`)
  })

/**
 * Read back the log `Journal.encode` wrote, within `limits`. It checks the
 * log's structure and takes its word for the rest, so it is for the
 * application's own store: text from anyone else goes to
 * `Journal.verifyDecoded`.
 */
export const restore = (
  text: string,
  limits: DecodeOptions,
): Effect.Effect<JournalLog, HistoryDecodeError> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.fromResult(takeText(text, limits))
    if (!isPlainRecord(parsed)) {
      return yield* refuse('format', 'a journal is a JSON object')
    }
    if (!readFormats.some(format => format === parsed.format)) {
      const expected = readFormats.map(format => `"${format}"`).join(' or ')
      return yield* refuse('format', `unsupported journal format; expected ${expected}`)
    }
    const envelope = yield* Schema.decodeUnknownEffect(envelopeCodec)(parsed, strict).pipe(
      Effect.mapError(() => refuse('schema', 'journal does not match schema')),
    )
    if (envelope.format === 'metakit-journal@2' && envelope.segments.some(spellsAbsence)) {
      return yield* refuse('envelope', absenceNotIn(envelope.format))
    }
    const named: StreamId = yield* Effect.fromResult(
      asked(() => stream(envelope.stream), 'invalid stream'),
    )
    const policy = yield* Effect.fromResult(
      asked(() => makeRetention(envelope.policy), 'invalid policy'),
    )
    if (!isCount(envelope.entriesSinceCompact)) {
      return yield* refuse('schema', 'entriesSinceCompact must be a safe integer')
    }
    if (envelope.segments.length === 0) {
      return yield* refuse('schema', 'a journal holds at least one segment')
    }
    const segments: Array<JournalSegment> = []
    for (let at = 0; at < envelope.segments.length; at++) {
      const previous = Option.fromUndefinedOr(segments[at - 1])
      segments.push(yield* segmentOf(envelope.segments[at], at, previous))
    }
    return Object.freeze({
      stream: named,
      policy,
      segments: Object.freeze(segments),
      entriesSinceCompact: envelope.entriesSinceCompact,
    })
  })
