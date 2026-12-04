# W12 item 38: A hash per node, and the node table as the one form

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 38". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Decided (row 140) and probed. Nothing built.

A definition's content hash is taken today over its fully expanded tree, so a subterm used twice is written and hashed twice and the size bound counts it at every use. A function with contracts composed three deep is 9,103 tree nodes and 184 distinct ones, against a bound of 2,048: ordinary composed code cannot be hashed, encoded or bundled. Row 140 changes the definition, with the measurements.

- **(a) The rule, written first** as sentences of the format's document (W4's C1 wrote the present ones): a node's hash is the digest of the canonical JSON of its kind, its own fields and its children's hashes; a path's entry carries its Schema interface (row 97), once; a call's own fields include its callee's definition hash; identity is of the encoding, so an open subterm at two distances from its fold is two entries and a closed one is one entry wherever it sits.
- **(b) One form.** The artifact, the bundle and the hash share the node table in topological order that a bundle already has (row 43). The bound counts distinct entries. The tree encoder goes, or stays only as a printer.
- **(c) Every hash moves once.** `expr` and `transition` take a new version of their canonical form; C7's golden hashes and the corpus of `metakit/safe-int-k3@1` are rebuilt by rows 103's and 110's procedure, each difference read before it is written; the copy another repository holds is rebuilt with them. Item 40's change to a call's entry (its signature's interface, K38) is part of the same new version.
- **(d) K36 and K37**: a refusal for size costs no walk, and a literal counts once.
- **(e) Evidence by subterm**, admitted or declined in a note: with a hash per node, a kept proof (C6) could be keyed by the subterm it is about, so a proof of a shared guard is found wherever the guard is used. It is the reason beyond size for this change, and it is not built without a consumer and a measurement (§4.3).

*Needs:* nothing in W12. It comes before any further golden hash or corpus is written and before item 21's stored plans (§7), since each records hashes. *Tier:* judgement for (a) and (e); ordinary for the rest.

*Done when:* the format's document states (a) and each sentence has a test; row 42's term at depths one to five encodes, hashes and bundles, with the digests and bytes of row 140's probe asserted within a ceiling; two separate builds of one term, and a build with sharing and one without, have one hash, as a generated test over row 124's terms; a hash recomputed from a bundle's table equals the one computed from the term; a refused term is refused within a deadline that a test holds; the ten small terms of the probe hash in no more than twice the time they took, recorded with its method; the corpus and the golden hashes are rebuilt and every changed answer is none (only hashes differ); the changelog says every stored hash is invalid and why.
