---
name: safe-own-property-assignment
subject: Plain object construction or mutation using dynamic or data-derived
  property keys
requirement: When setting properties on a plain object with keys from data,
  schemas, user input, or wire payloads, never assign via `obj[key] = value`
  (which mutates `Object.prototype` when `key === '__proto__'`); define own data
  properties via `Object.defineProperty`, or use a `Map` or
  `Object.create(null)`.
applicability: Applies to TypeScript source under `packages/*/src` and
  `examples/*/src`. Excludes statically known literal property keys and `Map` /
  null-prototype objects.
purpose: Prevents prototype pollution and subtle equality/serialization
  divergence on records carrying an own `'__proto__'` key.
---
Caught in Compile outside review H4 (`loweredRows.ts:127`) and H5 (`loweredBase.ts:261`).