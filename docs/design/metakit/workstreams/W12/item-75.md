# W12 item 75: Meaning that cannot be built wrong

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 75". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Not started. Decided in [row 293](../../decisions/293.md) A and B; a design review before code. The design note is in: [`metakit-construction-DESIGN.md`](../../../metakit-construction-DESIGN.md) (`32acf33d6`). Its other-family review is owed and blocked on quota (Codex until 2026-12-22; Gemini out of credit on 2026-12-19); the prompt is kept, and nothing of it is built before the review, which (a)'s order behind item 69 step 4 allows.

**The claim.** For the concepts it covers, a reader has nothing to implement a second time: the bad value does not type-check, and the concept's answer is one table every reader reads.

## The parts

- **(a) Types that make the bad state unrepresentable.** A checked state (branded, made only by the `State` stage's check of row 291) is what every door takes; a write carries the place's absence descriptor (row 288), made only from a Schema, never a `nullable` boolean; a path's read forms are required and derived only from a Schema, or decoded and then checked. Type tests in rule 39's table show each wrong construction is an error on its line; item 69's census finds no other spelling. Built with item 69 step 4, whose records and brands it uses.
- **(b) Concepts as data.** Each settled concept whose answer is a finite map (absence form × operation → outcome; a step's stages and order; refusal order) is one exported table in its kernel module, read by every reader that gives it meaning. Item 73's map names the table as each cell's *consumes*; item 74's small-input test checks each reader's interpretation.

**Done when** (a)'s three types are published with their type tests and no door takes a weaker type, and (b)'s tables are the *consumes* of every cell in their seam-map rows, each held by item 74.

**Seams** (rule 47). (a) touches every door that steps a machine and every writer of a path or a write; the design note lists them from the seam map's columns. (b) changes each reader's cell from its own encoding to *consumes* the table.
