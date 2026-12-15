# W12 item 11: Migration as a transition

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 11". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-15).** Phases 1–4 built (Row 260): `@doeixd/metakit/migration` (`Migration.make`, `carry`, `compose`, `chain`, `reversible`, `machine`, `keep`, `upcast`, `retire`, `run`, `can`, `runChain`, `runReversible`, `rollback`), `Prove.checkMigration`, `Sql.toMigrationPreflight`, and `semanticDiff` direction-of-change (`Weaker`/`Stronger`/`Equal`/`Incomparable`/`Unknown`).

(`#598`, 2026-11-20): a stored-data migration written as a transition and checked by the prover from the old invariant to the new, and the pre-flight SQL. Needs Entity's upcasters; a design note decides whether it is MetaKit's. **The direction of a change** (`#739` P2; row 137). Where a guard or an invariant differs between two versions, the diff of W4's C5 asks the implication both ways and reports whether the new one is weaker, stronger, equal or neither, with `Unknown` kept apart from all four (rule 2). Its first consumer is W9 step 2's CLI.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the note; a reader review of the migration's answer, held to the reference (rule 24).
