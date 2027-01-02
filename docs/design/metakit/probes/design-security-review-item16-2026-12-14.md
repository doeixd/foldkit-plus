# Design & Security Review — W12 Item 16 (`metakit-generated-scenarios-DESIGN.md`)

**Date:** 2026-12-14
**Target:** `docs/design/metakit-generated-scenarios-DESIGN.md`
**References checked:** `docs/design/metakit/workstreams/W12/item-16.md`, `docs/design/metakit/decisions/253.md`, `packages/metakit/src/history.ts`, `historyTypes.ts`, `historyWitness.ts`, `historyRecord.ts`, `historyCodec.ts`, `historyEncode.ts`, `historySchema.ts`, `historyVerify.ts`, `historyReplay.ts`, `historyFlow.ts`, `temporal.ts`, `temporalWalk.ts`, `conformance.ts`, `conformanceValues.ts`, `passes/shapeSchema.ts`, `machinePhaseGraph.ts`, `machineStart.ts`, `prove/machine.ts`, `prove/transition.ts`, `prove/witness.ts`, `ops/eq.ts`, `test/entry-closures.test.ts`, `package.json`.

## Verdict: Request Changes

The core architecture is strong and well-aligned with Decision 253 and the MetaKit plan: one bounded BFS engine in `@doeixd/metakit/temporal`, zero new trace formats, zero solver dependency (Rule 10), typed arm references (Rule 22), and checked stepping doors on `@doeixd/metakit/history` (Rule 23) instead of exposing `brandHistory`. All W12 item 16 done-when requirements are addressed in outline.

However, verifying the design against the actual codebase turned up **five High** and **four Medium** issues (entry-closure violation, incomplete security validation on the new `/history` doors, a type/runtime contradiction in `Temporal.shrink`, broken assumptions about state deduplication helpers, and several resource-exhaustion/bound gaps) that should be fixed in the design before implementation starts.

---

## High Findings

### H1. Entry-closure and Rule 10 violation: `@doeixd/metakit/temporal` cannot import `@doeixd/metakit/conformance`
- **Where:** §2 table (Rule 23, line 56) states `@doeixd/metakit/temporal` imports public exports of `@doeixd/metakit/conformance`.
- **Verified against source:** `packages/metakit/src/conformance.ts:54` re-exports `./conformanceLowerings.js`, which brings `sql` and `prove` / `z3-solver` into `./conformance`'s closure (`packages/metakit/test/entry-closures.test.ts:109-111`). `./temporal` excludes `inMemory = [sql, drizzle, solver, storeCheck]` (`entry-closures.test.ts:18, 101`). Importing `@doeixd/metakit/conformance` from `temporalInputs.ts` will fail `entry-closures.test.ts` and violate Rule 10.
- **Concrete fix:** Import `valuesForSchema` directly from `./conformanceValues.js` (whose closure is only `effect`, `effect/Arbitrary`, `conformanceShapes.ts`, `path.ts`, and `passes/shapeSchema.ts` — none of `inMemory`), and update §2's Rule 23 row to reflect this internal module boundary.

### H2. Security and soundness gaps in the new `History.generated` and `History.witnessTrace` doors
- **Where:** §2 ("Sanctioned `@doeixd/metakit/history` Doors", lines 67–115).
- **Verified against source:**
  1. **Missing `start` validation:** Neither door validates `start` against `machine.stateSchema` (`checkedState` in `machineStart.ts:38`). A 0-entry `History.generated(machine, badStart, [], meta)` or a `History.witnessTrace` from an invalid `start` could mint a branded history from an illegal state (allowing forged witnesses from impossible states).
  2. **Missing `mode: 'client'` and `Object.hasOwn` checks:** `historyCodec.ts:123-134` and `historyRecord.ts:168-174` check `Object.hasOwn(machine.transitions, tag)` and reject non-client arms (`!isClientArm(arm)`) when `mode === 'client'`. The design omits both checks on `generated` and `witnessTrace`.
  3. **Undefined handling of step-1 refusals (`Input` / `Supplied`):** `Generated` and `Witness` only allow `SentCommand<M>`, never `RejectedCommand<M>` (`historyTypes.ts:165-168`, `historySchema.ts:369-390`), and `History.encode` fails with `HistoryEncodeError` if a `SentCommand`'s `input`/`supplied` violates its arm Schema (`historyEncode.ts:116-129`). Neither door states how step-1 refusals are rejected.
  4. **Forgeable `reached: true` and unchecked `WitnessClaim`:** `witnessTrace` accepts `{ reached?: boolean }` without verifying that `start` equals `machine.start` when `reached: true`. It also does not explicitly reject `commands.length === 0` or check `hasOnlyCoreOps(claim.expr.node)` (`historySchema.ts:105`) for `Predicate` claims before branding (which would mint an unencodable `Witness<M>`).
  5. **Non-finite metadata and caller mutation:** `GeneratedSchema` uses `Schema.Number` for `seed` and `bounds`; `NaN`/`±Infinity` serialize to `null` and fail `History.decode`. Neither `meta.bounds` nor `meta.assumptions` is specified as cloned/frozen.
  6. **`History.Foreign` and `Unobservable` fallback:** `historyWitness.ts:428, 483` currently lacks both `History.Foreign` (`implementations` + `identities` passed to `computePins`) and `historyRecord.ts:208-223`'s `Unobservable` fallback for `Redacted` writes. Without passing `foreign.identities` to `computePins`, `History.verify` will report `Drifted` on foreign identities.
- **Concrete fix:** Specify the exact gatekeeper checks for `historyBuild.ts`:
  - Validate `History.schema(machine)` and `checkedState(machine.stateSchema, start, ...)` up front.
  - Validate each command with `Object.hasOwn(machine.transitions, cmd.arm)` and `mode === 'client' => isClientArm(arm)`.
  - Reject any step-1 refusal (`isStepOneRefusal(why)`) with a typed error (never brand invalid inputs into `SentCommand`).
  - In `witnessTrace`: reject `commands.length === 0` with `WitnessError`; reject non-core-op `Predicate` claims with `HistoryEncodeError`; only permit `reached: true` when `Option.isSome(machine.start)` and `start` matches `machine.start` (via `encodeForCompare` + `sameInMemoryRedacted`).
  - In `generated`: reject non-finite numbers in `seed`, `bounds`, and numeric `assumptions`; defensively clone and freeze `bounds` and `assumptions`.
  - Read `Effect.serviceOption(Foreign)` in both doors (and in `History.witness` as a wrapper), passing `implementations` to stepping and `identities` to `computePins`, and share `historyRecord.ts`'s `Unobservable` redacted-write fallback.

### H3. `Temporal.shrink` type/runtime contradiction on `Recorded<M>` and unbounded Phase 4 candidate generation
- **Where:** §4.5 (lines 426–435) and §5 (lines 544–562).
- **Verified against source:** `shrink` is typed `<M extends AnyMachine, H extends RunHistory<M>, R = never>` returning `ShrinkResult<M, H>`, where `RunHistory<M> = Recorded<M> | Generated<M> | Witness<M>` (`historyTypes.ts:236`). However:
  - §5 says `shrink` rebuilds candidates via `History.generated` / `History.witnessTrace`, which **cannot** produce a `Recorded<M>`.
  - A `Recorded<M>` may have `previous: Option.some(...)` or `Rejected` entries (whose raw inputs are stripped per Decision 253 and cannot be re-stepped).
  - Phase 4 value shrinking does not bound recursion depth or lazy generation: eagerly materializing all shrunk candidates of a deeply nested struct/array can OOM before `maxShrinkSteps` is consulted.
- **Concrete fix:**
  - Narrow `Temporal.shrink` to `H extends Generated<M> | Witness<M>` (or, if `Recorded<M>` must be supported, explicitly return `ShrinkResult<M, Generated<M>>` and fail with a typed error on `previous: Some` or `Rejected` entries).
  - Generate Phase 4 value-shrink candidates lazily (or with a per-value cap) with a fixed `MAX_SHRINK_DEPTH` (e.g., `16`), and decrement `maxShrinkSteps` on every candidate rebuild attempt — including candidates that fail `History.witnessTrace` with `WitnessError`.

### H4. Canonical state deduplication (§3.4) relies on unexported/incomplete helpers and risks secret exposure or state collapse
- **Where:** §3.4 (lines 195–199).
- **Verified against source:**
  - `encodeForCompare` (`historyWitness.ts:58-67`) is **not** exported from `history.ts`, and its fallback when `canonical` fails is `JSON.stringify(wire)` — which collapses `-0` into `0` and `NaN`/`±Infinity` into `null`.
  - `valueKey` (`conformanceValues.ts:37-69`) is **not** exported and does **not** handle `HeldList` (`Keyed`), `Redacted`, or cyclic references.
  - Leaving "an in-memory discriminator for `Redacted` values" unspecified risks embedding plaintext `Redacted.value(x)` into key strings.
- **Concrete fix:** Specify a dedicated `canonicalStateKey(value, redactedIds)` helper in `temporalExplore.ts` (with cycle guard) that explicitly distinguishes `-0`/`0`, `NaN`, `±Infinity`, `bigint`, `undefined`, `Option`, `HeldList` (`isHeldList(v) ? v.toArray()`), `Set`, `Map`, `Date`, and `RegExp`, and maps each distinct `Redacted.value(v)` to an ephemeral per-run sequential ID (`#r0`, `#r1`, …) stored in a local `Map` so plaintext secrets never enter key strings.

### H5. Unbounded work / combinatorial blowup gaps across exploration, generation, and candidate synthesis
- **Where:** §3.2 (line 132), §3.3 (line 193), §4.1–4.4, §6 (lines 577–591), §7 (line 609).
- **Gaps found:**
  1. **`input` × `supplied` Cartesian product:** An arm with both `inputSchema` (up to `finiteCap = 32`) and `suppliedSchema` (up to `32`) produces `1,024` pairs per state; even with `maxInputsPerArm = 12`, that is `144` pairs per arm per state. Also, `exhaustiveInputs` is only sound if the *entire* `(input, supplied)` product was explored without truncation.
  2. **`Temporal.generate` random walks:** `scenarios`, `maxLength`, and `refusedRatio` are missing from §7's bound validation, and random-walk step selection has no overall `maxSteps` cap (potentially evaluating `scenarios × maxLength × |arms| × |candidates|` steps).
  3. **`assumptions.start` / `from` cardinality:** No `maxStarts` bound (or cap against `maxStates`) is defined when drawing start states from `assumptions.start` or receiving a large `from` array.
  4. **BFS queue memory and `Array.shift()`:** Checking `visited.size < maxStates` only on dequeue allows the queue to grow to `O(maxStates × |arms| × |candidates|)`; copying full command arrays per node uses `O(maxStates × maxDepth)` memory; `Array.shift()` is `O(n)` per pop (`O(n²)` total).
  5. **`CandidateFact` leaf extraction & `pairs` size:** Walking `machine.stateSchema` for leaf paths without a `visiting` cycle guard (`Schema.Suspend`) will stack-overflow on recursive schemas, and has no `maxPathDepth` / `maxFields` cap. Additionally, `FieldPair.pairs` for `'equal' | 'lte' | 'gte'` is uncapped and could copy all `maxStates` pairs.
- **Concrete fix:**
  - Bound combined `(input, supplied)` pairs per arm (by `finiteCap` when both are finite and product `<= finiteCap`, otherwise sampled/zipped up to `maxInputsPerArm`, setting `exhaustive: false` whenever truncated).
  - Validate `scenarios` (non-negative int), `maxLength` (non-negative int), `refusedRatio` (finite in `[0, 1]`), and enforce a total reference-evaluation budget (`bounds.maxSteps`) across `generate`'s random walks.
  - Cap drawn start states by `maxStarts` (default `min(finiteCap, maxStates)`) and cap `visited.size <= maxStates` on **enqueue**, using a head-index queue pointer (`queue[head++]`) and compact parent pointers `{ parent, command, state }`.
  - Add `visiting` cycle detection, `maxPathDepth` (e.g. 8), and `maxFields` (e.g. 64) to `CandidateFact` leaf extraction, and cap `FieldPair.pairs` at `maxObservedValues`.

---

## Medium Findings

### M1. Redaction interaction with `CandidateFact`, `DiagnosisReport.format`, input drawing, and `History.verify`
- **Where:** §3.2 (line 149), §4.4 (line 387), §4.6 (line 514), §6 (line 577).
- **Verified against source:**
  - `CandidateFact` exclusion must both reuse `collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), [])` (`historyFlow.ts:28`, which handles `Option(Redacted)`, `NullOr(Redacted)`, `Suspend`, union variants, `Keyed`, `Map`) **and** check `!Redacted.isRedacted(v)` (deeply) at runtime as defense-in-depth.
  - `DiagnosisReport.format()` must format `before` through the redacting codec, never raw `JSON.stringify(before)`.
  - Because `History.schema(machine)` forbids unwrapped `Schema.Redacted` (Decision 253), input drawing in §3.2 must handle `Option(Redacted(T))` and `NullOr(Redacted(T))` (not just bare `Redacted(T)`).
  - In `historyVerify.ts:303-310, 506-514`, any entry whose command has a redacted schema position (`commandHasRedacted`) is skipped, returning `Partial` (not `Agreed`, so `History.passed` is `false` and `WitnessClaim` is skipped). Similarly, opaque arms verify with `run._tag === 'Agreed'` and `identity._tag === 'Unhashable'` (`historyWitness.ts:389-391`). Update §4.4 / §9 to document these exact verification outcomes accurately.

### M2. False dead-end reporting on frontier or budget-truncated states
- **Where:** §4.2 (lines 262–265, 287).
- **Issue:** States at `depth === maxDepth` are not expanded, and a state whose expansion is cut short by `maxSteps` has not evaluated all arms/candidates. Classifying either as a `DeadEnd` produces false positives.
- **Concrete fix:** Only record a state in `deadEnds` when its depth `< maxDepth`, every arm and candidate pair for that state was evaluated without hitting `maxSteps`, and zero transitions were admitted. Document that when `exhaustiveInputs === false`, a dead end is relative to the sampled inputs.

### M3. Spec-vs-prose contradictions and semantic edge cases in `explore` and `diagnose`
- **Where:** §3.3 (line 192) vs §4.2 (line 285); §4.1 (lines 227, 235); §4.2 (line 295); §4.6 (lines 452, 505, 525–535).
- **Issues:**
  1. §3.3 line 192 claims `ExploreReport.assumptions` returns a structured `AssumptionSummary` with `Digest<'schema'>`, but §4.2 defines `ExploreStats.assumptions` as `Readonly<Record<string, string | number | boolean>>` and has no `ExploreReport` or `AssumptionSummary`. Reconcile the two.
  2. Passing both `from` and `assumptions.start` has undefined behavior; throw at definition time (Rule 11).
  3. `ExploreResult.Defect.witness` is documented as `reached: true` even when `from` or `assumptions.start` overrode `machine.start`. Only set `reached: true` when the witness begins at `machine.start`.
  4. `explore` and `diagnose` list `WitnessError` in their Effect error channel, yet `diagnose` is specified to catch `WitnessError` per arm and emit `_tag: 'Unreplayed'` (line 505). Remove `WitnessError` from `diagnose`'s error channel (and `explore`'s, since an internal defect witness should never fail its own claim).
  5. `ProofReportInput.witness.claim` is optional (`claim?: ...`) without specifying fallback behavior when omitted; specify how `diagnose` derives the claim if absent (or make it required once Phase 1 updates `WitnessReport`).
  6. When `stats.exhausted === false`, `NotInductive` is bounded evidence (Rule 4): `DiagnosisReport.format()` should explicitly distinguish "not reached within bounds" from "unreachable (exhaustive walk)". Also clarify whether a reachable defect found on a refuted arm during `diagnose`'s BFS upgrades that arm to `Defect` even if it occurs at a different `before` state than the solver's model.
  7. Validate `options.invariants` with `hasOnlyCoreOps` up front in `Temporal.explore` so a failing invariant cannot fail later during `WitnessClaim.Predicate` encoding.

### M4. `CandidateFact` synthesis edge cases and nonexistent `Eq.in_` reference
- **Where:** §6 (lines 581–591).
- **Verified against source:**
  - Empty reached set `R` yields `Infinity` / `-Infinity` bounds; guard `R.length === 0`.
  - Any `NaN` or non-finite value in `R` corrupts `min`/`max` and `lte`/`gte`; require `Number.isFinite` for all `s ∈ R` on numeric candidates.
  - Line 585 cites `Eq.in_(path, V_p)`, which does not exist in `packages/metakit/src/ops/eq.ts:170-175` (actual exports: `Eq.inSet`, `Eq.in`, `Eq.oneOf`). Use `Eq.oneOf` (or `Eq.inSet`).

---

## Low Findings

### L1. Type precision and API ergonomics
- `PhaseCoverage` (§4.2, line 289) erases `Name` to `string` instead of inferring `PhaseNameOf<TransitionsOf<M>>`, and does not state how placed child machines (`Machine.lift` / `Machine.each`, present on `Machine.phaseTable` in `machinePhaseGraph.ts:382`) are handled.
- `ArmInputSummary.tag` (§4.2, line 268) is `string`; parameterize as `ArmInputSummary<Tag extends string = string>` with `TagOf<M>`.
- `Temporal.narrow(arm, {})` (§3.3, line 169) allows an empty schemas object and does not specify behavior if `input` (or `supplied`) is passed for an arm with `inputSchema: Option.none()` (or `suppliedSchema: Option.none()`); reject both at definition time (Rule 11).
- Consider `Data.TaggedEnum` for `ExploreResult`, `ReachResult`, `ArmDiagnosis`, and `CandidateFact` to match `WalkResult` in `temporalWalk.ts:27-41`.

### L2. Package export & closure test wiring for `./history`
- `packages/metakit/package.json` and `packages/metakit/test/entry-closures.test.ts` do not yet include `./history` (presumably awaiting W12 item 63's final wiring). When item 16 lands, ensure `entry-closures.test.ts` verifies both `./history` (excluding `temporal*`, `sql`, `drizzle`, `solver`, `compile*`, `storeCheck`) and `./temporal` (excluding `sql`, `drizzle`, `solver`, `storeCheck`).

---

## Confirming Review (2026-12-14)

**Verdict: Approve (0H, 0M)**

Re-read the revised `docs/design/metakit-generated-scenarios-DESIGN.md` in full. Every finding from the initial review is cleanly resolved with no new regressions:

- **H1:** `@doeixd/metakit/temporal` now imports `valuesForSchema` directly from `./conformanceValues.js` rather than `@doeixd/metakit/conformance`, keeping SQL and `z3-solver` out of `./temporal`'s closure (§2, §3.2, §10).
- **H2:** All six gatekeeper checks on `History.generated` and `History.witnessTrace` (`History.schema` + `checkedState(start)`, `Object.hasOwn` + `isClientArm`, step-1 refusal rejection, non-empty `commands` + `hasOnlyCoreOps` + `reached: true` start-equality check, finite cloned/frozen metadata, and `Effect.serviceOption(Foreign)` into both stepping and `computePins` with `Unobservable` redacted-write fallback) are explicitly specified (§2, §9 Phase 1).
- **H3:** `Temporal.shrink` is narrowed to `ShrinkableHistory<M> = Generated<M> | Witness<M>` (removing the `Recorded<M>` contradiction and `WitnessError` from the error channel), with lazy `MAX_SHRINK_DEPTH = 16` Phase 4 shrinking and budget decrements on every rebuild attempt (§4.5, §5).
- **H4:** Dedicated cycle-safe `canonicalStateKey(value, redactedIds)` handles all JS/MetaKit value types and assigns ephemeral per-run `#rN` IDs for `Redacted` values without exposing plaintext secrets (§3.4). *(Implementation note: key `redactedIds` by the inner value's recursive canonical key in `Map<string, number>` rather than by object reference, so structurally equal objects inside `Redacted` collapse cleanly without leaking secret text into the outer key.)*
- **H5:** All five resource-exhaustion gaps are bounded: `(input, supplied)` Cartesian product capped and reflected in `exhaustiveInputs`, `generate` options validated and sharing `bounds.maxSteps`, `maxStarts` added, enqueue-time `maxStates` + O(1) head-index queue + parent pointers specified, and `CandidateFact` leaf extraction bounded by `visiting` cycle guard, `maxPathDepth`, `maxFields`, and capped `FieldPair.pairs` (§3.2, §4.1–4.4, §6, §7).
- **M1–M4:** Two-layer redaction exclusion (`collectRedactedPaths` + runtime check), redacted `DiagnosisReport.format()`, `Option(Redacted)`/`NullOr(Redacted)` drawing, accurate `History.verify` outcomes (`Partial` / `Unhashable`), frontier-safe `deadEnds`, reconciled `assumptionDetails`, `from` vs `assumptions.start` mutual exclusion, `hasOnlyCoreOps` invariant validation, `WitnessError` caught per arm in `diagnose` with claim derivation and reachable-defect upgrade, empty-`R` and `Number.isFinite` guards, and `Eq.oneOf` are all addressed.
- **L1–L2:** `PhaseCoverage` (`PhaseNameOf` + `children`), parameterized `ArmInputSummary<Tag>`, strict `NarrowSchemas`, `Data.TaggedEnum` results, and `./history` + `./temporal` closure test wiring are all in place.

Ready for implementation.
