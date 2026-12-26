# Adversarial Code Security & Soundness Review (Pass 1) — `@doeixd/metakit/journal` & `@doeixd/metakit/journal/visible`

- **Date:** 2026-12-15
- **Scope:** W12 Item 46, Row 262
  - `packages/metakit/src/journalTypes.ts`
  - `packages/metakit/src/journalRetention.ts`
  - `packages/metakit/src/journalRedactNormalize.ts`
  - `packages/metakit/src/journalStore.ts`
  - `packages/metakit/src/journalReplay.ts`
  - `packages/metakit/src/journalOps.ts`
  - `packages/metakit/src/journalVerify.ts`
  - `packages/metakit/src/journalCodec.ts`
  - `packages/metakit/src/journalVisibleCore.ts`
  - `packages/metakit/src/journal.ts`, `packages/metakit/src/journalVisible.ts`
  - Shared helpers in `historyEncode.ts`, `historyCodec.ts`, `historyVerify.ts`
- **Verdict:** **Revise (4 High, 4 Medium, 4 Low)**

---

## Executive Summary

The journal and optimistic `VisibleModel` implementation has a clean architectural separation: `journalReplay.ts` and `journalRedactNormalize.ts` uphold the evaluator-free cold-page import invariant (0 evaluator/transition imports across 46 transitive modules), JSON limits (`maxBytes` / `maxDepth` / `onExcessProperty: 'error'`) are enforced before parsing, `memoryStore` uses atomic `Ref.modify` over `Map`, and error messages / `RejectedIntent.why` stop paths at redacted ancestors.

However, four **High** and four **Medium** security and soundness issues must be fixed before sign-off:

1. **H1:** Unverified `Migration` boundaries in `verifyDecoded` / `verify` allow an attacker to forge arbitrary state transitions and still pass `Journal.passed(report) === true`.
2. **H2:** `Journal.replayAcross` skips `isBrandedHistory` and `_tag === 'Recorded'` checks on `Migration` segments, accepting unbranded/forged segments.
3. **H3:** Live `Redacted` values are retained in `StreamSnapshot.headState` and `Checkpoint` `recorded.start`, leaking secrets into stored snapshots and causing in-memory `Journal.verify` to fail with a false `CheckpointStateMismatch` after redacted writes.
4. **H4:** `sanitizeObservedWrites` / `sanitizeWriteValue` ignores non-plain containers (`Schema.Class`, `KeyedTable`, `Map`, `Set`) — leaking live `Redacted` values into `SegmentBoundary.Installed.writes` and wire output — and uses `out[k] = ...` instead of `Reflect.defineProperty`, allowing `__proto__` prototype mutation.
5. **M1–M2:** `VisibleModel` can leave `Kept` pipelines permanently stale on `Keep` / `KeepWhile` plans that mutate rows (`Unchanged.Rows`, `Unchanged.Permutation`, `KeepWhile.Region`) and on `Visible.rebase` when `confirmedWrites` updates outer state read by a `Kept` pipeline.
6. **M3:** `journalRedactNormalize.ts` fails to normalize `{ _id: 'metakit/Redacted' }` markers inside `Schema.Class`, `Schema.ReadonlyMap`, and recursive (`Schema.suspend`) schemas.
7. **M4:** Missing `Initial` segment `index === 0` / `baseRevision === 0` checks in `verifySegments` / `decodeEnvelope` and missing `Migration` `fromStateSchema`/`toStateSchema` pin-consistency checks.

---

## High Findings

### H1. Unverified `Migration` boundary allows arbitrary state forgery to pass `Journal.verifyDecoded` and `Journal.passed`

- **Locations:**
  - `packages/metakit/src/journalVerify.ts:212-214`
  - `packages/metakit/src/journalCodec.ts:301-307`
- **Root Cause:**
  In `verifySegments`, the `Migration` arm of the boundary check is an empty no-op (`Migration: () => {}`). Meanwhile, `decodeEnvelope` accepts any `Migration` boundary without verifying `fromStateSchema`, `toStateSchema`, or `migration`, and `verifyDecoded` only takes a single `machine: M`.
- **Counterexample:**
  Given a machine `M` with state `{ balance: Schema.Int }`:
  1. Construct a valid `metakit-journal@1` envelope with:
     - `segments[0]`: `boundary: { _tag: 'Initial' }`, `index: 0`, `baseRevision: 0`, `endRevision: 0`, `start: { balance: 0 }`, `entries: []`, valid `pins` for `M`.
     - `segments[1]`: `boundary: { _tag: 'Migration', migration: { _tag: 'None' }, fromStateSchema: hash(M), toStateSchema: hash(M) }`, `index: 1`, `baseRevision: 1`, `endRevision: 1`, `previous: { _tag: 'Some', value: hash(segments[0].recorded) }`, `start: { balance: 1_000_000_000 }`, `entries: []`, valid `pins` for `M`.
  2. `Journal.decodeEnvelope(M, forgedJson, { maxBytes: 1e6, maxDepth: 64 })` succeeds.
  3. `Journal.verifyDecoded(envelope, M, { budget })` passes `index`, `baseRevision === prev.endRevision + 1`, `previous` hash, skips state continuity at `Migration: () => {}`, and verifies `segments[1]` as `Pinned` + `Agreed(full)`.
  4. `Journal.passed(report)` returns **`true`** with `boundaryFailures: []`, even though `balance` jumped from `0` to `1_000_000_000` with no transition or migration proof.
- **Remediation:**
  Single-machine `verify` / `verifyDecoded` must not treat a `Migration` boundary as verified: emit a `BoundaryFailure` (e.g., `UnverifiedMigration`) whenever a `Migration` boundary is encountered without a corresponding `MachineMigration` proof (or provide a multi-version verifier that replays and validates `mm.state` across the boundary and checks `fromStateSchema` / `toStateSchema` / `migration` digest).

---

### H2. `Journal.replayAcross` skips `isBrandedHistory` and `_tag === 'Recorded'` checks on `Migration` segments

- **Location:** `packages/metakit/src/journalOps.ts:524-551`
- **Root Cause:**
  For `Initial`, `Checkpoint`, and `Installed` boundaries, `replayAcross` delegates to `replaySegment(curM, seg.recorded)`, which enforces `isBrandedHistory(segment)` and `segment._tag === 'Recorded'`. For `Migration` boundaries, `replayAcross` runs its own inline loop over `seg.recorded.entries` without calling `replaySegment` and without checking `isBrandedHistory(seg.recorded)` or `seg.recorded._tag === 'Recorded'`.
- **Counterexample:**
  Pass `segments = [brandedSeg0, forgedMigrationSeg1]` to `Journal.replayAcross(segments, [mm])`, where `forgedMigrationSeg1.recorded` is an unbranded `DecodedJournalSegment.recorded` (from `decodeEnvelope`) or a hand-crafted plain object with malicious `entries[0].outcome.writes`. `replayAcross` does not return `ReplayError({ reason: 'unbranded' })`; it applies the forged writes to the migrated state and returns `Result.succeed(corruptedState)`.
- **Remediation:**
  At the start of the `Migration` arm in `replayAcross`, enforce:
  ```ts
  if (!isBrandedHistory(seg.recorded)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (seg.recorded._tag !== 'Recorded') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  ```
  (Also reject `Initial` at `i >= 1`.)

---

### H3. Live `Redacted` values persist in `StreamSnapshot.headState` and `Checkpoint` `recorded.start`, causing confidentiality leaks and false `CheckpointStateMismatch` in `Journal.verify`

- **Locations:**
  - `packages/metakit/src/journalOps.ts:239, 296, 319, 324, 330, 414-417, 438-440`
  - `packages/metakit/src/journalRedactNormalize.ts:311-326`
  - `packages/metakit/src/journalVerify.ts:215-226`
- **Root Cause:**
  `normalizeRedactedMarkers` only replaces `{ _id: 'metakit/Redacted' }` wire markers; it leaves live `Redacted.isRedacted(v)` instances untouched.
  1. `Journal.open` stores `start` directly in `initial.recorded.start` and `normalizeRedactedMarkers(start)` in `snapshot.headState` — both retain live `Redacted` values.
  2. `Journal.append` computes `nextHead = normalizeRedactedMarkers(stepped.recording.state, ...)` and stores `nextHead` in `snapshot.headState` AND as `checkpointSegment.recorded.start` on auto-checkpoint (and `Journal.checkpoint` does the same).
  3. `Journal.install` sanitizes only the newly installed `writes`; any untouched live `Redacted` field already in `state` survives into `nextHead` and `seg.recorded.start`.
  4. In `Journal.verify`, when segment 0 contains a `Sent` command with a redacted input (e.g., `setSecret(Redacted.make('pw'))`), `verifySegment` skips the entry and folds its `REDACTED_MARKER` write into `prevFinalState`. At segment 1 (`Checkpoint`), `normPrev` normalizes `Option.some(REDACTED_MARKER)` to `Option.none()`, while `normStart` still holds `Option.some(Redacted.make('pw'))`. `prevWire !== startWire` and `!sameInMemoryRedacted(normPrev, normStart)` both trigger, producing a false `CheckpointStateMismatch` on an untampered journal.
- **Counterexample:**
  1. Open a stream with `State = { secret: Schema.Option(Schema.Redacted(Schema.String)) }`, `start = { secret: Option.none() }`, `policy = makeRetention({ checkpointEvery: Option.some(1) })`.
  2. Append `{ _tag: 'setSecret', input: Redacted.make('top-secret') }`.
  3. Inspect `store.read(stream)`: `snapshot.headState` and `snapshot.segments[1].recorded.start` both contain the live `Redacted.make('top-secret')` (extractable via `Redacted.value(...)`).
  4. Run `Journal.verify(stream, machine, { budget })`: fails with `boundaryFailures: [{ _tag: 'CheckpointStateMismatch', segmentIndex: 1, places: [['secret']] }]`.
- **Remediation:**
  Decide and enforce one consistent policy across `journalOps.ts`, `journalRedactNormalize.ts`, and `journalVerify.ts`:
  - **Recommended:** Strip live `Redacted` values to Schema-valid absence (`Option.none()` / `null` / omitted) in `normalizeRedactedMarkers` (or a dedicated `stripLiveRedacted`) before persisting `headState` and `Checkpoint`/`Installed`/`Initial` `recorded.start` into `JournalStore`. That guarantees zero live `Redacted` values in `StreamSnapshot` and makes in-memory `Journal.verify` agree with cold-decoded `Journal.verifyDecoded`.

---

### H4. `sanitizeObservedWrites` / `sanitizeWriteValue` skips non-plain containers (`Schema.Class`, `KeyedTable`, `Map`, `Set`) and uses unsafe `out[k] = ...` (`__proto__` pollution)

- **Locations:**
  - `packages/metakit/src/historyEncode.ts:68-83` (`sanitizeWriteValue`, `sanitizeObservedWrites`)
  - `packages/metakit/src/historyRecord.ts:117-132` (`redactWriteValue`)
  - `packages/metakit/src/journalOps.ts:413-425` (`Journal.install`)
  - `packages/metakit/src/journalVerify.ts:103-122, 287-292` (`containsRedactedMarker`)
- **Root Cause:**
  1. `sanitizeWriteValue` (and `redactWriteValue`, and `containsRedactedMarker` in `journalVerify.ts`) guard recursion with `if (isPlainRecord(value))`. Any `Schema.Class` instance, `KeyedTable`, `Map`, or `Set` containing a live `Redacted` value is returned **unchanged**.
     - In `Journal.install`, `SegmentBoundary.Installed.writes` (documented as `Sanitized observed writes (no live Redacted values)`) retains live `Redacted` instances.
     - In `encodeEnvelope` -> `encodeWriteWire` -> `escapeWireValue`, non-plain objects are also skipped, so `JSON.stringify` serializes the live `Redacted` via its `.toJSON()` (`"<redacted>"`) instead of `{ _id: 'metakit/Redacted' }`, breaking wire encoding/decoding.
     - In `journalVerify.ts:287-292`, `clearTaintForWrites` clears taint on the written path, and `containsRedactedMarker` returns `false` on non-plain containers or live `Redacted` values, failing to re-taint the path.
  2. Both `sanitizeWriteValue` (`historyEncode.ts:79`) and `redactWriteValue` (`historyRecord.ts:128`) assign `out[k] = ...` directly on a `{}` object. If `value` has an own enumerable `'__proto__'` property, `out['__proto__'] = ...` invokes `Object.prototype.__proto__`, mutating `out`'s prototype chain and dropping the own property.
- **Counterexample:**
  - **Container leak:** Call `Journal.install(s, M, auth, [{ kind: 'path', path: ['profile'], value: new ProfileClass({ secret: Option.some(Redacted.make('leak')) }) }])`. `snap.segments[1].boundary.writes[0].value.secret` still holds the live `Redacted` instance.
  - **Prototype mutation:** Pass a write value created via `Object.defineProperty({}, '__proto__', { value: { polluted: true }, enumerable: true })` to `sanitizeObservedWrites`: `out.polluted === true` and `Object.hasOwn(out, '__proto__') === false`.
- **Remediation:**
  1. Use `Reflect.defineProperty` (matching `setOwnSafe` in `historyEscape.ts` and `put` in `journalRedactNormalize.ts`) in `sanitizeWriteValue` and `redactWriteValue`.
  2. Recurse into `Map`, `Set`, `KeyedTable` (via `readerOf` / `rebuild`), and `Schema.Class` instances in `sanitizeWriteValue`, `redactWriteValue`, and `containsRedactedMarker` (and check `Redacted.isRedacted(value)` in `containsRedactedMarker`).

---

## Medium Findings

### M1. `VisibleModel` leaves `Kept` pipelines permanently stale on `Keep` / `KeepWhile` plans that mutate rows

- **Location:** `packages/metakit/src/journalVisibleCore.ts:354-360`
- **Root Cause:**
  In `advanceDerived`:
  ```ts
  if (b !== undefined && !updatedViaRows) {
    const isTerm = plan !== undefined && plan._tag === 'Update' && plan.change._tag === 'Term'
    if (ranEvaluate || (isTerm && writesOverlap(writes, b.sourcePath))) {
      pipeAfter = initKept(b, after)
    }
  }
  ```
  When `Change.next` takes a `Keep` plan whose evidence permits in-place list mutations — such as `Unchanged.Rows` (e.g., a transfer between two rows that preserves `sum`), `Unchanged.Permutation` (row reorder), or `KeepWhile.Region` (editing a row outside the watched region) — neither `evaluate` nor `rows` is invoked (`ranEvaluate === false`, `updatedViaRows === false`), and `isTerm === false`. `currentKept[k]` is left holding the **pre-mutation** `PipelineState`.
- **Counterexample:**
  1. Derived view `total = sum(accounts, a => a.balance)` (backed by `Kept`). Initial state: `[{ id: 'a', balance: 10 }, { id: 'b', balance: 20 }]` (`total = 30`).
  2. Enqueue `transfer('a', 'b', 5)` (`Change` plan: `Keep(Unchanged.Rows)`). `visible.state` has `a: 5, b: 25`, `visible.derived.total === 30`, but `currentKept.total` still caches `a: 10, b: 20`.
  3. Enqueue `removeAccount('a')` (`Change` plan: `Update(Rows)`). `stepKept` steps the stale pipeline; subtracting cached `a: 10` (or applying a delta inconsistent with the pipeline's internal map) produces `total = 20` instead of `25`.
- **Remediation:**
  Remove the `isTerm` restriction: whenever `b !== undefined && !updatedViaRows && (ranEvaluate || writesOverlap(writes, b.sourcePath))`, update `pipeAfter` (either by stepping via `stepKept` when `prevPipe !== undefined` and falling back to `initKept(b, after)`, or directly via `initKept(b, after)`).

---

### M2. `Visible.rebase` produces stale `derived` values when `confirmedWrites` updates outer state read by a `Kept` pipeline

- **Locations:**
  - `packages/metakit/src/journalVisibleCore.ts:575-586`
  - `packages/metakit/src/keptPipeline.ts:70-99`
- **Root Cause:**
  `initPipeline(b.pipeline, entries, state)` captures `outerEnv: state`, but `stepPipeline(prevPipe, deltas)` never refreshes `outerEnv` and returns `prevPipe` unchanged when `deltas.length === 0`. In `Visible.rebase`, if `confirmedWrites` is provided and updates an outer state field read by a `Kept` pipeline (e.g., `items.filter(r => r.price > state.minPrice)` when `state.minPrice` changes, or `confirmedWrites: []` with a changed `nextBase`), `deltasFromObserved` for `b.sourcePath` is empty, `stepKept` returns `Option.some({ state: prevPipe })`, and `evalDerivedAll` reads the stale `pipelineOutcome(prevPipe)` instead of re-evaluating against `nextBase`.
- **Counterexample:**
  1. `Visible.make(M, { minPrice: 10, items: keyed([{ id: '1', price: 15 }]) }, { derived: { count: { expr: items.filter(r => r.price > state.minPrice).count() } } })` -> `derived.count === 1`.
  2. Call `Visible.rebase(vis, { minPrice: 20, items: vis.base.items }, 1, { confirmedWrites: [{ kind: 'path', path: ['minPrice'], value: 20 }] })`.
  3. `deltasFromObserved(['items'], ...)` is `[]`, `stepKept` returns `Option.some` with the old pipeline (`outerEnv.minPrice === 10`), and `rebased.derived.count` remains **`1`** instead of **`0`**.
- **Remediation:**
  In `Visible.rebase`, only use `stepKept` when every write in `confirmedWrites` targets `b.sourcePath` (no writes outside `b.sourcePath` that could change `outerEnv`) AND `confirmedWrites.length > 0` (or verify `outerEnv` footprint disjointness); otherwise fall back to `initKept(b, nextBase)`.

---

### M3. `journalRedactNormalize.ts` fails to normalize redacted markers in `Schema.Class`, `Schema.ReadonlyMap`, and recursive (`Schema.suspend`) schemas

- **Location:** `packages/metakit/src/journalRedactNormalize.ts:132-144, 202-270, 339-359`
- **Root Cause:**
  1. **`Schema.Class`:** `compileAst` (line 226) unwraps `classFields(ast)` into `{ _tag: 'Object', fields }`, but `normalizeValue`'s `Object` arm (line 340) bails out with `if (!isPlainRecord(value)) return value`. Since `Schema.Class` instances have a class prototype (`proto !== Object.prototype`), they are never normalized.
  2. **`Schema.ReadonlyMap`:** `compileAst` has no branch for `mapOf(ast)` (unlike `historyRedact.ts` and `historyFlow.ts`), so redacted values stored inside `Map` values are never normalized.
  3. **Recursive `Schema.suspend`:** `unwrapSuspend` returns `{ cyclic: true }` on back-edges, causing `compileAst` to return `Option.none()` for recursive child references. Only depth-0 redacted fields are normalized; nested recursive children retain raw `{ _id: 'metakit/Redacted' }` wire markers.
- **Counterexample:**
  For a recursive schema `Node = Schema.Struct({ secret: Schema.Option(Schema.Redacted(Schema.String)), children: Schema.Array(Schema.suspend(() => Node)) })`, replaying a redacted write at `children.0.secret` via `Journal.replay` returns `{ secret: None, children: [{ secret: Some({ _id: 'metakit/Redacted' }), children: [] }] }`, which fails `Schema.is(Node)`.
- **Remediation:**
  1. Add a `Class` (or prototype-preserving object) plan variant or handle class instances in `Object` normalization while preserving their prototype/constructor.
  2. Add a `Map` plan variant using `mapOf(ast)` that rebuilds the `Map` when any value changes.
  3. Represent cyclic `Schema.suspend` nodes with a lazy/indirected `Ref` node (e.g., `{ _tag: 'Lazy', get: () => RedactedPlan }`) wired via a `Map<SchemaAST.AST, RedactedPlan>` during compilation so arbitrary recursion depths are normalized.

---

### M4. Missing `Initial` segment index/baseRevision checks in `verifySegments`/`decodeEnvelope` and missing `Migration` schema-pin checks

- **Locations:**
  - `packages/metakit/src/journalVerify.ts:172-175`
  - `packages/metakit/src/journalCodec.ts:301-307, 333-340`
- **Root Cause:**
  1. `verifySegments` at `k === 0` only checks `InitialHasPrevious` and never checks `seg.baseRevision === 0` or `seg.index === 0` for `Initial` segments.
  2. `decodeEnvelope` checks `seg.baseRevision === 0` for `Initial` at `i === 0`, but does not check `seg.index === 0`, and does not check that `Migration.fromStateSchema === prev.recorded.pins.stateSchema` or `Migration.toStateSchema === decodedHist.pins.stateSchema`.
- **Remediation:**
  Enforce `seg.index === 0` and `seg.baseRevision === 0` for `Initial` in both `decodeEnvelope` and `verifySegments`, and validate `fromStateSchema` / `toStateSchema` against adjacent segment `pins.stateSchema` in `decodeEnvelope`.

---

## Low Findings

### L1. `validateIdentifier` permits `"."` and `PendingIntent.id` has no length or character bounds

- **Locations:** `packages/metakit/src/journalTypes.ts:37-60`, `packages/metakit/src/journalCodec.ts:462-474`, `packages/metakit/src/journalVisibleCore.ts:483-485`
- **Details:** `validateIdentifier` rejects `".."`, `"/"`, and `"\\"`, but allows `"."` (current directory on filesystem-backed stores). `PendingIntent.id` only checks non-empty string, allowing arbitrary length or ASCII control characters (which are interpolated into `DuplicateIntentError.message`).
- **Remediation:** Add `if (name === '.')` to `validateIdentifier` and apply reasonable length/control-char checks to `PendingIntent.id`.

### L2. `Journal.open` does not validate caller-supplied `policy`; `readHead`/`migrate` assume non-empty `snap.segments`

- **Location:** `packages/metakit/src/journalOps.ts:131, 240, 461`
- **Details:** Passing a hand-constructed `RetentionPolicy` directly to `Journal.open` bypasses `makeRetention` validation (e.g., negative `maxEntries` causes `computeRetentionFloor` to drop all prior segments). Also, if a custom `JournalStore` returns `segments: []`, `snap.segments[snap.segments.length - 1]!` throws a `TypeError` defect rather than failing cleanly.
- **Remediation:** Validate `options.policy` via `makeRetention(options.policy)` in `Journal.open`, and guard `snap.segments.length === 0` in `readHead` and `migrate`.

### L3. `Visible.make` lacks `foreign` option and `journalVisibleCore.ts` uses plain property assignment for derived keys

- **Location:** `packages/metakit/src/journalVisibleCore.ts:185-196, 432-453`
- **Details:** `enqueue`, `drop`, and `rebase` accept `options.foreign`, but `Visible.make` does not pass `foreign` to `evalDerivedAll`, so derived expressions using foreign ops fail at `make` time. Also, `out[k] = ...` / `nextDerived[k] = ...` / `nextKept[k] = ...` would misbehave if a derived key were `'__proto__'`; prefer `Reflect.defineProperty` or `Object.create(null)` for internal maps.

### L4. `containsRedactedMarker` in `journalVerify.ts` ignores `stateAst` and can spuriously taint plain fields

- **Location:** `packages/metakit/src/journalVerify.ts:103-122`
- **Details:** If a plain (non-redacted) field legitimately stores `{ _id: 'metakit/Redacted' }` (which `historyEscape.ts` properly escapes on wire), `writeContainsRedacted` still returns `true` and taints that plain path during `Journal.verify`. Walking with `stateAst` (or checking redacted schema positions) avoids false positives.

---

## Verified Invariants

| Area | Result | Evidence |
|---|---|---|
| **Evaluator-free replay (`journalReplay.ts` + `journalRedactNormalize.ts`)** | **Pass** | Static runtime import trace shows 46 transitive modules and **0** imports of `ops/eval`, `transitionStep`, `transitionRun`, `transitionObserve`, `build`, `historyRecord`, `historyVerify`, `historyCodec`, or `historyEncode`. |
| **Error & `RejectedIntent.why` confidentiality** | **Pass** | All `Journal*Error` classes and `RejectedIntent.why` stop paths at redacted ancestors (`stopSegmentsAtRedacted`, `stopStringPathAtRedacted`, `whyToWire`) and never include redacted values. |
| **`encodePending` / `decodePending` redaction & `'client'` mode** | **Pass** | `encodePending` encodes via per-arm redacting codecs (`codecs.armCodec`). Both `decodePending` and `Visible.enqueue`/`stepOne` enforce `Object.hasOwn(machine.transitions, arm)` and `mode === 'client' => isClientArm(tr)`. |
| **JSON DoS limits & strict schema decoding** | **Pass** | `decodeEnvelope` and `decodePending` run `validateJsonLimits` (`maxBytes`, `maxDepth`) before `JSON.parse` and decode with `onExcessProperty: 'error'`. |
| **In-memory store concurrency & key safety** | **Pass** | `makeMemoryStore` uses atomic `Ref.modify` over `Map<string, StreamSnapshot>` with frozen snapshots/segments. |
