# W12 item 82: Can a consumer predict the next step from what it holds

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 82". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-23).** In progress. Part (a) is built and reviewed. Review of `f65990e42` found that the supplier ran once but its object stayed live. State-dependent messages and steps could also be recomputed during comparison. The finite oracle now admits valid schema-backed inputs and supplied values once and uses one table of observations for walking, comparing and refining. The omitted-request mutation now reaches the intended count assertion. All 24 tests passed and all 27 mutations were killed. Parts (b) and (c) are not started. Added by the review of `#925` ([report](../../probes/rfc-review-925-2026-12-21.md)). Decided in [row 300](../../decisions/300.md). Part (b) waits on a design review and the stage 1 gate.

**Found by part (a), for (b)'s design.** A path reads a missing key and a null alike, so a representation made of paths cannot tell them apart; the step can, where the record holding the key is emitted or kept whole. And a message that carries the row before depends on the state it is sent in, so two states are compared only where their messages are equal; for such requests the pairs do not form groups, and the count of groups needed is unknown.

**The claim.** A widget holds `availableBalance` and offers `Withdraw`. Two accounts both show 80; one is frozen. The widget draws both correctly and must be wrong about `Withdraw(10)` for one of them. When an author relies on such a local prediction, a check finds the two states, replays both, and names the guard and the field that tell them apart.

**What is already held, and what is not.** Item 14 computes the raw fields a page must be sent, from what reachable transitions read, and its resume law tests that they are enough. It answers for paths, and by syntax. Nothing answers for a representation an author chose, such as a computed value, and nothing shows by behaviour that one is too small. `Graph.analyze`'s `affectedBy` says `Freeze` leaves `availableBalance` alone, which is right for drawing and says nothing about deciding.

## The parts

- **(a) The finite oracle, now, in `packages/metakit/test/`; no export.** The account machine moves from `graph.test.ts` to a shared fixture. A checker groups an enumerated set of states by the retained values, steps each through `Transition.step` with each request, and splits groups until none splits, keeping the request and the two states behind each split so a later split traces back to a sequence of requests. Two questions use it: whether a given representation is closed, and which groups are the coarsest closed ones. Supplied values are captured once for both runs. States and results are compared by the kernel's equality, never by JSON.
- **(b) The reader, a section of item 16's design note with rows 276 and 277.** Row 277 G's grouping takes expressions; closure reads the grouped graph (row 300 A to F). It answers refuted, exhaustive for the named scope, or unknown with the reason. Held to (a) on generated small machines.
- **(c) The paired proof,** after item 76's second half: the same claim over unbounded states, as a reader of the one step plan. Its paired form also states reference against specialised, and recomputed against kept.

Part (a) goes to a builder with this file and row 300. It touches `graph.test.ts` and new test files, and no `src`.

## Done when

For (a), each a test with a mutation that turns it red:

- The account: 12 states and 3 requests, all 36 steps checked, each accepted successor inside the set (one outside fails the test by name). `availableBalance` refines from 3 groups to 6; without `Freeze`, to 5; `(availableBalance, status)` is closed; adding `reserved` stays closed and is reported larger than needed.
- Start open with balance 2 and reserved 1; `Freeze`; then `Withdraw(1)`. The displayed value does not change and the decision does. Dropping the status update turns this test red.
- `#543`: equal todos, different local filters, one `ClearedShown` message: refuted. With the filter captured in the message: closed. Capturing the ids instead is a third fixture, whose different answer for a row added meanwhile is written down.
- Changing a rule: a `verified` condition added to `Withdraw` refutes the widget that predicts and leaves the one that only draws alone.
- Equal next values with different emitted records; acceptance against refusal caused by a write to a hidden field; a disabled emit whose payload would refuse if it were evaluated; missing against null; an optional parent; a request replayed with captured supplied values.
- A branch that reads a hidden field and never lets it matter: closed, while the footprint lists the field.
- A sampled run with no pair found answers unknown.
- A count badge under delete-by-id is refuted (deleting id 7 changes one count and not the other) and closed under a change that carries the row before (row 91's shape).

For (b): row 300's design review has adopted it; a refuted answer's two steps replay through `History`; three planted faults each prevent an exhaustive answer (a request left out, a start left out, a bound that cut the walk); a redacted field appears in no printed pair; a page that imports `/graph` or `/graph/match` gains no byte; the reader is in the inventory's table of answering readers with its test (rule 24).

*Needs:* for (a), nothing. For (b), row 300's design review; rows 276 and 277's design review and build; row 296 closed; the W1, W2 and W4 gate. For (c), item 76's second half. *Tier:* ordinary for (a); judgement for (b) and (c).

*Reviewed* ([kinds](../../reviews.md)): (a) bout and mutations; (b) the design review, a reader review by the family that did not build it, Jev on the exports, and the security review rows 276 and 277 already owe, given a printed pair.

**Seams** (rule 47). Row 300's table. (a) is a deliberate second answer kept in `test/`.
