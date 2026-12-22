# W12 item 71: The guard a step implies

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 71". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Not started. Decided in row 275, which owes a design review before any code. The probe may run now; `examples/metakit/src/account/` does not exist.

**Background (2026-12-18).** Added by the Fable review of `#844` ([report](../../probes/fable-rfc-844-2026-12-18.md)); decided in [row 275](../../decisions/275.md), which owes a design review before any code. Nothing was built. Its probe may run now.

**The claim.** A step refuses a state its Schema rejects (item 66, row 215), so a withdrawal of 50 from a balance of 100 with 80 reserved is refused when it runs. Nothing says so before it runs: `Transition.can` reads only the guard the author wrote, and the button is offered. The condition is computable: the Schema's rules with each written place replaced by its write, plus that each write evaluates and is admitted, specialised under what the state before already satisfies. For the account that is `amount <= balance - reserved`.

**Why not a part of item 66.** Item 66 is the guarantee and closes with the soundness loop. This is a new reader built on it, with surface, after the gate.

## The parts

- **(a) The probe,** now, in `examples/metakit/src/account/`: the implied guard of the withdrawal built by hand from `Expr.rulesOfExact`, the substitution and `Expr.specialize`, with the term and its size printed, and the same for a transition with a list write. It adds no surface and reports what the parts cannot yet do.
- **(b) The design note,** after the probe: the helper's name and entry, how its relation is computed (row 275 B), what each of rule 24's shapes gives, and the funnel with `Sql.toUpdate`'s refusal condition and item 66's lowerings (row 275 D). Then row 275's design review.
- **(c) The reader and its law,** after the gate: it lands refusing (rule 33) and gains Exact answers, then Over answers, each with the generated test of row 275 C.
- **(d) The readers that take it,** each with its own design: `Transition.can` and `Machine.affordances` first.

**After the design review of rows 273 and 274 (2026-12-18; [report](../../probes/design-review-273-274-2026-12-18.md)).** Two things change here. *The guard is a root.* It conjoins "each write evaluates", so it is false where the step refuses, and it is Exact to "the step commits" under the observation *holds* only. *Holds* is not a congruence for `not`, `or`, `implies` or a conditional (row 273 C), so nothing is derived from the guard by those: a "why is this blocked" view reads `Transition.explain` and the step's own outcome, and never the guard's negation; `implies` with the guard on the left is refused. *An upper-bound guard carries its residue* (row 273 D): the checks it could not read, by reference, which is what "names the check" below means. And what a reader may do with the guard depends on the claim's standing (row 274 C), not on its type alone.

**After the second design review (2026-12-18; [report](../../probes/design-review-271-273b-2026-12-18.md)).** The paragraph above was too strict in one way. The guard is Exact under *holds*, and row 273 C's demands say where that may be used: `and`, `andThen`, `any` and `every` demand *holds* of their operands, so a guard conjoined with an author's policy, or asked of every row, stays Exact under *holds*. `not` demands *fails* and `or` demands *passing*, so those two, `implies` with the guard on the left, and a conditional's condition still refuse it. The done-when below reads accordingly: the conjunction with a policy is Exact by a test, and the negation is refused.

## Done when

- The guard's negation and `implies` with the guard on the left are refused by name, with the design review's case as the test: a step that refuses on a zero divisor has a guard that is false there, and the negated guard would be true where the negated source refuses.

- On the account: the implied guard is the term above, Exact; 50 from 100 with 80 reserved is false and the step refuses; 20 is true and the step commits; zero, the boundary, one past it and both ends of the safe range agree with the step.
- The generated law holds with every shape of row 275 C drawn a counted number of times, and a mutation that drops a write's own refusal from the guard is killed.
- A Schema with a check MetaKit cannot read gives an Over guard that names the check, and passing it where an Exact one is required is a type error (row 273 D).
- `Sql.toUpdate` reads the same term, and no stored statement's key or text changes; the census lists no second answer.
- An owner and status policy composed with it by `Bool.and` is a separate term in every report.

*Needs:* row 275's design review; the W1, W2 and W4 gate; item 67 phase 1 (the write half) and item 23's one substitution; row 273 for the relation's type. *Tier:* judgement for the note; ordinary for the reader.

*Reviewed* ([kinds](../../reviews.md)): the design review row 275 names; a reader review of the implied guard by the family that did not build it; bout, mutations and Jev.
