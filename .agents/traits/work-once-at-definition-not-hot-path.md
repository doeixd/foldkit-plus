---
name: work-once-at-definition-not-hot-path
subject: Schema/plan derivation, view rendering, and event-listener setup in
  runtime code
requirement: Perform Schema/AST analysis and plan derivation once at definition
  time (or memoize by input identity) rather than per call, per row, or per
  render; attach interaction-scoped listeners only during the interaction rather
  than for the component's entire lifetime.
applicability: Applies to runtime evaluators, step engines, kept views, and UI
  components under `packages/*/src` and `examples/*/src`.
purpose: Keeps hot paths fast and avoids repeated O(n) derivation or listener leaks.
---
AGENTS.md Performance and De-slop ('Bad performance').