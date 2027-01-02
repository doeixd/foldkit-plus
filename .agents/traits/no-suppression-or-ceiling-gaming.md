---
name: no-suppression-or-ceiling-gaming
subject: Lint/type/trait suppression directives, test skips, allowlists, and
  budget/ceiling configs
requirement: Never silence a failing check or test by adding `@ts-ignore`,
  unmotivated `@ts-expect-error`, `eslint-disable`, `oxlint-disable`, `//
  traits-ignore-file` without confirmed inapplicability,
  `test.skip`/`it.skip`/`describe.skip`, or unattributed
  ceiling/budget/allowlist increases; fix the underlying design or defect
  instead.
applicability: Applies to all source, test, and script files across the
  workspace. Excludes negative type-test files (`*.test-d.ts`) testing
  intentional compile errors and explicitly attributed budget updates tied to
  unavoidable feature growth.
purpose: Prevents reward hacking where agents make CI green by disabling the
  guard instead of fixing the bug.
---
MetaKit plan Rule 43 and AGENTS.md ('A guard is not something to get past').