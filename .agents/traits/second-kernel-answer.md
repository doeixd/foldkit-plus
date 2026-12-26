---
name: second-kernel-answer
subject: MetaKit modules under `packages/metakit/src` answering settled kernel concepts
requirement: "Import and call the one kernel export for every settled concept
  instead of writing a second copy of its logic: absence & null-write
  (`absenceOf`, `absentWriteOf`, `Absent`, `heldAt`), step stage order
  (`StepOrder`, `WriteOrder`, `runsBefore`), answer domain (`covers`,
  `checkOfType`, `holdsOnlyDeclared`, `copyRead`), logical equality (`same`,
  `refusedForEquality`), and scrubbed printing (`valueScrub.ts`, `valueJson.ts`,
  `redactedMarker.ts`)."
applicability: Applies to `packages/metakit/src` outside the kernel modules
  themselves. Excludes switches over a kernel's own exported list, tests, and
  copies explicitly tied to an open seams issue.
purpose: Prevents reader drift and silent divergence between the reference
  evaluator and secondary readers.
---
Migrated from `jev-pref.json` (`second_kernel_answer`) and MetaKit rules 32 & 47 (`packages/metakit/docs/seams.md`).