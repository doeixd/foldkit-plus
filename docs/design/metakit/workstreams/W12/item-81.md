# W12 item 81 — Formal verification with `tla-ts` (TLC model checking, `tlapm` unbounded proofs, and trace conformance)

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 81".

**Status (2026-12-21).** Decided in [row 299](../../decisions/299.md) (amending [row 272](../../decisions/272.md) J's TLA+ deferral for verification). Full design in [`metakit-tla-verification-DESIGN.md`](../../../metakit-tla-verification-DESIGN.md). Pilot probed 2026-12-21 on `tla@0.0.24`; not yet wired into `packages/metakit/test/tla/` or CI.

**The claim.** Every stateful protocol, persistence lifecycle, cache boundary, and multi-stage driver in MetaKit is backed by an executable TLA+ specification checked exhaustively by `tla-ts`'s zero-JVM TLC engine, proved over unbounded domains by `tla tlapm` where inductive invariants matter, and bound to the real TypeScript implementation by automated trace replay and planted-fault mutants — with zero runtime dependency or bundle cost.

## Parts

### Phase 0 — Toolchain, runner, and CI gate
- Add `tla` as a workspace `devDependency` (never imported by `packages/metakit/src/`).
- Add `scripts/tla-check.mjs` + root script `pnpm tla:check`: runs `tla` TLC (`-noTE -deadlock` or deadlock-checked per `.cfg`) on `packages/metakit/test/tla/*.tla`, runs `tla tlapm --threads 1 --cache-dir <tmp>` on `packages/metakit/test/tla/proofs/*.tla`, and verifies every paired planted-fault mutant under `packages/metakit/test/tla/mutants/` FAILS as expected (Rule 18).
- Wire `pnpm tla:check` as a fast CI check in `.github/workflows/ci.yml`.

### Phase 1 — Core Stage 1 protocol models, unbounded proofs, and trace replay
- `EvidenceCache.tla` + `proofs/EvidenceCacheProof.tla` + mutant (`Prove.fn` H2 eager/deferred split) + trace replay against `Prove.fn` / `EvidenceStore`.
- `JournalLifecycle.tla` + `proofs/JournalInductiveProof.tla` + mutant (cold-store / tampered-head defect) + trace replay against `Journal.verify` / `Journal.readHead` / `History.crossSegment`.
- `StepStages.tla` + mutant (`mutantEquivalenceGoals` M3 original-state parent check) + trace replay against `Transition.step` (joining W12 item 78 (b)'s `test/spec/` oracle).

### Phase 2 — Independent TLC oracle for `Temporal.explore` and `Temporal.reach`
- Build test-only `packages/metakit/test/support/machineToTla.ts` translating finite MetaKit `Machine` definitions into `.tla` + `.cfg`.
- Run `tictactoe2x2`, `account`, and bounded W12 item 74 generated machines through both `Temporal.explore`/`Temporal.reach` and `tla`'s TLC, asserting exact equality of distinct reachable states, deadlock detection, and invariant/reachability verdicts.

### Phase 3 — `KeptDeltas.tla` and W12 item 76 `StepPipelineRefinement.tla`
- Model `Kept.*` incremental delta maintenance (`insert`, `update`, `delete`, `composeDeltas`, `rescan`, `join`, `distinct`, `sort`) with safety (`kept === fresh`) + trace replay against real `Kept.*`.
- Alongside W12 item 76, prove via `tla tlapm` (`proofs/StepPipelineRefinement.tla`) that the `planStep` staged/compiled/loaded driver refines the abstract step specification (`semantics.md` §6).

### Phase 4 — Stage 2 / W7 protocol models (before MetaKit UI runtime code)
- Model `Live` streams (cursors, epochs, slow-subscriber recovery liveness `[]<>` / `~>` with `WF`, principal-slice LRU isolation) and `Sync` optimistic merge protocols before Stage 2 implementation starts.

## Done when

- `pnpm tla:check` passes locally (Windows and Linux) and in CI on all Phase 0–3 specs, unbounded `tlapm` proofs, and planted-fault mutants (100% mutants fail).
- `packages/metakit/test/tla-conformance.test.ts` replays extracted TLC traces against real `Transition.step`, `Journal`, `Prove`/`EvidenceStore`, and `Kept` implementations with zero mismatches, and cross-checks `Temporal.explore`/`Temporal.reach` against independent TLC on `tictactoe2x2`, `account`, and bounded generated machines.
- `entry-closures.test.ts` and `import-graph.test.ts` confirm `tla` never enters any published `@doeixd/metakit` entry closure.
- **Reviewed** ([kinds](../../reviews.md)): pre-code Codex design review of `metakit-tla-verification-DESIGN.md` before Phase 1 lands in CI; bout and planted-fault mutations on every model; W10 soundness check includes `pnpm tla:check`.

## Seams (rule 47)

Zero runtime modules in `packages/metakit/src/` and zero new *own copy* cells in `packages/metakit/docs/seams.md`. Specs under `packages/metakit/test/tla/` act as independent test-only formal oracles (alongside W12 item 78 (b)'s `packages/metakit/test/spec/`) covering step stages, evidence/cache identity, journal persistence/verification, finite reachability (`Temporal`), and incremental maintenance (`Kept`), held to real implementations by automated trace replay and planted-fault mutants.
