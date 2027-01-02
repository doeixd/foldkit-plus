---
name: typed-references-over-magic-strings
subject: Public TypeScript APIs and callers referring to defined phases,
  messages, fields, transitions, or operations
requirement: Name a defined thing by string only at its definition site, on the
  wire, or in human-readable reports; everywhere else accept and pass the typed
  reference value returned by its definition rather than a magic string or
  `keyof` string union.
applicability: Applies to public API signatures and callers under
  `packages/*/src` and `examples/*/src`. Excludes definition constructors, wire
  codecs, and diagnostic formatting.
purpose: Preserves call-site type inference, completion, safe renaming, and
  localized type errors without casts.
---
MetaKit plan Rule 22 (`phase.Closed`, `msg.Increment`, `model.qty`, transition/operation values rather than `'Closed'` or `'Increment'`).