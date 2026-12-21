# MetaKit: formal verification with `tla-ts` (TLC + `tlapm`)

**Status (2026-12-21).** Decided in [row 299](./metakit/decisions/299.md) (amending [row 272](./metakit/decisions/272.md) J's TLA+ deferral for verification), establishing [W12 item 81](./metakit/workstreams/W12/item-81.md). Pilot probed 2026-12-21 on `tla@0.0.24` (pure Node.js 24 on Windows, zero JVM, zero OCaml/Isabelle binaries); pre-code cross-family Codex design review owed before Phase 1 lands in CI.

## Why this design exists

Row 272 J deferred TLA+ on 2026-12-18 because running TLC required a Java toolchain and a separate encoding of a step. `tla-ts` (`tla`, npm) removes the toolchain barrier completely: it ships pure-TypeScript ports of **TLC** (explicit-state model checker), **SANY** (parser/linter), and **`tlapm`** (deductive proof manager with built-in TypeScript ports of `smt`/`z3`, `zenon`, `isabelle`, and `ls4` temporal prover) inside one Node.js package.

MetaKit's existing verification stack leaves a specific gap that `tla-ts` closes:

| Verification layer | What it catches | What it misses |
| --- | --- | --- |
| Vitest unit & property tests | Concrete edge cases, hostile JS (`Proxy`, getters, `-0`, lone surrogates, Schema coercion) | Multi-step protocol interleavings, subtle cache-poisoning/compaction/rescan sequences |
| `Prove.*` (Z3) & `Abstract.*` | Unbounded single-step arithmetic & preservation over user schemas | MetaKit's *own* stateful protocols (`EvidenceStore`, `Journal`, `Kept` deltas, `planStep` driver, `Live`/`Sync` liveness) |
| `Temporal.explore` (MetaKit BFS) | Reachable states of finite user machines | Grades its own homework until checked against an independent TLC engine |
| **`tla-ts` TLC + `tlapm`** | **Exhaustive multi-step interleavings, temporal liveness/fairness, independent TLC reachability oracle, and unbounded inductive/refinement proofs over MetaKit's own protocols** | Hostile-JS runtime quirks (`Proxy`, prototype chains, Effect Schema coercion) — stays covered by hostile-JS tests, `pnpm rules`, and Codex reviews |

### What the 2026-12-21 pilot proved

Probed directly on `tla@0.0.24` under Windows Node.js 24 (`-noTE -deadlock` for TLC; `--threads 1` for `tlapm`):

1. **`EvidenceCache.tla`** (modeled directly on `packages/metakit/src/prove/fn.ts:56-75` + `prove/evidence.ts:99-136`): TLC finished in `< 1s` (9 states generated, 6 distinct, depth 4) and independently produced the exact 4-state counterexample proving the `Prove.fn` H2 cache-poisoning bug (`BuildProveFnEffect` captures key `"none"` → `CallerMutatesOptions` sets `"xGe0"` → `RunPendingEffect` writes `"true"` into `cacheNone`).
2. **`EvidenceCacheFixed.tla`** (single read-once `ProofRequest` snapshot shared by `ProofSubject` and execution): **PASS** in `< 1s` (29 states generated, 14 distinct, depth 8, 0 errors).
3. **`StepStagesAndMutant.tla`** (modeled on `transitionStep.ts:366-415` vs `mutantEquivalenceGoals.ts:186-206`): TLC finished in `< 1s` (exit 12) and independently caught the M3 original-state parent-check bug (`concrete` & prefix-substituted answer `"missingParent"`, mutant goal answers `"ok"`), while `PrefixModelMatchesConcrete` held.
4. **`JournalHeadVerify.tla`** (modeled on W12 item 75 §1.6 `Journal.verify` & `Journal.readHead` with `Option<State>` cold/warm/tampered head): **PASS** in `< 1s` (1,217 states generated, 180 distinct, depth 8, 0 errors).
5. **`Counter.tla` via `npx tla tlapm --threads 1`**: **All 6 obligations proved** in `< 2s` over unbounded `Nat` (`smt` + `ls4`), zero external binaries.
6. **Platform finding (Windows vs `.tla.ts`):** `tla@0.0.24`'s TypeScript transpiler mode (`npx tla file.ts`) currently hits `TlaStackLimitError: overflowed its 8 MB stack` on Windows even on the 5-line `bank.ts` from upstream docs (Windows native thread stack limit). **Pure `.tla` + `.cfg` specs and `tla tlapm` modules run instantaneously on both Windows and Linux CI** — so `.tla` + `.cfg` is the canonical portable spec format for this repository.

## Architecture: Five Pillars of `tla-ts` Utilization

### Pillar 1 — Core Protocol & State-Machine Model Checking (`packages/metakit/test/tla/`)

Every stateful protocol or multi-stage driver in MetaKit owns a concise, implementation-traceable `.tla` + `.cfg` spec checked by `pnpm tla:check` and CI:

| Spec | Real implementation traced | Key properties checked |
| --- | --- | --- |
| `StepStages.tla` | `transitionStep.ts`, `writeStepOrder.ts`, W12 item 76 `planStep` driver, and symbolic stage models (`prove/transition.ts`, `abstract/stepCheck.ts`, `mutantEquivalenceGoals.ts`) | Stage-order refusal precedence; prefix-substituted parent presence; early-hold before mutate; no-op preservation; symbolic-vs-concrete stage agreement |
| `EvidenceCache.tla` | `prove/fn.ts`, `prove/machine.ts`, `prove/evidence.ts`, `evidenceStore.ts`, `proofKey.ts` | Single-snapshot request matches cache key and execution; replayed refutation always supersedes stored `True` (rule 46); version bump invalidates stale entries |
| `JournalLifecycle.tla` | `journalOps.ts`, `journalVerify.ts`, `historyMigrate.ts`, W12 item 75 §1.6 | Cold-store (`headState = None`) verifies cleanly; warm-store verifies iff admitted head equals replay state; tampered/unadmitted head never passes `verify` or escapes `readHead`; compaction & `crossSegment` preserve final state and redaction taint |
| `KeptDeltas.tla` | `kept*.ts` (`insert`, `update`, `delete`, `composeDeltas`, `rescan`, `join`, `distinct`, `sort`) | Safety: `kept === fresh` after every delta or composed delta sequence; refusal order preserved; convergence after rescan |
| `LiveAndSync.tla` *(Stage 2 / W7)* | W12 item 60 `Live` streams (cursors, epochs, slow subscribers, principal-slice LRU) & `Sync` optimistic merge | Safety: no state shown that no revision held, no cross-principal leak; **Liveness (`[]<>`, `~>`, `WF`)**: slow subscribers recover via epoch resync, admitted writes eventually converge |

### Pillar 2 — Unbounded Deductive Proofs via `tla tlapm` (`packages/metakit/test/tla/proofs/`)

Finite TLC checks bounded instances (e.g., `rev <= 2`). For structural invariants that must hold at *arbitrary* scale (`Nat`, unbounded revisions, unbounded write lists, unbounded caches), we write inductive and refinement proofs checked by `npx tla tlapm --threads 1 --cache-dir <tmp>` using `tla`'s built-in `smt`, `zenon`, `isabelle`, and `ls4` (`PTL`) backends:

1. **`EvidenceCacheProof.tla`:** Unbounded inductive proof that single-snapshot `ProofRequest` never caches a conditional `True` under a weaker assumption key and never lets a cached `True` override a live refutation.
2. **`JournalInductiveProof.tla`:** Unbounded inductive proof over `rev \in Nat` that across arbitrary sequences of valid appends, checkpoints, cold-store drops, and tampering attempts, `Journal.verify` passes iff the segment chain and any present `headState` match the replayed state.
3. **`StepPipelineRefinement.tla` *(with W12 item 76)*:** Inductive proof that the `planStep` staged/compiled/loaded driver refines the abstract step specification (`semantics.md` §6), and that an earlier write's refusal/hold failure is never masked by a later write's parent assumption.

### Pillar 3 — Anti-Drift Bridges (Preventing Model/Code Divergence)

A hand-written `.tla` model that passes while the TypeScript code diverges is false confidence. Three automated mechanisms bind every TLA+ spec directly to real MetaKit code:

1. **Bridge A — Trace Replay Against Real MetaKit Code (`packages/metakit/test/tla-conformance.test.ts`):**
   - Uses `tla`'s programmatic JS API (`import { check, prove } from 'tla'`) or TLC `-dumpTrace` / `-simulate` to extract concrete state/action traces from each `.tla` spec.
   - Replays every trace action-by-action against the real MetaKit TypeScript implementation (`Transition.step`, `Journal`, `Kept`, `Prove`, `EvidenceStore`), asserting that every intermediate state, refusal tag, and final outcome matches the TLA+ model.
2. **Bridge B — Independent TLC Oracle for `Temporal.explore` & `Temporal.reach` (`packages/metakit/test/support/machineToTla.ts`):**
   - A test-only translator (NOT published in `src/`) that compiles a finite MetaKit `Machine` (starting with `tictactoe2x2`, `account`, and bounded generated W12 item 74 machines) into a `.tla` + `.cfg` pair and runs `tla`'s TLC.
   - Asserts exact agreement between MetaKit's `Temporal.explore` / `Temporal.reach` and independent TLC on: distinct reachable state count, deadlock presence, invariant violations, and reachability verdicts. `Temporal.explore` no longer grades its own homework.
3. **Bridge C — Planted-Fault Mutants for Every Spec (Rule 18 for TLA+):**
   - Every `.tla` spec and `.tla` `tlapm` proof has at least one paired planted-fault mutant (either a broken `.tla` variant or an automated mutation check in `scripts/tla-check.mjs`) verified to **FAIL** TLC (`exit !== 0`) or `tlapm` (`exit === 3`). A model whose invariants never fail a planted fault cannot pass the gate.

### Pillar 4 — Pre-Code Protocol Design Gate (Integrating with Row 298)

Per Row 298, before implementing any new stateful protocol, persistence format, cache boundary, or multi-stage pipeline (W12 item 75, W12 item 76, Stage 2 `Live` & `Sync`), the design author includes a minimal executable `.tla` + `.cfg` model (and `tlapm` theorem where unbounded) checked by `npx tla` **before** Codex's pre-code adversarial design review. Design flaws in state transitions, `Option` unwrapping (like Item 75 R6-M1), or cache-key timing (like `Prove.fn` H2) are caught in `< 1s` on paper before TypeScript is written.

### Pillar 5 — Honest Boundaries, Zero Bundle Cost, and Future Target Path

- **Zero production dependency / zero bundle cost:** `tla` is installed strictly as a root/workspace `devDependency`, never imported by `packages/metakit/src/`. `entry-closures.test.ts` and `import-graph.test.ts` guarantee zero bytes ever reach any published `@doeixd/metakit` entrypoint.
- **What `tla-ts` does NOT replace (Row 272 J preserved):**
  - Does **not** add a restricted-TypeScript user front end for writing MetaKit rules (MetaKit definitions remain data built by constructors per §1).
  - Does **not** replace Z3 (`Prove.*`) for unbounded arithmetic over user-defined Effect Schemas.
  - Does **not** replace hostile-JS boundary tests, `pnpm rules` censuses, or cross-family Codex reviews.
- **Optional future published target (`@doeixd/metakit/tla`):** Only *after* Stage 1's gate and under §4.3 Admission (reopening Row 272 J's user-facing target condition when a build's finite state space exceeds `Temporal.explore`'s BFS budget or requires liveness/fairness checking), Pillar 3's test-only `machineToTla` emitter can be promoted to a published reader subpath (`Tla.fromMachine`), held to the same differential law against `Temporal.explore` and `Transition.step`.

## Rollout Order (W12 item 81)

1. **Phase 0 — Toolchain & Runner (`pnpm tla:check`):** Add `tla` as a workspace `devDependency`; add `scripts/tla-check.mjs` running TLC on `packages/metakit/test/tla/*.tla` + `tlapm --threads 1` on `packages/metakit/test/tla/proofs/*.tla` + verifying every planted-fault mutant fails; add a fast CI job in `.github/workflows/ci.yml` (cached `.tlacache` in temp dir, never committed).
2. **Phase 1 — First Three Core Models + Unbounded Proofs + Anti-Drift Trace Replay:** Land `EvidenceCache.tla` (+ `EvidenceCacheProof.tla` alongside fixing `Prove.fn`/`Prove.machine` H2), `JournalLifecycle.tla` (+ `JournalInductiveProof.tla`), and `StepStages.tla` (+ planted-fault mutants + trace-replay tests in `packages/metakit/test/tla-conformance.test.ts`).
3. **Phase 2 — Independent TLC Oracle for `Temporal.explore` / `Temporal.reach`:** Build test-only `packages/metakit/test/support/machineToTla.ts` and run `tictactoe2x2`, `account`, and generated W12 item 74 finite machines through both `Temporal.explore` and `tla`'s TLC, asserting exact state-count and verdict agreement.
4. **Phase 3 — `KeptDeltas.tla` + W12 item 76 `StepPipelineRefinement.tla`:** Add `Kept` incremental-maintenance model + trace replay, and add the unbounded `tlapm` refinement proof for Item 76's `planStep` driver as Item 76 lands.
5. **Phase 4 — Stage 2 / W7 Protocol Models (`LiveAndSync.tla`):** Model `Live` streams (cursors, epochs, slow-subscriber liveness/fairness) and `Sync` conflict resolution before writing Stage 2 runtime code.

## Seams (rule 47)

This design adds **zero** runtime code in `packages/metakit/src/` and **zero** new *own copy* cells to `packages/metakit/docs/seams.md`. Every `.tla` model lives strictly under `packages/metakit/test/tla/` (dev/test-only), analogous to W12 item 78 (b)'s `packages/metakit/test/spec/`.

| Seam-map concept | How `tla-ts` interacts with it | Agreement guard |
| --- | --- | --- |
| A step's stages and their order | Independent formal TLA+ spec (`StepStages.tla`) + unbounded `tlapm` refinement proof (`StepPipelineRefinement.tla`) | Trace replay against `Transition.step` (`tla-conformance.test.ts`) + planted-fault mutant (`mutantEquivalenceGoals` M3 shape) |
| Evidence & cache identity (rule 4, rule 46) | Independent formal TLA+ spec (`EvidenceCache.tla`) + unbounded `tlapm` proof (`EvidenceCacheProof.tla`) | Trace replay against `Prove.fn`/`EvidenceStore` + planted-fault mutant (`Prove.fn` H2 eager/deferred split) |
| Journal & history verification | Independent formal TLA+ spec (`JournalLifecycle.tla`) + unbounded `tlapm` proof (`JournalInductiveProof.tla`) | Trace replay against `Journal.verify` / `Journal.readHead` + planted-fault mutant (cold-store/tampered-head defect) |
| Finite reachability (`Temporal.explore`, `Temporal.reach`) | Test-only `Machine` → `.tla` emitter checked by independent TLC (`machineToTla.ts`) | Exact state-count, deadlock, and verdict equality on `tictactoe2x2`, `account`, and bounded generated machines |
| Incremental maintenance (`Kept.*`) | Independent formal TLA+ spec (`KeptDeltas.tla`) | Trace replay comparing `Kept.*` delta sequences against fresh evaluation |
