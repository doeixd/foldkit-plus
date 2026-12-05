# W12 item 17: Structured values

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 17". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Design only. Rows 114 to 117 decide it and `Rec.make` and `rec.get` come through item 25; that every reader handles or refuses a structured term is unconfirmed. Audited by reading at HEAD, nothing run.

(`#648` P1 #5 and its 2026-11-27 comment): construct and project a product (struct, tuple) and introduce a sum (a tagged variant) over Effect Schema as expressions, the shape Reffect's `Make`/`Get` has, with branch-local narrowed references in `matchTags`; and operations over more than scalars where a build needs them. Related to §5.2's `replace` (row 13): one mechanism, not two. Every reader handles a structured term or refuses it by name. Its shape is decided (rows 114 to 117) and its build is item 25.

*Reviewed* ([kinds](../../reviews.md)): a reader review of each reader's answer or refusal for a structured term, one per run; the rest is item 25's.
