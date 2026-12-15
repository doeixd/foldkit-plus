# W12 item 12: The abstract-interpretation proposals of `#598`'s 2026-11-20 comments

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 12". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not classified. `abstract/zone.ts` exists and row 27 records Galois soundness conformance as present; the other proposals have no verdict. Audited by reading at HEAD, nothing run.

, each built, declined or already present (`abstract/zone.ts` exists): Galois soundness conformance, a bounded fixed-point loop, blame on `Top`, witness shrinking, vacuity cores. §9.3 row 27.

*Reviewed* ([kinds](../../reviews.md)): a design review of the classification; a reader review of each proposal that is built.

**Scheduled (2026-12-15, `#782` §10; [row 265](../../decisions/265.md) D).** Still not classified. `#782` §10 asks again for abstract interpretation as a general capability and adds no proposal this item lacks, so it is a reason to write the classification, not a new item. Inputs built since the item was listed, for whoever writes it: `Abstract.facts` and facts handed to partial evaluation (rows 185 and 187); a term proven to one point folding to its literal (row 186); the Shape fact's Schema half, one answer to a Schema's range and length bounds (row 219); `Temporal.shrink` for a history (row 256), which is not yet a shrink of an abstract witness. For each of the five proposals the classification says built (with the file), declined (with what would reopen it) or scheduled (with its admission under §4.3), and for a fixed-point loop it says what would iterate, since the calculus has no recursion (row 94). *Done when:* row 27 is amended from "partly settled" to the classification, and its design review has run.
