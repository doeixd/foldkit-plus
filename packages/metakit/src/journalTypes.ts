/**
 * Core value types, branded identifiers, segment shapes, and typed errors for
 * MetaKit history journals.
 *
 * Pure value module: imports only types from reader modules so value-side code
 * pulls in zero evaluators, codecs, or store implementations.
 */
import { Data } from 'effect'
import type { Option } from 'effect'
import type { Digest } from './hash.js'
import type { AnyMachine, Recorded } from './historyTypes.js'
import type { SegmentWire } from './historyWire.js'
import type { RetentionPolicy } from './journalRetention.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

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

/** How a segment began relative to the previous segment in the stream. */
export type SegmentBoundary =
  | { readonly _tag: 'Initial' }
  | { readonly _tag: 'Checkpoint' }
  | {
      readonly _tag: 'Migration'
      readonly migration: Option.Option<Digest<'machine-migration'>>
      readonly fromStateSchema: Digest<'schema'>
      readonly toStateSchema: Digest<'schema'>
    }
  | {
      readonly _tag: 'Installed'
      readonly authority: AuthorityId
      /** Sanitized observed writes (no live `Redacted` values). */
      readonly writes: ReadonlyArray<ObservedWrite>
    }

/** One immutable segment in a journal stream. */
export interface JournalSegment<M extends AnyMachine = AnyMachine> {
  /** Monotonic 0-based segment index within the stream. */
  readonly index: number
  /** Stream revision at `recorded.start`. */
  readonly baseRevision: number
  /** Stream revision after the last entry (`baseRevision + recorded.entries.length`). */
  readonly endRevision: number
  /** How this segment opened. */
  readonly boundary: SegmentBoundary
  /** Canonical recorded history segment. */
  readonly recorded: Recorded<M>
}

/** Snapshot of a stream's retained metadata, segments, and optional cached head state. */
export interface StreamSnapshot {
  readonly stream: StreamId
  readonly policy: RetentionPolicy
  /** Earliest revision still reachable from `segments[0]`. */
  readonly floorRevision: number
  /** Latest committed revision (`segments[last].endRevision`). */
  readonly headRevision: number
  /** Total entries appended since last compaction. */
  readonly entriesSinceCompact: number
  /** Ordered, immutable retained segments. */
  readonly segments: ReadonlyArray<JournalSegment>
  /** Cached Schema-valid state at `headRevision` (`None` when loaded cold). */
  readonly headState: Option.Option<unknown>
}

/** Atomic update applied by `JournalStoreService.commit`. */
export type CommitUpdate =
  | {
      readonly _tag: 'ExtendHead'
      readonly segment: JournalSegment
      readonly headState: unknown
      readonly appendedEntries: number
    }
  | {
      /** Atomic append plus auto-checkpoint in one concurrency-checked commit. */
      readonly _tag: 'ExtendAndCheckpoint'
      readonly headSegment: JournalSegment
      readonly checkpointSegment: JournalSegment
      readonly headState: unknown
      readonly appendedEntries: number
    }
  | {
      readonly _tag: 'PushSegment'
      readonly segment: JournalSegment
      readonly headState: unknown
      readonly appendedEntries: number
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

/** Error raised on optimistic concurrency conflict or duplicate stream creation. */
export class JournalConflictError extends Data.TaggedError('JournalConflictError')<{
  readonly stream: string
  readonly expectedRevision: number
  readonly actualRevision: number
}> {
  override get message(): string {
    return `[metakit/journal] conflict on "${this.stream}": expected revision ${this.expectedRevision}, actual ${this.actualRevision}`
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
  readonly reason: 'invalid-write-place' | 'write-failed' | 'invalid-state'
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
