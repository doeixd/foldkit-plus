# W12 item 81 — Formal verification with `tla-ts` (TLC model checking, `tlapm` unbounded proofs, and bidirectional conformance)

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 81".

**Status (2026-12-23).** In progress. Decided in [row 299](../../decisions/299.md) (amending [row 272](../../decisions/272.md) J's TLA+ deferral for verification). Full authoritative design, manifest/proof acceptance contract, and seam table live in [`metakit-tla-verification-DESIGN.md`](../../../metakit-tla-verification-DESIGN.md) (revised after Codex pre-code design review [`design-review-tla-codex-2026-12-21.md`](../../probes/design-review-tla-codex-2026-12-21.md), *Adopt with changes*: all 4H/5M/3L addressed).
- **Phase 0** passed on Windows and [Linux CI at `95df2673e`](https://github.com/doeixd/foldkit-plus/actions/runs/51440936665/job/158957780014). The runner uses a new scratch directory on each run. On Linux, `pnpm tla:check` took about 11 seconds for three models, six model mutants, two proofs (23 and 32 obligations) and two proof mutants.
- **Phase 1** has all three bindings. `StepStages` compares 128 transitions, `EvidenceCache` exercises both `Prove.fn` and `Prove.machine` (`0d332e49d`), and `JournalLifecycle` exercises the public journal operations (`fc33e92ea`). The [fresh review](../../probes/tla-phase1-review-2026-12-23.md) found gaps in version misses, committed values and journal state projection. Review of the repairs confirmed the four reported cases and found a missing per-source action check in Journal. The binding now enumerates all 15 candidate actions independently at each source, and dropping Verify just for the initial projected state fails the test. Confirm the revised models on Linux and resolve the live-refutation scope below before Phase 1 enters W10.
  - Journal (`bed957656`) compares enabled actions, exact observations and successors for all 4,100 source states before sharing 11,365 replays. The public observation depends on the action and model state as well as the yes/no answer.
  - StepStages checks a full set of 128 distinct sources, unchanged flags, refusal payloads, writes, no-op identity and emissions. The symbolic outcome follows the longest satisfied prefix. Missing and explicitly undefined fields both exercise the relevant refusal.
  - EvidenceCache distinguishes a solver call from reuse across two solver versions in both public provers. All 184 concrete states can query without assumptions. The environment can withdraw a stored proof. The model does not interleave a live replay and a cache hit.

**2026-12-24.** [Linux CI](https://github.com/doeixd/foldkit-plus/actions/runs/51513012211/job/159198682738) passed the revised models and proofs. The companion test `tla-evidence-precedence.test.ts` starts two machine checks at the same key. One solver is deliberately wrong. Its stored proof is reused while the first check is in flight. The live solver then supplies a witness, replayed against the real transition. The public obligation index keeps the refutation in both input orders. Three mutations cover replay, reuse and precedence. This checks machine report aggregation only. A hit alone does no solving. Cache invalidation and function report precedence are outside this test.
- **Phase 2** expanded in `218c00c89`. The account fixture, a three-place tuple board and 26 generated small machines are compared. The test counts the 701 machines refused for their Schema separately. The requested `tictactoe2x2` example remains outside this corpus. The package test cannot import example source and the translator refuses its carried owners.
- **Phases 3–5:** Planned (see below).

**What a generated test found that reviews did not (2026-12-21).** Four Codex reviews of the journal's code gave 36 findings, 15 of them one class: a caller's value read twice, or used before it was checked. `test/journal-ingress.test.ts` then drove every function `Journal` exports with records that count their reads, and put a secret in each field in turn. It found seven more in the reviewed code:

- `replayAcross` read its first migration twice, and its supplied values twice;
- `verify` and `verifyDecoded` read `options.budget` once for each limit;
- a value came back in an error or a report from four places: the arm of a command in `encodePending`, the arm of an in-flight command in `migrate`, the `fidelity` of a runner, and the path of a write given to `install`.

The model could not have found them: it has no caller. The test's table is typed by the exports, so a new function without a case does not compile.

**The claim.** Every stateful protocol, persistence lifecycle, cache boundary, and multi-stage driver in MetaKit is backed by an executable TLA+ specification checked by `tla-ts`'s zero-JVM TLC engine, proved over unbounded domains by `tla tlapm` where inductive invariants matter, and bound to the real TypeScript implementation by a bounded bidirectional conformance law, an independent structural TLC oracle for `Temporal`, and fail-closed planted-fault mutants — with enforced zero production dependency or bundle cost — and, once Item 76's canonical `planStep` IR lands, end users can verify temporal liveness, fairness, and multi-actor workflows on their own MetaKit `Machine`s with zero spec↔code drift.

## Parts (ordered with Row 296 → Item 78 (b) → Item 75 → Item 76)

### Phase 0 — Toolchain qualification, manifest runner, and isolation guard (Landed on Windows: `584b7890e`, `c22b04963`, `c70abe566`; Linux CI verified on 2026-12-23)
- Pin exact `tla@0.0.24` in root `package.json` `devDependencies` (frozen lockfile; workspace binary invoked directly, never `npx`); smoke-test CLI and programmatic `check`/`prove` APIs and exit statuses.
- Land `scripts/tla-check.mjs` + `pnpm tla:check` implementing the authoritative checked `packages/metakit/test/tla/manifest.json` contract from `metakit-tla-verification-DESIGN.md` (per-model deadlock config, state/memory/wall-clock budgets, fresh temp/cache dirs, fail-closed `tlapm` obligation statuses, and designated-property mutant verification).
- Add explicit prohibition of `tla`, `tla/*`, dynamic `import('tla')`, and `test/support/machineToTla` in `packages/metakit/test/entry-closures.test.ts` and `import-graph.test.ts`, held by a killed import-leak mutant.
- Codify semantic non-vacuity and bridge-independence rules in `.agents/traits/tla-spec-and-bridge-integrity.md`.
- Qualify cold-cache determinism and timings on both Windows and Linux CI with one complete bidirectional conformance example (`EvidenceCache`) before promoting `pnpm tla:check` into W10's soundness gate.

### Phase 1 — Core Stage 1 protocol models, unbounded proofs, and bidirectional conformance (Specs/proofs + `StepStages`/`EvidenceCache` Bridge A landed: `2a2d03924`, `c22b04963`; `JournalLifecycle` landed in `fc33e92ea`, Codex confirmation pending)
- `EvidenceCache.tla` + `proofs/EvidenceCacheProof.tla`: exercises both `Prove.fn` and `Prove.machine`, deferred execution, mutable assumptions, solver version changes and withdrawal of cached proofs, with bidirectional conformance (`tla-conformance.test.ts`) + both TLA and TS planted-fault mutants.
- `StepStages.tla`: compares the stage order and fixture observations with `Transition.step` in `tla-conformance-step.test.ts`, with model and implementation mutants.
- `JournalLifecycle.tla` + `proofs/JournalInductiveProof.tla`, rebuilt for [row 301](../../decisions/301.md): there is no cached head left to model, so the model is a log and a version, a server that may be behind, a restart, a migration, and an environment that replaces a segment. Bridge A runs each of its steps as the public `Journal.*` operation and lists no difference.

### Phase 2 — Independent structural TLC oracle for `Temporal.explore` and `Temporal.reach` (Core oracle landed: `0fd6e5810`; expanded in `218c00c89`, tic-tac-toe pending)
- Build test-only `packages/metakit/test/support/machineToTla.ts` (registered *test-only* in `packages/metakit/docs/inventory.md`), translating declarative `Machine` ASTs structurally with zero imports from `ops/eval.ts`, `transitionStep.ts`, or `temporalBfs.ts` and refusing unsupported constructs by name.
- Compare canonical reachable-state sets, labelled edges, dead-end sets, and witnesses (distinguishing refusal, admitted self-loop, TLA+ stuttering, and deadlock) on `tictactoe2x2`, `account`, and bounded generated W12 item 74 machines under exhaustive inputs and completed exploration.

### Phase 3 — `KeptDeltas` (post-Row 296) and `StepPipelineRefinement` (post-Item 76 step 0)
- Land `KeptDeltas.tla` + bidirectional intermediate-delta conformance (duplicates, ties, refusal order, rescans) over Row 296 logical equality.
- Following Item 76's step 0 vertical probe, prove via `tla tlapm` (`proofs/StepPipelineRefinement.tla`) that Item 76's staged, compiled, and loaded drivers refine the abstract step specification (`semantics.md` §6).

### Phase 4 — End-user opt-in TLA+ liveness/fairness export & 3-tier verification guide (post-Item 76 `planStep` & §4.3 Admission)
- Publish an optional-peer, dev/CI-only subpath (`@doeixd/metakit/tla`, strictly banned from production entries by `entry-closures.test.ts`) that consumes Item 76's single canonical `planStep` IR (zero seam duplication) to translate finite-bounded MetaKit `Machine`s and multi-actor compositions directly to `.tla` + `.cfg` with zero spec↔code drift.
- Expose temporal liveness (`eventually`, `leadsTo`, `alwaysEventually`), weak/strong fairness (`WF`/`SF`), deadlock-freedom checks, and `.tla`/`.cfg` artifact export runnable directly inside `vitest` / CI with zero JVM install.
- Publish the end-user **3-tier verification guide** ("One `Machine`, three complementary verifiers"): (1) `Abstract` (instant structural/interval safety), (2) `Prove.*` (Z3 symbolic proofs over unbounded integers, decimals, strings, and Schema refinements), and (3) `Temporal` / `@doeixd/metakit/tla` (multi-step temporal reachability, liveness, fairness, and multi-actor concurrency).

### Phase 5 — Stage 2 / W7 protocol models (behind Stage 2 gate)
- Model `Live` streams and `Sync` optimistic rollback, offline mutation queues, and server reconciliation separating safety under permanent disconnection from liveness under explicit eventual-delivery / fairness assumptions, with `tlapm` inductive proofs, reachable antecedent witnesses, fairness/delay/reorder mutants, and Bridge A conformance before Stage 2 runtime code starts.

## Done when

- All acceptance criteria in [`metakit-tla-verification-DESIGN.md`](../../../metakit-tla-verification-DESIGN.md#pillar-3--authoritative-acceptance-contract--anti-drift-bridges) hold on Windows and Linux CI (`pnpm tla:check` green on cold cache, 100% manifest obligations proved, 100% designated TLA & TS mutants killed with zero invalid mutants).
- `packages/metakit/test/tla-conformance.test.ts` passes bidirectional conformance with nonzero coverage of every declared action and observation class, and `machineToTla` matches `Temporal.explore`/`Temporal.reach` on canonical state sets, labelled edges, dead ends, and witnesses.
- `entry-closures.test.ts` and `import-graph.test.ts` enforce the `tla` exclusion with its import-leak mutant killed.
- **Reviewed** ([kinds](../../reviews.md)): Codex pre-code design review (`design-review-tla-codex-2026-12-21.md`, *Adopt with changes*, addressed); fresh Codex confirming review before Phase 1 enters W10's soundness criteria; bout and mutations.

## Seams (rule 47)

See the complete before/after seam table in [`metakit-tla-verification-DESIGN.md`](../../../metakit-tla-verification-DESIGN.md#seams-rule-47). Zero runtime modules in `packages/metakit/src/`; `test/support/machineToTla.ts` is registered *test-only* in `packages/metakit/docs/inventory.md` and shares independent semantics with W12 item 78 (b)'s `test/spec/`.
