---
name: review-probe-evidence-and-root-cause-class
subject: Design review, reader review, and soundness probe reports
requirement: In review and probe reports, every finding must include a severity
  and underlying structural root-cause class rather than treating systemic
  design flaws as isolated typos; runtime verification must never be claimed
  without executed probe evidence separated from static inspection; and when the
  document header or summary section is present in the excerpt, it must state an
  explicit verdict (`PASS`, `FAIL`, `Adopt`, `Adopt with changes`, or `Rework`).
  Do not flag a continuation excerpt solely because the verdict appears earlier
  in the file.
applicability: Applies only to review and probe documents under `docs/design/**/probes/*.md`.
purpose: Prevents rubber-stamp reviews and ensures findings drive class-level
  fixes rather than whack-a-mole patches.
---
Codifies review and finding-classification rules from `AGENTS.md` and `docs/design/metakit/reviews.md`.