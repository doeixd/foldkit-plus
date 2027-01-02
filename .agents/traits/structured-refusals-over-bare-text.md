---
name: structured-refusals-over-bare-text
subject: Refusals, diagnostics, and lowering errors constructed in
  `packages/metakit/src`
requirement: Construct refusals and diagnostics as typed values carrying
  structured required fields (place, check or operator, reason, and fix) rather
  than encoding those facts only in bare error message text.
applicability: Applies only to TypeScript refusal and diagnostic construction in `packages/metakit/src`. Excludes Markdown documentation (`*.md`).
purpose: Makes refusals inspectable, testable, and uniformly projectable across
  reference, compiled, loaded, SQL, and prover readers.
---
MetaKit plan Rules 6 and 40.