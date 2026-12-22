# W12 item 10: Traces and read traces

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 10". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Not started. No branch trace or read trace of an evaluation. `guardExplain.ts` (item 50 (a)) reports the reads that decide a guard, which is less than a complete trace.

(`#648` #9, P2): which branch an evaluation took and which paths it read, for explanation. Budgets landed for `Fn.iterate` only.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a reader review of the read trace against the reads evaluation makes.

**Sharpened (2026-12-15, `#783` §2; [row 266](../../decisions/266.md) A; [the review](../../probes/fable-rfc-780-783-2026-12-15.md)).** Still not started. The item was a trace "for explanation"; it gains a second use and the law that use needs.

- *A trace is complete.* It records every place the evaluation read: the keys it looked for and did not find, and the reads that decided each branch (a guard's operands, an `If`'s test, a fold's test on a row it then skipped), as well as the values it used. A trace that leaves out a read that decided a branch is the defect: the next evaluation can take the other branch and read what this one never recorded.
- *The law.* After a write apart from every traced place (`Graph.apart`, row 258), evaluating again gives the same outcome: the value, null, or the refusal with its reason. A complete trace is then a sound set of dependencies for that one evaluation.
- *Against the footprint.* The trace lies inside the static footprint (item 2), which `footprint-agreement.test.ts` holds from the other side. A runtime may route a change by either. It never routes by a trace that is not held to the law.
- *Not this item's:* keeping an index of traces and routing by it. That is MetaKit UI's (row 74; item 2's "a runtime index by a found segment's value").

*The design note's questions:* whether the trace is a mode of the reference evaluator or a second walk (rule 8: no second evaluator); what recording costs where it is off, held as a ceiling on the plain evaluation; how a read of an absent key in a keyed list is written as a place (`Key(v)` of row 258); what a refusal's trace holds, since a refusal decides before null (rule 3) and the operands after it are not read.

*Added to the done-when:* the law as a generated test over row 78's shapes, with a write to an absent key the evaluation looked for, a write that flips a branch, and a row entering a fold's test among them, each counted; a first-k's trace names the rows it read past; a mutation that drops branch reads from the trace is killed, and one that drops absent keys is killed; the plain evaluation's time with tracing off is within its ceiling; the test is in the inventory's table of answering readers before anything routes by a trace (rule 24).

*Added to the reviews:* a design review of the note before code, by the other family (§9.1, point 6: a guarantee other code will rely on); after the reader review this item already names, a soundness pass over footprints, since a trace used as a dependency set changes what that area claims.

**Sharpened (2026-12-19, `#868` §5; [row 281](../../decisions/281.md) I).** The trace's first use, explanation, gains a named reader: stage 2's tools answer "why was this field fetched" and "why did this binding update" from the demand's change, the commit program, a plan's evidence, and, for a value held on read, this item's complete trace. Nothing is added to the trace for it; the note says that a trace's places are given in the form those tools print, redacted as a journal's values are.
