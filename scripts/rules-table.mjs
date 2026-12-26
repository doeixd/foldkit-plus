/**
 * The rules table: each rule of the MetaKit plan's §4 (`docs/design/metakit-PLAN.md`)
 * and what enforces it. The one source of truth: `pnpm rules` reads it to say which
 * rule a failing check enforces, and `scripts/test/rules.test.ts` holds it against
 * the plan and the gate (a rule missing here, a check that does not exist, a CI
 * job or test that does not exist, or more "review only" rules than recorded fails).
 * `pnpm rules --table` prints it.
 *
 * An entry has one or more of:
 *
 * - `checks`: names of checks in `pnpm rules` (`scripts/rules.mjs`, `checks`),
 *   run on every change that touches what they read;
 * - `ci`: a CI job of `.github/workflows/ci.yml` and the test files in it that
 *   hold the rule, where the tests are too slow for a commit (CI is the verdict);
 * - `review`: why no check can hold it, so a reviewer does.
 */

export const rules = {
  1: {
    checks: ['census:equality-kernel', 'census:abstract-equality-kernel'],
    ci: {
      job: 'unit',
      tests: [
        'packages/metakit/test/reader-agreement.test.ts',
        'packages/metakit/test/transition-conformance.test.ts',
      ],
    },
  },
  2: { ci: { job: 'unit', tests: ['packages/metakit/test/conformance.test.ts'] } },
  3: { ci: { job: 'unit', tests: ['packages/metakit/test/conformance.test.ts'] } },
  4: { checks: ['evidence', 'census:version-keys'] },
  5: { review: 'which of four questions an API answers is a modelling judgement no search reads' },
  6: {
    review: 'what a refusal names is held structurally by rule 40, whose census is not built yet',
  },
  7: { review: 'a "parallel type system" has no syntactic signature to search for' },
  8: { review: 'a second AST or evaluator is recognised by what it means, not by a name' },
  9: { checks: ['census:base-boundary'] },
  10: { checks: ['census:entry-closures'] },
  11: { review: 'whether a failure depends on run-time data is a judgement about each API' },
  12: { review: 'no census yet of `| null` in MetaKit’s public signatures' },
  13: { ci: { job: 'unit', tests: ['packages/metakit/test/artifact-limits.test.ts'] } },
  14: { ci: { job: 'unit', tests: ['scripts/test/metakitBudgets.test.ts'] } },
  15: { checks: ['census:entry-closures'] },
  16: { checks: ['typecheck'] },
  17: { checks: ['census:file-size'] },
  18: { checks: ['mutate'] },
  19: { checks: ['census:semantics-claims'] },
  20: { review: 'an independent review is the check' },
  21: { review: 'recording a missed gate is a coordinator act, not a property of the tree' },
  22: {
    review: 'a string naming a defined thing is told from a wire or report string only by its use',
  },
  23: { checks: ['census:base-boundary'] },
  24: {
    ci: {
      job: 'unit',
      tests: [
        'packages/metakit/test/transition-conformance.test.ts',
        'packages/metakit/test/machine-conformance.test.ts',
        'packages/metakit/test/guard-conformance.test.ts',
        'packages/metakit/test/policy-conformance.test.ts',
      ],
    },
  },
  25: { review: 'a statement about reading CI, kept by whoever reads it' },
  26: { checks: ['census:import-graph', 'census:entry-closures'] },
  27: { checks: ['census:import-graph'] },
  28: { checks: ['census:import-graph'] },
  29: { checks: ['namespaces'] },
  30: { checks: ['census:absence-table', 'census:absence-boundary'] },
  31: {
    ci: { job: 'unit', tests: ['packages/metakit/test/transition-conformance.test.ts'] },
  },
  32: { checks: ['census:value-printers', 'census:equality-kernel'] },
  33: { ci: { job: 'unit', tests: ['packages/metakit/test/step-readers-conformance.test.ts'] } },
  34: { checks: ['census:exports', 'census:file-size'] },
  35: { checks: ['census:read-once-boundary'] },
  36: { review: 'a rule about how a review is done' },
  37: { review: 'held by type until W12 item 69 phase 6 carries a node’s type' },
  38: { review: 'no census yet of each check identity’s reader cells' },
  39: { checks: ['census:type-composition', 'typecheck'] },
  40: { review: 'the census of refusal sites building bare text is not built yet' },
  41: { checks: ['inventory'] },
  42: { checks: ['commit-message'] },
  43: { review: 'a guard edited to pass is read in the diff by the coordinator' },
  44: {
    checks: ['census:type-composition'],
    ci: { job: 'unit', tests: ['packages/metakit/test/composition-law.test.ts'] },
  },
  45: { review: 'no generated test yet of demands and variances (W12 item 70)' },
  46: { review: 'no census yet of the functions evidence meets in' },
  47: { checks: ['design-docs', 'census:seams-map'] },
  48: {
    checks: ['agreement'],
    ci: {
      job: 'unit',
      tests: [
        'packages/metakit/test/small-agreement.test.ts',
        'packages/metakit/test/small-agreement-read-forms-evaluators.test.ts',
        'packages/metakit/test/small-agreement-read-forms-provers.test.ts',
        'packages/metakit/test/small-agreement-read-forms-databases.test.ts',
        'packages/metakit/test/small-agreement-equality.test.ts',
        'packages/metakit/test/small-agreement-refusal.test.ts',
        'packages/metakit/test/small-agreement-portability.test.ts',
        'packages/metakit/test/spec-step.test.ts',
        'packages/metakit/test/step-readers-conformance.test.ts',
        'packages/metakit/test/step-readers-loaded.test.ts',
      ],
    },
  },
}

/** How many rules are "review only" today. It may only fall: lower it when one gains a check. */
export const REVIEW_ONLY = 17

/**
 * A test file named like a census (see `censusNamed` in `scripts/test/rules.test.ts`)
 * that the gate does not run, with why. `rules.test.ts` fails a census-named file that
 * is neither a gate check nor listed here, and a listed file that is also a gate check.
 */
export const CI_ONLY = {
  'packages/metakit-drizzle/test/check-conformance.test.ts':
    'seeded SQLite differential, 16 s: CI `unit` is the verdict',
  'packages/metakit/test/check-identity.test.ts':
    'behavioural conformance of a forged check identity, not a scan of the source',
  'packages/metakit/test/check-soundness.test.ts':
    'runs the solver over written cases; a reader conformance, not a scan of the source',
  'packages/metakit/test/aggregates-kernel-conformance.test.ts':
    'runs SQLite and Postgres (PGlite) over seeded rows: too slow for a commit',
  'packages/metakit/test/kernel-asks.test.ts':
    'runs SQLite and Postgres (PGlite): too slow for a commit',
  'packages/metakit/test/kernel-ops.test.ts':
    'behaviour of the operations over awkward values, not a scan of the source',
  'packages/metakit/test/kernel-step4b.test.ts':
    'behaviour of the step-4 meanings in every reader, not a scan of the source',
  'packages/metakit/test/key-kernel.test.ts':
    "behaviour: every reader's row key against evaluation's, not a scan of the source",
  'packages/metakit/test/given-bound.test.ts':
    'one test walks src beside behaviour tests, 7.5 s on CI: whoever next owns the file moves the walk to a file of its own',
  'packages/metakit/test/claim-parts.test.ts':
    'one test walks src beside behaviour tests, 7.5 s on CI: whoever next owns the file moves the walk to a file of its own',
  'packages/metakit/test/wire-ingress.test.ts':
    'one test walks src beside behaviour tests, 7.7 s on CI: whoever next owns the file moves the walk to a file of its own',
  'packages/metakit/test/c6-proof-cache.test.ts':
    'lists the folder of a cache it made, not the source, 0.5 s on CI',
  'packages/metakit/test/lowering-store-core.test.ts':
    'lists the folder of a store it made, not the source, 0.1 s on CI',
  'packages/metakit/test/tooling-cli.test.ts':
    'lists the folder of a store the command line made, not the source, and starts that command as a process',
}
