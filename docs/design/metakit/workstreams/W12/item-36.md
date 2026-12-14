# W12 item 36: A claim that one operation undoes another

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 36". The workstream's needs and its closing done-when are in its index.

Latest status: see the note of 2026-12-14 below.

**Status (2026-12-04).** Not started. Added 2026-12-04 (row 138). Audited by reading at HEAD, nothing run.

Item 36 is what `#725` and `#726` ask. W5 step 2 found both while building the route language, and rows 40 and 117 left them without a home.

---

(row 138). `retraction: { of: <operation> }` among a custom operation's claims: for every sampled `x` the first operation accepts, the second applied to its result is `x`. `Conformance.checkOperation` checks it with the samples it already draws, and its evidence is kept as any claim's is (rule 4). The other operation is named by value (rule 22). No reader rewrites from it until a build needs the rewrite. With it goes T23 (`#726`): the walk reason of `Pairs.commutes` names the operation, the claim that was not applied, and whether evidence was missing or belonged to another implementation.

*Built 2026-12-14 (#725's half; T23, `#726`, is another build):* `retraction: { of }` is a claim of a one-argument operation `(A) => R` naming, by value, an operation `(R) => A` (`Operation.Claims`; anything else is a type error on the claim line, and a retraction or an `of` of another arity is refused by `Operation.define`). Read as "this operation is a retraction of `of`": `this(of(x))` is `x`. The descriptor stores `of` as its descriptor; `Operation.describe` and a derived operation's contract hash name it by `id@version`. `Conformance.checkOperation` checks it in `operationChecks.ts` (not through `attestClaims`, so it yields no rewrite evidence): it samples `of`'s argument Schema with the sampler the other claims use, and a refusal by either operation or a result other than the sample (under `sameAnswer`) is `Broken` with the sample in the reason; a held claim discharges `law:<op>/retraction/<table>`. `lawObligations` owes the claim, and the operation it undoes is owed as an inverse is. Tests in `test/operation-retraction.test.ts` and `.test-d.ts`, mutations in `test/operation-retraction.mutations.ts`. *Left:* the route language's law as this claim and the hand-written seeded test deleted (`examples/metakit`); row 138 makes a refusal by either a failure, while the route language's `print` refuses a parameter no URL carries, so its Schema must be narrowed to what `print` accepts before the claim can hold.

*Needs:* item 25(d), since a printer takes a record. *Tier:* ordinary. *Done when:* the route language's `parse(print(r)) = r` is a claim that `checkOperation` reports as checked, and the hand-written seeded test of that law is deleted; a retraction claimed of a pair that is not one is refused with the sample that shows it; a type test with a negative case; a mutation spec; `#725` and `#726` are closed.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of how the claim is checked, since a claim authorizes nothing (rule 4).
