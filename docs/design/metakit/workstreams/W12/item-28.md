# W12 item 28: Checks every reader reads

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 28". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. The checks table and `Sql.toCheck`'s `omitted` are built (`a8d100446` to `16792950c`). Not met: no boundary test, and raw Effect check ids are still compared in seven files outside the table. Audited by reading at HEAD, nothing run.

(row 123).
- **(a) Probe.** `Sql.toCheck` on a Schema checked with `isMultipleOf`, `isMaxLength` and `isPattern`: what the `CHECK` holds and what it reports. A wrong or silent answer is an issue and a shape of row 78 first (rule 24). The count of `Unknown` by check id in each sweep, before.
- **(b) The table**, read by `Expr.rulesOfExact`; the lists of identities in the other files removed.
- **(c) Entries**, in this order: the kinds and the five bounds (no answer changes); `isMultipleOf`; the three text tests; an array's lengths; the code-point lengths; then each named refusal with its sentence.
- **(d) `Sql.toCheck`'s `omitted`**, and the prover's throw turned into `Unknown` with the check's id.

*Tier:* judgement for the table's shape and each refusal's reason; ordinary for the entries. *Done when:* a test lists every check `effect` exports with a representation identity and fails for one the table lacks; a boundary test finds no comparison of a check's identity outside the table's module; for each entry that is a term, the checker, the prover and SQL on `node:sqlite` and PGlite agree with evaluation on values that meet and break the check, drawn from the table (row 78's `schemaRule`); for each refusal, each reader names the check's id and `semantics.md` says why the meanings differ; the `Unknown` ceilings of row 80 are lowered in the commits that add terms, with the counts recorded; W8 step 2's matrix has a row per check and a column per reader; row 8's probe file asserts each identity and payload the table reads; a mutation spec, every mutation killed or declared. The pattern operator stays open in row 123 with what decides it.
