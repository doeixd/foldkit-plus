# W12 item 27: `Opt`, and one meaning for "no value"

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 27". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. `absenceOf` and `Opt` are built (`cc567748f` to `f904d5978`). Not met: `Null` is still exported (`index.ts`), `semantics.md` has no absence table or `Opt` laws, `Option.isOption` is tested in nine files outside `absence.ts` with no boundary test, no changelog entry. Audited by reading at HEAD, nothing run.

(row 122).
- **(a) Probe and inventory.** Every place in `src` that asks how a field holds no value (`Option.isOption`, `SchemaAST.isOptional`, `optionInner`, the prover's `absent` and `nullWrite`, the checker's fields); what SQL's shapes do with a bare `Schema.Option` on a stored side; what a null written onto a `Schema.optional` key stores; every caller of `Null` in the repository.
- **(b) `absenceOf`**, the one kernel function, and each reader moved onto it with no answer changing; the table in `semantics.md`.
- **(c) `Opt`**: `isSome`, `isNone`, `getOrElse`, `map`, `match`, `filter`, in both forms of row 115; `Null` removed and its callers moved in the same change.

*Tier:* judgement for (b), since it touches every reader; ordinary for (c). *Done when:* `semantics.md` holds the table and `Opt`'s laws, each with a generated test against Effect's `Option` functions; a boundary test fails for a file outside `absenceOf`'s module that tests a held value for being an `Option` or a key for being optional, with its exceptions listed and reasoned; row 78's table has a shape per row of the table (a none, a null, an absent key, a held `undefined`, a null written onto each), drawn and counted by the reader-agreement and transition sweeps, and the ceilings of row 80 are no higher than before; an `Option` of an `Option` is refused where the accessor is built; a type test shows `Opt.map`'s callback argument without null and an error on its own line for a fallback of the wrong type; no export named `Null` is left and the changelog names each replacement; a mutation spec for `absenceOf` and for `Opt`, every mutation killed or declared to survive with its reason.
