---
name: recheck-invariants-after-await
subject: Async functions, Effect fibers, subscriptions, and fire-and-forget
  tasks in TypeScript
requirement: After every `await` or async suspension point, re-verify mutable
  state and preconditions that could have changed while suspended; register
  subscriptions or listeners before triggering actions that emit events; and
  attach error/defect handling to fire-and-forget fibers or promises so failures
  never vanish unhandled.
applicability: Applies to async and concurrent TypeScript code under
  `packages/*/src` and `examples/*/src`.
purpose: Prevents race conditions, stale pre-await state decisions, missed early
  events, and silent background failures.
---
Recorded lessons from `docs/agents/traps-async.md`.