# W12 item 9: A composed lowering pipeline with provenance, and support reports

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 9". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `languageReadiness.ts` exists; no composed lowering with provenance, no support report, no matrix. Audited by reading at HEAD, nothing run.

(`#649` acceptance 5 and 6, its §6): one composed lowering that says which stage refused and where a term came from, and a `supports` report per reader (unsupported, unknown, evidence). W4 A2 is the profile half. **What this item is not** (`#738` §5; row 136). `Language.readiness` over a profile is the feasibility report and a profile is the target value, so no `Target.define` is added. A term lowers whole or is refused by name (rule 6, row 22): MetaKit has no partial mode, and pushing part of a query down to a database is Entity's and Remote's, in stage 3. The done-when gains a generated matrix: each operation of W5's integer language against every reader and profile, each cell supported or a named reason.

**Added (2026-12-14, row 249).** A support report is a profile value generated from the target's rows, runtime contracts and limits. Each advertised profile is tested against the real capability before execution; an overclaim fails and refusals are counted.

**Sharpened (2026-12-18, `#844` §2 and §4; rows 272 E and 273).** Three things, each design now and code after the gate.

- *The pipeline answers for itself.* A pass has a law and a pipeline has none today. The pipeline's output carries the relation its passes' laws compose to (row 273 C and D), and a composition that loses the relation is refused naming the pass that lost it, which is the "which stage refused" this item already asks for, said of guarantees as well as of support.
- *The report, per consumer.* For one definition and one consumer (evaluation, a form's rules, a SQL door, a proof, a kept value): the observation it is held under, its relation, the assumptions, the supported fragment, the evidence by method (row 274), and the first unsupported or failing stage with the path in the source term. It is a function of the index and the evidence, printed by W9's `context` and `obligations`; no new command.
- *The matrix is computed.* A cell is *supported*, *conditional* with its assumptions, *unsupported* with its first refusing place, or *unknown* for opaque host code. A derived operation's cell is the meet of its body's cells after the expansion row 22 allows, with the guard the expansion adds as the condition; today `Language.readiness` under a profile answers a derived call "outside the profile … (expand derived operations first)" (`languageReadiness.ts:303`). A primitive's cell is its table row. Nothing is inferred from a JavaScript implementation.

*Added to the done-when:* on the account fixture (row 272 A), the available balance as a derived operation has a cell in every column, compared with the expanded term's by a test; a failing precondition and an unsupported nested operation each give the cell the body gives; a profile that excludes custom calls accepts the derived call exactly where its expansion is inside the profile; the report for the form's rules says Over and for the `CHECK` says Exact or names what was left out.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the pipeline; a reader review of each stage that lowers.
