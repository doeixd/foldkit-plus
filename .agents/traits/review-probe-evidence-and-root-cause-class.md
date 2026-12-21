---
name: review-probe-evidence-and-root-cause-class
subject: Design review, reader review, and soundness probe reports
requirement: Review and probe reports must state an explicit verdict (`PASS`,
  `FAIL`, `Adopt`, `Adopt with changes`, or `Rework`), clearly separate executed
  runnable probes from static inspection (never claiming runtime verification
  without executed evidence), and classify each finding by severity and
  underlying structural root-cause class rather than treating systemic design
  flaws as isolated typos.
applicability: Applies only to review and probe documents under `docs/design/**/probes/*.md`.
purpose: Prevents rubber-stamp reviews and ensures findings drive class-level
  fixes rather than whack-a-mole patches.
---
Codifies review and finding-classification rules from `AGENTS.md` and `docs/design/metakit/reviews.md`.