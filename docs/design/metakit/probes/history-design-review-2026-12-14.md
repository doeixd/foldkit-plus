# Design review of the MetaKit history format

**Date:** 2026-12-14. **Under review:** [`metakit-history-DESIGN.md`](../../metakit-history-DESIGN.md) (`789494b16`). **Source read at:** `1fc130e55` (`packages/metakit` is unchanged from the note's cited revision `6debf0919`). **Reviewer:** Gemini 4 Neon, independent design review per `AGENTS.md` and `docs/design/metakit/reviews.md`.

## The problem this review checks

You want one recorded format for sequences of state-machine steps, shared by hand-written tests, production journals, generated walks, prover counterexamples, and the conformance corpus. If each tool invents its own format, you maintain five codecs and four converters, and a counterexample the prover finds cannot replay through the test runner.

`metakit-history-DESIGN.md` proposes one Effect Schema (`History.schema(machine)`) with four origin tags (`Recorded`, `Authored`, `Generated`, `Witness`), two operations (`replay` and `verify`), a `Runner` interface for cross-reader checks, and six departures from earlier plan rows.

**The short answer.** The note's central idea is right: one Schema whose tag records provenance, pinning only histories produced by running, separating state-fold `replay` from re-execution `verify`, and separating hash `Drifted` from run `Agreed`/`Differs`. However, the design rests on several false or outdated claims about today's code — notably around SQL transition replay, `Machine.stepObserved`, `Machine.messages`, `Prove.machine` witnesses, and `Schema.toCodecJson` — and invents parallel machinery beside row 248 (`Target`/`Host`) and row 249 (the artifact value codec). **Verdict on the proposed decision row: AMEND before any code starts.**

---

## 1. Facts: what matches source, and what does not

### Confirmed

- `packages/metakit/src/transitionStep.ts:43-63`: all eleven `Why` variants in `semantics.md` §6 match the code (`Input`, `Supplied`, `UnknownMessage`, `Guard`, `GuardRefused`, `Evaluation`, `Unwritable`, `Invalid`, `Unreadable`, `Unavailable`, `Unobservable`).
- `packages/metakit/src/definitionHash.ts:201-249`: a machine's `start` sits in `metakit/machine-contract@2`, not `metakit/machine@3`, so pins over executable hashes do not cover `start`.
- `packages/successor/src/journal.ts:15-36, 102-111`: holds per-stream `wireCommit` (`version`, `dispatchId`, `input`, `revision`, `accepted`/`rejected` disposition), `wireSnapshot`, and multi-stream `AtomicJournal`.
- `packages/sync/src/journal.ts:109` and `packages/sync/src/migrations.ts:14-30`: runs operations over a `foldkit-durable` journal with pure upcasting functions.
- `packages/metakit/.rdesign2/shapes.ts:73-126`: exists and holds the probed journal entry and header Schemas.
- `packages/metakit/src/temporalWalk.ts:5-35, 173-199, 332-360`: walks closure steps with `after` ordering (`walk`, `walkEffect`, `walkAsync`), returning step names and `reason` on `Broken`.

### False, incomplete, or unsupported claims

1. **"The SQL replay of a transition over rows (W4 A5)" and `Sql.runner` (`metakit-history-DESIGN.md:21, 183, 247, 343`).**
   - `packages/metakit/test/a5-sql-replay.test.ts:1-9, 149`: W4 A5 replays **expression bundles only** (`if (bundle._tag !== 'Expr') continue`) through `Sql.toValue` in a `SELECT`. It never replays transitions.
   - `packages/metakit/src/sql.ts:158-200` and `packages/metakit/src/sqlStatements.ts:165-171, 591-647, 1326-1511`: `Sql.toUpdate` lowers one `Transition` and one `input` at a time (`:599`), refuses transitions with zero writes (`:615`), hardcodes `supplied: {}` and refuses any transition whose `suppliedSchema` rejects `{}` (`:599, 627-629`), never returns emitted records (`:165-171, 1467-1498`), and leaves refused rows unwritten without distinguishing `Guard`, `GuardRefused`, `Evaluation`, `Unwritable`, or `Invalid`.
   - Line 183 ("knows that a row was refused, not always where") understates the gap: SQL cannot pre-lower a machine in `prepare(machine)` without seeing each `input`, cannot emit records, cannot accept supplied values, and cannot report any refusal `_tag` past pre-SQL `Input`/`Supplied`.

2. **"`ObservedWrite` stores a value as loose JSON and revives it by looking at the state before it (`reviveAgainst`), not by its Schema" (`metakit-history-DESIGN.md:41, 143, 333`) and "`Unobservable` ... is left for a place typed `Schema.Unknown`" (`:254`).**
   - `packages/metakit/src/transitionObserve.ts:45-50, 315-324, 372-376` and `transitionObservePlan.ts:127-139, 267-370`: `Machine.applyObserved(state, writes, { schema })` already derives and caches a Schema-driven `ObservedPlan` (`observedPlanOf`). When `{ schema }` or `{ plan }` is passed, it calls `decodeWire` and `holdInterp` directly and never runs `reviveAgainst` or `rebuildHeld`. `reviveAgainst` (`transitionObserveSchema.ts:374`) is only the schema-free fallback.
   - `packages/metakit/src/transitionObserveSchema.ts:117-157`: `ObservedWrite` already has seven kinds (`path`, `delete`, `membership`, `keyed-field`, `keyed-field-delete`, `keyed-remove`, `keyed-insert`); line 95 omits deletions and `keyed-insert.index`.
   - `packages/metakit/src/transitionObserveDomain.ts:5-8, 54-115` and `transitionObserve.ts:216-222`: `Machine.stepObserved` refuses `Why.Unobservable` for every `Date`, `Map`, `RegExp`, `URL`, `BigDecimal`, `Schema.Class`, and **`Schema.Redacted`** — even when the state Schema declares them. Because `outsideWire` rejects `Schema.Redacted` (`:7, 114`), calling `stepObserved` on a step that writes a `Schema.Redacted` state field fails with `Unobservable` before recording can replace it with `{ _tag: 'Redacted' }`.

3. **"You refer to an arm by `Machine.messages(machine).cases.Transfer`" and "`Sent` ... encoded by the member of `Machine.messages(machine)`" (`metakit-history-DESIGN.md:79, 86, 238, 319`).**
   - `packages/metakit/src/machineMessages.ts:4-6, 107-139` and `machineTypes.ts:63-93, 209-210`: `Machine.messages(machine)` covers **client-callable arms only** (`isClientArm`). Answer arms (`state.<Name>.answers(...)`) live in `Machine.answers(machine)`, and internal arms (`Machine.internal(...)`) live in neither.
   - `Machine.dispatch`, `Compile.machine`, `Prove.machine`, and `machineExecutable` all operate over every arm in `machine.transitions`. Building histories on `Machine.messages` breaks on every `Machine.states` machine with answer or internal arms.

4. **"`Why`, `Refusal` and `Segment` become Effect Schemas" (`metakit-history-DESIGN.md:41, 98, 278, 309, 320`).**
   - **Missing `Origin`:** `Why.Invalid` (`transitionStep.ts:52`) carries `origin: Origin`, which is also a `Data.TaggedEnum` (`transitionStep.ts:32-37`). The note never mentions `Origin`.
   - **Non-JSON fields on `Segment`:** `storedPath.ts:10-14` types `Segment.Field` as `{ name: string | symbol }` (symbols have no JSON codec or canonical JSON) and `Segment.Key` as `{ key: unknown }` (which `formatPlace` at `storedPath.ts:20, 30` masks as `*` so runtime keys do not leak into reasons).
   - **Private brand and bundle closure:** `Refusal` (`nodeOps.ts:89-127`) is a frozen `Data.TaggedError` with a private field `#brand = true` checked by `isRefusal` against proxies and forged objects. None of `nodeOps.ts` (`value`, `valuesAndReaders.ts:273`), `storedPath.ts` (`shared`, `:475`), or `transitionStep.ts` (`value`, `:510`) imports runtime `Schema` (`nodeOps.ts:2` is type-only). Turning them into Effect Schemas drags `Schema` runtime into `./node`, `./expr`, `./transition`, and every operator entry (`entry-closures.test.ts:138-146`), violating plan §4.4.

5. **"`History.witness(report, arm)` ... A `Witness` passes when the claim it names fails after its last entry" (`metakit-history-DESIGN.md:162, 225, 256`).**
   - `packages/metakit/src/prove/witness.ts:305-319` and `prove/transition.ts:575-599`: `Replay` and `WitnessReport` store only `{ before, input, after }` and **discard `supplied`**. A refuted arm that declares `supplied` values cannot be turned into a replaying `Witness` from `MachineProofReport` today.
   - `packages/metakit/src/prove/transition.ts:328-341`: a Tier 3 refutation where the solver produces no model sets `witness: Option.none()` (`prove/machine.ts:155`).
   - **Contradiction with item 66 (`semantics.md:362`, `prove/transition.ts:585-599`):** Since item 66, `Transition.step` refuses any write that violates `stateSchema` with `Why.Invalid` and leaves the state unchanged. For a state-Schema refutation from `Prove.machine`, the state "after its last entry" is still `before`, which satisfies the invariant. Only an `ensures` refutation produces an admitted step whose postcondition fails.

6. **"`BundleOutcome`'s step outcomes: a projection of `Outcome` ... the corpus builder records a one-entry history and projects it" (`metakit-history-DESIGN.md:33, 279, 309, 343`).**
   - `packages/metakit/src/conformanceVectors.ts:37-50, 183-207`: `BundleOutcome` also includes `{ step: 'refused', reason: 'invalid' }` (`:43, 194`) and `{ outsideProfile: string }` (`:50`), both omitted from §1 line 33.
   - `packages/metakit/test/corpus/rules.ts:50-133`, `test/corpus/build.ts:72-84, 163-231`, `conformanceVectors.ts:174-180`, `transitionStep.ts:259`: corpus step cases are bare `Transition`s, not `Machine`s; `BundleOutcome.writes` reports every declared target's post-step value in write order (including no-ops such as `Add 0`, `build.ts:163`), whereas `stepObserved` omits unchanged writes (`transitionStep.ts:259`); and `outsideProfile` vectors break `state` slots (`build.ts:180`, `state.count = null`), which cannot be a valid `History.start`.

7. **"A place (`at`) can be compared across runners because row 249 point 2(b) fixes which failing place a refusal reports" (`metakit-history-DESIGN.md:112`).**
   - `docs/design/metakit/decisions/249.md:32` and `docs/design/metakit-PLAN.md:225`: issue `#769` is decided, not built. Today `Invalid.at` still depends on Effect's property declaration order. Item 63 must list `#769` as a prerequisite.

8. **"`Schema.toCodecJson` turns a value into JSON and back ... the encoded bytes are their own canonical JSON" (`metakit-history-DESIGN.md:23, 80, 143, 151, 223`).**
   - `node_modules/effect/src/Schema.ts:16869-16881`: `Schema.toCodecJson(Schema.Redacted(S))` encodes the inner secret in **plaintext** by default (`SchemaGetter.transform(Redacted_.value)`). Passing a Schema straight to `Schema.toCodecJson` leaks secrets unless `Schema.Redacted` AST nodes are rewritten before encoding.
   - `packages/metakit/src/ops/arrKeyed.ts:302-346` and `node_modules/effect/src/internal/schema/toCodec.ts:30, 80-88`: `Arr.keyed`'s inner `Declaration` has no `toCodecJson` annotation (only its outer `decodeTo` does). Calling `Schema.toCodecJson(Schema.toType(stateSchema))` (as `definitionHash.ts:176` does) strips `decodeTo` and breaks `Keyed` round-trips, while omitting `Schema.toType` runs user wire transformations such as `NumberFromString` and inherits `EncodingServices`.
   - `packages/metakit/src/hash.ts:107-112`: `Hash.canonical` fails with `Unhashable('leaf')` on `-0`, `NaN`, and `Infinity`. Without row 249's lossless escapes (`loweredObservedTable.ts:91-145`), canonical hashing fails on any history carrying those numbers.

9. **"`Machine.records` encodes emitted records" (`metakit-history-DESIGN.md:95`).**
   - `packages/metakit/src/machineRecords.ts:75-168`: `Machine.records(transition)` throws on emits containing array/record literals (`:85-90`), `Opaque` (`:124`), `Rows` folds other than `any`/`every`/`count`/`sum` (`:125-133`), or foreign ops without `result` (`:102-106`). Calling `Machine.records` eagerly inside `History.schema(machine)` fails on any machine with such an arm, even when that arm is never sent.

10. **Remote's `Scenario` and `Artifact.evidenceKey` (`metakit-history-DESIGN.md:35, 151`).**
    - `packages/remote/src/scenario.ts:564-646`: also defines multi-step `MessageScenario` (`given`, `when`, `expect: Reads | Breaks`, `runMessages`), omitted from §1's table.
    - `packages/metakit/src/artifactEvidence.ts:17-49`: `EvidenceKeyInput` has no history-hash field (only scalar `assumptions`).

---

## 2. Design: what makes it better and more cohesive

Judged by `AGENTS.md` ("What a delegated judgement aims for": powerful, elegant, synergistic, flexible, functional, great types and DX, at home in Effect), the core unification of the four origins is strong. Five structural changes make it compose with what already exists instead of building parallel mechanisms beside it.

### Unify on one wire value codec (composing with row 249 point 4 and `ObservedWrite`)

Today the plan risks three incompatible value codecs: `ObservedWrite`'s lossless wire sentinels (`transitionObservePrepare.ts`, `loweredObservedTable.ts`), row 249 point 4's artifact value codec (`decisions/249.md:16`), and this note's per-place `Schema.toCodecJson` + `{ _tag: 'Redacted' }`.

**Better design:** Build **one** Schema-directed JSON value codec in `@doeixd/metakit/artifact` (or shared by `/artifact` and `/history`) over Effect's `Schema.toCodecJson`:

1. Add a `toCodecJson` annotation to `Arr.keyed`'s declaration (`ops/arrKeyed.ts:305-334`) so `Schema.toType` keeps JSON round-tripping for `Keyed` lists while stripping unrelated wire transforms like `NumberFromString`.
2. Wrap leaf encoding/decoding with row 249 point 4's lossless escapes (`metakit/NonFinite`, `metakit/Undefined`, `metakit/Escape`), so `-0`, `NaN`, `Infinity`, and `undefined` round-trip and hash cleanly under `Hash.canonical`.
3. Rewrite every `Schema.Redacted` AST node before deriving the JSON codec so a secret encodes **only** to `{ _id: 'metakit/Redacted' }` (avoiding collision with a user struct `{ _tag: 'Redacted' }`) and can never serialize plaintext by accident.
4. Relax `transitionObserveDomain.ts` when a state Schema is present so `Machine.stepObserved` admits `Schema.Redacted` (scrubbed at recording) and any Schema-codable value, keeping `outsideWire` strict only for the Effect-free cold-page fold (`lowered/observed`).

### Compose `Runner` with row 248 (`Target`, `LowerUnsupportedError`, `Host`)

Row 248 (`decisions/248.md`) made `Target` the one value every lowering door runs, `LowerUnsupportedError` the one lowering refusal, `Target.identity` the one target version key, and `Host` (with its Effect Schema batch) the out-of-process execution contract. This note invents a separate `Runner` with its own `Unsupported` error and no link to `Target` or `Host`.

**Better design:**

- `Runner.prepare(machine, armsUsed)` takes only the arms the history sends (or lowers lazily per arm) and fails with **`LowerUnsupportedError`** (`@doeixd/metakit/pass`), not a bespoke `Unsupported` error. An unrelated `Opaque` arm on `Bank` must not prevent verifying a history that only sends `Transfer`.
- A `Runner` declares its **observation fidelity** explicitly as data (`'full'` for reference, `Compile`, and `Host`; `'state-only'` for SQL `UPDATE`, which observes `{ admitted, nextState }` with no emits and coarse refusal) and carries an optional `targetIdentity` (row 248 point 5). `Verification` records `fidelity`, so a `'state-only'` `Agreed` is never mistaken for full-outcome evidence (rule 4).
- `Compile.runner` and `Sql.runner` run through `Compile.jsTarget` and `Sql.sqlTarget` (`passes/target.ts`), and `History.fromHost(host)` lifts any row 248 point 6 `Host` into a `Runner`.

### Keep hot runtime refusal types Schema-free; put wire Schemas in `@doeixd/metakit/history`

Turning `Why`, `Refusal`, `Origin`, and `Segment` into runtime Effect Schemas inside `nodeOps.ts`, `storedPath.ts`, and `transitionStep.ts` churns every call site across `src` and `test`, drags `Schema` runtime into `./node` and every operator entry, and endangers `Refusal`'s private `#brand`.

**Better design:** Keep `Why`, `Refusal`, `Origin`, and `Segment` unchanged in the hot value/shared modules. Define `WhyWire`, `RefusalWire`, `OriginWire`, and `SegmentWire` as Effect Schemas in `@doeixd/metakit/history`, with a pure encoder/decoder between them:

- `Segment.Field`: encode string names directly; encode registered symbols via `Symbol.keyFor` (refusing unregistered symbols as unrecordable).
- `Segment.Key`: encode through the shared value codec, or replace with the redaction marker whenever the place is under a `Schema.Redacted` Schema or the step read a redacted place.
- `Refusal.detail` and `Unwritable.detail`: scrub with `withholdRefusal` (`guardExplainRedact.ts:315`) whenever the step read a `Schema.Redacted` place, so no secret leaks into wire prose.

### Name arms by `machine.transitions.<Tag>`, not `Machine.messages(machine).cases.<Tag>`

Every other MetaKit reader (`Machine.intent`, `Pairs.walkPair`, `Prove.machine`'s `pin`/`allowUnknown`; `machineTypes.ts:240-244`) refers to an arm by `machine.transitions.<Tag>` (`ArmOf<Transitions>`). Switching to `Machine.messages(machine).cases.<Tag>` breaks on answer and internal arms (`machineMessages.ts:107-139`), adds boilerplate (`const msg = ...`), and creates a second arm-reference convention.

Using `Bank.transitions.Transfer` directly:

- works for client, answer, and internal arms uniformly;
- infers `input`, `supplied`, and `emitted` from the transition itself;
- keeps `History.author(Bank, start).send(Bank.transitions.Transfer, { amount: 5 }, ...)` small and consistent with the rest of MetaKit.

### Fix `Witness` semantics for post-item-66 steps

Under item 66 (`semantics.md:362`), a step never returns an invalid state. `Witness.claim` must therefore be a tagged union matching what can actually fail on replay:

- `StateInvariant`: stands when the last entry refuses with `Why.Invalid` (matching `at`/`origin`).
- `Ensures { arm }`: stands when the last entry is `Admitted` and the arm's `ensures` evaluates to `false`, `null`, or a refusal over `{ state, input, supplied, next }`.
- `Predicate { expr }`: stands when the last entry is `Admitted` and the portable predicate fails (or target holds) on the reached state (for item 16's walks).

Widen `Prove`'s `Replay` and `WitnessReport` (`prove/witness.ts:305-319`, `prove/transition.ts:588, 597`) to carry `supplied` and which claim failed (`'state' | 'ensures'`), and return a typed `Result` from `History.witness` when a `MachineProofEntry` has `witness: Option.none()`.

### Verdict on each departure

- **Arm named by message tag, not table index (row 209 A, item 46(a)) — Amend.** Accept the wire tag: every arm in a `Machine` has a unique tag (`machineMakeStates.ts:470-474`), and an index beside `_tag` is a second name that can drift. Amend the in-memory reference to `machine.transitions.<Tag>`, not `Machine.messages(machine).cases.<Tag>`, and build `Sent` Schemas over all arms (client, answer, and internal).
- **No checkpoint entry; segments are chained `Recorded` histories (item 46(a), (c), (f)) — Amend.** Accept removing `Checkpoint` entries: a segment whose `start` is the checkpoint replays and cuts uniformly. Amend `Recorded<M>` and the decision row to include `previous?: Digest<'history'>` (`Option` in memory, rule 12), which §3 mentions (`:155`) but §2 (`:56-62`) omits.
- **Differing hash is `Drifted`, not refused (item 63 done-when) — Amend.** Accept separating `identity` from `run`: it unifies build-drift checks, mutant killing (item 65), and witness regression tests. Amend `Drifted` to also report a drifted `stateSchema` hash and removed or renamed arms (`running: Option.none()`), and add a strict check helper so CI callers do not accidentally accept `Drifted` + `Agreed`.
- **Written values encoded by Schema, replacing revival (item 46(g)) — Amend.** Do not fork a third codec. Unify with `ObservedWrite`'s `ObservedPlan` and row 249 point 4's artifact value codec (adding `toCodecJson` on `Arr.keyed`, lossless `NonFinite`/`Undefined`/`Escape`, and Schema-level `Redacted` rewriting), and update `transitionObserveDomain.ts` so `stepObserved` allows `Schema.Redacted` and Schema-codable values.
- **Authored histories are never pinned (row 209 A) — Accept.** This captures "pinned iff produced by running" and enables contract-first histories (item 64) before any executable hash exists. Also allow `History.adopt` on `Generated` and `Witness`, not only `Recorded`.
- **`Temporal.walk` unchanged, no constructor into histories (row 209 F) — Accept.** `Temporal.walk` interleaves opaque host closures that cannot serialize or replay across runners; item 16's walk owns machine-command sequences.

---

## 3. Stage order and surface

- **Stage 2 boundary is clean.** Roots, revisions, `Installed` and `Pending` entries, causes, retention policies, and the effects/view test halves stay in stage 2 (format version 2). Keeping `Schema.Redacted` handling and optional `previous` links in stage 1 does not leak stage 2 concepts: both are pure machine-step / history mechanics already present in stage 1 (`guardExplainRedact.ts`, `metakit/history@1`).
- **Hidden stage 1 prerequisites (§7).** The note treats `#769` (least failing place order, row 249 point 2(b)) as already built (`:112`); it is not. Item 63's code should follow `#769`, `#770` (row 251 part 2), and row 249 point 4 (artifact value codec), and align its runner shape with row 248 (`Target`/`Host`) so `Compile.runner` and `Sql.runner` are not rewritten immediately after.
- **Public surface and §4.3 admission.** Adding `@doeixd/metakit/history` is justified by its five stage 1 consumers (items 13, 14, 16, 46 segments, 64, 65) and follows rules 26 and 29. Three gaps remain in §4.3 admission:
  1. **Entry closure (`entry-closures.test.ts`):** specify that `@doeixd/metakit/history` excludes SQL, Drizzle, Z3 (`prove*`), `compile*`, `temporal*`, and `storeCheck`. `History.witness` must accept `MachineProofReport` by structural type (type-only import) or live in `@doeixd/metakit/prove` so `./history` never pulls in Z3.
  2. **Page byte cost:** keeping `Why`, `Refusal`, `Origin`, and `Segment` Schema-free in value modules guarantees zero byte growth on pages that do not import `./history`.
  3. **`Sql.runner` scope:** specify its exact DB-executor Effect service and flat-table, no-supplied, `'state-only'` fidelity contract — otherwise item 63's done-when cannot be implemented against today's `Sql.toUpdate`.

---

## 4. What is missing

Each item below is an open decision a builder would otherwise have to guess (forbidden by plan §9.1 point 2):

1. **Advancing state across skipped redacted entries and active redacted state tracking (rows 184 and 192).** When `verify` skips entry *k* because its command holds a redaction marker, it must still advance the running state by folding entry *k*'s recorded writes (`applyObserved`, installing absence at redacted places) so entry *k+1* runs on the right state. It must also track active redacted state places at the concrete instance place (including `start` and `Machine.each` row keys, clearing on overwrite, state exit, or parent replacement) and skip any later entry whose read footprint intersects them (rows 184, 192). Specify that `Authored` entries with non-exact expectations cannot carry redacted commands (no recorded writes exist to advance state).
2. **Foreign implementations (`ReaderOptions.foreign`) and `foreignIdentities`.** §7 (`:268`) says foreign operations rerun using host implementations, yet `History.record`, `History.runner`, and `History.verify` have no parameter or Effect service for `foreign` implementations or `rewritePolicy`, and `pins` does not say whether `foreignIdentities` are recorded.
3. **`Opaque` and `Unhashable` arms.** `item-16.md:9` requires walking machines with `Opaque` arms. Decide whether `pins` allows `unhashable` / `Option.none()` for an opaque arm (reported as `Unpinned` or `Drifted` on that arm) or refuses to record/generate a history touching an unhashable arm.
4. **`Expect.admitted` with emitted records, `supplied` in `History.author`, and header invariant failure location.**
   - `TransitionPostEnv` (`transitionShape.ts:62-67`) has `{ state, input, supplied, next }` and no `emitted`. Let `Expect.admitted` check emitted records (optional predicate or exact record list) without forcing `Expect.exact` (which requires writing every `ObservedWrite` by hand).
   - Add `{ supplied }` support to `History.author(...).send(...)` (required by TypeScript when the arm declares supplied values, matching `Machine.dispatch`).
   - Specify what `Differs` reports when a header invariant fails at `start` (e.g. `at: 'start' | number`), whether header invariants run after refused entries, and that a predicate evaluating to `null` or a `Refusal` fails `verify` (`Differs`, carrying the answer or refusal).
5. **Dispatch mode (`host` vs `client`).** A machine with answer or internal arms behaves differently under `Machine.dispatch` / `Compile.machine` versus `Machine.dispatchClient` / `Compile.machineClient`. Specify how a history records or selects its dispatch mode (`History.runner` vs `History.clientRunner`, `Compile.runner` vs `Compile.clientRunner`).
6. **`Compile.Held<State>` normalization before equivalence comparison.** `Compile.machine` returns `Held<State>` (`KeyedTable` and plain `{ _tag }` options, `compileHeld.ts:26-35`), whereas `Schema.toEquivalence(stateSchema)` expects `Keyed` and Effect `Option`. State explicitly that `Runner.step` returns decoded `State` (so `Compile.runner` hydrates `Held<State>` back to `State`) and define equivalence for `NaN`, `-0`, `Sets.of`, and `Schema.Redacted`.
7. **Wire decoding limits, excess keys, and canonical JSON admission.** Name the concrete limits (`maxEntries`, `maxDepth`, `maxNodes`, `maxStringLength`, `maxBytes`) since `artifactLimits.ts` has no `maxEntries` or `maxBytes`; require `onExcessProperty: 'error'` and pre-decode `format` version checking; and state that `History.decode` accepts formatted JSON within limits (needed for `oxfmt`-formatted corpus files, row 103) while `History.hash` hashes `Hash.canonical(wire)`.
8. **`Raw` command `supplied` and pinning.** Allow `Raw` to carry `{ message: Json, supplied?: Json }` so `Why.Supplied` can be tested. State that a `Recorded` `Raw` command refusing with `UnknownMessage` pins no arm, while one naming a known arm pins that arm.
9. **Empty histories, `History.cut` bounds, and `History.adopt` scope.** Confirm `entries: []` is valid (checks `start` and header invariants); define `History.cut(history, n)` for out-of-range `n`, non-exact `Authored`, and `Witness` (resetting or refusing `reached`); and widen `History.adopt` to accept `Recorded | Generated | Witness`.
10. **Lazy per-arm `Machine.records` and corpus placement.** Derive record Schemas lazily per sent arm (so an un-sent arm with an unsupported emit does not crash `History.schema(machine)`), and state whether the corpus history lives in a new top-level `histories` field of `safe-int-k3.corpus.json` (plus a golden entry in `golden.ts` under row 110) or in a sibling file.

---

## Verdicts

### Verdict on the proposed decision row: **AMEND**

Keep the core structure (one Schema, four origins, pinned-when-run, `replay` vs `verify`, `Drifted` vs `Agreed`/`Differs`, no checkpoints, `Temporal.walk` unchanged, stage 1 in `@doeixd/metakit/history`). Replace clauses 1–6, Rejected, Breaks, Owed, and Done when with the amended text below:

1. **One Schema, four origins.** `History.schema(machine)` is an Effect tagged union of `Recorded` (with optional `previous: Digest<'history'>` for segment chains), `Authored`, `Generated`, and `Witness`, each with `format: 'metakit-history@1'`, `mode: 'host' | 'client'`, a start state, and `entries`. An entry is a command (`Sent`: arm tag, input, and supplied values; or `Raw`: `{ message, supplied? }` JSON handed over undecoded) and either an exact outcome (all but `Authored`) or an expectation (`Authored`: `Exact`, `Admitted` with predicates over `TransitionPostEnv` and optional emitted-record expectations, or `Refused` with a pattern). Header invariants are portable predicates over the state checked at `start` (`at: 'start'`) and after every admitted entry; `null` or refused predicates fail `verify`. In memory, arms are named by `machine.transitions.<Tag>` (`ArmOf<Transitions>`), covering client, answer, and internal arms.
2. **Outcomes cover every reason of §6 without moving `Schema` into hot value modules.** `Admitted` holds `ObservedWrite`s (all seven kinds) and emitted records (record Schemas derived lazily per sent arm); `Refused` holds `WhyWire`. Runtime `Why`, `Refusal` (keeping its private `#brand`), `Origin`, and `Segment` stay Schema-free in their value/shared modules; `@doeixd/metakit/history` owns their wire Schemas (`WhyWire`, `RefusalWire`, `OriginWire`, `SegmentWire`), encoding `Segment.Field` symbols via `Symbol.keyFor`, encoding or redacting `Segment.Key`, and scrubbing refusal `detail` when a step reads a `Schema.Redacted` place. Prose is carried and never compared; `Unobservable` is not a history outcome.
3. **Pinned when run.** `Recorded`, `Generated`, and `Witness` pin the state Schema's interface hash, the executable hash of each sent arm (`Option.none()` where an arm is `Opaque`/unhashable, reported as unpinned on that arm), and any `foreignIdentities`; `Authored` pins nothing. `History.adopt` is the only conversion from `Recorded | Generated | Witness` to `Authored`.
4. **One shared Schema-directed value codec.** Every stored value (`start`, `Sent` input/supplied, written values, emitted records) is encoded by its type-side Schema through one shared codec built over `Schema.toCodecJson` (adding `toCodecJson` to `Arr.keyed`), row 249 point 4's lossless escapes (`metakit/NonFinite`, `metakit/Undefined`, `metakit/Escape`), and a Schema-level `Schema.Redacted` rewriter emitting `{ _id: 'metakit/Redacted' }` so secrets can never serialize in plaintext. `transitionObserveDomain.ts` admits `Schema.Redacted` and Schema-codable values when a state Schema is present. Decoding enforces limits (`maxEntries`, `maxDepth`, `maxNodes`, `maxStringLength`, `maxBytes`) and `onExcessProperty: 'error'` before Schema parsing, checks `format` first, and resolves definitions only from the receiver's machine.
5. **Identity, versions, and witnesses.** A history's hash is under `metakit/history@1` over `Hash.canonical(wire)` (accepting formatted JSON on decode). Format versions only add; readers refuse unknown versions. Long logs are chains of `Recorded` segments linked by `previous`. `Witness.claim` distinguishes `StateInvariant` (passes when the last entry refuses with `Why.Invalid`), `Ensures` (admitted, postcondition fails), and `Predicate` (admitted, predicate fails/holds); `Prove`'s `Replay`/`WitnessReport` is widened to carry `supplied` and claim kind.
6. **Two operations, composed with row 248.** `replay` folds writes via `applyObserved` with no rule run (installing absence at redacted written places). `verify(history, runner, options?)` accepts host `foreign` implementations, prepares only the arms `history` sends (failing with `LowerUnsupportedError`), advances state across skipped redacted entries via `applyObserved`, tracks active redacted state places at concrete instance places per rows 184 and 192, and compares decoded `State` values. `Verification` keeps `identity` (`Pinned` | `Drifted` naming drifted `stateSchema` and arms, including removed arms | `Unpinned`) apart from `run` (`Agreed` with `fidelity: 'full' | 'state-only'`, `skipped`, and `reached` | `Differs` at `'start' | number` | `Unsupported` | `Missing` | `Failed`), plus a strict pass helper. `Compile.runner` and `Sql.runner` (scoped to flat-row, no-supplied, `'state-only'` replay over an Effect SQL executor service) run through `Compile.jsTarget` and `Sql.sqlTarget`; row 248's `Host` lifts into a `Runner`.
7. **`Temporal.walk` is unchanged and gets no constructor into histories.**
8. **Stage 1 is items 1 to 7 in `@doeixd/metakit/history`** (closure excluding SQL, Drizzle, Z3, `compile*`, `temporal*`, `storeCheck`; `History.witness` uses a structural/type-only `MachineProofReport` or lives in `@doeixd/metakit/prove`). Roots, revisions, `Installed`, `Pending`, causes, retention, and stage-2 effects/view harnesses wait for stage 2 (format version 2).

**Owed (amended):** Schedule item 63's build after `#769` (least failing place order), `#770` (rebuilt local checks), and row 249 point 4 (shared artifact value codec), and align runner wiring with row 248. Security review of redaction (`Schema.Redacted`, `Segment.Key`, refusal `detail` scrubbing), decoding limits, and predicate allowlists remains owed before code.

**Done when (amended):** Replace the `BundleOutcome` projection clause ("`BundleOutcome` is computed from `Outcome`" — false for no-op writes and broken-start `outsideProfile` vectors) with: "a one-entry history helper projects `Admitted`/`Refused` step outcomes (given `start` and declared write targets) into `BundleOutcome` without altering `safe-int-k3.corpus.json`'s existing cases, and the corpus gains one history entry under row 103 plus one golden `metakit/history@1` hash under row 110." Add: "`Sql.runner` reports `fidelity: 'state-only'` and refuses transitions with supplied values or zero writes as `Unsupported`; a `Witness` from a state-Schema refutation in `Prove.machine` (including one with `supplied` values) verifies via `Why.Invalid`; an entry reading a previously redacted state place is skipped and state advances via recorded writes across skipped entries; a `Machine.states` machine with an answer arm records and verifies."

### One-line verdicts on each departure

- **Proposed decision row:** **Amend** — keep the four-origin Schema, pinning-when-run, `replay`/`verify`, and `Drifted` separation, but fix the factual breaks (`Sql.runner` fidelity, `Witness` post-item-66 `Why.Invalid` + `supplied`, `Machine.messages` missing answer/internal arms, `Origin`/wire-only refusal Schemas, rows 184/192 redaction, and unification with rows 248 and 249).
- **Tag vs table index (row 209 A):** **Amend** — accept wire tag; use `machine.transitions.<Tag>` (all arms), not `Machine.messages(machine).cases.<Tag>`, as the in-memory reference.
- **No checkpoint entries (item 46):** **Amend** — accept chained `Recorded` segments; add the omitted `previous?: Digest<'history'>` link field to `Recorded` and the decision row.
- **`Drifted` vs refused (item 63 done-when):** **Amend** — accept `Drifted` separated from `run`; include drifted `stateSchema` and removed arms in `Drifted` and add a strict-pass helper.
- **Written values encoded by Schema (item 46(g)):** **Amend** — unify with row 249's artifact value codec + `ObservedPlan` (adding `toCodecJson` on `Arr.keyed`, lossless `NonFinite`/`Undefined`/`Escape`, Schema-level `Redacted` rewriting, and relaxing `transitionObserveDomain.ts` for Schema-backed steps).
- **Authored never pinned (row 209 A):** **Accept** — and widen `History.adopt` to accept `Recorded | Generated | Witness`.
- **`Temporal.walk` unchanged (row 209 F):** **Accept** — closure interleavings stay separate from serializable machine histories.
