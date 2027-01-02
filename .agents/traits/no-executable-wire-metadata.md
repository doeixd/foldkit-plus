---
name: no-executable-wire-metadata
subject: Wire codecs, artifact schemas, bundle formats, and serialized node descriptors
requirement: Wire formats and serialized artifacts must carry pure data claims
  only and must never serialize executable hold plans, storage-conversion
  scripts, or unvalidated runtime transform descriptors.
applicability: Applies only to TypeScript wire/artifact/bundle/history codecs under `packages/*/src`. Excludes Markdown documentation (`*.md`).
purpose: Eliminates wire-forgery attack surfaces where crafted descriptors
  mutate runtime evaluation or leak internal sentinels across trust boundaries.
---
Row 298 / Row 296 Step 4. Forged `HoldPlanDescriptor` on `rec.make` turned `Schema.Int` into `Option.some` and leaked `Symbol(metakit/Absent)`.