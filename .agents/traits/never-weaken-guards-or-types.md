---
name: never-weaken-guards-or-types
subject: Code fixes, type signatures, censuses, and budget/ceiling configurations
requirement: Never make a check pass by raising a budget, ceiling, or census
  count without attribution, widening a type to `any` or `unknown`, adding an
  unsafe cast (`as any`), copying a helper into a second module to dodge a
  census, carrying hidden state on a symbol or mutated foreign object, or
  bolting a second path beside an existing one.
applicability: Applies to all source, test, and script edits across the workspace.
purpose: Treats failing guards as design signals to fix at the root rather than
  obstacles to silence.
---
MetaKit plan Rule 43 and AGENTS.md ('A guard is not something to get past').