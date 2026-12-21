---
name: derive-types-from-schema-not-duplicates
subject: TypeScript types paired with Effect Schemas and wire codecs
requirement: Derive TypeScript types directly from the Effect Schema (`typeof
  MySchema.Type` / `S['Type']`) rather than writing a duplicate hand-written
  interface beside the Schema, and use `Schema.OptionFromNullOr` (not
  `Schema.Option`) whenever an optional field crosses a JSON wire or storage
  boundary.
applicability: Applies to Schema-backed domain models and codecs under
  `packages/*/src` and `examples/*/src`.
purpose: Eliminates Schema-vs-type drift that breaks inference and prevents raw
  Effect Option objects from leaking into JSON serialization.
---
Recorded lessons from `docs/agents/traps-types.md` and MetaKit rule 7.