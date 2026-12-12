# W12 item 2: Footprints

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 2". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-06).** Footprints track where a fold's elements come from separately from what the source reads. Whole-row folds read the returned rows, and scalar key renames write the list. A seeded 5,600-case test compares outcomes before and after each write that `Footprint.disjoint` says misses the term.

**Status (2026-12-05).** Built: one classed footprint per transition and per expression (`packages/metakit/src/footprint.ts`), found once per transition by `Transition.footprint` and per machine arm by `Graph.footprints(machine)`, read by `/graph`, the temporal obligations, the phase graph, `Machine.each`, `foldkit-sync` and `foldkit-surface`, with an agreement test against counted reads over the corpus. Not built: the admission note under §4.3 as its own row (the decisions are below), and a runtime index keyed by a found segment's value, which is MetaKit UI's (W7). Checked by running the tests named below.

**Status (2026-12-04).** Not started. Footprints exist in `graph.ts` and `transitionObserve.ts`; the four classes (exact, must-read, may-read, unknown) are not written. Audited by reading at HEAD, nothing run.

A transition's reads and writes as *exact*, *must-read*, *may-read* and *unknown*, usable by `/graph` for dependency indexing without running the transition (`#612` body and 2026-11-28). Check what `can.ts`, `graph.ts` and `machine.ts` already compute, then write what is missing.

## What existed, and where it overlapped (2026-12-05)

Five computations answered parts of one question, each with its own shape:

- `ops/reads.ts` (`readsOfNode`, `readsOfTerm`): the paths an expression reads, unclassed; `*` for every element of a fold's list; `none` for an opaque term with no declared reads. `Expr.reads` is it.
- `transitionMake.ts`'s `Transition.footprint`: the union of `readsOfNode` over the guard, the written values and the emits, plus the union tags `variantReads` adds; `stateReads` re-rooted; writes as string paths (`writtenPaths`: a patch as `list.*.field`). `machineMake.ts` copied it per tag into `machine.footprints`, typed `{ reads, writes }`.
- `graph.ts`'s `analyze`: re-derived binding reads through `Expr.reads` and filtered the machine's footprints to the state.
- `temporalObligations.ts`, `foldkit-sync`'s `Footprint` interface and `foldkit-surface`'s `GraphMachine`: three copies of the `{ reads, stateReads, writes }` shape.
- `transitionObserve.ts`: not static. It reports what a step *did* write, by key for a keyed patch (`keyed-field`); it is the dynamic counterpart of the static writes, and the agreement test uses it.
- `can.ts` computes no footprint: it judges a guard over a partial environment. `residualJudge.ts` takes the reads of a residual, which item 20 ships.
- `transitionWrites.ts` keeps a way-relative split of reads for `Pairs.commutes` (the reads that are not a write's own). It answers another question, whether two writes to one path commute, and stays.

None classed a read; none named the row a key finds (a keyed patch and a pinned fold both read as `list.*`), so two patches of different rows met; and a fold's body was read as surely as its list.

## The design

One footprint, computed once per definition by walking the value's shape (no evaluation), memoised by the definition's identity (`Transition.footprint(t)`; `Graph.footprints(machine)` by tag), and read by everything that asked. It is found when first asked, not when the definition is built: `Machine.make` computing it for every machine put the walk, the key pins and the keyed-list Schema reader on every page that steps a machine, which the budget test refuses ("the use machine keeps no module of a keyed list"), so a machine no longer carries `footprints`:

```ts
type Segment = string | Dynamic          // a field, `*`, or a segment the step finds
type Dynamic = Key { field, value: Node } | At { index: Node }
type Place = ReadonlyArray<Segment>      // from { state, input, supplied }
interface Reads  { must: Place[]; may: Option<Place[]> }   // none: unknown
interface Writes { must: Place[]; may: Place[] }
interface Footprint { reads: Reads; writes: Writes }
```

The four classes are not four tags but fall out of two lists: *must* (read on every step the transition takes), *may* (read on some), *unknown* (`may` is none), and *exact* (`may` is empty: what every step reads is exactly `must`). One idea: a place is in `must` where every step that commits evaluated it.

**The settled points.**

- *Arguments and guards.* Every argument of a call is evaluated (`ops/eval.ts`), so an operand is read as surely as its call. A branch of a condition and a case of a match are `may`; a literal condition takes its branch surely and never reads the other. A guard is true on every step taken, so a branch beside an arm that is not true (`if(c, x, false)`, as a lift writes its guard) is taken on every step, and each conjunct of a guard's `and` is read: must.
- *Folds.* A fold that asks every element (`count`, `sum`, `min`, `max`, `reduce`, `keep`, `patch`) reads its test's element fields on every element there is: `must` of `list.*.field`, which an empty list satisfies vacuously. One that stops at an answer (`any`, `every`, `find`) reads them `may`. A value or a set under a test is `may` (only passing elements). A read outside the element inside a body, and an enclosing fold's element read in an inner body, are `may`: there may be no element. A body that reads nothing of its element still reads which elements there are (the list).
- *Dynamic segments.* A fold over a list declared `Arr.keyed(Row, each => each.k)` whose test pins `k` (`is(each.k, v)`, a conjunction holding it, `if(pin, x, false)`, or its negation for a `keep`) reads only the row at `v`: its element reads are `may` at `list[Key(k, v)]`, `v` is read `may` (evaluated only where the list is held), and `list.*.k` is read `may` (which row holds a key depends on every key, so changing another row's key reaches it). A patch writes `list[Key(k, v)].field` `may`, whatever the list is held as, since only rows whose key is `v` change; `Transition.setAt` writes `list[At(i)]` `must`. A segment carries the term that finds it (`Node`), so a runtime that knows the input names the row before it steps (`evalNode` of `@doeixd/metakit/build`).
- *Unknown.* Only an opaque term with no declared reads. A custom operation is handed its operands' values and reads nothing else, so it never makes a footprint unknown. An opaque term's declared reads are `may`: they are a bound nothing holds it to.
- *Writes.* A write assigns its target on every step (`must`), even where the value is the one held; a patch writes the fields it sets of the rows it finds (`may`). Carrying a row's other fields over (a patch copies the row) and carrying what is beside an assigned path are not reads.
- *Input and supplied values.* Their check reads each field it checks (`checkOf`'s `Struct`), `must`, on every step it admits.
- *Composition.* A machine's footprint is per arm, by tag; `Transition.lift` and `Machine.lift` rebuild a child's nodes under the path, so its footprint is the walk of the lifted nodes, with the lift's presence read `must`; `Machine.each`'s lifted steps are folds over the list, classed as any fold is; where its test is a pin the evaluator reads (`keyedPin.ts`), the footprint names the one row.

**Roots.** A place carries no root, so every `Reads`, `Writes` and `Footprint` does (`root: 'env' | 'state'`, from `Graph.Root`): `Transition.footprint` is rooted at the environment (`['state', 'n']`), `ofState` gives it at the state (`['n']`), and `readsOf` takes the root of the expression it reads. `disjoint`, `writesOverlapReads` and `access` take two sides of one root: a mixed pair is a type error whose message names `Graph.ofState`, and a value built without the types (a missing or unknown root) is refused with an `Error`. The seventh soundness pass found `disjoint` answering `true` for a write that changed `P` when the two sides were rooted differently.

**Readers** (`@doeixd/metakit/graph`): `readsOf(expr, over)` (a derived value's reads, the same walk, rooted at what the expression was built over: the state's Schema, as for `Path.from(State)`, gives `Graph.Root.State`; the record of slices, as for `Expr.in({ state: State, input })`, gives `Graph.Root.Env`. The type of `over` must be the expression's environment, and each read must start there: one built from a Schema must have been built from `over`'s, or from the `state` slice's, and one built from raw segments must start at a field or a slice, or the call refuses. The eighth soundness pass found the root a label nothing checked, which a wrong label turned into a wrong `disjoint`), `ofState` (the one way to change a root: a footprint's places relative to the state), `access(reads, typedPath, over)` (`Must | May | Unknown | Untouched`, the path checked as `readsOf` checks an expression), `disjoint(writes, reads)` (two `Key` rows are apart only where both keys are literals that differ; unknown reads are never apart), `writesOverlapReads(writes, reads)` (the same by path alone, rows not told apart), `exact`, and the erasures `readPaths`, `writePaths`, `segmentsOf` for string-keyed indexes such as `analyze`'s trie.

**Rejected.** A fifth footprint beside the four (the brief's warning). Four tags per place (`Exact | Must | May | Unknown`): *exact* is a property of the whole, not of a place, and a tag per place would let a footprint say "exact" beside "unknown". A footprint generic in its environment (`Footprint<Env>`, a `Key` holding a typed `Expr`): it threads a type parameter through every machine arm for one convenience, evaluating a key, that `evalNode` gives. Physical reads as the definition: on a list not held as its Schema declares, or for a key no row may hold (null, text holding a NUL), evaluation scans every row and reads fields the outcome does not depend on (`and(false, x)` is false wherever `x` cannot refuse); the footprint states what the outcome depends on, for a state its Schema accepts, and the agreement test draws states and keys so.

## Evidence

- `packages/metakit/test/footprint-agreement.test.ts`: 13 transitions (the corpus's `UpdateCounter`, `Freeze`, `Bump`, `Reopen`, `BumpInner`, `ReopenAndBump`; a keyed cart's patch, pinned guard, removal, sum guard and `patchWhere`; a plain list's patch; `setAt`; a `Machine.each` arm over a keyed list joins them with the `Machine.each` rework in progress beside this item), over states drawn from their Schemas (decoded, so a keyed list is held) and inputs drawn and aimed at held keys. Each field of the state and input counts its reads through a getter. Checked on every step: each read made while evaluating is a place of the footprint or a field a patch carries; on every step taken, each `must` place was read (to the value or to the null that stopped it); each write `Machine.stepObserved` reports is a place the footprint writes. More than 1,000 steps, more than 100 taken, more than two exact footprints. A key holding a NUL is shown to read every row and to give the same answer whatever they hold.
- `packages/metakit/test/footprint.test.ts`: each class decision above, `access`, `disjoint` and the memo.
- `packages/metakit/test/footprint.mutations.ts`: each decision mutated and killed.

## What it breaks

`Transition.footprint`'s shape (no `stateReads`; `reads` and `writes` are `{ must, may }`); `machine.footprints` is gone (`Graph.footprints(machine)`); `foldkit-sync`'s `Footprint` is the new type; `foldkit-surface`'s `GraphMachine` takes the machine's `transitions`; `foldkit-bundle`'s `AnyMachine` loses `footprints`. Callers that want string paths use `Graph.writePaths(Graph.ofState(fp).writes)`. Tests in metakit, sync, surface, bundle, mixins-ui, entity, domains-plus and examples/metakit were moved.

## What the next items build on

- **Item 3 and item 21**: step 1 of the decider, *disjoint*, for a `P` over the state is `Graph.disjoint(Graph.ofState(Transition.footprint(t)).writes, Graph.readsOf(P, State))` (for a `P` over the environment, `Graph.disjoint(Transition.footprint(t).writes, Graph.readsOf(P, { state: State }))`: the two sides must share a root, or the call is a type error and refuses at run time), with keyed rows apart where their keys are known apart; a `Key` place names the delta's row for item 1's fold rules.
- **Item 20**: a residual's reads are `readsOf(residual)`, classed the same way, so what ships is `must ∪ may` of the residual.
- **Item 14**: the slice per transition is `ofState(footprint).reads`; *unknown* widens to everything, and an opaque arm widens to its declared reads.
- **Item 1 and 24**: a write's `Key` place is the key of the row change a kept collection receives.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a reader review of `Transition.footprint` and `Graph.disjoint`, owed for what was built on 2026-12-05.
