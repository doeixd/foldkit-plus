# W12 item 4: A transition algebra

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 4". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `Machine.phases` has `choose`; no independent or sequential composition. Audited by reading at HEAD, nothing run.

Independent composition (two steps against one pre-state merge disjoint writes, and reject overlapping writes unless an explicit order is given; disjoint writes alone do not prove commutativity, so read and write interference counts), sequential composition, and choice (§5.2's `choose`). Construction-time failure for overlapping writes inside one arm (`#612` body §3). A type test that rejects an overlapping write at its line. Relates to K3, K14 and `Transition.commutes`.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the algebra and its laws.

*Note (2026-12-15, [row 265](../../decisions/265.md) B).* Independent composition reads one sentence that `semantics.md` owes: what `Pairs.commutes` answers (one state, the same emitted records without regard to order and with multiplicity, the same refused steps). The algebra's law for "independent" is stated against that sentence, not against the code's comments.

**Sharpened (2026-12-18, `#848` §4; [row 279](../../decisions/279.md) A).** Independent composition's law is stronger than commuting, and the note states it: the merge of the two steps' writes, each computed on the state before, is the state either order leaves, with the same emitted records and the same refusals. Two increments of one counter commute and cannot be merged from one snapshot. The law holds where each step's reads are apart from the other's writes, and a step's reads include what its state Schema's rules read (row 215), so two writes to different fields under `a + b <= 10` are not independent. A pair with dynamic keys carries the condition to check before merging, and runs in sequence where it fails. The claim is Exact under the outcome (row 273), its evidence is the prover's or the walk's (row 274), and it is what a host reads to run two steps beside each other; MetaKit schedules nothing. *Added to the done-when:* a generated test compares the merge with both orders on every pair the composition admits, drawing the one-counter pair, the cross-field rule and a dynamic-key pair a counted number of times; the design review answers whether a step's footprint holds its Schema rules' reads today.
