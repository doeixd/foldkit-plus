# MetaKit: formal verification with `tla-ts` (TLC + `tlapm`)

**Status (2026-12-21, Round 2 — revised after Codex pre-code design review).** Decided in [row 299](./metakit/decisions/299.md) (amending [row 272](./metakit/decisions/272.md) J's TLA+ deferral for verification), establishing [W12 item 81](./metakit/workstreams/W12/item-81.md). Reviewed by Codex ([`design-review-tla-codex-2026-12-21.md`](./metakit/probes/design-review-tla-codex-2026-12-21.md), verdict *Adopt with changes*: 4H, 5M, 3L — all 12 findings accepted and closed below). Pilot probed 2026-12-21 on `tla@0.0.24` (pure Node.js 24 on Windows, zero JVM, zero OCaml/Isabelle binaries).

## Why this design exists

Row 272 J deferred TLA+ on 2026-12-18 because running TLC required a Java toolchain and a separate encoding of a step. `tla-ts` (npm package `tla`, pinned strictly to qualified version `0.0.24` in Phase 0) removes the toolchain barrier: it ships pure-TypeScript ports of **TLC** (explicit-state model checker), **SANY** (parser/linter), and **`tlapm`** (deductive proof manager with built-in TypeScript ports of `smt`/`z3`, `zenon`, `isabelle`, and `ls4` temporal prover) inside one Node.js package.

MetaKit's existing verification stack leaves a specific gap that `tla-ts` closes:

| Verification layer | What it catches | What it misses |
| --- | --- | --- |
| Vitest unit & property tests | Concrete edge cases, hostile JS (`Proxy`, getters, `-0`, lone surrogates, Schema coercion) | Multi-step protocol interleavings, subtle cache-poisoning/compaction/rescan sequences |
| `Prove.*` (Z3) & `Abstract.*` | Unbounded single-step arithmetic & preservation over user schemas | MetaKit's *own* stateful protocols (`EvidenceStore`, `Journal`, `Kept` deltas, `planStep` driver, `Live`/`Sync` liveness) |
| `Temporal.explore` (MetaKit BFS) | Reachable states of finite user machines | Grades its own homework until checked against an independent structural TLC emitter |
| **`tla-ts` TLC + `tlapm`** | **Exhaustive multi-step interleavings, temporal liveness/fairness, independent structural TLC reachability oracle, and unbounded inductive/refinement proofs over MetaKit's own protocols** | Hostile-JS runtime quirks (`Proxy`, prototype chains, Effect Schema coercion) — stays covered by hostile-JS tests, `pnpm rules`, and Codex reviews |

### What the 2026-12-21 pilot proved (bounded model feasibility)

Probed directly on `tla@0.0.24` under Windows Node.js 24:

1. **`EvidenceCache.tla`** (bounded model of `packages/metakit/src/prove/fn.ts:56-75` + `prove/evidence.ts:99-136`): TLC finished in `< 1s` (9 states generated, 6 distinct, depth 4) and reproduced the exact 4-state counterexample for `Prove.fn` H2 (`BuildProveFnEffect` captures key `"none"` → `CallerMutatesOptions` sets `"xGe0"` → `RunPendingEffect` writes `"true"` into `cacheNone`).
2. **`EvidenceCacheFixed.tla`** (single read-once `ProofRequest` snapshot): **PASS** in `< 1s` (29 states generated, 14 distinct, depth 8, 0 errors).
3. **`StepStagesAndMutant.tla`** (bounded model of `transitionStep.ts:366-415` vs `mutantEquivalenceGoals.ts:186-206`): TLC finished in `< 1s` (exit 12) and reproduced the M3 original-state parent-check violation (`concrete` & prefix-substituted answer `"missingParent"`, mutant goal answers `"ok"`), while `PrefixModelMatchesConcrete` held.
4. **`JournalHeadVerify.tla`** (bounded model of W12 item 75 §1.6 `Option<State>` cold/warm/tampered head logic — model-level verification only, not yet bound to TS implementation): **PASS** in `< 1s` (1,217 states generated, 180 distinct, depth 8, 0 errors).
5. **`Counter.tla` via `tla tlapm --threads 1`**: **All 6 obligations proved** in `< 2s` over unbounded `Nat` (`smt` + `ls4`), zero external binaries.
6. **Platform finding (Windows vs `.tla.ts`):** `tla@0.0.24`'s TypeScript transpiler mode (`tla file.ts`) currently hits `TlaStackLimitError: overflowed its 8 MB stack` on Windows even on upstream's 5-line `bank.ts` (Windows native thread stack limit). **Pure `.tla` + `.cfg` specs and `tla tlapm` modules run on both Windows and Linux**, so `.tla` + `.cfg` is the canonical portable spec format.

## Architecture: Five Pillars of `tla-ts` Utilization

### Pillar 1 — Core Protocol & State-Machine Model Checking (`packages/metakit/test/tla/`)

Every stateful protocol or multi-stage driver in MetaKit owns a concise, implementation-traceable `.tla` + `.cfg` spec checked by `pnpm tla:check` and CI, strictly respecting the Row 298 dependency order (**Row 296 → Item 78 (b) → Item 75 → Item 76**):

| Spec | Real implementation traced | Ordering & exact properties checked |
| --- | --- | --- |
| `EvidenceCache.tla` | `prove/fn.ts`, `prove/machine.ts`, `prove/evidence.ts`, `evidenceStore.ts`, `proofKey.ts` | Exercises both `Prove.fn` and `Prove.machine`: single-snapshot request matches cache key and deferred execution under mutable options; replayed refutation always supersedes stored `True` (rule 46); version bump invalidates stale entries |
| `StepStages.tla` | `transitionStep.ts`, `writeStepOrder.ts`, W12 item 78 (b) `test/spec/`, W12 item 76 `planStep` driver | Shares item 78 (b)'s declared scope and fixtures without importing production execution; checks stage-order refusal precedence, prefix-substituted parent presence, early-hold before mutate, and no-op preservation |
| `JournalLifecycle.tla` | Public `Journal.*` operations (`journalOps.ts`, `journalCompact.ts`, `journalMigrate.ts`, `journalVerify.ts`), as [row 301](./metakit/decisions/301.md) builds them | The store keeps a log and a version and no state. A server may hold an older version of the stream; a restart forgets every head; an environment action puts another segment in one's place. Invariants: a compaction drops nothing that disagrees with what is kept, and crosses no migration unless told to; no commit succeeds against a version that has moved; a remembered head is the fold; `verify` takes only the first start as given. Rebuilt on 2026-12-21 from the item 75 §1.6 model, whose cached head is gone |
| `KeptDeltas.tla` | `kept*.ts` (`insert`, `update`, `delete`, `composeDeltas`, `rescan`, `join`, `distinct`, `sort`) | Follows Row 296 logical equality: compares every intermediate delta (including duplicates, ties, refusal order, and rescans) against fresh evaluation |
| `LiveAndSync.tla` *(Stage 2 / W7)* | W12 item 60 `Live` streams & `Sync` optimistic merge | Stays behind Stage 2 gate. Explicitly separates **safety during permanent disconnection** (no state shown that no revision held, no cross-principal leak) from **liveness under explicit eventual-delivery / fairness assumptions** (`[]<>`, `~>`, `WF`), with reachable antecedent witnesses and fairness-removal mutants |

### Pillar 2 — Unbounded Deductive Proofs via `tla tlapm` (`packages/metakit/test/tla/proofs/`)

Finite TLC checks bounded instances. Unbounded inductive and refinement theorems over `Nat` / arbitrary lengths are checked by `tla tlapm` (via the workspace-installed `tla` binary, never implicit `npx`) using `tla`'s built-in `smt`, `zenon`, `isabelle`, and `ls4` (`PTL`) backends:

1. **`EvidenceCacheProof.tla`:** Unbounded inductive proof over the mathematical cache model that single-snapshot `ProofRequest` never caches a conditional `True` under a weaker assumption key and never lets a cached `True` override a live refutation.
2. **`JournalInductiveProof.tla`:** Unbounded inductive proof over `rev \in Nat` separating `Journal.verify` (admission + replay equality) from recovery admission across cold, malformed, valid-but-wrong, and matching heads.
3. **`StepPipelineRefinement.tla` *(follows Item 76's step 0 vertical probe)*:** Inductive refinement proof that Item 76's `planStep` staged, compiled, and loaded drivers refine the abstract step specification (`semantics.md` §6), preserving post-Stage-1 solver separation.

*Honest scope boundary (H3):* an unbounded `tlapm` theorem proves a property of its mathematical model; the finite bidirectional conformance suite (Pillar 3) binds the TypeScript implementation to that model within bounded scope, and hostile-JS tests cover runtime JS hazards outside the mathematical model.

### Pillar 3 — Authoritative Acceptance Contract & Anti-Drift Bridges

Three fail-closed bridges prevent model/code drift and vacuous green runs (this section is the single authoritative contract referenced by Row 299 and Item 81):

1. **Bridge A — Bounded Bidirectional Conformance Law (`packages/metakit/test/tla-conformance.test.ts`, closing H1):**
   - Does **not** rely on counterexample-only trace replay (which yields 0 traces on a passing model!).
   - For every reachable state `s` and every candidate action `a` in the declared bounded scope, enumerates both the TLA+ model's complete successor/observation relation and the real TypeScript implementation's outcome, asserting **bidirectional equality of the complete observable outcome set**:
     - missing input vs supplied `undefined`, invalid inputs, and refused actions;
     - refusal reason, occurrence, path, and precedence;
     - successful no-ops, emitted values, redaction, and persisted state;
     - all permitted nondeterministic successors / interleavings.
   - Requires **nonzero coverage of every declared action and observation class**; fails on any unmapped action, discarded observation, or incomplete extraction.
   - Paired with at least one **TypeScript implementation mutation** per protocol proving that breaking the real TypeScript code causes the conformance bridge to fail.
   - Hostile-JS tests (`Proxy`, getters, prototype mutations, forged objects) remain mandatory alongside the mathematical model.

2. **Bridge B — Independent Structural TLC Oracle for `Temporal.explore` & `Temporal.reach` (`packages/metakit/test/support/machineToTla.ts`, closing H2):**
   - Translates the admitted declarative `Machine` AST **structurally**, importing **zero** production evaluators (`Transition.step`, `evalNode`, `temporalBfs.ts`), and refusing unsupported constructs by name.
   - Shares the independent semantics of W12 item 78 (b) (`test/spec/`) rather than inventing a third handwritten interpretation of equality, refusal, or stage order.
   - Compares **canonical reachable-state sets, labelled edges, dead-end sets, and witnesses** — never state counts alone — separating complete graph enumeration from early-exit `Defect` / `reach` queries.
   - Requires exhaustive input enumeration and completed exploration (neither `Unknown`, `StartDefect`, nor bound exhaustion) for exhaustive agreement claims, and explicitly distinguishes **refusal**, **admitted self-loop** (which `temporalBfs.ts:458-581` counts as an admitted action, not a dead end), **TLA+ stuttering**, and **deadlock**.

3. **Bridge C — Checked Manifest & Fail-Closed Mutant/Proof Gate (`scripts/tla-check.mjs`, closing H3 & M4):**
   - A checked manifest (`packages/metakit/test/tla/manifest.json`) lists every required module, `.cfg`, deadlock-check setting (per model — never globally suppressed), per-model state/memory/wall-clock budget, required theorems and obligation counts, and every paired mutant with its **designated** violated property or obligation.
   - **Fail-closed gate table:**

| Outcome | Gate verdict |
| --- | --- |
| TLC completes within budget with 0 errors and matches expected deadlock mode | **Pass** |
| TLC exceeds state/memory/wall-clock budget or exits unexpectedly | **Fail** (incomplete verification) |
| `tlapm` proves all manifest-listed obligations (`proved`, plus only explicitly justified/checked `trivial` class) | **Pass** |
| `tlapm` reports `unsupported`, `failed`, `timeout`, unknown, missing theorem, or 0 obligations | **Fail** |
| Mutant violates its **manifest-designated** invariant/property/obligation | **Killed** |
| Mutant fails due to parse error, missing dep, crash, timeout, or an unrelated violation | **Invalid mutant (Fail)** |

   - **Determinism & CI discipline (M4):**
     - Pin `tla` strictly to exact version `0.0.24` (no caret/tilde) in the root `package.json` `devDependencies` with frozen lockfile, invoked via the installed workspace binary (never `npx`).
     - Fixed seeds, explicit bounds, deterministic enumeration, fresh temp working dir and fresh `--cache-dir` per run (cold-cache qualification mandatory in Phase 0 on both Windows and Linux before marking CI fast/deterministic).

### Pillar 4 — Non-Vacuous Pre-Code Protocol Design Gate (Row 298 + M5)

Before implementing any new stateful protocol, persistence format, cache boundary, or multi-stage driver, the design author attaches a checked `.tla` + `.cfg` model (and `tlapm` proof where unbounded) reviewed alongside Codex's pre-code adversarial design review. To prevent vacuous passes (M5):
- Every antecedent / triggering condition must have a reachable witness state in TLC.
- Environmental and fairness assumptions must be stated explicitly.
- Every safety or liveness claim must have a paired mutant that removes fairness, delays delivery, reorders operations, or drops an isolation check and fails on the designated property.

### Pillar 5 — Enforced Zero Production Cost & Future Target Path (M3)

- `tla` lives strictly in root `devDependencies`, never in `packages/metakit/package.json` runtime dependencies, and never imported by `packages/metakit/src/`.
- **Explicit automated guard (M3):** `packages/metakit/test/entry-closures.test.ts` and `packages/metakit/test/import-graph.test.ts` gain an explicit prohibition banning `tla`, `tla/*`, dynamic `import('tla')`, and `test/support/machineToTla` across all published entry closures, emitted bundle inputs, and `packages/metakit/package.json`, held by a **killed import-leak mutant**.
- **Row 272 J preserved:** no restricted-TypeScript user front end; optional post-Stage-1-gate `@doeixd/metakit/tla` user target admitted only via §4.3 Admission when a build triggers Row 69's state-space or liveness need.

## Rollout Order (W12 item 81)

0. **Phase 0 — Toolchain Qualification & Manifest Runner (`pnpm tla:check`):** Pin `tla@0.0.24` at workspace root; smoke-test CLI + programmatic `check`/`prove` APIs and exit codes; land `scripts/tla-check.mjs` implementing the checked manifest, fail-closed proof/mutant table, cold-cache temp dirs, per-model budgets, and `entry-closures`/`import-graph` `tla` prohibition + import-leak mutant; qualify repeatability and timing on both Windows and Linux CI with one complete bidirectional conformance example (`EvidenceCache`) before promoting to W10.
1. **Phase 1 — Core Stage 1 Protocol Models, Unbounded Proofs & Bidirectional Conformance:** Land `EvidenceCache` (both `Prove.fn` & `Prove.machine` + `EvidenceCacheProof.tla` + TS & TLA mutants), `StepStages` (aligned with W12 item 78 (b)'s `test/spec/` scope & fixtures), and `JournalLifecycle` (following Item 75 §1.6 recovery vs verify split + `JournalInductiveProof.tla`).
2. **Phase 2 — Independent Structural TLC Oracle for `Temporal.explore` & `Temporal.reach`:** Land test-only `packages/metakit/test/support/machineToTla.ts` (registered as test-only in `packages/metakit/docs/inventory.md`), comparing canonical state sets, labelled edges, dead ends, and witnesses on `tictactoe2x2`, `account`, and bounded generated W12 item 74 machines.
3. **Phase 3 — `KeptDeltas` (post-Row 296) & `StepPipelineRefinement` (post-Item 76 step 0):** Land `KeptDeltas.tla` + bidirectional delta conformance on Row 296 logical equality, and `StepPipelineRefinement.tla` (`tlapm`) covering Item 76's staged, compiled, and loaded drivers.
4. **Phase 4 — Stage 2 / W7 Protocol Models (`LiveAndSync.tla`):** Behind the Stage 2 gate, verify `Live` streams and `Sync` safety (under permanent disconnection) and liveness (under explicit fairness/delivery assumptions) with fairness-removal mutants before Stage 2 runtime code starts.

## Disposition of Codex Pre-Code Review (`design-review-tla-codex-2026-12-21.md`)

All 12 findings (4H, 5M, 3L) were accepted and resolved in this revision:

| Finding | Disposition | Resolution in this document |
| --- | --- | --- |
| **H1** Trace replay can pass vacuously | Accepted | Replaced one-way trace replay with bounded bidirectional outcome-set conformance + nonzero action/observation coverage + TS implementation mutants (Pillar 3, Bridge A) |
| **H2** `machineToTla` could mirror implementation mistakes | Accepted | Structural AST translation independent of `Transition.step`/`temporalBfs`, refusing unsupported constructs, comparing canonical state sets, labelled edges, dead ends, and self-loops vs stuttering/deadlock (Pillar 3, Bridge B) |
| **H3** Proof/mutant acceptance too weak | Accepted | Checked `manifest.json` + fail-closed gate table rejecting `unsupported`/`failed`/`timeout`/0-obligations and invalid mutant crashes/parse errors; honest scope note on model proof vs TS replay (Pillar 2 & Pillar 3, Bridge C) |
| **H4** Journal recovery vs verify conflated | Accepted | Separated recovery admission from `Journal.verify` replay-equality across 4 explicit head states (cold, malformed, valid-but-wrong, matching) via public `Journal.*` APIs without exposing private `readHead` (Pillar 1) |
| **M1** Preserve Row 298 order | Accepted | Aligned each model explicitly with Row 296 → Item 78 (b) → Item 75 → Item 76 and kept Stage 2 `LiveAndSync` behind Stage 2 gate (Pillar 1 & Rollout Order) |
| **M2** Incomplete Rule 47 seam accounting | Accepted | Added full before/after seam table below + test-only `machineToTla` registration in `inventory.md` + shared test semantics with item 78 (b) (Seams) |
| **M3** Explicit zero-production-cost guard | Accepted | Added explicit `tla` / `machineToTla` ban in `entry-closures.test.ts` & `import-graph.test.ts` + killed import-leak mutant (Pillar 5 & Phase 0) |
| **M4** Determinism & CI budgets unqualified | Accepted | Exact pin `tla@0.0.24`, workspace binary (no `npx`), fixed seeds, per-model deadlock & state/memory/wall-clock budgets, fresh temp/cache dirs, Windows+Linux cold-cache qualification (Pillar 3, Bridge C & Phase 0) |
| **M5** Pre-code liveness non-vacuity | Accepted | Required reachable antecedent witnesses, explicit fairness/delivery assumptions, and fairness/delay/reorder mutants (Pillar 4) |
| **L1–L3** Pilot wording, single contract, npm identity | Accepted | Scoped journal pilot to bounded model; made Pillar 3 the single authoritative contract; required exact `tla@0.0.24` qualification & programmatic API smoke test in Phase 0 |

## Seams (rule 47)

Zero production modules are added under `packages/metakit/src/` and zero production *own copy* cells are added to `packages/metakit/docs/seams.md`. However, `machineToTla.ts` and the `.tla` models independently interpret terms, equality, absence, admission, and step order as test-only formal oracles (parallel to W12 item 78 (b)'s `packages/metakit/test/spec/`). `machineToTla.ts` is registered in `packages/metakit/docs/inventory.md` under an explicit *test-only* classification, and shared semantic rules live in one test specification shared with item 78 (b) rather than duplicated per protocol model.

| Concept (`seams.md` row) | Existing production readers | Before (test oracles) | After (with W12 item 81) | Unsupported constructs | Differential / conformance guard |
| --- | --- | --- | --- | --- | --- |
| A step's stages and their order | `transitionStep.ts`, `compile*`, `interpreterLoad.ts`, `prove/transition.ts`, `abstract/stepCheck.ts`, `mutantEquivalenceGoals.ts` | Item 78 (b) `test/spec/` (planned) | `test/spec/` + `test/tla/StepStages.tla` + `proofs/StepPipelineRefinement.tla` (sharing item 78 (b)'s scope & fixtures) | Hostile JS proxies/getters (covered by Vitest hostile-JS suites), opaque host callbacks | Bidirectional outcome-set conformance (`tla-conformance.test.ts`) + TS & TLA planted-fault mutants |
| Equality, absence & read forms (in finite `machineToTla` fragment) | `nodeText.ts`, `absence.ts`, `heldRead.ts`, `lowered*`, `sql*`, `prove/*` | Item 74 sweeps + Row 296 oracle | Same + structural `test/support/machineToTla.ts` (registered *test-only* in `inventory.md`, zero imports from `ops/eval.ts`/`transitionStep.ts`/`temporalBfs.ts`) | Non-finite numbers, opaque/foreign ops, unbounded strings/collections (refused by name) | Exact canonical reachable-state set, labelled edge, dead-end, and witness agreement against `Temporal.explore`/`Temporal.reach` |
| Evidence & cache identity (rules 4, 46) | `prove/fn.ts`, `prove/machine.ts`, `prove/evidence.ts`, `evidenceStore.ts` | Unit tests | + `test/tla/EvidenceCache.tla` + `proofs/EvidenceCacheProof.tla` | Arbitrary JS getter mutation outside modeled config-mutation actions | Bidirectional conformance over `Prove.fn`/`Prove.machine`/`EvidenceStore` + H2 planted-fault mutant |
| Journal recovery & verification | `journalOps.ts`, `journalVerify.ts`, `historyMigrate.ts` | Unit + security tests | + `test/tla/JournalLifecycle.tla` + `proofs/JournalInductiveProof.tla` (a compaction's evidence, and heads that are the fold) | Wire parsing / hostile JS (covered by `history-security.test.ts`) | Every step of the model from every reachable state run as the public `Journal.*` operation, with no difference listed + planted-fault mutants |
| Incremental maintenance (`Kept.*`) | `kept*.ts` | `kept-laws.test.ts` | + `test/tla/KeptDeltas.tla` (post-Row 296 logical equality) | Unbounded row populations (bounded domain in TLC) | Bidirectional intermediate-delta conformance vs fresh evaluation (duplicates, ties, rescans) + planted-fault mutants |
| Entry closures & bundle isolation | `entry-closures.test.ts`, `import-graph.test.ts` | No `tla` rule | Explicit ban on `tla`, `tla/*`, dynamic `import('tla')`, and `machineToTla` in all published entries & manifests | None | `entry-closures.test.ts` + killed import-leak mutant |
