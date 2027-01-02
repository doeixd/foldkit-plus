---
name: closed-obligation-algebra
subject: TypeScript modules that construct or transform definitions carrying
  runtime obligations (transitions, machines, paths, writes)
requirement: Obligations must be stored in one unified representation and
  transformed only through a single closed internal module that preserves them
  by construction; never bolt a parallel obligation field beside an optional
  live Schema or reassemble an existing definition with ad-hoc object spread (`{
  ...def, ... }`) outside that module.
applicability: Applies only to TypeScript production source under
  `packages/*/src`. Excludes tests, Markdown documentation (`*.md`), and the
  single blessed construction/transform module that owns the invariant.
purpose: Prevents transforms (`lift`, `each`, `insideState`, `withStateSchema`,
  `assemble`) from silently dropping recorded admission, ownership, or
  write-target invariants when live Schemas are absent.
---
Row 298 / W12 item 80 (a). Example defect: `Transition.assemble({ ...t, when })` in `insideState` wiped loaded `accepts`/`keeps` restored by `Transition.lift`, and public `Transition.assemble` skipped `writeTargetsProblem`.