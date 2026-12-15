# W12 item 4: A transition algebra

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 4". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `Machine.phases` has `choose`; no independent or sequential composition. Audited by reading at HEAD, nothing run.

Independent composition (two steps against one pre-state merge disjoint writes, and reject overlapping writes unless an explicit order is given; disjoint writes alone do not prove commutativity, so read and write interference counts), sequential composition, and choice (§5.2's `choose`). Construction-time failure for overlapping writes inside one arm (`#612` body §3). A type test that rejects an overlapping write at its line. Relates to K3, K14 and `Transition.commutes`.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the algebra and its laws.

*Note (2026-12-15, [row 265](../../decisions/265.md) B).* Independent composition reads one sentence that `semantics.md` owes: what `Pairs.commutes` answers (one state, the same emitted records without regard to order and with multiplicity, the same refused steps). The algebra's law for "independent" is stated against that sentence, not against the code's comments.
