# W12 item 15: Merging under an invariant

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 15". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `pairs.ts` exists; no verdict under an invariant. Row 39 is open. Audited by reading at HEAD, nothing run.

(`metakit-AIMS.md`, aim 9). The aim: "whether two edits commute is decided from their declarations" (`docs/direction.md:244`), and beyond commuting, which operations reconcile without coordination and which need one authority (`docs/blog/2026-11-28-beyond-components.md:247-253`; `#612` body §8: "enable offline writes only for operations with a declared conflict policy"). `Transition.commutes` and `/pairs` answer order. They do not answer the post's example: two reservations of the last item commute and together break `stock >= 0`. Design: for a pair of transitions and the machine's invariant, one of *safe together* (each admitted against the same state, both applied, the invariant holds: proved), *needs an order or an authority* (with the state that breaks it), or *unknown* (owed a test, as `/pairs` owes one today). First probe whether `pairs.ts:73` ("a pair on disjoint state … commutes by construction") counts reads as well as writes (`#612` 19:29: "never infer commutativity from disjoint writes"). Consumers: Sync's per-operation conflict policy and `/store`. §9.3 row 39. *Done when:* the two-reservations pair is refuted with its state; two edits of different fields are proved safe; an undecided pair is listed as owed.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a reader review of the verdict under an invariant.

*Note (2026-12-15, [row 265](../../decisions/265.md) B).* *Safe together* is stated over the same three things `Pairs.commutes` compares (the state, the emitted records as a bag, the refused steps), once `semantics.md` holds that sentence, with the invariant as the fourth.
