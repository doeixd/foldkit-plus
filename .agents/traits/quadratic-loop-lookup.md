---
name: quadratic-loop-lookup
subject: Loops and iteration callbacks processing variable-size collections
requirement: "Avoid O(n^2) passes inside loops or collection callbacks: do not
  call `indexOf`, `includes`, `find`, `findIndex`, `some`, or `filter` on an
  array growing with the input collection, or repeatedly copy/spread a growing
  accumulator array per iteration; index with a `Map` or `Set` instead."
applicability: Applies where both the outer loop and inner lookup/copy grow with
  input size. Excludes fixed small literal lists, `Map`/`Set` lookups, and
  constant-bounded loops.
purpose: Keeps collection passes linear and avoids accidental performance cliffs
  on large inputs.
---
Migrated from `jev-pref.json` (`quadratic_loop_lookup`).