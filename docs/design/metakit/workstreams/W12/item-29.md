# W12 item 29: Generated values from the Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 29". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. Schema-drawn values are built (`3f8515452` to `9c537fac2`). Not met: `generate.ts` still builds pools by hand, and no sweep was found to fail on a shape drawn zero times. K35 (`#735`) came from this change. Audited by reading at HEAD, nothing run.

(row 124).
- **(a) Probe.** `Arbitrary.schema` over each fixture Schema, each example's state Schema and each domain Schema: which it compiles, and that one seed gives one draw twice. What each of the six generator files draws by hand that a Schema could give.
- **(b) The injections:** each shape of row 78 gains where it applies in a Schema and what it puts there; one function gives a Schema's values with the shapes in, counted.
- **(c) The generators of terms and transitions take their state Schema**; the sweeps run over the fixtures and over every example's Schema.
- **(d) The same function exported from `Conformance`**, and `checkOperation`'s bare `catch` replaced by a report.

*Tier:* ordinary, with judgement for (b)'s table. It adds no answer and no surface but (d)'s, so (a) to (c) may start now, as item 7(a) did. *Done when:* a test hands the function one Schema holding every construct rows 114 to 126 admit and asserts each position drew each shape that applies to it; no generator file holds a pool of values for one fixture's field; every sweep counts its shapes and fails at zero; a mutation that drops an injection is killed by a sweep; the ceilings are re-recorded once, in the commit that moves the sweeps, with the counts before and after and the reason; the corpus of row 103 is rebuilt unchanged; the step "re-record the ceilings" is in the Effect bump's checklist.

*Reviewed* ([kinds](../../reviews.md)): bout and mutations; a design review of (b)'s table.
