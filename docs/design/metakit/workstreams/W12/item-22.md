# W12 item 22: What `/policy` lacks for Guard

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 22". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-14, built end-to-end; [row 255](../../decisions/255.md)).** Implemented end-to-end: wider `Policy` env, `onNext` and `substituteNext`, `always`, `compose`, `restrict`, `decide`, `ReaderOptions` parity across readers, and `ScopedRelation` `readable`/`allRows`; 14 tests + 3 conformance tests passing, 12 mutations killed.

**Status (2026-12-04).** Not started. No note and no `Policy` rows in the composition table. Audited by reading at HEAD, nothing run.

Item 22 is what `#699` adds. Its thesis: a rule is one typed term, and where it is used says what it obliges. Guard's rules already run on MetaKit's evaluator; what `/policy` cannot yet say for Guard is below, and what stays Guard's is row 83.

---

A design note first, written from an inventory of Guard's exports and tests (`#699` P0). Five questions (the fifth added 2026-12-11), each admitted or declined under §4.3 with every reader's answer (evaluation, `can`, both SQL dialects, `Policy.checkImplication`, `Prove.policy`):
- **A wider environment.** A policy reads `{ row, principal }`. Guard checks an update against the row as stored and the row as proposed; a rule over the stored row alone lets a change to two fields through (`#699` §5). The note says how a policy reads both, and an interaction's input.
- **Composition that cannot weaken.** `compose` and `restrict` for policies, with a rule marked as always applying (a tenant's scope) that no composition drops.
- **The decision's values.** *Allowed*, *denied*, *refused* and *unknown* kept apart, and only `True` grants (rule 2). The note checks that `allow`, `can` and the SQL lowering each keep this.
- **The same options at every use.** The implementations table and the rewrite policy reach `allow`, `can` and the SQL lowering alike (K2's class), so `Policy` gets rows in W2's composition table.
- **Whose rows a fold counts** (added 2026-12-11, `#752` §10, `#753` §7; row 205). A rule or a derived value that folds related rows can disclose rows its reader may not see: a count, an `any` or a threshold answers about them. The note says how a fold is written over the rows the principal may read (the relation's read rule added to the fold's test) and how the other reading, over all rows, is named as a disclosure where it is built. Neither is a default the other silently replaces, and the security review checks both SQL dialects keep the filter inside the subquery.

A check that runs an Effect on the server is not in the list: it reaches a policy as a fact the host supplies (§1).

*Done when:* the note and its admissions are rows of §9.3; what is admitted is drawn by `policy-conformance.test.ts` with row 78's shapes (rule 24); the composition table has the `Policy` rows with no skipped cell; a rule over the stored and the proposed row refuses the two-field change in evaluation and in both SQL dialects; a composition that would drop an always-applying rule throws where it is built (rule 11); a count over related rows written for the principal's rows gives the same answer in two worlds that differ only in rows the principal may not read (row 205).

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the note; a security review of composition and refusal, since `/policy` decides authorization; a reader review of each `Policy` reader that answers.
