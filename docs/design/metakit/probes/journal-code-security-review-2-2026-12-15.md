# Adversarial Code Security & Soundness Review (Pass 2) — `@doeixd/metakit/journal` & `@doeixd/metakit/journal/visible`

- **Date:** 2026-12-15
- **Commit Reviewed:** `bec60487b` (after Pass 1 fixes in `2e5b746be`)
- **Scope:** W12 Item 46, Row 262
  - `packages/metakit/src/journalTypes.ts`
  - `packages/metakit/src/journalRetention.ts`
  - `packages/metakit/src/journalRedactNormalize.ts`
  - `packages/metakit/src/journalStore.ts`
  - `packages/metakit/src/journalReplay.ts`
  - `packages/metakit/src/journalOps.ts`
  - `packages/metakit/src/journalMigrate.ts`
  - `packages/metakit/src/journalVerify.ts`
  - `packages/metakit/src/journalCodec.ts`
  - `packages/metakit/src/journalVisibleCore.ts`
  - `packages/metakit/src/journalVisibleKept.ts`
  - `packages/metakit/src/journal.ts`, `packages/metakit/src/journalVisible.ts`
  - `packages/metakit/src/historyEncode.ts`, `packages/metakit/src/historyRecord.ts`
  - `packages/metakit/test/journal-security.test.ts`
- **Verdict:** **Revise (0 High, 1 Medium, 1 Low)**

---

## Executive Summary

All four **High** findings (H1–H4), all four **Medium** findings (M1–M4), and all four **Low** findings (L1–L4) from Pass 1 have been verified against the implementation and the 60 passing journal tests (`test/journal-*.test.ts`). The evaluator-free replay closure (`journalReplay.ts` + `journalRedactNormalize.ts`) remains intact (51 transitive runtime modules, 0 evaluator/transition/history-verify/codec imports).

One **Medium** residual confidentiality gap (an unclosed corner of Pass 1's H3 in `Journal.migrate`) and one **Low** incremental-maintenance hardening item remain before final approval:

1. **M1 (New / H3 residual):** `Journal.migrate` scrubs live `Redacted` values from `snapshot.headState` but commits `recorded: crossed.segment` directly, allowing live `Redacted` values supplied during migration to persist inside `snapshot.segments[i].recorded.start` in `JournalStore`.
2. **L1 (New):** `VisibleModel`'s `advanceDerived` checks `writesOverlap(writes, b.sourcePath)` rather than outer-state write overlap when a `Keep` or `Update(Term)` plan skips `evaluate`; a `Kept` pipeline reading outer state can retain a stale `outerEnv` if a non-evaluating plan updates that outer field.

---

## Pass 1 Findings Verification Matrix

| ID | Pass 1 Issue | Status | Verification |
|---|---|---|---|
| **H1** | Forged `Migration` boundary passes `verifyDecoded` / `passed` | **Closed** | `journalVerify.ts:300-317` unconditionally emits `UnverifiedMigration` (`no-migration-proof` or `schema-pin-mismatch`) for any `Migration` at `k >= 1`; `k === 0` checks `toStateSchema === seg.recorded.pins.stateSchema`. `Journal.passed(report)` is `false`. |
| **H2** | `replayAcross` skips `isBrandedHistory` / `_tag === 'Recorded'` on `Migration` | **Closed** | `journalMigrate.ts:111-120` enforces `isBrandedHistory(seg.recorded)` (`unbranded`), `seg.recorded._tag === 'Recorded'` (`invalid-origin`), and rejects `Initial` at `i >= 1`. |
| **H3** | Live `Redacted` persists in `headState` & `recorded.start`; false `CheckpointStateMismatch` | **Partially Closed (see M1)** | Closed for `open`, `append`, `install`, and `checkpoint` (`journalOps.ts:219, 297, 415, 439`); `normalizeRedactedMarkers` strips both wire markers and live `Redacted` values; in-memory `Journal.verify` passes with 0 `CheckpointStateMismatch`. **Gap remains in `Journal.migrate` (`journalMigrate.ts:71-79`)**, tracked as M1 below. |
| **H4** | `sanitizeWriteValue` / `redactWriteValue` skip non-plain containers & allow `__proto__` pollution | **Closed** | Both `historyEncode.ts:69-121` and `historyRecord.ts:118-170` use `Reflect.defineProperty` (`putOwn`) and recurse into `Option`, `Array`, `Map`, `Set`, `KeyedTable` (`readerOf`), plain records, and `Schema.Class` instances (preserving prototype). `journalVerify.ts:118-159` checks `Redacted.isRedacted` and recurses into all container kinds. |
| **M1** | `VisibleModel` stale `Kept` on `Keep` / `KeepWhile` row mutations | **Closed** | `journalVisibleCore.ts:205-211` drops the `isTerm` guard and re-initializes `pipeAfter = initKept(b, after)` whenever `b !== undefined && !updatedViaRows && (ranEvaluate || writesOverlap(writes, b.sourcePath))`. |
| **M2** | `Visible.rebase` stale `Kept` on outer-state `confirmedWrites` or empty `confirmedWrites` | **Closed** | `journalVisibleCore.ts:430-442` only calls `stepKept` when `cw !== undefined && cw.length > 0 && prevPipe !== undefined && allWritesWithin(cw, b.sourcePath)`; otherwise falls back to `initKept(b, nextBase)`. |
| **M3** | `journalRedactNormalize.ts` skips `Schema.Class`, `ReadonlyMap`, recursive `Schema.suspend` | **Closed** | `journalRedactNormalize.ts` handles `Schema.Class` (`preserveProto: true` + `isRecordLike`), `Schema.ReadonlyMap` (`Map` plan), and recursive/mutually recursive `Schema.suspend` (`Lazy` slots + `hasConcreteRedaction`). (`Schema.ReadonlySet` cannot hold `Schema.Redacted` per `historyRedact.ts:198-208`.) |
| **M4** | Missing `Initial` `index === 0` / `baseRevision === 0` & `Migration` pin checks | **Closed** | `journalCodec.ts:335-368` and `journalVerify.ts:229-257, 309-316` enforce `Initial` `index === 0` & `baseRevision === 0` and validate `Migration` `fromStateSchema` / `toStateSchema` against adjacent segment `pins.stateSchema`. |
| **L1** | `validateIdentifier` allows `"."`; unbounded `PendingIntent.id` | **Closed** | `journalTypes.ts:49, 63-70` rejects `"."` in `validateIdentifier` and enforces `1..128` length and no ASCII control chars via `intentIdIssue` in both `decodePending` (`journalCodec.ts:483`) and `Visible.enqueue` (`journalVisibleCore.ts:336`). |
| **L2** | `Journal.open` skips `makeRetention`; empty `segments` throws `TypeError` | **Closed** | `journalOps.ts:218` validates `options.policy` via `makeRetention`; `readHead` (`journalOps.ts:128-134`) and `migrate` (`journalMigrate.ts:38-44`) fail cleanly with `JournalStoreError` on empty `segments`. |
| **L3** | `Visible.make` missing `foreign` option; plain `out[k] = ...` | **Closed** | `journalVisibleCore.ts:292, 306` threads `options?.foreign` into `evalDerivedAll`; `putOwn` (`Reflect.defineProperty`) and `nullDict` (`Object.create(null)`) in `journalVisibleKept.ts` prevent `__proto__` pollution. |
| **L4** | `containsRedactedMarker` ignores `stateAst` and spuriously taints plain fields | **Closed** | `journalVerify.ts:118-177` walks `stateAst` via `astAtWritePath`, `childFieldAst`, and `childElementAst`, treating `{ _id: 'metakit/Redacted' }` as redacted only at redacted schema positions. |

---

## Remaining Findings

### M1. `Journal.migrate` persists un-scrubbed live `Redacted` values in `segment.recorded.start`

- **Location:** `packages/metakit/src/journalMigrate.ts:47-80`
- **Root Cause:**
  `Journal.migrate` calls `crossSegment(mm, head.recorded, { supplied, ... })`, which constructs `crossed.segment` with `start: startV2` directly from `runMigration` (`historyMigrate.ts:318, 333`). `Journal.migrate` then scrubs `nextHead = normalizeRedactedMarkers(crossed.segment.start, mm.to.stateSchema.ast)` for `snapshot.headState` (line 73), **but commits `recorded: crossed.segment` directly** (line 71).
- **Counterexample:**
  1. Define a migration `mm: MachineMigration<M1, M2, { token: Option.Option<Redacted.Redacted<string>> }>` whose `transform` initializes `V2.token` from `supplied.token`.
  2. Call `Journal.migrate(s, mm, { supplied: { token: Option.some(Redacted.make('TOP_SECRET')) } })`.
  3. Inspect `store.read(s)`:
     - `snapshot.headState` has `token: Option.none()` (scrubbed).
     - `snapshot.segments[1].recorded.start.token` still holds the live `Option.some(Redacted.make('TOP_SECRET'))`, extractable via `Redacted.value(...)`.
  This violates the H3 invariant enforced by `open`, `append`, `install`, and `checkpoint` that `JournalStore` never persists live `Redacted` instances in `StreamSnapshot`.
- **Remediation:**
  In `journalMigrate.ts`, after computing `nextHead = normalizeRedactedMarkers(crossed.segment.start, mm.to.stateSchema.ast)`, build the committed `Recorded<M2>` segment from `nextHead` (using `recording(mm.to, nextHead, { mode: crossed.segment.mode, previous: crossed.segment.previous })` + `finish(..., finishOpts(options?.foreignIdentities))`) while keeping `startV2: crossed.segment.start` in the returned result for the live caller (matching `Journal.append` and `Journal.install`).

---

### L1. `VisibleModel` `advanceDerived` does not refresh `Kept` `outerEnv` if a non-evaluating plan mutates outer state

- **Location:** `packages/metakit/src/journalVisibleCore.ts:194-212`
- **Details:**
  In `advanceDerived`, when a `Kept` pipeline reads an outer state field (e.g., `Arr.count(state.accounts, r => Ord.gt(r.balance, state.minPrice))`), `pipeAfter` is only re-initialized if `ranEvaluate || writesOverlap(writes, b.sourcePath)`. If a transition mutates `state.minPrice` under a `Keep` or `Update(Term)` plan (for example via custom `options.plans` or a future `KeepWhile` / algebraic `Update(Term)` plan) without invoking `evaluate`, `ranEvaluate` is `false` and `writesOverlap(writes, ['accounts'])` is `false`, leaving `prevPipe.outerEnv` stale for subsequent `Rows` steps. Similarly, the `rows:` callback does not guard `stepKept` with `allWritesWithin(writes, listPath)` as `Visible.rebase` does.
- **Remediation:**
  Guard `stepKept` in `rows:` with `allWritesWithin(writes, listPath)` (falling back to `evalFresh()` otherwise), and if `b.pipeline` references outer state paths, re-initialize `pipeAfter` whenever `writes` overlaps any of those outer paths.

---

## Verified Invariants

| Area | Result | Evidence |
|---|---|---|
| **Evaluator-free replay closure** | **Pass** | Static runtime import trace from `journalReplay.ts` visits 51 transitive modules with **0** imports of `ops/eval`, `transitionStep`, `transitionRun`, `transitionObserve`, `build`, `historyRecord`, `historyVerify`, `historyCodec`, `historyEncode`, `journalOps`, `journalMigrate`, `journalVerify`, or `journalCodec`. |
| **Test suite** | **Pass** | `vitest run test/journal-core.test.ts test/journal-ops-verify-codec.test.ts test/journal-visible.test.ts test/journal-security.test.ts` — 4 files, 60/60 tests passing. |
| **Migration forgery & branding** | **Pass** | Unverified `Migration` at `k >= 1` always fails `Journal.passed`; `replayAcross` enforces `isBrandedHistory` and `_tag === 'Recorded'` on every segment including `Migration`. |
| **Prototype pollution & identifier bounds** | **Pass** | `Reflect.defineProperty` / `Object.create(null)` used across `sanitizeWriteValue`, `redactWriteValue`, `journalRedactNormalize`, and `journalVisibleKept`; `validateIdentifier` rejects `"."`, traversal, control chars, and prototype keys; `intentIdIssue` bounds `PendingIntent.id`. |

---

## Verdict

**Revise (0 High, 1 Medium, 1 Low)** — Close **M1** in `journalMigrate.ts` (and optionally **L1** in `journalVisibleCore.ts`) with a regression test for a migration supplying a live `Redacted` value.

---

## Pass 3 — Confirming Security Check (`594c7ff94`)

- **M1 (live `Redacted` scrubbing in `Journal.migrate`):** Closed — `journalMigrate.ts:62-85` scrubs `nextHead` and rebuilds `scrubbedSegment` when `!Object.is(nextHead, crossed.segment.start)`.
- **L1 (`rows:` outer-write guard in `advanceDerived`):** Closed — `journalVisibleCore.ts:195` now guards `stepKept` with `!allWritesWithin(writes, listPath)`.

### New Finding Introduced in `594c7ff94`

#### H1 (Regression). `Journal.migrate` drops `mode: crossed.segment.mode` when rebuilding `scrubbedSegment`, escalating `'client'` streams to `'host'` mode

- **Location:** `packages/metakit/src/journalMigrate.ts:67`
- **Root Cause:**
  ```ts
  recording(mm.to, nextHead as never, { previous: crossed.segment.previous })
  ```
  `recording(...)` defaults `mode` to `'host'` (`historyRecord.ts:84`). When a stream opened in `mode: 'client'` migrates with a live `Redacted` value (so `!Object.is(nextHead, crossed.segment.start)`), `scrubbedSegment.mode` silently flips from `'client'` to `'host'`, bypassing `isClientArm` enforcement on all subsequent `Journal.append` / `Journal.appendRaw` calls.
- **Remediation:**
  Pass `mode: crossed.segment.mode` in `journalMigrate.ts:67`:
  ```ts
  recording(mm.to, nextHead as never, {
    mode: crossed.segment.mode,
    previous: crossed.segment.previous,
  })
  ```
  and assert `migratedSeg.recorded.mode === 'client'` in the migration security test.

### Pass 3 Verdict

**Revise (1 High, 0 Medium)** — Pass `mode: crossed.segment.mode` to `recording(...)` in `journalMigrate.ts:67`.

---

## Pass 4 — Confirming Verdict (`035d3ad6b`)

- **Pass 3 H1 (`mode: crossed.segment.mode` in `Journal.migrate`):** Closed — `packages/metakit/src/journalMigrate.ts:67-70` now passes `{ mode: crossed.segment.mode, previous: crossed.segment.previous }` to `recording(...)`, and `packages/metakit/test/journal-security.test.ts:788-800` asserts `mode === 'client'` is preserved alongside live `Redacted` scrubbing in `recorded.start` and `headState`.
- **All Pass 1 (H1–H4, M1–M4, L1–L4), Pass 2 (M1, L1), and Pass 3 (H1) findings are verified closed.**

### Final Verdict

**Approve (0H, 0M)**
