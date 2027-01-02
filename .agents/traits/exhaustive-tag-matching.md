---
name: exhaustive-tag-matching
subject: Branching on `_tag` discriminated unions in TypeScript source and tests
requirement: Branch on `_tag` discriminated unions exhaustively using the
  union's `match` helper, Effect `Match.valueTags`/`Match.tagsExhaustive`, or an
  exhaustive `switch` without a catch-all `default`; never use ad-hoc `if`
  chains or ternaries over `_tag`, never construct tagged variants via raw `{
  _tag }` object literals outside test fixtures, and never use Effect `Match` on
  plain booleans.
applicability: "Applies to TypeScript files under `packages/*/src` and
  `examples/*/src`. Excludes intentional open-tag boundaries annotated with `//
  tag-check: open` and plain value ternaries."
purpose: Ensures the TypeScript compiler catches missing cases whenever a union
  variant is added.
---
AGENTS.md De-slop ('Tag branching the checker cannot see') and `pnpm tags:check`.