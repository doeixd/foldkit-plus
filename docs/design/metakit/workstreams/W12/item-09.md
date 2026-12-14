# W12 item 9: A composed lowering pipeline with provenance, and support reports

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 9". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `languageReadiness.ts` exists; no composed lowering with provenance, no support report, no matrix. Audited by reading at HEAD, nothing run.

(`#649` acceptance 5 and 6, its §6): one composed lowering that says which stage refused and where a term came from, and a `supports` report per reader (unsupported, unknown, evidence). W4 A2 is the profile half. **What this item is not** (`#738` §5; row 136). `Language.readiness` over a profile is the feasibility report and a profile is the target value, so no `Target.define` is added. A term lowers whole or is refused by name (rule 6, row 22): MetaKit has no partial mode, and pushing part of a query down to a database is Entity's and Remote's, in stage 3. The done-when gains a generated matrix: each operation of W5's integer language against every reader and profile, each cell supported or a named reason.

**Added (2026-12-14, row 249).** A support report is a profile value generated from the target's rows, runtime contracts and limits. Each advertised profile is tested against the real capability before execution; an overclaim fails and refusals are counted.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the pipeline; a reader review of each stage that lowers.
