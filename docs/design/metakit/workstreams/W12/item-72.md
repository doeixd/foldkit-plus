# W12 item 72: A kept pipeline's SQL reading, and a read mapped over its arguments

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 72". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Not started. Decided in row 283, which owes a design review before any code. The probe may run now.

**Background (2026-12-19).** Added by the Fable review of `#868` and `#872` ([report](../../probes/fable-rfc-868-872-2026-12-19.md)); decided in [row 283](../../decisions/283.md), which owes a design review before any code. Nothing was built. Its probe may run now.

**The claim.** A page shows a total, the ten most recent orders, and for each of a hundred customers a paid total and three recent orders. Its client half exists: a kept pipeline (item 24) holds each of those and steps it from changes. Its server half does not. MetaKit's SQL reader lowers a predicate, a value, an `UPDATE`, a `CHECK` and a fold over related rows as a correlated subquery (`sqlRender.ts`); it writes no statement that returns rows, and no order with a limit beyond `LIMIT 1`. So the first value of a kept pipeline cannot come from a database by a reader MetaKit holds to the reference, and a read a row declares has no form in which a hundred rows are one statement.

**Why not a part of item 24.** Item 24 is the kept collection and its laws, and is built. This is a new answering reader on the SQL target, with surface, after the gate.

## The parts

- **(a) The probe,** now, in `examples/metakit` (`#872`'s first experiment, at MetaKit's level; no surface). The customer row's reads written inline, through extracted functions and across two modules: one definition hash, or the reason there are two. The row template mapped over 1, 10 and 100 customer keys as one statement against in-memory SQLite, assembled by hand from `Sql.toValue` and `Sql.toWhere` fragments as the parity tests assemble theirs, with a recording adapter that counts statements, and each row compared with the reference. A fixture with two related folds under one row (a paid total and a count of recent orders) that fails if either multiplies the other. A per-customer first three, recording what cannot be lowered today. An opaque per-row read as the negative control. It reports statements, and rows examined where the dialect gives them.
- **(b) The design note,** a section of [`metakit-kept-collections-DESIGN.md`](../../../metakit-kept-collections-DESIGN.md), after the probe: the reader's name and entry on the SQL target; the statement each of row 93's operators gives; the mapped form and its law (row 283 A and B); which forms are legal alternatives and how item 9's report lists them (row 283 E); what each of rule 24's shapes gives; how rows come back through the hold plan (rule 30); what is refused by name. Then row 283's design review.
- **(c) The reader and its law,** after the gate. It lands refusing (rule 33). It gains, each with its generated test against `Kept.initPipeline` on the same rows, on SQLite and PostgreSQL: a filter and a keyed map; a fold over the whole and over related rows; an order with its first k, tied by the key's declared order (row 202 B); a group with a fold; a first k per key; distinct.
- **(d) The mapped read:** a template over a keyed list of arguments as one statement, held to row 283 B's law.
- **(e) The alternatives listed,** in item 9's report: for a statement, each legal form with its claim, and the form the target used.

## Done when

- The probe's results are recorded with their method, and row 283 says what was decided from them.
- For each operator of part (c), the statement's rows equal the pipeline's first value on generated tables, a refusal with its reason included, with these shapes each drawn a counted number of times: ties in the order; an empty group; a group whose fold refuses; a null in the order and a text order the two dialects collate differently; rows a table's policy hides; two related folds under one row; a customer with no order. A mutation that joins before aggregating is killed by the fan-out shape.
- The mapped read's answer at each key equals the template alone at that key, with duplicate arguments, a null argument, an argument no row matches and a list past the dialect's binding limit drawn; one row's refusal refuses no other row.
- An operator or a term the reader cannot lower is refused by name with the operator and the place (rule 40), and the reader answers nothing in part.
- The reader is in the inventory's table of answering readers with its test (rule 24), and its exports name their consumers (rule 34).
- Step 2d of W7 reads its page's first value through it.

*Needs:* row 283's design review; the W1, W2 and W4 gate; item 24 (built); items 55 and 56 (a key of any admitted shape); item 62 (relations); item 67 phases 1 to 4 (the hold plan a statement's rows come back through); item 9 for part (e). *Tier:* judgement for the note; ordinary for the reader.

*Reviewed* ([kinds](../../reviews.md)): the design review row 283 names; a reader review of each operator's statement by the family that did not build it, one per run; a cross-reader review of the statement against the kept pipeline; a security review of the admitted-template rule (row 283 F) with W7 cut C's; bout, mutations and Jev.
