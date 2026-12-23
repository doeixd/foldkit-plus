# W12 item 83: What a total keeps follows from its parts

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 83". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-23).** Not started. Decided in [row 319](../../decisions/319.md) C. The design note may be written beside step 3 of the plan's §7; the code waits for step 6.

**The case.** An order page shows a count, a sum of amounts and the largest amount, per customer. Today a kept `group` holds one fold, so the page keeps three groups over the same rows. One `reduce` over a record of the three is possible, but then its author must claim what the whole operation keeps, and it loses the index that keeps the largest without reading the rows again. The parts already say all of it.

**What exists.** An operation claims `commutative`, `associative`, `idempotent` and `invertible`. `foldPropertiesOf` answers what one fold keeps. `keptClassify.ts` says for one kept fold whether a change updates it or reads the rows again: a count and an integer sum by their inverse, the smallest and largest by an index, a sum of floats by reading again, a `reduce` by its claims. `/aggregates` has six aggregates of one value. Neither has one made of others (read in the source, 2026-12-23). So what a fold keeps is said twice, in the table `foldPropertiesOf` reads and in `keptClassify.ts`; the note joins the two before it adds to them.

## The design to write

- **(a) A record of aggregates is an aggregate.** `{ count, total, largest }` gives a record of the three, over one walk of the rows. Its parts are referred to by the aggregates themselves, never by a string.
- **(b) What the record keeps is worked out per part, not once for the whole.** Taking the weakest part would read every row again for the count because a sum of floats needs it. So each part keeps its own rule, and a change reads the rows again only for the parts that must.
- **(c) A value kept per key is the same idea,** and `group` already does it for one fold. The note says how `group` takes a record of aggregates, and adds no second grouping.
- **(d) A claim an author made by hand is checked against what the parts give.** A claim stronger than the parts is refused where it is built, naming the part.

## Where the textbook law stops

The note answers each, with a test:

- **Refusal.** A part that refuses a row (a sum past the safe range, a `NaN` in a `max`): does the record refuse, or that part alone? The answer must be the one evaluation of the same record term gives, which is the refusal of the first part in the order they are written. One walk over the rows meets a later part's refusal first, so it must finish the walk before it chooses.
- **Regrouping.** `associative` may hold only where nothing refuses (`unlessRefused`). A record with one such part says so for that part.
- **Removal.** An inverse for each part is an inverse for the record, within the range the parts state: an integer sum past the safe range has none unless it is kept exactly, as `Kept.sum` keeps it and `Kept.reduce` does not. A group whose last row went leaves no entry behind; the kept `group` does this now, and `/aggregates`, which holds no rows, would need a count beside the total.
- **Absence.** The smallest of no rows is no value, and the sum of no rows is `0`. The record of no rows holds both, with `null` for no value, as `Arr.min` has it: a term's value holds no Effect `Option` (row 304 D), though `Rows.min` alone answers with one.

**Done when** a generated test compares every record of two or three parts drawn from the kept folds, `reduce` with declared claims included, with evaluation afresh after every change (item 1's three clauses); a counter shows the count reads no row again when a sum of floats beside it does; SQL gives the same record from one statement; the example needs no claim and no annotation; and each of the four limits has a mutation that turns its test red.

*Needs:* items 1 and 24 (built); step 6 of §7 for the code. *Tier:* judgement: published API, so a design review by the other model family first.

**Seams** (rule 47). *What a fold keeps* has two answers now, named above; this item leaves one. *How a row's refusal decides* is evaluation's.
