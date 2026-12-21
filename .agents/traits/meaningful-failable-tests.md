---
name: meaningful-failable-tests
subject: Unit, browser, and conformance test suites (`*.test.ts`, `*.browser.test.ts`)
requirement: "Every test must assert real observable behavior that fails if the
  code under test is broken: never write tautological assertions
  (`toBeDefined()` on always-defined values), weaken assertions to pass, test
  only mocks, or duplicate near-identical cases that belong in a data table."
applicability: Applies to test files under `packages/*/test` and `examples/*/test`.
purpose: Ensures tests genuinely guard behavior and kill mutations rather than
  giving false confidence.
---
AGENTS.md Tests and De-slop ('Copy-paste tests', 'Tests that pass for the wrong reason').