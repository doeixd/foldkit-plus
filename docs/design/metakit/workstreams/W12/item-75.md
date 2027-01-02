# W12 item 75: Meaning that cannot be built wrong

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 75". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-23).** Not started: the design is adopted, and nothing is built. Decided in [row 293](../../decisions/293.md) A and B. The first design note (`32acf33d6`) received its Codex other-family review on 2026-12-21 ([`design-review-construction-codex-2026-12-21.md`](../../probes/design-review-construction-codex-2026-12-21.md), verdict *Rework*; H1–H9, M1–M7, L1–L2) and was revised in [`metakit-construction-DESIGN.md`](../../../metakit-construction-DESIGN.md) (`791ef80ca`, 17/18 accepted + H1 partial; `#private` distributed `Checked<S>`, `Transition.Part` admission boundary, `Absence` with `Undeclared`, `WritePlan`/`bindWrite`, `PathRead`, refusal occurrence & claims). The three soundness defects found by the review (`#919`, `#920`, `#921`) landed in Wave 1 (`803b76be5`, `59fc18e7d`). The confirming reviews ended in *Adopt* in [round 7](../../probes/design-review-item75-7-codex-2026-12-21.md) (`4c2245cbb`). What still holds it: [row 296](../../decisions/296.md) (`#904`), then step 5 of the plan's §7, which is this item. Since that review, [row 301](../../decisions/301.md) changed its journal part (§1.6 of the design). Build 1 of [row 305](../../decisions/305.md) is in (`8db2a2cb8`, `cccc9ac0b`): a node, a table and a policy are made by their constructors alone. Its build 2 is not built and changes this item's path part. Look at both again before the build.

**The claim.** For the concepts it covers, a reader has nothing to implement a second time: the bad value does not type-check, and the concept's answer is one table every reader reads.

## The parts

- **(a) Types that make the bad state unrepresentable.** A checked state (branded, made only by the `State` stage's check of row 291) is what every door takes; a write carries the place's absence descriptor (row 288), made only from a Schema, never a `nullable` boolean; a path's read forms are required and derived only from a Schema, or decoded and then checked ([row 305](../../decisions/305.md) C, proposed, says how). Type tests in rule 39's table show each wrong construction is an error on its line; item 69's census finds no other spelling. Built with item 69 step 4, whose records and brands it uses.
- **(b) Concepts as data.** Each settled concept whose answer is a finite map (absence form × operation → outcome; a step's stages and order; refusal order) is one exported table in its kernel module, read by every reader that gives it meaning. Item 73's map names the table as each cell's *consumes*; item 74's small-input test checks each reader's interpretation.

**Done when** (a)'s three types are published with their type tests and no door takes a weaker type, and (b)'s tables are the *consumes* of every cell in their seam-map rows, each held by item 74.

**Seams** (rule 47). (a) touches every door that steps a machine and every writer of a path or a write; the design note lists them from the seam map's columns. (b) changes each reader's cell from its own encoding to *consumes* the table.

## Open question: a pin cannot say whether the definition changed or MetaKit's codec did

Raised 2026-12-22 by the step to codec version 4. A Schema's hash holds the expression of an `Expr.refine` rule and `CODEC_VERSION` beside it, so that one version keeps one meaning. When the codec moves, the hash of such a Schema moves with it, and `History.verify` answers `Drifted` and `Journal.append` refuses with `schema-changed` for a definition nobody touched. A pin is one digest: it holds nothing that tells the two causes apart, so the user is told of a change they did not make. `history-codec-version.test.ts` holds the case.

**Open.** It is decided when this item is started, and no reader guesses until then. Two answers are seen.

1. **A pin says which codec version it was made under, beside its digest.** Where the digests differ and the versions differ too, a reader says that MetaKit's codec moved and that it cannot tell whether the definition changed as well; where only the digests differ, it says that the definition changed. The hash keeps its meaning (part D of [row 312](../../decisions/312.md) stands).
   - *Costs:* the stored form of a pin changes in histories and in journal segments, with their Schemas, their versions and every reader of a pin. A pin written before says no version, so for those the reader still names no cause. The user is told the truth and still has to start a new stream: the answer gives a better message and not a way on.
2. **The codec version leaves the hash of a Schema.** `schemaInterface.ts` writes a rule's expression without `CODEC_VERSION`, so a move of the codec leaves the pin as it was, and the stream goes on.
   - *Costs:* part D of row 312 goes. The version is in the hash because one text can mean another thing under the next codec; without it, each move of the codec has to show that every expression a Schema can hold keeps its text and its meaning, or change the text of the ones that do not. A move that misses one takes a changed rule for the same rule, which is a wrong answer, where today's fault is a refusal. The hash of every Schema with an `Expr.refine` rule moves once more when this is built.

The two can be built together: the second for a move shown to keep the meaning, the first for one that does not.
