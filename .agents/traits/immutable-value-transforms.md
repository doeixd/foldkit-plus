---
name: immutable-value-transforms
subject: Pure functions, readers, step engines, and transformations operating on
  caller-owned values
requirement: Do not mutate caller-owned objects, arrays, maps, or sets in place,
  and never attach hidden symbol or non-enumerable properties onto objects the
  module does not own; return fresh values or keep mutable accumulators strictly
  local to the call.
applicability: Applies to production source under `packages/*/src` and
  `examples/*/src`. Excludes explicit mutable builders/stores whose documented
  contract is in-place mutation.
purpose: Prevents aliasing bugs, spooky action at a distance across readers, and
  hidden-state violations (MetaKit rule 9 / rule 43).
---
AGENTS.md ('Functional' and 'A guard is not something to get past') and Row 296 (`FieldHoldKey`).