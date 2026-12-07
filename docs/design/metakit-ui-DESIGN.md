# MetaKit UI: the design

**Status:** a design for the maintainer, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 188 to 194): wire security extended to `Compile.machine` / `Compile.machineClient` and emitted client chunks plus landed `{ supplied }` `options` alignment (row 188); interleavable `.deriveIn`/`.derive` and `.wireIn`/`.wire` stages before `.transitions` so parent derivations can read a child's `needs`-dependent derived members (row 189); opaque non-`Expr` `ServerTable<Row, K>` with inline `rowPolicy`/`fieldPolicies` on `Root.server({ tables })`, `.needs` on `Machine.Placed`, public `Ui.FormIntent<Roots, Input>`, and six verified MetaKit / Effect 4 snippet API fixes (row 190); `oneWriter` entry-vs-stay split for `Machine.each` initial rows and `start`-state validation (row 191); startup-only registration on `App.make`/`Root.server` for opaque `shared: 'public'` streams, no-script POST CSRF `Origin`/`Sec-Fetch-Site` checks + AEAD `keyId` rotation, concrete instance-place `Journal.verify` redaction, and `Live.none` `Buffer.frame` coalescing (row 192); opaque branded `RefineNode<Roots, R>` and probed `Ui.local` `LocalRoot<M, Id>` branding (row 193); Stage 1 / Stage 2 split of `W12/item-52.md` (row 194); and refreshed built-status lines after `604e5ceb4`, `5d7930789`, and the Row 175 soundness passes. It is the one statement of stage 2 of [`docs/direction.md`](../direction.md): the successor to Foldkit (this project's earlier Elm-style UI framework) and Effect UI (Effect-TS's now-archived UI framework). It replaces [`successor-SKETCH.md`](./successor-SKETCH.md) (referred to below as *the sketch*), which stays as the record of how each position was reached and of the probes behind it, and it takes in [`metakit-ui-views-DESIGN.md`](./metakit-ui-views-DESIGN.md), as amended by decision rows 149, 161, 166, 182, 190, and 193. The maintainer adopted it on 2026-12-05 (decision rows 144 to 154, plus rows 14, 17, 35, 36 and 39) and decided the first review's six questions on 2026-12-06 (rows 157 to 162); the revision passes record rows 163 to 194. How it is built, in what order and behind which verification gates (`G1`–`G35`, listed under "The gates") is [workstream W7](./metakit/workstreams/W7.md) (the MetaKit UI build plan); what MetaKit's core must gain first is [workstream W12](./metakit/workstreams/W12.md).

**Detail pages.** This page states the design. A follow-up pass later the same day (*the second pass*) wrote four detail pages giving the data shapes, examples, costs and gates for the parts this page left open: [derived members and change plans](./metakit-ui-change-DESIGN.md) (sections 2 and 11); [work in flight, effects, resume and history](./metakit-ui-effects-DESIGN.md) (sections 3, 4 and 7); [the view core](./metakit-ui-view-core-DESIGN.md) (sections 1, 8 and 9: nodes, placements, lowering, view-local roots, windows, focus, animation, forms); and [devtools](./metakit-ui-devtools-DESIGN.md) (section 10). Two further detail pages specify [streams and streamed server rendering](./metakit-ui-streams-DESIGN.md) (section 4) and [event sourcing](./metakit-ui-event-sourcing-DESIGN.md) (section 3). Where a detail page revises this one, this page says so at the place. "What a second reading found" lists every such place.

**How to read the claims.** **Built** means the code is in this repository. **Measured** means a number with a source. **Probed** means compiled and run for this page (sources in the untracked folders `packages/metakit/.rdesign/` and, for the second pass, `.rdesign2/`; earlier probes in `.rsketch/`, `.rsketch2/` and `.rviews/`). **Proposed** means it does not exist. A code block is headed *compiles today* or *proposed*, and nothing else.

## The problem

You write a user interface as state, things that change the state, and a picture of the state. In most frameworks the things that change the state are functions, and a function can only be run. So the framework finds out what a click changed after the fact: it runs the view again and compares, or it records which values were read while the view ran. Four costs follow.

- A page drawn on the server is drawn again in the browser before it can answer a click.
- A total over 100,000 rows is added up again when one row changes.
- The server cannot tell which data a screen needs without drawing the screen.
- Nobody can check that a change keeps a rule (stock never below zero) except by trying inputs.

A fifth cost is less often named: the tools cannot explain anything. A debugger can show that a button is disabled. It cannot say why, because the reason is inside a function.

## The idea

Write the state change as data. MetaKit, stage 1 of this project, already has the two pieces: an **expression** is a typed formula over the fields of a state (`Num.add(state.count, 1)`), kept as a tree a program can read; a **transition** is one state change, made of a condition under which it is allowed (its **guard**), the fields it writes with the expression each gets, and records it sends out (emitted domain events for a parent or observer). Both are built, and several programs already read them: an evaluator, a SQL writer, a prover (which checks invariants across transitions without running sample inputs), and a form builder.

MetaKit UI is what you get when everything else in an application is written the same way. The whole design is ten statements, taken in order in sections 1 to 10 (with an explanatory interlude on async between 4 and 5, followed by comparisons in section 11 and Blocks in section 12).

1. **One model.** Everything the application knows that can be replayed, stored or sent is one value. Its type is the tree of the application's named states.
2. **A derived value is part of the model.** A total, a filtered list, rows from the server and the screen itself are expressions over the model, read exactly as a stored field is. Whether one is held in memory, worked out when asked or worked out on the server is a decision the framework makes.
3. **Nothing is copied to keep the past.** A version shares what it did not change with the version before it, and is also "that version, then this transition". History, an optimistic update, an offline queue and a branch are the same construction.
4. **Work that takes time is a named state.** What should be running is derived from the model. Leaving the state stops the work. An answer that arrives late is refused by the same guard that refuses any other **Message** (a typed input naming a transition and carrying its payload).
5. **The application is its own syntax tree.** It is data built in TypeScript, so every question about it is a function over a value: what a click writes, what a page needs, what can never happen.
6. **Compiling is one of those functions.** It makes a plan from the application. The plan is run as it is, prepared into closures, or printed as modules. All three must give the same answers, and a test holds them to it.
7. **A page ships what can change on it.** After the plan is printed, a page of declared state, derivations, views and standard effects holds no interpreter and no module of Effect.
8. **A view is built from capabilities and events.** It says what each part can do (be pressed, take text), not which element draws it. A portable builder and an HTML builder make the same kind of tree, and both attach to the same machine.
9. **Every control works as a form.** What a control sends is a Message whose input is known, so it can be posted to a server that runs the same step.
10. **The tools read the same data.** Time travel, "why is this disabled", "why did this recompute" and an agent driving the application all come from the definitions and the plan, with nothing written per application.

Three of these are not what the maintainer first said, and one of his statements is narrowed. "Where this revises the maintainer's vision" lists each with the reason.

## 1. One model, typed as the tree of named states

The maintainer's statement (2026-12-05): "something like Elm's model. It's type safe but it's type safe in a particular way, where it's a type state of all of the subtree of type states."

**A machine** is a part of the model: a set of **named states** (MetaKit calls them phases; encoding legal lifecycle states in the static type is *typestate*), the fields each state holds, and the transitions between them. A state's fields may hold other machines. So the model's **Schema** (an Effect `Schema` defining its data shape) is built from two things only: a machine is in *one of* its states, and a state holds *all of* its fields and children. The root machine is the whole model, and the type of the model is the type of the root's states, which contain the types of their children's states, to the leaves.

What the type then says, with no check at run time: which things can exist together along the nesting. A draft that is a field of `Editing` does not exist while the dialog is `Closed`. A checkout that is a child of the cart's `Open` state does not exist for an empty cart, and leaving `Open` ends it and whatever it was running.

**Built** today: named states with typed edges and fields per state (`Machine.phases`, `Machine.states`); a machine placed under a field (`Machine.lift`) or over each row of a **keyed list** — a collection of records each identified by a unique key field with stable row order (`Machine.each`); a placed machine keeping its states in `Machine.diagram`, `reachability`, and `phaseTable` (`machinePhaseGraph.ts`); and a first version of one-writer checking (`oneWriter`). **Revised for W12 items 43–45 and 52 (decision rows 163, 176, 179):** the first build of `Machine.states` flattened child transitions into one parent map (blocking placing a machine twice), forbade parent collection-membership writes on `Machine.each`, conflated entering and staying on multi-origin `.from(Empty, Open).to(Open)`, lacked `.choose(...)`, and let `Machine.lift` overwrite a child whole. The revised model unifies all of them into one dependency-ordered structure:

- **One canonical dependency-ordered builder with interleavable `.deriveIn`/`.wireIn` stages (rows 176, 189).** Both single-state (`Machine.state(Schema)`) and multi-state (`Machine.states(Spec)`) machines follow one strict pipeline with zero forward TypeScript cycles: `Machine.state`/`Machine.states` (pure shape: fields and bare child machines, no `Machine.child` wrapper) -> `.start(...)` -> `.needs(...)` -> zero or more **interleaved** `.deriveIn(s => s.<State>, ...)` / `.derive(...)` and `.wireIn(s => s.<State>, ...)` / `.wire(...)` stages in top-to-bottom dependency order (a child's stored fields and `needs`-independent derived members are readable immediately, while its `needs`-dependent derived members unlock on the parent's `state` handle strictly *after* the `.wireIn` stage supplying that child's `needs`; calling `.transitions` with any unwired required child `needs` is a compile-time and definition-time error) -> `.transitions(({ state, on, enter, stay }) => ...)` (scoping `children` strictly inside each state callback) -> `.onEmitIn(s => s.<State>, ...)` (wiring child emitted records to already-declared parent transitions) -> `.runs(...)`. `Machine.make({ state, start, transitions })` remains only as thin data-record sugar for simple single-state machines with no `needs`/`derive`/`runs`; `Machine.make({ states })` is retired once built callers migrate.
- **Hierarchical transition addressing and placement-qualified identity (rows 163, 179).** A parent never flattens child transitions into its own `transitions` record. A machine keeps its own transitions and its `children` placements (per state and field). On the wire, in `Machine.messages`/`Machine.answers`, and in the journal, child messages are routed structurally by placement path: `{ _tag: 'AddLine', input }` for an own transition, `{ _tag: 'Open/checkout', message }` for a single child, and `{ _tag: 'Open/lines', key, message }` for a `Machine.each` child (`/` is forbidden in state, field, and transition names). Recursive `Machine.messages` and `Machine.answers` prune any child router arm whose inner union has zero members (never emitting `{ message: never }`). Because two placements of one child (`left` and `right`) share a leaf transition hash while having different footprints, holes, and journal targets, every commit program, event plan, `Plan.emit` chunk, and `Stepped` journal entry keys placed arms by `(placementPath, transitionHash)` (plus enclosing `Machine.each` keys in journal entries). Any machine — including two streams or sibling counters — can be placed arbitrarily many times with zero collisions, and nested `Machine.each` keys never collide with each other or with a child's input fields.
- **Collection membership vs row fields, `start`-state-only row insertion, and strict `oneWriter` (rows 163, 179, 191).** For a `Machine.each` child, the parent owns *collection membership* (initial rows on entry via expression-level `Arr.keyedOf(Lines, [...])`, plus `Transition.insert`, `append`, `remove`, `move`) and never writes row fields (`Transition.patch` or replacing existing rows whole is refused). When the row machine has named states, `Arr.keyedOf` and `Transition.insert` accept **only** the row machine's `start`-state fields (auto-filling `_tag` and nested child `start`s), never an arbitrary state variant. In `oneWriter` (`machineMake.ts`, code fix owed per row 191 after `c5d2eeae5`), root writes **entering** `place.state` (`!mayRunInState(shape, place.state)`) permit initializing `place.at` with `Lit([])`, `Arr.keyedOf`, or chained `arr.append(Lit([]), ...)` provided every constructed row satisfies the row machine's `start`-state rule, while stays within `place.state` keep `preservesEachList` and validate `args[1]` of every `arr.append` against the row machine's `start`-state rule. For a single child machine (in `Machine.states` or `Machine.lift`), the parent may never overwrite the child with an arbitrary literal state — only enter the enclosing state (initializing the child at its `start`), reset to `child.start`, or run a child transition through `Transition.runChild`.
- **Explicit enter, stay, cases, and choose (rows 163, 176).** `.from(s1, s2).to(target, ...)` is strictly for entering `target` (`target` may not appear in `from`), initializing every single child of `target` at its `start`. Staying in one state uses `.in(state.Open).stay(({ state, children, input }) => ...)` (preserving sibling children and scoping `children` strictly to `Open`; the conflicting `from(state.Open).stay(...)` spelling is dropped). A transition that enters from one state and stays from another uses `.cases({ Empty: ..., Open: ... })` with explicit `enter(...)` and `stay(...)` outcomes. Both `.from(...)` and `.in(...)` take `.choose(...)` for conditional branching.

A machine is placed in one of three ways, and code written over it cannot tell which: at the root, under a field of a parent, or over each row of a keyed list. A **placement** (`Machine.Placed<M>`) is the value you get back. It separates read-only expressions, child machines, external reads, and senders (decision rows 166, 190): `state` holds the machine's stored fields and derived members as expressions over the model, `children` holds placed child machines (such as `open.children.lines` and `open.children.checkout`), `needs` holds read-only `Expr`s for the machine's Schema-typed declared reads (opaque `ServerTable` handles are excluded from view expressions), and `send` holds one function per client-callable transition valid in that scope. For example, `send.Add()` returns an **intent**: a transition with its input filled by expressions, kept as data. An intent is what a control sends, what a form posts, what an agent calls and what a test steps.

### How a parent and a child talk (W12 item 45, decision rows 171, 176, 189)

A parent and a child talk through the placement in three typed, inspectable channels, all wired in strict dependency order (zero forward TypeScript cycles) and executing within **one atomic commit** with strict directional acyclicity. Two machines that are not parent and child do not talk directly: each reads through its ancestor or app-level `needs`, and a change to both is a transition of their common ancestor.

1. **Child declared reads (`needs` + interleaved `.wireIn`, item 45(a), row 189).** A child declares read-only external facts as a Schema record (or `ServerTable` descriptor) via `.needs(...)`. The parent supplies each child's `needs` in `.wireIn(s => s.<State>, ({ state, needs }) => ({ childField: { needs: { ... } } }))` (or `.wire(...)` on a single-state machine), interleaved freely with `.deriveIn`/`.derive` stages before `.transitions` — so a child's `needs` can read stored fields and earlier derived members, and a later `.deriveIn` stage can read that child's `needs`-dependent derived members (such as `line.tax`) and feed them to a second child (`checkout`), all with zero casts and zero cycles (satisfying gate G24). Reading a child's `needs`-dependent derivation before its `.wireIn` or omitting a required child `needs` before `.transitions` is a compile-time and definition-time error. Lowering substitutes each `needs.<k>` path with the supplied expression, so nothing is copied and footprints, SQL, and the prover see the exact read.
2. **Parent invoking a child transition (`runChild`, item 45(c)).** Inside `.transitions(...)`, state callbacks `.in(state.Open).stay(({ state, children, input }) => ...)` and `.cases({ Open: ({ state, children, input }) => ... })` bring only that state's `children` into scope (so `children.checkout` is a compile error in `Empty`). A parent transition includes `Transition.runChild(children.checkout.send.Cancel())` — or `Transition.runChild(children.lines.at(input.id).send.Add())` for a keyed `Machine.each` row child — in its writes. The child's guard is conjoined into the parent's guard (refusing the whole commit with the child's explanation if false), and its writes and emits apply atomically. `runChild` flows strictly downward and suppresses re-entrant `onEmit` at the invoking parent transition while allowing emitted records to propagate upward to ancestors, preventing cycles by construction.
3. **Child emitted records -> atomic parent reaction (`.onEmitIn`, item 45(b)).** After `.transitions(...)` (so `send.Archive` is already fully typed), `.onEmitIn(s => s.<State>, ({ children, send }) => ...)` maps a child's emitted record Schema (W12 item 53) to a parent transition reference (`children.checkout.on(OrderPaid, send.Archive)`). For a `Machine.each` child, the reaction receives `{ key, record }` (`children.lines.on(LineCleared, ({ key, record }) => send.LogClear({ id: key, ... }))`). When the child transition commits and emits that record, the parent transition runs in the **same atomic commit**. Multiple records emitted in one child step compose sequentially in emit order; two `onEmit` reactions that can fire in one child step and touch overlapping places are refused at definition time, and if any reaction refuses (or an earlier reaction leaves the state), the entire commit rolls back atomically. Because `onEmit` flows strictly upward (child -> parent -> ancestor), chains terminate in at most tree depth.

*designed* (W12 item 45; rows 171, 176, 189; uses built `Num`, `Ord`, `Arr`, `Transition.set` alongside designed chained `Machine.state`/`Machine.states`, `.deriveIn`/`.wireIn` interleaving, `Transition.runChild`, `.onEmitIn`; assumes `LineState`, `Lines`, `Checkout`, `OrderPaid`, `Receipt`, and `LineId` are defined):

```ts
const Line = Machine.state(LineState)
  .needs({ effectiveTaxRate: Schema.Finite })
  .derive(({ state, needs }) => ({
    total: Num.mul(state.price, state.qty),
    tax: Num.mul(Num.mul(state.price, state.qty), needs.effectiveTaxRate),
  }))
  .transitions(({ state }) => ({
    Add: {
      when: Ord.lt(state.qty, state.stock),
      apply: [Transition.set(state.qty, Num.add(state.qty, 1))],
    },
  }))

const CartWithProtocol = Machine.states({
  Empty: {},
  Open: {
    taxRate: Schema.Finite,
    discount: Schema.Finite,
    lines: Machine.each(Lines, Line),
    checkout: Checkout,
  },
  Archived: { receipt: Receipt },
})
  .start(({ state }) => state.Empty())
  .deriveIn(s => s.Open, ({ state }) => ({
    // Stage 1 (before .wireIn): reads stored fields and `needs`-independent `line.total`.
    effectiveTaxRate: Num.mul(state.taxRate, Num.sub(1, state.discount)),
    total: Arr.sum(state.lines, line => line.total),
  }))
  .wireIn(s => s.Open, ({ state }) => ({
    lines: { needs: { effectiveTaxRate: state.effectiveTaxRate } },
  }))
  .deriveIn(s => s.Open, ({ state }) => ({
    // Stage 2 (after .wireIn): `line.tax` is now unlocked on `state.lines` (row 189, G24).
    totalTax: Arr.sum(state.lines, line => line.tax),
  }))
  .deriveIn(s => s.Open, ({ state }) => ({
    grandTotal: Num.add(state.total, state.totalTax),
  }))
  .transitions(({ state, on, enter, stay }) => ({
    // `internal` marks a parent reaction not callable from clients (rows 164, 180, 188).
    Archive: on(OrderPaid)
      .internal()
      .from(state.Open)
      .to(state.Archived, ({ input }) => ({ receipt: input.receipt })),
    // `children` is scoped strictly inside Open; absent in Empty or Archived.
    AbortCheckout: on(Schema.Struct({}))
      .in(state.Open)
      .stay(({ children }) => [Transition.runChild(children.checkout.send.Cancel())]),
    BumpLine: on(Schema.Struct({ id: LineId }))
      .in(state.Open)
      .stay(({ children, input }) => [Transition.runChild(children.lines.at(input.id).send.Add())]),
  }))
  .onEmitIn(s => s.Open, ({ children, send }) => [
    children.checkout.on(OrderPaid, send.Archive),
  ])
```

### Three limits on the claim

**The type says what coexists along the nesting only.** A rule between two parts that sit side by side ("the cart's total never exceeds the account's limit") is not a shape. It is an **invariant**: a rule written on the Schema as an expression, which MetaKit's prover shows every transition keeps, or answers with the input that breaks it. So "type safe" here is two guarantees with two checkers: TypeScript for the nesting, the prover for the rest. The prover's answer is only as good as the tests that hold it to the evaluator, and only one of MetaKit's 25 analysis and compiler readers (programs that read definitions and answer questions about them) has a finished outside review (MetaKit plan, workstream W1).

**The tree is the shape of ownership, not of dependency.** Which machine owns a field, and when the field exists, is a tree. What reads what is a graph: a total reads the lines, the header reads the total. The design keeps them apart, and that is why moving a view moves no state.

**TypeScript must never see the whole tree at once.** A machine, its transitions and its views are typed against that machine's own part. Only the one line that places a child sees the parent's type, and it sees the child as one named type. Whether that keeps an editor fast on a tree ten states deep is unmeasured; W12 item 39(f)'s benchmark fixture is where it shows, and the first comment on issue `#612` (the earlier successor design issue) reports editor latency in the nearest earlier attempt.

### Roots: one model, more than one authority (decision rows 170, 177, 178, 183, 190, 192)

"One model" is true of how you read it and false of who decides. The fields the browser owns, the rows the server owns, the URL, browser storage, and a replicated document are all parts of the model, and each has a different owner whose word is final. The design calls each a **root**. A root has one authority, its own revision number, and its own journal sequence.

An application composes its roots with `App.make`. Cross-root reads reuse the exact same `needs` mechanism as child machines (read-only, acyclic by declaration order; one root never writes another root's state). Server-backed tables are declared with `Server.table(Product, { key: each => each.id, rowPolicy?, fieldPolicies? })` as a typed **non-`Expr` descriptor `ServerTable<Row, K>`** (never stuffed inside a `Schema.Struct` and never readable as a client `Expr`), mounted on `Root.server({ tables: { products: ProductsTable }, machine? })`, referenced directly in client `.needs({ products: ProductsTable })` (Plan rule 22), and wired in `App.make` to `server.tables.products` (decision rows 178, 190). Because `ServerTable<Row, K>` does not extend `Expr`, passing `needs.products` to `Arr.count` or a view binding is a compile-time error; `Server.query(needs.products, rows => ...)` is the **sole** operation that opens it into a query-scoped `rows: Expr<Keyed<Product>>` returning `Async<Result, QueryError>`, and SQL lowering, authorization, SSR `Cache-Control`, and stream-sharing `evaluatedPrincipalSlice` all read `rowPolicy`/`fieldPolicies` directly off the `ServerTable` descriptor. Reading a variant-only field of a tagged-union root (such as `route.state`) narrows it with 3-arg `Expr.matchTags(on, cases, otherwise)` (using MetaKit's absence value `null`, row 122) or 2-arg `Expr.matchTagsExhaustive`. Cross-root HTTP `status`, declarative `Route.redirect`, and static startup-only opaque `shared: 'public'` stream handlers (row 192) live on `App.make` / `Root.server`, where every root and `principal` are in scope (row 177):

*designed* (decision rows 170, 172, 173, 177, 178, 183, 190; uses built MetaKit `Expr.matchTags`, `Bool.and`, `Bool.or`, `Eq.is`, `Opt.isNone`, `Opt.isSome` alongside designed `Server.table`, `App.make`, `Root.*`, `Route.redirect`; assumes `Product`, `CatalogServer`, `Routes`, `Cart`, and `Prefs` are defined):

```ts
const ProductsTable = Server.table(Product, {
  key: each => each.id,
  rowPolicy: ({ row, principal }) =>
    Bool.or(
      row.isPublic,
      Bool.and(Opt.isSome(principal), Eq.is(row.tenantId, principal.tenantId)),
    ),
  fieldPolicies: {
    costPrice: ({ principal }) => Bool.and(Opt.isSome(principal), Eq.is(principal.role, 'admin')),
  },
})

const ShopApp = App.make({
  roots: {
    route: Root.url(Routes),
    server: Root.server({ tables: { products: ProductsTable }, machine: CatalogServer }),
    prefs: Root.storage(Prefs, { area: 'local', key: 'shop-prefs' }),
    cart: Root.client(Cart, {
      needs: ({ route, server }) => ({
        // 3-arg Expr.matchTags with `null` absence (MetaKit row 122; verified against exprMatch.ts & ops/opt.ts).
        routeCategory: Expr.matchTags(route.state, { Catalog: c => c.category }, null),
        products: server.tables.products, // non-Expr ServerTable handle; openable only via Server.query (row 190)
      }),
      persist: 'server', // roots holding checkout/anti-replay state use 'server'; stateless roots may use 'signed-hidden'
    }),
  },
  http: {
    // Static `Route.fallback({ status: 404 })` handles NotFound; `http.status` computes dynamic cross-root status.
    status: ({ route, server }) =>
      Expr.matchTags(
        route.state,
        {
          Catalog: () => Expr.matchTags(server.state, { Maintenance: () => 503 }, 200),
        },
        200,
      ),
    redirects: ({ route, principal }) => [
      Route.redirect(
        Bool.and(Expr.matchTags(route.state, { Cart: () => true }, false), Opt.isNone(principal)),
        Routes.Home(),
        { status: 302 },
      ),
    ],
  },
}).derive(({ cart, prefs }) => ({
  currency: prefs.state.currency,
  headerCount: cart.state.lineCount,
}))
```

Two rules follow, both already kept by Foldkit Plus (the existing UI framework in this repository; `docs/state-model.md`).

- **Two ways in.** A transition is the only way *the application* changes a root. An authority handing over something it already decided (a server's answer, the URL on Back, an async IndexedDB load or cross-tab `storage` update, the state a resumed page carries) is an **installation**: an atomic change with no guard. Without it every server answer has to pretend to be a user's Message.
- **What you see is confirmed plus pending.** For a root whose authority is elsewhere, a view reads the authority's last word with the application's unacknowledged intents applied on top. That is a derivation, like any other.

A **commit** is one atomic change within a root: its new immutable version, which paths changed (the **delta**), and what was emitted. **One paint shows one consistent snapshot:** each root commit advances that root's slot in the runtime's current multi-root snapshot tuple and marks affected holes; in the single microtask flush after the committing task, all marked holes are evaluated against that one latest snapshot tuple and written together before paint ([view core](./metakit-ui-view-core-DESIGN.md)). A single paint never observes a half-committed root or two different versions of the same root.

### Routing: the URL as a typed root (decision rows 172, 177, 190)

Routing is part of the first slice (`docs/direction.md`), not an afterthought. A **route tree** (`Route.tree`) is strictly pure, renderer-agnostic data — it carries no view layouts and no cross-root server expressions, so importing `Routes` in a server test or terminal app pulls in zero views and creates zero circular dependency with `App.make` (row 177). It derives both a bidirectional Effect Schema codec (between URL `(pathname, search)` and a nested tagged union of route values, held to round-trip laws) and typed route constructors (Plan rule 22 — no hand-assembled URL strings). Because URL path segments and query parameters arrive as strings, `params` and `search` require string-decodable Effect 4 Schemas (such as `Schema.FiniteFromString`, `Schema.FiniteFromString.check(Schema.isInt())`, `Schema.Literals`, `Schema.String`, branded string Schemas, or `Route.intParam` sugar over `Schema.FiniteFromString.check(Schema.isInt())`; non-string-decodable Schemas are refused at definition time, row 190):

*designed* (decision rows 172, 177, 190; uses built Effect 4 `Schema.FiniteFromString.check(Schema.isInt())` and `Schema.optionalKey` alongside designed `Route.tree`, `Route.view`, `App.Placed`; assumes `AppShell`, `ShopLayout`, `Category`, `SortOrder`, `Sku`, `HomeView`, `ListView`, `ItemView`, `CartView`, and `NotFoundView` are defined):

```ts
const Routes = Route.tree({
  Home: Route.leaf('/'),
  Catalog: Route.branch('/shop/:category', {
    params: { category: Category },
    search: {
      sort: Schema.optionalKey(SortOrder),
      page: Schema.optionalKey(Schema.FiniteFromString.check(Schema.isInt())),
    },
    children: {
      List: Route.leaf('/'),
      Item: Route.leaf('/:sku', { params: { sku: Sku } }),
    },
  }),
  Cart: Route.leaf('/cart'),
  NotFound: Route.fallback({ status: 404 }),
})

// `Route.view` mirrors the route tree structurally (zero 'Catalog/List' magic strings; layouts live here once).
// Lowering produces nested `Ui.match` nodes: navigating List -> Item keeps AppShell and ShopLayout mounted.
const routeView = (app: App.Placed<typeof ShopApp>) =>
  Route.view(app.roots.route, {
    layout: (_route, outlet) => AppShell(app, outlet),
    children: {
      Home: () => HomeView(app),
      Catalog: {
        layout: (catalog, outlet) => ShopLayout(app, catalog, outlet),
        children: {
          List: list => ListView(app, list),
          Item: item => ItemView(app, item),
        },
      },
      Cart: () => CartView(app),
      NotFound: () => NotFoundView(),
    },
  })
```

- **Navigation and links.** `Root.url(Routes)` creates a URL root machine whose transitions are mirrored into `history.pushState`/`replaceState` (Back and Forward arrive as installations). `Ui.link({ to: Routes.Catalog.Item({ category, sku }), label })` renders `<a href="...">`, dispatching `Navigate` with script and navigating natively without script.
- **Branch-scoped `SetSearch` and GET forms (row 177).** Each matched route placement whose branch or leaf declares `search` exposes its own typed `send.SetSearch(patch)` transition (such as `catalog.send.SetSearch`, whose input Schema is `{ sort?, page? }`), never one untyped root-union `SetSearch`. `Ui.form(catalog.send.SetSearch, (f, form) => ...)` infers `f.sort` and `f.page` directly and lowers to `<form method="get">`, working identically with and without script.
- **No route loaders.** Route data demand is derived from `route.state` via ordinary `.deriveIn` and cross-root reads.
- **Status and redirects.** Static per-route status (such as `404` on `Route.fallback`) sits on the route node; dynamic cross-root HTTP `status` expressions and declarative `Route.redirect(when, targetRoute, { status: 302 | 303 })` live on `App.make`'s `http` config (above), where `route`, `server`, `cart`, and `principal` are all in scope (used both for auth gates and POST-Redirect-GET after no-script form posts). On the server, requests run in a fixed order: decode URL -> authenticate principal -> evaluate redirects -> evaluate demand and run ready reads in parallel -> hold first flush only for reads reaching `<head>` or `status` -> render once into the sink.

### What stays out of the model, and view-local roots

Focus, hover, scroll position, a caret and a running animation are known only to whatever draws the screen (the **host**) and stay there. The test is `docs/state-model.md`'s: is it replayed, stored, sent, or read by a transition to decide something? A pointer moving 120 times a second decides nothing and must not be a commit.

Between those and the application's own state is a third kind, and the sketch had no home for it: whether a menu is open, which option of a list box is highlighted, which tab of a tooltip group is showing. It deserves named states (an open menu with no highlighted item should have no spelling). It should not be a field the application's author must add to the root Schema for every tooltip, and it should not go through the application's commit sequence.

**Proposed** (decision row 148): a **view-local root**. A view may place a machine for as long as that part of the view is mounted. It is a root like the others, with the mounted view as its authority: typed as a machine, changed only by transitions, read by expressions, visible to the tools. It differs in three declared ways: it lives as long as the mount, it is not journaled or sent unless it says so, and no transition of another root reads it. This is where the widget kit's state goes in stage 3 (rebuilding Foldkit Plus on MetaKit UI). It bends "one central model" on purpose; "Where this revises the maintainer's vision" says why.

## 2. A derivation is part of the model

The maintainer: "a derivation of the central model, the central store, is itself a part of the central store, theoretically. Theoretically it's the same thing."

For reading, it is the same thing, and the design makes it literally so. A machine declares **derived members** beside its stored fields (W12 item 43), and everything reads them through the same **handle** (the placement's `state` object, whose properties are typed expressions): a view, another derived member, a guard, a child's declared read, a server query, a proof. MetaKit's kernel already treats a path to a stored field as an expression, so a reader has nothing to tell apart. The screen is a derivation too: a view is an expression from the model to a tree of a host's terms.

What differs between stored and derived is not kind. It is three facts.

| Fact | Stored field | Derived member |
|---|---|---|
| Can it be written | Yes, by its machine's transitions | No. `set(state.total, …)` is a type error on that line, because `set` takes a path and a derived member is not one |
| Is it the truth | Yes: journaled, sent, restored | No: always rebuilt from stored fields, or carried as a cache that its definition's **content hash** (a hash computed from the expression data tree itself) can invalidate |
| Can it be behind | No | Only if it says so (below) |

Everything else about a derived member is **materialisation**: where its value is held and where it is worked out. The framework picks one per member and may change its pick; no reader can tell.

| Materialisation | Means | When chosen |
|---|---|---|
| Inlined | No value exists; its definition is substituted into whatever reads it | Nothing observes it directly |
| On read | Worked out when asked, remembered for that version | Cheap, or rarely read |
| Kept | Held, and updated from each commit's delta | Observed, and costly to work out again |
| Constant | Worked out at build or on the server, shipped as a value | No transition reachable on this page writes what it reads |
| Elsewhere | Worked out on the server or in the database | It reads rows only the server holds |

For a kept value, each pair of a transition and a derived member has a **change plan** worked out ahead of time: *unaffected* (the write and the reads are disjoint), *preserved* (the write provably leaves the value equal, as a transfer between two rows leaves their total), *delta* (a cheaper update from the old value), or *recompute*. **Built**: the lookup from a write to the expressions that read it (`@doeixd/metakit/graph`), a step that reports what it changed (`Machine.stepObserved`), sums and counts that take a delta in constant time (`/aggregates`), and **footprints** — the static set of state paths a transition reads or writes, classed as *must* (always) or *may* (conditionally) (`Transition.footprint`). **Planned**: the change plan (W12 items 3 and 21), kept collections (W12 item 24). **Probed** for this page: the lookup is still coarser than the step, and says a write to one row's quantity reaches a count of the rows. The second pass found why (a count reads the list as one place, and needs a place for which rows exist, apart from their fields) and ran the footprints on the cart: they alone answer *unaffected* for 10 of its 18 pairs, and of the other eight one is wrong for that reason. The plan's data, the structure a commit runs, the rule for each kind of kept value and the cost of a press against Solid's signals are on [the change page](./metakit-ui-change-DESIGN.md).

Three rules keep "the same thing" from going wrong.

- **Dependency-ordered interleavable stages, no cycles, and per-state scope (decision rows 163, 176, 178, 189).** A machine is built in data-dependency order: `Machine.state`/`Machine.states(...)` -> `.start(...)` -> `.needs(...)` -> interleaved `.deriveIn(s => s.<State>, ...)` / `.derive(...)` and `.wireIn(s => s.<State>, ...)` / `.wire(...)` stages -> `.transitions(...)` -> `.onEmitIn(...)` -> `.runs(...)`. Because derivations and child wiring interleave top-to-bottom before `.transitions` and `.runs`, every child `needs` expression can read earlier derived members, later parent derivations can read wired children's `needs`-dependent derived members (unlocking strictly after `.wireIn`), guards/writes/`runs`/views read all stored and derived members through the same `state` handle with full inference and zero annotations, and cycles have no spelling. A per-state derivation exists only while the machine is in that state: its kept indexes are created on entry and torn down on exit, and a server read (`Server.query(needs.products, ...)`) declared inside `Open` joins `demand` only while `Open` is active. `Machine.each(Lines, Line)` exposes `Line`'s `needs`-independent derived members immediately and `needs`-dependent derived members after `lines` is wired.
- **Kept is decided for all transitions together.** A kept value is updated by every transition that can change it, or marked to rebuild. Deciding per transition leaves a stale intermediate, which is the failure the project's 2026-12-01 design post on incremental derivation walks through.
- **A value that may be behind says so in its type (decision row 169).** A derivation marked as allowed to run after the commit that changed it, and a read worked out on the server (including a streamed server read), have one 4-variant status type `Async<T, E>`: `Waiting`, `Behind` (carrying the value so far plus `reason: 'stale' | 'streaming'`), `Current`, or `Failed` (carrying the last value if any). A view cannot reach the value without saying what the other cases look like. An ordinary derived member has no status and is simply its value.

## 3. Nothing is copied to keep the past

The maintainer: "You don't actually have to clone everything. You can keep everything because everything's declarative and inspectable."

Three structures give this, and each is built somewhere in the repository.

- **Versions share structure.** A step returns a new model that shares every part it did not write. **Measured**: a one-row step through `Machine.each` is flat from 1,000 rows to 100,000 (22 to 47 µs, W12 item 42).
- **The journal.** Every commit is one entry in one sequence: for a transition, the content hash of its definition (by header table index), its hierarchical placement route (including enclosing `Machine.each` keys, decision row 179), its input, and its recorded writes with values; for an installation, what was installed. A transition is data and a step is pure, so a version is also "an earlier version, then these entries". Answers to work in flight are Messages, so they are in the journal, and a replay starts no work. **Built**: journals with replay, in memory and SQLite, in the repository's `packages/successor` and `foldkit-durable` packages; neither keys an entry by a definition's hash.
- **Checkpoints.** A version held on purpose. Any other version is rebuilt by replaying from the nearest one.

So one construction covers what are usually five features. The **visible model** is a base and an ordered list of pending intents, folded by the ordinary step with nothing started.

| Feature | Is |
|---|---|
| Optimistic update | One pending intent; it leaves the list when the base includes its result. Rejected, it is dropped and the fold runs again. Nothing is undone |
| Offline | The list, stored. Each intent is sent again under its original id |
| Branch | A checkpoint and a list of its own. Promoting it submits its intents to the current authority |
| Time travel | A cursor into the journal |
| Undo | Dropping a pending intent. Undoing a committed change is a new transition |

**Where "keep everything" stops.** These are limits of the statement, not of the implementation.

- **Memory.** Sharing makes an old version cheap to make. Holding one still pins every row it had. So what is kept is a declared **retention policy** (W12 item 46): how much journal, which checkpoints. Kept derived values and their indexes belong to the newest version; an old version's are rebuilt when it is looked at.
- **Secrets (decision row 168).** A field of `Schema.Redacted(T)` is replaced by a redaction marker before any journal entry is written. In transition inputs it needs no wrapper (`Journal.replay` applies writes and never reads inputs). In a journaled root's state Schema, a secret field must allow absence (`Schema.Option(Schema.Redacted(T))`), replaying as `Option.none()` so every rebuilt state remains Schema-valid; a required `Schema.Redacted` field in a journaled state is refused at definition time.
- **The world.** State is kept; effects are not. Restoring a version does not un-send an email. Replaying a journal reproduces state and never I/O.
- **Code (decision rows 167, 179, 184).** Playback is two operations: `Journal.replay` applies recorded writes under the segment's Schema with no transition code loaded (crossing Schema migrations at segment checkpoints); `Journal.verify` re-runs recorded commands by executable content hash and structural placement route against a build and refuses by name on the first entry whose definition changed or differs (reporting entries with redacted inputs or reads intersecting active redacted state places as `skipped-redacted`).
- **Another thread.** Sharing structure works inside one JavaScript heap. A worker gets its own copy and is kept in step by being sent the same journal entries. That is the same construction, and it is a copy.

What an entry holds, the header, checkpoints, the retention policy, redaction through Effect's `Schema.Redacted`, `Journal.replay` vs `Journal.verify`, time travel and event sourcing are specified once on [the event sourcing page](./metakit-ui-event-sourcing-DESIGN.md) and linked from [the effects page](./metakit-ui-effects-DESIGN.md) ("History").

## 4. Work that takes time is a named state

The maintainer: "you can do async and stuff and time slicing by doing a derivation of the model."

The design reads this as two things, and has both. A *derived model* (the last section's base plus pending list) is what work can proceed against without copying. A *derived set of what is running* is this section.

**A request being waited on is a state.** `Paying { orderId }` is a named state of the checkout. The type says what is pending, a reloaded page knows what it was waiting for, and the machine's own diagram lists what can happen next.

**What is running is a derivation.** Each state may declare what runs while the machine is in it: a description, as data, of a request, a timer or a subscription, with its parameters as expressions. The set of all such descriptions for the current model, together with the reads that observed derivations need, is the **demand**. After each commit the runtime compares the demand with what is running, starts what joined and stops what left. That is its whole job. No view starts a request, and a route needs no loader.

*designed* (W12 item 47; rows 163, 164, 173; assumes `OrderId`, `Receipt`, and `chargeUrl` are defined):

```ts
const Checkout = Machine.states({
  Idle: {},
  Paying: { orderId: OrderId },
  Paid: { receipt: Receipt },
  Declined: { reason: Schema.String },
})
  .start(({ state }) => state.Idle())
  .transitions(({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: OrderId })).from(state.Idle).to(state.Paying, ({ input }) => input),
    Settled: on(Schema.Struct({ orderId: OrderId, receipt: Receipt }))
      .from(state.Paying)
      .when(({ state, input }) => Eq.is(state.orderId, input.orderId))
      .to(state.Paid, ({ input }) => ({ receipt: input.receipt })),
    Refused: on(Schema.Struct({ orderId: OrderId, reason: Schema.String }))
      .from(state.Paying)
      .when(({ state, input }) => Eq.is(state.orderId, input.orderId))
      .to(state.Declined, ({ input }) => ({ reason: input.reason })),
  }))
  .runs(({ state, send }) => [
    state.Paying.runs(({ orderId }) =>
      Http.post(chargeUrl, {
        id: orderId,
        body: { orderId },
        retry: Retry.times(3, Backoff.doubling('200 millis')),
      }).answers(send.Settled, send.Refused),
    ),
  ])
```

The transitions of this block compile today in another spelling and were run for this page (`Machine.phases` over a tagged union; "The smallest complete example"). The canonical chained `Machine.states(...).start(...).transitions(...).runs(...)` builder (retiring `Machine.make({ states })`, row 176), `Http.post`, and `answers` inside `runs` are designed (standalone `state.<Name>.answers(...)` on `Machine.make` is **built**, 2026-12-06; multi-edge `.cases` answer validation in `machineMakeStates.ts:400` is an owed code fix per rows 180 and 188).

The rules, each with the failure it prevents.

- **Cancelling is leaving the state.** There is no cancel call to forget. Leaving `Paying` removes its member from the demand and the runtime stops it.
- **A race is settled by admission, not by timing.** Stopping a request does not stop an answer already on its way. The answer is a Message that names the request it answers, and a transition from a state that no longer holds that request is refused. **Probed**: with the checkout waiting on order `o-2`, `Settled` for `o-1` is refused with the guard as the reason, and `Settled` for `o-2` is admitted. Because the model is protected by the guard, *when* the request was stopped cannot be seen in the model. Section 7 leans on this.
- **Starting again is at least once.** A page reloaded or resumed in `Paying` runs the request again. That is safe only if a mutating request carries an id the other side deduplicates on, so every mutating `Http` description (`post`, `put`, `patch`, `delete`, `POST` streams) requires an explicit `id` bound to a field of the waiting state, checked where the machine is built (decision row 173). Safe `GET`/`HEAD` reads do not require an id.
- **What may answer is named by value — and clients cannot forge it (decision rows 164, 179, 180, 188).** `.answers(send.Settled, send.Refused)` marks those arms `origin: 'answer'`, which excludes them from `Machine.messages(machine)` (client-callable wire Messages, **built** 2026-12-06) and puts them only in `Machine.answers(machine)` (runner-only, **built** 2026-12-06). View controls refuse `'answer'` and `'internal'` intents at compile time; `Machine.messages` refuses any wire payload carrying a `supplied` field (**built** 2026-12-06); and `Machine.dispatchClient(machine, state, message, options?)` (**built** in `604e5ceb4`) refuses answer arms and `'supplied' in message` (taking host-provided `{ supplied }` solely in the 4th `options` argument, matching `Machine.dispatch` and `Machine.update`). **Code fixes still owed before W7 step 2 (rows 179, 180, 188):** hardening `Compile.machine` to `(state, message, options?)` refusing `'supplied' in message` plus adding `Compile.machineClient` excluding `'answer'`/`'internal'` arms (and excluding them from emitted client chunks), adding `'internal'` origin (`ArmOrigin = 'client' | 'answer' | 'internal'`), pruning empty child router arms recursively, and validating multi-edge `.cases` answers via `edges.some(...)` plus full source-state coverage. Because answers are named by value, **resume analysis** (computing which state fields and transitions a server-rendered page must carry; W12 item 14) still knows every reachable transition.
- **Optimistic demand is split by purity (decision row 162).** On a server-owned root with unconfirmed optimistic intents, read-only descriptions (`effectKind: 'read'`: framework reads, `Http.get`, `Http.head`, `GET` streams, `Signal.of`) read the **visible model** so optimistic changes prefetch and cancel cleanly on rejection; side-effecting descriptions (`effectKind: 'write'`: `Http.post`, charges, timers, sockets, server intents) read only the **confirmed model** (equal to visible on browser-owned roots), so a rejected optimistic transition never triggers an external side effect.
- **A request's answers leave the state; a subscription's may stay.** A request is answered once. A socket or a timer answers many times, with transitions that stay in the state. The runtime gives each running member a token and drops events from a retired one, so a subscription that was stopped and started again cannot deliver the old stream's events. This amends the sketch, which required every answer to leave the state.
- **Stopping the waiting is not stopping the work.** Leaving `Paying` stops the browser's request. Whether the charge happened is the server's knowledge. Work that must finish is the server's work, in the server's root; the client's state only waits on it.
- **Effects stay at the edge.** The model never holds a promise, a fiber or a closure. A description is run by a handler that an Effect Layer supplies, typed by what it needs and by the Messages it can answer with. Work written as ordinary Effect code is allowed and is opaque: it runs, and nothing reads it (section 5).

**Time slicing.** Three things can be put off, and none of them is a transition: a step is atomic and small.

- A derivation marked as allowed to run later is worked out when the frame has time. Until then its status is *behind*, which a view must handle, so no paint shows it as current. If commits arrive meanwhile it is moved forward by their deltas, not started again.
- A view over a large collection mounts in pieces by iterating a collection that is marked the same way.
- An intent marked as able to wait is applied on a branch while the committed model keeps answering input, and the branch is promoted when its derivations are ready or dropped if the user moved on.

The closed set of effects with their policies, what identifies a piece of running work, the plain runner, the helper for a chain of waits, and what a server hands a browser to resume are specified on [the effects page](./metakit-ui-effects-DESIGN.md).

**Streams.** A subscription whose answers stay in the state is also how a stream works: the rows of a report, the tokens of an AI answer, a live read. The waiting state holds the request's id and the stream's cursor, each element is an answer admitted only past the cursor, and a reconnect, a reload or a handoff from the server resumes from the cursor in the model. A streamed server render sends each committed entry with the markup of the places it wrote, in journal order. [The streams page](./metakit-ui-streams-DESIGN.md) specifies it, with a comparison with Solid 2.0's `live` and `broadcast` (W12 item 60; gates G34 and G35).

## Async as defunctionalized delimited continuations

The maintainer asked (2026-12-05) how the derived model, incremental view maintenance and delimited continuations relate, and how that relates to Effect: "I think the async model with the derivations is related to delimited continuation somehow." It is, exactly, and saying how explains why sections 2 to 4 fit together. This section adds no mechanism. It names the one that is already there.

### The three ideas, in plain words

**A continuation** is "what the program does next", treated as a value. When code awaits a charge, the continuation is everything that will run once the answer arrives. **A delimited continuation** is the rest of the computation only up to a marked boundary (a *prompt*), so the code outside the boundary carries on by itself (Danvy and Filinski, 1990). **An effect handler** is code at such a boundary that is handed an operation ("charge this order") together with the continuation, and decides whether to resume it once, several times or never (Plotkin and Pretnar, 2009 and 2013).

**Effect is this, in one particular form.** In `Effect.gen`, each `yield*` suspends a generator, and the suspended generator frame is the continuation of that point. A fiber is that stack of frames kept on the heap; the runtime is the handler that resumes it; interrupting a fiber is choosing never to resume it, after running its finalizers. A service supplied by a Layer is the mildest kind of handler: it answers an operation and always resumes exactly once, and never sees the continuation. Two properties matter here. Effect's continuations are **one-shot**, because a JavaScript generator frame cannot be copied. And they are **closures**: nothing can store one, send it, print it or ask what it reads.

**Defunctionalization** is Reynolds's technique (1972) for getting rid of exactly that. Wherever a program would build a function, it builds a plain record instead: a tag saying which function it is, and fields holding the variables the function had captured. One ordinary `apply` function, with a case per tag, says what each record does when called. Danvy and Nielsen (2001) show that doing this to a program's continuations turns it into a state machine, and that many hand-written state machines are continuations someone defunctionalized without saying so.

### What that makes the async model

Section 4's model is a defunctionalized delimited continuation, piece for piece.

| In the theory | In this design |
|---|---|
| The continuation of "await the charge" | The named state `Paying { orderId }` |
| The tag of the defunctionalized record | The state's name |
| The record's fields: the captured variables | The state's fields |
| `apply`: what the continuation does with an answer | The transitions that leave the state |
| Resuming | Sending the answer as a Message |
| The prompt: how much is captured | The machine whose state it is, with its children. The rest of the model is outside and carries on |
| The operation performed | The description the state `runs` |
| The handler | The runner, on Effect or in plain code |
| Dropping a continuation | Leaving the state by another transition. The children inside it go with it |

Elm had half of this. A constructor of its `Msg` type, passed to a command as "wrap the result in this", is a defunctionalized continuation, and `subscriptions : Model -> Sub Msg` already derives what should be running from the model and reconciles it. What Elm leaves out is the other half: the captured variables live wherever the author put them in the model, nothing ties a `Msg` to the state that was waiting for it, a stale answer is the author's to detect, and a command is a value nobody can read. This design adds four things: the waiting state is typed and holds what it waits with; what may answer is named by value; admission refuses an answer that is not for this wait; and requests, not only subscriptions, are derived from the model.

### Two disciplines that are easy to conflate

**At most once is given by the state.** A continuation that is a state is consumed by being resumed: after `Settled`, the checkout is `Paid`, and a second `Settled` finds no `Paying` to leave. No bookkeeping is needed for it.

**The right one is given by the id.** The guard that compares the order's id answers a different question: is this the answer to the wait that is current now, or to an earlier wait that was abandoned and happens to have the same state name? That is the identity of a captured continuation, which a closure has for free and a record must carry as a field.

A subscription is the case where resuming does not consume: its answers are transitions that stay in the state, each producing the state the next is applied to. That is a continuation resumed in sequence, as a coroutine is. It is still linear: no state is ever resumed twice from the same point on the committed line.

### Is there a use for resuming more than once?

Yes, and it is one of the things a closure cannot give. Because the continuation is an immutable value in a model whose versions share structure (section 3), resuming it twice is free: apply two different answers to the same state and get two models.

- **On a branch.** An optimistic path predicts the server's answer and resumes with the prediction; when the real answer comes, the prediction is dropped and the same state is resumed again with the truth.
- **In the prover.** Showing that a rule holds after "any answer" is resuming the waiting state with every answer at once, symbolically. This is what `Prove.machine` does with a machine's transitions today.
- **In tests and tools.** Generated sequences try both `Settled` and `Refused` from one state; a devtool can show what each would do without either happening.

What stays one-shot is the world. On the committed line, with the authority's real answer, a wait is resumed once, and the effect is started at least once and deduplicated by its id (section 4). So the rule is: **many-shot for pure exploration, one-shot at the authority.** Nothing new is needed to enforce it: a branch is a derived model and commits nothing.

### What follows from the continuation being data

Each of these was claimed in an earlier section. Here is why they are one fact.

- **Resuming a page.** A page that reloads, or is handed from the server to the browser, loses every closure. The waiting state is in the model, so the continuation survives, and the demand says what to start again. Durable execution systems such as Temporal get the same result another way: they keep the closure and rebuild it by replaying a recorded history through deterministic code. Here nothing is rebuilt, because nothing was a closure.
- **Reading code that is waiting.** What a suspended fiber will read and write when it wakes is unknowable. What `Paying` will do is its outgoing transitions, each with a footprint, a guard a tool can explain and a place in the diagram.
- **No effect runtime on the page** (section 7). A scheduler of fibers exists to hold and resume closures. With the continuation in the model, resuming is one call of the step function, so a declared effect needs only something to start it, stop it and send its answer.
- **Cancelling is a transition**, not a message to a fiber that may or may not arrive in time.
- **Replay is exact.** The journal holds every resumption as a Message, so replaying it resumes every continuation in order and starts nothing.

### Where incremental view maintenance comes in

Incremental view maintenance (IVM) is keeping a derived value up to date from each change, without working it out again (section 2). It meets continuations in three places.

**It computes what to start and stop.** The demand is a derived collection over the model: one member per waiting state, with its parameters evaluated. Kept by IVM, each commit yields its delta: these members joined, these left. The runner starts and stops exactly those. It is a reconciler for effects, in the way a view's binding plan is a reconciler for nodes, and both are driven by the same deltas. A caution on the shorthand "IVM is the scheduler" (raised during design review): IVM decides *what* should be running. *When* a started thing runs is still the runner's and the host's.

**A paused derivation is a continuation too.** A derivation that is allowed to be behind, stopped part of the way through a fold, is the fold's continuation as data: the value so far, the position reached, and the version it was reading. IVM is what lets it be moved forward and not restarted: a later change to a row already folded is applied as a delta to the value so far, and a change to a row not yet reached needs nothing, since the fold will read the new row when it gets there. That works only where position is stable under insertion and removal, which a keyed list's order keys are (decision row 143), and only for folds whose operation has a delta rule.

**The visible model is a fold over waiting intents.** Each pending intent is itself a small wait: for the authority's verdict. The visible model is the base with the pending list folded over it, kept values are moved by the pending intents' deltas, and a rejection drops one element and refolds. Rolling back is dropping a continuation, never undoing a write.

So the maintainer's three things are one construction seen from three sides. The **derived model** is what continuations are resumed against. **Defunctionalized continuations** are how waiting is stored in it. **IVM** is how everything that depends on either stays current, the list of what should be running included.

### Where Effect stays, and the exact limit

Effect is the handler language at the edge. A description from the standard set (section 7) has a handler small enough to write twice, once on Effect and once in plain code. Everything on a server, in a test and in development runs on Effect as written.

The limit is an ordinary Effect written by an author. `Effect.gen` with five awaits in it holds five continuations as generator frames, and the model sees none of them. It is one opaque step: it keeps Effect in its chunk, it cannot be inspected, and it is resumable only at the states around it. A page that reloads in the middle of it starts it again from its beginning.

**Could a build step defunctionalize it?** In principle: a transform that turns a generator into a state machine, one state per `yield*`, is what compilers of `async` functions do. The design declines it, for four costs.

- It needs a compiler of TypeScript source. Section 5's whole method is that no parser is needed.
- Each state's fields would be the locals alive at that `yield*`. They have TypeScript types and no Schema, so they cannot be stored, sent or checked, and a captured closure among them has no form at all.
- The states would be named by position in the source (`state_3`), so a diagram of them explains nothing, and any edit to the function changes their identities, which breaks resuming across a deploy.
- Most of what such code does is not in its syntax. Racing, forking, scopes, finalizers and uninterruptible regions are the runtime's behaviour, and cutting at each `yield*` does not capture them.

The other known route is the replay one: record each awaited result in the journal and rebuild the frames by running the function again from the start. That keeps Effect on the page and requires the function to be deterministic, so it is a route for a server, later, and not for a small page.

What the design offers instead is that the author writes the waits that matter as states, which is what section 4 is. If writing a chain of them by hand proves tedious, the remedy is a helper that takes a sequence of steps as data and derives the states, so the defunctionalizing is done where the program is built and not by reading its source. Issue `#612`'s comment of 2026-11-28 15:05 (§8) asks for such a layer as an option. It is not yet scheduled as its own workstream item, and W12 item 47 notes it.

### Sources

- John C. Reynolds, "Definitional Interpreters for Higher-Order Programming Languages", 1972, reprinted in *Higher-Order and Symbolic Computation* 11 (1998). [doi:10.1023/A:1010027404223](https://doi.org/10.1023/A:1010027404223). Defunctionalization.
- Olivier Danvy and Lasse R. Nielsen, "Defunctionalization at Work", PPDP 2001. [doi:10.1145/773184.773202](https://doi.org/10.1145/773184.773202). Defunctionalized continuations as state machines.
- Olivier Danvy and Andrzej Filinski, "Abstracting Control", LFP 1990. [doi:10.1145/91556.91622](https://doi.org/10.1145/91556.91622). Delimited continuations.
- Gordon Plotkin and Matija Pretnar, "Handlers of Algebraic Effects", ESOP 2009, [doi:10.1007/978-3-642-00590-9_7](https://doi.org/10.1007/978-3-642-00590-9_7); and "Handling Algebraic Effects", *Logical Methods in Computer Science* 9(4), 2013, [doi:10.2168/LMCS-9(4:23)2013](https://doi.org/10.2168/LMCS-9(4:23)2013). Effect handlers.

Each identifier was checked against Crossref's record of the title on 2026-12-05. The papers were not re-read for this page; what is said of them is their well-known content. The account of Effect's runtime is from its public behaviour, not from a reading of its source, and the account of Temporal is from its documented model.

## 5. The application is its own syntax tree

The maintainer: "We have all the data defined in JavaScript... We could just literally pass everything, our entire app, to a function and optimize it or we could just render it as is."

That is the design's method. A machine, a derived member, a view and an intent are each a tree of data, built once by ordinary TypeScript that runs when the module loads. There is nothing to parse and no second language.

What each part gives a function that reads it:

| Read from | Gives | State |
|---|---|---|
| A transition | What it reads and writes, by place, as must or may; whether it can refuse | Built (`Transition.footprint`) |
| A transition and a derived member | Whether the write can change the value, and how to update it | Lookup built, coarse; change plans planned |
| A machine | The diagram of its named states; what can be sent from each | Built for one machine (`Machine.diagram`, `Machine.affordances`) |
| A guard | The same rule as a disabled control, a server's refusal, a form's constraints and a database check | Built |
| A transition and an invariant | A proof, or the input that breaks the rule | Built for the supported fragment (expressions and transitions without opaque functions) |
| A derived member over server rows | SQL | Built for expressions and aggregates |
| A view | The static markup with numbered places for what changes (the **template**); for each place, its expression and its target (the **binding plan**); for each control, its intent (the **event plan**) | Proposed |
| An intent | The form it posts with no script | Built on Foldkit; proposed here |
| The event plan and the transitions | The Messages a page can still send, and the fields they need | Planned (W12 item 14) |
| The demand | The rows a route needs, with nothing drawn | Proposed |
| A definition | A content hash: its identity across builds and deploys | Built (per node, W12 item 38) |
| A state's `runs` | What is in flight, what may answer it, and how to start it again | Proposed |

### Where the likeness to Lisp stops

A Lisp program can quote any of its own code. A JavaScript value cannot: a closure is not data. So the application is its own syntax tree exactly as far as it is built from terms, and no further. Four places hold a function that can be run and not read. The design calls each **opaque**.

- An ordinary TypeScript handler used as a transition (`Transition.opaque`). 8 of the 39 Messages of the `domains-plus` sample application are such handlers (**measured**, `docs/direction.md`).
- A region of a view drawn by ordinary code.
- A handler for work in flight written as ordinary Effect code.
- A formatting or host function with no operation behind it.

Plain TypeScript that runs once while a definition is being built is not opaque: its result is the data.

An opaque term stops every analysis at its edge. Its reads and writes are whatever its author declares, and what is undeclared is "everything". Four things keep that small.

- **A declared footprint is tested, not trusted.** In development and in tests the runtime runs an opaque transition against a recording proxy and fails if it reads or writes outside its declaration (proposed; W12 item 50). That is evidence from samples, which MetaKit plan rule 4 keeps apart from formal proof, and it is more than the promise today.
- **The report names every opaque term and what it cost**: the Messages that cannot be cut into their own chunk, the fields that must be sent because of it, the derived values that fall back to recomputing.
- **The vocabulary grows where real pages are opaque.** Formatting numbers and dates is the known case: without an operation for it, every price is an opaque region.
- **The framework's own composition must never be opaque.** When this page was written it was: `Machine.each` built each field a row machine writes as an opaque node that ran the child's step. **Fixed the same day** (W12 item 44(d), `d336dcb2e`): placing a row machine is now substitution, a placed step is read by SQL and the prover as a hand-written one is, and only a child that is itself opaque still steps the child. Gate G23 holds it.

A second place the likeness stops matters for the next section: **a value does not know which module it came from.** A function over the application can read everything about a transition except where its opaque handler lives on disk. Whatever prints modules needs that from the bundler.

## 6. Compiling is a function, and the runner is a service

The maintainer: "We don't have to have a separate compiler like Solid does in Vite because it's almost Lisp-like... We can just pass it to a function, which can compile it down, or provide it as a layer or a service."

The design splits this into two things that the sketch had as one.

**The plan is data.** `Plan.of(app, view)` is a pure function from the application to a **plan**: the template, the binding plan and the event plan; for each transition, its footprint and the change plan for each derived member; the materialisation chosen for each derived member; the Messages reachable from each named state; the demand per route; and a report of what stayed opaque and why. The plan has a content hash, so an unchanged application is never planned twice. Every tool in section 10 reads it.

**Three ways to run a plan**, which differ only in when work is done:

| Way | When | What runs | For | State |
|---|---|---|---|---|
| Interpreted | Never compiled | The reference evaluator walks the definitions | The reference; a test; a first run | Built for steps and expressions |
| Prepared | In the process, at start | Closures made from the plan: a path is a property read, a step is one function | A server; development; a long-lived page | Built for an expression (`Interpreter.prepare`; falls back to `evalNode` in `hybrid` mode for `Rows` folds and uses `Effect` for SHA-256 fingerprinting) |
| Emitted | At build | Modules printed from the plan: one per placed Message `(placementPath, transitionHash)`, each importing only what it calls | A production page | Built for a step (`Compile.transition`, `Compile.machine`, `Compile.expr`, `Compile.source` unified onto one `J.Module` lowering in `7c28d1e2b`; `loadables()` with hash-indexed zero-Effect `@doeixd/metakit/loadables`; `Schema.Option` lowering per row 157; explicit `delete`/`keyed-field-delete` markers, `HoldPlan`-projected `observedPlanOf`, and plan-following zero-Effect `@doeixd/metakit/lowered/observed` landed in `50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`). **Owed before W7 step 2 (row 188):** wire security in `Compile.machine` (`(state, message, options?)`, refusing `'supplied' in message`) and `Compile.machineClient` (excluding `'answer'`/`'internal'` arms, never emitting them in client chunks). **Still needed before Cut B (W12 items 13, 48; rows 179, 184):** keyed/valued write deltas from lowered steps, per-placement `Compile.arm(machine, placementPath)` keyed by `(placementPath, transitionHash)` (never deduplicating distinct placements by leaf hash alone), structured-key list construction (`keyedStructured`; `Sets.of` writes and `Option`-keyed list writes are currently `Unlowerable` in `compileScope.ts:544, 551`), `Transition.label` form metadata outside executable hashes, and inlineable binding lowering (`sum`/`min`/`max`/`reduce`, formatting) |

Interpretation stays the default, and nothing needs a build to run (MetaKit plan rule 10). The emitted program is held to the interpreted one on generated sequences of Messages, refusals included (gate G3; see "The gates").

**The runner is an Effect service.** MetaKit already has the shape: `Interpreter` is a service with a default, and Layers swap its backend, add tracing or add an observer (**built**, `@doeixd/metakit/interpreter`). MetaKit UI's runner is the same: the application does not know which way it is run, and a test provides the interpreted runner while a server provides the prepared one (W12 item 48).

*proposed*

```ts
import { Plan, Runner } from '@doeixd/metakit-ui/plan'

const plan = Plan.of(ShopApp, view)      // pure; data; hashed
plan.report                               // what stayed opaque, what fell back, and why

const Reference = Runner.interpreted      // a Layer
const Fast = Runner.prepared(plan)        // a Layer
const modules = Plan.emit(plan)           // data: module text by name, with what each imports
```

**One correction to "a Layer or a service".** A page that finds its runner through Effect's context has loaded Effect to do it. So the Layer is how a server, a test and a development page choose a runner. An emitted page is linked directly to its modules and looks nothing up. The same program, two ways of being wired.

**What the bundler plugin does.** It does not compile. It does three things no function over a value can: it evaluates the application's modules at build time to get the value; it tells `Plan.emit` which module and export each opaque handler came from, so a printed module can import it; and it writes the modules and the map from Message to chunk. `loadables()` already does the first and third for transitions. Two consequences for authors: a module that defines a machine must be safe to evaluate at build (no `window` at the top level), and an opaque handler must be an export.

**The transforms.** Each is a function from a plan to a plan. Each states what it needs, leaves evidence in the report, and is switched off by the agreement test if it changes an answer.

| Transform | Needs | State |
|---|---|---|
| Leave out a transition no Message on this page can reach, and the states only it enters | The machine's edges; what each control sends; what may answer work in flight | Planned (W12 item 14); answers proposed (W12 item 47) |
| Cut code by Message: a chunk holds one placed transition `(placementPath, transitionHash)` and the bindings it can change | Placement-qualified footprints; the lookup from writes to readers | Built for flat transitions; per-placement `(placementPath, transitionHash)` chunking planned (row 179) |
| Print a step as a plain function | The transition's term after specialising | Built (W12 item 13) |
| Print a binding as one assignment | The binding plan | Proposed |
| Leave out a derived member's update for a transition that cannot change it | The transition's writes; the operation's laws | Planned (W12 items 3, 21) |
| Fold a chain of derived members nobody observes into its last one | Derived members as terms that substitute | Proposed (W12 item 43) |
| Ship a derived member as a constant | That no reachable transition writes what it reads | Planned (W12 item 14) |
| Move a derived member over server rows into SQL | The SQL lowering | Built |
| Send only the fields reachable transitions read | Reachability; footprints | Planned (W12 item 14) |
| Replace a Schema check by plain predicates | The Schema, at build | Built for the checks a step needs (W12 item 41(i)); an input's check is decision row 37 |
| Replace Effect's data types and effect runtime on the page | Section 7 | Proposed (W12 item 51) |
| Write to the model in place where nothing holds an older version | That no branch, pending list, later derivation or tool is live on this page | Proposed; last, and only if measured to matter |

**Against Marko 6 and Solid.** Solid's compiler turns JSX into DOM instructions and finds the reactive graph at run time. Marko 6 goes further: by its own documentation it analyses templates at compile time, ships no script for static content and resumes (markojs.com, read 2026-12-05 by the sketch's author; its source was not read). What both read is syntax: which variables a template declares and which expressions mention them. Neither can read what an assignment *means*, because the right-hand side is JavaScript. Here it is data, which is what the first, fifth, sixth and seventh rows of the table need. Against that, a compiler of syntax can split any closure by where it sits in a file, and this design cannot split a closure at all. More information is also not less code by itself: Marko has years of work on its output, while our unlowered interpreted counter loaded as data measured at 33 kB minified (see section 7 for lowered step sizes).

## 7. Bundle size: what "minuscule" can honestly mean

The maintainer: "theoretically minuscule bundle sizes" after a few transforms, and, asked on 2026-12-05: "Theoretically we could compile away the effect itself?"

### What is measured

- A counter whose transition is built in the page: **95,425 bytes** minified, about 28.3 kB of Brotli (`metakitBudgets.test.ts`).
- The same counter with its definition loaded as data and run by the interpreter, with no module of Effect's Schema: **33,072 bytes** minified (the `load` benchmark, loading a pre-serialized definition; W12 item 41(f)). Nobody has compressed it. At the first figure's ratio it is near 10 kB.
- Effect's own modules are **71 to 82%** of the bytes of three small uses, including one that only evaluates an expression and holds no Schema (W12 item 41).
- The first attempt at a resumable page on Foldkit: **54.6 kB** of Brotli before the first press against the project's resumability bar of 20 kB, and 1.4 to 1.5 s of blocking time against a bar of 200 ms.
- **A step lowered to plain code** (W12 item 13, measured the same day, after this section was first written; Brotli): the counter's step is **1,016 bytes**, the cart's **1,713** and the keyed cart's **3,818**, with no module of Effect. The whole runtime a lowered step may call, `@doeixd/metakit/lowered`, is 5,619. The same counter as written, with Schema, is 30,985, and loaded as data 10,291. A lowered keyed step takes 2 to 5 µs at 100,000 rows.
- For comparison, whole applications: Solid's counter is 2,831 bytes and its cart 4,730; Marko 6's are 1,784 and 2,807. Those are applications and ours are steps, because no view is lowered yet. What that leaves for the view, and what it means for a keyed cart, is on [the view core page](./metakit-ui-view-core-DESIGN.md), "The byte budget for gate G28".

### The floor, and what sets it

With script off, the floor is **zero bytes**: every control posts a form (section 9). With script, an emitted page needs these and nothing else:

1. **A listener and the event plan**: one listener on the root that finds a pressed element's entry and asks for that Message's chunk. The first attempt's whole client **binder** (the small script that delegates DOM events and loads chunks) was 4.18 kB.
2. **Per Message, its chunk**: the step as a plain function, the predicates that check its input, and one assignment per binding it can change. For a counter this is a few hundred bytes of code.
3. **The state the page carries**: only the fields reachable transitions read.
4. **Helpers by use**: a keyed table if the page writes a keyed list; the transport if an intent's authority is the server; a runner for the standard effects the page's states declare.
5. **Whatever an opaque term imports**, whole.

So the floor is set by what can change on the page and what the user does, not by the size of the application or of the framework. Three things raise it: an opaque term reachable before the first press; an input whose Schema check does not lower to predicates; and a helper whose plain form must keep a guarantee (below).

"Minuscule" is therefore a claim with a test: the emitted counter and cart, weighed in Brotli before and for the first press with every module named, against the same two applications written idiomatically in Solid and in Marko 6 (gate G28). If the emitted counter is not smaller than Solid's and the emitted cart is not within reach of Marko's, the principle is true and not yet worth what it costs, and the page says so. The 20 kB bar stays as the bar for "resumes"; it does not make a page small.

### Compiling Effect away

The answer to the maintainer's question is **largely yes, on the emitted page, and in three layers that differ in how sure they are.**

**Layer 1, Schema: done.** A loaded page holds no module of Effect's Schema (**measured**). The checks a step needs are written by the build as plain data. A press's own input is checked by predicates derived from its Schema, or the Message is not answered on the **cold path** (the first interaction before fallback validation chunks load; decision row 37). The trust this rests on is stated there: the server decoded the state before it rendered it, never trusts what a page sends back, and the page carries the hash of the code it was rendered with.

**Layer 2, data types: yes, with `Option` lowered to plain shapes (decision row 157, built 2026-12-06).** `Option` and `Result` are shapes. Models keep `Schema.Option` (per `AGENTS.md`), and `Compile` lowers `Schema.Option` fields and inputs to plain `{ _tag: 'None' }` / `{ _tag: 'Some', value }` records on emitted pages so no module of Effect loads. The keyed table (`keyedTable.ts`, **built**) is MetaKit's own zero-import persistent HAMT + 32-way order-statistic B-tree, shared by the interpreted and lowered steps (decision row 143). What it costs a small page is the difference between the cart's two steps (1,713 and 3,818 bytes), and [the view core page](./metakit-ui-view-core-DESIGN.md) separates static whole-page `KeyedTable` elimination on small bounded pages (for G28 bytes) from lazy cold-resume index construction (for G7 latency; decision row 183).

A value that crosses into ordinary Effect code must be what that code expects. Decision row 143 already has every reader go through a small protocol the value carries (its length, the row at a key, the rows in order), so a plain table that implements the protocol needs no conversion for MetaKit's own readers. For Effect's own traits (`Equal`, `Hash`) and `Option` instances, conversion happens at the boundary where Effect loads anyway.

**Layer 3, the effect runtime: scoped to the first-press path (decision row 158, amending row 150).**

- *Pure steps and derivations need no runtime.* They are functions.
- *First-press declared effects compile to small, tree-shaken micro-runners.* `Http.request`, `Timer`, and the framework's own reads and server intents — the small set needed on a first press — each have a separate tree-shaken plain micro-runner (a few hundred lines, no fiber and no scheduler) held to the seven laws on [the effects page](./metakit-ui-effects-DESIGN.md).
- *Streams, sockets, and ordinary Effect code run on Effect, loaded after the first press.* `Http.stream`, `Events.source`, `Socket.connect`, `Signal.of`, and author-written `Effect.gen` handlers keep Effect in a post-first-press chunk (with the server-rendered stream swapper remaining tiny and Effect-free before the first press). This prevents building a second streaming concurrency runtime beside Effect unless a measured page proves a plain streaming micro-runner is needed for G6 or G28.
- *The server, development and tests keep Effect.* There the program runs on Effect as written, with Layers, tracing, typed errors and supervision.

**The statement:** a page's first-press path of declared state, derived members, views, and requests/timers/framework reads ships no module of Effect.

**The canonical effect vocabulary, policies, and seven laws** live in one place: [the effects page](./metakit-ui-effects-DESIGN.md) ("The effects a page can declare" and "The contract a runner keeps"). Navigation is a URL root (section 1), browser storage is a storage root (`Root.storage`, decision row 173), trusted host-only time/randomness is a `supplied` value (decision row 25), and client-generated ids (`Fresh.id()`) are dispatch/render-time `input` expressions (never `supplied`, decision row 181). Because admission protects the model (section 4), the Effect runner and the plain micro-runners need not match fiber timing; they are held to produce the same journal on generated schedules under a virtual clock (gate G30).

**What is lost or risked.**

- *Two runners.* Every transform has a reference to agree with; this one has a second implementation of concurrency, which is the kind of code that is wrong at the edges: an abort during a body read, a retry timer firing in the same tick as a state exit, a timer clamped in a background tab. The laws above are what a defect is measured against, and a defect found is first added as a schedule the test fails on.
- *What Effect gives a page is gone from that page*: spans and log annotations, finalizers, supervision, typed error channels, swapping a service at run time. Declared effects need none of them (a failure is a declared answer; a resource is a member of the demand). A page that wants them runs on the prepared runner and pays for Effect.
- *The emitted page is not Effect code.* `AGENTS.md` (this repository's working agreements) asks a design to be at home in Effect and to say exactly where it parts from it. It parts here and only here: the application is written against Effect's Schema, its handlers are Effects, its services are Layers, and it runs on Effect everywhere but an emitted production page. This is the maintainer's to accept (decision row 150).
- *A response still needs checking.* A server's answer is untrusted input. Its Schema lowers to predicates or Schema loads in that chunk.
- *Nothing here is measured.* The claim "no module of Effect" is checked by naming the modules of the emitted cart's first-press path (G30), not by reasoning.

## 8. Views: capabilities and events

This section adopts [`metakit-ui-views-DESIGN.md`](./metakit-ui-views-DESIGN.md) and amends it in three places. Read that page for the capability table, layout, style, accessibility, how a host plugs in and the survey of other systems (Exact, Expo UI, React Native, Flutter, SwiftUI, Compose, Lynx, Ink, elm-ui). What follows is the part the rest of this design depends on.

A view is data, built once: the function that builds it runs one time, with handles standing for the model's fields. It is a tree of **terms**. A term is made of **capabilities**: typed tokens that say what the part is and can do (lays out children, shows text, can be pressed, takes text, scrolls, shows a picture, takes focus). Each capability brings typed properties, which a view writes as a constant or an expression, and typed **events**, each with a small payload Schema. A view answers an event with an intent, never with a host's event object and never with a closure.

A **host** is whatever draws: the browser's DOM, a string writer on the server, a terminal, a native toolkit, a headless test. A host says which capabilities it provides. The view's type `View<Roots, R>` records both the nominal root tokens it reads (`Roots`) and the capabilities it requires (`R`), inferred from its terms with no annotation, so mounting a view on a host that lacks a capability or against an app missing a root is a type error naming what is missing (decision rows 149, 166). Events are bound with capability-scoped tokens (`on(Pressable.events.press, ...)`, decision row 161), eliminating cross-capability `onChange` payload collisions and upholding Plan rule 22; closed `Ui.*` tags whose capability bundle has disjoint event names may offer short prop keys (`onPress`) as sugar. This is Effect's own shape: an Effect records the services it needs, a Layer provides them, and running with one missing does not compile.

Two **vocabularies**, which are sets of builders that make terms, sit over that one model:

- `Ui`, the portable one: `Ui.row`, `Ui.column`, `Ui.text`, `Ui.action`, `Ui.field`, `Ui.each` and a few more, each a fixed bundle of capabilities. A view written only in `Ui` mounts on any host that provides them.
- `h`, the HTML one: every element, each a term that also requires the capability of being an HTML element. A view that uses it mounts on the DOM and the server and nowhere else.

They mix in one view, `Ui.refine(portable, Cap, refined)` gives a portable term a better HTML form where the host has one (constraining `refined` strictly to `View<Roots2, R | Cap>` so unprovided capabilities cannot escape `mount`, decision row 182), and `Ui` reaches the DOM through a **lowering**: a pure function from portable terms to HTML terms, which carries each binding through. Both vocabularies are written over a placement, and a machine never names a vocabulary, so one placed cart can have a view on the DOM and another in a terminal at the same time, on the same commits.

Only four node kinds are structure that a host or lowering must understand, and each is stated in terms of the model: a term; a branch over a machine's named states or a tagged value (one case per variant, each arm receiving a state-scoped placement whose `.send` exposes only transitions leaving that state, decision row 182); a list over a keyed collection (one row template, run once); and `Refine` (`Ui.refine`), the typed cross-platform escape hatch. Two more node kinds (`Local` and `Region`) are handled by the runtime.

### Amendments to the views page (decision rows 149, 161, 166)

**A form is an intent's input, laid out.** The views page had a form report `submit: { fields }` and type `event.fields.title` from fields found below it. Instead: `Ui.form(send.AddLine, (f, form) => …)` takes the intent, hands `f` strictly as typed field handles (one per field of the input Schema, never colliding with form controls) and `form` for form-level controls (`form.submit`, `form.pending`, `form.errors`, `form.fill(f.field, expr)`). Every required input field must have a control or an explicit `form.fill`, or building the view refuses it (gate G33).

**Capability-scoped event tokens (decision row 161).** Events are bound by capability token (`on(Pressable.events.press, send.Add())`, `on(Toggleable.events.change, e => ...)`), with short keys only as sugar on closed `Ui.*` tags whose events are disjoint. Portable capability prop names are disjoint (`Scrollable.direction` in place of `axis`), and composing incompatible prop types under one key throws at tag definition time.

**Widget state is a view-local root** (section 1, decision row 148). A roving focus or an open menu is a machine placed for the life of its mount: `Ui.local(Menu, { needs }, placed => …)`.

**A large list declares its window.** A virtualised `Ui.each` takes a `Ui.window(...)` machine (view-local by default, or placed in the model when demand reads it). Not in the first slice.

[The view core page](./metakit-ui-view-core-DESIGN.md) is the canonical specification of `View<Roots, R>`, the six node kinds, lowering, view-local roots, windows, focus, animation, binding refusal boundaries, and forms.

The word **capability** stays for this meaning, which is the maintainer's. The three other things the repository calls a capability are renamed when next touched (decision row 149).

## 9. Without script

Every intent whose input is known when the page is written, or is collected by controls the host draws itself, can be sent with no program running in the browser. In HTML that is a `<form method="post">` holding the Message's tag, the row's key and an id that survives a retry, or a link for a navigation. It is the default output of a control, written from the same event plan a scripted page uses. The server decodes the post, runs the same step, and renders the next page. **Built** on Foldkit with three end-to-end tests (`docs/progressive-enhancement.md`).

| In the view | With no script |
|---|---|
| A control whose intent's input comes from the model or the row | A form with one button |
| A navigation | A link printed from the route |
| `Ui.form` over an intent | The same form; each field's name is its path; the Schema's checks become `required`, `min`, `max`, `pattern`, and the server checks again |
| An intent whose guard is false | The control written disabled |
| A filter, a sort, a page number held in the route | A GET form or links |

**Where the model lives between two requests** is declared per root in `App.make` (decision rows 170, 173, 183, 192). With script the browser holds client roots (and `Root.storage` persists them across visits in local, session, or indexed storage, delivering cross-tab changes as installations). Without script each root declares one persistence mode: in the URL (`'url'`); on the server (`'server'`); in the page as a signed hidden field (`'signed-hidden'`); or `'script-only'` (the default, so nothing private reaches HTML unless opted in). **Security of `'signed-hidden'` and no-script POSTs (decision rows 183, 192):** hidden state is strictly **stateless AEAD-encrypted** (never plaintext JSON in HTML), using a random per-encryption IV (never tracked server-side), a `keyId` prefix (authenticated in AAD) for graceful key rotation mid-TTL, excluding `Schema.Redacted` fields, and binding `(keyId, principalOrSessionId, routePath, buildHash, issuedAt, expiresAt)` as authenticated associated data with a short TTL. Every cookie-authenticated no-script POST endpoint verifies `Origin` / `Sec-Fetch-Site` headers for CSRF before decoding or stepping, and verifies the AEAD tag, `keyId`, expiry, principal/session, route, and build hash. Like a signed cookie, `'signed-hidden'` prevents tampering, cross-user substitution, and post-expiry replay, **not** within-TTL replay (so browser Back and multi-tab forms continue to work); any root holding one-time value or requiring strict single-use anti-replay (such as checkout state or single-use coupons) **must** use `persist: 'server'` (`plan.report` warns otherwise). **SSR cache control (decision row 173):** derived automatically from the union of all rendered roots' and read policies' `principal`/`session` footprints — any principal/session read, opaque policy, or streamed handoff emits `Cache-Control: private, no-store`; only provably principal-free pages allow public caching keyed by `(url, buildHash)`.

**Where it stops.** An intent whose input only a running program can supply has no form: a drag position, a value on every keystroke, anything from a timer or a socket. Live data does not arrive. An optimistic update has nothing to predict with. A view-local root does not exist, so a menu opens only if the lowering knows an element that opens by itself (`<details>`). Focus after a post is where the browser puts it. The build lists every intent with no form, and the view gives each a fallback or marks it script only.

**Built (`604e5ceb4`, `5d7930789`; W12 item 52(a) & decision rows 164, 180, 188):** `Machine.messages(machine)` decodes only client-callable arms (excluding runner-only `.answers(...)` arms and forbidding any `supplied` key on the wire), `Machine.dispatchClient(machine, state, message, options?)` refuses non-`'client'` arms and `'supplied' in message` (taking host-provided `{ supplied }` solely in `options`, matching `Machine.dispatch` and `Machine.update`), and `Transition.refusal` returns a strict zero-oracle wire-safe `PublicRefusal` (unlabeled `InputIssue` only on pure input-only conjuncts; mixed `input + state/supplied` requires explicit `Transition.label`, never leaking state places or runtime values from `Transition.explain`). **Code fixes still owed before W7 step 2 (row 188):** wire security in `Compile.machine` / `Compile.machineClient` and emitted client chunks, `'internal'` origin, and multi-edge `.cases` answer validation. What a refused post renders is on [the view core page](./metakit-ui-view-core-DESIGN.md), "Forms".

## 10. Devtools

Other tools show what happened. These can say why, and what can and cannot happen, because every answer below is a function of the definitions, the plan and the journal. None needs code written per application.

| The tool | Works because | Exists today |
|---|---|---|
| **Time travel**: step backward and forward, without copies | The journal and checkpoints; a version is a replay | Journals with replay (`packages/successor`, memory and SQLite; `foldkit-durable`). Not keyed by definition hash; no cursor UI |
| **What a transition touches**: its reads and writes by place, before it runs | Footprints | `Transition.footprint`, `Graph.footprints` |
| **Why a control is disabled**: the failing clause (`and`-ed condition, or conjunct) of its guard, with the values it read | A guard is an expression; sub-expressions can be evaluated and printed | **Built** (`604e5ceb4`, `5d7930789`: `Machine.affordances`, `Machine.intent`, `Transition.explain` with Schema-guided `Schema.Redacted` scrubbing to `{ _tag: 'Redacted' }` for devtools, and strict zero-oracle `Transition.refusal` for wire-safe HTTP/form errors) |
| **Why a Message was refused**: bad input, a guard that is false, a guard that could not be evaluated, a write that cannot be made, an unknown Message | A refusal is a typed value | `Refused.why` distinguishes them |
| **Which derived values recomputed, and why**: per commit, each value as unaffected, preserved, delta or recompute, with the evidence | The change plan | `Graph.analyze(...).affectedBy` lists what a transition can reach. `foldkit-remote/why` does this for remote reads. Change plans are planned |
| **Live diagrams**: the tree of machines with the current state of each lit; the graph from fields to derived members to bindings | The machine's edges; the lookup | **Built** (`Machine.diagram`, `Machine.reachability`, `Machine.phaseTable` in `machinePhaseGraph.ts` already work through placements; updating for hierarchical routing per row 163) |
| **The prover's verdicts in the editor**: a rule proved, or the input that breaks it, on the transition's line | Definitions are indexed by content hash | `Prove.machine`; `@doeixd/metakit/tooling`'s semantic index as an Effect service. No editor integration yet (workstream W9) |
| **An agent driving the application**: the same tree a screen reader hears (role, name, state, intent, availability), and "press" is sending the term's intent | The headless host | Transitions as an agent's tools with the guard as availability (`foldkit-agent/metakit`). The semantic tree is proposed |
| **Replaying and verifying a production journal**: rebuild state with `Journal.replay` (no transitions needed) and check build compatibility with `Journal.verify` (refusing changed hashes by name), with no effects started | Entries hold both writes and command hashes; answers are Messages; secrets redacted per row 168 | Journals in `packages/successor`; hash table, redaction, and `replay`/`verify` planned (W12 item 46, row 167) |
| **A diff of two builds by meaning**: which definitions changed, which only moved or were renamed, and what each change reaches | Content hashes | `Tooling.manifest` and `semanticDiff` (workstream W4, checkpoint C5); a hash per node (W12 item 38) |
| **What this page will ship, and why**: per Message, its chunk; per opaque term, its cost | The plan's report | The module list per use is built for MetaKit's own budgets; the report is proposed |

Three things here have no counterpart in a framework whose updates are functions: answering *before anything runs* (this transition can never change that value; this state is unreachable); answering *with a reason that is a term* (this failing clause, these values); and replaying *someone else's* session exactly, because a journal entry is a definition's hash and an input, not a closure.

The data comes from one place (W12 item 50): the runner emits a versioned stream of events (a commit with its delta, a refusal with its explanation, a plan's decision, a change in the demand), through a service, as `Interpreter.withObserver` does today for evaluation. The tools are a separate entry of the package, so a production chunk holds none of it. A tool sees a redacted field as redacted.

**Probed**, and a defect for the tools that has since been fixed: with the checkout `Idle`, `Machine.affordances` answered *pending* (meaning "needs input to decide") for `Settled` where *disabled* (ruled out by the current state alone) is true. **Fixed the same day** (W12 item 50(b), `bc9fc0d84`): a transition's state decides before its conditions, so the verdict is *disabled* from the state alone. The explanation of a guard by its parts was built the same day too (W12 item 50(a), `f9b87be50`: `Transition.explain`), so a refusal can now name the part and the values it read.

The data model (a static part, which is the plan, and one versioned stream of events), how it reaches a tool, and the first three tools to build are on [the devtools page](./metakit-ui-devtools-DESIGN.md).

## 11. Against Solid, and against Effect UI

### Solid

Solid already routes a write to the text node that reads it, so fine-grained drawing wins nothing against it. The claim rests on work Solid does at run time and this design does before, and it is at risk from work this design does and Solid does not.

| | Solid | Here |
|---|---|---|
| Finding what reads what | By running each binding; a tracked computation per binding per row | A lookup built once per row template |
| A derived value a write provably leaves equal | Runs the memo and compares | Does not run (a *preserved* plan) |
| A fold over many rows when one changes | Reads them all, unless the author keeps the total by hand | Takes a delta |
| One state write | A signal set | A step. **Measured**: 2 to 5 µs lowered to plain code, on a keyed list of 100,000 rows; 22 to 36 µs interpreted through `Machine.each` |
| Per change | Little | A new version, a delta, a lookup per changed path |

So the expectation, none of it measured: ahead where a fold or a kept collection is the cost, and on a transfer with a displayed total; level on selecting, swapping and removing a row; behind on creating and replacing rows and on updating every tenth row until steps and bindings are emitted. The claim is made only with the emitted program, per fixture won, on the rows of js-framework-benchmark as well as on the fixtures the design is built for (gates G12 and G19). The project's own measurements of 2026-11-10 put most of a slow frame in derivation and under half in drawing (performance study, issue `#433`), which is why the grain has to reach derived values, and why that part being unbuilt is the whole risk.

### Effect UI

**Effect UI's repository was archived on 2026-12-01.** Checked for this page on 2026-12-05 through GitHub's API: `Effect-TS/ui` reports `archived: true`, last pushed 2026-12-01, and its last commit is `9a74c82` of 2026-11-30. `docs/direction.md` describes it as under heavy development, which was true on 2026-11-28. Two things follow. The baseline is fixed: measure against `9a74c82` and record it (decision row 152). And "more correct than Effect UI" is now a comparison with a design that has stopped, so it stays as a checklist of what this design rules out, and the comparisons that will be read are with Solid and Marko 6.

What this design rules out that Effect UI permits, by class:

| Class of bug | Effect UI | Here | Rests on |
|---|---|---|---|
| A state that should not exist | A Model is any struct; an update is trusted | No spelling for it | Named states; built for one machine and placed children (updating for hierarchical routing per rows 163, 176) |
| A handler acting on what was drawn, not what is true | A handler closes over its render's values | An intent's input is evaluated against the model when the event arrives | A view is built once |
| A late answer changing a state that moved on | Not addressed | Refused by the guard | **Probed** today |
| A stale list of what a write invalidates | Named by hand | Computed from the footprint | Built |
| A prediction that differs from the real change | A patch function written beside the command | One transition is both | Proposed |
| A control enabled for something the server refuses | Two pieces of code | One guard | Built for the guard |
| A paint showing two versions | One component redraws at a time | One paint shows one commit; a value that is behind says so | Proposed |
| A broken rule no test hit | Tests | A proof or a counterexample | Built for the supported fragment |
| A press before the script loads being lost | "Clicks and submits aren't kept" | The form posts | Built on Foldkit |
| A part written for another host | Fails when it mounts | A type error at the mount | Probed |

Not covered by any of this: what an opaque transition does, and what an opaque handler does inside its Effect.

## 12. Why there is no Block abstraction

The maintainer: "I don't care about blocks? But they may or may not be needed?"

**They are not needed, and the design has none** (decision row 147). Earlier design issue `#612` proposed a **Block** as a bundled unit of state, transitions and view that an author writes. Its own comments of 2026-11-28 ask for the Block to be derived from smaller things, and once a machine declares its states, its derived members, the facts it needs and the records it emits, the machine's type is the whole contract of a reusable piece. A widget in a library is a module that exports a machine and one or more view functions over its placement. One machine has several views or none, a view takes pieces of several machines, and nothing is registered. A `Block` type that wraps a machine was written once (`packages/successor/src/block.ts`) and adds a name.

One thing that is called a Block does need to exist, and is a different thing: `packages/composition` (the repository's page-composition package) defines a Block as a kind of content an editor may put on a page, with a name stored in a document, a props Schema and words for the person choosing it. A stored name is the point of it. It stays, as a catalog entry. On this design it is a name, a props Schema, an optional machine placed over the document's nodes, and a view per vocabulary.

## The smallest complete example

### What compiles today

The machine half exists. This was type-checked and run for this page, with no cast and no annotation (`packages/metakit/.rdesign/`, where `doc.ts` holds the two blocks as printed; a deliberate error in each file shows it was checked).

*compiles today*

```ts
import { Schema } from 'effect'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Machine from '@doeixd/metakit/machine'

const State = Schema.Struct({ count: Schema.Int })

const Increment = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
})

const Counter = Machine.make({ state: State, start: { count: 0 }, transitions: { Increment } })

const state = Path.from(State)
const label = state.count
const doubled = Num.mul(state.count, 2)

const reached = Graph.analyze(Counter, { label, doubled }).affectedBy.Increment
const stepped = Machine.stepObserved(Counter.transitions.Increment, { count: 0 }, {})
```

`reached` is `["label","doubled"]`: before anything runs, the program says which shown values a press can change. `stepped` holds the next state `{ count: 1 }` and the one write it made, `[{ kind: 'path', path: ['count'], value: 1 }]`.

The cart, with a row machine over a keyed list and a checkout whose named states hold the request in flight:

*compiles today*

```ts
import { Schema } from 'effect'
import { Arr, Eq, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  stock: Schema.Int,
})
const Add = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.qty, state.stock),
  apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
})
const LineMachine = Machine.make({ state: Line, transitions: { Add } })

const Checkout = Schema.Struct({
  step: Schema.Union([
    Schema.TaggedStruct('Idle', {}),
    Schema.TaggedStruct('Paying', { orderId: Schema.String }),
    Schema.TaggedStruct('Paid', { receipt: Schema.String }),
  ]),
})
const { phase, from } = Machine.phases(Checkout, state => state.step)
const Pay = from(phase.Idle)
  .input(Schema.Struct({ orderId: Schema.String }))
  .to(phase.Paying, ({ input }) => ({ with: { orderId: input.orderId } }))
const Settled = from(phase.Paying)
  .input(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
  .choose(({ input, variant }) => [
    { when: Eq.is(variant.orderId, input.orderId), to: phase.Paid, with: { receipt: input.receipt } },
  ])
const CheckoutMachine = Machine.make({
  state: Checkout,
  start: { step: { _tag: 'Idle' } },
  transitions: { Pay, Settled },
})

const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, checkout: Checkout })
const cart = Path.from(Cart)

const CartMachine = Machine.make({
  state: Cart,
  start: { lines: Keyed.empty(Lines), checkout: { step: { _tag: 'Idle' } } },
  transitions: {
    ...Machine.each(cart.lines, LineMachine).transitions,
    ...Machine.lift(cart.checkout, CheckoutMachine).transitions,
  },
})

const total = Arr.sum(cart.lines, line => Num.mul(line.price, line.qty))
```

What running it showed, with two rows, `a` below its stock and `b` at it:

- `Add` for `a` reports one write: `{ kind: 'keyed-field', path: ['lines'], key: { field: 'id', value: 'a' }, field: 'qty' }`. No other row is read.
- `Add` for `b` is refused, with the guard as the reason. `Add` with no key is a type error.
- `Pay` with order `o-1` leaves the checkout in `{ _tag: 'Paying', orderId: 'o-1' }`.
- With the checkout waiting on `o-2`, `Settled` for `o-1` is refused and `Settled` for `o-2` gives `{ _tag: 'Paid', receipt: 'r-2' }`.
- `Machine.affordances` says that from `Idle`, `Pay` can be sent and `Cancel` cannot; from `Paying`, the reverse.
- `Machine.diagram` of the checkout prints its states and edges, with each condition as text.

(The file run for this page also has `Declined`, `Refused`, `Cancel` and `Remove`; they are cut here for length.)

### As it should read

*designed* (canonical revised syntax per decision rows 161, 163, 166, 169, 176, 178, 179, 181, 182):

```ts
import { Schema } from 'effect'
import { Machine, Num, Transition } from '@doeixd/metakit'
import { Pressable, Ui, on } from '@doeixd/metakit-ui'
import { Dom } from '@doeixd/metakit-ui/dom'

const Counter = Machine.state(Schema.Struct({ count: Schema.Int }))
  .start({ count: 0 })
  .transitions(({ state }) => ({
    Increment: { apply: [Transition.set(state.count, Num.add(state.count, 1))] },
  }))

const { state, send } = Machine.place(Counter)

const view = Ui.row(
  {},
  Ui.text(state.count),
  Ui.action({ label: 'Add one', on: [on(Pressable.events.press, send.Increment())] }),
)

Dom.mount(Counter, view, document.body)
```

What happens: the page shows `0` and a button. A press writes `count`, and one text node changes. No view function runs, because the code above ran once. The same `view` mounts in a terminal. With script off, the button is a form, and the server answers the post with the next page. (`Machine.make({ state, start, transitions })` stays as thin data-record sugar for simple single-state machines with pre-built `Transition` values and no `needs`/`derive`/`runs`; closed `Ui.*` tags with disjoint event names, like `Ui.action`, may also accept `onPress: send.Increment()` as sugar for `on(Pressable.events.press, ...)` per decision row 161.)

The cart, with a keyed list, per-state derivations, a `Root.server`-wired read (`Server.query` over `ProductsTable`), explicit `enter`/`stay`/`.cases`/`.choose`, separated `.state`/`.children`/`.needs`, uniform state-scoped `Ui.match` arms, and a reusable `Ui.FormIntent` form available from both `Empty` and `Open` (uses built MetaKit `Arr.sum`, `Arr.keep`, `Arr.byKey`, `Arr.count`, `Eq.is`, `Num.mul`, `Num.add`, `Ord.lt`, `Opt.isSome`, `Opt.getOrElse`, `Transition.set`, `Transition.insert`, `Transition.remove`, `Transition.label` alongside designed `Machine.state`/`Machine.states` chained pipeline, `Server.query`, `Arr.keyedOf`, `App.place`, `Fresh.id()`, `Num.format`, `Ui.*`, `Pressable`, `on`; assumes `LineState`, `Lines`, `Category`, `NewLine` holding `{ id, name, price, qty, stock, category }`, `LineId`, `Checkout`, `ProductsTable`, `ShopApp`, and `currency` are defined):

*designed* (decision rows 161, 163, 166, 169, 176, 178, 179, 181, 182, 189, 190):

```ts
const Line = Machine.state(LineState)
  .derive(({ state }) => ({ total: Num.mul(state.price, state.qty) }))
  .transitions(({ state }) => ({
    Add: {
      when: Transition.label(Ord.lt(state.qty, state.stock), 'Not enough stock'),
      apply: [Transition.set(state.qty, Num.add(state.qty, 1))],
    },
  }))

const Cart = Machine.states({
  Empty: {},
  Open: {
    lines: Machine.each(Lines, Line),
    checkout: Checkout, // section 4; exists only while the cart is open
    category: Category,
  },
})
  .start(({ state }) => state.Empty())
  .needs({
    routeCategory: Schema.Option(Category),
    products: ProductsTable, // non-Expr ServerTable descriptor wired to server.tables.products in ShopApp (row 190)
  })
  .deriveIn(
    s => s.Open,
    ({ state, needs }) => ({
      total: Arr.sum(state.lines, line => line.total),
      // Server.query is the sole opener of ServerTable, returning Async<Keyed<Product>, QueryError> (row 190).
      suggestions: Server.query(needs.products, products =>
        Arr.keep(products, p => Eq.is(p.category, state.category)),
      ),
    }),
  )
  .transitions(({ state, on, enter, stay }) => ({
    AddLine: on(NewLine).cases({
      Empty: ({ input }) =>
        enter(state.Open, {
          // Arr.keyedOf is an expression constructor; on multi-state row machines it accepts only start-state fields (rows 179, 191).
          lines: Arr.keyedOf(Lines, [{ id: input.id, name: input.name, price: input.price, qty: input.qty, stock: input.stock }]),
          category: input.category,
        }), // checkout starts at Checkout.start automatically
      Open: ({ state, input }) =>
        stay([
          Transition.insert(state.lines, {
            id: input.id,
            name: input.name,
            price: input.price,
            qty: input.qty,
            stock: input.stock,
          }),
        ]), // checkout untouched
    }),
    Remove: on(Schema.Struct({ id: LineId }))
      .in(state.Open)
      .when(({ state, input }) => Opt.isSome(Arr.byKey(state.lines, input.id)))
      .choose(({ state, input }) => [
        { when: Eq.is(Arr.count(state.lines), 1), then: enter(state.Empty) },
        { otherwise: stay([Transition.remove(state.lines, input.id)]) },
      ]),
  }))

const LineView = ({ state, send }: Machine.Placed<typeof Line>) =>
  Ui.row(
    {},
    Ui.text(state.name),
    Ui.text(state.qty),
    Ui.action({ label: 'Add one', on: [on(Pressable.events.press, send.Add())] }),
    Ui.text(Num.format(state.total, currency)),
  )

const AddLineForm = <Roots extends RootToken>(
  intent: Ui.FormIntent<Roots, typeof NewLine>,
  defaultCategory: Expr<Roots, Category>,
) =>
  Ui.form(intent, (f, form) =>
    Ui.row(
      {},
      f.name.field({ label: 'Product' }),
      f.price.field({ label: 'Price' }),
      f.qty.field({ label: 'Quantity' }),
      f.stock.field({ label: 'Stock' }),
      // Fresh.id() is a dispatch/render-time `input` expression (never `supplied`, row 181).
      form.fill(f.id, Fresh.id()),
      form.fill(f.category, defaultCategory),
      form.submit({ label: 'Add' }),
    ),
  )

const app = App.place(ShopApp)
const cart = app.roots.cart

const view = Ui.match(cart.state, {
  Empty: empty =>
    Ui.column(
      {},
      Ui.text('Your cart is empty'),
      AddLineForm(empty.send.AddLine, Opt.getOrElse(empty.needs.routeCategory, 'featured')),
    ),
  Open: open =>
    Ui.column(
      {},
      Ui.each(open.children.lines, row =>
        Ui.row(
          {},
          LineView(row),
          Ui.action({
            label: 'Remove',
            on: [on(Pressable.events.press, open.send.Remove({ id: row.state.id }))],
          }),
        ),
      ),
      Ui.text(Num.format(open.state.total, currency)),
      Ui.match(open.state.suggestions, {
        Waiting: () => Ui.text('Loading suggestions'),
        Failed: () => Ui.text('Suggestions are unavailable'),
        Behind: s => Ui.each(s.value, product => Ui.text(product.name)),
        Current: s => Ui.each(s.value, product => Ui.text(product.name)),
      }),
      AddLineForm(open.send.AddLine, open.state.category),
    ),
})
```

What each part is for:

- `Machine.states(...).start(...).needs(...).deriveIn(s => s.Open, ...).transitions(...)` follows the single dependency-ordered pipeline with interleavable `.deriveIn`/`.wireIn` stages (rows 176, 189). `open.state.total` and `open.state.suggestions` exist only while `Cart` is `Open`; their kept indexes tear down on exit and `Server.query` never runs in `Empty`. `line.total` is exposed on row handles inside `Arr.sum(state.lines, line => line.total)`.
- `suggestions` reads `needs.products` — a non-`Expr` `ServerTable` handle wired from `Root.server({ tables: { products: ProductsTable } })` in `ShopApp` (rows 178, 190) — so there are no ambient global query tables, client code cannot read `needs.products` outside `Server.query`, every server read has a definite `(serverRoot, queryHash)` installation address for streamed SSR chunks, and its type is `Async<Keyed<Product>, QueryError>`.
- `AddLine` uses `.cases({ Empty, Open })` with expression-level `Arr.keyedOf(Lines, [...])` (which accepts only `start`-state fields on multi-state row machines, rows 179, 191), initializing `checkout` at `Idle` on enter while leaving `checkout` untouched on stay. `Remove` uses `.in(state.Open).when(...).choose(...)` with keyed `Transition.remove(state.lines, input.id)` to branch between staying in `Open` and moving to `Empty`.
- Every `Ui.match` arm (`Empty: empty => ...`, `Open: open => ...`) receives a state-scoped placement exposing `.state`, `.children`, `.needs`, and `.send` (only transitions leaving that state, rows 182, 190), so both `Empty` and `Open` pass their `AddLine` sender to `AddLineForm` via `Ui.FormIntent<Roots, typeof NewLine>`.
- `open.children.lines` is the placed `Machine.each` child (`Ui.each` hands each row a `Machine.Placed<typeof Line>` with `row.state` and `row.send`), distinct from `open.state.suggestions`'s plain keyed list (`Ui.each` hands each product a read-only expression accessor).
- `Ui.form(intent, (f, form) => ...)` separates input field handles (`f`) from form controls (`form.submit`, `form.pending`, `form.fill`), filling `f.id` via `Fresh.id()` (a dispatch/render-time `input` expression, never `supplied`, row 181), satisfying gate G33 (every required `NewLine` field accounted for) and posting identically with no script.

None of the second pair compiles yet. What MetaKit must gain for it is the next list.

## What it depends on, and what it breaks

**MetaKit must gain** (W12; each is an item with a done-when):

| Item | What |
|---|---|
| 43 | Derived members: declared on a machine, read through its handle, not writable, with an address the tools and the plan can name |
| 44 | Named states declared by the machine, a state holding child machines, and a placement that keeps the child's states and edges |
| 45 | The parent and child protocol: declared reads and emitted records through the placement; one writer per part of the model; several machines' transitions as one commit |
| 46 | History: a journal of transitions by content hash, checkpoints, retention and redaction; the visible model as a base and pending intents |
| 47 | Work in flight as a named state: what a state runs, what may answer it, and one status type for a value that may be behind |
| 48 | The plan as data and the runner as a service, with the test that holds the three ways equal |
| 49 | What a view language needs from MetaKit: an event's fields as an environment, a capability's identity by content hash, formatting operations |
| 50 | Devtools data: an explanation of a guard by subterm, an opaque term's declaration tested by observation, the inspection events |
| 51 | Standard effects as data, and the contract two runners keep |
| 52 | A machine's Messages as a Schema, and an installation as the second way in |

Already in the plan and on the path: item 2 (footprints, built), 3 and 21 (change plans), 13 (a step as a plain function, in progress), 14 (what can still happen), 20, 24 (kept collections), 39 (placement handles and the intent value), 42 (keyed lists, built).

**It breaks (including built MetaKit code reshaped by the 2026-12-06 and 2026-12-07 revisions, rows 163, 176, 179, 180, 184, 188, 189, 191):**

- `packages/metakit/src/machineMakeStates.ts` and `machineMakeStateTypes.ts` (~800–1,000 lines): replace flat child transition merging with hierarchical `children` + structural routing (`State/field`), implement the single canonical dependency-ordered pipeline with interleavable `.deriveIn`/`.derive` and `.wireIn`/`.wire` stages (rows 176, 189; retiring `Machine.make({ states })`), add `.in`/`.cases`/`.choose`, allow parent membership writes on `EachPlace`, add `'internal'` origin (row 188), and fix multi-edge `.cases` answer validation (`edges.some(...)` + source-state coverage, rows 180, 188).
- `packages/metakit/src/machineMake.ts` (~120 lines): split `oneWriter` on `Machine.each` into state-entry initialization vs in-state `preservesEachList` + `start`-state check on `arr.append`'s `args[1]` (row 191, reconciling `c5d2eeae5`), tighten `Machine.lift` to refuse overwriting `place.at` whole unless resetting to `child.start`, and carry `children` beside `transitions`.
- `packages/metakit/src/machineEach.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts` (~300–400 lines): structural `{ key, message }` routing, exposing row derived members on fold handles, admitting multi-state row machines sharing the key field, and enforcing `start`-state-only parent insertion (`Transition.insert`, expression-level `Arr.keyedOf`).
- `packages/metakit/src/machineMessages.ts`, `machineRun.ts`, `machinePhaseGraph.ts` (~200 lines): nested tagged-union wire Schemas with recursive empty-router pruning and placement-qualified phase graphs (`Machine.dispatchClient`, strict zero-oracle `Transition.refusal`, and `Transition.explain` Schema-guided `Schema.Redacted` scrubbing are **built** in `604e5ceb4` and `5d7930789`; `'internal'` origin remains owed).
- `packages/metakit/src/compileLower.ts`, `compileStep.ts`, `vite.ts`, `footprint.ts` (~300 lines): wire security in `Compile.machine` (`(state, message, options?)`, refusing `'supplied' in message`) and `Compile.machineClient` (excluding `'answer'`/`'internal'` arms, row 188), `Membership` place segment, placement-qualified `(placementPath, transitionHash)` chunking (`Compile.arm`), structured-key list construction (`keyedStructured`), and `Transition.label` form metadata outside hashes (explicit `delete`/`keyed-field-delete` markers, `HoldPlan`-projected `observedPlanOf`, and plan-following `loweredObserved` are **built** in `50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`).
- `packages/successor`'s `Block`, `Surface` and `dom` modules are replaced (about 360 private lines). Its event-sourced machine and journals stay and gain the hash.
- `Machine.phases` as a separate constructor gives way to `Machine.states` (decision rows 145, 163). `Machine.compose` and `Machine.attach` go.
- A transition that emits a command and is answered by any Message becomes a state that runs it (decision row 146). Every asynchronous flow in the examples is written again.
- `foldkit-surface`'s function-shaped `Projection` and `ModelRef` become an expression and an installation, in stage 3.
- `packages/mixins`'s capability tokens gain properties, events and laws and lose the global registry and the raw string; every Behavior stops returning HTML attributes. Stage 3, and the largest migration in it: about 71,000 lines of package code that draw views (the views page counts them).
- Nothing published depends on any of this. Total built-code churn in `packages/metakit` for row 163 is roughly 1,800–2,100 lines including updated tests.

**It rests on, unbuilt:** change plans and kept collections (the speed claim); the emitted program (the size claim and the claim about Solid); the reachable set and the slice (resume); every view constructor (the claim that views infer with no annotation).

## Where this revises the maintainer's vision

Seven places. Each says what was said, what the design does instead, and why.

1. **"One central model" becomes one model with roots, and one more kind of root.** A model with one authority gives a server's answer and a user's edit the same standing, so each part has an owner and an authority's decision enters without a guard (an installation). And state that belongs to a piece of the screen (an open menu) gets a view-local root: typed and inspectable like the rest, living as long as its mount, outside the application's commit sequence. Without it either every tooltip adds a field to the application's root Schema, or widget state falls back to being untyped host state. The cost: "everything is in one value" is true of what is replayed, stored or sent, and not of everything a tool can see.

2. **"A derivation is itself part of the store… the same thing" is true for reading and false for writing, truth and currency.** A derived member cannot be written, is never the authority, and may be behind if it says so. Treating it as fully the same would need a rule for which stored fields a write to a total changes, and there is rarely one answer.

3. **"You can keep everything" keeps state, cheaply, and not memory, secrets, effects or another thread.** Retention is a declared policy; a secret is redacted before it is journaled; a replay never repeats I/O; a worker is a copy kept in step by the journal.

4. **"Async… by doing a derivation of the model" needs admission as well as derivation.** Deriving what should be running cancels work by leaving a state. It does not stop an answer already sent, so every answer is a Message checked by a guard against the request it names, and restarted work is at least once with an id. Time slicing applies to derivations, mounting and non-urgent intents, never to a step.

5. **"We could just literally pass everything, our entire app, to a function" holds for what is data.** A closure is not, and a value does not know its module. So opaque terms are shipped whole and reported, a declared footprint is tested in development, and the bundler supplies provenance and writes files. "No separate compiler" is right about there being no second language and no parser. It is not "no build step" for a small page: only a build can leave code out.

6. **"A function, a Layer or a service" is two things.** The plan is a function and its result is data. The runner is a service, chosen by a Layer on a server, in a test and in development. An emitted page is linked directly, because finding a runner through Effect's context loads Effect.

7. **"Theoretically minuscule" and "compile away the effect" are both yes with a named floor.** The floor is a listener, a chunk per Message and the helpers a page uses, and it is zero with script off. Effect leaves the emitted page when every reachable effect is one of a closed, declared set; ordinary Effect code keeps Effect in its chunk. The emitted page is then not Effect code, which is a departure from "at home in Effect" that the maintainer should accept knowingly. None of it is measured, and Marko 6 already does much of the size work from syntax.

Two things the maintainer said that the design takes exactly as said: a tree of typestate machines as the model's type, and views from capabilities and events with an HTML builder beside the portable one.

## The gates

Each **gate** is a numbered verification check that proves a part of the design works. The vertical **slice** used to prove the design end-to-end is the shopping cart, delivered in three incremental **cuts** (cut A, cut B and cut C; W7 step 2). In the `Kind` column, **Block** means a pass/fail gate that blocks advancing, and **Recorded** means a measurement recorded to gate performance or size claims. The sketch's gates G1 to G28 stand; this is the list with what each proves, and seven added across the design and detail pages.

| Gates | Prove | Kind |
|---|---|---|
| G1 count, G2 preserved, G4 flat step, G16 same however cut | A press costs what it changed, however the application is divided into machines | Block |
| G3 reference, G5 opaque fallback | Every plan, and every way of running one, gives the reference's answers | Block |
| G6, G7 resume bars, G8 resume law, G10 same on resume | A page continues from the fields reachable transitions read | Block |
| G9 no script, G22 state without script | Every intent completes with script disabled | Block |
| G11 authoring, G18 no cast | The counter and cart read as above | Block |
| G17 demand | A route's reads are known with nothing drawn | Block |
| G20 the tree holds, G23 nothing opaque from composing | A placed machine keeps its states; a parent's write does not compile | Block |
| G21 two vocabularies | One view, HTML and a terminal text plan, the same Messages | Block |
| G24 derived is stored, G26 later not torn | A reader cannot tell stored from derived; a value that is behind is never shown as current | Block |
| G25 work is a state | Leaving stops the work; a late answer is refused; a reloaded page runs it again under the same id | Block |
| G12 times, G13 small page, G14 replay, G15 costs, G19 the public benchmark, G27 nothing copied | Wall-clock time and memory against Solid, Effect UI at `9a74c82`, a hand-written update, Marko 6 | Recorded; gate the words "faster than" |
| G28 small by a function | Brotli bytes of the counter and cart three ways, against Solid and Marko 6 | Agreement blocks; size recorded, and gates the word "minuscule" |
| **G29 the tools need no code** (new) | On the cart, each row of section 10's table that is marked for the slice is answered from the plan and the journal alone: why `Add` is disabled on row `b` names the conjunct and the two values | Block |
| **G30 no Effect on the page** (new; row 158) | The modules of the emitted cart's path to its first press name no module of `effect`; the Effect runner and the plain micro-runners (requests, timers, framework reads/intents) produce the same journal on generated schedules under a virtual clock | Agreement blocks; the module list is recorded |
| **G31 a view-local root** (new) | A menu's machine placed by a view has named states, appears in the tools, adds no field to the application's Schema and no entry to its journal, and is gone when unmounted | Block |
| **G32 types stay flat** (new, second pass) | On fixtures of 50 to 400 placed machines, one module each, against the real 20-capability `Ui`, `h`, and nested `Machine.states`: type instantiations and check time per added machine stay constant, and a completion at the deepest view answers in under 200 ms | Block, before cut B's views |
| **G33 a form is its intent** (new, second pass) | On the cart's `AddLine`: an input the Schema refuses and one the guard refuses each show an error beside the right field (via wire-safe `Transition.refusal`), with script and without, from one view; a required field with no control or `form.fill` is refused where the view is built | Block |
| **G34 a streamed server render** (new, streams page; row 160) | The cart's suggestions streamed as 1,000 rows in about 20 chunks: the shell is sent before the first row is read; each chunk carries only the regions its entry wrote; the final DOM and carried state equal an unstreamed render of the final model; nothing but the listener and the swapper loads before the first press; with script disabled, regions stream in document order in light DOM (out-of-order regions buffered; no shadow DOM) and produce the identical DOM tree | Block, in cut C |
| **G35 resume mid-stream** (new, streams page; rows 158, 165) | A stream of 1,000 elements handed off after 400, and generated reloads, drops, and mid-stream session revocations: the browser resumes on the Effect runner from the cursor in the state, every element is admitted exactly once, final writes equal an uninterrupted run's, and a revoked session receives zero elements after revocation | Block, in W7 step 6 |

The second pass sharpened five of the gates above without renumbering them. **G1** gains a clause: a press of `Add` with the row count shown evaluates the count zero times. **G6 and G7** have a method: Brotli of every script inlined or fetched until the first press has painted, from the build and again from the browser; and total blocking time at a fourfold CPU slowdown, the median of ten runs, on the 1,000-row cart. **G28** has a budget per application: the bytes left for the view after the measured step. **G29** names its three tools. **G30** holds the runners to seven laws, not five. Each is stated in full on its detail page.

## What is proven today, and what is claimed

**Proven by code in the repository:** a transition and an expression as data, read by an evaluator, SQL and a prover; a step that reports what it wrote; a keyed write that reads one row, flat to 100,000 rows; a machine placed under a field and over a keyed list; named states with fields for one machine, with a diagram; footprints; the lookup from a write to its readers; sums and counts by delta; a definition loaded by hash with no Schema at 33 kB; journals with replay; a form posted to the same `update` on Foldkit; capability tokens checked when a behavior attaches.

**Built since this page was first written (2026-12-05 and 2026-12-06):** a step lowered to plain code with no Effect, at 1 to 4 kB of Brotli and 2 to 5 µs on 100,000 keyed rows (`Compile.machine` and `Compile.source` unified onto one `J.Module` lowering in `7c28d1e2b`); `Schema.Option` lowering in `Compile` (row 157); zero-Effect `@doeixd/metakit/loadables` hash index (including compiled steps); explicit `delete`/`keyed-field-delete` markers, `HoldPlan`-projected `observedPlanOf`, and plan-following zero-Effect `@doeixd/metakit/lowered/observed` (`50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`); a row machine placed with no opaque node; `Machine.states` with placed children (`machineMakeStates.ts`, updating for rows 163, 176, 179, 189, 191); client-only `Machine.messages` (excluding `.answers(...)` and forbidding `supplied`), runner-only `Machine.answers`, `Machine.dispatchClient(machine, state, message, options?)` refusing `'supplied' in message` across `dispatch`/`dispatchClient`/`update` (`604e5ceb4`), `Transition.label`, strict zero-oracle `Transition.refusal`, and Schema-guided `Schema.Redacted` scrubbing in `Transition.explain` (`604e5ceb4`, `5d7930789`); `Machine.diagram`/`reachability`/`phaseTable` through placements; a verdict that uses the state alone. **Code fixes still owed before W7 step 2:** `Compile.machine` / `Compile.machineClient` wire security, `'internal'` origin, multi-edge `.cases` answer validation (row 188), and `oneWriter` state-entry initialization vs `preservesEachList` for `Machine.each` (row 191).

**Proven for this page by running it:** the cart with a checkout whose state holds the request, with no cast; a late answer refused by the guard; the checkout's diagram; what can be sent from each state. **By the second pass:** a view over a placement, with a form, a list, a match and a view-local root, infers with no annotation in reduced types over the real machine constructors, and each of nine mistakes is an error on its own line; that view layer costs a constant number of type instantiations per placed machine from 50 to 400; members of one record cannot read each other and members in stages can; MetaKit's footprints answer *unaffected* for 10 of the cart's 18 pairs of a transition and a derived value; the proposed shapes of a change plan, a journal entry, an envelope and an inspection event compile as Effect Schemas.

**Claimed, with nothing run:** the real view constructors; change plans, and so the speed claim; a lowered view, and so the size claim against Solid and Marko 6 as whole applications; resume at its bars; derived members; `runs`; both effect runners; view-local roots at run time; every tool in section 10 beyond the pieces listed as existing.

**Against it, measured:** drawing was under half of a slow frame on the project's own page; the first resume attempt missed both bars by a wide margin; upstream's nearest earlier attempt reported its optimised rendering slower and its editor slow on large compositions; Effect is most of a small page today.

## What a second reading found

The maintainer asked, after adopting the design, for everything still open or underspecified to be filled in. Re-reading this page for that found the following. Each is fixed here or on a detail page.

**Stale within a day.** Five statements were overtaken by code built the same day, and each now says so where it stands: no emitted program existed (a lowered step now does, with sizes); `Machine.each` built opaque nodes (it no longer does); a machine had no Schema for its Messages (it has); `Machine.affordances` answered *pending* from a state that decides (fixed); the keyed table depended on Effect's `HashMap` (it is MetaKit's own, and imports nothing).

**Wrong.** One thing. Derived members that read each other cannot be written in one record, because TypeScript cannot infer it. They are declared in stages (section 2).

**Too coarse to build from.** Each now has data shapes, an example, its costs and a gate.

- What a change plan is as data, what runs at a commit, and how each kind of kept value is updated (the change page).
- Which effects exist, their policies, what identifies running work, and the two laws the contract lacked (the effects page).
- What the server sends to resume, with the finding that it sends no list of waiting continuations, since a wait is a state and the state is in the model; and how each resume bar is measured (the effects page).
- The journal's format, retention, redaction and replay (the effects page).
- The view's nodes, how it is typed, what it lowers to, and the byte budget G28 leaves it (the view core page).
- View-local roots, windows, focus, animation, forms, when the screen is written, and memory per row (the view core page).
- The tools' data model and the first three tools (the devtools page).

**Three things section 7's table of effects had wrong:** navigation and writing to storage are not effects, and the set is closed for what the framework runs with no Effect, not for what a host may describe.

**Found and not resolved**, each listed under "What is not known" on its detail page: whether check time stays linear with machines in separate modules; whether the prover decides *preserved* often enough to matter; the size of the plain runner and of a lowered view; the size of an **envelope** (the serialized state payload a server sends in HTML for the browser to resume from) for a page of many rows; and that a keyed cart's step alone is larger than Marko 6's whole cart, which the proposed array form for a small bounded list answers only if it is built and measured.

**Resolved by the three design revision passes** ([`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md), rows 157–173; [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md), rows 176–184; [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md), rows 188–194): all Highs, Mediums, and Lows of all three independent design reviews — closing in the third pass `Compile.machine` / `Compile.machineClient` wire security and landed `{ supplied }` alignment (row 188), interleavable `.deriveIn`/`.wireIn` stages for G24 (row 189), non-`Expr` `ServerTable` with inline `rowPolicy`/`fieldPolicies` on `Root.server({ tables })`, `.needs` on `Machine.Placed`, `Ui.FormIntent`, and six verified MetaKit/Effect 4 snippet API fixes (row 190), `oneWriter` entry-vs-stay reconciliation with `c5d2eeae5` (row 191), startup-only opaque `shared: 'public'` registration, no-script POST CSRF + AEAD `keyId`, concrete instance-place `Journal.verify` redaction, and `Live.none` `Buffer.frame` coalescing (row 192), opaque `RefineNode` and probed `Ui.local` `LocalRoot<M, Id>` branding (row 193), and the Stage 1 / Stage 2 split of `W12/item-52.md` (row 194).

**Ready for W7 step 2 (per the third independent review's verdict):** no fourth full design review is needed once the two owed core code fixes (H1: `Compile.machine`/`Compile.machineClient`, `'internal'` origin, multi-edge `.cases` answer validation; H4: `oneWriter` `Machine.each` state-entry vs stay) land. Independent prerequisites before step 3 measurements: W12 item 3's fresh footprint soundness pass returning 0 Highs, W7 step 1's owed reading and pinned `#643` baselines, internationalisation beyond formatting operations, and a headless testing API.

## What was read, run and not

**Read whole for this page:** `docs/direction.md`; the sketch and its review; the views design; the plan's map; `W7.md`; `W12.md` and items 5, 6, 13, 14 and 39; the decisions index and rows 14, 35, 36, 37, 39, 85 and 143; `AGENTS.md`; `docs/agents/traps-tooling-git.md`; issues `#643` and `#644`; of `#612`, the body's §6 and §10 and the comments of 2026-11-28 on unified TEA (whole), typestate (§4, §8 to §11), whole-application compilation (§7, §8), semantic invalidation (§8 to §10) and the note on disposable execution state. **Read in part:** `docs/agents/writing-docs.md` (the document types); the rest of `#612` by its headings; the four posts by their headings and through the review's map of what each promises; `machineRun.ts`, `machineMake.ts`, `machinePhases.ts`, `can.ts`, `footprint.ts`, `interpreterBackend.ts`, `interpreterLoad.ts`, `vite.ts`, `tooling.ts` and `packages/successor` by their headers and signatures. **Not read:** `packages/ssr`, `packages/sync` and `packages/remote/src/maintained/` beyond file lists and headers; Effect UI's, Solid's and Marko's source; items 2, 41 and 42 beyond their status and the figures quoted.

**Ran:** `packages/metakit/.rdesign/` at `4847bf3e7` with other sessions' uncommitted changes in the tree: type-checked with `tsc`, with two `@ts-expect-error` lines as the proof the files were checked; bundled with esbuild and run with `node`. GitHub's API for the state of `Effect-TS/ui`.

**The second pass** (the same day, after the adoption) read: this page whole; `W7.md`; the files of rows 14, 17, 35, 36, 37, 39 and 148; W12 items 43, 46, 47, 48, 49 and 51 whole and the status lines of items 1, 3, 14, 20, 21, 24, 44, 45, 50 and 52; the headers of `packages/remote/src/maintained/`, of `compile.ts`, `pairs.ts`, `keyedTable.ts` and `guardExplain.ts`; `footprint.ts`'s types; the three commits it cites, by their messages. It ran `packages/metakit/.rdesign2/` at `d336dcb2e` with other sessions' uncommitted changes in the tree: `tsc` 7.0.2 over the probes (a deliberate error proved the folder is checked), the footprint probe bundled with esbuild and run with `node`, and `tsc --extendedDiagnostics` once over each of eight generated fixtures. It did not read the views design again beyond its headings, any source of Solid, Marko or Effect UI, or `packages/ssr`, `packages/sync` and `packages/successor`. It built nothing and measured no page.

**Not done:** no proposed block was compiled as written; the second pass compiled the types of the view examples in reduced form, and the data shapes. Nothing was measured for this page. The cold-reader check that `writing-docs.md` asks for was not run; it is in W7 step 1's done-when.
