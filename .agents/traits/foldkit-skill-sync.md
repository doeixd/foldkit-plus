---
name: foldkit-skill-sync
subject: Changes that rename, remove, or reshape a published API, alter a
  package ownership boundary, or add a package
requirement: Any rename, removal, or shape change to an exported API, ownership
  boundary change, or new package must include the matching update in
  `skills/foldkit-plus` (package table entry in `SKILL.md` and coverage in the
  matching reference file).
applicability: Applies to public API and ownership changes across `packages/*`.
  Excludes internal-only changes or backwards-compatible additions that do not
  change documented ownership boundaries.
purpose: Keeps published Foldkit Plus agent skill guidance synchronized with the
  real API surface.
---
Migrated from `jev-pref.json` (`foldkit_skill_sync`).