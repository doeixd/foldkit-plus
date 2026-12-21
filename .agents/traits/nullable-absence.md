---
name: nullable-absence
subject: Exported function signatures, Message payloads, and Model fields
  representing optional or absent values
requirement: Represent values that may be absent with Effect `Option` rather
  than `T | null`, `T | undefined`, `Schema.NullOr`, or `Schema.UndefinedOr` in
  exported APIs, Message payloads, and Model fields.
applicability: Applies to `packages/*/src` and `examples/*/src`. Excludes
  boundaries that natively speak `null` (MetaKit expression value-level `null`,
  JSON/SQL columns, DOM/foreign APIs, `Schema.OptionFromNullOr` storage fields),
  optional config properties (`?:`), and callbacks returning `undefined` to emit
  nothing.
purpose: Maintains consistent Effect-idiomatic absence handling without
  ambiguous null/undefined states.
---
Migrated from `jev-pref.json` (`nullable_absence`) and MetaKit rule 12.