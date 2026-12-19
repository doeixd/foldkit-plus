# W12 item 76: One step, many value domains; compiling is specialising

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 76". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Not started. Decided in [row 293](../../decisions/293.md) C and D. A design note first, after W12 item 73's first rows; built after stage 1's gate.

**The claim.** A step's stages (start check, guard, writes in their order, the hold, the result check, the no-op path) are written once, generic over a value domain. Evaluation, residualize and judge, the Abstract checker, the Z3 prover and SQL supply only how their values combine. The compiled step and the loaded bundle are that one step specialised to a machine by MetaKit's partial evaluator, not separate implementations. No reader can skip or reorder a stage, because no reader holds the stages.

## The design note owes

- The domain interface: what a value domain supplies (constants, reads under forms, operators, joins at a branch, refusal), and what the pipeline keeps (stage order, checks, the hold, refusal order).
- Each reader as an instance: what it keeps, what it gives up, where its answer differs today (from item 73's map and item 74's findings), and its cost.
- Specialisation: the compiled step and the loaded bundle as residualize applied to the generic step over a known machine; what the output form is (today's lowered code, a bundle), how its hash is kept, and the bundle and page budgets.
- The size of the rebuild, measured against the seam map's count of copies, its order by reader, and what each step of it breaks.
- *Seams* (rule 47): every seam-map row the pipeline absorbs.

**Done when** the note is written, reviewed by the other model family, and its decision row records the build order.
