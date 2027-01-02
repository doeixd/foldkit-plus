---
name: definition-errors-throw-data-errors-typed
subject: Public constructors, builders, and pure runtime functions in MetaKit
  and Foldkit Plus packages
requirement: Programmer errors at definition time throw; runtime data-dependent
  failures return a typed `Result` (when synchronous) or fail an `Effect` (when
  a service is involved); never wrap a pure synchronous function in
  `Effect.sync` merely to make an API appear Effect-native.
applicability: Applies to production source under `packages/*/src`. Excludes
  effectful boundary adapters that genuinely require Effect services or async
  I/O.
purpose: Keeps programmer mistakes loud at construction time and runtime data
  failures explicit and zero-overhead in types.
---
MetaKit plan Rule 11.