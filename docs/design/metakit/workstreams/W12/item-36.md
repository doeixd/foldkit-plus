# W12 item 36: A claim that one operation undoes another

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 36". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. Added 2026-12-04 (row 138). Audited by reading at HEAD, nothing run.

Item 36 is what `#725` and `#726` ask. W5 step 2 found both while building the route language, and rows 40 and 117 left them without a home.

---

(row 138). `retraction: { of: <operation> }` among a custom operation's claims: for every sampled `x` the first operation accepts, the second applied to its result is `x`. `Conformance.checkOperation` checks it with the samples it already draws, and its evidence is kept as any claim's is (rule 4). The other operation is named by value (rule 22). No reader rewrites from it until a build needs the rewrite. With it goes T23 (`#726`): the walk reason of `Pairs.commutes` names the operation, the claim that was not applied, and whether evidence was missing or belonged to another implementation.

*Needs:* item 25(d), since a printer takes a record. *Tier:* ordinary. *Done when:* the route language's `parse(print(r)) = r` is a claim that `checkOperation` reports as checked, and the hand-written seeded test of that law is deleted; a retraction claimed of a pair that is not one is refused with the sample that shows it; a type test with a negative case; a mutation spec; `#725` and `#726` are closed.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of how the claim is checked, since a claim authorizes nothing (rule 4).
