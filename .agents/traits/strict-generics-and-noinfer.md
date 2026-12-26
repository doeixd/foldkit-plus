---
name: strict-generics-and-noinfer
subject: Published generic TypeScript APIs and tests/examples consuming them
requirement: Export a single 'any' alias for public generic types and accept
  that alias in consumers (never a generic spelled with defaults); wrap inputs
  checked against already-inferred types in `NoInfer`; avoid accidental `any`
  from `Parameters<>` on intersections or circular conditionals; and avoid type
  casts in tests and examples.
applicability: Applies to exported generic signatures in `packages/*/src` and
  call sites in `packages/*/test` and `examples/*/src`.
purpose: Keeps call-site inference annotation-free and lands type errors
  directly on the line of the mistake.
---
MetaKit plan Rules 16 and 39, `AGENTS.md`, and `docs/agents/traps-types.md`.