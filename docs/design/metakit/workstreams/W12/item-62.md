# W12 item 62: A relation with both ends typed, read in either direction

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 62". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-11).** Not started. Added from `#753` and `#752` §3 by rows 205 to 207 ([the review](../../probes/fable-rfc-753-752-2026-12-11.md)). Probed: the prover answers `True` for "at most one row points here" from the label `cardinality: 'optional'`, which evaluation over two rows refutes (`#755`, fixed first in the soundness loop). Read, not probed: the row pointed at has no type; a relation is known to nodes, the environment and SQL by its name string only; a body may not read the row it is asked of in any reader because SQL does not lower it.

*Gate:* stage 1; it repairs surface MetaKit already publishes (`@doeixd/metakit/relation`), as items 44 and 52(a) did. *Needs:* items 55 and 56 (a key is a value of a Schema; a keyed list by a structured key); the cardinality defect (`#755`) fixed first, in the soundness loop.

A relationship is a reference read in either direction, and a relationship with properties is a row kind holding two references. Starts as a design note with an admission under §4.3. Parts:

- **(a) Probes, adding nothing.** Whether two relations with one name and different Schemas share a hash or a stored SQL statement (`#745`'s class). Why `Relation`'s body refuses a read of the row asked of, and what SQL's lowering needs to write it. Whether `reduce` with `set.union` and a size already states a distinct count in every reader. Whether a Schema for the related slot is worth its cost (row 207, "Would change it"). An inventory of Entity's `Relation.one`, `Relation.many` and `Entity.relate` against this design, for stage 3.
- **(b) Both ends typed** (row 206 A, B, G): `Relation.define({ name, from, by, to, key })`, `Relation<To, From>`, the relation's contract hash in the `Related` node and SQL's table; `Relation.make`, `cardinality` and `onDelete` removed (row 207 B).
- **(c) `Relation.inverse`** (row 206 C), a helper.
- **(d) The folds over rows held in the model** (row 206 D), a helper, with a generated test that the slot reading, the list reading and both SQL dialects agree on the same rows.
- **(e) A body that reads the row asked of** (row 206 E), and SQL's lowering of a related fold inside a related fold, or its refusal by name.
- **(f) The value at the one related row, and a distinct count** (row 206 H), each with every reader's answer: evaluation, the judge, both SQL dialects, the prover, footprints, `Compile`, kept collections.
- **(g) A count over rows held in part gives a bound.** The judge answers `count >= k` true from k passing rows where `whole` is false, and never answers an upper bound without `whole`.
- **(h) The example,** in `examples/metakit`: Person, Company, two Employment rows for one pair with different titles, a third person, and Account with a reference to Customer; `Overdrawn` and "holds at least three accounts" as named predicates. It shows two edges against one distinct employer, both directions, a property read from an edge, the pair kept until its last edge goes (item 24's distinct), a guarded edge transition, and a reassignment moving a customer across the threshold.

*Tier:* judgement for (b) and (f), which reshape a published constructor and admit two reads; ordinary for the rest.

*Done when:* the note and its admissions are rows of §9.3; a fold asked of a row of the wrong kind, and a reference whose type differs from the key's, are errors in a type test with no cast; `relation-conformance.test.ts` draws row 78's shapes (parallel edges, a self-reference, an empty and a part-held slot, a composite key, a reassignment) and holds every reader of (d) to evaluation; mutations kill a reversed edge, a dropped retraction, collapsed ids, a wrong end and a count of rows where distinct was asked; the example compiles with no cast; the changelog names each removed name and its replacement; the skill's reference for relations is updated.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the note before code; a reader review of each reader of (f); a soundness pass over the prover's and the judge's related folds.
