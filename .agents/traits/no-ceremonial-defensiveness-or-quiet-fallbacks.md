---
name: no-ceremonial-defensiveness-or-quiet-fallbacks
subject: Defensive checks, fallback defaults, and error handlers in TypeScript source
requirement: Do not add guards for conditions the types already rule out, `??
  undefined` on optional calls, `try`/`catch` blocks that rethrow unchanged, or
  quiet fallbacks (`owner ?? {}`, catching programming errors into silent
  defaults) that hide invalid state instead of failing loudly.
applicability: Applies to production source under `packages/*/src` and
  `examples/*/src`. Excludes deliberate trust-boundary ingress checks on
  `unknown` or hostile JS inputs.
purpose: Eliminates misleading slop and ensures bugs surface cleanly instead of
  silently corrupting downstream state.
---
AGENTS.md De-slop ('Ceremonial defensiveness' and 'Quiet fallbacks').