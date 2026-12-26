/**
 * Core value types, branded identifiers, segment shapes, and typed errors for
 * MetaKit history journals.
 *
 * Pure value module: imports only types from reader modules so value-side code
 * pulls in zero evaluators, codecs, or store implementations.
 */
import { Data, Match, Option } from 'effect'
import type { HistoryMode } from './historyTypes.js'
import type { SegmentWire } from './historyWire.js'
import type { LogData } from './journalData.js'
import type { RetentionPolicy } from './journalRetention.js'

const MAX_IDENTIFIER_LENGTH = 128

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

const hasControlChar = (name: string): boolean => {
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Validate a stream or authority identifier. Throws synchronously on invalid
 * input (empty, oversized, whitespace-padded, path traversal, control chars,
 * or reserved prototype keys).
 */
export const validateIdentifier = (kind: 'stream' | 'authority', name: string): void => {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error(`[metakit/journal] ${kind} name must be a non-empty string`)
  }
  if (name.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(
      `[metakit/journal] ${kind} name must be at most ${MAX_IDENTIFIER_LENGTH} characters`,
    )
  }
  if (name.trim() !== name) {
    throw new Error(`[metakit/journal] ${kind} name must not have leading or trailing whitespace`)
  }
  if (name === '.' || name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new Error(
      `[metakit/journal] ${kind} name must not contain path separators or dot-segment traversal`,
    )
  }
  if (hasControlChar(name)) {
    throw new Error(`[metakit/journal] ${kind} name must not contain ASCII control characters`)
  }
  if (FORBIDDEN_IDENTIFIERS.has(name)) {
    throw new Error(`[metakit/journal] ${kind} name is a reserved prototype key`)
  }
}

/** `value`, where it is a number; the caller's value is in no message, since it may be a secret. */
export const numberOf = <A extends number | undefined>(label: string, value: A): A => {
  if (value !== undefined && typeof value !== 'number') {
    throw new Error(`[metakit/journal] ${label} must be a number`)
  }
  return value
}

/** Validate a pending intent identifier; returns an error reason or `undefined` when valid. */
export const intentIdIssue = (id: unknown): string | undefined => {
  if (typeof id !== 'string' || id.length === 0) return 'id must be a non-empty string'
  if (id.length > MAX_IDENTIFIER_LENGTH) {
    return `id must be at most ${MAX_IDENTIFIER_LENGTH} characters`
  }
  if (hasControlChar(id)) return 'id must not contain ASCII control characters'
  return undefined
}

declare const StreamIdBrand: unique symbol
declare const AuthorityIdBrand: unique symbol

/** Typed handle to a declared journal stream (root name, never a hash). */
export interface StreamId {
  readonly [StreamIdBrand]: true
  readonly name: string
}

/** Typed handle to an external installation authority (used by `Journal.install`). */
export interface AuthorityId {
  readonly [AuthorityIdBrand]: true
  readonly name: string
}

/** Declare a stream by root name once (throws on invalid identifier). */
export const stream = (name: string): StreamId => {
  validateIdentifier('stream', name)
  // cast: branded handle minted only after identifier validation
  return Object.freeze({ name }) as StreamId
}

/** Declare an authority identifier once (throws on invalid identifier). */
export const authority = (name: string): AuthorityId => {
  validateIdentifier('authority', name)
  // cast: branded handle minted only after identifier validation
  return Object.freeze({ name }) as AuthorityId
}

/** An optional text as a log holds it. */
export type LogOption =
  | { readonly _tag: 'None' }
  | { readonly _tag: 'Some'; readonly value: string }

/** How a segment began relative to the previous segment in the stream. */
export type SegmentBoundary =
  | { readonly _tag: 'Initial' }
  | { readonly _tag: 'Checkpoint' }
  | {
      readonly _tag: 'Migration'
      /** The migration's hash; none where it holds code no hash covers. */
      readonly migration: LogOption
      readonly fromStateSchema: string
      readonly toStateSchema: string
    }
  | {
      readonly _tag: 'Installed'
      readonly authority: string
      /** The writes as `metakit/history@1` encodes them, a marker in place of each secret. */
      readonly writes: ReadonlyArray<LogData>
    }

/** The hashes of the definitions that ran a segment's entries; none where a definition has no hash. */
export interface SegmentPins {
  readonly stateSchema: string
  readonly arms: Readonly<Record<string, LogOption>>
  readonly foreign: Readonly<Record<string, LogOption>>
}

/** One entry of a segment, its values encoded as `metakit/history@1` encodes them. */
export interface SegmentEntry {
  readonly command:
    | {
        readonly _tag: 'Sent'
        readonly arm: string
        readonly input: LogData
        readonly supplied: LogData
      }
    | { readonly _tag: 'Rejected'; readonly arm: LogOption }
  readonly outcome:
    | {
        readonly _tag: 'Admitted'
        readonly writes: ReadonlyArray<LogData>
        readonly emitted: ReadonlyArray<LogData>
      }
    | { readonly _tag: 'Refused'; readonly why: LogData }
}

/**
 * One segment of a stream: frozen JSON data, the same in memory as in a
 * store's text. Only `Journal`'s operations and `Journal.restore` make one
 * the journal reads.
 */
export interface JournalSegment {
  /** Its place among the stream's segments, from 0. */
  readonly index: number
  /** The stream's revision at `start`. */
  readonly baseRevision: number
  /** How this segment opened. */
  readonly boundary: SegmentBoundary
  /** The hash of the whole segment before it. */
  readonly previous: LogOption
  readonly mode: HistoryMode
  readonly pins: SegmentPins
  /** The state it starts from, encoded, with every secret absent. */
  readonly start: LogData
  readonly entries: ReadonlyArray<SegmentEntry>
}

/** A stream's log: what `Journal.encode` writes and `Journal.restore` reads back. */
export interface JournalLog {
  readonly stream: StreamId
  readonly policy: RetentionPolicy
  /** The retained segments in order, at least one. */
  readonly segments: ReadonlyArray<JournalSegment>
  /** Entries appended since the last compaction that dropped something. */
  readonly entriesSinceCompact: number
}

/** A log as a store holds it. */
export interface StreamSnapshot extends JournalLog {
  /** The store's own text for this state of the stream: every change gives one never used before for it. */
  readonly version: string
}

/** One change to a stream, applied whole or not at all. */
export interface JournalCommit {
  /** The last segment, longer. */
  readonly extended: Option.Option<JournalSegment>
  /** Segments that follow it. */
  readonly opened: ReadonlyArray<JournalSegment>
  /** The index of the first segment to keep. */
  readonly dropBefore: Option.Option<number>
  /** The new count. */
  readonly entriesSinceCompact: number
}

/** Keyed row selector captured along a `Machine.each` placement chain. */
export interface EachRouteKey {
  readonly field: string
  readonly value: unknown
}

/** Recursive structural placement route of a machine command. */
export interface StructuralRoute {
  readonly arm: string
  /** Parent state names along the nesting chain (outermost to innermost). */
  readonly states: ReadonlyArray<string>
  /** Full hierarchical placement path (empty for root arms). */
  readonly placementPath: ReadonlyArray<string>
  /** Innermost child machine's local arm tag when lifted. */
  readonly childTag: Option.Option<string>
  /** Enclosing `Machine.each` row keys along the nesting chain (outermost to innermost). */
  readonly eachKeys: ReadonlyArray<EachRouteKey>
}

/** Error raised when a requested journal stream does not exist. */
export class JournalNotFoundError extends Data.TaggedError('JournalNotFoundError')<{
  readonly stream: string
}> {
  override get message(): string {
    return `[metakit/journal] stream "${this.stream}" not found`
  }
}

/** What a change to a stream found otherwise than it expected. */
export type ConflictCondition =
  /** The stream is there already. */
  | { readonly _tag: 'Exists' }
  /** The caller's `expectedRevision` is not the head's. */
  | { readonly _tag: 'Revision'; readonly expected: number; readonly actual: number }
  /** The stream changed after it was read. */
  | { readonly _tag: 'Version' }

/** Error raised when a stream is not as the operation, or its caller, expected it. */
export class JournalConflictError extends Data.TaggedError('JournalConflictError')<{
  readonly stream: string
  readonly condition: ConflictCondition
}> {
  override get message(): string {
    const what = Match.valueTags(this.condition, {
      Exists: () => 'the stream exists',
      Revision: ({ expected, actual }) => `expected revision ${expected}, actual ${actual}`,
      Version: () => 'the stream changed after it was read',
    })
    return `[metakit/journal] conflict on "${this.stream}": ${what}`
  }
}

/** Why a log a store gave cannot be read. */
export type JournalLogReason =
  | 'empty'
  | 'wrong-stream'
  /** A segment this process neither made nor restored. */
  | 'not-owned'
  /** A segment's index, revision or link, or the count of entries, does not follow. */
  | 'discontinuous'
  /** Its state Schema is another one, with no migration between. */
  | 'schema-changed'
  | 'invalid-policy'
  /** The store gave no text as the version. */
  | 'no-version'

/** Error raised when a store's answer is not a log the journal can read. */
export class JournalLogError extends Data.TaggedError('JournalLogError')<{
  readonly stream: string
  readonly segmentIndex: number
  readonly reason: JournalLogReason
}> {
  override get message(): string {
    return `[metakit/journal] log of "${this.stream}" at segment ${this.segmentIndex}: ${this.reason}`
  }
}

/** Error raised when a segment's stored start and writes do not give a state. */
export class JournalFoldError extends Data.TaggedError('JournalFoldError')<{
  readonly segmentIndex: number
  /** The entry that failed; none where the start did. */
  readonly entry: Option.Option<number>
  readonly reason: 'start-refused' | 'invalid-write' | 'write-failed' | 'invalid-state'
  readonly at: ReadonlyArray<string>
}> {
  override get message(): string {
    const entry = Option.match(this.entry, { onNone: () => 'start', onSome: at => `entry ${at}` })
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/journal] segment ${this.segmentIndex}, ${entry}: ${this.reason} at ${where}`
  }
}

/** What disagrees between a segment's content and the one before it. */
export type BoundaryFailure =
  /** It names another segment, or another content, as the one before it. */
  | { readonly _tag: 'PreviousHashMismatch'; readonly segmentIndex: number }
  | {
      readonly _tag: 'CheckpointStateMismatch'
      readonly segmentIndex: number
      readonly places: ReadonlyArray<ReadonlyArray<string>>
    }
  | {
      readonly _tag: 'InstallMismatch'
      readonly segmentIndex: number
      readonly reason: 'invalid-write' | 'write-failed' | 'invalid-state' | 'state-mismatch'
      readonly at: ReadonlyArray<string>
    }
  /** The two states cannot be encoded, so nothing says they are one. */
  | { readonly _tag: 'Incomparable'; readonly segmentIndex: number }

/** Why a compaction would destroy evidence it could not check. */
export type ContinuityReason =
  | BoundaryFailure
  | { readonly _tag: 'NotFolded'; readonly error: JournalFoldError }
  /** `compact` was not given the state Schema this segment's pins name. */
  | { readonly _tag: 'SchemaMissing'; readonly stateSchema: string }

/** Error raised by a compaction that would drop a segment the kept log does not agree with. Nothing is dropped. */
export class JournalContinuityError extends Data.TaggedError('JournalContinuityError')<{
  readonly stream: string
  readonly segmentIndex: number
  readonly reason: ContinuityReason
}> {
  override get message(): string {
    return `[metakit/journal] "${this.stream}" keeps every segment: ${this.reason._tag} at segment ${this.segmentIndex}`
  }
}

/** Error raised when a requested revision has been compacted below the retention floor. */
export class RevisionCompactedError extends Data.TaggedError('RevisionCompactedError')<{
  readonly stream: string
  readonly requested: number
  readonly floor: number
}> {
  override get message(): string {
    return `[metakit/journal] revision ${this.requested} on "${this.stream}" is below retention floor ${this.floor}`
  }
}

/** Error raised when a requested revision is outside `[0, headRevision]` or non-integer. */
export class RevisionOutOfRangeError extends Data.TaggedError('RevisionOutOfRangeError')<{
  readonly stream: string
  readonly requested: number
  readonly headRevision: number
}> {
  override get message(): string {
    return `[metakit/journal] revision ${this.requested} on "${this.stream}" is outside [0, ${this.headRevision}]`
  }
}

/** Error raised when `Journal.open` receives a start state that fails Schema validation. */
export class JournalInvalidStartError extends Data.TaggedError('JournalInvalidStartError')<{
  readonly stream: string
  readonly at: ReadonlyArray<SegmentWire>
}> {
  override get message(): string {
    return `[metakit/journal] invalid start state on "${this.stream}"`
  }
}

/** Error raised when `Journal.install` cannot validate or apply external writes. */
export class JournalInstallError extends Data.TaggedError('JournalInstallError')<{
  readonly stream: string
  /** `invalid-write`: a write with a field that is not an observed write's, which a log cannot hold. */
  readonly reason:
    | 'invalid-write-place'
    | 'invalid-write'
    | 'write-failed'
    | 'invalid-state'
    | 'state-mismatch'
  readonly at: ReadonlyArray<string>
}> {
  override get message(): string {
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/journal] install (${this.reason}) on "${this.stream}" at ${where}`
  }
}

/** Error raised by a `JournalStore` backend on storage failure. */
export class JournalStoreError extends Data.TaggedError('JournalStoreError')<{
  readonly operation: string
  readonly stream: string
  readonly detail: string
}> {
  override get message(): string {
    return `[metakit/journal] store ${this.operation} failed on "${this.stream}": ${this.detail}`
  }
}
