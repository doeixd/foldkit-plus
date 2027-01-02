# Pre-code adversarial design review — Row 299 / W12 item 81

**Verdict: Adopt with changes.**

Adopt `tla-ts` as a development-only verification layer. The pilot gives a credible reason to reopen Row 272 J. However, the current design overstates what its anti-drift bridges establish, and its proposed CI acceptance criteria permit false greens.

I would approve Phase 0 toolchain qualification, subject to the changes below. **Resolve the High findings before accepting Phase 1 as a soundness gate.**

## High

### H1 — Trace replay can pass vacuously

Bridge A promises replay of every trace, but counterexample extraction and simulation do not establish exhaustive transition coverage. A successful model check could yield zero replayable counterexamples. Replaying only model-generated actions also misses behavior accepted exclusively by TypeScript.

**Fix:** Define a bounded, bidirectional conformance law. For every reachable state and candidate action in the declared scope, compare the complete set of observable outcomes from both implementations.

Include:

- Missing input versus supplied `undefined`, invalid inputs and refused actions.
- Refusal reason, occurrence, path and precedence.
- Successful no-ops, emitted values, redaction and persisted state.
- Every permitted nondeterministic successor, including alternate interleavings.

Require nonzero coverage of each declared action and observation class. Fail on unmapped actions, discarded observations or incomplete extraction. Keep hostile-JS tests for mutations, getters, proxies and forged objects that the mathematical model cannot represent.

### H2 — `machineToTla` could reproduce the implementation’s mistakes

An emitter that evaluates transitions through `Transition.step`, reuses the BFS successor relation, or imports the production evaluator would establish little independence. Equal state counts also permit completely different reachable graphs.

The existing implementation makes this especially important:

- [`temporalExplore.ts`](packages/metakit/src/temporalExplore.ts) distinguishes `Unknown`, `StartDefect`, `Defect` and input exhaustiveness.
- [`temporalBfs.ts:595`](packages/metakit/src/temporalBfs.ts#L595) separately tracks exhaustion of exploration bounds and starting states.
- [`temporalBfs.ts:458–581`](packages/metakit/src/temporalBfs.ts#L458) counts admitted actions, including successful self-loops, when identifying dead ends.

**Fix:** Translate the admitted declarative representation structurally, independently of execution. Reject unsupported constructs by name. Compare canonical reachable-state sets, labelled edges, dead-end sets and witnesses. Separate complete graph enumeration from early-exit defect and reachability queries.

Require exhaustive inputs and completed exploration for exhaustive agreement claims. Explicitly distinguish refusal, admitted self-loop, TLA+ stuttering and deadlock.

### H3 — Proof success and mutant failure have insufficient acceptance criteria

`exit !== 0` accepts malformed specifications, missing dependencies, crashes and timeouts as killed mutants. A proof-manager exit code alone does not establish that every intended theorem was discharged.

**Fix:** Introduce a checked manifest of required modules, properties, theorems, obligations and expected mutant failures.

| Result | Gate |
|---|---|
| All expected obligations proved | Pass |
| `trivial` | Accept only a justified, independently checked class of trivial obligations |
| `unsupported`, `failed`, `timeout`, unknown or missing | Fail |
| Zero obligations or missing theorem | Fail |
| Mutant violates its designated property or obligation | Killed |
| Parse error, infrastructure failure or unrelated violation | Invalid mutant |

Require a green baseline, one meaningful mutant per independently claimed property, and mutations of the actual TypeScript implementation that demonstrate the bridge catches divergence.

An unbounded theorem establishes a property of its mathematical model. A finite replay suite does not extend that theorem to arbitrary TypeScript executions.

### H4 — Journal recovery and verification currently promise different guarantees

The design says a tampered head never escapes `readHead`. Item 75 §1.6 specifies admission of a present head during recovery, while verification additionally checks agreement with replay.

A schema-valid, admitted but incorrect cached head distinguishes those guarantees. The current [`journalOps.ts:124–138`](packages/metakit/src/journalOps.ts#L124) also implements `readHead` as a private helper with a raw state assertion.

**Fix:** Decide explicitly whether recovery guarantees admission alone or equality with replay. If the stronger guarantee is required, establish the additional trusted relationship or verification step in item 75.

Model cold, malformed, valid-but-wrong and correctly cached heads separately. Exercise recovery through public journal operations and a controlled store. Include installed boundaries, checkpoints, migration, `crossSegment`, redacted markers and refusal before commit. Do not expose `readHead` solely for testing.

## Medium

### M1 — Preserve the existing dependency order

Row 298 establishes the order **296 → 78(b) → 75 → 76**. Item 81 should augment that sequence without establishing another competing specification.

| Model | Required integration |
|---|---|
| `EvidenceCache` | Exercise both `Prove.fn` and `Prove.machine`, deferred execution, mutable assumptions, version changes and live refutation precedence. |
| `StepStages` | Share item 78(b)'s declared scope and fixtures. Keep its independent specification free of production execution. |
| `JournalLifecycle` | Follow item 75's persistence admission, `Checked<S>` and `SEAL` decisions. |
| `KeptDeltas` | Use Row 296 logical equality and compare every intermediate delta against fresh evaluation, including duplicates, ties and rescans. |
| `LiveAndSync` | Keep implementation behind the Stage 2 gate. State fairness, delivery and recovery assumptions explicitly. |

The `planStep` refinement proof must follow item 76's representative probe and cover staged, compiled and loaded readers. Preserve its separate post-Stage-1 solver work.

### M2 — Rule 47’s seam accounting is incomplete

All three reviewed documents declare zero new *own copy* cells. Test-only placement establishes no new production reader, but an independent emitter still assigns meaning to terms, equality, absence, admission and step order.

**Fix:** Add a before/after seam table naming each concept, existing reader, test oracle, independent interpretation, unsupported cases and differential law. Register `machineToTla` in the answering-reader inventory with an explicit test-only classification.

Use one independent test specification for shared semantics. Avoid separate handwritten implementations of equality, refusal and stage ordering across each protocol model.

### M3 — Zero production cost needs an explicit guard

The existing [`entry-closures.test.ts:219–239`](packages/metakit/test/entry-closures.test.ts#L219) checks configured exclusions. Neither that test nor `import-graph.test.ts` currently names `tla`.

**Fix:** Add an explicit prohibition covering `tla`, its subpaths, dynamic imports and test-support paths across published entry closures. Check emitted bundle inputs and published manifests. Kill an import-leak mutant.

Keep the dependency at the workspace root. Generate specifications and traces in temporary directories. Add no production metadata, wire fields, executable annotations or public exports.

### M4 — Determinism and CI performance remain unqualified

The pilot establishes feasibility for small models. It does not establish predictable resource use for generated machines, composed deltas or temporal liveness.

**Fix:**

- Pin `tla` exactly to the qualified version, initially `0.0.24`, with a frozen lockfile and pinned Node runtime.
- Invoke the installed workspace executable. Avoid implicit `npx` downloads.
- Use fixed seeds, stable enumeration, explicit bounds and single-worker execution where supported.
- Give each run a fresh temporary working directory and proof cache. Require cold-cache qualification.
- Configure deadlock checking per model. Never globally suppress the property being compared.
- Set per-model state, memory and wall-clock budgets. Treat breaches as incomplete verification.
- Measure repeated Windows and Linux runs before calling the CI job fast or deterministic.

`--threads 1` controls concurrency. It cannot by itself guarantee deterministic solver outcomes or eliminate timeouts.

### M5 — The pre-code gate needs a definition of non-vacuity

A liveness theorem can pass because its triggering action is unreachable or its fairness assumptions exclude the failure under investigation.

**Fix:** Require reachable witnesses for each antecedent, explicit environmental assumptions and mutants that remove fairness, delay delivery, reorder operations or violate isolation. For `Live`/`Sync`, distinguish convergence under eventual delivery from safety during permanent disconnection.

## Low

- **L1 — Correct the pilot wording.** Describe the journal result as verification of a bounded model. Reserve implementation verification claims for demonstrated conformance.
- **L2 — Consolidate the acceptance contract.** Keep the authoritative runner and proof-status rules in the design document. Reference them from Row 299 and item 81.
- **L3 — Clarify dependencies.** Require the exact npm package identity and version in Phase 0 qualification, including a smoke test of the programmatic trace and proof APIs.

## Row 298 assessment

| Fixed adversarial question | Assessment |
|---|---|
| Forgery and JS hostility | **Open** — incomplete replay and admission boundaries |
| Transform composition | **Open** — needs cross-feature, cross-reader agreement |
| Seam duplication | **Open** — independent semantics need explicit accounting |
| Wire surface | **Conditionally acceptable** — no production changes proposed, enforcement required |

## Executed read-only checks

- Inspected shared-worktree status. Existing unrelated modifications include the seam map and MetaKit source files.
- Read the three requested documents and checked relevant project direction, Rule 47, Rows 296/298, W12 items 75/76/78 and item 75's construction design.
- Inspected `temporalBfs.ts`, `temporalExplore.ts`, `journalOps.ts`, `prove/fn.ts`, `entry-closures.test.ts` and `import-graph.test.ts`.
- Checked workspace dependency declarations, CI references and local availability of the proposed TLA test directory and package.
- Attempted upstream package verification. The available [npm documentation](https://www.npmjs.com/package/tla-ts) did not establish the exact proposed `tla@0.0.24` API and exit-status contract.

**Verification limitation:** The proposed suite and local `tla` installation were absent. I did not independently reproduce the pilot, execute TLC or `tlapm`, or measure CI performance. No files were modified.

**Recommendation:** Retain Row 299's adoption decision. Make Phase 0 demonstrate a complete, non-vacuous conformance run and a fail-closed proof gate before promoting the verification layer into W10's soundness criteria.