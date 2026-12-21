---
name: no-downstream-compensation
subject: Code in downstream readers, operators, test referees, or callers
  handling a semantic mismatch or representation leak
requirement: Fix a misplaced representation or validation boundary at the
  boundary itself rather than adding downstream compensations (such as a referee
  form-matching exception, runtime-shape unwrapping inside an expression
  operator, or a local restoration patch inside one caller).
applicability: Applies to production source under `packages/*/src` and shared
  conformance referees in `packages/*/test/support`.
purpose: Keeps one authoritative boundary so sibling readers and callers cannot
  drift or re-introduce soundness cracks.
---
Row 298 / Row 296. Examples of forbidden compensations: `oneForm` in `sameAnswer`, `readHeld` inside `ops/recGet.ts` / `ops/arrOps.ts` / `ops/arrAt.ts`, or duplicating check restoration across individual machine transforms.