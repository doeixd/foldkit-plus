# W12 item 30: Sets, keyed lists and maps

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 30". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Commits of 2026-12-01 to 2026-12-03 name it. Not yet checked against its done-when.

(row 125).
- **(a) Probe.** What a `Set` and a `HashSet` at a path read and write today, in each reader; the codecs of `Schema.ReadonlyMap` and `Schema.HashMap`; what `Transition.insert`, `patchWhere` and `removeWhere` do with two elements of one key.
- **(b) Sets** as a held form (row 126's table).
- **(c) `Arr.uniqueBy` and `Arr.byKey`**; the keyed writes read the declared key; the checker and the prover assume it.
- **(d) Maps**, as (a) decides.

*Tier:* judgement for (c), which gives the prover an assumption (rule 24: held by a generated test before anything relies on it). *Done when:* an example holds a `Schema.ReadonlySet` of tags and a keyed list of records, with every rule a term and no cast; `Sets`' operators over the set agree across evaluation, the checker, the prover and both SQL dialects, with the shapes of row 78 for a list; a write that would give two elements one key is refused by the step and proved impossible or refuted with a replaying witness; item 24(b)'s operators and `Maintained.join` take the declared key by value; a `Schema.Record` is still refused by name, with the message naming a list with `Arr.uniqueBy`; a mutation spec.
