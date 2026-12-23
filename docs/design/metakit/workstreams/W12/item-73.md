# W12 item 73: The seam map

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 73". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-23).** Built, verification owed. `packages/metakit/docs/seams.md` holds eleven rows with a column for each reader (the last two are which index signature a key falls under, `e4b15cb6c`, and whether two Schemas admit the same values, `b702536ad`), `test/seams-map.test.ts` checks it (mutations in `seams-map.mutations.ts`) and the four missing readers are held (`bb2852284`, `d843bfc7b`, `8b748ad6a`, `ec9ded6c6`). Left: a finished green CI run; 16 cells say *own copy*, which is item 79.

**Background (2026-12-19).** Decided in [row 292](../../decisions/292.md) A and D.

**The claim.** For every settled concept, anyone can look up which readers give it meaning and how each one stays the same as the kernel: it imports the kernel's answer, refuses by name, or holds a listed copy that is debt with an issue. No reader gives a concept meaning without appearing in the table.

**Why.** On 2026-12-19 the worst defects were one meaning implemented twice and drifting apart (`#792`, `#870`, `#875`, `#880`). Rule 32's ratchets covered few concepts, and four readers that answer what a value or a step is (the compiled step, the loaded bundle, the artifact decoder, the history codec) were not in the answering-readers table, so no rule held them.

## The parts

- **(a) The table**, `packages/metakit/docs/seams.md`. Rows: absence and the hold of a written null; a value's read forms; equality and canonical form; the domain of an answer (`covers`); a step's stages and their order, start and result checks included; refusal and its order; numeric and text portability; key identity; redaction and printing. Columns: the reference step and evaluation; the compiled step; the loaded bundle; residualize; judge; the Abstract checker; the Z3 prover; SQLite; Postgres; Drizzle; the artifact decoder; the history codec; the printers. Each cell is *consumes* (the kernel export, by name), *refuses* (the refusal's name), *own copy* (debt: the module, and the issue that moves it onto the kernel), or *does not meet* (one line why). First the rows rows 288 to 291 touch (absence, the step's stages, the domain), then the rest.
- **(b) The table is checked.** A test reads `seams.md`: each *consumes* cell's reader module imports the named export (through the import graph, not text); each *own copy* names an open issue; each row's rule 32 ratchet finds no answer in `src` the row does not list. A mutation that removes a reader's import of its kernel export, or plants a second answer, turns it red.
- **(c) The missing readers join the answering-readers table** (row 292 D): the compiled step, the loaded bundle, the artifact decoder and the history codec, each with its generated test (rule 24) or a refusal (rule 33).
- **(d) A new reader is a new column** with every cell filled when it merges.

**Done when** every concept the plan has settled is a row, every reader that gives one meaning is a column, the test of (b) is green in CI with its mutations killed, and (c)'s four readers are held.

**Order.** (a)'s first rows and (c) now, in the soundness lane beside rows 288 to 291, before row 290 and item 67 phase 4. The rest of (a) after.

**Seams** (rule 47). This item is the map itself; its own seam is the import graph, which (b) reads instead of searching text.
