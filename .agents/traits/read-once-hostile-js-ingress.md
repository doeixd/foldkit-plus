---
name: read-once-hostile-js-ingress
subject: Public readers, option boundaries (`options.foreign`,
  `options.rewritePolicy`), and untrusted wire decoders
requirement: Snapshot and validate untrusted or caller-supplied JS values once
  at ingress using own-data property reads; turn throwing getters into typed
  refusals or decode errors instead of untracked defects, and reject non-plain
  class instances (`Date`, `Set`, `Map`, `Option`) before Effect `Schema.Record`
  coercion.
applicability: Applies to public reader entrypoints and wire decoders under
  `packages/*/src`. Excludes internal helpers consuming an already-snapshotted
  value.
purpose: Prevents TOCTOU bypasses via changing getters, untracked defect crashes
  on hostile objects, prototype/accessor leaks, and silent coercion of class
  instances into plain records.
---
Rule 35 / Row 298. Shared homes: `copyWalk.ts` (`readForeignOption`, `readRewritePolicyOption`, `safeReaderOptions`, `foreignEntry`, `withReading`), `readOnce.ts`, and `artifactWire.ts` (`boundJson` snapshot).