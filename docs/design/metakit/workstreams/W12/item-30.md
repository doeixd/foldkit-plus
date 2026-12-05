# W12 item 30: Sets, keyed lists and maps

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 30". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. `Arr.uniqueBy` (now `Arr.keyed`, item 42), `Arr.byKey` and declared-key writes are built (`7585b2d93`); sets are a held form. Not met: no example, and the prover reads the declared key as an unread check, so nothing holds the assumption (rule 24). Audited by reading at HEAD, nothing run.

(row 125).
- **(a) Probe.** What a `Set` and a `HashSet` at a path read and write today, in each reader; the codecs of `Schema.ReadonlyMap` and `Schema.HashMap`; what `Transition.insert`, `patchWhere` and `removeWhere` do with two elements of one key.
- **(b) Sets** as a held form (row 126's table).
- **(c) `Arr.keyed` and `Arr.byKey`** (`Arr.keyed` was built as `Arr.uniqueBy`, a check; row 143 and item 42 renamed it and hold the list as a `Keyed` value, which also meets this item's refusal of a write giving two rows one key, as `duplicate-key`); the keyed writes read the declared key; the checker and the prover assume it.
- **(d) Maps**, as (a) decides.

*Tier:* judgement for (c), which gives the prover an assumption (rule 24: held by a generated test before anything relies on it). *Done when:* an example holds a `Schema.ReadonlySet` of tags and a keyed list of records, with every rule a term and no cast; `Sets`' operators over the set agree across evaluation, the checker, the prover and both SQL dialects, with the shapes of row 78 for a list; a write that would give two elements one key is refused by the step and proved impossible or refuted with a replaying witness; item 24(b)'s operators and `Maintained.join` take the declared key by value; a `Schema.Record` is still refused by name, with the message naming a list with `Arr.keyed`; a mutation spec.
