---
name: canonical-encoding-not-json-stringify
subject: Equality checks, deduplication keys, cache keys, and content hashing
  over structured values
requirement: Never use `JSON.stringify` as a structural equality check, Map/Set
  deduplication key, cache key, or hash input over objects whose key order is
  insignificant or values that may hold `-0`, `NaN`, `Infinity`, `Date`, `Set`,
  `Option`, or `BigInt`; use the canonical encoder or kernel equality instead.
applicability: Applies to production source under `packages/*/src`. Excludes
  human-readable logging, diagnostic formatting, and serialization where exact
  JSON syntax is the goal.
purpose: Prevents key-order-sensitive hash/dedup mismatches and crashes on
  non-JSON values.
---
Caught in `keptDistinct.ts` (Row 296 H3) and `historyWire.ts` (History review L4).