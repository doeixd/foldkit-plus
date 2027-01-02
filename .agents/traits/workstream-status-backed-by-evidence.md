---
name: workstream-status-backed-by-evidence
subject: Workstream tracking files and stage implementation plans
requirement: Any workstream item or checklist clause marked `Done`, `Closed`,
  `Passed`, or `Verified` must cite concrete verification evidence (such as a
  commit SHA, test/probe file, CI run, or issue number) and must not omit,
  downgrade, or silently drop known open findings, blockers, or deferred gaps.
applicability: Applies only to plan and workstream Markdown files under
  `docs/design/**/*-PLAN.md` and `docs/design/**/workstreams/**/*.md`.
purpose: Prevents premature completion claims and keeps plan state tables
  trustworthy across sessions.
---
Codifies evidence-backed completion and honest status reporting from `AGENTS.md` and `docs/design/metakit-PLAN.md`.