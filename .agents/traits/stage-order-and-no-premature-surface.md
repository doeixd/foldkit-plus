---
name: stage-order-and-no-premature-surface
subject: Public package exports, package READMEs, and agent skill references
requirement: Do not add, export, or document public API surface for a later
  project stage while an earlier stage's gate remains open
  (`docs/direction.md`), and do not document unimplemented, removed, or
  aspirational APIs as shipped behavior.
applicability: Applies to public package entrypoints (`packages/*/src/index.ts`
  and exported subpath entrypoints), `packages/*/README.md`, and
  `skills/**/*.md`. Excludes design docs and plan files explicitly describing
  future stages.
purpose: Enforces the staged architecture order and prevents misleading
  documentation or premature public commitments.
---
Codifies stage order from `docs/direction.md` and `AGENTS.md`.