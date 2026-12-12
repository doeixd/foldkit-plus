# MetaKit UI: derived members and change plans

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 189, 190): allowed `.deriveIn`/`.derive` and `.wireIn`/`.wire` stages to interleave freely before `.transitions` (unlocking child `needs`-dependent derived members after `.wireIn` for G24, row 189); updated `ProductsTable` to the non-`Expr` `ServerTable` descriptor mounted on `Root.server({ tables })` (row 190); and refreshed Row 175 built status for explicit delete markers and plan-following `loweredObserved` (`50347ba6b`, `589599fbe`, `f2d95b1ef`). It fills in sections 2 and 11 of [the MetaKit UI design](./metakit-ui-DESIGN.md) and gives the detail behind [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) items 3, 21, 24 and 43 and workstream W7's verification gates G1, G2, G12, G15 and G24. Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**. **Measured** is a number with a source; **probed** was compiled or run for this page (`packages/metakit/.rdesign2/`, untracked); **designed** / **proposed** does not exist.

## The problem

A cart shows a total. One row's quantity changes. Three things could happen next: the total is added up again from every row; the total is adjusted by the difference; or, if the change was a transfer between two rows, nothing is done because the total cannot have changed. A framework whose updates are functions can only do the first, or the second where the author wrote it by hand. This page says how MetaKit UI chooses among the three before the page runs, what it holds in memory to do so, and what a press then costs.

Two terms from the main design are used throughout. A **derived member** is a value a machine declares as a formula over its stored fields, read exactly as a field is. A **change plan** is the answer, worked out ahead of time for one transition and one derived member, to "what must be done to this value when that transition commits".

## Declaring a derived member

Assuming `LineState` is an Effect `Schema.Struct` with numeric `price`, `qty` and `fee` fields, and `Lines` is `Arr.keyed(LineState, each => each.id)`:

*designed* (W12 item 43; decision rows 163, 176, 178, 189, 190):

```ts
const Line = Machine.state(LineState)
  .derive(({ state }) => ({ total: Num.mul(state.price, state.qty) }))
  .derive(({ state, total }) => ({ withFee: Num.add(total, state.fee) }))
  .transitions(({ state }) => ({
    Add: { when: Ord.lt(state.qty, state.stock), apply: [Transition.set(state.qty, Num.add(state.qty, 1))] },
  }))

const Cart = Machine.states({
  Empty: {},
  Open: { lines: Machine.each(Lines, Line), category: Category, checkout: Checkout },
})
  .start(({ state }) => state.Empty())
  .needs({ products: ProductsTable }) // non-Expr ServerTable descriptor wired to server.tables.products in ShopApp (row 190)
  .deriveIn(
    s => s.Open,
    ({ state, needs }) => ({
      total: Arr.sum(state.lines, line => line.total),
      suggestions: Server.query(needs.products, products =>
        Arr.keep(products, p => Eq.is(p.category, state.category)),
      ),
    }),
  )
  .wireIn(s => s.Open, ({ state }) => ({ /* child needs may read stored fields and earlier derived members (G24) */ }))
  .deriveIn(s => s.Open, ({ state }) => ({ /* post-wireIn derivations may read wired children's needs-dependent derived members (row 189) */ }))
  .transitions(({ state, on, enter, stay }) => ({ /* guards and writes read state.total; children scoped inside .in/.cases */ }))
  .onEmitIn(s => s.Open, ({ children, send }) => [ /* child emitted records wired after transitions (zero cycle) */ ])
  .runs(({ state, send }) => [ /* demand reads all stored and derived members */ ])
```

**Dependency-ordered interleavable pipeline and per-state scope (decision rows 163, 176, 178, 189).** A machine is built in strict top-to-bottom data-dependency order: `Machine.state(...)` or `Machine.states(...)` -> `.start(...)` -> `.needs(...)` -> zero or more **interleaved** per-state `.deriveIn(s => s.<State>, ...)`, machine-wide `.derive(...)`, and child-wiring `.wireIn(s => s.<State>, ...)` / `.wire(...)` stages -> `.transitions(...)` (with state-scoped `children`) -> `.onEmitIn(s => s.<State>, ...)` (wiring child emitted records to already-declared parent transitions) -> `.runs(...)`.

- **Why `.deriveIn`/`.derive` and `.wireIn`/`.wire` interleave before `.transitions` and `.runs`.** Chaining `.derive(...)` *after* `Machine.make({ transitions })` prevented transition guards, writes, and `runs` from reading derived members, while fixing `.deriveIn` strictly before `.wireIn` blocked a parent from deriving over a child's `needs`-dependent derived members (such as `totalTax: Arr.sum(state.lines, line => line.tax)`, breaking G24). Interleaving `.deriveIn`/`.derive` and `.wireIn`/`.wire` in strict top-to-bottom order before `.transitions` lets TypeScript infer every stage without annotation (**probed** in `derive.ts` across three stages) while giving child `needs`, post-wire parent derivations, guards, writes, `runs`, and views full access to every derived member. Calling `.transitions(...)` while any placed child still has unwired required `needs` is a compile-time and definition-time error.
- **Per-state derivations (`.deriveIn`).** `total` and `suggestions` exist **only** while `Cart` is in `Open`. Their kept indexes are created when entering `Open` and torn down when leaving `Open`, `Server.query(needs.products, ...)` never runs in `Empty`, and `Ui.match` puts `open.state.total` in scope only in the `Open` arm.
- **Child derived members in parent folds (row 189).** `Machine.each(Lines, Line)` exposes `Line`'s stored fields and `needs`-independent derived members (`line.total`, `line.withFee`) immediately on each row handle inside parent folds (`Arr.sum(state.lines, line => line.total)`), while `Line`'s `needs`-dependent derived members (such as `line.tax`) unlock strictly *after* the `.wireIn` stage supplying `Line`'s `needs`.
- **No cycles.** Each stage sees only stored fields, earlier stages, and already-wired child derivations, so a cycle has no spelling (**probed**: it is a type error on the line), and evaluation order is stage order.

### What a derived member is, to a reader

It is its definition. `state.total`, read through a **placement** (the `state`/`send` handle returned when a machine is placed in a model), is the expression `price * qty` over that row. No node kind is added to MetaKit's core expression kernel, and no reader (the evaluator, SQL, the prover, or a **lowered step** — a transition compiled to a plain JavaScript function) can tell a derived member from the same expression written inline. That is what makes gate G24 (below) hold by construction: a guard, a view and a child's declared read all get an expression term (data), and where the term came from is not in it.

### How a derived member is named

A stored field is named by its path. A derived member is named by three things, held together as one value: the **content hash** (a hash computed from the expression data tree itself) of its definition after it is placed (decision row 140 gives every node a hash), the place of the machine that declares it, and the member's own handle, which carries its key for people to read (decision row 55). The plan, the footprints and the tools hold that value. Nothing holds the member's name as a string (MetaKit plan rule 22, which requires typed references rather than magic strings).

Naming by content has one useful consequence. Two members with the same definition at the same place are one member to the plan: they are kept once and updated once.

### Where its value lives

The main design lists five **materialisations** (strategies for where a derived value is stored and when it is computed). The rule that picks one, in order, with the first that applies winning:

1. **Elsewhere**, if it reads rows only the server holds.
2. **Constant**, if no transition reachable on this page writes a place it reads. It is worked out at build or on the server and shipped as a value.
3. **Inlined**, if nothing observes it except other derived members. Its definition is substituted into each reader and no value exists. A chain of five members of which only the last is shown is one expression.
4. **Kept**, if it is observed and holds a fold over a collection (a sum, a count, a filter). It is held and moved by each commit's change.
5. **On read**, otherwise: a cheap scalar formula over a few fields is worked out when a **binding** (a connection from a model expression to a view slot) asks and not stored.

"Observed" means a binding, a guard of a control on the page, the **demand** (the derived set of effects and server reads currently active for the model), or a tool reads it. The plan records the pick and the reason, and the agreement test (gate G3, which holds compiled and planned runs equal to the reference evaluator) runs every pick against the reference, so a wrong pick is a failed test and not a wrong page. There is no option for an author to force a pick in the first **slice** (the initial shopping-cart vertical slice). If the slice shows a rule above to be wrong for a real case, the remedy is the rule.

## A change plan

A plan is one of four answers, decided using each transition's **footprint** (the static set of state paths it reads or writes) and the member's reads. As data (**probed**: `shapes.ts` compiles these as Effect Schemas):

| Answer | Means | Evidence it carries | Cost when the transition commits |
|---|---|---|---|
| Unaffected | The transition's writes and the member's reads are disjoint places | The two footprints | None. The pair is not in any table |
| Preserved | The writes meet the reads, and the value is provably equal after | A proof's receipt, by hash (the proof-receipt store of decision row 109) | None |
| Delta | A cheaper update from the old value exists | The rule's id, and what it must be handed: the row before and after, the written value, or the change of an upstream member | The rule's cost: constant for a sum |
| Recompute | Nothing better was found | The reason, as text for the report | The definition evaluated again |

A fifth shape, **conditional**, wraps two of these under a test evaluated at commit ("a write to `qty` changes the count of rows over ten only if the row crossed ten"). W12 item 3 names it. It is a delta whose rule may answer "no change", and the design treats it as that.

### What exists to build a plan from

**Built** (W12 item 2): `Transition.footprint` gives a transition's reads and writes by place, each classed as *must* (always) or *may* (conditionally), with a row of a keyed list named by the expression that finds its key. `Graph.disjoint` decides whether a set of writes can meet a set of reads.

**Probed** (`plans.ts`, run on the main design's cart — six transitions `Add`, `Remove`, `Pay`, `Settled`, `Refused`, `Cancel`, and three derived values `total`, `count`, `paying`): the footprints alone answer *unaffected* for 10 of the 18 pairs. `Pay`, `Settled`, `Refused` and `Cancel` cannot change the total or the count (eight pairs); `Add` and `Remove` cannot change whether the checkout is paying (two). Of the eight pairs left, one is answered too coarsely:

- `Add` writes one row's `qty`. The count of rows reads the place `lines`, and a write to a field under `lines` meets it. A count depends on which rows exist and on no row's fields. So a fold's reads need a place for a list's **membership**, apart from its rows' fields, and a write to a row's field does not meet it. This is the coarseness the main design reported from `Graph.analyze`; it is in the footprint's vocabulary of places, and is added to W12 item 3.
- The same would hold for `Add` against any other fold that reads which rows exist and not `qty`. The cart has none.

The other seven are real: `Add` and `Remove` change the total (a delta by the sum's rule), `Remove` changes the count (a delta), and the four checkout transitions change `paying` (a recompute of one comparison, which costs what a delta would).

### The data structure: a commit program per placed transition

The plan table is sparse and is never searched at run time. From it the build makes, for each placed transition keyed by `(placementPath, transitionHash)` (decision row 179 — never leaf transition hash alone, so two placements of `Counter` keep distinct commit programs), one **commit program**: the list of what to do after that transition's step, in order (**probed** as a Schema).

- **Direct bindings.** For each place the transition writes, the bindings that read that field with no derived member between. A view's static template marks each dynamic slot as a **hole** (such as a text node or attribute). For a row template, bindings are indexed once by field, not once per row: the step reports its write as "field `qty` of the row with key `a`", the runtime finds that row's mounted instance by key, and the template's index says which of its holes show `qty`.
- **Affected members, upstream first.** Each with its plan and the bindings that show it. A member that reads another member is later in the list, and its plan was worked out against the earlier member's change, not against the transition's raw write.

What a commit then does:

1. Run the step. It returns the new model and the typed write deltas it made (including keys, fields, old/new values, and explicit `delete`/`keyed-field-delete` markers per row 175 — `Machine.stepObserved` and plan-following `loweredObserved` are **built** in `50347ba6b`, `589599fbe`, `f2d95b1ef`; lowered steps in `Compile` must still gain keyed/valued delta output and `keyedStructured` before Cut B, while `Sets.of` and `Option`-keyed list writes remain `Unlowerable`, W12 item 13 & row 184).
2. For each direct binding of a written place, assign the hole.
3. For each affected member in order: apply its plan. For scalar members, if the new value equals the old value, stop; for kept collections, each operator produces a typed **collection delta** (`ReadonlyArray<RowDelta>`, where `RowDelta` is `Added(key, row, at?) | Removed(key, row, at?) | Updated(key, before, after) | Moved(key, from, to, row)`), so an empty delta (`delta.length === 0`) is an **O(1) equality stop** — skipping its bindings and downstream members without scanning the collection.
4. Hand the model's change to the demand (which is itself a kept member; see [effects](./metakit-ui-effects-DESIGN.md)).

Nothing in these four steps walks a graph, subscribes, or allocates per binding. The lists were made at build.

### Kept is decided for all transitions together

A kept member is correct only if every transition that can change it either updates it or marks it to be rebuilt. So the build decides per member, not per pair: if any reachable transition's plan for a member is *recompute* and that transition is frequent, keeping the member buys nothing and it becomes *on read*. The report names the transition that forced it. W12 item 21 plans one pair; this decision over a machine's whole set is MetaKit UI's.

## Keeping a derived value: one rule per kind (decision row 159)

A kept member holds its value and whatever persistent index its rule needs. Each rule takes the change of a keyed collection as decision row 91 defines it (per key, the row before and the row after) and produces either a new scalar value or a typed `RowDelta` list plus a new persistent collection.

**Decision row 159 (2026-12-06, reopening and amending row 154):** Inspection of `packages/remote/src/maintained/` showed that its `OrderIndex` (`indexes.ts`) uses mutable `Array.splice` (O(n), not O(log n)), `aggregate.ts` rescans O(n) on min/max removal, `join.ts` takes a plain JS closure, and all keepers mutate in place — incompatible with O(1) optimistic rollback, speculative branches, and the G15 speed claim. Therefore **only the algebraic classification and delta rules (over MetaKit `Expr`s)** move from `foldkit-remote/maintained/` into MetaKit. **All kept collection indexes are built new in MetaKit as persistent O(log n) structures**, reusing `packages/metakit/src/keyedTable.ts`'s already-built zero-import persistent 32-way order-statistic B-tree (`entryAt`, `rankOf`). `foldkit-remote` moves onto MetaKit's persistent keepers later (stage 3).

| Kind | Rule | Persistent index held | Per changed row | State |
|---|---|---|---|---|
| Sum, count | Subtract the old row's term, add the new | Nothing | O(1) | **Built** in `@doeixd/metakit/aggregates` |
| Every, any | Count the rows that fail (or pass); the answer is whether the count is zero | One number | O(1) | Algebraic rule from `foldkit-remote`; persistent keeper in W12 item 24 |
| Minimum, maximum | Insert/remove `(value, rowKey)` in a persistent order-statistic B-tree; answer is rank 0 or rank *n*−1 | Persistent 32-way B-tree ordered by `(value, rowKey)` (above 400 rows) | O(log n) — even when removing the current extreme | **Designed** on `keyedTable.ts` (row 159; W12 item 24) |
| Filter | Test the row before and after: emits `Added`, `Removed`, `Updated`, or empty `RowDelta` | Persistent `KeyedTable` sharing row objects with source | O(log n) (O(1) on non-matching row) | **Designed** (W12 item 24) |
| Sort | Move `(sortKey, rowKey)` in a persistent order-statistic B-tree; emits `Added`/`Removed`/`Moved` | Persistent 32-way order-statistic B-tree (supports `entryAt`/`rankOf` for windows) | O(log n) | **Designed** on `keyedTable.ts` (row 159; W12 item 24) |
| Group, and a join on a key | Move row between buckets by evaluating key `Expr`; emits per-bucket `RowDelta` | Persistent HAMT from group key to persistent `KeyedTable` + reverse HAMT | O(log n) per bucket touched | **Designed** (row 159; W12 item 24) |
| A custom fold | A delta only if the operation claims the properties one needs (invertible, commutative), checked under decision row 46 | By the claim | By the claim, or a recompute with the reason | Classification rules from `foldkit-remote`; persistent keeper in W12 item 24 |

Because every index is persistent (structural sharing, zero in-place mutation), an optimistic rollback, a speculative branch, or a time-travel cursor restores any prior index state in O(1) with zero O(n) rebuilds.

A kept filter, sort or group gives a persistent keyed collection and emits `RowDelta`s, so a list in a view (`Ui.each`) over it is driven by the same per-key changes as a list over stored rows, and a fold over it chains cleanly.

**Folds over a filter** are the case to watch. `Arr.sum(Arr.filter(lines, inStock), total)` is one kept value because the filter's `RowDelta` feeds the sum's delta rule directly (with an empty `RowDelta` stopping in O(1)). W12 item 24's done-when requires this composition.

### What "behind" means for a kept value (decision row 169)

A kept member marked as allowed to run later holds, with its value, the version it is of. While it is behind, commits are queued as their deltas and applied in order when the frame has time; it is never restarted. Its status type is the unified `Async<T, E>` (decision row 169): `Waiting`, `Behind` (with `value` and `reason: 'stale' | 'streaming'`), `Current`, or `Failed` (with `last: Option<T>`). A member not so marked is updated inside the commit and has no status.

## What a press costs, against Solid's signals

Solid keeps a graph of signals at run time. A write notifies the computations that read the signal; each runs again; a memo compares its new value with its old and stops there if they are equal. The table sets the two side by side for the cart, one press of `Add` on one row among *n*.

| Work | Solid | Here |
|---|---|---|
| The write | Set one signal | One step. **Measured**: 2 to 5 µs for a lowered keyed step at 100,000 rows; 22 to 36 µs interpreted through `Machine.each` (placing a row machine over a keyed list) |
| Finding who reads it | The signal's list of subscribers | A lookup of the row's instance by key, then an index by field made at build |
| The row's quantity text | Run one computation, assign | Assign |
| The row's line total | Run one memo, assign | Evaluate one product, assign |
| The cart's total | Run the memo: read every row, *n* products and a sum, unless the author keeps it by hand | Constant: subtract and add |
| A count of rows | Run the memo if it read the list | Nothing: unaffected, once membership is a place |
| A transfer between two rows, total shown | Run the memo, find it equal | Nothing: preserved |
| Memory per mounted row | One computation, with its subscriptions, per binding | One array of hole references |

Read as a model: here a commit costs one step, plus one rule per affected member, plus one assignment per changed hole. In Solid it costs one set, plus one run per subscribed computation, where a fold's run reads its whole collection. The two are level where every binding reads one field of one row. This design is ahead by a factor of *n* on a fold and by the whole cost on a preserved or unaffected pair, and behind by the fixed cost of a step over a signal set: microseconds against well under one.

**None of the right-hand column is measured as a whole.** The step is measured. Change plans, commit programs and bindings are not built. Solid's column is its documented behaviour, not a reading of its source or a measurement.

### Where this model can be wrong

- **Many small commits.** A pointer dragging a slider commits per event. Each pays the fixed cost of a step. The remedy is the design's rule that such a value is **host state** (transient UI state kept in the host/browser, not in the model) until it is released, and it is why a step must be lowered on a production page.
- **A wide transition.** One that replaces the whole list makes every member a recompute and every row a new instance. Solid's reconcile has the same shape. Both lose to a hand-written update.
- **A cheap member.** For `count % 2 == 0`, finding and applying a plan can cost what evaluating does. The rule above makes it *on read*, so no plan is consulted.
- **The index a minimum needs** is memory and a logarithm on every change, to save a scan that only happens when the current minimum is removed. Below `foldkit-remote`'s 400-row threshold it holds nothing and scans.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| `derive` in stages, a member read through a placement, a write to one refused by type, an address | W12 item 43 |
| A place for a list's membership, apart from its rows' fields | W12 item 3 (added) |
| The four answers as a value with evidence, per pair | W12 items 3, 21 |
| The decider for *preserved*, with no solver imported by the classifier | W12 item 21, decision row 75 |
| The rules of the table above over a keyed collection's change, composed | W12 items 1, 24 |
| A term specialised under what is known, so a guard known true drops out of a plan | W12 item 20 |

## What would prove it

- **G1, the count.** One row's quantity changes among 1,000: one text assignment for the quantity, one for the line total, one for the cart's total, no other row's expression evaluated, on a fresh mount and after a resume. The test counts evaluations through `Interpreter.withObserver` and assignments through the **headless host** (an in-memory test host that records view assignments without a browser).
- **G2, preserved.** A transfer between two rows with the total shown: zero evaluations of the total and zero assignments to its hole.
- **G24, derived is stored.** One child machine, its declared read supplied once by a stored field and once by a derived member: the same Messages give the same model and the same writes.
- **A new clause of G1: membership.** `Add` on a row with the row count shown: zero evaluations of the count. It fails today for the reason above.
- **G15, costs.** On the 100,000-row cart with a filter, a sort and a group kept beside the totals: per update, the rules that ran and the rows each read. A rule that reads every row shows as a count equal to *n*.
- **G12, times, five ways.** The same Messages under recompute, footprints only, footprints with the equality stop, kept values, and change plans, so each step's gain is seen alone (workstream W7 step 3).

## What is not known

- Whether the prover decides *preserved* for real pairs often enough to matter. A transfer is the textbook case; nobody has counted the pairs in `domains-plus` (the repository's full-size sample application).
- The cost of a commit program in bytes. Each affected member adds a line to a Message's chunk. A machine with many kept members and many transitions could ship more plan than code.
- Whether folds over filters compose in the cases real pages write.
- Memory overhead of persistent 32-way order-statistic B-trees per kept sort/min/max on 100,000 rows (measured by G15).
