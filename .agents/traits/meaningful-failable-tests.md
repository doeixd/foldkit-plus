---
name: meaningful-failable-tests
subject: Unit, browser, and conformance test suites (`*.test.ts`, `*.browser.test.ts`)
requirement: "Every test must assert real observable behavior that fails if the
  code under test is broken: never use `test.skip`/`it.skip`/`describe.skip` to
  hide failures, never wrap assertions in swallowing `try`/`catch` blocks, never
  write tautological assertions (`toBeDefined()` on always-defined values,
  `expect(true).toBe(true)`), never weaken assertions to pass, never test only
  mocks, and table-drive near-identical copy-paste cases."
applicability: Applies to test files under `packages/*/test` and `examples/*/test`.
purpose: Prevents test reward hacking and ensures tests genuinely guard behavior
  and kill mutations.
---
AGENTS.md Tests and De-slop ('Copy-paste tests', 'Tests that pass for the wrong reason').
