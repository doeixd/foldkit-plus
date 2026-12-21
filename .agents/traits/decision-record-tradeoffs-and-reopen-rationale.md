---
name: decision-record-tradeoffs-and-reopen-rationale
subject: Architectural and design decision records
requirement: Decision records must state what was decided, which concrete
  alternatives were rejected and why, which guarantees are preserved or traded,
  and—when revising or reopening an earlier decision—what new evidence or
  superior design exposed a flaw in the prior decision rather than merely
  restating previously rejected options.
applicability: Applies only to decision record files under
  `docs/design/**/decisions/*.md` (excluding index/README tables).
purpose: Keeps design history honest, prevents circular relitigation, and
  ensures guarantees are never dropped silently when a design evolves.
---
Codifies decision discipline from `AGENTS.md` and `docs/design/metakit-PLAN.md` §9.1.