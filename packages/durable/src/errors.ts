import { Schema } from 'effect'
import { Cursor, OpId, Sequence } from './ids.js'

/** A storage or database failure, not something the caller did. */
export class JournalError extends Schema.TaggedError<JournalError>()('JournalError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

/** The database was written by a newer schema version than this build supports. */
export class UnsupportedJournalVersionError extends Schema.TaggedError<UnsupportedJournalVersionError>()(
  'UnsupportedJournalVersionError',
  {
    found: Schema.Number,
    supported: Schema.Number,
    message: Schema.String,
  },
) {}

/** The supplied operation did not satisfy the application's codec or checks. */
export class InvalidOperationError extends Schema.TaggedError<InvalidOperationError>()(
  'InvalidOperationError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

/** A read requested a position past the committed cursor. */
export class InvalidCursorError extends Schema.TaggedError<InvalidCursorError>()(
  'InvalidCursorError',
  {
    /** What was asked for, which may be no position at all. */
    after: Schema.Number,
    cursor: Cursor,
    message: Schema.String,
  },
) {}

/** A read requested a position compaction has already discarded. */
export class CompactedCursorError extends Schema.TaggedError<CompactedCursorError>()(
  'CompactedCursorError',
  {
    after: Cursor,
    floor: Sequence,
    cursor: Cursor,
    message: Schema.String,
  },
) {}

/** A compaction cursor was not a forward step within the snapshot. */
export class InvalidCompactionError extends Schema.TaggedError<InvalidCompactionError>()(
  'InvalidCompactionError',
  {
    /** What was asked for, which may be no position at all. */
    through: Schema.Number,
    cursor: Cursor,
    floor: Sequence,
    message: Schema.String,
  },
) {}

/**
 * The application refused the operation: its authorization policy, or a law
 * `judge` found broken by the snapshot the operation leaves. `reason` is the
 * refusing rule's own words, present only when `authorize` returned one or a
 * law refused; the `message` repeats it so a caller that only forwards
 * messages still shows it. `rule` and `path` are present only for a law: its
 * id, and the snapshot fields it names.
 */
export class OperationRejectedError extends Schema.TaggedError<OperationRejectedError>()(
  'OperationRejectedError',
  {
    opId: OpId,
    message: Schema.String,
    reason: Schema.optional(Schema.String),
    rule: Schema.optional(Schema.String),
    path: Schema.optional(Schema.Array(Schema.String)),
  },
) {}

/** An operation identity was reused with a different payload or actor. */
export class IdentityConflictError extends Schema.TaggedError<IdentityConflictError>()(
  'IdentityConflictError',
  {
    opId: OpId,
    message: Schema.String,
  },
) {}

/**
 * The document's cursor is at the last position there is (`Number.MAX_SAFE_INTEGER`), so it takes
 * no operation more. Nothing was written. An operation it already holds is still answered.
 */
export class JournalFullError extends Schema.TaggedError<JournalFullError>()('JournalFullError', {
  opId: OpId,
  cursor: Cursor,
  message: Schema.String,
}) {}

/** `runEffect` was asked not to retry a key whose previous run failed. */
export class EffectFailedError extends Schema.TaggedError<EffectFailedError>()(
  'EffectFailedError',
  {
    key: Schema.String,
    message: Schema.String,
  },
) {}
