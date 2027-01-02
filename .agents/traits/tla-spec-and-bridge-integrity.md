---
name: tla-spec-and-bridge-integrity
subject: TLA+ specifications, TLAPM proofs, Bridge A/B conformance harnesses, and TLA runner scripts
requirement: >-
  Every TLA+ specification, TLAPM proof, Bridge A/B harness, and runner script
  must preserve genuine verification independence and non-vacuity: (1) specs and
  proofs must never use `AXIOM`, `OMITTED`, tautological invariants, or
  over-constrained `Init`/`Next` guards that make failure transitions
  unreachable, and every TLC or proof mutant must break a realistic protocol
  invariant rather than injecting an artificial `ASSERT FALSE`; (2) Bridge A
  conformance tests (`tla-conformance*.test.ts`) must drive live MetaKit
  TypeScript execution from `tla-ts`'s programmatic `stateGraph`, assert exact
  bidirectional outcome equality without silently skipping unmatched states,
  require non-zero coverage of every declared outcome class, and pair with a
  killed TypeScript mutant; (3) Bridge B structural oracles (`machineToTla.ts`,
  `tla-temporal-oracle*.test.ts`) must translate declarative MetaKit
  definitions directly into TLA+ and never call or mirror `Temporal.*` or
  runtime evaluator internals; (4) all `tla-ts` invocations must use its typed
  programmatic API (`check`, `prove`, `parseConfig`) rather than shelling out
  to CLI stdout regex scraping, and must keep TLA+ scoped to finite/protocol
  state machines and inductive proofs (not IEEE-754 floats, Unicode surrogate
  semantics, or unbounded non-linear arithmetic, which belong in Z3/unit
  oracles).
applicability: >-
  Applies only to TLA+ specs/configs (`packages/*/test/tla/**/*.tla`,
  `packages/*/test/tla/**/*.cfg`), TLA conformance/oracle tests and helpers
  (`packages/*/test/tla-*.test.ts`, `packages/*/test/support/machineToTla.ts`),
  and TLA runner scripts (`scripts/tla-check.mjs`).
purpose: >-
  Prevents formal-verification theater (vacuous TLC models, circular TLAPM
  proofs, unbound conformance tests, or self-grading oracles) that pass
  `pnpm tla:check` without genuinely constraining MetaKit's implementation.
---
Codifies Row 299 / W12 item 81 (`docs/design/metakit/decisions/299.md` and `docs/design/metakit-PLAN.md`).
