---
name: no-option-null-comparison-and-noop-identity
subject: Callers inspecting Effect `Option` values and Foldkit Model update functions
requirement: Never compare an Effect `Option` with `=== null` or `===
  undefined`, optional-chain into it (`?.`), or interpolate it directly into a
  template string; perform Model writes via `modifyFields` in `update` (never
  raw spreads smuggling transitions) and return the original Model reference
  unchanged on a no-op.
applicability: Applies to TypeScript code under `packages/*/src` and `examples/*/src`.
purpose: Prevents silent always-false Option checks (which TypeScript allows)
  and avoids unnecessary re-renders when a Model did not change.
---
AGENTS.md ('Spreading builds; it does not write' and 'Traps that bite everywhere').