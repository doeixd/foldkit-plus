# W12 item 78: The reference is held by something that is not the reference

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 78". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Not started. Decided in [row 294](../../decisions/294.md) A to C and H ([report](../../probes/fable-soundness-trust-2026-12-19.md)); a design review of the row before part (b)'s code.

**The claim.** A wrong answer in the kernel that every reader reads is caught by a check that does not call the kernel, on every input of item 74's scope.

**Why.** Every test of a reader compares it with the reference, so nothing tests the reference but rule 19's examples. Its own defects (`#852`, `#859`, `#870`) were found because another reader held an independent copy and disagreed. Rows 292 and 293 remove those copies. After them a wrong cell in the one table is wrong everywhere, and agreement passes on it.

## The parts

- **(c) The referee, first** (row 294 H). `sameAnswer` (`ops/sameAnswer.ts`), which every agreement harness uses to decide two answers are the same, moves onto the kernel's comparison with the seam map's equality row. It gains two laws over item 74's enumerated values: every value is the same as itself; and two answers it calls the same give the same answer, by it, under every primitive operator. What it does with `0` and `-0` follows a sentence of `semantics.md` with its own test. A mutation that makes it call two different atoms the same turns the laws red.
- **(a) Laws against outside oracles** (row 294 B). Each universal sentence of `semantics.md` that can be said without the evaluator, as a row of item 74's test whose only reader is the reference and whose oracle is Effect or plain JavaScript: a committed state passes `Schema.is`, from every start state the enumerator gives, valid or not; a value the plan can write, written and read back, is that value; a refusal decides before null; each `Opt` function equals the Effect function the document names. The list of sentences and the law each became is kept beside rule 19's test, and a universal sentence with only an example is listed as debt that may not grow.
- **(b) The specification step** (row 294 C), in `packages/metakit/test/spec/`, exported by no entry. It implements the order of evaluation and refusal, null against refusal, reading a held value by its declared form, and a step's stages. It is written from `semantics.md` alone: the builder's brief names the document and forbids opening `ops/eval.ts` and `transition*.ts`. No cache, no laziness, no plan compiled ahead; Effect's `Schema` functions answer every Schema question; each primitive operator's `impl` is borrowed. It is a reader of item 74's rows for absence, read forms, refusal order and the step's stages. Each disagreement is recorded as one of: the reference wrong (an issue, rule 42), the spec wrong, or the document silent (the document is fixed first).
- **(d) The seam map's column for it** (row 294's Seams). *Own copy* by design in those rows, and the map's test checks the spec imports no kernel module the row names.

**Done when** the referee is on the kernel with its laws green and its mutation killed; every universal sentence of `semantics.md` is a law over the enumerators or is listed; the spec step agrees with the reference at item 74's CI scope and once at the nightly scope, with each disagreement it found recorded and closed; a mutation of the reference per stage (skip the start check, swap two write checks, let null decide before a refusal) is killed by the spec's comparison and not only by another reader's; and the map's test fails when the spec imports the kernel.

**Stops and reports** if the stages alone pass about 800 lines (row 294, *Would change it*), or if `semantics.md` cannot answer a case the brief needs: that is a finding under rule 19, not a reason to read the reference.

**Order.** (c) first, before item 74's first slice counts any agreement. (a) with that slice. (b) after rows 288 to 291 land, before item 75 (b) moves a further concept onto a table and before item 76's specialising is built. Beside the soundness lane's open defects, not before them.

*Reviewed* ([kinds](../../reviews.md)): a design review of row 294 by the other model family; a cold reader of (b)'s brief; bout and mutations.

**Seams** (rule 47). The spec is a deliberate second answer to four concepts, kept out of `src` and held apart from the kernel by the map's reverse check; item 74 holds it to the reference on every small input. The referee moves from its own answer onto the kernel's equality. The laws add no reader: their oracle is Effect or JavaScript.
