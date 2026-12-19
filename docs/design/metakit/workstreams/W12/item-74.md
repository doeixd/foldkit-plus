# W12 item 74: Agreement on every small input

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 74". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Not started. Decided in [row 292](../../decisions/292.md) C; amends rule 24.

**The claim.** Within a stated small scope, every reader in a row of the seam map (item 73) gives the reference's answer, or a refusal its cell names, on every input: not on a sample. A defect inside the scope cannot survive CI.

**Why.** Rule 24's generated tests sample adversarial values, and a corner they do not draw survives. The day's defects lived in small cases: one optional field, one null, one step that changes nothing. Row 274 H holds the sampled law back from being the default until an exhaustive establishing method exists; this is that method for what it covers.

## The parts

- **(a) The enumerators.** Every Schema up to a small size: each field kind, each absence form (`optionalKey`, `optional`, `NullOr`, `UndefinedOr`, `Option`, and their pairs), nesting to two levels, one union, one list, one record. Every value each Schema admits up to a small size, with rule 24's adversarial atoms (null, NaN, `-0`, a NUL, the safe-range ends) and the shapes row 292 names (an undeclared key, an Effect `Option` where none is declared), the out-of-domain ones asserted refused or excluded by `covers`. Every term up to a small depth over those values. For steps: every write of a small machine, from every start state the enumerator gives, valid and not. Values come from the Schema (`Conformance.valuesForSchema`, W12 item 29), not from hand-written lists.
- **(b) The comparison.** Each reader of the row answers each case; its answer must equal the reference's (evaluation; `Transition.step`), or be a refusal by the name its seam-map cell gives. A disagreement prints the smallest case (the enumerator's order is by size).
- **(c) Two scopes.** A CI scope that runs in seconds and a nightly scope one size larger; both are recorded with the result, and the result says *complete within scope* (row 276 A's conditions), never a bare pass.
- **(d) First slice:** absence and the step's stages, over the reference step, the compiled step, the loaded bundle, both provers and SQLite. It lands after rows 288, 289 and 291 and before row 290 and item 67 phase 4, so those builds are measured by it; its first run is expected to find `#880`'s cases.
- **(e) Then each further seam-map row** as it is added.
- **(f) The scope is calibrated against the record** ([row 294](../../decisions/294.md) D; added 2026-12-19). Each soundness defect from `#788` on is listed with the size of its smallest witness in the enumerators' terms; one the nightly scope does not contain is listed with why, and that list is what the documents say the bound misses. A new defect is sized when its shape is added (rule 42).
- **(g) What compares, and what else is compared** (row 294 B, C and H; [item 78](./item-78.md)). The comparison's referee is `sameAnswer` once item 78 (c) has moved it onto the kernel and given it its laws; no agreement is counted before that. Item 78's laws are rows of this test whose only reader is the reference, and its specification step is one more reader of the rows it covers. Within (d), the cells the seam map lists as copies come first: the compiled step, the loaded bundle, the Z3 prover.

**Done when** every row of the seam map has its bounded-exhaustive test green in CI at the CI scope, each with a mutation per reader (break the reader's use of the kernel) that turns it red, and the nightly scope has run green once.

**Seams** (rule 47). The enumerators are a second reading of each Schema; they draw through `valuesForSchema`, so a Schema the enumerator misreads is a defect in item 29's reader, not a second copy. The scope's sizes are the only knobs, and a change to them is recorded with the result.
