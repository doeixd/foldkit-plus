---
name: model-updates-use-modify-fields-and-noop-identity
subject: Foldkit Model update functions and state transitions
requirement: Perform Model writes via `modifyFields` inside `update` (never raw
  `{ ...model, ... }` spreads smuggling transitions) and return the exact
  original Model reference unchanged on a no-op.
applicability: Applies to Foldkit `update` functions and Model transitions under
  `packages/*/src` and `examples/*/src`. Excludes ordinary initial construction.
purpose: Preserves Foldkit's reference-identity render optimization
  (`toBe(model)` on no-ops) and transition invariants.
---
AGENTS.md ('Spreading builds; it does not write' and 'A no-op returns the Model it was given').