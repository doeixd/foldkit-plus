---
name: no-unsafe-casts-or-type-widening
subject: Type assertions (`as any`, `as unknown as T`) and widened
  `any`/`unknown` annotations in TypeScript
requirement: Do not use `as any`, double casts (`as unknown as T`), or widen
  parameters/returns to `any` or `unknown` to silence a TypeScript error; narrow
  with type guards, Schema decoding, or proper generic constraints, and document
  any unavoidable boundary cast with a concise `// cast:` explanation of the
  runtime invariant that makes it sound.
applicability: Applies to all TypeScript source and test files across the workspace.
purpose: Prevents type-level reward hacking that erases compile-time guarantees
  and hides real type mismatches.
---
MetaKit plan Rules 16 and 43, `AGENTS.md`, and `docs/agents/traps-types.md`.