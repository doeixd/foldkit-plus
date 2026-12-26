# Design & Security Review: W12 Item 46 (`metakit-journal-DESIGN.md`)

**Date:** 2026-12-15
**Subject:** [`docs/design/metakit-journal-DESIGN.md`](../../metakit-journal-DESIGN.md) (W12 Item 46 parts (a)–(f): History Journal, Checkpoints, Retention, and Visible Model)
**Verified against:** HEAD `packages/metakit/src/` (`history*.ts`, `loweredObserved.ts`, `transitionObservePlan.ts`, `change.ts`, `kept*.ts`, `machineTypes.ts`, `build.ts`, `wholeCheck.ts`), `packages/metakit/test/` (`import-graph.test.ts`, `entry-closures.test.ts`, `base-boundary.test.ts`, `support/valuesAndReaders.ts`), `packages/successor/src/journal.ts`, `docs/design/metakit/workstreams/W12/item-46.md`, and `docs/direction.md`.

---

## Verdict: **Revise (5 High, 3 Medium, 5 Low)**

The high-level architectural direction is strong: unifying W12 item 46 directly onto `@doeixd/metakit/history` (`Recorded<M>`, `metakit-history@1`, `History.schema`, `History.crossSegment`, `History.upcastCommand`), keeping Stage 2 authenticated stores cleanly deferred under Decision 253 §11, and building `@doeixd/metakit/history/visible` over `Change.plans` + `Kept` + `Machine.stepObserved` is well-aligned with `docs/direction.md` and Decisions 209, 253, and 260.

However, verification against HEAD `packages/metakit/src/` uncovered **five High** (blocking) security, soundness, and architecture defects and **three Medium** defects that must be resolved in the design before implementation begins.

---

## High Findings (Blocking)

### H1. Security / Confidentiality: `Journal.install` leaks live `Redacted` values into `SegmentBoundary.Installed.writes`, and `encodeWriteWire` does not redact them

**Where:** Design §§3.3, 5.3, 7.2.

**Evidence in HEAD `src/`:**
- Section 5.3 stores the raw `writes: ReadonlyArray<ObservedWrite>` directly in `boundary: { _tag: 'Installed', authority, writes }`, and Section 7.2 claims: *"`Installed` boundary writes are encoded through the same `encodeWriteWire` + `escapeWireValue` pipeline used for `Admitted` writes."*
- In `packages/metakit/src/historyEncode.ts:68-97`, `encodeWriteWire` is module-private and only calls `escapeWireValue` (`historyEscape.ts:174-210`).
- `escapeWireValue` immediately returns non-plain objects unchanged (`if (!isPlainRecord(value)) return value` at `historyEscape.ts:183`). Live `Redacted` values and `Option.some(Redacted.make(...))` are **not** plain records.
- `History.record` avoids this leak only because `stepObserved` rejects `Redacted` with `Unobservable`, and `historyRecord.ts:117-132` (`fallbackObservedWrites`) explicitly runs `redactWriteValue` before storing `outcome.writes`. `Journal.install` bypasses `History.record` and calls `applyObserved` directly.
- Consequently:
  1. `boundary.writes` in memory retains live `Redacted` secrets (instead of `REDACTED_MARKER`), violating the zero-secret-in-stored-entry guarantee.
  2. When encoded via `encodeWriteWire` + `JSON.stringify`, `Option.some(Redacted.make(...))` serializes through Effect's `Option.toJSON()` as `{ _id: 'Option', _tag: 'Some', value: '<redacted>' }`, which does **not** match `isWireSomeRedacted` (`historyEscape.ts:121-125`) and breaks `decodeEnvelope` round-trip.

**Concrete Fix:**
1. In `Journal.install`, sanitize `writes` before storing them in `boundary.writes` using a shared write-redaction/wire-encoding helper (converting every `Redacted` to `REDACTED_MARKER`, encoding `Option`/`Set`/`Date` through the state field's `buildHistoryValueCodec` or `ObservedWrite` wire encoder) so `boundary.writes` never holds a live `Redacted` instance in memory or on the wire.
2. Export shared `encodeWriteWire` / `decodeWriteWire` helpers from `historyEncode.ts` / `historyCodec.ts` (handling `Option.some(REDACTED_MARKER)` cleanly), and require `Journal.decodeEnvelope` to run `isValidWritePlace(machine.stateSchema.ast, w)` and `decodeWriteWire` on every write in `SegmentBoundary.Installed.writes`.

---

### H2. Security / Soundness: `Journal.verify` / `Journal.verifyDecoded` lacks cross-segment integrity checks and cannot carry taint or budgets through `History.verify`

**Where:** Design §§5.7, 7.4.

**Evidence in HEAD `src/`:**
- Section 5.7 delegates each segment to `History.verify(machine, segment.recorded, runner, { budget: remainingBudget })`.
- **Tampering / checkpoint forgery gap:** `History.verify` (`packages/metakit/src/historyVerify.ts`) verifies a single segment in isolation and **never** checks `segment.recorded.previous`, segment `index` continuity, revision continuity, or whether `segment[k].recorded.start` actually matches `segment[k - 1]`'s final state. An attacker (or corrupted store) who modifies `segment[1].recorded.start` at a `Checkpoint` boundary—leaving `segment[1].entries` valid from the forged state—will pass `Journal.verify` / `Journal.verifyDecoded` with `Journal.passed(report) === true`.
- **Broken cross-segment taint propagation (Row 184):** Section 5.7 claims `Journal.verify` *"carries any active taint forward into the next segment's check."* However, `History.verify` (`historyVerify.ts:64-69, 166`) takes **no** `initialTaint` parameter and returns **no** `finalTaint` set; it initializes `tainted` solely from `findRedactedPlacesInStart(stateAst, h.start)`. If segment 0 skips an entry with a redacted input that writes a **plain** state field (e.g. `balance`), `tainted` contains `['balance']`. At a `Checkpoint` into segment 1, `findRedactedPlacesInStart` will not detect `['balance']`, so taint is silently dropped.
- **Budget accounting gap:** `VerificationRun` (`historyTypes.ts:422-452`) does not report `evaluationsUsed` (or `stepsUsed` on failure), so `Journal.verify` cannot accurately decrement `budget.evaluations` across segments using `History.verify`'s current return type.

**Concrete Fix:**
1. Require `Journal.verify` and `Journal.verifyDecoded` to enforce cross-segment integrity and report typed boundary failures (which make `Journal.passed(report)` return `false`):
   - `segment[0]`: if `boundary._tag === 'Initial'`, `recorded.previous` must be `Option.none()`; `endRevision === baseRevision + recorded.entries.length`.
   - For each `k > 0`:
     - `segment[k].index === segment[k - 1].index + 1` and revision continuity matches the boundary kind (see H3).
     - `segment[k].recorded.previous` equals `Option.some(hashAny(prevMachine, segment[k - 1].recorded))`.
     - For `Checkpoint`: `segment[k].recorded.start` matches `prevEndState` under `encodeForCompare` + `sameInMemoryRedacted`.
     - For `Installed`: every write passes `isValidWritePlace`, `applyObserved(prevEndState, boundary.writes, { schema })` passes `WholeCheck`, and the result matches `segment[k].recorded.start`.
2. Add an internal (or option-gated) `verifySegment` helper in `historyVerify.ts` that accepts `{ initialTaint?: ReadonlySet<string> }` and returns `{ verification, finalState, finalTaint, stepsUsed, evaluationsUsed }` so `Journal.verify` threads taint, final state, and remaining step/evaluation budgets soundly across `Checkpoint` and `Installed` boundaries.

---

### H3. Soundness & Architecture: `Journal.replay` breaks Row 168 when `schema` is omitted, skips branding checks, has ambiguous revision boundaries, and violates its own "zero transition evaluators" import claim

**Where:** Design §§2, 3.3, 5.2, 5.3, 5.5, 5.6, 8.

**Evidence in HEAD `src/`:**
1. **Unchecked `S` and broken Row 168 normalization when `schema` is omitted:** `replay<S>(stream, options: ReplayOptions<S> = {})` makes both `schema` and `plan` optional. Step 7 claims `replay` normalizes `WIRE_REDACTED_ID` markers to `Option.none()` / `null` / omitted key. In `historyMigrate.ts:114-181`, `normalizeRedactedMarkers` requires `SchemaAST.AST` (`ObservedPlan` does not encode `NullOr(Redacted)` or `optionalKey(Redacted)`). Calling `replay(stream)` without `schema` (or a redaction-aware plan) silently leaves raw `{ _id: 'metakit/Redacted' }` objects in the returned `S` and skips `KeyedTable`/`Set`/`Option` rehydration—a quiet fallback and unsound cast.
2. **Missing runtime `isBrandedHistory` guard:** Unlike `History.replay` (`historyReplay.ts:35`) and `History.replaySegment` (`historyMigrate.ts:82`), Section 5.6 never checks `isBrandedHistory(s.recorded)`. A custom `JournalStore` (or cast `Decoded<M>`) could feed unbranded/tampered segments directly into `loweredObserved.applyObserved` without failing with `ReplayError({ reason: 'unbranded', at: [] })`.
3. **Ambiguous revision boundaries across `Checkpoint` and `Migration`:**
   - Section 5.2 step 6 cuts a `Checkpoint` starting at `prevHead.endRevision`, so **two** segments satisfy `s.baseRevision <= target <= s.endRevision` when `target === prevHead.endRevision`. Section 5.6 step 5 assumes a *"unique segment `s`"*.
   - Section 5.5 (`Journal.migrate`) does not specify `baseRevision` at all. If `Migration` reuses `prevHead.endRevision`, `replay(stream, { upTo: prevHead.endRevision })` is ambiguous between `M1` state and `M2` state!
4. **Zero-transition import claim is contradicted by the module table:**
   - Section 8 places `replayAcross` (which calls `History.replaySegment` and `Migration.run`) in `journalReplay.ts`, and imports `historyEscape.ts` (which imports `absenceOf` from `./build.js` at `historyEscape.ts:12`, and `build.ts` re-exports `ops/eval.ts`, `transitionMake.ts`, and `transitionStep.ts`).
   - Furthermore, `normalizeRedactedMarkers` does not exist in `historyEscape.ts`—it is a private function in `historyMigrate.ts:114`.
   - As designed, `journalReplay.ts` pulls in the entire expression evaluator and transition machinery, failing Phase 1's own import-graph test.

**Concrete Fix:**
1. Require either `schema` (for full Schema-valid redaction normalization and cached `ObservedPlan`) OR an explicit `plan` (extended with or paired with a `RedactedPlan` for cold pages) so `replay` never returns unnormalized `WIRE_REDACTED_ID` markers or an unvalidated `S` cast.
2. Check `isBrandedHistory(s.recorded)` in `Journal.replay` before applying writes, failing with `ReplayError({ reason: 'unbranded', at: [] })` if unbranded.
3. Specify exact revision semantics for every `SegmentBoundary`:
   - `Initial`: `baseRevision = 0`.
   - `Checkpoint`: `baseRevision = prev.endRevision` (zero-cost revision); `replay` selects the **latest** segment with `s.baseRevision <= target` (so a checkpoint is preferred over replaying the prior segment).
   - `Installed`: `baseRevision = prev.endRevision + 1` (1 revision consumed).
   - `Migration`: `baseRevision = prev.endRevision + 1` (1 revision consumed, so `M1` and `M2` never collide on the same revision).
4. Move `replayAcross` out of `journalReplay.ts` into `journalOps.ts` (or `journalMigrate.ts`). Extract a pure `normalizeRedactedMarkers` helper that imports `absenceOf` directly from `./absence.js` (not `./build.js`), `optionInner` from `./absenceShape.js`, `readHeld` from `./nodeText.js`, and `redactedInner` from `./wholeCheckForms.js`—so `journalReplay.ts` truly reaches zero `ops/eval.ts`, `transition*.ts`, `build.ts`, or `history*.ts` evaluator modules.

---

### H4. Soundness & Concurrency: `Journal.append` breaks after redacted writes, is $O(k^2)$ per segment, has non-atomic checkpoint/compaction races, and hardcodes `'Streaming'`

**Where:** Design §§3.2, 4, 5.2.

**Evidence in HEAD `src/`:**
1. **Redacted writes break subsequent `Journal.append` calls:** Step 2 replays the head segment via `History.replaySegment(machine, head.recorded)`. In `historyMigrate.ts:78-109`, `replaySegment` does **not** normalize `REDACTED_MARKER`. When entry `i` writes a redacted field, `historyRecord.ts:149` records `{ kind: 'path', path, value: Option.some(REDACTED_MARKER) }`. On entry `i + 1`, `replaySegment` produces a state containing `{ _id: 'metakit/Redacted' }`, which fails `WholeCheck` / Schema validation inside `History.record`, breaking every subsequent append on that stream.
2. **$O(k^2)$ CPU cost per segment:** Replaying all `k` entries of `head.recorded` on every `Journal.append` makes appending `k` entries $O(k^2)$ (especially severe under `Retention.keepAll` or large `checkpointEvery`).
3. **Non-atomic multi-step commit (Steps 5–7):** `append` commits `ExtendHead` (Step 5), then calls `PushSegment` for auto-checkpoint (Step 6), then `truncateBefore` for auto-compact (Step 7). If another fiber commits between Step 5 and Step 6, `append` fails with `JournalConflictError` **after** the entry was already committed—causing retries to duplicate the command. Additionally, Step 1 only checks `expectedRevision` *"if provided"*; `store.commit` must always receive `options?.expectedRevision ?? snapshot.headRevision` to prevent lost updates.
4. **Unspecified magic string `'Streaming'` (Rule 22):** Section 5.2 step 6 checks whether *"the step exited a `Streaming` phase."* Stage 1 MetaKit has no built-in `'Streaming'` phase concept, and checking a magic string `'Streaming'` violates Rule 22.

**Concrete Fix:**
1. Either normalize redacted markers on head-state reconstruction (documenting clearly that a redacted field becomes absent after persistence, consistent with Row 168) AND cache the current head state in `JournalStore` / `StreamSnapshot` (avoiding $O(k^2)$ replay on every append), or track head state explicitly in `JournalStore`.
2. Make `ExtendHead` + optional auto-checkpoint atomic in `JournalStoreService.commit` (e.g. an `ExtendAndCheckpoint` update variant or atomic `commit` payload) and treat post-commit `compact` conflicts/no-ops as non-fatal so an already-committed `append` never returns `JournalConflictError`. Always pass `options?.expectedRevision ?? snapshot.headRevision` to `store.commit`, and define how `entriesSinceCompact` is incremented in `commit`.
3. Replace the magic `'Streaming'` check for `collapseStreamsOnExit` with an explicit, typed mechanism (e.g. passing a typed phase/state predicate or `collapseOnPhases` / deferring `collapseStreamsOnExit` trigger to a caller-supplied predicate over `(prevState, nextState)` rather than matching a literal `'Streaming'` string).

---

### H5. Architecture / Rule 26: Module role classifications violate `import-graph.test.ts` (`valuesAndReaders.ts`)

**Where:** Design §§2, 8.

**Evidence in HEAD `src/`:**
- Section 2 claims `journalTypes.ts` and `journalRetention.ts` are pure value definitions, while Section 8 lists `journalTypes.ts` as importing `hash`, `historyTypes`, and `transitionObserveSchema`.
- In `packages/metakit/test/support/valuesAndReaders.ts`, `hash.ts` (line 183), `historyTypes.ts` (line 201), and `transitionObserveSchema.ts` (line 587) are **all** classified `'reader'`. Under `packages/metakit/test/import-graph.test.ts:265-292`, any **value** import from a `'value'`/`'shared'` module to a `'reader'` module fails CI.
- Similarly, `journalVisible.ts` is listed as both the `./history/visible` package export and the module declaring `make`, `enqueue`, `drop`, `rebase`. Under `import-graph.test.ts:281-285` (*"An entry declares nothing of its own"*), `journalVisible.ts` must either be classified `'reader'` (like `history.ts` and `change.ts`) or sit behind a thin `'entry'` re-export barrel.

**Concrete Fix:**
1. Keep all imports from `hash.ts`, `historyTypes.ts`, and `transitionObserveSchema.ts` in `journalTypes.ts` strictly `import type` (erased by `import-graph.test.ts:20-35`)—or classify `journalTypes.ts` as `'reader'` (matching `historyTypes.ts`).
2. Explicitly specify the `valuesAndReaders.ts` role (`'value' | 'reader' | 'entry'`) for every new file in Section 8, and note that `./history/journal` and `./history/visible` must be registered in `packages/metakit/test/entry-closures.test.ts` (which asserts 100% coverage of `package.json` `exports` at line 154).

---

## Medium Findings (Should Fix Before Implementation)

### M1. Soundness & Gate G27: `VisibleModel` (`journalVisible.ts`) has stale `Kept` state, `Unobservable` refusal mismatch, and unredacted refusal paths

**Where:** Design §§6.1–6.3.

**Issues:**
1. **Stale `Kept` `PipelineState` after `Evaluate` / `Update(Term)`:** In Section 6.2 step 2, `Kept.stepPipeline` only runs inside `Change.next`'s `rows` callback (`Update(Rows)`). If a step's plan is `Evaluate` (e.g., a `membership` write replacing the list) or `Update(Term)`, `rows` is never called and the cached `PipelineState` stays at the pre-step state. On the next `Update(Rows)` step, `Kept.stepPipeline` applies the new delta to the stale `PipelineState`, producing a silently wrong derived value.
2. **False rejection on `Schema.Redacted` writes (Rule 1):** `Machine.stepObserved` refuses transitions that write `Schema.Redacted` values with `Why.Unobservable` (`historyRecord.ts:208-223`). `Visible.enqueue` currently treats any `stepObserved` failure as a rejected intent, disagreeing with `Machine.dispatch` and `History.record`.
3. **Unredacted refusal paths in `VisibleModel.rejected`:** `RejectedIntent.why` stores raw `Why` rather than `stopWhyWire` / redacted-stopped paths, risking secret-path leakage in error inspection.
4. **Missing API signatures & edge cases:** `Change.plans` (`change.ts:109-112`) returns `Effect.Effect<Plans<T, V>, never, R>`, not a plain value—`Visible.make` must specify whether it is sync (with `decide` disallowed, `R = never`) or returns an `Effect`. Also specify: (a) fallback to `evaluate()` when `Kept.pipelineOutcome` returns `Incomplete` or `Refused`; (b) behavior on duplicate `PendingIntent.id`; (c) `HistoryMode` enforcement if `Visible` is used in client mode.

**Concrete Fix:**
- Store per-spec `Option<PipelineState>` alongside `VisibleModel` (for both `base` and `current`). When a step takes `Evaluate` (or `Update(Term)` touching the list), invalidate or re-initialize that spec's `PipelineState` on `stepped.state` so subsequent `Update(Rows)` steps never read stale state.
- Mirror `History.record`'s `Unobservable` fallback (`runTransitionStep` + `fallbackObservedWrites`) in `Visible.enqueue`.
- Stop `RejectedIntent.why` places at redacted ancestors (using `stopWhyWire` / `stopSegmentsAtRedacted`).
- Document exact TypeScript signatures for `Visible.make`, `enqueue`, `drop`, and `rebase`, including `KeptOutcome.Incomplete` fallback and duplicate-id handling.

---

### M2. Security & Validation: `StreamId`, `decodeEnvelope`, migrated snapshots, and `decodePending` validation gaps

**Where:** Design §§3.1, 7.3.

**Issues:**
1. **`StreamId` sanitization:** Section 3.1 rejects empty/whitespace and forbidden keys, but does not reject path separators (`/`, `\`, `..`), ASCII control characters (`\x00`–`\x1f`, `\x7f`), or excessive length (e.g. `> 256`), which creates path-traversal / log-injection hazards for filesystem or KV `JournalStore` adapters. `decodeEnvelope` must re-run the same validator.
2. **Migrated streams cannot round-trip `encodeEnvelope` / `decodeEnvelope`:** Both functions take a single `machine: M`. A stream that crossed a `Migration` (`M1` -> `M2`) holds segments with different `pins.stateSchema`s; encoding or decoding segment 0 (`M1`) with `machineV2` will fail.
3. **Missing envelope structural invariants on decode:** `decodeEnvelope` must verify `segments.length >= 1`, `floorRevision === segments[0].baseRevision`, `headRevision === segments[last].endRevision`, `entriesSinceCompact >= 0` (integer), strictly increasing `index`, and `endRevision === baseRevision + recorded.entries.length`.
4. **`decodePending` mode enforcement:** `decodePending` must accept `mode?: HistoryMode` and refuse non-client arms in `'client'` mode (matching `historyCodec.ts:129-134`), verify `Object.hasOwn(machine.transitions, cmd.arm)`, and reject empty `PendingIntent.id`.

**Concrete Fix:**
- Tighten `Journal.stream(name)` validation and reuse it in `decodeEnvelope`.
- Either extend `encodeEnvelope` / `decodeEnvelope` to accept a machine table/list matched by `pins.stateSchema` (for uncompacted migrated streams), or explicitly scope them to homogeneous post-compaction snapshots and fail with a typed `HistoryDecodeError` / `HistoryEncodeError` on `stateSchema` mismatch.
- Add the structural invariants and client-mode checks above to `decodeEnvelope` and `decodePending`.

---

### M3. Soundness: `Journal.open` does not validate `start` against `machine.stateSchema`, and `Journal.routeOf` only handles one nesting level

**Where:** Design §§3.4, 5.1.

**Evidence in HEAD `src/`:**
- `History.recording(machine, start)` (`historyRecord.ts:67-89`) calls `buildHistorySchema(machine)` (which validates the Schema AST), **not** `WholeCheck` on `start`. `Journal.open` could therefore persist a Schema-invalid initial state.
- `Placement` (`machineTypes.ts:147-154`) records one lift level per arm; nested `Machine.attach` / `Machine.each` compositions chain `place.machine.transitions[place.tag]`. `StructuralRoute.eachKey` as a single `Option` cannot represent nested `Machine.each` placements, and reading `command.input[key]` must use `Object.hasOwn` to avoid prototype reads.

**Concrete Fix:**
- In `Journal.open`, validate `start` with `checkerOf(rebuilt(machine.stateSchema))(start)` before creating the initial segment, failing with a typed error (with redacted-stopped `at` path) if invalid.
- In `Journal.routeOf`, walk `placementOf` recursively to assemble the full `placementPath` and `eachKeys: ReadonlyArray<{ readonly field: string; readonly value: unknown }>` (or keep `eachKey` for the innermost/outermost and document single vs nested), reading input keys via `Object.hasOwn`.

---

## Low Findings (Polish / Clarity)

- **L1 (Rule 22 — `authority` validation):** Validate `authority` in `Journal.install` (non-empty, no control characters, bounded length) or introduce a typed `AuthorityId` handle matching `StreamId`.
- **L2 (Error formatting & redaction):** Give all `Journal*Error` classes (`JournalNotFoundError`, `JournalConflictError`, `RevisionCompactedError`, `RevisionOutOfRangeError`, `JournalInstallError`, `JournalStoreError`) concise `override get message()` getters matching `historyTypes.ts`, ensuring no secret or unvalidated input is ever interpolated.
- **L3 (TypeScript DX in `Journal.append`):** Typing `message: unknown` sacrifices call-site inference and exhaustiveness. Prefer `append(stream, machine, message: MessageOfMachine<M>, ...)` for typed callers plus `appendRaw(stream, machine, message: unknown, ...)` (or an overload) for untrusted wire inputs that exercise step-1 `Rejected` recording.
- **L4 (`packages/successor` Phase 4 note):** `packages/successor/src/journal.ts` currently enforces `dispatchId` idempotency (`DispatchConflict`) and `AtomicJournal` cross-stream transactions. Note explicitly in Section 9 that the Phase 4 adapter in `packages/successor` preserves `dispatchId` tracking in its storage layer alongside `Recorded<M>` segments.
- **L5 (Boundary & registration checklist):** List all repository boundary files to update in Section 8 (`packages/metakit/package.json`, `packages/metakit/test/support/valuesAndReaders.ts`, `packages/metakit/test/entry-closures.test.ts`), and clarify Section 2 (Rule 23) to distinguish internal sibling imports within `packages/metakit/src/` from external public imports.

---

## Pass 2 — Confirming Review (2026-12-15)

**Verdict: Approve (0H, 0M)**

Re-read the revised `docs/design/metakit-journal-DESIGN.md` in full and verified every finding from Pass 1 against HEAD `packages/metakit/src/` and `packages/metakit/test/`:

| Finding | Status | Verification |
|---|---|---|
| **H1** (`Journal.install` redaction leak & wire write encoding) | **Resolved** | `Journal.install` sanitizes `writes` via shared `sanitizeObservedWrites` before storing `boundary.writes`; shared `encodeWriteWire` / `decodeWriteWire` handle `Option.some(REDACTED_MARKER)`; `decodeEnvelope` runs `isValidWritePlace` + `decodeWriteWire` on `Installed.writes`. |
| **H2** (`Journal.verify` cross-segment integrity, taint & budgets) | **Resolved** | Internal `verifySegment` in `historyVerify.ts` threads `initialTaint` / `finalTaint`, `finalState`, `stepsUsed`, and `evaluationsUsed` without changing `History.verify`'s public signature; `BoundaryFailure` enforces `InitialHasPrevious`, `IndexDiscontinuity`, `RevisionDiscontinuity`, `PreviousHashMismatch`, `CheckpointStateMismatch`, and `InstallMismatch`; `Journal.passed` requires zero boundary failures. |
| **H3** (`Journal.replay` normalization, branding, revisions, zero-eval imports) | **Resolved** | `ReplayOptions<S>` requires `{ schema }` or `{ plan, redactedPlan }`; runtime `isBrandedHistory` check added; exact revision table (`Initial: 0`, `Checkpoint: prev.endRevision` preferring latest segment, `Installed`/`Migration: prev.endRevision + 1`) eliminates ambiguity; `replayAcross` moved to `journalOps.ts`; `journalReplay.ts` imports `isBrandedHistory` from `historyTypes.ts` (whose only runtime import is `effect`) and `journalRedactNormalize.ts` (importing only `./absence.js`, `./absenceShape.js`, `./nodeText.js`, `./wholeCheckForms.js`). |
| **H4** (`Journal.append` redacted writes, $O(1)$ head state, atomicity, `collapseOnExit`) | **Resolved** | `StreamSnapshot.headState` avoids $O(k^2)$ replay and normalizes redacted markers after persistence so subsequent appends pass `WholeCheck`; `ExtendAndCheckpoint` makes append + auto-checkpoint atomic under `options?.expectedRevision ?? snapshot.headRevision` with atomic `entriesSinceCompact` accounting; `collapseOnExit` uses a typed `(before, after) => boolean` predicate instead of a magic `'Streaming'` string. |
| **H5** (Rule 26 & `valuesAndReaders.ts` / `entry-closures.test.ts`) | **Resolved** | `journalTypes.ts` and `journalRetention.ts` are `'value'` with strictly `import type` from `'reader'` modules; `journal.ts` and `journalVisible.ts` are thin `'entry'` barrels (`journalVisibleCore.ts` is `'reader'`); all 5 repo registration/update points are listed in §8. |
| **M1** (`VisibleModel` soundness & G27) | **Resolved** | Exact sync signatures for `make`/`enqueue`/`drop`/`rebase`; `DuplicateIntentError`; `'client'` mode enforcement; `Why.Unobservable` fallback matching `History.record`; `WhyWire` redacted-stopped refusals; `Kept` `PipelineState` re-initialization after `Evaluate`/`Update(Term)` and `Incomplete`/`Refused` fallback. |
| **M2** (`StreamId`, `AuthorityId`, `JournalCodec`) | **Resolved** | `validateIdentifier` rejects path separators, `..`, control chars, whitespace, prototype keys, and length `> 128` (re-run in `decodeEnvelope`); multi-machine `encodeEnvelope`/`decodeEnvelope` matched by `pins.stateSchema`; full snapshot structural invariants and client-mode `decodePending` checks specified. |
| **M3** (`Journal.open` & `Journal.routeOf`) | **Resolved** | `Journal.open` validates `start` via `WholeCheck` (`JournalInvalidStartError` with redacted-stopped `at`); `Journal.routeOf` walks `placementOf` recursively into `states`, `placementPath`, `childTag`, and `eachKeys`, reading inputs via `Object.hasOwn`. |
| **L1–L5** | **Resolved** | `AuthorityId` branded handle, `override get message()` on all errors, typed `append` + `appendRaw`, `packages/successor` `dispatchId` note in §9, and §8 boundary checklist all addressed. |

### Non-Blocking Implementation Notes
1. When implementing `RedactedPlan` in `journalRedactNormalize.ts` (Phase 1), include `Union`, `Tuple`, and `Keyed` containers alongside `Object` and `Array` so cold-page `{ plan, redactedPlan }` replay matches `{ schema }` replay on tagged unions and keyed rows holding redacted fields.
2. In `journalTypes.ts`, ensure `SegmentWire` (used in `JournalInvalidStartError`) is imported via `import type { SegmentWire } from './historyWire.js'` so `journalTypes.ts` keeps zero value imports from `'reader'` modules.

Ready for Phase 1 implementation.
