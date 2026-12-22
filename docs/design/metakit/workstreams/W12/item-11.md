# W12 item 11: Migration as a transition

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 11". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-15, built end-to-end; [row 260](../../decisions/260.md)).** Built. All Phases 1–5 implemented and exported: `@doeixd/metakit/migration` (`make`, `carry`, `compose`, `chain`, `reversible`, `machine`, `keep`, `upcast`, `retire`, `run`, `can`, `runChain`, `runReversible`, `rollback`), `AbstractCheck.checkImplies`, `Prove.implies`/`direction`/`schemaDirection`/`migration`/`roundTrip`/`machineMigration`/`diffDirection`, `History.replaySegment`/`crossSegment`/`upcastCommand`, `Sql.migrationPreflight`/`migrationUpdate`/`migrationSelect`, `Compile.migration`, and `migrationHashes` (`38/38` tests, `37/37` mutations killed). Remaining: Jev and reader review of migration answers.

(`#598`, 2026-11-20): a stored-data migration written as a transition and checked by the prover from the old invariant to the new, and the pre-flight SQL. Needs Entity's upcasters; a design note decides whether it is MetaKit's. **The direction of a change** (`#739` P2; row 137). Where a guard or an invariant differs between two versions, the diff of W4's C5 asks the implication both ways and reports whether the new one is weaker, stronger, equal or neither, with `Unknown` kept apart from all four (rule 2). Its first consumer is W9 step 2's CLI.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the note; a reader review of the migration's answer, held to the reference (rule 24).
