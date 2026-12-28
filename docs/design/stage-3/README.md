# Stage 3 package audit records

Every package in [`../stage-3-PLAN.md`](../stage-3-PLAN.md) gets one audit record, `docs/design/stage-3/<package>.md`, from the day it is triaged in S0. The record is what a maintainer reads to audit a redesign without reconstructing it from the diff: what the redesign was meant to improve and what it achieved, what was decided and why, what changed, how it was verified, what the reviewers found and what happened to each finding. The design note is the design; the audit record is the trail around it, and it links the design note rather than copying it.

The coordinator creates the record at triage. The author updates it through S2–S6; the coordinator checks it before a package status moves in the inventory (`../stage-3-INVENTORY.md`) and before stage 3 closes. The inventory links the record, and the record links the decision rows, review reports, slice and commits.

## Template

Copy this shape under the package's name.

```markdown
# <package> — stage 3 audit record

**Status:** Not assessed | Triaged | Design drafting | Design review owed | Design accepted | Built | Hardened | Published | Retired
**Classification:** confirm | redesign | merge/thin | retire | defer — with the reason
**Owner / slice:** <name, or none yet>
**Audit summary:** a short paragraph: what the package is for, what was wrong or limiting in its old design, what the new design is, the largest improvement it makes and the largest breaking change, and what an auditor should look at first.

## Pointers

- Design note: `docs/design/...` (state: draft / accepted)
- Decision rows: `row N`, `row N`, … (and any open ones)
- Inventory: `docs/design/stage-3-INVENTORY.md#<package>`
- Design review report: `docs/design/metakit/probes/...`
- Other review reports: …
- Slice and commits: …

## Improvement targets

The rebase is the improvement pass: a package that only runs on MetaKit as before has not met stage 3. Each target states the old limitation or baseline, what the redesign will make better, and how it is measured or tested. Every target ends **achieved** with evidence, or **dropped** with a recorded decision and reason; a package cannot move to Built or Hardened with a target still open.

| Dimension | Old limitation / baseline | Target | Achieved / evidence (or dropped, with decision) |
| --- | --- | --- | --- |
| Capability / features | … | … | … |
| Elegance (concepts, special cases removed) | … | … | … |
| Seamlessness and DX (ceremony, call sites, workarounds, annotations) | … | … | … |
| Types and errors (inference, mistake at the line, messages) | … | … | … |
| Composition and integration (MetaKit, MetaKit UI, Effect, sibling packages) | … | … | … |
| Hardening and security (issues/traps, boundary, authorization, bounds) | … | … | … |
| Cost (page/bundle before and after, work per call) | … | … | … |
| Documentation and skill (claims tested, cold reader/build) | … | … | … |

Parity on a dimension is recorded there with the reason it is the right limit. Where a package is marked **confirm**, this table is the evidence that the existing design is already the best answer, or it becomes a redesign target.

## Decisions

Every decision worth auditing is here and in the decision register as a numbered row of the MetaKit plan's register (§9.1), or is listed under "Local decisions" with the reason it did not need a row. A row states the question, the decision, alternatives rejected and why, the evidence, and what would change it; an open row says what is blocked on it.

| Row | Question | Decision | Alternatives rejected | Evidence | What would change it |
| --- | --- | --- | --- | --- | --- |
| [N](../../metakit/decisions/N.md) | … | … | … | … | … |

**Local decisions** (reversible within the design, still recorded so an auditor sees them):

| Choice | Reason | Where in the design |
| --- | --- | --- |
| … | … | … |

## What changed (the audit checklist)

- **Public surface:** entries and exports added, renamed or removed, with old-to-new names; what a caller must change.
- **Behaviour and semantics:** old behaviour vs new; what became an error, refused or proved; any change a user will notice.
- **Capability and DX/type improvements:** the new capability, simpler idiom, smaller call site, better inference or clearer error that replaces the old one, with the example that shows it.
- **Stored formats and migrations:** contracts, storage versions, journal/history formats, migration path and compatibility.
- **Deleted, thinned or retired:** files, modules, exports and packages that left, and what replaced them.
- **MetaKit / MetaKit UI integration:** the short map of what became MetaKit expressions, machines, policies, roots, views, effects or storage contracts (the detail is in the design note).
- **Cost:** page/bundle budget before and after, with the use fixture and modules named; what left a page.
- **Compatibility and cutover:** coexistence class, slice migration, deprecation/release-note mapping.

## Implementation map

The slice that moved this package and the commit range or commits that made up the work; the main files by area (not an exhaustive diff listing). Any change made during implementation that departed from the accepted design is under "Deviations" below.

## Verification evidence

- Tests and mutation specs (names, killed/total), including generated agreement tests and any row/ceiling changes.
- Browser tests for focus, layout or pointer claims; type tests and the inference/error/cost evidence.
- Security checks: Schema boundary, capability/authorization checks, cache keys, redaction.
- Page budget and the use fixture's module list.
- Improvement targets measured or evidenced, linked from the table above.
- Cold reader / cold build results where the documents are the onboarding.
- Each done-when clause of the design note, checked off with the evidence that satisfies it.

## Review log

Every review kind the package needs, with date, commit, reviewer family and verdict; every High and Medium finding with its fate (fixed and confirmed by a fresh run, or recorded with the reason it stands). A review that found a High names its confirming run.

| Kind | Date | Commit | Reviewer family | Verdict / findings | Fate |
| --- | --- | --- | --- | --- | --- |
| design | … | … | … | 0H/2M/1L | … |
| reader / types / security / Jev / cold reader / cold build | … | … | … | … | … |

## Deviations from the accepted design

Each departure from the accepted design note, who approved it, the decision row or reason, and what changed in the note or record. If none: "None."

## Open questions, risks and follow-ups

What an auditor should still watch, with the issue or row that tracks it. Empty only when the package is fully closed.
```

## When decisions need a row

A decision gets a numbered row in the MetaKit plan's decision register before code relies on it when it shapes a published API, a guarantee, a representation, a stored or wire format, a performance promise, a package boundary or dependency, a deleted or retired capability, an improvement target dropped, or a compatibility break. Smaller reversible choices are still written under "Local decisions" with their reason, so nothing an auditor might question is only in a commit message. A row follows §9.1 of the MetaKit plan: recorded open first, researched and decided with evidence, and reviewed before code where the rule requires it.
