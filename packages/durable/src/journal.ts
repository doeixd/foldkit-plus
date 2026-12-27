import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import {
  Config,
  Deferred,
  Effect,
  Exit,
  Match,
  Metric,
  Option,
  PubSub,
  Result,
  Schedule,
  Stream,
  SynchronizedRef,
  type Scope,
} from 'effect'
import { SqlClient } from 'effect/sql'
import { isSqlError, type SqlError } from 'effect/sql/SqlError'
import type { Statement } from 'effect/sql/Statement'
import { resolveCodec, type Codec, type CodecInput } from './codec.js'
import {
  actorId as toActorId,
  cursor as toCursor,
  LAST_POSITION,
  documentId as toDocumentId,
  holdsNul,
  opId as toOpId,
  sequence as toSequence,
  type ActorId,
  type Cursor,
  type DocumentId,
  type OpId,
  type Sequence,
} from './ids.js'
import {
  CompactedCursorError,
  EffectFailedError,
  IdentityConflictError,
  JournalFullError,
  InvalidCompactionError,
  InvalidCursorError,
  InvalidOperationError,
  JournalError,
  OperationRejectedError,
  UnsupportedJournalVersionError,
} from './errors.js'

const SCHEMA_VERSION = 7
/** How many documents' states a journal keeps decoded in memory. */
const CACHED_DOCUMENTS = 256

/** Counters an application can scrape; the default registry already collects them. */
export const journalMetrics = {
  appends: Metric.counter('foldkit_durable_appends_total'),
  compactions: Metric.counter('foldkit_durable_compactions_total'),
  /** Owner runs only; a joined or recorded call is counted as coalesced instead. */
  effectRuns: Metric.counter('foldkit_durable_effect_runs_total'),
  effectRunsCoalesced: Metric.counter('foldkit_durable_effect_runs_coalesced_total'),
}

/** An operation as the journal committed it, with its authoritative order and actor. */
export interface Committed<Operation> {
  readonly operation: Operation
  readonly opId: OpId
  readonly sequence: Sequence
  readonly actorId: ActorId
}

/** Structural checks that run before a commit and throw when the operation is invalid. */
export interface ValidationRequest<Operation, Snapshot, Principal> {
  readonly key: DocumentId
  readonly principal: Principal
  readonly operation: Operation
  readonly snapshot: Snapshot
  readonly cursor: number
}

/** The application's policy decision for an operation, against the authoritative snapshot. */
export interface AuthorizationRequest<Operation, Snapshot, Principal> {
  readonly key: DocumentId
  readonly principal: Principal
  readonly operation: Operation
  readonly snapshot: Snapshot
}

/**
 * What a law sees: the snapshot before the operation and the one it leaves,
 * with the operation as stamped.
 */
export interface JudgeRequest<Operation, Snapshot, Principal> {
  readonly key: DocumentId
  readonly principal: Principal
  readonly operation: Operation
  readonly before: Snapshot
  readonly after: Snapshot
}

/**
 * What `judge` answers: `true` when every law holds, or the first broken one,
 * by its id, its words and the snapshot fields it names.
 */
export type JudgeDecision =
  | true
  | {
      readonly rule: string
      readonly message: string
      readonly path: ReadonlyArray<string>
    }

export interface JournalOptions<
  Operation,
  Snapshot,
  Principal,
  OperationEncoded = unknown,
  SnapshotEncoded = unknown,
> {
  /**
   * A `node:sqlite` path, or `:memory:`. A `Config` lets an application supply
   * the path as a layer instead of a literal.
   */
  readonly file: string | Config.Config<string>
  /** An Effect `Schema.Codec`, or a pair of throwing `encode`/`decode` functions. */
  readonly operation: CodecInput<Operation, OperationEncoded>
  readonly snapshot: CodecInput<Snapshot, SnapshotEncoded>
  readonly empty: () => Snapshot
  /** Deterministic and fast: it runs inside the append transaction. */
  readonly reduce: (snapshot: Snapshot, operation: Operation) => Snapshot
  /**
   * Writes what the commit decided into the operation: its sequence and actor,
   * which the client that sent it cannot know. Runs inside the append
   * transaction after `validate` and `authorize`, before `reduce`, and must keep
   * the operation's identity. The stamped operation is what is stored, reduced,
   * read and recovered; a retry is still recognized by what was sent.
   */
  readonly stamp?: (
    operation: Operation,
    commit: { readonly sequence: Sequence; readonly actorId: ActorId },
  ) => Operation
  /** Stable identity; a repeat is answered idempotently. */
  readonly opId: (operation: Operation) => OpId
  /** The trusted actor recorded for the commit. */
  readonly actorId: (principal: Principal) => ActorId
  /**
   * Structural checks, run inside the append transaction before `authorize`.
   * Throw, or return an `Effect` that fails with `InvalidOperationError`. Like
   * `authorize` it holds the write lock, so it has no service requirement and
   * must stay local to the snapshot. On D1 (`d1: true`) there is no lock: it
   * sees the latest committed snapshot, and a concurrent commit retries.
   */
  readonly validate?: (
    request: ValidationRequest<Operation, Snapshot, Principal>,
  ) => void | Effect.Effect<void, InvalidOperationError>
  /**
   * Policy decision, run inside the append transaction. Return a `boolean`, a
   * refusal carrying its reason, or an `Effect` when the decision needs to
   * suspend. A service requirement is not available: the decision runs while
   * the write lock is held, so keep it local to the snapshot and fail with
   * `JournalError`. On D1 (`d1: true`) there is no lock; route appends
   * through one writer when the policy must see every commit in order.
   */
  readonly authorize?: (
    request: AuthorizationRequest<Operation, Snapshot, Principal>,
  ) => AuthorizationDecision | Effect.Effect<AuthorizationDecision, JournalError>
  /**
   * The document's laws, run inside the append transaction after `reduce` and
   * before the operation is written, over the snapshot it leaves. A broken law
   * refuses the operation (`OperationRejectedError` with `rule` and `path`);
   * one that throws is an `InvalidOperationError`, as a throwing `reduce` is.
   * On D1 a commit that lost a race reduces and judges again over the
   * snapshot it then lands on.
   */
  readonly judge?: (request: JudgeRequest<Operation, Snapshot, Principal>) => JudgeDecision
  /**
   * How many commits pass between writes of the snapshot; `load` replays the
   * operations since the last one. Default 1, a write per commit. A larger value
   * trades a short replay on load for not encoding a large snapshot per append.
   * The journal keeps the snapshot in memory either way, so an append decodes it
   * only after another connection changed the document.
   */
  readonly snapshotEvery?: number
  /**
   * The replica an operation came from, when operations carry one. The first commit from a
   * replica binds it to the committing actor, per document, and an operation from that
   * replica by any other actor is refused (`OperationRejectedError`) before `validate`
   * runs, so the replica a committed operation names is one its actor holds. The first
   * actor to use an id claims it, so ids should be unguessable or assigned per actor.
   */
  readonly replicaId?: (operation: Operation) => string
  /**
   * Pass `d1: true` when the `SqlClient` is Cloudflare D1. D1 has no
   * transactions, refuses `PRAGMA user_version` and `VACUUM`, and runs each
   * statement on its own: the schema version lives in a `durable_meta` table,
   * commits retry on constraint conflicts, `vacuum` is a no-op (D1
   * auto-vacuums), and reads are separate statements. Route appends through
   * one writer (a Durable Object): concurrent writers stay safe through the
   * uniqueness constraints, but `validate` and `authorize` then see the
   * latest committed snapshot rather than one held under a write lock.
   */
  readonly d1?: true | undefined
  /**
   * Recovers a replica from the id of a compacted operation written before schema 6.
   * Required to enable `replicaId` on such a journal: its payload is gone, so the
   * operation cannot be decoded. The journal refuses to open rather than let another
   * actor claim an unrecognized replica.
   */
  readonly legacyReplicaId?: (opId: OpId) => string
}

/** `JournalOptions` without the file: the store is the `SqlClient` the core `Journal.layer` is given. */
export type JournalStoreOptions<
  Operation,
  Snapshot,
  Principal,
  OperationEncoded = unknown,
  SnapshotEncoded = unknown,
> = Omit<JournalOptions<Operation, Snapshot, Principal, OperationEncoded, SnapshotEncoded>, 'file'>

/**
 * What `authorize` answers. `true` allows and `false` refuses; the object form
 * refuses with the rule's own reason, which reaches the caller on
 * `OperationRejectedError.reason`.
 */
export type AuthorizationDecision = boolean | { readonly allowed: false; readonly reason: string }

export type EffectStatus = 'pending' | 'succeeded' | 'failed'

/** The durable record of one externally visible effect. */
export interface EffectRecord {
  readonly key: string
  readonly status: EffectStatus
  readonly result?: unknown
  readonly error?: string
}

/** One effect a committed operation requires. `key` must be stable across restarts. */
export interface RecoveryIntent {
  readonly key: string
  readonly run: Effect.Effect<unknown, unknown>
}

export interface RecoveryOptions<Operation> {
  readonly key: DocumentId
  /** The application's recovery cursor; operations at or before it are settled. */
  readonly from: Cursor
  /** The effect intents an operation declares, in the order they must run. */
  readonly intents: (operation: Operation) => ReadonlyArray<RecoveryIntent>
  /**
   * Whether to retry an unresolved intent, or skip it and stop advancing. Defaults
   * to `retry`; use `skip` for an intent awaiting manual resolution.
   */
  readonly onUnresolved?: (
    intent: RecoveryIntent,
    record: Option.Option<EffectRecord>,
  ) => 'retry' | 'skip'
}

export type AppendError =
  | InvalidOperationError
  | OperationRejectedError
  | IdentityConflictError
  | JournalFullError
  | JournalError

/**
 * The outcome of `append`. `AlreadyCommitted` means the operation is known but
 * its payload was compacted away, so no `Committed` operation can be returned;
 * a caller must not treat the retransmitted content as the committed one.
 */
export type AppendResult<Operation> =
  | { readonly _tag: 'Committed'; readonly committed: Committed<Operation> }
  | {
      readonly _tag: 'AlreadyCommitted'
      readonly opId: OpId
      readonly sequence: Sequence
      readonly actorId: ActorId
    }

/**
 * Where a named piece of work over one document has reached, in the
 * document's current epoch: every commit at or before `cursor` was handled or
 * set aside. A lower bound over the effect ledger, so set back it costs
 * ledger reads, never a second run.
 */
export interface TrackedCursor {
  /** The document's epoch the cursor counts in: what `advance` and `stalled` name. */
  readonly epoch: string
  readonly cursor: Cursor
  /** How many runs have failed at the commit after `cursor` since it last moved. */
  readonly attempts: number
  /** When the first of those failed, in ms since the Unix epoch. */
  readonly firstFailedAt: Option.Option<number>
  /** When the last of those failed. */
  readonly failedAt: Option.Option<number>
}

/** A run set aside so its cursor could move past it, kept until a person resolves it. */
export interface ParkedRun {
  /** The cursor's name. */
  readonly name: string
  readonly opId: OpId
  /** The epoch it was parked in: a row of another names a history `reset` removed. */
  readonly epoch: string
  readonly sequence: Sequence
  /** What the caller needs to run it again, as JSON: the commit survives compaction here. */
  readonly input: unknown
  readonly error: string
}

/**
 * Named cursors over documents and the runs parked behind them, stored beside
 * the effect ledger. Every write names the epoch it was decided in and does
 * nothing once that epoch is gone, so a runner holding a reset history cannot
 * write over the new one. `reset` deletes none of it: a row of another epoch
 * reads as 0, or as stale.
 */
export interface Cursors {
  /**
   * Starts a cursor at the document's current cursor (or at its compaction
   * floor, `from: 'floor'`) unless it exists in this epoch; one of another
   * epoch starts again at 0. Work tracked from here sees every later commit.
   */
  readonly track: (
    key: DocumentId,
    name: string,
    options?: { readonly from?: 'cursor' | 'floor' },
  ) => Effect.Effect<void, JournalError>
  /** The cursor in the current epoch: 0 for one tracked in another, none when never tracked. */
  readonly settled: (
    key: DocumentId,
    name: string,
  ) => Effect.Effect<Option.Option<TrackedCursor>, JournalError>
  /** Moves the cursor forward, never back, clearing its failures when it moves. */
  readonly advance: (
    key: DocumentId,
    name: string,
    epoch: string,
    cursor: Cursor,
  ) => Effect.Effect<void, JournalError>
  /** Counts a failed run at the commit after the cursor, at `at` (ms since the Unix epoch). */
  readonly stalled: (
    key: DocumentId,
    name: string,
    epoch: string,
    at: number,
  ) => Effect.Effect<void, JournalError>
  /**
   * Sets a run aside; a run already parked in this epoch stays as it was, and
   * one naming an epoch that is no longer the document's is not written.
   */
  readonly park: (key: DocumentId, run: ParkedRun) => Effect.Effect<void, JournalError>
  /** The document's parked runs, every epoch's, by name and sequence. */
  readonly parked: (key: DocumentId) => Effect.Effect<ReadonlyArray<ParkedRun>, JournalError>
  /** Forgets a parked run. */
  readonly unpark: (key: DocumentId, name: string, opId: OpId) => Effect.Effect<void, JournalError>
}

/**
 * What the store under a journal guarantees of concurrent writes. It has the
 * shape of `StoreCapabilities` in `@doeixd/metakit/store`, which this package does not
 * depend on: `isolation` is `'serializable'` (as if one at a time),
 * `'read-committed'` (each statement reads what has committed) or
 * `'eventual'` (replicas merge later); `isolates` is how far that reaches,
 * `'transaction'` (a read and a later write in one transaction) or
 * `'statement'` (one statement or batch, taken when not said);
 * `parentRowLock` is whether a write locks the row its rows hang on.
 */
export interface JournalStore {
  readonly name: string
  readonly isolation: 'eventual' | 'read-committed' | 'serializable'
  readonly isolates?: 'transaction' | 'statement'
  readonly parentRowLock: boolean
}

/**
 * The outcome of `replay` for a reconnecting client: either the incremental
 * operations committed after the client's cursor, or the authoritative
 * snapshot when the client's epoch changed, its cursor fell behind the
 * compaction floor, or its cursor is ahead of the document.
 */
export type ReplayResult<Operation, Snapshot> =
  | {
      readonly _tag: 'Operations'
      readonly epoch: string
      readonly cursor: Cursor
      readonly operations: ReadonlyArray<Committed<Operation>>
      readonly hasMore: boolean
    }
  | {
      readonly _tag: 'Snapshot'
      readonly epoch: string
      readonly cursor: Cursor
      readonly snapshot: Snapshot
      readonly reason: 'epoch-changed' | 'compacted' | 'cursor-ahead'
    }

export interface Journal<Operation, Snapshot, Principal, OperationEncoded = unknown> {
  /**
   * What this journal's store guarantees of concurrent appends: serializable
   * over SQLite, isolating a transaction (one per append); serializable over
   * D1 isolating one statement, since a read and the append that follows are
   * two round trips (the uniqueness constraints keep the order). A journal
   * over another store says its own.
   */
  readonly store: JournalStore
  readonly load: (
    key: DocumentId,
  ) => Effect.Effect<{ readonly snapshot: Snapshot; readonly cursor: Cursor }, JournalError>
  /**
   * The sequence of the document's last commit; `0` if none. Unlike `load`, it
   * decodes nothing, so an exchange can check a client's cursor before it
   * appends anything.
   */
  readonly cursor: (key: DocumentId) => Effect.Effect<Cursor, JournalError>
  /**
   * The identity of the document's history: the same while its operations are kept, new
   * after `reset` or on a new database file. A client that saw another epoch holds a
   * cursor into history this journal does not have, and must start again from `0`.
   */
  readonly epoch: (key: DocumentId) => Effect.Effect<string, JournalError>
  /** The highest sequence whose payload has been compacted away; `0` if none. */
  readonly floor: (key: DocumentId) => Effect.Effect<Sequence, JournalError>
  /**
   * The committed operations after `after`, in order: at most `limit` of them when
   * given, so a caller far behind can catch up in bounded steps.
   */
  readonly read: (
    key: DocumentId,
    after: Cursor,
    options?: { readonly limit?: number },
  ) => Effect.Effect<
    ReadonlyArray<Committed<Operation>>,
    InvalidCursorError | CompactedCursorError | JournalError
  >
  /**
   * Replays committed operations after `after` for a reconnecting client.
   * Returns `Operations` when the client's cursor is within the retained log
   * and its `epoch` (if given) matches; otherwise returns `Snapshot` with the
   * authoritative state and the reason it could not replay incrementally.
   */
  readonly replay: (
    key: DocumentId,
    options: {
      readonly after: Cursor
      readonly epoch?: string | undefined
      readonly limit?: number | undefined
    },
  ) => Effect.Effect<ReplayResult<Operation, Snapshot>, JournalError>
  /**
   * Commits an operation. A repeat of a known `opId` returns `Committed` with the
   * stored operation while its payload is retained, and `AlreadyCommitted`
   * without one once compaction has removed it. A reuse with different data or
   * actor is an `IdentityConflictError` in either case, proven by a retained
   * payload hash.
   */
  readonly append: (
    key: DocumentId,
    input: OperationEncoded,
    principal: Principal,
  ) => Effect.Effect<AppendResult<Operation>, AppendError>
  /** Commits several operations in order, in one transaction. */
  readonly appendAll: (
    key: DocumentId,
    inputs: ReadonlyArray<OperationEncoded>,
    principal: Principal,
  ) => Effect.Effect<ReadonlyArray<AppendResult<Operation>>, AppendError>
  readonly compact: (
    key: DocumentId,
    through: Sequence,
  ) => Effect.Effect<void, InvalidCompactionError | JournalError>
  /**
   * Rebuilds the database file, returning to the file system the space that
   * `compact` freed: compaction empties payloads but leaves their pages allocated.
   * It rewrites every table and holds the database while it runs, so it is
   * maintenance, not something to run per commit.
   */
  readonly vacuum: () => Effect.Effect<void, JournalError>
  /** The document keys that have a snapshot or a committed operation. */
  readonly keys: () => Effect.Effect<ReadonlyArray<DocumentId>, JournalError>
  /** Every recorded effect that is not `succeeded`, for recovery. */
  readonly unfinished: () => Effect.Effect<ReadonlyArray<EffectRecord>, JournalError>
  /** The recorded effect for a key, if it has ever run. */
  readonly effect: (key: string) => Effect.Effect<Option.Option<EffectRecord>, JournalError>
  /**
   * Reuses recorded successes and shares concurrent runs within this journal
   * instance. Pending and failed records are retried when called again, unless
   * `retryFailed` says otherwise — `false` for every failed record, or a
   * predicate that decides from the record itself.
   * An external action can succeed before its result is recorded; recovery
   * requires provider idempotency or reconciliation. Use a stable key including
   * the document, operation, and semantic effect identity, and pass that same
   * key to the provider. Results must be JSON-compatible. See the README's
   * effect recovery policy before retrying work with uncertain outcomes.
   */
  readonly runEffect: <Result, E>(
    key: string,
    run: Effect.Effect<Result, E>,
    options?: { readonly retryFailed?: boolean | ((record: EffectRecord) => boolean) },
  ) => Effect.Effect<Result, E | JournalError | EffectFailedError>
  /** Removes an effect record so the next `runEffect` treats it as new work. */
  readonly clearEffect: (key: string) => Effect.Effect<void, JournalError>
  /**
   * Runs the effect intents of a document's committed operations after `from`,
   * reusing recorded successes and stopping before any operation whose intent
   * failed or was skipped. Returns the cursor up to which every intent settled,
   * so a caller can persist it and resume. The journal does not schedule this;
   * the application owns discovery and startup.
   */
  readonly recover: (
    options: RecoveryOptions<Operation>,
  ) => Effect.Effect<Cursor, InvalidCursorError | CompactedCursorError | JournalError>
  /**
   * Drops a document's snapshot and operations, and its epoch, so the next `epoch` differs.
   * Replica bindings stay: they are who a replica is, not history. Effect records are keyed
   * by the application's own effect identity, not by document, so they are not scoped to a
   * key; `clearEffect` removes one.
   */
  readonly reset: (key: DocumentId) => Effect.Effect<void, JournalError>
  /**
   * The document keys a commit changed. Subscription is a `Stream`, so a
   * subscriber never fails or slows a commit; a caller that needs a callback
   * adapts it at the edge.
   */
  readonly subscribe: Stream.Stream<string>
  /** Named cursors and parked runs: where work after a commit has reached (Sync's reactions). */
  readonly cursors: Cursors
}

const describe = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

/** A compacted operation keeps this instead of its payload, so identity is provable. */
// SHA-256 in plain JavaScript, so the journal runs where `node:crypto` does not.
const hashPayload = (encoded: string): string => bytesToHex(sha256(utf8ToBytes(encoded)))

/** An encoded value JSON would not keep. Where it is in the value is on the `cause`: keys are data. */
class NotJsonError extends Error {
  constructor(what: string, path: string) {
    super(
      `The value encodes to ${what}, which JSON does not keep; encode it as JSON, as Schema.toCodecJson(schema) does`,
      { cause: new Error(`at "${path}"`) },
    )
    this.name = 'NotJsonError'
  }
}

/** What `value` is, where `JSON.stringify` would write something else or nothing. */
const unkept = (value: unknown): string | undefined => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : String(value)
  if (typeof value !== 'object') return `a ${typeof value}`
  const tag = Object.prototype.toString.call(value).slice(8, -1)
  if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return `a ${tag}`
  return typeof (value as { readonly toJSON?: unknown }).toJSON === 'function'
    ? `a ${value.constructor?.name ?? 'value'} with its own toJSON`
    : undefined
}

/**
 * Refuses, before anything is written, an encoded value that would be stored
 * as another one: a `Set` is `{}`, and the log could not be read back (#1016).
 * A key holding `undefined` is left out, as JSON reads it.
 */
const asJson = (value: unknown, path = '', within = new Set<unknown>()): unknown => {
  const what = within.has(value) ? 'a value that holds itself' : unkept(value)
  if (what !== undefined) throw new NotJsonError(what, path)
  within.add(value)
  if (Array.isArray(value)) {
    // By index, so a hole is met: JSON writes one as `null`.
    for (let at = 0; at < value.length; at++) asJson(value[at], `${path}[${at}]`, within)
  } else if (value !== null && typeof value === 'object') {
    for (const [key, held] of Object.entries(value))
      if (held !== undefined) asJson(held, path === '' ? key : `${path}.${key}`, within)
  }
  // Only what holds this one counts: the same object twice side by side is not a cycle.
  within.delete(value)
  return value
}

/** Why a result of `runEffect` cannot be recorded as it is, where it cannot. */
const lostResult = (value: unknown): Option.Option<string> => {
  if (value === undefined) return Option.none()
  try {
    JSON.stringify(asJson(value))
    return Option.none()
  } catch (cause) {
    return Option.some(
      `The effect ran and is not run again, but its result cannot be recorded. ${describe(cause)}`,
    )
  }
}

/** A refusal for what JSON does not keep says which; any other says only that it is invalid. */
const notEncoded = (cause: unknown): InvalidOperationError =>
  new InvalidOperationError({
    message: cause instanceof NotJsonError ? cause.message : 'Invalid operation',
    cause,
  })

/**
 * Canonical JSON with sorted object keys. `append` compares encoded bytes for
 * idempotency, so two logically equal operations must encode identically;
 * otherwise a retry with a different key order looks like a conflicting reuse.
 * What JSON does not keep is refused (`asJson`).
 */
const canonicalJson = (value: unknown): string | undefined => {
  const build = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(build)
    if (input !== null && typeof input === 'object') {
      const proto = Object.getPrototypeOf(input)
      if (proto === Object.prototype || proto === null) {
        // No prototype, so a `__proto__` key (which `JSON.parse` makes) is written as a key.
        const out: Record<string, unknown> = Object.create(null)
        for (const key of Object.keys(input).sort()) {
          out[key] = build((input as Record<string, unknown>)[key])
        }
        return out
      }
    }
    return input
  }
  const stable = value === undefined ? undefined : build(asJson(value))
  return stable === undefined ? undefined : JSON.stringify(stable)
}

/**
 * The canonical hash of a stored payload, for the schema-3 migration. A payload
 * that cannot be parsed keeps its legacy hash; a compacted payload has none to
 * read, so its pre-canonical hash cannot be corrected.
 */
const canonicalHash = (input: string): string => {
  try {
    return hashPayload(canonicalJson(JSON.parse(input)) ?? input)
  } catch {
    return hashPayload(input)
  }
}

/** `runEffect`'s `retryFailed`, in either form; a failed record is retried by default. */
const retriesFailed = (
  policy: boolean | ((record: EffectRecord) => boolean) | undefined,
  record: EffectRecord,
): boolean => (policy === undefined ? true : typeof policy === 'boolean' ? policy : policy(record))

const journalError = (message: string, cause: unknown): JournalError =>
  new JournalError({ message, cause })

/**
 * Which entry of a log will not be read. The codec's words may quote the stored
 * value, which is another sender's, so they stay on the error's `cause`.
 */
const unreadEntry = (sequence: unknown, opId: unknown): string =>
  `Could not read the log: entry ${Number(sequence)} (operation ${JSON.stringify(String(opId))}); the error's cause says why`

/** A position the database holds, or the failure of a journal that holds none there. */
const positionOf = <Position>(
  as: (value: number) => Position,
  stored: unknown,
): Effect.Effect<Position, JournalError> =>
  Effect.try({
    try: () => as(Number(stored)),
    catch: cause => journalError(`The journal holds ${String(stored)} as a position`, cause),
  })

/** Fails for a name or key read back as another where it holds a NUL (`holdsNul`). */
const refuseNul = (what: string, text: string): Effect.Effect<void, JournalError> =>
  holdsNul(text)
    ? Effect.fail(journalError(`${what} holds a NUL: ${JSON.stringify(text)}`, undefined))
    : Effect.void

/**
 * `column` of a statement that reads an id back. A row stored before ids refused
 * a NUL fails the statement, naming the id's bytes: some drivers would read it as another.
 */
const wholeId = (sql: SqlClient.SqlClient, column: string) =>
  sql.literal(
    `CASE WHEN instr(${column}, char(0)) > 0 THEN json_extract('{}', 'an id with a NUL, in hex ' || hex(${column})) ELSE ${column} END AS ${column}`,
  )

const asJournalError =
  (message: string) =>
  (cause: unknown): Effect.Effect<never, JournalError> =>
    Effect.fail(journalError(message, cause))

/**
 * Opens the journal over the `SqlClient` in context: SQLite through any
 * `effect/sql` driver, `@effect/sql-sqlite-node` on a server or
 * `@effect/sql-sqlite-wasm` in a browser. `Journal.make` (`foldkit-durable`)
 * is this over a `node:sqlite` file. The connection is the caller's: it
 * lives as long as the layer that provided it. Not exported from either
 * entry, for that reason: they give it as a layer (`service.ts`) or over a
 * file it opens itself (`node.ts`), so the database cannot close under it.
 */
export const makeJournalOn = <
  Operation,
  Snapshot,
  Principal,
  OperationEncoded = unknown,
  SnapshotEncoded = unknown,
>(
  options: JournalStoreOptions<Operation, Snapshot, Principal, OperationEncoded, SnapshotEncoded>,
): Effect.Effect<
  Journal<Operation, Snapshot, Principal, OperationEncoded>,
  JournalError | UnsupportedJournalVersionError,
  SqlClient.SqlClient | Scope.Scope
> => makeShapeEffect(options)

const makeShapeEffect = <
  Operation,
  Snapshot,
  Principal,
  OperationEncoded = unknown,
  SnapshotEncoded = unknown,
>(
  options: JournalStoreOptions<Operation, Snapshot, Principal, OperationEncoded, SnapshotEncoded>,
): Effect.Effect<
  Journal<Operation, Snapshot, Principal, OperationEncoded>,
  JournalError | UnsupportedJournalVersionError,
  SqlClient.SqlClient | Scope.Scope
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    if (options.d1 === true && !isD1Client(sql))
      return yield* Effect.fail(
        journalError(
          'd1: true needs the client of @effect/sql-d1 (D1Client.layer): over another, an append is not written whole',
          undefined,
        ),
      )
    yield* migrate(sql, options.d1 === true)
    if (options.replicaId !== undefined) {
      const decode = resolveCodec(options.operation).decode
      yield* atomically(
        sql,
        options.d1 === true,
        Effect.gen(function* () {
          const legacy = yield* sql<{
            readonly key: string
            readonly op_id: string
            readonly actor_id: string
            readonly input: string | null
          }>`SELECT ${wholeId(sql, 'key')}, ${wholeId(sql, 'op_id')}, ${wholeId(sql, 'actor_id')}, input FROM operations WHERE replica_id IS NULL`
          for (const row of legacy) {
            const replica = yield* Effect.try({
              try: () => {
                if (row.input !== null) return options.replicaId!(decode(JSON.parse(row.input)))
                if (options.legacyReplicaId === undefined)
                  throw new Error('A compacted operation needs legacyReplicaId')
                return options.legacyReplicaId(toOpId(row.op_id))
              },
              catch: cause => journalError('Could not recover a legacy replica', cause),
            })
            const bound = yield* sql<{
              readonly actor_id: string
            }>`SELECT ${wholeId(sql, 'actor_id')} FROM replicas WHERE key = ${row.key} AND replica_id = ${replica}`
            if (bound.length > 0 && bound[0]!.actor_id !== row.actor_id)
              return yield* Effect.fail(
                journalError(`Replica "${replica}" has operations from different actors`, row),
              )
            yield* sql`INSERT OR IGNORE INTO replicas (key, replica_id, actor_id) VALUES (${row.key}, ${replica}, ${row.actor_id})`
            yield* sql`UPDATE operations SET replica_id = ${replica} WHERE key = ${row.key} AND op_id = ${row.op_id}`
          }
        }),
      ).pipe(Effect.catchTag('SqlError', asJournalError('Could not recover legacy replicas')))
    }
    // A sliding change stream: publishing never blocks a commit, and a slow
    // subscriber drops the oldest keys instead of growing memory without bound.
    // A dropped key is a missed wake-up, not missed data; subscribers reconcile
    // from their own cursor.
    const changes = yield* PubSub.sliding<string>(1024)
    // Ending the journal ends its subscription stream, so a forked subscriber
    // cannot outlive the connection.
    yield* Effect.addFinalizer(() => PubSub.shutdown(changes))
    const inFlight = yield* SynchronizedRef.make(
      new Map<string, Deferred.Deferred<unknown, unknown>>(),
    )
    return makeShape(sql, options, changes, inFlight)
  })

/** Where the schema version lives when `PRAGMA user_version` is unavailable (D1). */
const META_VERSION_KEY = 'schema_version'

/**
 * Whether `table` already has `column`. Guards an `ADD COLUMN` a crashed
 * migration may have run before the version was written. The table is one of
 * two literals, never client input; a pragma takes no bound parameters, so
 * this is the one `unsafe` the journal needs besides the version assignment.
 */
const hasColumn = (
  sql: SqlClient.SqlClient,
  table: 'operations' | 'documents',
  column: string,
): Effect.Effect<boolean, SqlError> =>
  Effect.map(sql.unsafe<{ readonly name: string }>(`PRAGMA table_info(${table})`), rows =>
    rows.some(row => row.name === column),
  )

/** The schema version `PRAGMA user_version` holds. */
const readPragmaVersion = (sql: SqlClient.SqlClient): Effect.Effect<number, SqlError> =>
  Effect.map(
    sql<{ readonly user_version: number }>`PRAGMA user_version`,
    version => version[0]?.user_version ?? 0,
  )

/**
 * The schema version `durable_meta` holds. The table is created first, so a
 * missing row — a fresh database, or one whose migration never finished —
 * reads as version 0 and the guarded steps below run (or rerun) safely.
 */
const readMetaVersion = (sql: SqlClient.SqlClient): Effect.Effect<number, JournalError> =>
  Effect.gen(function* () {
    yield* sql`CREATE TABLE IF NOT EXISTS durable_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`
    const rows = yield* sql<{
      readonly value: string
    }>`SELECT value FROM durable_meta WHERE key = ${META_VERSION_KEY}`
    const raw = rows[0]?.value
    if (raw === undefined) return 0
    const version = Number(raw)
    if (!Number.isSafeInteger(version) || version < 0) {
      return yield* Effect.fail(
        new JournalError({ message: `Journal schema version is not a version: ${raw}` }),
      )
    }
    return version
  }).pipe(Effect.catchTag('SqlError', asJournalError('Could not migrate the journal')))

/** Creates or upgrades the tables, keyed by `user_version`, or `durable_meta` on D1. */
const migrate = (
  sql: SqlClient.SqlClient,
  d1: boolean,
): Effect.Effect<void, JournalError | UnsupportedJournalVersionError> =>
  Effect.gen(function* () {
    const current = d1 ? yield* readMetaVersion(sql) : yield* readPragmaVersion(sql)
    // A newer schema was written by a build that may rely on invariants this one
    // does not know; refuse it rather than operating against the wrong layout.
    if (current > SCHEMA_VERSION)
      return yield* Effect.fail(
        new UnsupportedJournalVersionError({
          found: current,
          supported: SCHEMA_VERSION,
          message: `Journal schema ${current} is newer than this build supports (${SCHEMA_VERSION})`,
        }),
      )
    if (current === SCHEMA_VERSION) return
    // One transaction, except on D1, which has none: each step then commits
    // on its own, and rerunning them after a crash is safe (tables `IF NOT
    // EXISTS`, columns guarded, backfills idempotent).
    const upgrade = Effect.gen(function* () {
      if (current < 1) {
        yield* sql`CREATE TABLE IF NOT EXISTS documents (
            key TEXT PRIMARY KEY, cursor INTEGER NOT NULL, snapshot TEXT NOT NULL,
            compact_before INTEGER NOT NULL DEFAULT 0
          )`
        yield* sql`CREATE TABLE IF NOT EXISTS operations (
            key TEXT NOT NULL, op_id TEXT NOT NULL, sequence INTEGER NOT NULL,
            actor_id TEXT NOT NULL, input TEXT,
            PRIMARY KEY (key, op_id), UNIQUE (key, sequence)
          )`
        yield* sql`CREATE TABLE IF NOT EXISTS effects (
            key TEXT PRIMARY KEY, status TEXT NOT NULL, result TEXT, error TEXT
          )`
      }
      if (current < 2) {
        if (!(yield* hasColumn(sql, 'operations', 'payload_hash')))
          yield* sql`ALTER TABLE operations ADD COLUMN payload_hash TEXT`
        // Backfill identities for operations retained from before this column
        // existed, so a later retransmission can still prove its payload. SHA-256
        // is not available in SQL, so the rows are hashed in JavaScript. The
        // schema-3 step below recomputes these canonically.
        const retained = yield* sql<{
          readonly key: string
          readonly op_id: string
          readonly input: string
        }>`SELECT key, op_id, input FROM operations WHERE input IS NOT NULL`
        yield* Effect.forEach(
          retained,
          row =>
            sql`UPDATE operations SET payload_hash = ${hashPayload(String(row.input))} WHERE key = ${row.key} AND op_id = ${row.op_id}`,
          { discard: true },
        )
      }
      if (current < 3) {
        // Hashes written before canonical encoding would make a compacted row
        // reject a retry with a different key order. Recompute every retained
        // payload's hash canonically; an already-compacted row keeps its legacy
        // hash because its payload is gone.
        const retained = yield* sql<{
          readonly key: string
          readonly op_id: string
          readonly input: string
        }>`SELECT key, op_id, input FROM operations WHERE input IS NOT NULL`
        yield* Effect.forEach(
          retained,
          row =>
            sql`UPDATE operations SET payload_hash = ${canonicalHash(String(row.input))} WHERE key = ${row.key} AND op_id = ${row.op_id}`,
          { discard: true },
        )
      }
      if (current < 4) {
        // The snapshot may lag the cursor by up to `snapshotEvery` commits; this
        // is the sequence it was written at. Every earlier snapshot was current.
        if (!(yield* hasColumn(sql, 'documents', 'snapshot_cursor')))
          yield* sql`ALTER TABLE documents ADD COLUMN snapshot_cursor INTEGER NOT NULL DEFAULT 0`
        yield* sql`UPDATE documents SET snapshot_cursor = cursor`
      }
      if (current < 5) {
        yield* sql`CREATE TABLE IF NOT EXISTS epochs (key TEXT PRIMARY KEY, epoch TEXT NOT NULL)`
        yield* sql`CREATE TABLE IF NOT EXISTS replicas (
            key TEXT NOT NULL, replica_id TEXT NOT NULL, actor_id TEXT NOT NULL,
            PRIMARY KEY (key, replica_id)
          )`
      }
      if (current < 6) {
        if (!(yield* hasColumn(sql, 'operations', 'replica_id')))
          yield* sql`ALTER TABLE operations ADD COLUMN replica_id TEXT`
        const documents = yield* sql<{ readonly key: string }>`SELECT key FROM documents`
        yield* Effect.forEach(
          documents,
          row =>
            sql`INSERT OR IGNORE INTO epochs (key, epoch) VALUES (${row.key}, ${globalThis.crypto.randomUUID()})`,
          { discard: true },
        )
      }
      if (current < 7) {
        // Prefixed: `IF NOT EXISTS` would quietly adopt an application's own
        // `cursors` table in a shared database.
        yield* sql`CREATE TABLE IF NOT EXISTS foldkit_durable_cursors (
            key TEXT NOT NULL, name TEXT NOT NULL, epoch TEXT NOT NULL, cursor INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0, first_failed_at INTEGER, failed_at INTEGER,
            PRIMARY KEY (key, name)
          )`
        yield* sql`CREATE TABLE IF NOT EXISTS foldkit_durable_parked (
            key TEXT NOT NULL, name TEXT NOT NULL, op_id TEXT NOT NULL, epoch TEXT NOT NULL,
            sequence INTEGER NOT NULL, input TEXT NOT NULL, error TEXT NOT NULL,
            PRIMARY KEY (key, name, op_id)
          )`
      }
      if (d1) {
        yield* sql`INSERT INTO durable_meta (key, value) VALUES (${META_VERSION_KEY}, ${String(SCHEMA_VERSION)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      } else {
        // A literal, not a bound parameter: SQLite rejects a placeholder in a
        // PRAGMA assignment. Built from SCHEMA_VERSION so the two cannot drift.
        yield* sql.unsafe(`PRAGMA user_version = ${SCHEMA_VERSION}`)
      }
    })
    yield* d1 ? upgrade : sql.withTransaction(upgrade)
  }).pipe(Effect.catchTag('SqlError', asJournalError('Could not migrate the journal')))

/**
 * One transaction, except on D1, which has none: run the unit directly.
 * Every unit the journal runs this way stays correct without one —
 * idempotent writes, constraint-checked commits, re-checked reads — except
 * as the `d1` option documents.
 */
const atomically = <A, E, R>(
  sql: SqlClient.SqlClient,
  d1: boolean,
  unit: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | SqlError, R> => (d1 ? unit : sql.withTransaction(unit))

/** How `@effect/sql-d1` marks its client, in every version since 4.0.0. */
const D1_CLIENT = '~@effect/sql-d1/D1Client'

/** The rows each of `Statements` answers. */
type Answers<Statements extends ReadonlyArray<Statement<any>>> = {
  readonly [At in keyof Statements]: Effect.Success<Statements[At]>
}

/**
 * D1's client, whose `batch` D1 runs whole. Another client's may run its
 * statements one by one, where a refusal between two would leave the first: it
 * is refused, never fallen back to.
 */
const isD1Client = (
  sql: SqlClient.SqlClient,
): sql is SqlClient.SqlClient & {
  readonly batch: (
    statements: ReadonlyArray<Statement<any>>,
  ) => Effect.Effect<ReadonlyArray<unknown>, SqlError>
} => D1_CLIENT in sql

/**
 * Runs `statements` as one: D1's batch, or one by one in the transaction the
 * caller is in (`atomically`). What is read so is what was stored at one
 * moment, so a decision reads all it asks in one call.
 */
const together = <const Statements extends ReadonlyArray<Statement<any>>>(
  sql: SqlClient.SqlClient,
  statements: Statements,
): Effect.Effect<Answers<Statements>, SqlError> =>
  // cast: both answer each statement's rows in the statements' order, which neither's type says of a tuple not yet known.
  (isD1Client(sql) ? sql.batch(statements) : Effect.all(statements)) as Effect.Effect<
    Answers<Statements>,
    SqlError
  >

/**
 * Serializable: every append, and every unit that reads and writes, runs in
 * `sql.withTransaction` (`atomically`, `commitDurably`), and SQLite lets one
 * connection write at a time; a second connection whose snapshot went stale
 * fails with SQLITE_BUSY rather than commit over it. `validate`, `authorize`,
 * `reduce` and `judge` all run inside that transaction.
 */
const SQLITE_STORE: JournalStore = {
  name: 'SQLite journal',
  isolation: 'serializable',
  isolates: 'transaction',
  parentRowLock: false,
}

/**
 * Serializable, per statement. D1 is SQLite behind one writer, so each
 * statement, and each batch, which is one transaction, runs as if alone; the
 * Drizzle writer declares D1 the same way. But D1 has no transaction a read
 * and a later write share (`atomically` runs the unit directly), so
 * `validate`, `authorize` and `judge` read the latest committed snapshot in
 * one round trip and the append lands in another: nothing spans the two, and
 * a rule judged from that read is refused (`isolates: 'statement'`). The
 * `sequence`, replica and operation uniqueness constraints make a commit that
 * lost a race fail and decide again (`commitDurably`'s retry), which keeps
 * the order but is not a lock. A Durable Object routing the appends runs one
 * request at a time only until it awaits I/O other than its own storage,
 * which a D1 call is, so it is not claimed to serialize them either.
 */
const D1_STORE: JournalStore = {
  name: 'D1 journal',
  isolation: 'serializable',
  isolates: 'statement',
  parentRowLock: false,
}

/**
 * How many times a D1 commit retries on a uniqueness conflict before failing.
 * Each round of a race has one winner, so n concurrent writers can make one
 * lose n - 1 times: this bounds the writers one document takes at once.
 */
const MAX_COMMIT_RETRIES = 64

/**
 * Whether a storage failure is a uniqueness conflict a retried commit can
 * win: a typed violation, or constraint text carried as an unclassified
 * error. Drivers wrap the database's message in layers of causes — D1's
 * `UNIQUE constraint failed` arrives three deep — so the text is read down
 * the whole chain.
 */
const causesText = (error: unknown): string => {
  let text = ''
  let current = error
  const seen = new Set<unknown>()
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current)
    text += `\n${current.message}`
    current = (current as { readonly cause?: unknown }).cause
  }
  return text
}

/** Whether retrying the failed commit can win a uniqueness race. */
const isConstraintViolation = (error: SqlError): boolean => {
  const reason = error.reason
  return (
    reason._tag === 'UniqueViolation' ||
    reason._tag === 'ConstraintError' ||
    (reason._tag === 'UnknownError' && /constraint failed/i.test(causesText(reason)))
  )
}

interface OperationRow {
  readonly actor_id: string
  readonly op_id: string
  readonly sequence: number
  readonly input: string | null
  readonly payload_hash: string | null
}

interface EffectRow {
  readonly key: string
  readonly status: string
  readonly result: string | null
  readonly error: string | null
}

const makeShape = <
  Operation,
  Snapshot,
  Principal,
  OperationEncoded = unknown,
  SnapshotEncoded = unknown,
>(
  sql: SqlClient.SqlClient,
  options: JournalStoreOptions<Operation, Snapshot, Principal, OperationEncoded, SnapshotEncoded>,
  changes: PubSub.PubSub<string>,
  inFlight: SynchronizedRef.SynchronizedRef<Map<string, Deferred.Deferred<unknown, unknown>>>,
): Journal<Operation, Snapshot, Principal, OperationEncoded> => {
  type Shape = Journal<Operation, Snapshot, Principal, OperationEncoded>

  // Resolve a `Schema.Codec` to its function pair once, not on every append:
  // `Schema.decodeUnknownSync` compiles the schema each time it is called.
  const operationCodec: Codec<Operation, OperationEncoded> = resolveCodec(options.operation)
  const snapshotCodec: Codec<Snapshot, SnapshotEncoded> = resolveCodec(options.snapshot)

  const snapshotEvery = options.snapshotEvery ?? 1
  if (!Number.isSafeInteger(snapshotEvery) || snapshotEvery < 1)
    throw new Error('Journal: snapshotEvery must be a positive integer')
  const d1 = options.d1 === true

  /**
   * A document's state at its cursor, the sequence its stored snapshot was written at, and
   * the operation committed at the cursor. The epoch may be one asked for before the first commit.
   */
  interface Current {
    readonly snapshot: Snapshot
    readonly cursor: Cursor
    readonly snapshotCursor: number
    readonly last: string | null
    readonly epoch: string | null
  }
  /**
   * The state of each document this journal last read or committed, the most recent few
   * hundred. A hit needs the stored cursor, snapshot cursor, last operation and epoch to
   * match, so another connection's commit or reset invalidates it even if a new history
   * reuses the same cursor and operation id.
   */
  const current = new Map<string, Current>()
  const remember = (key: string, state: Current): void => {
    current.delete(key)
    current.set(key, state)
    if (current.size > CACHED_DOCUMENTS) current.delete(current.keys().next().value!)
  }

  /**
   * What says the state of `key`, for a caller to ask in one `together` with whatever else it
   * decides by: read in several round trips on D1, a reset or a compaction between two of them
   * would give a state that never was. The snapshot and the operations since are answered only
   * where `cached` is not that state.
   */
  const stateStatements = (key: DocumentId, cached: Current | undefined) => {
    const isCached =
      cached === undefined
        ? sql.literal('0')
        : sql`(d.cursor = ${cached.cursor} AND d.snapshot_cursor = ${cached.snapshotCursor} AND (SELECT op_id FROM operations WHERE key = d.key AND sequence = d.cursor) IS ${cached.last} AND (SELECT epoch FROM epochs WHERE key = d.key) IS ${cached.epoch})`
    return [
      sql<{ readonly epoch: string }>`SELECT epoch FROM epochs WHERE key = ${key}`,
      sql<{
        readonly cursor: number
        readonly snapshot_cursor: number
        readonly compact_before: number
        readonly last: string | null
      }>`SELECT d.cursor, d.snapshot_cursor, d.compact_before, o.op_id AS last FROM documents d LEFT JOIN operations o ON o.key = d.key AND o.sequence = d.cursor WHERE d.key = ${key}`,
      sql<{
        readonly snapshot: string
      }>`SELECT d.snapshot FROM documents d WHERE d.key = ${key} AND NOT ${isCached}`,
      sql<{
        readonly input: string
      }>`SELECT o.input FROM documents d JOIN operations o ON o.key = d.key AND o.sequence > d.snapshot_cursor AND o.sequence <= d.cursor WHERE d.key = ${key} AND NOT ${isCached} ORDER BY o.sequence`,
    ] as const
  }
  type StateRows = Answers<ReturnType<typeof stateStatements>>

  /**
   * The document's state at its cursor, of what `stateStatements` answered: the remembered
   * one, or the stored snapshot with the operations since replayed. Compaction never removes
   * an operation the stored snapshot has not folded in.
   */
  const stateOf = (
    key: DocumentId,
    cached: Current | undefined,
    [epochs, documents, snapshots, since]: StateRows,
  ): Effect.Effect<Current, JournalError> => {
    const epoch = epochs[0] === undefined ? null : String(epochs[0].epoch)
    const document = documents[0]
    if (document === undefined)
      return Effect.succeed({
        snapshot: options.empty(),
        cursor: toCursor(0),
        snapshotCursor: 0,
        last: null,
        epoch,
      })
    const stored = snapshots[0]
    if (stored === undefined && cached !== undefined) return Effect.succeed(cached)
    return Effect.try({
      try: () => {
        const found: Current = {
          snapshot: since.reduce(
            (state, operation) =>
              options.reduce(state, operationCodec.decode(JSON.parse(String(operation.input)))),
            snapshotCodec.decode(JSON.parse(String(stored!.snapshot))),
          ),
          cursor: toCursor(Number(document.cursor)),
          snapshotCursor: Number(document.snapshot_cursor),
          last: document.last === null ? null : String(document.last),
          epoch,
        }
        remember(key, found)
        return found
      },
      catch: cause => journalError('Could not load the snapshot', cause),
    })
  }

  /** The document's state, with the epoch it is of. */
  const stateNow = (key: DocumentId) =>
    atomically(
      sql,
      d1,
      Effect.suspend(() => {
        const cached = current.get(key)
        return Effect.flatMap(together(sql, stateStatements(key, cached)), rows =>
          stateOf(key, cached, rows),
        )
      }),
    ).pipe(Effect.catchTag('SqlError', asJournalError('Could not load the snapshot')))

  const load: Shape['load'] = Effect.fn('Journal.load')(function* (key: DocumentId) {
    yield* Effect.annotateCurrentSpan({ key })
    const { snapshot, cursor } = yield* stateNow(key)
    return { snapshot, cursor }
  })

  const cursor: Shape['cursor'] = Effect.fn('Journal.cursor')(function* (key: DocumentId) {
    yield* Effect.annotateCurrentSpan({ key })
    const rows = yield* sql<{
      readonly cursor: number
    }>`SELECT cursor FROM documents WHERE key = ${key}`.pipe(
      Effect.catchTag('SqlError', asJournalError('Could not read the cursor')),
    )
    return yield* positionOf(toCursor, rows[0]?.cursor ?? 0)
  })

  const epoch: Shape['epoch'] = Effect.fn('Journal.epoch')(function* (key: DocumentId) {
    yield* Effect.annotateCurrentSpan({ key })
    const read = sql<{ readonly epoch: string }>`SELECT epoch FROM epochs WHERE key = ${key}`
    // Read first: an exchange asks every time, and only the first ever needs to write.
    const rows = yield* read.pipe(
      Effect.flatMap(found =>
        found.length > 0
          ? Effect.succeed(found)
          : atomically(
              sql,
              d1,
              sql`INSERT OR IGNORE INTO epochs (key, epoch) VALUES (${key}, ${globalThis.crypto.randomUUID()})`.pipe(
                Effect.andThen(read),
              ),
            ),
      ),
      Effect.catchTag('SqlError', asJournalError('Could not read the epoch')),
    )
    return String(rows[0]!.epoch)
  })

  const floor: Shape['floor'] = Effect.fn('Journal.floor')(function* (key: DocumentId) {
    yield* Effect.annotateCurrentSpan({ key })
    const rows = yield* sql<{
      readonly compact_before: number
    }>`SELECT compact_before FROM documents WHERE key = ${key}`.pipe(
      Effect.catchTag('SqlError', asJournalError('Could not read the compaction floor')),
    )
    return yield* positionOf(toSequence, rows[0]?.compact_before ?? 0)
  })

  const read: Shape['read'] = Effect.fn('Journal.read')(function* (
    key: DocumentId,
    after: Cursor,
    options?: { readonly limit?: number },
  ) {
    const limit = options?.limit ?? -1
    if (limit !== -1 && (!Number.isSafeInteger(limit) || limit < 1))
      return yield* Effect.die(new Error('Journal.read: limit must be a positive integer'))
    yield* Effect.annotateCurrentSpan({ key, after })
    // As one, so neither a compaction nor a reset lands between the floor check and the
    // read and leaves a tail that starts late. Below the floor no page is asked.
    const rows = yield* atomically(
      sql,
      d1,
      Effect.gen(function* () {
        const from = Number.isSafeInteger(after) ? after : 0
        const [documents, page] = yield* together(sql, [
          sql<{
            readonly cursor: number
            readonly compact_before: number
          }>`SELECT cursor, compact_before FROM documents WHERE key = ${key}`,
          sql<OperationRow>`SELECT ${wholeId(sql, 'actor_id')}, ${wholeId(sql, 'op_id')}, sequence, input FROM operations WHERE key = ${key} AND sequence > ${from} AND input IS NOT NULL AND ${from} >= (SELECT compact_before FROM documents WHERE key = ${key}) ORDER BY sequence LIMIT ${limit}`,
        ])
        const cursor = yield* positionOf(toCursor, documents[0]?.cursor ?? 0)
        if (!Number.isSafeInteger(after) || after < 0 || after > cursor)
          return yield* Effect.fail(
            new InvalidCursorError({
              after,
              cursor,
              message: `Cursor ${after} is outside [0, ${cursor}]`,
            }),
          )
        // Compaction removes the payloads a cursor below the floor would need. Fail
        // closed rather than returning a tail that silently starts late.
        const floor = yield* positionOf(toSequence, documents[0]?.compact_before ?? 0)
        if (after < floor)
          return yield* Effect.fail(
            new CompactedCursorError({
              after,
              floor,
              cursor,
              message: `Cursor ${after} is below the compaction floor ${floor}`,
            }),
          )
        return page
      }),
    ).pipe(Effect.catchTag('SqlError', asJournalError('Could not read the log')))
    return yield* Effect.forEach(rows, row =>
      Effect.try({
        try: () => ({
          operation: operationCodec.decode(JSON.parse(String(row.input))),
          opId: toOpId(String(row.op_id)),
          sequence: toSequence(Number(row.sequence)),
          actorId: toActorId(String(row.actor_id)),
        }),
        catch: cause => journalError(unreadEntry(row.sequence, row.op_id), cause),
      }),
    )
  })

  /** An operation as stored: canonical JSON, so equal operations are equal text. */
  const encodeCanonical = (value: Operation) =>
    Effect.try({
      try: () => {
        const json = canonicalJson(operationCodec.encode(value))
        if (json === undefined) throw new Error('operation encoded to no JSON value')
        return json
      },
      catch: notEncoded,
    })

  /** What a payload is compared by: `encode(decode(input))` unless the codec says otherwise. */
  const compared = operationCodec.compared

  interface PreparedOperation {
    readonly operation: Operation
    readonly opId: OpId
    readonly actorId: ActorId
    /** What is stored: the decoded operation, encoded. */
    readonly encoded: string
    /** What a retransmission is compared by, and what `payloadHash` hashes. */
    readonly compared: string
    readonly payloadHash: string
  }

  /**
   * Breaks a constraint, and so the batch it is in, where a `reset` ended `epoch`
   * after the state was read: what was decided over that history is not written
   * into the next. Inside a transaction it never does.
   */
  const stillIn = (key: DocumentId, epoch: string) =>
    sql`INSERT INTO epochs (key, epoch) SELECT ${key}, NULL WHERE NOT EXISTS (SELECT 1 FROM epochs WHERE key = ${key} AND epoch = ${epoch})`

  /** On D1, runs `unit` again where another writer landed first: it reads, and decides, afresh. */
  const retryingConflicts = <A, E extends { readonly _tag: string }>(
    unit: Effect.Effect<A, E | SqlError>,
  ) =>
    Effect.retry(unit, {
      while: error => isSqlError(error) && isConstraintViolation(error),
      times: MAX_COMMIT_RETRIES,
      // Spaced and jittered, so the losers of one round do not all meet again.
      schedule: Schedule.jittered(Schedule.spaced('5 millis')),
    })

  interface AppendOutcome {
    readonly result: AppendResult<Operation>
    readonly changed: boolean
  }

  const prepare = (
    key: DocumentId,
    input: OperationEncoded,
    principal: Principal,
  ): Effect.Effect<PreparedOperation, InvalidOperationError> =>
    Effect.gen(function* () {
      const operation = yield* Effect.try({
        try: () => operationCodec.decode(input),
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      const opId = yield* Effect.try({
        try: () => options.opId(operation),
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      const actorId = yield* Effect.try({
        try: () => options.actorId(principal),
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      const encoded = yield* encodeCanonical(operation)
      const comparedJson =
        compared === undefined
          ? encoded
          : yield* Effect.try({
              try: () => {
                const json = canonicalJson(compared(input))
                if (json === undefined) throw new Error('compared gave no JSON value')
                return json
              },
              catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
            })
      return {
        operation,
        opId,
        actorId,
        encoded,
        compared: comparedJson,
        payloadHash: hashPayload(comparedJson),
      }
    })

  /**
   * Commits one prepared operation. Runs inside a transaction and never publishes; the
   * state it commits goes into `working`, for the cache once the transaction commits.
   */
  const commitPrepared = (
    key: DocumentId,
    prepared: PreparedOperation,
    principal: Principal,
    working: Map<string, Current>,
  ) =>
    Effect.gen(function* () {
      const { operation, opId, actorId, encoded, payloadHash } = prepared
      const conflict = (): IdentityConflictError =>
        new IdentityConflictError({
          opId,
          message: `Operation "${opId}" was reused with different data or actor`,
        })
      const named = Result.try({
        try: () => options.replicaId?.(operation) ?? null,
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      const replica = Result.getOrElse(named, () => null)
      const pending = working.get(key)
      const cached = pending ?? current.get(key)
      // All the decision reads, as one: whatever is answered, refusals too, is the answer
      // over what the document held at one moment.
      const [prior, bound, ...rows] = yield* together(sql, [
        sql<OperationRow>`SELECT ${wholeId(sql, 'actor_id')}, ${wholeId(sql, 'op_id')}, sequence, input, payload_hash FROM operations WHERE key = ${key} AND op_id = ${opId}`,
        sql<{
          readonly actor_id: string
        }>`SELECT ${wholeId(sql, 'actor_id')} FROM replicas WHERE key = ${key} AND replica_id = ${replica}`,
        ...stateStatements(key, cached),
      ])
      if (prior.length > 0) {
        const row = prior[0]!
        const sequence = yield* positionOf(toSequence, row.sequence)
        const priorActor = toActorId(String(row.actor_id))
        if (row.input !== null) {
          // Compare what was sent, by its canonical hash: the stored input is the
          // stamped operation, and a retransmission with a different key order is
          // the same operation. A row without a hash is compared by its canonical
          // form. A stored row that will not read is the server's failure, not the
          // sender's: a `JournalError`, carrying the codec's own cause.
          const same =
            row.payload_hash !== null
              ? row.payload_hash === payloadHash
              : (yield* Effect.try({
                  try: () => {
                    const stored = JSON.parse(String(row.input)) as OperationEncoded
                    return canonicalJson(compared === undefined ? stored : compared(stored))
                  },
                  catch: cause => journalError('Could not read a committed operation', cause),
                })) === prepared.compared
          if (!same || priorActor !== actorId) return yield* Effect.fail(conflict())
          const stored = yield* Effect.try({
            try: () => operationCodec.decode(JSON.parse(String(row.input))),
            catch: cause => journalError('Could not read a committed operation', cause),
          })
          return {
            result: {
              _tag: 'Committed' as const,
              committed: { operation: stored, opId, sequence, actorId: priorActor },
            },
            changed: false,
          }
        }
        // The payload was compacted away. Answer idempotently from the stored
        // identity, but never rebuild a committed operation from the
        // retransmitted content: it may not be what was committed.
        if (
          priorActor !== actorId ||
          (row.payload_hash !== null && row.payload_hash !== payloadHash)
        )
          return yield* Effect.fail(conflict())
        return {
          result: { _tag: 'AlreadyCommitted' as const, opId, sequence, actorId: priorActor },
          changed: false,
        }
      }
      if (Result.isFailure(named)) return yield* Effect.fail(named.failure)
      // Written with the operation: a refused one must leave nothing behind.
      const binds = replica !== null && bound.length === 0
      if (bound.length > 0 && String(bound[0]!.actor_id) !== actorId)
        return yield* Effect.fail(
          new OperationRejectedError({
            opId,
            message: `Operation "${opId}" names a replica another actor holds`,
          }),
        )
      // A stored state that no longer loads is the server's failure, not this operation's:
      // it stays a `JournalError`, which a caller retries rather than rejecting the edit.
      const state = pending ?? (yield* stateOf(key, cached, rows))
      const { snapshot, cursor, snapshotCursor } = state
      const validation = yield* Effect.try({
        try: () => options.validate?.({ key, principal, operation, snapshot, cursor }),
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      if (validation !== undefined) yield* validation
      const decision = yield* Effect.try({
        try: () => options.authorize?.({ key, principal, operation, snapshot }) ?? true,
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      // `allowed` distinguishes the refusal object from an Effect; a boolean
      // and an object are the only two non-suspended answers.
      const settled =
        typeof decision === 'boolean' || 'allowed' in decision ? decision : yield* decision
      if (settled !== true) {
        const reason = settled === false ? undefined : settled.reason
        return yield* Effect.fail(
          new OperationRejectedError({
            opId,
            message:
              reason === undefined
                ? `Operation "${opId}" was refused by authorization`
                : `Operation "${opId}" was refused by authorization: ${reason}`,
            ...(reason === undefined ? {} : { reason }),
          }),
        )
      }
      if (cursor === LAST_POSITION)
        return yield* Effect.fail(
          new JournalFullError({
            opId,
            cursor,
            message: `Operation "${opId}" has no place: the document is at ${cursor}, the last there is`,
          }),
        )
      const sequence = toSequence(cursor + 1)
      const stamped =
        options.stamp === undefined
          ? operation
          : yield* Effect.try({
              try: () => {
                const value = options.stamp!(operation, { sequence, actorId })
                if (options.opId(value) !== opId)
                  throw new Error(`stamp changed the operation's identity from "${opId}"`)
                return value
              },
              catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
            })
      const input = stamped === operation ? encoded : yield* encodeCanonical(stamped)
      const reduced = yield* Effect.try({
        try: () => options.reduce(snapshot, stamped),
        catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
      })
      if (options.judge !== undefined) {
        const judged = yield* Effect.try({
          try: () =>
            options.judge!({
              key,
              principal,
              operation: stamped,
              before: snapshot,
              after: reduced,
            }),
          catch: cause => new InvalidOperationError({ message: 'Invalid operation', cause }),
        })
        if (judged !== true)
          return yield* Effect.fail(
            new OperationRejectedError({
              opId,
              message: `Operation "${opId}" breaks the law "${judged.rule}": ${judged.message}`,
              reason: judged.message,
              rule: judged.rule,
              path: judged.path,
            }),
          )
      }
      const encodeSnapshot = (value: Snapshot) =>
        Effect.try({
          try: () => JSON.stringify(asJson(snapshotCodec.encode(value))),
          catch: notEncoded,
        })
      const writes = sequence - snapshotCursor >= snapshotEvery
      // Encoded before anything is written: a snapshot that will not encode refuses the operation.
      // A first commit that does not write its snapshot starts the row from the empty one.
      const stored = writes
        ? { snapshot: yield* encodeSnapshot(reduced), at: Number(sequence) }
        : cursor === 0
          ? { snapshot: yield* encodeSnapshot(snapshot), at: 0 }
          : undefined
      const epoch = state.epoch ?? globalThis.crypto.randomUUID()
      // Every rule has passed: from here nothing refuses, and what is written lands
      // together, in the append's transaction or, on D1, as the one batch it runs whole.
      // Another actor who bound the replica meanwhile fails the insert, and so all of it;
      // the retry reads that binding and refuses.
      yield* together(sql, [
        state.epoch === null
          ? sql`INSERT INTO epochs (key, epoch) VALUES (${key}, ${epoch})`
          : stillIn(key, epoch),
        ...(binds
          ? [
              sql`INSERT INTO replicas (key, replica_id, actor_id) VALUES (${key}, ${replica}, ${actorId})`,
            ]
          : []),
        sql`INSERT INTO operations (key, op_id, sequence, actor_id, input, payload_hash, replica_id) VALUES (${key}, ${opId}, ${sequence}, ${actorId}, ${input}, ${payloadHash}, ${replica})`,
        stored === undefined
          ? sql`UPDATE documents SET cursor = ${sequence} WHERE key = ${key}`
          : sql`INSERT INTO documents (key, cursor, snapshot, snapshot_cursor) VALUES (${key}, ${sequence}, ${stored.snapshot}, ${stored.at}) ON CONFLICT(key) DO UPDATE SET cursor = excluded.cursor, snapshot = excluded.snapshot, snapshot_cursor = excluded.snapshot_cursor`,
      ])
      working.set(key, {
        snapshot: reduced,
        cursor: toCursor(sequence),
        snapshotCursor: writes ? sequence : snapshotCursor,
        last: opId,
        epoch,
      })
      return {
        result: {
          _tag: 'Committed' as const,
          committed: { operation: stamped, opId, sequence, actorId },
        },
        changed: true,
      }
    })

  /**
   * One prepared operation committed, with the state it committed for the
   * cache once the commit stands. Fresh per attempt: a retried commit
   * re-reads everything rather than reusing what a conflict invalidated.
   */
  const commitOnce = (
    key: DocumentId,
    prepared: PreparedOperation,
    principal: Principal,
  ): Effect.Effect<
    { readonly outcome: AppendOutcome; readonly working: Map<string, Current> },
    AppendError | SqlError
  > =>
    Effect.gen(function* () {
      const working = new Map<string, Current>()
      const outcome = yield* commitPrepared(key, prepared, principal, working)
      return { outcome, working }
    })

  /** Remembers what a stood commit decided, for the cache. Runs after the commit. */
  const settleCommit = (committed: {
    readonly outcome: AppendOutcome
    readonly working: Map<string, Current>
  }): AppendOutcome => {
    for (const [document, state] of committed.working) remember(document, state)
    return committed.outcome
  }

  /** Remembers what a stood batch decided, for the cache. Runs after the commit. */
  const settleBatch = (
    committed: ReadonlyArray<{
      readonly outcome: AppendOutcome
      readonly working: Map<string, Current>
    }>,
  ): ReadonlyArray<AppendOutcome> => {
    for (const { working } of committed)
      for (const [document, state] of working) remember(document, state)
    return committed.map(entry => entry.outcome)
  }

  /**
   * Commits durably: one transaction everywhere, whole-commit retries on D1.
   * A uniqueness conflict lost a race — the sequence, the replica binding,
   * or the operation id landed first — so the next attempt re-reads the
   * cursor and replays the decision. Anything else, a refused or invalid
   * operation, fails at once.
   */
  const commitDurably = (
    key: DocumentId,
    prepared: PreparedOperation,
    principal: Principal,
  ): Effect.Effect<AppendOutcome, AppendError | SqlError> => {
    const unit = commitOnce(key, prepared, principal).pipe(Effect.map(settleCommit))
    // Before a commit was one batch, a crash on D1 between its statements could leave
    // documents.cursor behind MAX(operations.sequence); heal such a database before retrying.
    const healCursor =
      sql`UPDATE documents SET cursor = (SELECT COALESCE(MAX(sequence), 0) FROM operations WHERE key = ${key}) WHERE key = ${key} AND cursor < (SELECT COALESCE(MAX(sequence), 0) FROM operations WHERE key = ${key})`.pipe(
        Effect.asVoid,
        Effect.ignore,
      )
    return d1
      ? unit.pipe(
          Effect.tapErrorTag('SqlError', error =>
            isConstraintViolation(error) ? healCursor : Effect.void,
          ),
          retryingConflicts,
        )
      : sql.withTransaction(unit)
  }

  // Publish and observe only after the transaction committed, so a subscriber
  // never sees a change that could still roll back.
  const announce = (key: DocumentId, outcome: AppendOutcome): Effect.Effect<void> => {
    if (!outcome.changed || outcome.result._tag !== 'Committed') return Effect.void
    return Effect.all([
      Metric.update(journalMetrics.appends, 1),
      Effect.logDebug('journal append', {
        key,
        opId: outcome.result.committed.opId,
        sequence: outcome.result.committed.sequence,
      }),
      PubSub.publish(changes, key),
    ]).pipe(Effect.asVoid)
  }

  const append: Shape['append'] = Effect.fn('Journal.append')(function* (
    key: DocumentId,
    input: OperationEncoded,
    principal: Principal,
  ) {
    const prepared = yield* prepare(key, input, principal)
    yield* Effect.annotateCurrentSpan({ key, opId: prepared.opId })
    const outcome = yield* commitDurably(key, prepared, principal).pipe(
      Effect.catchTag('SqlError', asJournalError('Could not append the operation')),
    )
    yield* announce(key, outcome)
    return outcome.result
  })

  const appendAll: Shape['appendAll'] = Effect.fn('Journal.appendAll')(function* (
    key: DocumentId,
    inputs: ReadonlyArray<OperationEncoded>,
    principal: Principal,
  ) {
    if (inputs.length === 0) return []
    const prepared = yield* Effect.forEach(inputs, input => prepare(key, input, principal))
    // One transaction, so the batch commits atomically and in order. On D1
    // there is none: each operation commits (and retries) on its own.
    const outcomes = yield* (
      d1
        ? Effect.forEach(prepared, entry => commitDurably(key, entry, principal), {
            concurrency: 1,
          })
        : sql
            .withTransaction(
              Effect.forEach(prepared, entry => commitOnce(key, entry, principal), {
                concurrency: 1,
              }),
            )
            .pipe(Effect.map(settleBatch))
    ).pipe(Effect.catchTag('SqlError', asJournalError('Could not append the operations')))
    yield* Effect.forEach(outcomes, outcome => announce(key, outcome), { discard: true })
    return outcomes.map(outcome => outcome.result)
  })

  const compact: Shape['compact'] = Effect.fn('Journal.compact')(function* (
    key: DocumentId,
    through: Sequence,
  ) {
    yield* Effect.annotateCurrentSpan({ key, through })
    yield* atomically(
      sql,
      d1,
      Effect.gen(function* () {
        const cached = current.get(key)
        const rows = yield* together(sql, stateStatements(key, cached))
        const [epochs, documents] = rows
        const cursor = yield* positionOf(toCursor, documents[0]?.cursor ?? 0)
        const compactBefore = yield* positionOf(toSequence, documents[0]?.compact_before ?? 0)
        if (!Number.isSafeInteger(through) || through < compactBefore || through > cursor)
          return yield* Effect.fail(
            new InvalidCompactionError({
              through,
              cursor,
              floor: compactBefore,
              message: `Cannot compact "${key}" through ${through}`,
            }),
          )
        // The stored snapshot must hold everything compacted away, so a lagging one
        // is written at the cursor first.
        const lagging =
          Number(documents[0]?.snapshot_cursor ?? 0) < through
            ? yield* stateOf(key, cached, rows)
            : undefined
        const encoded =
          lagging === undefined
            ? undefined
            : yield* Effect.try({
                try: () => JSON.stringify(asJson(snapshotCodec.encode(lagging.snapshot))),
                catch: cause => journalError('Could not compact', cause),
              })
        // Another compaction may land first, on D1: neither the snapshot nor the floor goes back
        // over payloads it removed.
        yield* together(sql, [
          ...epochs.map(({ epoch }) => stillIn(key, String(epoch))),
          ...(encoded === undefined
            ? []
            : [
                sql`UPDATE documents SET snapshot = ${encoded}, snapshot_cursor = ${cursor} WHERE key = ${key} AND snapshot_cursor < ${cursor}`,
              ]),
          sql`UPDATE operations SET input = NULL WHERE key = ${key} AND sequence <= ${through}`,
          sql`UPDATE documents SET compact_before = MAX(compact_before, ${through}) WHERE key = ${key}`,
        ])
        if (lagging !== undefined) remember(key, { ...lagging, snapshotCursor: cursor })
      }),
    ).pipe(
      unit => (d1 ? retryingConflicts(unit) : unit),
      Effect.catchTag('SqlError', asJournalError('Could not compact')),
    )
    yield* Metric.update(journalMetrics.compactions, 1)
    yield* Effect.logDebug('journal compact', { key, through })
  })

  const vacuum: Shape['vacuum'] = Effect.fn('Journal.vacuum')(function* () {
    // D1 auto-vacuums: there is no file to rebuild and no WAL to checkpoint,
    // so there is nothing to do and nothing to report.
    if (d1) return
    yield* Effect.gen(function* () {
      yield* sql`VACUUM`
      // The client runs in WAL mode, where the rebuilt pages sit in the log until a
      // checkpoint writes them back and the file can be truncated. A reader elsewhere
      // blocks that, which SQLite reports as a row rather than an error.
      const [checkpoint] = yield* sql<{
        readonly busy: number
      }>`PRAGMA wal_checkpoint(TRUNCATE)`
      if (checkpoint !== undefined && Number(checkpoint.busy) !== 0)
        return yield* Effect.fail(
          journalError('Could not vacuum: another connection is reading; try again', undefined),
        )
    }).pipe(Effect.catchTag('SqlError', asJournalError('Could not vacuum')))
  })

  const toEffectRecord = (row: EffectRow): EffectRecord => ({
    key: String(row.key),
    status: String(row.status) as EffectStatus,
    ...(row.result === null ? {} : { result: JSON.parse(String(row.result)) }),
    ...(row.error === null ? {} : { error: String(row.error) }),
  })

  const effect: Shape['effect'] = Effect.fn('Journal.effect')(function* (key: string) {
    yield* Effect.annotateCurrentSpan({ key })
    const rows =
      yield* sql<EffectRow>`SELECT ${wholeId(sql, 'key')}, status, result, error FROM effects WHERE key = ${key}`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not read the effect record')),
      )
    const row = rows[0]
    if (row === undefined) return Option.none<EffectRecord>()
    return yield* Effect.try({
      try: () => Option.some(toEffectRecord(row)),
      catch: cause => journalError('Could not read the effect record', cause),
    })
  })

  const keys: Shape['keys'] = Effect.fn('Journal.keys')(function* () {
    const rows = yield* sql<{
      readonly key: string
    }>`SELECT ${wholeId(sql, 'key')} FROM documents UNION SELECT ${wholeId(sql, 'key')} FROM operations ORDER BY key`.pipe(
      Effect.catchTag('SqlError', asJournalError('Could not list journal keys')),
    )
    return yield* Effect.try({
      try: () => rows.map(row => toDocumentId(String(row.key))),
      catch: cause => journalError('Could not list journal keys', cause),
    })
  })

  const unfinished: Shape['unfinished'] = Effect.fn('Journal.unfinished')(function* () {
    const rows =
      yield* sql<EffectRow>`SELECT ${wholeId(sql, 'key')}, status, result, error FROM effects WHERE status != 'succeeded' ORDER BY effects.key`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not read unfinished effects')),
      )
    return yield* Effect.try({
      try: () => rows.map(toEffectRecord),
      catch: cause => journalError('Could not read unfinished effects', cause),
    })
  })

  const clearEffect: Shape['clearEffect'] = Effect.fn('Journal.clearEffect')(function* (
    key: string,
  ) {
    yield* sql`DELETE FROM effects WHERE key = ${key}`.pipe(
      Effect.catchTag('SqlError', asJournalError('Could not clear the effect record')),
    )
  })

  // The effect ledger is keyed globally and is not reachable by document alone,
  // so `reset` drops the document's snapshot and operations only. Clear the
  // effects a document owns with `clearEffect`, using their full keys.
  const reset: Shape['reset'] = Effect.fn('Journal.reset')(function* (key: DocumentId) {
    yield* atomically(
      sql,
      d1,
      together(sql, [
        sql`DELETE FROM operations WHERE key = ${key}`,
        sql`DELETE FROM documents WHERE key = ${key}`,
        sql`DELETE FROM epochs WHERE key = ${key}`,
      ]),
    ).pipe(Effect.catchTag('SqlError', asJournalError('Could not reset the document')))
    current.delete(key)
  })

  const record = (
    key: string,
    status: EffectStatus,
    result: unknown,
    error: string | undefined,
  ): Effect.Effect<void, JournalError> =>
    Effect.gen(function* () {
      // Encode before the statement so a non-serializable result is a typed
      // failure, not a defect.
      const encoded = yield* Effect.try({
        try: () => (result === undefined ? null : JSON.stringify(result)),
        catch: cause => journalError('Could not record the effect', cause),
      })
      yield* sql`INSERT INTO effects (key, status, result, error) VALUES (${key}, ${status}, ${encoded}, ${error ?? null}) ON CONFLICT(key) DO UPDATE SET status = excluded.status, result = excluded.result, error = excluded.error`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not record the effect')),
      )
    })

  const runEffect: Shape['runEffect'] = <Result, E>(
    key: string,
    run: Effect.Effect<Result, E>,
    options?: { readonly retryFailed?: boolean | ((record: EffectRecord) => boolean) },
  ) =>
    Effect.gen(function* () {
      yield* Effect.annotateCurrentSpan({ key })
      yield* refuseNul('An effect key', key)
      // Check-and-reserve is one atomic step, so a concurrent call joins the
      // run already in flight instead of starting a second one.
      const entry = yield* SynchronizedRef.modify(
        inFlight,
        (
          map,
        ): readonly [
          { readonly deferred: Deferred.Deferred<unknown, unknown>; readonly owner: boolean },
          Map<string, Deferred.Deferred<unknown, unknown>>,
        ] => {
          const existing = map.get(key)
          if (existing !== undefined) return [{ deferred: existing, owner: false }, map]
          const created = Deferred.makeUnsafe<unknown, unknown>()
          const next = new Map(map)
          next.set(key, created)
          return [{ deferred: created, owner: true }, next]
        },
      )
      if (!entry.owner) {
        yield* Metric.update(journalMetrics.effectRunsCoalesced, 1)
        return yield* Deferred.await(entry.deferred) as Effect.Effect<Result, E | JournalError>
      }

      return yield* Effect.gen(function* () {
        const recorded = yield* effect(key)
        if (Option.isSome(recorded) && recorded.value.status === 'succeeded') {
          yield* Metric.update(journalMetrics.effectRunsCoalesced, 1)
          // It ran, and its result could not be kept: no other value answers for it.
          if (recorded.value.error !== undefined)
            return yield* Effect.fail(new EffectFailedError({ key, message: recorded.value.error }))
          return recorded.value.result as Result
        }
        if (
          Option.isSome(recorded) &&
          recorded.value.status === 'failed' &&
          !retriesFailed(options?.retryFailed, recorded.value)
        ) {
          return yield* Effect.fail(
            new EffectFailedError({
              key,
              message: recorded.value.error ?? 'The previous run failed',
            }),
          )
        }

        yield* Metric.update(journalMetrics.effectRuns, 1)
        yield* record(key, 'pending', undefined, undefined)
        return yield* run.pipe(
          Effect.map(value => ({ value, lost: lostResult(value) })),
          // A result that cannot be kept is recorded as a success, with why:
          // the effect ran, so no retry may run it again.
          Effect.tap(({ value, lost }) =>
            Option.match(lost, {
              onNone: () => record(key, 'succeeded', value, undefined),
              onSome: why => record(key, 'succeeded', undefined, why),
            }),
          ),
          Effect.tapError(error => record(key, 'failed', undefined, describe(error))),
          Effect.flatMap(({ value, lost }) =>
            Option.match(lost, {
              onNone: () => Effect.succeed(value),
              onSome: message => Effect.fail(new EffectFailedError({ key, message })),
            }),
          ),
        )
      }).pipe(
        Effect.onExit(exit =>
          Exit.isSuccess(exit)
            ? Effect.asVoid(Deferred.succeed(entry.deferred, exit.value))
            : Effect.asVoid(Deferred.failCause(entry.deferred, exit.cause)),
        ),
        Effect.ensuring(
          SynchronizedRef.update(inFlight, map => {
            const next = new Map(map)
            next.delete(key)
            return next
          }),
        ),
      )
    })

  const recover: Shape['recover'] = Effect.fn('Journal.recover')(function* (options) {
    const operations = yield* read(options.key, options.from)
    let settled = options.from
    let frozen = false
    for (const committed of operations) {
      if (frozen) break
      for (const intent of options.intents(committed.operation)) {
        const recorded = yield* effect(intent.key)
        if (Option.isSome(recorded) && recorded.value.status === 'succeeded') continue
        const decision = options.onUnresolved?.(intent, recorded) ?? 'retry'
        if (decision === 'skip') {
          frozen = true
          break
        }
        const result = yield* Effect.result(runEffect(intent.key, intent.run))
        if (Result.isFailure(result)) {
          frozen = true
          break
        }
      }
      if (!frozen) settled = toCursor(Number(committed.sequence))
    }
    return settled
  })

  // Each write is one statement guarded by the epoch it names, so D1, which
  // has no transaction, keeps the same guarantees.
  const cursors: Cursors = {
    track: Effect.fn('Journal.cursors.track')(function* (key, name, trackOptions) {
      yield* Effect.annotateCurrentSpan({ key, name })
      yield* refuseNul('A cursor name', name)
      const before = yield* epoch(key)
      const start =
        trackOptions?.from === 'floor' ? Number(yield* floor(key)) : Number(yield* cursor(key))
      // A reset between the reads made `start` a position in a history this
      // epoch does not name: the new history starts at 0.
      const now = yield* epoch(key)
      const at = before === now ? start : 0
      yield* sql`INSERT INTO foldkit_durable_cursors (key, name, epoch, cursor, attempts) VALUES (${key}, ${name}, ${now}, ${at}, 0) ON CONFLICT(key, name) DO UPDATE SET epoch = excluded.epoch, cursor = 0, attempts = 0, first_failed_at = NULL, failed_at = NULL WHERE foldkit_durable_cursors.epoch <> excluded.epoch`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not track the cursor')),
      )
    }),
    settled: Effect.fn('Journal.cursors.settled')(function* (key, name) {
      yield* Effect.annotateCurrentSpan({ key, name })
      const now = yield* epoch(key)
      const rows = yield* sql<{
        readonly epoch: string
        readonly cursor: number
        readonly attempts: number
        readonly first_failed_at: number | null
        readonly failed_at: number | null
      }>`SELECT epoch, cursor, attempts, first_failed_at, failed_at FROM foldkit_durable_cursors WHERE key = ${key} AND name = ${name}`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not read the cursor')),
      )
      const row = rows[0]
      if (row === undefined) return Option.none<TrackedCursor>()
      if (String(row.epoch) !== now)
        return Option.some<TrackedCursor>({
          epoch: now,
          cursor: toCursor(0),
          attempts: 0,
          firstFailedAt: Option.none(),
          failedAt: Option.none(),
        })
      return Option.some<TrackedCursor>({
        epoch: now,
        cursor: yield* positionOf(toCursor, row.cursor),
        attempts: Number(row.attempts),
        firstFailedAt: Option.map(Option.fromNullOr(row.first_failed_at), Number),
        failedAt: Option.map(Option.fromNullOr(row.failed_at), Number),
      })
    }),
    // SQLite reads every right-hand side from the row as it was, so each
    // `CASE` compares the stored epoch and cursor, not the ones just set.
    advance: Effect.fn('Journal.cursors.advance')(function* (key, name, at, to) {
      yield* Effect.annotateCurrentSpan({ key, name, cursor: to })
      yield* sql`UPDATE foldkit_durable_cursors SET
          cursor = CASE WHEN epoch = ${at} THEN MAX(cursor, ${to}) ELSE ${to} END,
          attempts = CASE WHEN epoch = ${at} AND cursor >= ${to} THEN attempts ELSE 0 END,
          first_failed_at = CASE WHEN epoch = ${at} AND cursor >= ${to} THEN first_failed_at ELSE NULL END,
          failed_at = CASE WHEN epoch = ${at} AND cursor >= ${to} THEN failed_at ELSE NULL END,
          epoch = ${at}
        WHERE key = ${key} AND name = ${name} AND ${at} = (SELECT epoch FROM epochs WHERE key = ${key})`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not advance the cursor')),
      )
    }),
    stalled: Effect.fn('Journal.cursors.stalled')(function* (key, name, at, when) {
      yield* Effect.annotateCurrentSpan({ key, name })
      yield* sql`UPDATE foldkit_durable_cursors SET
          attempts = CASE WHEN epoch = ${at} THEN attempts + 1 ELSE 1 END,
          first_failed_at = CASE WHEN epoch = ${at} AND first_failed_at IS NOT NULL THEN first_failed_at ELSE ${when} END,
          failed_at = ${when},
          cursor = CASE WHEN epoch = ${at} THEN cursor ELSE 0 END,
          epoch = ${at}
        WHERE key = ${key} AND name = ${name} AND ${at} = (SELECT epoch FROM epochs WHERE key = ${key})`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not record the failed run')),
      )
    }),
    // Only a run of the current epoch parks, like every other write here, so
    // a pass still running from before a reset cannot write over this
    // history's row. It replaces a row of another epoch: left alone, the run
    // parked now would be recorded nowhere once its cursor moved past it.
    park: Effect.fn('Journal.cursors.park')(function* (key, run) {
      yield* Effect.annotateCurrentSpan({ key, name: run.name, opId: run.opId })
      yield* refuseNul('A cursor name', run.name)
      const input = yield* Effect.try({
        try: () => {
          const json = canonicalJson(run.input)
          if (json === undefined) throw new Error('the run encoded to no JSON value')
          return json
        },
        catch: cause => journalError('Could not park the run', cause),
      })
      yield* sql`INSERT INTO foldkit_durable_parked (key, name, op_id, epoch, sequence, input, error) SELECT ${key}, ${run.name}, ${run.opId}, ${run.epoch}, ${run.sequence}, ${input}, ${run.error} WHERE ${run.epoch} = (SELECT epoch FROM epochs WHERE key = ${key}) ON CONFLICT(key, name, op_id) DO UPDATE SET epoch = excluded.epoch, sequence = excluded.sequence, input = excluded.input, error = excluded.error WHERE foldkit_durable_parked.epoch <> excluded.epoch`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not park the run')),
      )
    }),
    parked: Effect.fn('Journal.cursors.parked')(function* (key) {
      yield* Effect.annotateCurrentSpan({ key })
      const rows = yield* sql<{
        readonly name: string
        readonly op_id: string
        readonly epoch: string
        readonly sequence: number
        readonly input: string
        readonly error: string
      }>`SELECT ${wholeId(sql, 'name')}, ${wholeId(sql, 'op_id')}, epoch, sequence, input, error FROM foldkit_durable_parked WHERE key = ${key} ORDER BY foldkit_durable_parked.name, sequence, foldkit_durable_parked.op_id`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not read the parked runs')),
      )
      return yield* Effect.try({
        try: () =>
          rows.map((row): ParkedRun => ({
            name: String(row.name),
            opId: toOpId(String(row.op_id)),
            epoch: String(row.epoch),
            sequence: toSequence(Number(row.sequence)),
            input: JSON.parse(String(row.input)),
            error: String(row.error),
          })),
        catch: cause => journalError('Could not read the parked runs', cause),
      })
    }),
    unpark: Effect.fn('Journal.cursors.unpark')(function* (key, name, id) {
      yield* Effect.annotateCurrentSpan({ key, name, opId: id })
      yield* sql`DELETE FROM foldkit_durable_parked WHERE key = ${key} AND name = ${name} AND op_id = ${id}`.pipe(
        Effect.catchTag('SqlError', asJournalError('Could not unpark the run')),
      )
    }),
  }

  const subscribe: Shape['subscribe'] = Stream.fromPubSub(changes)

  const replay: Shape['replay'] = Effect.fn('Journal.replay')(function* (
    key: DocumentId,
    options: {
      readonly after: Cursor
      readonly epoch?: string | undefined
      readonly limit?: number | undefined
    },
  ) {
    const limit = options.limit
    if (
      limit !== undefined &&
      (!Number.isSafeInteger(limit) || limit < 1 || limit >= Number.MAX_SAFE_INTEGER)
    ) {
      return yield* Effect.die(
        new Error('Journal.replay: limit must be a positive safe integer below MAX_SAFE_INTEGER'),
      )
    }
    if (!Number.isSafeInteger(options.after) || options.after < 0) {
      return yield* Effect.die(new Error('Journal.replay: after must be a non-negative integer'))
    }
    yield* Effect.annotateCurrentSpan({ key, after: options.after })

    const loadSnapshot = (
      reason: 'epoch-changed' | 'compacted' | 'cursor-ahead',
    ): Effect.Effect<ReplayResult<Operation, Snapshot>, JournalError> =>
      Effect.gen(function* () {
        // Asked first, which gives a document without an epoch one.
        yield* epoch(key)
        const state = yield* stateNow(key)
        // None only where a reset landed between the two.
        if (state.epoch === null) return yield* loadSnapshot(reason)
        return {
          _tag: 'Snapshot',
          epoch: state.epoch,
          cursor: state.cursor,
          snapshot: state.snapshot,
          reason,
        } satisfies ReplayResult<Operation, Snapshot>
      })

    const currentEpoch = yield* epoch(key)
    if (options.epoch !== undefined && options.epoch !== currentEpoch) {
      return yield* loadSnapshot('epoch-changed')
    }
    const readResult = yield* Effect.result(
      read(key, options.after, limit === undefined ? undefined : { limit: limit + 1 }),
    )
    if (Result.isFailure(readResult)) {
      return yield* Match.valueTags(readResult.failure, {
        CompactedCursorError: () => loadSnapshot('compacted'),
        InvalidCursorError: () => loadSnapshot('cursor-ahead'),
        JournalError: err => Effect.fail(err),
      })
    }
    // Re-check epoch after reading so a concurrent reset() cannot tag new-epoch
    // operations with an old epoch id.
    const afterReadEpoch = yield* epoch(key)
    if (afterReadEpoch !== currentEpoch) {
      return yield* loadSnapshot('epoch-changed')
    }
    const fetched = readResult.success
    const hasMore = limit !== undefined && fetched.length > limit
    const operations = hasMore ? fetched.slice(0, limit) : fetched
    const nextCursor =
      operations.length > 0 ? toCursor(operations[operations.length - 1]!.sequence) : options.after
    return {
      _tag: 'Operations',
      epoch: afterReadEpoch,
      cursor: nextCursor,
      operations,
      hasMore,
    } satisfies ReplayResult<Operation, Snapshot>
  })

  return {
    store: d1 ? D1_STORE : SQLITE_STORE,
    load,
    cursor,
    epoch,
    floor,
    read,
    replay,
    append,
    appendAll,
    compact,
    vacuum,
    keys,
    unfinished,
    effect,
    runEffect,
    clearEffect,
    reset,
    recover,
    subscribe,
    cursors,
  }
}
