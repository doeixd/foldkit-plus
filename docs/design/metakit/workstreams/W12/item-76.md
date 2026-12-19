# W12 item 76: One step, many value domains; compiling is specialising

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 76". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Not started. Decided in [row 293](../../decisions/293.md) C and D. A design note first, after W12 item 73's first rows; built after stage 1's gate. *2026-12-19, [row 294](../../decisions/294.md) E and I:* the note is due now and owes two more things, below; its specialising half may be built before the gate on the note's evidence.

**The claim.** A step's stages (start check, guard, writes in their order, the hold, the result check, the no-op path) are written once, generic over a value domain. Evaluation, residualize and judge, the Abstract checker, the Z3 prover and SQL supply only how their values combine. The compiled step and the loaded bundle are that one step specialised to a machine by MetaKit's partial evaluator, not separate implementations. No reader can skip or reorder a stage, because no reader holds the stages.

## The design note owes

- The domain interface: what a value domain supplies (constants, reads under forms, operators, joins at a branch, refusal), and what the pipeline keeps (stage order, checks, the hold, refusal order).
- Each reader as an instance: what it keeps, what it gives up, where its answer differs today (from item 73's map and item 74's findings), and its cost.
- Specialisation: the compiled step and the loaded bundle as residualize applied to the generic step over a known machine; what the output form is (today's lowered code, a bundle), how its hash is kept, and the bundle and page budgets.
- The size of the rebuild, measured against the seam map's count of copies, its order by reader, and what each step of it breaks.
- *Seams* (rule 47): every seam-map row the pipeline absorbs.
- The argument for every term, and where it fails ([row 294](../../decisions/294.md) E; added 2026-12-19). Each value domain's operations stated as laws against the concrete domain (an interval contains every value it stands for; a solver term has a case for every outcome, row 271), so that agreement on every term follows from agreement on every operation by induction on the term. The note writes the induction, lists the positions where it does not pass (row 273's demands and variances), and names the per-operation laws item 74 then checks.
- The two halves and their order (row 294 I). The note is due now: item 73's first rows are in. Compiling and loading as specialising the reference may be built before the gate if the note shows the specialised step keeps today's lowered form inside the page and bundle budgets, and only after [item 78](./item-78.md) (b) covers the step's stages. The other readers as value domains stay after the gate. Row 290's fix for `#880` is the smallest that makes the loaded step refuse what the reference refuses, written to be deleted by the first half.

*Note in, 2026-12-19:* [`metakit-step-pipeline-DESIGN.md`](../../../metakit-step-pipeline-DESIGN.md) (`c9169d914`). Its other-family review is owed and blocked on quota (Codex until 2026-12-22; Gemini out of credit); its first half is not built before that review. It found four stage copies the seam map missed (`#906`).

**Done when** the note is written, reviewed by the other model family, and its decision row records the build order.
