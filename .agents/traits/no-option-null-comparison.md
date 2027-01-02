---
name: no-option-null-comparison
subject: TypeScript code inspecting Effect `Option` values
requirement: Never compare an Effect `Option` directly with `=== null`, `!==
  null`, `=== undefined`, or `!== undefined`, optional-chain into it (`?.`), or
  interpolate it into a template string; inspect it with `Option.isSome`,
  `Option.isNone`, `Option.match`, or `Option.getOrElse`.
applicability: Applies to all TypeScript files under `packages/*` and `examples/*`.
purpose: Prevents silent always-false/always-true bugs that TypeScript allows
  because `Option` is an object.
---
AGENTS.md ('Traps that bite everywhere').