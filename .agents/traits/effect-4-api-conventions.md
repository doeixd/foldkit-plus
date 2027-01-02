---
name: effect-4-api-conventions
subject: Effect 4.2 imports and API usage across TypeScript files
requirement: "Use Effect 4.2 APIs rather than deprecated Effect 3 or pre-release
  idioms: import from `effect/http`, `effect/persistence`, `effect/rpc`,
  `effect/sql` (never `effect/unstable/*`); use `Effect.result` (not
  `Effect.either`), `Effect.callback` (not `Effect.async`), `Schema.Option` (not
  `Schema.OptionFromSelf`); pass arrays to `Schema.Union([...])` and
  `Schema.Literals([...])`; pass a thunk `() => seed` to
  `Stream.scan`/`Stream.mapAccum`; and never pass dual-API `String` helpers
  point-free to `Array.map` (`xs.map(s => String.repeat(s, ...))` instead of
  `xs.map(String.repeat)`)."
applicability: Applies to all TypeScript files across the workspace (Effect 4.2.0).
purpose: Prevents runtime traps (like `initial is not a function` or `Array.map`
  passing index as data-first arg) and obsolete Effect 3/RC imports.
---
Recorded lessons from `docs/agents/traps-effect-4.md`.