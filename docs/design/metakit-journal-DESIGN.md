# History Journal, Checkpoints, Retention, and Visible Model

**Amended by [row 301](./metakit/decisions/301.md) (2026-12-21).** The log, the store, the wire format, `append`, `compact`, `replay`, `verify` and `migrate` are now as [the journal head note](./metakit-journal-head-DESIGN.md) says: a store keeps no `headState` and no revision beside the log, a segment is frozen JSON and not a `Recorded`, `commit` is the one change, and `encode` and `restore` need no machine. Where the two differ, that note is right. The visible model below is unchanged.

When a declarative state machine runs in production or in a browser, four problems appear at once:

1. **Durability and recovery without running rules:** rebuilding state from a log after a restart or deploy without loading transition code, without firing effects, and across Schema migrations.
2. **Determinism and drift checking:** re-running recorded commands against a new build along hierarchical placement routes and `Machine.each` row keys, verifying cross-segment integrity, and reporting the first differing entry or changed transition by name while staying sound in the presence of redacted secrets.
3. **Bounded storage:** checkpointing and compacting long-lived streams (including unbounded live feeds) declaratively as data, refusing requests older than the retention floor by name.
4. **Optimistic local state (the visible model):** folding a queue of pending intents over a confirmed base state with nothing emitted, dropping rejected intents and re-folding, and maintaining derived values incrementally in $O(\text{written} \cdot \log n)$ over 100,000-row tables (gate G27).

This document is the design for **W12 item 46 parts (a)–(f)** (`docs/design/metakit/workstreams/W12/item-46.md`). Part (g) (`Machine.stepObserved`, `Machine.applyObserved`, and `@doeixd/metakit/lowered/observed`) is already built.

**Reviews.** An independent design and security review ([`design-security-review-item46-2026-12-15.md`](./metakit/probes/design-security-review-item46-2026-12-15.md), 2026-12-15) returned Revise with 5 High, 3 Medium, and 5 Low findings (H1–H5, M1–M3, L1–L5). Every finding is resolved in this revision.

---

## 1. Alignment with Decisions 209, 253, and 260

Early notes on item 46 (2026-12-05) proposed a standalone journal header, a numeric transition-table index per entry, a `Checkpoint` entry variant, and an encoder walk writing `{ _tag: 'Redacted' }`. Three subsequent decisions superseded those details and unify item 46 directly onto `@doeixd/metakit/history` and `@doeixd/metakit/migration`:

| Topic | Earlier sketch (item-46) | Adopted foundation (Rows 209, 253, 260) |
|---|---|---|
| **Entry & segment format** | Standalone `Stepped` + header | **Zero second entry format (Row 209).** Every journal segment *is* a `Recorded<M>` (`format: 'metakit-history@1'`) from `@doeixd/metakit/history`. |
| **Transition identity** | Numeric `definitionIndex` table | **Arm tag on the wire, typed arm ref in code (Decision 253 §12, Rule 22).** Hashes live once per segment in `segment.pins.arms`; individual entries carry no hash. |
| **Checkpoints** | Separate `Checkpoint` entry kind | **A checkpoint is `segment.start` of a new `Recorded<M>` segment** linked by `previous: Option.some(digest)` (Decision 253 §12). |
| **Redaction** | Journal walk writing `{ _tag: 'Redacted' }` | **Schema-level redaction writing `{ "_id": "metakit/Redacted" }`** (`WIRE_REDACTED_ID`), failing closed when `History.schema(machine)` is built (Decision 253 §4, Row 168). |
| **Segment migration** | Custom upcaster callback | **Declarative `MachineMigration<M1, M2>`** via `History.replaySegment`, `History.crossSegment`, and `History.upcastCommand` (Decision 260). |
| **Trust boundary** | Unspecified store trust | **Stage 1 is inside the application's trust domain (Decision 253 §5 & §11).** Authenticated external stores (MACs, external heads, rollback defense), `verifyFrom`, and pseudonymized `export` remain gated by Decision 253 §11 for Stage 2. |

---

## 2. §4.3 Admission & Rule Compliance

| Rule / Gate | How this design satisfies it |
|---|---|
| **§4.3 Kernel class** | **Zero new kernel AST node kinds and zero new `CoreOpId`s.** Built entirely over `@doeixd/metakit/history`, `@doeixd/metakit/lowered/observed`, `@doeixd/metakit/migration`, `@doeixd/metakit/change`, and `@doeixd/metakit/kept`. |
| **Rule 1 (One reference)** | `Journal.verify` defaults to `History.runner` (the reference step) and accepts any `History.Runner`. `Visible` folds pending intents via `Machine.stepObserved` with `History.record`'s `Unobservable` fallback (`runTransitionStep` + `fallbackObservedWrites`), agreeing with `Machine.dispatch` on every admitted/refused step while discarding emits. |
| **Rule 10 (Interpretation default)** | `Journal.append`, `Journal.replay`, `Journal.verify`, and `Visible.*` run directly without any compiler, bundler plugin, or solver. |
| **Rule 11 (Throw vs. typed failure)** | Invalid definition-time arguments (`Journal.stream`, `Journal.authority`, `Retention.make`) throw synchronously. Runtime failures (invalid start state, revision compacted, concurrency conflict, schema/redaction rejection, replay write error, duplicate intent id, upcast refusal) return typed `Result` or `Effect` errors. |
| **Rule 12 (Option for absence)** | Optional limits (`maxEntries`, `checkpointEvery`, `compactEvery`), prior digests (`previous`), and redacted-place replay values use `Option`. |
| **Rule 13 (Bounded decoding)** | Every JSON decode (`Journal.decodeEnvelope`, `Journal.decodePending`, `Retention.decode`) requires explicit `DecodeOptions` (`{ maxBytes, maxDepth }`), checked before `JSON.parse` via `validateJsonLimits` and decoded with `onExcessProperty: 'error'`. |
| **Rule 17 (<20k chars/file)** | Split into focused modules (§8), each budgeted well under 20,000 characters. |
| **Rule 22 (Typed references)** | Streams (`Journal.stream('cart')`) and authorities (`Journal.authority('billing-sync')`) are declared once as typed branded handles (`StreamId`, `AuthorityId`). `Journal.append` takes typed `MessageOfMachine<M>`; `collapseOnExit` takes a typed state predicate instead of a magic phase string. |
| **Rule 23 (One base, one door)** | External packages consume `@doeixd/metakit/history/journal` and `@doeixd/metakit/history/visible` exclusively through public exports. Within `packages/metakit/src/`, sibling modules share only explicit exported helpers (zero symbol-keyed side channels or private field casts). |
| **Rule 26 (Values never import readers)** | `journalTypes.ts` and `journalRetention.ts` are classified `'value'` in `valuesAndReaders.ts` and use strictly `import type` for types from `'reader'` modules (`hash.ts`, `historyTypes.ts`, `transitionObserveSchema.ts`). `journalReplay.ts` and `journalRedactNormalize.ts` import **zero** expression evaluators or transition step modules (`ops/eval.ts`, `transition*.ts`, `build.ts`). |
| **Rule 29 (Subpath namespaces)** | Published as thin `'entry'` re-export barrels at `@doeixd/metakit/history/journal` and `@doeixd/metakit/history/visible` (declaring nothing of their own, satisfying `import-graph.test.ts`), never object literals on the root barrel. `@doeixd/metakit/history`'s own closure remains unchanged. |

---

## 3. Core Data Model (`@doeixd/metakit/history/journal`)

### 3.1 Stream Identity & Authority Identity (Row 155 / `#747`, L1)

A stream belongs to one logical root and is identified by its declared name — **never** by a state Schema hash or transition hash. Editing a guard, adding an arm, or migrating from `M1` to `M2` appends to the same stream and addresses the same keyed rows (with structured `Key.by` keys encoded as JSON).

Both `StreamId` and `AuthorityId` validate names with one shared `validateIdentifier(kind, name)` guard:
- Non-empty, length `1..128`.
- Rejects leading/trailing whitespace, path separators (`/`, `\`), parent traversal (`..`), ASCII control characters (`\x00`–`\x1f`, `\x7f`), and prototype keys (`__proto__`, `constructor`, `prototype`).
- Re-run on every decoded envelope in `decodeEnvelope`.

```ts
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
export const stream = (name: string): StreamId

/** Declare an authority identifier once (throws on invalid identifier). */
export const authority = (name: string): AuthorityId
```

### 3.2 Retention Policy as Data (`journalRetention.ts`)

Retention is a plain, serializable value validated by an Effect Schema:

```ts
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
   * `collapseOnExit(before, after)` predicate returns true (collapsing intermediate
   * streaming chunks on phase exit without hardcoding any phase name string).
   */
  collapseStreamsOnExit: Schema.Boolean,
})

export type RetentionPolicy = typeof RetentionPolicySchema.Type
```

Helper constructors:
- `Retention.keepAll`: `{ maxEntries: Option.none(), checkpointEvery: Option.none(), keepRefused: true, compactEvery: Option.none(), collapseStreamsOnExit: false }`.
- `Retention.make(partial?)`: fills defaults and throws synchronously on invalid bounds (Rule 11).

### 3.3 Segment Boundaries, Exact Revision Semantics, and Stored Segments (`journalTypes.ts`)

A stream in `JournalStore` is an immutable append-only sequence of `JournalSegment`s plus `floorRevision` and a cached `headState`:

```ts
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
      /** Sanitized observed writes (zero live `Redacted` values; every secret replaced by `REDACTED_MARKER`). */
      readonly writes: ReadonlyArray<ObservedWrite>
    }

/** One immutable segment in a journal stream. */
export interface JournalSegment<M extends AnyMachine = AnyMachine> {
  /** Monotonic 0-based segment index within the stream (`segments[k].index === segments[k - 1].index + 1`). */
  readonly index: number
  /** Stream revision at `recorded.start`. */
  readonly baseRevision: number
  /** Stream revision after the last entry (`baseRevision + recorded.entries.length`). */
  readonly endRevision: number
  /** How this segment opened. */
  readonly boundary: SegmentBoundary
  /** The canonical `@doeixd/metakit/history` `Recorded<M>` segment. */
  readonly recorded: Recorded<M>
}
```

**Exact revision semantics per `SegmentBoundary` (unambiguous across all boundaries):**

| Boundary | `baseRevision` | Revisions consumed by boundary | `replay(stream, { upTo })` behavior |
|---|---|---|---|
| `Initial` | `0` | `0` | Starts from `segment[0].recorded.start`. |
| `Checkpoint` | `prev.endRevision` | `0` (state unchanged) | `replay` picks the **latest** segment with `s.baseRevision <= target`, preferring the checkpoint over replaying the prior segment. |
| `Installed` | `prev.endRevision + 1` | `1` (the install event) | `prev.endRevision` replays pre-install state; `prev.endRevision + 1` replays post-install state. |
| `Migration` | `prev.endRevision + 1` | `1` (the migration event) | `prev.endRevision` replays `M1` state; `prev.endRevision + 1` replays `M2` state (zero collision between `M1` and `M2`). |

**Why `Installed` is a `SegmentBoundary` rather than a new `RecordedEntry` variant:**
1. Every `segment.recorded` stays a valid `metakit-history@1` `Recorded<M>` with zero changes to `History.schema`, `History.verify`, or `History.replaySegment`.
2. `Journal.install` validates write places (`isValidWritePlace`), applies `applyObserved` with no guard run, checks the resulting state with `WholeCheck`, and **sanitizes** `writes` (converting every `Redacted` to `REDACTED_MARKER` via the state Schema's field codecs) before storing `boundary.writes` — so no live `Redacted` value ever sits in `boundary.writes` in memory or on the wire.

### 3.4 Recursive Structural Placement Routes (Row 179, M3)

In MetaKit, `Machine.states`, `Machine.attach`, and `Machine.each` lift every child arm into `machine.transitions` under a unique tag, attach `Placement` metadata (`at`, `state`, `machine`, `tag`, `each`, `key`), and embed the row key in `KeyedInput` for `Machine.each` arms. Nested compositions chain `place.machine.transitions[place.tag]`.

`Journal.routeOf(machine, command)` walks `placementOf` recursively from outermost parent to innermost leaf, reading `each` keys strictly via `Object.hasOwn` (never prototype lookup):

```ts
export interface EachRouteKey {
  readonly field: string
  readonly value: unknown
}

export interface StructuralRoute {
  readonly arm: string
  /** Parent state names along the nesting chain (outermost to innermost). */
  readonly states: ReadonlyArray<string>
  /** Full hierarchical placement path (e.g. `['left']` or `['groups', 'lines']`; empty for root arms). */
  readonly placementPath: ReadonlyArray<string>
  /** Innermost child machine's local arm tag when lifted. */
  readonly childTag: Option.Option<string>
  /** Enclosing `Machine.each` row keys along the nesting chain (outermost to innermost). */
  readonly eachKeys: ReadonlyArray<EachRouteKey>
}

export const routeOf = <M extends AnyMachine>(
  machine: M,
  command: SentCommand<M>,
): StructuralRoute
```

### 3.5 Typed Errors (L2)

Every runtime failure is a `Data.TaggedError` with a concise `override get message()` getter (matching `historyTypes.ts`), stopping every place at the first redacted ancestor and never interpolating secrets or unvalidated inputs:

```ts
export class JournalNotFoundError extends Data.TaggedError('JournalNotFoundError')<{
  readonly stream: string
}> {
  override get message(): string {
    return `[metakit/journal] stream "${this.stream}" not found`
  }
}

export class JournalConflictError extends Data.TaggedError('JournalConflictError')<{
  readonly stream: string
  readonly expectedRevision: number
  readonly actualRevision: number
}> {
  override get message(): string {
    return `[metakit/journal] conflict on "${this.stream}": expected revision ${this.expectedRevision}, actual ${this.actualRevision}`
  }
}

export class RevisionCompactedError extends Data.TaggedError('RevisionCompactedError')<{
  readonly stream: string
  readonly requested: number
  readonly floor: number
}> {
  override get message(): string {
    return `[metakit/journal] revision ${this.requested} on "${this.stream}" is below retention floor ${this.floor}`
  }
}

export class RevisionOutOfRangeError extends Data.TaggedError('RevisionOutOfRangeError')<{
  readonly stream: string
  readonly requested: number
  readonly headRevision: number
}> {
  override get message(): string {
    return `[metakit/journal] revision ${this.requested} on "${this.stream}" is outside [0, ${this.headRevision}]`
  }
}

export class JournalInvalidStartError extends Data.TaggedError('JournalInvalidStartError')<{
  readonly stream: string
  readonly at: ReadonlyArray<SegmentWire>
}> {
  override get message(): string {
    return `[metakit/journal] invalid start state on "${this.stream}"`
  }
}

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

export class JournalStoreError extends Data.TaggedError('JournalStoreError')<{
  readonly operation: string
  readonly stream: string
  readonly detail: string
}> {
  override get message(): string {
    return `[metakit/journal] store ${this.operation} failed on "${this.stream}": ${this.detail}`
  }
}
```

---

## 4. `JournalStore` Effect Service & In-Memory Layer (`journalStore.ts`)

MetaKit owns the journal's Schema, laws, replay, verification, and service contract; storage backends (memory, SQLite, browser IndexedDB, Durable Objects) sit behind the `JournalStore` Effect service (as Row 109's store does).

```ts
export interface StreamSnapshot {
  readonly stream: StreamId
  readonly policy: RetentionPolicy
  /** Earliest revision still reachable from `segments[0]`. */
  readonly floorRevision: number
  /** Latest committed revision (`segments[last].endRevision`). */
  readonly headRevision: number
  /** Total entries appended since last compaction (incremented atomically in `commit`). */
  readonly entriesSinceCompact: number
  /** Ordered, immutable retained segments. */
  readonly segments: ReadonlyArray<JournalSegment>
  /**
   * Cached Schema-valid state at `headRevision` (with any persisted redacted fields
   * normalized to absent per Row 168), avoiding $O(k^2)$ head-segment replay on append.
   * `Option.none()` when a backend loads segments cold; `Journal.append` then rebuilds
   * and normalizes once from the head segment.
   */
  readonly headState: Option.Option<unknown>
}

export type CommitUpdate =
  | {
      readonly _tag: 'ExtendHead'
      readonly segment: JournalSegment
      readonly headState: unknown
      readonly appendedEntries: number
    }
  | {
      /** Atomic append + auto-checkpoint in one concurrency-checked commit (H4). */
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

export interface JournalStoreService {
  /** Initialize a new stream with its initial segment, cached start state, and policy. */
  readonly create: (
    stream: StreamId,
    initial: JournalSegment,
    headState: unknown,
    policy: RetentionPolicy,
  ) => Effect.Effect<StreamSnapshot, JournalConflictError | JournalStoreError>

  /** Read the current stream metadata and retained segments. */
  readonly read: (
    stream: StreamId,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError>

  /**
   * Atomically apply `update` checking `expectedRevision === current.headRevision`
   * and incrementing `entriesSinceCompact += update.appendedEntries`.
   */
  readonly commit: (
    stream: StreamId,
    expectedRevision: number,
    update: CommitUpdate,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalConflictError | JournalStoreError>

  /**
   * Atomically drop segments strictly before `newFloorSegmentIndex`, advancing
   * `floorRevision` and resetting `entriesSinceCompact` to 0. No-op if the stream
   * is already at or past `newFloorSegmentIndex`.
   */
  readonly truncateBefore: (
    stream: StreamId,
    newFloorSegmentIndex: number,
  ) => Effect.Effect<StreamSnapshot, JournalNotFoundError | JournalStoreError>
}

export class JournalStore extends Context.Service<JournalStore, JournalStoreService>()(
  '@doeixd/metakit/JournalStore',
) {}

/** In-process memory layer backed by an Effect `Ref` (zero I/O, fiber-safe). */
export const memoryStore: Layer.Layer<JournalStore>
```

**Concurrency & immutability guarantees:**
- Every `JournalSegment` in `memoryStore` is frozen and its `recorded` value is branded (`Recorded<M>`).
- `ExtendHead` and `ExtendAndCheckpoint` execute atomically inside `Ref.modify` under one `expectedRevision` check — an auto-checkpoint can never race with another fiber after the entry was already committed.
- `truncateBefore` is idempotent (no-op if `segments[0].index >= newFloorSegmentIndex`).

---

## 5. Journal Operations (`journalOps.ts`, `journalReplay.ts`, `journalVerify.ts`)

### 5.1 Opening & Attaching (`Journal.open`)

```ts
export const open = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: {
    readonly mode?: HistoryMode
    readonly policy?: RetentionPolicy
    readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
  },
): Effect.Effect<
  StreamSnapshot,
  | HistorySchemaError
  | JournalInvalidStartError
  | HistoryEncodeError
  | JournalConflictError
  | JournalStoreError,
  JournalStore
>
```

1. **Definition-time redaction gate (Row 168):** calls `History.recording(machine, start, ...)`, which validates `History.schema(machine)` up front — refusing required (unwrapped) `Schema.Redacted(T)`, redacted map keys/set members, custom codecs, unguarded dynamic Schemas, and redacted-to-plain secret flows with `HistorySchemaError`.
2. **Start-state validation (M3):** runs `checkerOf(rebuilt(machine.stateSchema))(start)`. If invalid, fails with `JournalInvalidStartError({ stream: stream.name, at })` where `at` is stopped at the first redacted ancestor via `stopSegmentsAtRedacted`.
3. Persists segment `0` (`baseRevision: 0`, `endRevision: 0`, `boundary: { _tag: 'Initial' }`, `previous: Option.none()`) with `headState: normalizedStart` (redacted fields normalized to absent on persistence, consistent with Row 168).

### 5.2 Appending Steps (`Journal.append` & `Journal.appendRaw`)

For full call-site inference and exhaustiveness (L3), `append` takes typed `MessageOfMachine<M>`, while `appendRaw` accepts untrusted `unknown` wire bodies (exercising step-1 `Rejected` recording):

```ts
export interface AppendOptions<M extends AnyMachine> {
  readonly expectedRevision?: number
  readonly supplied?: unknown
  readonly foreign?: ForeignImplementations
  readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
  /**
   * Typed phase-exit predicate checked when `policy.collapseStreamsOnExit` is true.
   * Built from typed state predicates (never magic phase-name strings, Rule 22).
   */
  readonly collapseOnExit?: (before: StateOf<M>, after: StateOf<M>) => boolean
}

export const append = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  message: NoInfer<MessageOfMachine<M>>,
  options?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore>

export const appendRaw = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  message: unknown,
  options?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore>
```

**Execution flow ($O(1)$ per step, atomic commit, Row 168 safe):**
1. Read `snapshot` from `JournalStore`. Set `expected = options?.expectedRevision ?? snapshot.headRevision` (always passed to `store.commit` to prevent lost updates).
2. Obtain `currentState`: use `snapshot.headState` if `Option.isSome` ($O(1)$), otherwise rebuild once from `head.recorded` via `replaySegment` + `normalizeRedactedMarkers(state, machine.stateSchema.ast)` so any prior redacted write is Schema-valid absent before stepping (H4).
3. Step via `History.record` (runs `Machine.stepObserved`, handles redacted writes via `fallbackObservedWrites` + `REDACTED_MARKER`, records step-1 refusals as `Rejected` with zero unvalidated places, and records `Invalid` per W12 item 66 / Row 215).
4. If the step was refused/rejected and `!snapshot.policy.keepRefused`, return `{ revision: snapshot.headRevision, state: currentState, result, checkpointed: false, compacted: false }` without mutating the store.
5. Normalize `nextHeadState = normalizeRedactedMarkers(nextState, machine.stateSchema.ast)` (so subsequent appends remain Schema-valid even after a redacted write; live secrets are never persisted).
6. Finalize the updated `headSegment` (`History.finish`). Determine `shouldCheckpoint`:
   - `Option.exists(policy.checkpointEvery, k => headSegment.recorded.entries.length >= k)`, OR
   - `policy.collapseStreamsOnExit && options?.collapseOnExit?.(currentState, nextState) === true`.
7. **Atomic commit:**
   - If `shouldCheckpoint`: construct `checkpointSegment` (`index: head.index + 1`, `baseRevision: headSegment.endRevision`, `endRevision: headSegment.endRevision`, `boundary: { _tag: 'Checkpoint' }`, `start: nextHeadState`, `previous: Option.some(hashAny(machine, headSegment.recorded))`) and call `store.commit(stream, expected, { _tag: 'ExtendAndCheckpoint', headSegment, checkpointSegment, headState: nextHeadState, appendedEntries: 1 })`.
   - Otherwise: call `store.commit(stream, expected, { _tag: 'ExtendHead', segment: headSegment, headState: nextHeadState, appendedEntries: 1 })`.
8. **Best-effort auto-compaction:** if `Option.exists(policy.compactEvery, m => committed.entriesSinceCompact >= m)`, run `compact(stream)` catching non-fatal races so an already-committed `append` never returns `JournalConflictError`.

### 5.3 Authority Installation (`Journal.install`)

```ts
export const install = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  authority: AuthorityId,
  writes: ReadonlyArray<ObservedWrite>,
  options?: {
    readonly expectedRevision?: number
    readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
  },
): Effect.Effect<
  { readonly revision: number; readonly state: StateOf<M> },
  | JournalNotFoundError
  | JournalConflictError
  | JournalInstallError
  | JournalStoreError
  | HistorySchemaError
  | HistoryEncodeError
  | ReplayError,
  JournalStore
>
```

1. Validate `History.schema(machine)` up front.
2. Validate every write place with `isValidWritePlace(machine.stateSchema.ast, w)` (rejecting `__proto__` and unknown paths with `JournalInstallError({ reason: 'invalid-write-place' })`).
3. Apply `applyObserved(currentState, writes, { schema: machine.stateSchema })` with **no guard run** (`JournalInstallError({ reason: 'write-failed' })` on error, place stopped at redacted ancestor).
4. Validate `nextState` with `checkerOf(rebuilt(machine.stateSchema))(nextState)` (`JournalInstallError({ reason: 'invalid-state' })` if invalid).
5. **Sanitize writes before storage (H1):** run `sanitizeObservedWrites(machine.stateSchema.ast, writes)` (exported from `historyEncode.ts`) which replaces every live `Redacted` (including inside `Option.some(Redacted)`, nested records, arrays, and keyed rows) with `REDACTED_MARKER` and normalizes `Option.some(REDACTED_MARKER)` into canonical wire form. Normalize `nextHeadState = normalizeRedactedMarkers(nextState, machine.stateSchema.ast)`.
6. Commit via `PushSegment` (`baseRevision: prev.endRevision + 1`, `endRevision: prev.endRevision + 1`, `boundary: { _tag: 'Installed', authority, writes: sanitizedWrites }`, `start: nextHeadState`, `previous: Option.some(hashAny(machine, prev.recorded))`).

### 5.4 Checkpointing & Retention Compaction (`Journal.checkpoint`, `Journal.compact`)

```ts
export const checkpoint = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  options?: {
    readonly expectedRevision?: number
    readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
  },
): Effect.Effect<
  { readonly revision: number; readonly segmentIndex: number },
  JournalNotFoundError | JournalConflictError | JournalStoreError | HistoryEncodeError | ReplayError,
  JournalStore
>

export const compact = (
  stream: StreamId,
): Effect.Effect<
  { readonly droppedSegments: number; readonly floorRevision: number },
  JournalNotFoundError | JournalStoreError,
  JournalStore
>
```

**Retention floor algorithm (`compact`):**
- If `policy.maxEntries` is `Option.none()`, `compact` returns `{ droppedSegments: 0, floorRevision }`.
- Let `targetFloor = Math.max(0, headRevision - maxEntries)`.
- Find the **latest** retained segment `s` whose `s.baseRevision <= targetFloor`. Since `s.recorded.start` is a full checkpoint state at `s.baseRevision`, dropping segments strictly before `s.index` preserves every revision in `[s.baseRevision, headRevision]` (at least the last `maxEntries` entries and at least one checkpoint).
- Call `store.truncateBefore(stream, s.index)`, advancing `floorRevision` to `s.baseRevision`.
- With `{ maxEntries: Option.some(100), checkpointEvery: Option.some(50), compactEvery: Option.some(50) }`, an unbounded live feed of 10,000+ ticks retains at most $\lceil 100/50 \rceil + 1 = 3$ segments ($\le 150$ entries) in memory.

### 5.5 Schema & Machine Migration Across Segments (`Journal.migrate`, `Journal.replayAcross`)

```ts
export const migrate = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  stream: StreamId,
  mm: MachineMigration<M1, M2, Supplied>,
  options?: {
    readonly expectedRevision?: number
    readonly supplied?: Supplied
    readonly foreign?: ForeignImplementations
    readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
    readonly migrationDigest?: Digest<'machine-migration'>
    /** Pending commands or in-flight wait answers captured under `M1` to upcast against `finalStateV1`. */
    readonly inFlight?: ReadonlyArray<SentCommand<M1>>
  },
): Effect.Effect<
  {
    readonly segment: JournalSegment<M2>
    readonly finalStateV1: StateOf<M1>
    readonly startV2: StateOf<M2>
    readonly upcast: ReadonlyArray<Result.Result<SentCommand<M2>, UpcastRefused>>
  },
  | JournalNotFoundError
  | JournalConflictError
  | JournalStoreError
  | MigrationRefused
  | CrossSegmentError
  | ReplayError
  | HistoryEncodeError
  | HistorySchemaError,
  JournalStore
>
```

- Delegates directly to `History.crossSegment(mm, head.recorded, options)` — never mutating or rewriting the old `M1` segment.
- Upcasts every in-flight pending command or wait answer via `History.upcastCommand(mm, finalStateV1, cmd, { migrationDigest, foreign })`, admitting each once or failing with `UpcastRefused` naming `migrationDigest` and the retired/failing arm (Rows 215, 216).
- Commits the new `Recorded<M2>` segment via `PushSegment` at `baseRevision: prev.endRevision + 1` (consuming 1 revision so `M1` and `M2` never collide) with `boundary: { _tag: 'Migration', migration, fromStateSchema, toStateSchema }`.
- `Journal.replayAcross(segments, migrations)` lives in `journalOps.ts` (not `journalReplay.ts`, keeping `journalReplay.ts` evaluator-free) and replays an old segment checkpoint through `History.replaySegment` + `Migration.run` + the target segment while verifying old segment bytes remain unchanged.

### 5.6 Zero-Transition Replay (`Journal.replay`, `journalReplay.ts`, `journalRedactNormalize.ts`)

`journalReplay.ts` imports **zero** expression evaluators, transition step modules, or `build.ts` — only `@doeixd/metakit/lowered/observed`, `observedPlanOf`, `isBrandedHistory` (from `historyBrand.ts` or `historyTypes.ts` with zero evaluator deps), and `journalRedactNormalize.ts` (which imports `absenceOf` directly from `./absence.js`, `optionInner` from `./absenceShape.js`, `readHeld` from `./nodeText.js`, and `redactedInner` from `./wholeCheckForms.js`).

```ts
/** Pre-computed tree of redacted positions (`Option` / `NullOr` / `optionalKey`) for cold-page replay. */
export type RedactedPlan =
  | { readonly _tag: 'OptionRedacted' }
  | { readonly _tag: 'NullOrRedacted' }
  | { readonly _tag: 'OmitRedacted' }
  | { readonly _tag: 'Object'; readonly fields: Readonly<Record<string, RedactedPlan>> }
  | { readonly _tag: 'Array'; readonly element: RedactedPlan }

/** Compile a `RedactedPlan` once from `stateSchema` (cached per AST). */
export const redactedPlanOf = (schema: Schema.Top): Option.Option<RedactedPlan>

/** Required replay schema or pre-computed cold-page plans (never silent unnormalized `S`, H3). */
export type ReplayOptions<S> =
  | {
      readonly upTo?: number
      readonly schema: Schema.Codec<S, unknown, unknown, unknown>
    }
  | {
      readonly upTo?: number
      readonly plan: ObservedPlan | undefined
      readonly redactedPlan: Option.Option<RedactedPlan>
    }

export const replay = <S>(
  stream: StreamId,
  options: ReplayOptions<S>,
): Effect.Effect<
  { readonly revision: number; readonly state: S },
  | JournalNotFoundError
  | RevisionCompactedError
  | RevisionOutOfRangeError
  | ReplayError
  | JournalStoreError,
  JournalStore
>
```

**Replay rules:**
1. Read `snapshot` from `JournalStore`. Let `target = options.upTo ?? snapshot.headRevision`.
2. If `!Number.isInteger(target) || target < 0 || target > snapshot.headRevision`, fail with `RevisionOutOfRangeError`.
3. If `target < snapshot.floorRevision`, fail with `RevisionCompactedError({ stream: stream.name, requested: target, floor: snapshot.floorRevision })`.
4. Select the **latest** segment `s` with `s.baseRevision <= target` (so a `Checkpoint` at `target` is preferred over replaying the preceding segment, and `Installed`/`Migration` boundaries at `prev.endRevision + 1` select the new segment unambiguously).
5. **Runtime brand check (H3):** verify `isBrandedHistory(s.recorded)`; if false, fail with `ReplayError({ reason: 'unbranded', at: [] })`.
6. Fold the first `target - s.baseRevision` entries of `s.recorded.entries` onto `s.recorded.start` using `loweredObserved.applyObserved(current, entry.outcome.writes, { plan })`.
7. Normalize every `WIRE_REDACTED_ID` marker via `normalizeRedactedByPlan(state, redactedPlan)` (derived from `schema` or passed directly via `redactedPlan`), guaranteeing the returned state passes `Schema.is(stateSchema)` (Row 168).

### 5.7 Verification & Cross-Segment Integrity (`Journal.verify`, `Journal.verifyDecoded`, `journalVerify.ts`)

To support sound cross-segment verification, taint threading, and exact budget accounting (H2), `historyVerify.ts` exposes an internal `verifySegment` helper accepting `{ initialTaint?: ReadonlySet<string> }` and returning `{ verification, finalState, finalTaint, stepsUsed, evaluationsUsed }`. (`History.verify`'s public signature is unchanged and simply delegates to `verifySegment`.)

```ts
export type BoundaryFailure =
  | { readonly _tag: 'InitialHasPrevious'; readonly segmentIndex: number }
  | { readonly _tag: 'IndexDiscontinuity'; readonly segmentIndex: number; readonly expected: number }
  | {
      readonly _tag: 'RevisionDiscontinuity'
      readonly segmentIndex: number
      readonly expected: number
      readonly actual: number
    }
  | { readonly _tag: 'PreviousHashMismatch'; readonly segmentIndex: number }
  | {
      readonly _tag: 'CheckpointStateMismatch'
      readonly segmentIndex: number
      readonly places: ReadonlyArray<ReadonlyArray<string>>
    }
  | {
      readonly _tag: 'InstallMismatch'
      readonly segmentIndex: number
      readonly reason: 'invalid-write-place' | 'write-failed' | 'invalid-state' | 'state-mismatch'
      readonly at: ReadonlyArray<string>
    }

export interface JournalVerifyReport<M extends AnyMachine> {
  readonly stream: StreamId
  readonly boundaryFailures: ReadonlyArray<BoundaryFailure>
  readonly segments: ReadonlyArray<{
    readonly segmentIndex: number
    readonly baseRevision: number
    readonly verification: Verification<M>
    /** Recursive structural route of the first differing entry, when applicable (Row 179). */
    readonly route: Option.Option<StructuralRoute>
  }>
  readonly totalCompared: number
  readonly totalSkipped: Skipped
}

export const verify = <M extends AnyMachine, R = never>(
  stream: StreamId,
  machine: M,
  options: {
    readonly budget: VerifyBudget
    readonly runner?: Runner<R> // defaults to History.runner
    readonly fromSegment?: number
  },
): Effect.Effect<JournalVerifyReport<M>, JournalNotFoundError | JournalStoreError, JournalStore | R>

/** Verify a decoded (unbranded) journal envelope without installing it. */
export const verifyDecoded = <M extends AnyMachine, R = never>(
  envelope: DecodedJournalEnvelope<M>,
  machine: M,
  options: {
    readonly budget: VerifyBudget
    readonly runner?: Runner<R>
  },
): Effect.Effect<JournalVerifyReport<M>, never, R>

/** Strict check: zero boundary failures AND every verified segment passed (`Pinned` + `Agreed` at `full` fidelity). */
export const passed = <M extends AnyMachine>(report: JournalVerifyReport<M>): boolean
```

**Cross-segment verification guarantees (H2):**
1. **Segment 0:** if `boundary._tag === 'Initial'`, checks `Option.isNone(recorded.previous)` (else `InitialHasPrevious`); checks `endRevision === baseRevision + recorded.entries.length`.
2. **Each link $k > 0$:**
   - Checks `segment[k].index === segment[k - 1].index + 1` (`IndexDiscontinuity`).
   - Checks exact revision continuity (`Checkpoint`: `baseRevision === prev.endRevision`; `Installed`/`Migration`: `baseRevision === prev.endRevision + 1`) and `endRevision === baseRevision + entries.length` (`RevisionDiscontinuity`).
   - Checks `segment[k].recorded.previous` equals `Option.some(hashAny(prevMachine, segment[k - 1].recorded))` (`PreviousHashMismatch`).
   - **`Checkpoint`:** compares `segment[k].recorded.start` against `prevFinalState` via `encodeForCompare` + `sameInMemoryRedacted` (`CheckpointStateMismatch`), preventing checkpoint-state forgery.
   - **`Installed`:** checks every write passes `isValidWritePlace`, applies `applyObserved(prevFinalState, boundary.writes, { schema })`, validates with `WholeCheck`, and compares against `segment[k].recorded.start` (`InstallMismatch`), updating `activeTaint` (clearing taint for non-redacted writes and adding taint for writes carrying `REDACTED_MARKER`).
3. **Taint & budget threading:** passes `activeTaint` into `verifySegment`'s `initialTaint` so plain fields tainted by a skipped redacted-input entry in segment $k-1$ stay tainted in segment $k$ (Row 184). Decrements both `remainingSteps -= stepsUsed` and `remainingEvaluations -= evaluationsUsed` accurately across all segments.

---

## 6. Visible Model & Incremental Maintenance (`@doeixd/metakit/history/visible`)

Part (e) models optimistic updates, offline queues, branches, time travel, and undo as one pure construction: a confirmed base state plus an ordered list of pending commands folded by the reference step with **nothing emitted**.

### 6.1 Data Shape & Errors (`journalVisibleCore.ts`)

```ts
/** A pending command awaiting confirmation (holds no writes). */
export interface PendingIntent<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
}

/** A pending intent dropped during fold or rebase (with redacted-stopped refusal wire). */
export interface RejectedIntent<M extends AnyMachine> {
  readonly id: string
  readonly command: SentCommand<M>
  readonly why: WhyWire
}

export class DuplicateIntentError extends Data.TaggedError('DuplicateIntentError')<{
  readonly id: string
}> {
  override get message(): string {
    return `[metakit/visible] duplicate pending intent id "${this.id}"`
  }
}

export interface DerivedSpec<S, A> {
  readonly expr: Expr<S, A>
  readonly kept?: FoldPipeline<any, A> | CollectionPipeline<any, A>
}

export type DerivedValues<Specs extends Readonly<Record<string, DerivedSpec<any, any>>>> = {
  readonly [K in keyof Specs]: Specs[K] extends DerivedSpec<any, infer A> ? A : never
}

export interface VisibleModel<
  M extends AnyMachine,
  Specs extends Readonly<Record<string, DerivedSpec<StateOf<M>, any>>> = Record<never, never>,
> {
  readonly machine: M
  readonly mode: HistoryMode
  readonly baseRevision: number
  readonly base: StateOf<M>
  readonly pending: ReadonlyArray<PendingIntent<M>>
  /** Optimistic state after folding `pending` over `base`. */
  readonly state: StateOf<M>
  /** Current derived values over `state`. */
  readonly derived: DerivedValues<Specs>
  /** Intents dropped during the most recent `enqueue`, `drop`, or `rebase`. */
  readonly rejected: ReadonlyArray<RejectedIntent<M>>
}
```

Internally, `VisibleModel` carries opaque persistent snapshots (`baseKept`, `currentKept`, `baseDerived`, `plansByArm`) so `drop` and `rebase` never rescan `base` when re-folding remaining intents.

### 6.2 Operations & Exact Signatures (M1)

```ts
/** Synchronous constructor (plans via footprints + algebraic rules, `R = never`; or accepts pre-computed `Plans`). */
export const make = <
  M extends AnyMachine,
  const Specs extends Readonly<Record<string, DerivedSpec<StateOf<M>, any>>> = Record<never, never>,
>(
  machine: M,
  base: NoInfer<StateOf<M>>,
  options?: {
    readonly baseRevision?: number
    readonly mode?: HistoryMode // defaults to 'host'; 'client' rejects non-client arms
    readonly derived?: Specs
    readonly plans?: Plans<any, any>
  },
): VisibleModel<M, Specs>

export const enqueue = <
  M extends AnyMachine,
  Specs extends Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>,
>(
  visible: VisibleModel<M, Specs>,
  intent: PendingIntent<M>,
  options?: { readonly foreign?: ForeignImplementations },
): Result.Result<VisibleModel<M, Specs>, DuplicateIntentError>

export const drop = <
  M extends AnyMachine,
  Specs extends Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>,
>(
  visible: VisibleModel<M, Specs>,
  intentId: string,
  options?: { readonly foreign?: ForeignImplementations },
): VisibleModel<M, Specs>

export const rebase = <
  M extends AnyMachine,
  Specs extends Readonly<Record<string, DerivedSpec<StateOf<M>, any>>>,
>(
  visible: VisibleModel<M, Specs>,
  nextBase: NoInfer<StateOf<M>>,
  nextBaseRevision: number,
  options?: {
    readonly confirmedIds?: ReadonlySet<string>
    readonly confirmedWrites?: ReadonlyArray<ObservedWrite>
    readonly foreign?: ForeignImplementations
  },
): VisibleModel<M, Specs>
```

**Soundness rules inside `enqueue` / `drop` / `rebase` (M1):**
1. **Duplicate / empty `id`:** empty `intent.id` throws (Rule 11); duplicate `intent.id` already in `visible.pending` returns `Result.fail(new DuplicateIntentError({ id }))`.
2. **Client-mode enforcement:** when `visible.mode === 'client'`, non-client arms are refused before stepping (recording `{ _tag: 'UnknownMessage' }` in `rejected`, matching `History.record`).
3. **Rule 1 parity on `Schema.Redacted` writes:** `enqueue` runs `Machine.stepObserved` and, on `Why.Unobservable`, falls back to `runTransitionStep` + `fallbackObservedWrites` (mirroring `historyRecord.ts:208-223`) so transitions writing `Schema.Redacted` succeed identically to `Machine.dispatch` while emitting zero records.
4. **Redacted-safe `RejectedIntent.why`:** refused intents convert `Why` via `whyToWire(why, machine.stateSchema.ast)` (which stops every path at the first redacted ancestor).
5. **No stale `Kept` `PipelineState`:** for each derived spec `k` on an admitted step:
   - `Plan.Keep` / `Plan.KeepWhile` (condition holds): retain `held` and `currentKept[k]` unchanged ($O(1)$).
   - `Plan.Update(Rows)`: convert `writes` to `RowDelta`s via `Kept.deltasFromObserved`, advance `currentKept[k]` via `Kept.stepPipeline`. If `Kept.pipelineOutcome` returns `Incomplete` or `Refused`, fall back to `evalNode(spec.expr.node, nextState)` and re-initialize `currentKept[k]` on `nextState`.
   - `Plan.Evaluate` or `Plan.Update(Term)`: compute the new value, and if spec `k` holds a `Kept` pipeline whose source list was written by the step, **re-initialize** `currentKept[k]` on `nextState` so no subsequent `Update(Rows)` step can ever apply a delta to stale `PipelineState`.

### 6.3 Gate G27 Analysis (10 Pending Intents over 100,000 Rows)

Suppose `base` holds a `KeyedTable` of $N = 100{,}000$ rows and `derived` maintains `total = sum(rows, r => r.price * r.qty)`.
- `Visible.make` initializes the `Kept` pipeline once on `base` (cached in `baseKept`).
- Each of 10 `Visible.enqueue` calls patches or inserts 1 row:
  1. `Machine.stepObserved` on a `KeyedTable` allocates $O(\log N)$ persistent tree nodes and touches zero untouched rows.
  2. `Kept.deltasFromObserved` emits 1 `RowDelta` in $O(1)$ without scanning the table.
  3. `Change.next` dispatches `Update(Rows)` -> `Kept.stepPipeline` updating `total` in $O(1)$ (or $O(\log N)$ for sorted/filtered pipelines).
- Total work for the 10-intent branch is $O(10 \cdot \log N)$ — strictly proportional to the rows written — and `visible.derived.total === evalNode(totalExpr, visible.state)`. On `Visible.drop`, re-folding starts from the persistent `baseKept` snapshot in $O(9 \cdot \log N)$ without rescanning 100,000 rows.

---

## 7. Security, Redaction, and Wire Serialization (`journalCodec.ts`)

1. **Definition-time redaction enforcement (Row 168):** `Journal.open`, `Journal.append`, `Journal.install`, and `Journal.encodeEnvelope` all validate `History.schema(machine)`. Required `Schema.Redacted(T)` in state, redacted map keys/set members, custom codecs, unguarded dynamic Schemas, and redacted-to-plain secret flows are refused before any step or write occurs.
2. **Zero secret bytes sentinel guarantee (H1):**
   - Every `Recorded<M>` segment encodes through `History.encodeValue(machine, segment.recorded)`.
   - `Installed` boundary writes are sanitized at `Journal.install` time via `sanitizeObservedWrites` and encoded/decoded via shared `encodeWriteWire` / `decodeWriteWire` (handling `Option.some(REDACTED_MARKER)` cleanly).
   - `PendingIntent<M>` serialization uses `History`'s per-arm `input`/`supplied` codecs (`armCodec(cmd.arm)`), writing redacted inputs as `{ "_id": "metakit/Redacted" }`.
   - Result: a sentinel secret appears in **zero** bytes of encoded journal JSON, pending queue JSON, `Verification`, `Journal*Error`, `VisibleModel.rejected`, or `Cause.pretty`.
3. **Multi-machine migrated envelopes & structural invariants (M2):**
   - `encodeEnvelope(machines, snapshot)` and `decodeEnvelope(machines, json, options)` accept either a single `machine: M` or a `ReadonlyArray<AnyMachine>` (matched per segment by `segment.recorded.pins.stateSchema` against `schemaFingerprint(m.stateSchema)`), failing with `HistoryEncodeError` / `HistoryDecodeError` if any segment's `stateSchema` is missing from `machines`.
   - `decodeEnvelope` checks `validateJsonLimits(json, options)` (`maxBytes`, `maxDepth`) before `JSON.parse`, validates `format: 'metakit-journal@1'`, decodes with `onExcessProperty: 'error'`, re-validates `StreamId` and any `AuthorityId`, runs `isValidWritePlace` + `decodeWriteWire` on every `Installed` write, and enforces:
     - `segments.length >= 1`
     - `floorRevision === segments[0].baseRevision`
     - `headRevision === segments[last].endRevision`
     - `Number.isSafeInteger(entriesSinceCompact) && entriesSinceCompact >= 0`
     - `segments[k].index === segments[k - 1].index + 1`
     - `endRevision === baseRevision + recorded.entries.length` and exact revision continuity per `SegmentBoundary`.
   - `decodePending(machine, json, options: DecodeOptions & { readonly mode?: HistoryMode })` enforces `validateJsonLimits`, `onExcessProperty: 'error'`, `Object.hasOwn(machine.transitions, cmd.arm)`, `mode === 'client'` arm filtering, non-empty `PendingIntent.id`, and unique `id`s.
4. **Trust boundary honesty (Decision 253 §5 & §11):**
   - `Journal.decodeEnvelope` returns `DecodedJournalEnvelope<M>` whose segments hold `History.Decoded<M>` (unbranded). It is accepted by `Journal.verifyDecoded` and compile-time refused by `Journal.replay` / `History.replay` / `History.cut`.
   - Stage 2's authenticated `History.Store` (MACs, external rollback heads, principal-keyed reads, `verifyFrom`, pseudonymized `export`) remains deferred to Stage 2 under Decision 253 §11's checklist and its own security review.

---

## 8. Module Layout, `valuesAndReaders.ts` Roles & Boundary Registrations (H5, L5)

All new files live in `packages/metakit/src/` and stay well under Rule 17's 20,000-character limit:

| File | `valuesAndReaders.ts` role | Responsibility & runtime imports | Est. size |
|---|---|---|---|
| `journalTypes.ts` | `'value'` | `StreamId`, `AuthorityId`, `stream`, `authority`, `SegmentBoundary`, `JournalSegment`, `StreamSnapshot`, `StructuralRoute`, error classes. **Strictly `import type`** from `hash.ts`, `historyTypes.ts`, `transitionObserveSchema.ts`. | ~6 KB |
| `journalRetention.ts` | `'value'` | `RetentionPolicySchema`, `RetentionPolicy`, `keepAll`, `make`, `computeRetentionFloor` (`effect`, `journalTypes`). | ~3 KB |
| `journalRedactNormalize.ts` | `'reader'` | `RedactedPlan`, `redactedPlanOf`, `normalizeRedactedByPlan`, `normalizeRedactedMarkers`. Imports only `effect`, `./absence.js`, `./absenceShape.js`, `./nodeText.js`, `./wholeCheckForms.js` (**zero** `ops/eval`, `transition*`, `build.ts`, `history*`). | ~5 KB |
| `journalStore.ts` | `'reader'` | `JournalStore` Effect service + `memoryStore` Layer (`effect`, `journalTypes`, `journalRetention`). | ~5 KB |
| `journalReplay.ts` | `'reader'` | `replay` (`effect`, `loweredObserved`, `transitionObservePlan`, `historyTypes` (`isBrandedHistory`, `ReplayError`), `journalRedactNormalize`, `journalTypes`, `journalStore`). **Zero transition evaluators.** | ~5 KB |
| `journalOps.ts` | `'reader'` | `open`, `append`, `appendRaw`, `install`, `checkpoint`, `compact`, `migrate`, `replayAcross`, `routeOf` (`historyRecord`, `historyMigrate`, `historyEncode`, `historyFlow`, `wholeCheck`, `machineTypes`, `journalStore`, `journalRedactNormalize`). | ~12 KB |
| `journalVerify.ts` | `'reader'` | `verify`, `verifyDecoded`, `passed` (`historyVerify` (`verifySegment`), `historyWitness`, `historyRunner`, `historyEncode`, `journalOps`, `journalStore`). | ~8 KB |
| `journalCodec.ts` | `'reader'` | `JOURNAL_FORMAT`, `encodeEnvelope`, `decodeEnvelope`, `encodePending`, `decodePending` (`historyCodec`, `historyEncode`, `historySchema`, `historyFlow`, `journalTypes`, `journalRetention`). | ~8 KB |
| `journal.ts` | `'entry'` | Thin re-export barrel for `@doeixd/metakit/history/journal` (declares nothing of its own). | ~2 KB |
| `journalVisibleCore.ts` | `'reader'` | `VisibleModel`, `PendingIntent`, `DuplicateIntentError`, `make`, `enqueue`, `drop`, `rebase` (`machine`, `change`, `kept`, `transitionObserve`, `transitionRun`, `historyRecord`, `historyWire`, `historyTypes`). | ~10 KB |
| `journalVisible.ts` | `'entry'` | Thin re-export barrel for `@doeixd/metakit/history/visible` (declares nothing of its own). | ~1 KB |

**Repository boundary files to update when implementing:**
1. `packages/metakit/package.json`: add `"./history/journal"` (`./src/journal.ts`) and `"./history/visible"` (`./src/journalVisible.ts`) subpath exports (Rule 29).
2. `packages/metakit/test/support/valuesAndReaders.ts`: register every new module above with its exact role (`'value'`, `'reader'`, `'entry'`).
3. `packages/metakit/test/entry-closures.test.ts`: register `./history/journal` (excluding `inMemory`, `checker`, `lawChecks`) and `./history/visible` (excluding `inMemory`, `checker`, `lawChecks`).
4. `packages/metakit/src/historyEncode.ts` & `historyCodec.ts`: export shared `sanitizeObservedWrites`, `encodeWriteWire`, and `decodeWriteWire` (used by `journalOps.ts` and `journalCodec.ts`, H1).
5. `packages/metakit/src/historyVerify.ts`: extract internal `verifySegment` returning `{ verification, finalState, finalTaint, stepsUsed, evaluationsUsed }` (used by `journalVerify.ts`, H2).

---

## 9. `packages/successor` Integration Path (L4)

`packages/successor/src/journal.ts` currently defines a custom `WireCommit` (`wireFact` + `accepted/rejected` disposition), `WireSnapshot`, `dispatchId` idempotency (`DispatchConflict`), and `AtomicJournal` cross-stream transactions. To fulfill item 46's done-when clause (*"`packages/successor`'s journals store this entry"*):

- Once Stage 1's `@doeixd/metakit/history/journal` passes its reviews, a Phase 4 adapter in `packages/successor` maps `JournalStore` onto `packages/successor`'s in-memory and SQLite backends, storing `Recorded<M>` segments (encoded via `History.encodeValue`) and `SegmentBoundary` metadata in place of `WireCommit`/`WireSnapshot`.
- `packages/successor`'s storage layer preserves `dispatchId` idempotency (`DispatchConflict`) and `AtomicJournal` cross-stream transactions alongside the canonical MetaKit `Recorded<M>` segments.

---

## 10. Phased Implementation, Test & Mutation Plan

Every phase commits with `pnpm typecheck:fast packages/metakit` and its targeted Vitest suite green, followed by a bout review, mutation run, and Jev review on the new public API.

### Phase 1: Types, Retention, Redaction Normalizer, `JournalStore`, and Replay
- **Files:** `journalTypes.ts`, `journalRetention.ts`, `journalRedactNormalize.ts`, `journalStore.ts`, `journalReplay.ts`, plus `valuesAndReaders.ts` registrations.
- **Tests (`test/journal-replay.test.ts`):**
  - Generated Message sequences over the cart machine, sibling child placements (`left` / `right`), and `Machine.each` rows: `Journal.replay` rebuilds stepped state at every prefix with zero transitions loaded (verified by import-graph assertion on `journalReplay.ts` & `journalRedactNormalize.ts`) and zero started effects.
  - Replay via both `{ schema }` and cold-page `{ plan, redactedPlan }` normalizes redacted written places so every rebuilt state passes `Schema.is(stateSchema)` (Row 168); unbranded `Recorded` fails with `ReplayError({ reason: 'unbranded' })` (H3).
  - Exact revision boundaries (`Initial: 0`, `Checkpoint: prev.endRevision`, `Installed: prev.endRevision + 1`, `Migration: prev.endRevision + 1`) select the expected state unambiguously.
  - Retention policy (`maxEntries: 100`, `checkpointEvery: 50`, `compactEvery: 50`): `Journal.replay` at `upTo < floorRevision` fails with `RevisionCompactedError` naming stream, requested revision, and floor; 500+ streaming ticks stay bounded in retained segment/entry count.
- **Mutations (`test/journal.mutations.ts`):** invert `target < floorRevision`, skip `isBrandedHistory` guard, skip `normalizeRedactedByPlan`, drop `expectedRevision` conflict check, pick first instead of latest segment on checkpoint boundary.

### Phase 2: `open`, `append`/`appendRaw`, `install`, `checkpoint`, `compact`, `migrate`, `verify`, `routeOf`, and Codec
- **Files:** `historyEncode.ts` / `historyCodec.ts` (shared write sanitize/wire helpers), `historyVerify.ts` (`verifySegment`), `journalOps.ts`, `journalVerify.ts`, `journalCodec.ts`, `journal.ts`, `package.json`, `entry-closures.test.ts`.
- **Tests (`test/journal-ops.test.ts`, `test/journal-security.test.ts`, `test/journal.types.ts`):**
  - Definition-time refusal of required `Schema.Redacted(T)` (`HistorySchemaError`) and invalid `start` state (`JournalInvalidStartError` with redacted-stopped `at`).
  - Subsequent `Journal.append` calls succeed after a redacted write without failing `WholeCheck` (H4), and atomic `ExtendAndCheckpoint` never fails with `JournalConflictError` after committing.
  - Sentinel test: `Redacted.make('SENTINEL_SECRET_...')` appears in zero bytes of stored `JournalSegment` (including `Installed.writes` in memory and JSON, H1), encoded journal JSON, pending queue JSON, `Verification`, `Journal*Error`, and `Cause.pretty`.
  - `Journal.verify` & `Journal.verifyDecoded`: pass on valid streams along recursive structural placement routes (sibling children + nested `Machine.each` rows), detect forged `Checkpoint` state (`CheckpointStateMismatch`), broken `previous` hash (`PreviousHashMismatch`), and invalid `Installed` writes (`InstallMismatch`), carry plain-field taint across `Checkpoint`/`Installed` boundaries (H2, Row 184), accurately enforce cross-segment step & evaluation budgets, and detect edited transitions (`Drifted`/`Differs`).
  - Stream identity (`#747` / Row 155): journal written before a guard edit and one written after share the same stream name and row keys byte-for-byte while recording two transition hashes in `pins.arms`; no hash inside individual entries.
  - Cross-migration (`M1 -> M2` via `Journal.migrate`): rebuilds state from old checkpoint + migration + new segment with old segment bytes unchanged; in-flight wait answer across the migration either admits once (upcast) or fails with `UpcastRefused` naming the migration (Rows 215, 216); multi-machine `encodeEnvelope`/`decodeEnvelope` round-trips uncompacted migrated streams (M2).
  - JSON round-trip on generated journals including explicit delete markers (Row 175), 3-part structured keys (Row 155), `Installed` redacted writes, and `RetentionPolicySchema`, plus bounded-decode rejection (`maxBytes`, `maxDepth`, excess properties, invalid `StreamId`/`AuthorityId`, invalid envelope invariants, client-mode `decodePending`).
  - Type tests (`test/journal.types.ts`): positive + negative tests ensuring `DecodedJournalEnvelope` cannot be passed to `Journal.replay`, `StreamId`/`AuthorityId` reject bare strings, and `append` infers `MessageOfMachine<M>`.
- **Mutations (`test/journal.mutations.ts`):** drop `sanitizeObservedWrites` in `install`, skip `WholeCheck` in `open`/`install`, skip `CheckpointStateMismatch` / `PreviousHashMismatch` checks in `verify`, drop `initialTaint` threading across segments, drop `maxBytes`/`maxDepth` or structural invariant checks in `decodeEnvelope`.

### Phase 3: Visible Model & Gate G27
- **Files:** `journalVisibleCore.ts`, `journalVisible.ts`.
- **Tests (`test/journal-visible.test.ts`):**
  - Pending intent holds no writes; `enqueue` emits zero records; rejected intent is dropped with redacted-stopped `WhyWire`; duplicate `PendingIntent.id` returns `DuplicateIntentError`; `'client'` mode refuses non-client arms.
  - Transitions writing `Schema.Redacted` succeed in `Visible.enqueue` via the `Unobservable` fallback (Rule 1).
  - `Evaluate` / `Update(Term)` followed by `Update(Rows)` re-initializes `Kept` `PipelineState` so derived values never go stale (M1); `KeptOutcome.Incomplete` falls back to `evalNode`.
  - `drop` and `rebase` re-fold remaining intents over updated base and drop newly invalid intents.
  - **Gate G27 benchmark & correctness test:** 10 pending intents over a 100,000-row `KeyedTable` with `sum` derived total — verifies `visible.derived.total === referenceTotal`, untouched rows retain reference identity, and incremental update work scales with $O(\text{written})$ rather than $O(100{,}000)$.
- **Mutations (`test/journal-visible.mutations.ts`):** keep rejected intent in `pending`, skip `Kept` re-init after `Evaluate`, drop `Unobservable` fallback, drop `DuplicateIntentError` check, skip re-fold on `drop`.

### Phase 4: `packages/successor` Bridge, Reviews, and Close-Out
- Wire `packages/successor`'s journal adapter onto `@doeixd/metakit/history/journal`'s `Recorded<M>` segment format while preserving `dispatchId` idempotency and `AtomicJournal` transactions.
- Run independent design/reader/security review (per `item-46.md`'s *Reviewed* line: bout, mutations, Jev, format design review, replay-vs-step reader review, production-journal security review), update `packages/metakit` changelog and `item-46.md` status.
