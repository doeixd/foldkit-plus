# W12 item 32: Tagged unions as Effect declares them

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 32". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Commits of 2026-12-01 to 2026-12-03 name it. Not yet checked against its done-when.

(row 127). One finder for a union's discriminant, used by `matchTags`, the phases and the writes; `TaggedUnion`'s `cases` as the member reference; the message for a `Data.taggedEnum` value; the inventory of tags still written as text. *Tier:* ordinary. *Done when:* `examples/metakit`'s dialog with variants is declared with `Schema.TaggedUnion` and names every variant through `cases` or a phase reference, with no tag written as text outside the Schema; a union discriminated by `kind` works in `Machine.phases`, `matchTagsExhaustive` and `Transition.replace`, with a type test each and a negative case (a missing branch) on its own line; the guidance says which `match` is a term; a mutation spec for the finder.
