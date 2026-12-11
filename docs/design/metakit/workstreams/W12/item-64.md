# W12 item 64: A transition's contract before its writes

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 64". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-11).** Not started. Added from `#750` §1 by row 210 part A ([the review](../../probes/fable-rfc-751-750-2026-12-11.md)). Read: a function's contract exists before its body (`Fn.params(...).where(...).returns(...).ensures(...)` is a `FnSpec` until `.body(...)`, `fnSpec.ts`); a transition carries `ensures` (`transitionMake.ts:202`) but cannot be stated without its writes.

- *What:* a signature-first constructor for a transition, the sibling of `Fn.params`: Schemas, `requires`, `ensures`, then writes and emits, yielding an ordinary `Transition`; a contract with no writes is a value that tooling reports as an open obligation and no reader runs; `implements(contract, transition)` answers with a `Verdict` from the prover's `ensures` and item 11's implication. The design note's first question: what a body-less contract's identity is, since today's contract hash covers the executable hash (§5.1).
- *Needs:* item 11's direction of a change; item 63, so a contract carries its histories. *Tier:* judgement (a published API's shape).
- *Place in the order:* after item 63 and item 11; before W11, whose builds are its second consumer.
- *Done when:* one W11 build is written contract and histories first and its writes second, with no cast; a transition whose guard is narrower than the contract's `requires` is refuted with a replaying witness; a contract with no writes appears in `obligations` as unimplemented and `Transition.step` of it is a type error; type tests with negative cases; a mutation spec.
- *Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the constructor and of the identity question.
