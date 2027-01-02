---
name: namespaces-as-modules-not-object-literals
subject: Exported function groups and API namespaces in `packages/*/src`
requirement: Publish a group of functions as a module of named exports (`export
  * as Name from './name.js'`) with its own subpath entry rather than an object
  literal (`export const Name = { ... }`).
applicability: Applies to exported namespaces under `packages/*/src`. Excludes
  runtime lookup tables, schema definitions, and data records.
purpose: Ensures page and Worker bundlers tree-shake unused members instead of
  retaining the entire namespace.
---
MetaKit plan Rule 29 (`pnpm namespaces:check`).