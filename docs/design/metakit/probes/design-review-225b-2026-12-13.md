# Design review of part (b)'s first optimization · 2026-12-13

Reviewed: [the design](./design-225b-incremental-2026-12-13.md) of row 225 B's first optimization (the `Written` stage checks what a step changed), by Codex gpt-6.3-astra, against Effect 4.2.0 and the implementation in progress in the working tree. Probes in `packages/metakit/.r225b/` (`differential.ts`, `stage.ts`, `key-alias.ts`, `declarations.ts`, `forms.ts`, `speculation.ts`, `sweep.ts`, `trees.ts`), run with `npx tsx` from `packages/metakit`.

## Round 1, at `0bd624234`

**Verdict: five Highs. The certify-or-fallback architecture stands; its premises did not.** Codex's report, as it gave it:

| Finding | Reproduction | Required correction |
|---|---|---|
| **H1. Numeric properties escape `Fields`.** | `Schema.Record(Schema.Literal(0), Positive)` accepts `{0:1}`. Writing `{0:-1}` succeeds incrementally and fails the oracle. | Normalize numeric property names to JavaScript property keys and preserve every matching schema obligation. |
| **H2. Key projection can create duplicates.** | A row declaring both `"0"` and numeric `0` can decode stored keys `1` and `2` to the same key `0`. Both rows pass independently. The incremental insert succeeds. | Require a unique, identity-preserving declaration for each key field, including aliases. Otherwise use `Whole`. |
| **H3. A keyed table's index need not match its rows.** | `Keyed.fromTable(keyedStructured(...))` can produce a table indexed under a different interpretation. An insert then creates duplicate scalar keys. A frozen array with a custom iterator reproduces the same defect through `Keyed.make`. | Establish index coherence at construction and conversion. Require that guarantee before using `Rows`. |
| **H4. An `Option` annotation cannot prove identity.** | A synchronous declaration carrying the `Option` representation annotation maps `Some(1)` and `Some(2)` to `Some(0)`. The certifier accepts both rows together. | Require trusted parser identity or conservatively exclude such declarations from key projection. |
| **H5. Equal own keys and prototypes do not establish equal presence.** | A frozen proxy with no own keys reports an optional positive field as present with value `-1`. The incremental step succeeds and the oracle refuses. | Explicitly restrict the admitted value domain or establish the parser's presence and value observations. |

H1 also showed the memo taking the invalid state: a later transition accepted it by identity and refused a shallow copy of it.

Further findings (Mediums):
- **Speculative checks change what is thrown.** A candidate with an invalid first field and a throwing getter in a later filtered field is `Invalid` under the oracle and throws under the certifier. Checking the state before the step can throw during a repair that part (a) takes.
- **L0 needs stronger wording.** Wiping a frozen `Redacted` (`Redacted.wipeUnsafe`) changes the oracle's answer without changing the wrapper's identity. The obligation must cover state held outside the object and the life of cached verdicts.

Verification: 7,560 seeded differential comparisons gave 186 disagreements, all in the numeric-property group; 3,002 persistent-tree comparisons (moves, splits, removals, repeated relabelling) matched a full row scan.

### How each was answered (the design's round-1 revision)

- **H1, H2.** A struct's declared fields are keyed by the property key a value holds them at (a number name as its text). A struct where two declarations name one key is `Whole`, as is a row whose struct is. Probe: `differential.ts` `numeric` and `alias`, `key-alias.ts`, now unsure and refused.
- **H3.** Two parts. `keyedFromRows` reads rows by index, as `partsOf` places them (the custom iterator made the index disagree with the rows: a defect of `Keyed.make` itself, fixed). And a list is `Rows` only between two lists this module vouches for: made from rows here, or by a write from one (`keyedByRows`); a page's table read by `fromTable` is not, since a page may key it otherwise. A new row must also be held by the key `rowKey` reads of it. Probe: `differential.ts` `fromTable` and `iterator`, now refused.
- **H4.** "Parses to itself" admits scalars and unions of them only: no declaration, whatever its annotations. A key field holding an `Option` makes its list `Whole`. Probe: `declarations.ts`, now refused.
- **H5.** For each declared field the certifier reads what the parse reads (`name in`, its value) and what the walk reads (own or not), on both values, besides the own-key and data-property tests. A value whose answers to those reads change from one read to the next (a proxy whose traps are not functions of the target) is outside the oracle's domain (L0), as it is outside part (a)'s. Probe: `differential.ts` `proxy` and `stage.ts` `proxy`, now refused.
- **Speculation.** The check of `before` and the certifier run inside one guard: anything they throw makes the owner unsure, and part (a) answers. `stage.ts` `repair old getter` now succeeds as part (a) does.
- **L0.** Restated: nothing a checked value reaches changes after it is checked, including state held outside it (a `Redacted`'s hidden value, which `wipeUnsafe` clears).

## Round 2, at `76508a911` and the implementation in the working tree

**Verdict: five Highs and three Mediums. The fallback stands; the certifier trusted values a caller can shape.** New probes in `packages/metakit/.r225b2/` (`fields.ts`, `rows.ts`, `trust.ts`, `carried.ts`, `order.ts`); the round-1 probes pass, and a seeded sweep of 7,560 comparisons and 3,002 tree comparisons found no disagreement. Each High starts from a state the oracle accepts and reaches, through `Transition.step`, a state it refuses:

| Finding | Reproduction | Required correction |
|---|---|---|
| **H1. `Fields` still skips declared obligations.** | A stable proxy reports an own `constructor` field as absent through `in`; Effect reads it through `Object.hasOwn` (a name `Object.prototype` holds, `SchemaAST.ts:3502-3512`), and the certifier skipped it. Other proxies hide an own field from `Reflect.ownKeys`, past the walk's data-property test. | Reproduce Effect's own-only rule and check declared own fields independently of `in` and `Reflect.ownKeys`. |
| **H2. Scalar parsing does not establish key preservation.** | A row reports `id: 1` through `in` with no own `id`. `Keyed` holds it under `null`; Effect decodes it to `{ id: 1 }`. Inserting `{ id: 1 }` gives two decoded keys `1`. | Establish that the parser and storage read one key, for every vouched row, existing rows included. |
| **H3. Construction still permits an incoherent index.** | `keyedFromRows` reads by index, but `bulk` calls the input's `slice`, and `pushRows` iterates its result. A frozen array with its own `slice` gives a list keyed by one row and holding another. | Copy into ordinary internal arrays by indexed reads before vouching. |
| **H4. An annotation cannot establish the keyed declaration's meaning.** | A `Schema.declareConstructor` with a keyed list's annotations copied and a parser that refuses two rows: the certifier accepts an insert its parser refuses. | Require the declaration's provenance before `Rows`. |
| **H5. A candidate can supply its own evidence.** | A frozen `Keyed` with an own `rowsSince` returning no rows, or an own `toArray`, hides an invalid row. | Compare through a trusted implementation that verifies both values. |

H1 also put an invalid state in the memo and changed the refusal order (an `Unavailable` became a later owner's `Invalid`). Mediums: **M1**, the stage read the carried owner's place in the state before the step outside the guard, so a throwing getter there threw where part (a) answers; **M2**, the decision row does not yet record L0's obligation; **M3**, `WrittenStage` is published through `@doeixd/metakit/transition`, and the `Keyed` type had gained `rowsSince`.

### How each was answered (`60c890335`)

- **H1.** For each declared field the certifier compares `in`, `Object.hasOwn` and (where own) the data property of both values, and certifies the value wherever either read finds it present, whatever `Reflect.ownKeys` lists. Tests: "H1: a field read as own" and "an own field that is an accessor".
- **H2.** A list is vouched for only where every row it was made with, and every row a write adds, reads each key field alike as an own property and through `in`; then `rowKey` and the parse read one key. Test: "H2: a list holding a row whose key reads otherwise".
- **H3.** `keyedFromRows` copies the rows by index into its own array and keys and places that copy. Test: "H3: a list made from an array whose slice gives other rows".
- **H4.** `Arr.keyed` records each declaration it makes by its `run` (`keyedDeclarations`), with its key and its module's `rowsSince`; a declaration it did not make is `Whole`, whatever its annotations. Test: "H4: a declaration with a keyed list's annotations".
- **H5.** `rowsSince` is the module's function, reached through the declaration's record, and answers only between `Keyed` values it vouches for by identity (a proxy is not one); a `Keyed` is frozen when made. `HeldList` and `Keyed` carry no `rowsSince`. Test: "H5: a list is compared by its module".
- **M1.** The read of the place before the step is guarded too. Test: "M1: what the place held before the step is read only for a shortcut".
- **M2.** Recorded in the decision row. **M3.** `WrittenStage.refusal`'s new parameter is a published change, in the changelog.

## Round 3, after `60c890335` (the builder's adversarial review on Codex's probes)

Codex's third run wrote nine probes in `packages/metakit/.r225b3/` and was then stopped by its provider ("flagged for possible cybersecurity risk") before it reported. The builder ran every probe and reviewed the rest adversarially. **Verdict: five Highs, all fixed; one case put outside the domain.**

- **H1. `setAt` at an index the list holds no row at corrupted the list** (`positions.ts`, `replace.ts`): `-1`, `0.5`, `NaN`, `Infinity`, or any index of an empty list, rewrote some other entry, giving a list whose index and rows disagree (an empty list holding a row; a row held by another's key), which the oracle took and a later insert made a duplicate of. A defect of `Keyed` itself: `setAt` now returns the list unchanged at an index it holds no row at.
- **H2. `move` to `NaN` or a fraction corrupted the list** (`replace.ts`): the list held one row twice. `move` to `NaN` now returns the list, and a fraction moves to its whole part.
- **H3. A structured key built by hand may read fields it does not name** (`structured.ts`): a `KeySelector` whose `rowKey` read an undeclared `alias` keyed rows the parse keys otherwise. `Key.by` records the keys it makes (`madeByKeyBy`), and `Arr.keyed` records its declaration for `Rows` only under a simple key or one of those.
- **H4. A Schema node's arrays may iterate otherwise than they index** (`signatures.ts`): a hand-made `Objects` or `Arrays` with a custom iterator read its fields or rest part one way in the plan and another in Effect's parser. The plan's fields and `positionAst` read by index, as the parser does.
- **H5. A row whose `in` throws made `Keyed.make` throw** (`presence.ts`), where it did not before: the vouching read now treats a throw as "not vouched for".
- **Outside the domain: a row changed in place after a list holds it** (`lifetime.ts`). A row whose key field is changed after `Keyed.make` leaves the list holding it by its old key; the oracle reads its new key, and an insert makes a duplicate. The list itself is already wrong then (`Keyed.get` misses the row), so L0 is restated: nothing a state reaches may change after it is made, a row a keyed list holds included.
- **A further finding of the builder's, on cost: a step from a copy of a state** (the keyed gate's `SetStockQty` steps from `{ inventory }`, a new root each time) checked the whole copy every step, since the memo knew only the root. The check of the state before the step now reads it from what the memo knows, part by part (a struct through its fields, a list through its positions), checking whole only a node that does not split or whose parts are not all there; each object it shows to pass is remembered. It is held to the same lemmas (L1, L2) with every declared field present both ways.

`order.ts` and `trees.ts` (3,002 tree comparisons) agree with the oracle after these fixes. Tests: "the design review's third round" in `test/written-incremental.test.ts`; mutations added for each fix.

