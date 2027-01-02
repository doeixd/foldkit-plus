# Part (b), first optimization: the `Written` stage checks what a step changed · design, 2026-12-13

For [row 225](../decisions/225.md) B and W12 [item 66](../workstreams/W12/item-66.md) (b). Part (a) is built: the `Written` stage (`src/writtenStage.ts`) runs the whole-check oracle (`src/wholeCheck.ts`: one Effect parse, then the decoded-form walk) on every owner's value after every step. That is sound and slow: a one-row write into a keyed list of 100,000 rows costs about 120 to 130 ms, against 6 to 11 µs before item 66 (row 225 C), and three time gates are skipped until part (b) (`each-step-time`, `keyed-step-time`, `lowered-step-time`).

## The idea

A Schema's check of a value reads only that value. A step leaves most of its state the same objects it began with: a write copies the spine from the root to the place it writes and shares the rest. So when the state before the step is known to pass an owner's whole check, the stage only has to check what is new, plus every node above it whose check reads across its parts, which it checks whole.

The optimization never refuses on its own. It either *certifies* that the candidate passes, or it is *unsure*, and then the stage runs part (a) on that owner and takes its answer. So the verdict, the first refusal, `at`, `origin`, `Unavailable` and the order of owners are all part (a)'s, and the one claim to prove is:

> **Claim.** If the owner's value before the step passes the whole check of its type `T`, and the certifier passes on (before, after), then the whole check of `T` passes on after.

## The plan, made at binding

For each type-side AST node an owner's Schema holds, `planOf(ast)` says how its check splits. It is computed once per node (a `WeakMap` from AST to plan), eagerly from the owner's root when the transition is assembled, and lazily under a `Suspend` (a recursive Schema), so a step only reads it. A node is one of:

- **`Fields`**: a struct (`Objects`) with no checks of its own (`ast.checks === undefined`), no index signatures, and no two declarations of one property key (a number name is its text, as a value holds it; review H1, H2). Its check is: the value is a non-array object; each declared property present (`name in value`) parses under its type, and an absent one is optional; and decoded form: a plain object whose own keys are all enumerable data properties, each present declared field walked under its type.
- **`Items`**: a tuple or list (`Arrays`) with no checks of its own. Its check is: an array; each position, from 0 to the length, parses under the AST its index and the length give (`positionAst`), with Effect's rules for missing and excess positions; decoded form: `Array.prototype`, each index a data property, walked under its position's AST.
- **`Rows`**: a keyed list declaration with no checks of its own, made by `Arr.keyed` (found by the declaration's parser, `run`, which every copy of the node keeps and an annotation copied onto another declaration cannot claim; review round 2, H4), whose key reads as stored (below). Its check is the declaration's parse (`ops/arrKeyed.ts:318-336`): a whole `Keyed` with the declared key field and structuredness; the rows parse as `Array(rowType)`; and `keyedFromRows` of the *decoded* rows succeeds (their keys are keyable and distinct). Decoded form: a whole held list, each row walked under the row's AST.
- **`Whole`**: every other node. A union (the member can change), a declaration other than a keyed list (`Option`, a declared set, a map, `Redacted`, a class), a node with checks (a struct filter, a list rule, a refinement), a record with index signatures, and the leaves.

**The key reads as stored** when the key is a simple field or a structured key `Key.by` made (`madeByKeyBy`: a key built by hand may read fields it does not name; round 3 H3), the row struct declares no property key twice and every field the key reads (the declared field, or a structured key's `fields`) is a declared property whose type parses to its input: a string, number, boolean, literal, template literal, enum, null or undefined node with any checks, or a union of them. No declaration counts, whatever its annotations say: a declaration's callback chooses its output (review H4), so a key field holding an `Option` makes its list `Whole`. Then a decoded row's key equals its stored row's key, which part of the soundness argument needs. `Arr.keyed` already requires a scalar key field (`scalarKey`), so every keyed list built today passes; the condition is checked rather than assumed, and a list that fails it is `Whole`.

## When "before is valid" holds

Never by assumption. The stage keeps a verdict memo: for each owner's type AST, a `WeakSet` of the objects the oracle (or the certifier, which implies it) has passed under it. Before the certifier runs for an owner:

1. `before` is the value at the owner's place in the state the step began from, read as part (a) reads the candidate (`ownedAt`).
2. If `before` or the candidate's value there is not an object, or the place holds nothing before the step: part (a) for that owner.
3. If `before` is in the memo for `T`: the certifier runs.
4. Otherwise the stage checks `before` once, reading it from what the memo knows part by part (round 3): a `Fields` node through its declared fields, each present both ways, and its own keys' data properties; an `Items` node through its positions, where it holds each required one; every other node, or one whose parts are not all there, by the oracle. Each object it shows to pass joins the memo. If `before` passes, the certifier runs; otherwise part (a) runs on the candidate. (So a step from a copy of a state, a new root over known parts, checks only the root.)
5. Whenever the stage's answer for the candidate is a pass (certified, or by part (a)), the candidate's value joins the memo.

So "valid before" means "this exact object passed the oracle under `T`, now or in an earlier step". The cases the brief names:

| Where the state comes from | What happens |
|---|---|
| A step of the same machine, the common case | The previous step's candidate passed the stage, so it is in the memo: the certifier runs. |
| A machine's start, a SQL row, an authority's install (entries that decode and check) | The entry's object is not in the memo (entries check with their own oracle call). The first step checks it whole once (step 4); later steps from it, or from what it leads to, are certified. |
| Replay on the same or another base | A restored state is a new object the codec built. It is checked whole at its first step (step 4). A replayed step runs the stage like any other. |
| An observed step (`Machine.stepObserved`) | The same stage; the observed-domain check (row 227 A) runs as before. |
| A restored checkpoint | A new object: checked whole at its first step. |
| A state a caller built and passes to `Transition.step` directly | Checked whole once at its first step. Stepping many times from one state (a guard asked of many messages) pays it once. |
| A state that fails its check | Not in the memo. Each step from it runs the oracle on it and then part (a) on the candidate: twice part (a)'s cost, and the same answer. |
| Two transitions over one Schema | One memo per type AST, which `SchemaAST.toType` gives once per Schema node, so a state one transition left is known to the next. |
| A carried owner at a row (`Machine.each`) | The memo is per type AST, not per place: the row object passed under the row's Schema in an earlier step, or is checked now. |

## The certifier

`since(plan, before, after)` answers *pass* or *unsure*:

- `Object.is(before, after)`: pass.
- `Whole`: the oracle on `after` at this node; pass if it passes, otherwise unsure.
- `Fields`: unsure unless all of these hold:
  - `after` is a plain object with the same prototype as `before`;
  - `after` has the same own keys as `before` (`Reflect.ownKeys`: the same count, and each of `after`'s an own key of `before`), every one an enumerable data property;
  - for each declared field, every read the parse and the walk make of it answers alike on both values, whatever the own keys listed: `name in` (the parse's presence), `Object.hasOwn` (the parse's presence for a name `Object.prototype` holds, and the walk's), and, where it is own, a data property (review H5, and round 2 H1).

  Then each declared field present either way whose value is not `Object.is` its value before recurses into its type's plan. An undeclared key needs nothing more: the parse ignores it, and the walk needs only a data property, checked above.
- `Items`: unsure unless both are arrays with `Array.prototype`, of the same length, and every index of `after` is a data property. Then each index whose value changed recurses into the plan of `positionAst(index, length)`.
- `Rows`: unsure unless `after` is a held list with the same prototype as `before`, `whole`, with the declaration's key field and the declaration's own structured key (the same object, not only "both structured": the declaration keys decoded rows by its own). Then the declaration's own module (`rowsSince` in `keyedList.ts`, reached through the declaration's entry, never a method the value carries; round 2 H5) lists the rows of `after` that are not rows of `before`: it walks `after`'s persistent tree, skips every subtree that is a node of `before`'s tree (found on `before`'s path to the subtree's first order key), and in a leaf keeps a row unless `before` holds that same object under the same key. It answers none (unsure) unless both lists are `Keyed` values the module vouches for, by identity (so a proxy of one is not): made from rows by `keyedFromRows`, which copies them by index into its own array before it keys or places them (review H3, round 2 H3), or made by a write from a vouched list, and in either case only where every row added reads its key fields alike as own properties and through `in` (round 2 H2: the list keys a row by its own fields, a parse by `in`). A page's table read by `fromTable` is not vouched for, since a page may key it otherwise. Each `Keyed` is frozen when made, so nothing replaces its tree or adds a method after it is vouched for. Each listed row must also be held by the key `rowKey` reads of it. Each listed row must pass the oracle under the row's type (the parse of `typeParameters[0]`, then the walk under the row's position AST).

Unsure anywhere makes the owner unsure, and part (a) runs on it whole. Reading what the place held before the step, the check of `before` and the certifier are speculative, so they run inside guards: anything they throw (a getter, a defect) makes the owner unsure (round 2 M1), and part (a) gives the answer and throws what it throws (review M1).

### Why identity, not the write's targets

The brief suggested a plan of which checks each write path can reach. A keyed patch, insert or remove writes the whole list (its target is `lines`, its value the list after), so a target says nothing about which row changed; a hold write rebuilds the value at its target. What every write leaves is the same objects where it changed nothing, and comparing objects costs what the write already paid: a struct on the spine was copied key by key, a plain array element by element, and a keyed list along one tree path. So the certifier reads the values, not the writes, and needs nothing from the transition beyond the state it began from.

## Soundness

By induction on the descent, with these lemmas. Each node kind's lemma states what Effect's parser and the walk read there, from the source cited.

- **L0, a check reads its value.** The oracle's domain (row 225 A) is pure, synchronous and total: its verdict on `v` is a function of what `v` reaches, and every read of `v` answers alike each time (a proxy whose traps answer otherwise is outside it, as it is outside part (a)). And a state is a value: nothing a state reaches changes after it is made (a row a keyed list holds included: changing its key in place already leaves the list holding it by its old key; round 3), including state held outside the object (a `Redacted`'s hidden value, which `Redacted.wipeUnsafe` clears; review M2). Then `Object.is(before, after)` gives the same verdict, and a memo entry stays true. *This is a new obligation on callers,* stated in the decision row: part (a) would catch a state mutated in place at the next step, because it re-reads every part; the certifier does not. MetaKit already relies on it (`KeyedTable` caches its rows array, "a table never changes"; Effect's `Equal` and `Hash` read values as fixed).
- **L1, `Fields`.** Effect's struct parser without index signatures, under default options (`SchemaAST.ts`, the fast path after "a struct without index signatures"), reads `name in record` for each declared property and runs that property's parser on its value; it ignores other keys; the node's checks run on the output, and here there are none. The walk reads own declared fields (`Object.hasOwn`, a data property, walked) and requires every own key to be a data property. The certifier makes the same reads of both values for every declared key (the property key a value holds it at), so presence and ownness are unchanged, and a present value is either the same (same verdict, L0) or certified. Unchanged values give unchanged verdicts (L0); changed declared values are certified below; changed undeclared values are read by neither check beyond the data-property test. So the node's verdict on `after` is a pass.
- **L2, `Items`.** Effect's array parser (`SchemaAST.ts`, `Arrays.getParser`) reads the length and each position under the parser its index and the length choose; with no checks of its own, nothing else. The walk reads `Array.prototype`, each index's data property and position. The same length gives the same position ASTs and the same rules for missing and excess positions.
- **L3, `Rows`.** The declaration's parse (`ops/arrKeyed.ts:318-336`) fails unless the value is a whole `Keyed` with the declared field and structuredness; it parses the rows as `Array(rowType)`, which has no checks, so row by row; and then, because a struct's parse always returns a new object, it calls `keyedFromRows` on the decoded rows, which fails on an unkeyable or a repeated key. The walk reads a whole held list and each row. In `after`:
  - every row is a row of `before` (it passed there, L0) or a listed row (certified);
  - a decoded row's key equals its stored key, because every field the key reads parses to its input (the bind-time condition);
  - the stored keys are keyable and distinct, and each row is held by the key its parse reads: a vouched list is made by `keyedFromRows` (which reads each row's key from the row at the index it places it, from its own copy of the rows) or by a write from a vouched list (`append` and `#rewrite` read the new row's key and refuse one another row holds; `remove` and `move` keep keys), and every row it holds reads its key fields alike as own and through `in`, so `rowKey` (own) and the parse (`in`) read one key; `rowsSince` answers only between vouched lists, by identity, frozen when made, and checks each new row is held by the key `rowKey` reads of it; the `Keyed` constructor is not exported.

  So `keyedFromRows` of the decoded rows succeeds, and the node passes. Skipping a subtree is sound because a node of `before`'s tree holds rows of `before` only.
- **L4, `Whole`.** The oracle at a node gives that node's verdict in the reference: a node's parse and walk read only the value at it, so it is the same whether it runs inside its parent's parse or alone.

A struct or list with a filter, a union whose member could change, or a declaration that computes its output (the fifth review's H1 cases) is `Whole`: its own oracle call reads its projections. A `Fields` or `Items` node has no checks, so it reads no view; only its children's verdicts, which are context-free.

The memo holds only objects the oracle passed, or the certifier passed under a memo entry for `before`; by induction on steps, every entry passes the oracle.

## What it costs

- A step whose `before` is in the memo: for each owner, the spine from its place to each change, comparing each struct's own keys and each changed array's elements by identity, plus the oracle on each changed leaf or `Whole` node. A keyed write: one tree path, about `32 × depth` identity tests and 32 key lookups, and the oracle on one row.
- A struct filter, a list rule or a union on the spine checks that node whole: its cost is that subtree's part (a) cost. A large keyed list under a union or a filtered root struct is not helped (see *Left for later*).
- The first step from a state not in the memo: one oracle run on `before`, then the certifier. Every step from a state that fails: twice part (a).
- Memory: one `WeakSet` entry per owner value checked, released with the value.

## Cases a reviewer should attack

Each is a candidate unsound case: a write that changes a check's answer and is not re-checked.

1. A changed key the struct does not declare, under a struct whose Schema refuses excess keys (Effect's `onExcessProperty: "error"` passed as an option, or an annotation).
2. A declared field present on the prototype, not as an own key, and a write that adds it as own (or a `null`-prototype `before` and a spread `after`).
3. A field that becomes an accessor with the same value.
4. An array whose length changes so that a rest part's tail moves; a hole; an extra non-index own key.
5. A keyed write that changes a row's key to another row's key; a key field whose parse projects; a structured key whose `unchanged` is wrong; a row whose decoded key differs from its stored key.
6. A keyed tree whose split or relabelling makes `rowsSince` skip a changed row; a removed row that a list rule needed (`minItems`).
7. A union above the change whose accepted member changes; a `oneOf` that now matches two.
8. A filter on an ancestor that reads the changed field through a projection.
9. A `Schema.Class` instance on the spine; an `Option` or a `Redacted` holding the change; a declared set.
10. A state mutated in place after it was checked (L0's obligation).
11. A filter that is not pure (reads a clock); an `Unavailable` check in an unchanged subtree.
12. A memo entry made under one Schema read under another with the same AST (a lifted or projected owner, `holding`'s cut Schemas, an owner place that moved).
13. A recursive Schema whose plan is built lazily.
14. An owner whose place held nothing before the step, or held a different kind of value.
15. An entry or a replay that installs an object the memo already holds under a different meaning.

## Revisions

- **Round 1** ([review](./design-review-225b-2026-12-13.md)): five Highs and two Mediums, each answered above where it is cited (H1 to H5, M1, M2).
- **Round 2**: five Highs and three Mediums, each answered above where it is cited ("round 2"). L0's obligation is recorded in the decision row (M2).
- **Round 3** (Codex stopped by its provider; the builder ran its probes): five Highs, fixed (`Keyed.setAt` and `move` at an index the list holds no row at, hand-built structured keys, AST arrays read by index, a throwing `in` while vouching), and L0 restated to cover a row a keyed list holds. And the check of `before` reads from known parts (step 4).

## Built how, and tested how

- `src/wholeCheck.ts` gains the plan, the certifier and the memo, and `stepCheckOf(schema)`: `(before, after) => Outcome`, which answers as part (a)'s check of `after`. `Owed.check` becomes that; `WrittenStage.refusal` gains `before`, which `stepWith` passes (`state`). `WrittenStage` is exported from `@doeixd/metakit/transition` (round 2 M3), so this is a published type change, with a changelog entry.
- `Arr.keyed` records each declaration it makes (`keyedDeclarations` in `pathSchema.ts`, by its `run`) with its key and `keyedList.ts`'s `rowsSince`, which reads `keyedTable.ts`'s tree, so the check reads no table module of its own (row 226 C: a page that holds no keyed list keeps none of it), and the `Keyed` type gains no method.
- **The differential law** (`test/written-incremental.test.ts`): over generated Schemas (structs, tuples, lists, keyed lists, unions, options, filters on structs and lists), valid states and generated writes (including writes that break a cross-field filter, a list rule, a keyed row and its key, and a union member change), for every step the certifier's pass implies part (a)'s pass, and the stage's answer (verdict and first refusal) equals part (a)'s. A planted wrong fact (a skipped changed row, a struct with a filter planned as `Fields`) fails it. It also counts that the certifier decides most generated steps, so the law is not vacuous.
- **Mutations** (`test/written-incremental.mutations.ts`), each killed by the law or a named case: drop the prototype test; drop the own-key test; drop the data-property test; plan a filtered struct as `Fields`; plan a union as `Fields`; skip the length test; skip a leaf's rows; trust a memo entry without the before check; key the memo by place instead of AST.
- **Time gates**: the three 100,000-row gates are run unskipped.

## Left for later (part (b)'s next optimizations)

- A union on the spine: certify when `before`'s accepted member still accepts and no earlier member does, which needs each earlier member's verdict.
- A filter on a container: re-run the filter on the parsed view when its reads are known (row 227's "a portable form of a struct filter's reads"); today the container is checked whole.
- Records with index signatures; declared sets and maps.
- The lowered step (`loweredWritten.ts`): the same certifier over `PortableCheck`, which needs the state before the step passed to `written`. The printed call is in `compileLower.ts:390`, which another agent holds.
