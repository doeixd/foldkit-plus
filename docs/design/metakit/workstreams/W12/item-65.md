# W12 item 65: Mutants of a definition, and what kills them

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 65". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-15, built end-to-end; [row 259](../../decisions/259.md)).** Implemented in `@doeixd/metakit/conformance` across 9 focused reader modules (`mutantKinds.ts`, `mutantExpr.ts`, `mutantTransition.ts`, `mutantMachine.ts`, `mutantEquivalence.ts`, `mutantEquivalenceGoals.ts`, `mutantReport.ts`, `mutantReportFormat.ts`, `mutantCalibrate.ts`): 16 closed structural `MutantKind`s, `MutantBaseline` + `Redacted` scrubbing, strict Rule 24 equivalence proving, and `calibrateLawRuns` over JS & SQL (`13/13` tests, `test/mutants.test-d.ts`, `12/12` mutations killed). Remaining: reader review of the equivalence answer.

**Status (2026-12-11).** Not started. Added from `#750`'s TanStack Oracles comment by row 210 part B ([the review](../../probes/fable-rfc-751-750-2026-12-11.md)). Read: rule 18's mutation specs and compile-passes item A's "`Law.trace` names a planted fault's pass" plant faults in source text; nothing mutates a definition as data.

- *What:* in `@doeixd/metakit/conformance`, a function from a transition (then a machine, an expression) to its named mutants, and a report of each as killed (by which history or proof), equivalent, invalid or survived; a calibration helper that runs a pass law on a mutant's lowering against the original's reference and expects it to fail.
- *Needs:* item 63, item 16, compile-passes item A. *Tier:* ordinary; judgement for the set of mutant kinds.
- *Place in the order:* after item 16; beside W11, which uses it on each build's histories.
- *Done when:* on W5's dialog and the transfer, every mutant is classed and none is unclassed; a history suite with its refusal case removed leaves the dropped-conjunct mutant survived, by name; each of `Law.runs` for JavaScript and SQL fails on at least one mutant of each kind or the kind is recorded as not reaching that law; a mutant the prover shows equivalent is reported equivalent and not survived; a mutation spec for the mutator itself.
- *Reviewed* ([kinds](../../reviews.md)): bout and mutations; a reader review of the equivalence answer (rule 24: an "equivalent" is a `True`).

**Sharpened (2026-12-18, `#844` §7; row 272 F).** The equivalence reader has a second use: asked of a rewrite's input and output it validates that one translation, and its answer is evidence about the pair (row 274), beside `Law.same`'s sampled evidence about the pass. That use is W12 item 70 part (f). It makes the owed reader review a gate for more than mutant classes, and nothing reads an "equivalent" as proof of a translation before that review and row 271's build, since the answer rests on the solver encoding K42 found wrong.

**Sharpened (2026-12-18, `#849` §1; [row 280](../../decisions/280.md) A).** Three kinds join the list (`mutantKinds.ts:14-37` has none of them): an emit duplicated, a write sent to another key, and a guard widened. With `drop-write` over every write they give the RFC's no-op, wrong key, overbroad admission and duplicate emit. Survivors are item 64 (c)'s fifth question. After this item's owed reader review.
