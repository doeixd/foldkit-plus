---
name: no-sleep-or-settimeout-in-async-tests
subject: Asynchronous, concurrent, and timing-sensitive tests
requirement: Wait on explicit settles, latches, deferreds, or settled
  `TestClock` advances rather than `setTimeout(0)` or arbitrary wall-clock
  sleeps to wait for forked fibers or async state transitions, and verify
  negative assertions only after the work under test has actually settled.
applicability: Applies to test files under `packages/*/test` and
  `examples/*/test`. Excludes real-clock debounce/timeout tests whose explicit
  subject is wall-clock elapsed time.
purpose: Eliminates flaky tests and false-green negative assertions that check
  state before a forked fiber runs.
---
Recorded lessons from `docs/agents/traps-tests-general.md` and `docs/agents/traps-async.md`.