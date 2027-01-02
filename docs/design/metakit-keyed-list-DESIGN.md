# A keyed list held as a table: the design of W12 item 42

**Status:** design note, 2026-12-05 (Fable), with [decision row 143](./metakit/decisions/143.md). Built as item 42 but for the judge; "As built" at the end says where the build departs from this text. It answers part (d) of [W12 item 39](./metakit/workstreams/W12/item-39.md) and is built as [W12 item 42](./metakit/workstreams/W12/item-42.md). Written from item 39's probe record ([`probes/r39-results.md`](./metakit/probes/r39-results.md), read whole), rows 91, 119, 125, 126, 129, 130, 140 and 141, the source of `ops/arrKeyed.ts`, `ops/folds.ts` (`patchFold`), `ops/rows.ts`, `transitionWay.ts`, `pathStore.ts` and `heldForms.ts` at `a9cfea8c2`, and Effect 4.1.4's `HashMap` (`internal/hashMap.ts`), `Chunk`, `Hash`, `Trie` and `Schema.HashSet` source. The probes are in `packages/metakit/.r39k/` (uncommitted) and every number below comes from them, bundled with esbuild and run with Node 26.5.0 on the machine item 39 used, with other agents building beside it (noise about 20 percent; read the shape).

## The problem

A cart of 100,000 lines takes 350 to 480 ms to change one quantity, where 1,000 lines take 4 ms. A keyed write today is a fold over the whole list: `Transition.patch(state.lines, input.id, …)` builds a `patch` fold whose test `row.id == input.id` runs on every row, and the result is a new array of every row. Item 39 measured both halves. The scan reads every row's key (gate G1 asks for none of a sibling's). The copy alone is linear too: a hand-written `findIndex` and `slice` with no interpretation at all is still 112 times slower at 100,000 rows than at 1,000, and gate G4 allows 2. So no lowering and no renderer can fix it while the state holds a plain array.

## The idea

**A keyed list is a table with a primary key.** The host holds it the way a database holds a table: an index from key to place, and the rows in order in a structure that can replace one row without copying the others. Every reader still reads it as the list it is today. And a fold whose test pins the declared key to a value that does not depend on the row is what a database calls an index probe: it reads, writes or drops the one row at that key. That is already the meaning of such a fold on a list whose keys are unique; what changes is only that the evaluator can find the row without looking at the others.

Nothing new is added to the term language. The node a keyed write builds stays the `patch` fold it is now, with the same hash, the same SQL and the same proof. What changes is the value the state holds, and one fact the evaluator reads off a node it already has.

## What was measured

Six candidate held forms, written as plain code beside MetaKit (`forms.ts`), each checked against the plain array on every operation at 2,000 rows before timing, then timed at 1,000, 10,000 and 100,000 rows (`run.ts`, output `out-run.txt`). Microseconds per call, median of 21 batches (9 at 100,000):

| Form | write one row by key | read by key | iterate in order | build from an array | append | remove by key | row at index | equality and hash of two builds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A. plain array (today) | 6.2 / 58 / 1,047 | 5.3 / 50 / 943 | 18 / 80 / 1,235 | 1.1 / 9 / 276 | 3.6 / 24 / 556 | 37 / 180 / 2,442 | 0.1 | 82 / 732 / 20,835 |
| B. `HashMap` key to row, plus an array of keys | 1.5 / 0.6 / 1.3 | 0.2 / 0.1 / 0.2 | 167 / 1,344 / 65,325 | 666 / 5,038 / 141,286 | 4.7 / 26 / 679 | 20 / 168 / 3,006 | 0.3 to 1.2 | 198 / 15,875 / 230,496 |
| **C. `HashMap` key to order key, plus a persistent B-tree order key to row** | **0.6 / 0.5 / 1.4** | **0.2 / 0.2 / 0.5** | **28 / 95 / 1,349** | 283 / 6,180 / 139,097 | **4.0 / 3.3 / 3.5** | **5.6 / 4.7 / 2.1** | **0.1 to 0.6** | 166 / 1,149 / 25,406 |
| D. 32-way persistent vector, plus a `HashMap` key to position | 0.9 / 0.7 / 0.7 | 0.2 / 0.2 / 0.3 | 17 / 103 / 1,233 | 444 / 6,351 / 100,142 | 1.6 / 0.9 / 2.0 | 530 / 7,089 / 131,316 | 0.1 to 0.6 | 146 / 1,000 / 24,074 |
| E. `HashMap` key to `{ order key, row }` alone, sorted when read in order | 2.1 / 0.8 / 0.7 | 0.2 / 0.1 / 0.1 | 28 / 68 / 789, but 451 / 3,240 / 80,421 after a write | 327 / 6,585 / 114,648 | 0.6 / 1.0 / 1.8 | 0.7 / 1.4 / 1.3 | 0.1 (after the sort) | 60 / 997 / 21,342 |
| F. Effect `Chunk` | 19 / 55 / 760 | 7 / 44 / 513 | 29 / 266 / 2,188 | 0.9 / 0.4 / 0.4 | 1.4 / 0.2 / 0.2 | 21 / 135 / 1,916 | not measured | 135 / 1,216 / 27,910 |

Memory, at 100,000 rows with the rows themselves shared and not counted (`--expose-gc`, heap after collection): the plain array holds 8 bytes a row, B 134, C 148, D 136, E 166. One keyed write keeps 1,155 to 1,573 bytes beside the value it was made from in B to E, against 800,123 for the plain array and 800,297 for `Chunk`.

Building the index (`build.ts`, `out-build.txt`): Effect's `HashMap.fromIterable` copies a path for every entry it adds (`internal/hashMap.ts:921-933` passes no edit token), 138 ms at 100,000 keys; `HashMap.mutate`, which edits in place while building, takes 52 ms; a JavaScript `Map` 13 ms; and decoding the same 100,000 rows through `Schema.Array(Line)` takes 53 ms. So a held form built with `mutate` costs about one Schema decode more than today, once, when the state is decoded.

The step itself (`step.ts`, `out-step.txt`): the cart's own `SetQty` and `Add` transitions, with MetaKit's `evalNode` evaluating each transition's write nodes (the key value once, then each written field against the one row), on form C in place of the `patch` fold's scan. `Add`'s guard was read at the pinned row by a few lines of plain code, not by `evalNode`, so its column is a floor for the guard:

| rows | `SetQty`, keyed | `Add`, keyed (the guard at the pinned row, then the patch) | `SetQty` today (`Transition.step` on an array) | a step that writes one scalar (`Bump`, today) |
| --- | --- | --- | --- | --- |
| 1,000 | 4.9 | 7.6 | 2,915 | 6.3 |
| 10,000 | 1.8 | 2.0 | 24,861 | 4.3 |
| 100,000 | 2.1 | 4.0 | 347,000 to 477,000 (item 39) | 3.3 |

Read with the `Bump` column, which is everything else a step does (admission, the record checks, storing along the spine): a keyed step would be about 5 to 12 microseconds at every size, so 100,000 rows cost about what 1,000 do.

What each candidate taught:

- **A plain array (A) and `Chunk` (F) are linear in the write**, as item 39 found. `Chunk.replace` and `Chunk.modify` convert to an array and back (`Chunk.ts:4331-4458`), so Effect's sequence type is no persistent vector.
- **A hash map alone (E) writes in constant time and loses the order.** Every read in order after a write sorts the rows again: 80 ms at 100,000. A list's order is data (`Transition.move`, `setAt`, `Arr.at`), so it cannot be recovered by sorting on read.
- **A key index beside an array of keys (B)** copies the key array on every append and removal, and reading in order looks every key up again: 65 ms at 100,000.
- **A persistent vector by position (D)** writes in place by position, but a removal or an insertion shifts every later position and the key-to-position index must be renumbered: 131 ms to remove one row of 100,000.
- **An index to a stable order key, and the rows in a persistent tree ordered by that key (C)**, is the only form flat in every operation: write, read, append, remove and the row at an index are all within a few microseconds at every size, and iterating costs what an array does. A removal or an insertion changes no other row's order key, which is what D lacked.
- **Equality and hash** cost the same in every form (they visit every row once; most of the time is Effect's `Hash.hash` of each row), and two builds of one content with different histories, so different tree shapes, were equal and hashed alike in every form.

## The held form

A keyed list is held as a value of a new class, `Keyed<Row, K>`, made of two parts:

- **An index**: Effect's `HashMap` from the key's value to an order key. Effect's structure is used because its meaning is ours here: a key is a scalar (a finite number, a text, a boolean, or a literal), and on scalars Effect's `Equal` and `Hash` agree with MetaKit's key equality once the key is normalised the way `eq.is` normalises it (`Node.textIdentity`: well-formed text; `-0` is already equal to `0` in Effect, checked). Where they part, MetaKit refuses first: `NaN` and a text holding NUL are refused as keys by `Node.refusedForEquality`, as `Arr.uniqueBy`'s check refused them (now `Arr.keyed`'s, item 42), though Effect would accept them; and Effect compares text by code units without normalising (`Equal.equals('é', 'é')` is false, checked), so the key is normalised before it reaches the map.
- **An order**: a persistent B-tree of fan-out 32 from order key to row, each node holding its children's sizes so the row at an index is found in O(log n). This part is MetaKit's own, about 200 lines. Effect 4.1.4 ships no persistent ordered map: `SortedMap` and `RedBlackTree` are not in 4.x (`grep` of `effect/src` finds neither), `Trie` is a map kept in the order of its text keys, not an order the list chooses, and `Chunk` copies. If Effect ships an ordered map again, it replaces this tree.

An order key is a number that says where a row sits and nothing else: it is not part of the value. A list built from an array numbers its rows 0, 1, 2 and so on; an append takes the largest plus one; a prepend the smallest minus one; an insertion between two rows takes their midpoint. When a midpoint equals one of its ends (after about fifty insertions at one place), the whole order is renumbered, O(n) once. That bound is amortised and item 42 measures it on the worst pattern, repeated insertion at one interior position; if it is too slow, order keys become variable-length (fractional indexing), which keeps every operation O(log n) at the cost of a longer comparison.

What each operation costs, and which reader asks for it:

| Operation | Cost | Asked by |
| --- | --- | --- |
| the row at a key | O(log₃₂ n) index, O(log₃₂ n) tree | a pinned `find`, `any`, `every`; `Arr.byKey`; item 39(c)'s keyed input |
| replace the row at a key | the same, plus a path copy of the tree | a pinned `patch`; `Machine.each`'s writes |
| drop the row at a key | the same, plus an index removal | a pinned `keep` of the rest (`Transition.remove`) |
| add a row at the end, or after a missing key | O(log n) | `Transition.append`, `insert` |
| move a row by key to an index | O(log n) | `Transition.move` |
| the row at an index, or replace it | O(log n) by the sizes | `Arr.at`, `Transition.setAt` |
| length | O(1) | `Arr.len` |
| every row in order | O(n) | every other fold; equality; encoding |
| build from an array | O(n) with `HashMap.mutate` | decoding the state |

**Uniqueness becomes a property of the value.** Every write that would give two rows one key is refused where it is applied (an append or a `setAt` of a key already held, a patch that changes a row's key to one already held), with the reason `duplicate-key`, so an evaluated step can never hold a duplicate. Today nothing refuses it until the state is decoded again, and item 30's done-when asks for exactly this refusal. The prover's assumption that two elements with one key are one element (item 30(c)) is then a fact of every state the evaluator produces; rule 24 still asks for the generated test that holds it.

## The declaration: `Arr.keyed`, which replaces `Arr.uniqueBy`

```ts
const Lines = Arr.keyed(Line, line => line.id)
```

`Arr.keyed(Row, selector)` is a Schema whose type is `Keyed<Row, 'id'>` and whose encoded form is `ReadonlyArray<Row's encoded form>`. It is built as Effect builds `Schema.HashSet` (`Schema.ts:16144-16188`): a declaration with a representation identity (`metakit/keyed`, payload the key field's path), decoded from an array checked for unique keys, encoded to the array, with an arbitrary and an equivalence. So JSON, a stored row (row 119: Entity reads the encoded side), a bundle and a checkpoint all see the array they see today, and only the host value changes.

The key is chosen by a typed field selector, never the string `'id'` (rule 22), and must be a scalar field; a struct or list key is a definition-time error (rule 11). A composite key is a tuple of scalars when a build needs one; nothing needs one yet.

**The name.** The successor sketch wrote `Arr.keyed`; item 30 built `Arr.uniqueBy`, a check on a `Schema.Array`. The declaration is no longer a check: it says what the list is and how it is held. `uniqueBy` goes, with no alias (one way; nothing outside `packages/metakit` uses it, checked by `grep` across `packages/` and `examples/`), and `Arr.byKey` keeps its name. `Schema.Array(Row).check(Schema.isUnique())` stays what it is: a plain list with a check.

**A start value** is a `Keyed` too: `Keyed.empty(Lines)` and `Keyed.make(Lines, rows)` from `@doeixd/metakit/keyed` (rule 29: a module with an entry of its own), `Lines` the Schema `Arr.keyed` returned: only the Schema knows the key, and passing the field as a string would break rule 22. The sketch's cart writes `start: { lines: [] }`; with this design it writes `start: { lines: Keyed.empty(Lines) }`, one more name in the same import. The alternative, letting `start` take the encoded form, would make `start` read differently from every other value of the state, so it is not taken.

## One type or two

**For readers, one type with a recorded fact; for the host, two representations chosen by the Schema.** Every reader of a term sees a list, as row 125 decided: the key is a fact on the Schema, read by the readers that use it. In memory, a list declared with `Arr.keyed` is a `Keyed` and any other list is an array, in the way that `Schema.HashSet` holds a `HashSet` while a reader sees the canonical list (rows 125 and 126). It is a held form, an entry of `heldForms.ts`'s table beside `Set`, with one difference that matters: a set is read as its list by converting it, and a keyed list must not be, or every read would be O(n) again. So the evaluator reads a `Keyed` in place, through a small protocol both representations answer: its length, the row at an index, every row in order, and, for a `Keyed` only, the row at a key, a replacement, a removal and an insertion.

The protocol lives with the value (rule 27: what is known about a thing travels with it; rule 26: values never import readers). The evaluator calls the methods a list value carries and gives an array a default implementation of the first three, so it imports nothing of `Keyed`, and a page with no keyed list keeps neither the tree nor Effect's `HashMap` (rule 14; row 141's budget per use holds it with a fixture).

Which operations keep a `Keyed`: those that change rows by key or by index (a pinned `patch`, a pinned removal, `append`, `insert`, `move`, `setAt`) return a `Keyed`. Those that build a new list from scratch (`keep` by a test not pinned, a `map`, a concatenation) return an array, as they do today, at the O(n) they already cost; a write of an array to a path whose Schema is keyed builds the `Keyed` there, at the same O(n). A `Keyed` value carries its own key field, so a step never needs the Schema to know it (item 41(i): the step holds no Schema), and an array written where a keyed list is held is rebuilt by the list held there; the write records nothing.

## A keyed write as a node

**The node does not change.** `Transition.patch(state.lines, input.id, row => ({ qty: input.qty }))` builds the `patch` fold it builds today: `Rows { fold: patch, over: List(state.lines), where: is(each.id, input.id), set: [[qty, input.qty]] }`. What a reader needs to see an index probe is already in the node, and `wayOf`'s `patch` case already recovers it (`transitionWay.ts`, the `Rows` branch: the key field, the value node, and that the value reads no row).

**The pin.** A fold's test pins the key when its test is `is(each.k, v)`, or a conjunction with that as a member whose other conjuncts cannot refuse (`false and x` is refused where `x` is, so a probe of one row would answer where a scan refuses), where `k` is the list's declared key and `v` reads no element of any fold inside it (`Node.unbound(v)` is none, the test `wayOf` already makes). A pinned test selects at most one row of a list whose keys are unique, the row at `v`. This holds on the meaning of the fold, not on how the list is held: it is the same statement for an array with unique keys, a `Keyed`, a SQL table and the prover's bounded list. It is computed once per node, at construction, and kept with the node in a `WeakMap` as `wayOf`'s answer is.

How each reader reads it:

- **The evaluator** (`evalNode`, rule 1's reference). On a `Keyed` and a pinned fold, it evaluates `v` once and asks the list for the row at `v`. `patch` gives the list with that row replaced, `keep` of the rest (the removal) the list without it, and `find`, `any`, `every` and `count` read that row alone. On an array, or on a fold that is not pinned, it runs the fold as now. The two must agree, so a generated test runs every fold of the conformance shapes on an array and on the `Keyed` built from it and compares the results (rule 24). This removes item 39's per-row costs from a keyed step entirely, since the `withEach` copy, the per-element `Map` and the repeated read of `input.id` happen once.
- **The judge** (partial values). A partly known keyed list is the rows known by key, with `whole: false`, the form a related row's slot has today (`ops/rows.ts`, `elementsOf`'s `Related` case). A pinned fold over it is answered from the row at `v` when that row is known, and is `Unknown` when it is not; an unpinned fold over a list that is not whole is `Unknown`, as now. This is the form a resumed page's slice takes for a keyed list (item 14): the rows the page's controls can name, and nothing else.
- **SQL.** The node lowers as it does: a pinned test is `WHERE id = ?`. A keyed list is a table whose declared key is its primary key, which is what a database turns into an index probe; MetaKit itself generates no DDL (no `PRIMARY KEY` in `src`), so where a table is made from the Schema, its maker reads the key from `metakit/keyed`.
- **The prover.** The node it encodes is the same. Under the uniqueness assumption a pinned fold is a select of at most one element, which the bounded-list encoding may use to cut a fold to one element; this is an optimisation the prover may take after item 30(c)'s test holds the assumption, and soundness does not depend on it.
- **The step, its footprint and its delta.** `wayOf` reads the write as `patch { key, value, set }` today; with the index the step reads the row before and makes the row after without a diff, which is row 91's change of a keyed collection, `{ key, before, after }`, and `stepObserved`'s `keyed-field` write. A maintained total (item 1, item 24(b)'s keyed map) then moves by one row: this is how G1's "the total changes by one price, no other row is read" is met, and it needs no aggregate kept inside the tree.
- **Hashes and bundles.** A definition's hash is over its nodes (row 140), and the nodes do not change, so no definition hash changes except where a Schema interface names the key: `metakit/uniqueBy` becomes `metakit/keyed`, and a keyed list's interface is a declaration rather than a checked array. A value's canonical form is its encoded form, the array in order: `Keyed`'s JSON form, its `Equal` and its `Hash` all read the rows in order and nothing else, so two lists with the same rows in the same order are equal and hash alike whatever tree shape and order keys their histories gave them (the probe built each form twice by different histories and compared). The hash is computed on first request and kept by Effect's own cache of object hashes (`Hash.ts:131`), so it is O(n) once per value, as an array's is.
- **Lowering (item 13).** A lowered keyed step is one call, `lines.modify(key, f)`, where today it would be a scan and a copy.
- **foldkit-remote's rows** are keyed by id and their changes are `RowDelta { key, before, after }` (`remote/src/maintained/deltas.ts:46-51`), the same change, so a keyed list and a Remote collection meet without conversion. Moving Remote's own row store onto `Keyed` is possible and is not part of this item.

## Why not a new node

Three designs that add vocabulary were weighed and rejected.

- **A source variant, `RowsOver.Key(list, v)`**, the rows of a list at a key. It says what the pinned test already says, so a fold could be written two ways with two hashes and two lowerings for one meaning; and a removal by key, which keeps the rest, does not fit a source that selects the row. Rule 8 and the de-slop rule against two ways decide it.
- **Keyed operators**, `arr.getKey`, `arr.patchKey` and so on, as `Call` nodes. A patch's written fields read the row, which needs a binder, which only a fold has; the operators would be folds under another name.
- **A key as a path segment**, `state.lines[key = input.id].qty`, so a keyed write is a field write at a deeper place. It is the most attractive for footprints and for item 39(c)'s `row`, but it turns `Path`, a leaf in every reader, into a node with a child expression, across the evaluator, the judge, both SQL dialects, the prover, the footprint, the hash and the codec. The pin gives the same row with no new node. Item 6 (lawful focus through a keyed path) is where this returns if a keyed focus needs a place a pin cannot name.

## The gates

- **G4, a flat step:** met by the probe's emulation. `SetQty` is 4.9, 1.8 and 2.1 microseconds at 1,000, 10,000 and 100,000 rows for the keyed write, beside about 3 to 6 for the rest of a step; today it is 2.9 ms, 25 ms and 350 to 480 ms. Item 42 is done when `Transition.step` itself shows it.
- **G1, a count:** a pinned write reads one row and evaluates no sibling's key (the index compares keys inside the map, never a row); `Add`'s guard, written today as `any(lines, row => row.id == input.id and row.qty < row.stock)`, is pinned by its first conjunct and reads the one row. The total is item 1's.
- **G10, the same on resume:** the slice is the known rows by key, and the judge answers a pinned fold from them.
- **Frame budget at 1,000 rows:** today's step alone is 3.5 to 6.5 ms; keyed, about 10 microseconds.

## What it costs and what it breaks

- **Memory:** about 150 bytes a row for the index and tree beside the rows, 14 MB at 100,000 rows, where an array holds 8 bytes a row. A write keeps about 1.4 kB, where an array's keeps 800 kB.
- **Decoding:** building the index costs about one more Schema decode of the list (52 ms against 53 ms at 100,000 rows), once.
- **`Arr.uniqueBy` is removed** for `Arr.keyed`, with a new representation identity; the interface hash of every state Schema with a keyed list changes, and no other hash does. Inside the repository this touches `ops/arrKeyed.ts`, `ops/arr.ts`, `schemaChecks.ts`, `transitionLists.ts` and four test files; no other package or example uses it.
- **A keyed list in host code is a `Keyed`, not an array.** Code that calls `.map`, reads `.length`, indexes `lines[0]` or compares a state with `toEqual([...])` changes to `Keyed.toArray`, `.size` or iteration. No example declares a keyed list today, so the cost is in MetaKit's tests and the sketch.
- **The evaluator reads lists through the protocol.** `elementsOf` (which every fold reads) and the nine list operators of `ops/arrIndex.ts` and `ops/arrOps.ts`, `readAt` and `storeAt` with an index segment, `stepObserved`, the conformance generators (which draw a `Keyed` for a keyed Schema through its arbitrary) and `heldForms.ts` change. No reader's answer changes, which the generated agreement test holds.
- **Size:** one new module of about 400 lines (the value, its tree, its Schema), changes in about fifteen source files of `packages/metakit`, the pin in one place, and tests: the agreement test, the duplicate-key refusals, the step-time test at three sizes, a type test, a byte fixture. One package; a week of ordinary work after the design.

## Not decided here

- Moving foldkit-remote's row store onto `Keyed`.
- Keyed sets and maps (item 30(d)): a `ReadonlyMap` with scalar keys is the same structure without an order, and may become `Keyed` without the tree once item 30(a) has read its codec.
- Whether `Machine.each` should take the keyed list's declared key by value in place of its own selector: it should (row 125(b)'s rule), and that is item 30's.

## As built (2026-12-05, W12 item 42)

The build follows this note but for four points, recorded in [row 143](./metakit/decisions/143.md) and measured in [item 42](./metakit/workstreams/W12/item-42.md):

- A start value is `Keyed.empty(Lines)` and `Keyed.make(Lines, rows)`, not `Keyed.empty` and `Keyed.make(rows)`.
- A conjunction pins a row only where its other conjuncts cannot refuse (`Kind.cannotRefuse`), not unconditionally. The cart's `Add` still pins.
- An array written over a keyed list is rebuilt by the list held there, so no write records that its target is keyed.
- `duplicate-key` is a new reason of `Node.Refusal`.

`Arr.uniqueBy`, `UNIQUE_BY_ANNOTATION_KEY` and `KeyedArraySchema` are gone with no alias; `KeyedSchema` and `KEYED_ANNOTATION_KEY` replace them. The judge (part (e)) waits for item 14.
