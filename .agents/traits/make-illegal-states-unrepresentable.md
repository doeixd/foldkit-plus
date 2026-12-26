---
name: make-illegal-states-unrepresentable
subject: Domain models, state types, and internal carrier representations in TypeScript
requirement: Represent mutually exclusive states and invariants with closed
  discriminated unions (each variant carrying only its valid fields) or
  validated/sealed domain types rather than bags of parallel optional fields,
  correlated boolean flags (`isLoaded`, `hasError`, `value?`), or raw `unknown`
  values re-checked deep inside logic.
applicability: Applies only to TypeScript type and module designs under
  `packages/*/src` and `examples/*/src`. Excludes Markdown documentation
  (`*.md`) and wire-format DTOs at the serialization boundary before decoding.
purpose: Eliminates entire classes of impossible-state and forgotten-check bugs
  by construction at compile time.
---
AGENTS.md ('Correct by construction before checked') and Row 293 / Row 298.