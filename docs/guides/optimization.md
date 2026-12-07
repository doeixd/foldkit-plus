# How preserved program information makes applications smaller and faster

Open a shopping cart page in most web frameworks and two kinds of waste happen before you even check out. First, the browser downloads code the page does not need yet: a full UI runtime, a schema validator, a style engine, and dialogs nobody has opened. Then it re-runs your components on top of server-rendered HTML just to wire up click handlers. Second, when you click "Add one" on a single line item, the app re-runs views, diffs trees, or re-sums every row to learn what changed.

Measured on four production-shaped example pages in this project, the underlying framework layers account for two thirds of the 166 to 214 kB of Brotli JavaScript loaded at startup ([Benchmarks](../benchmarks.md)). You can cut both bundle size and update work by keeping what your application means as readable data instead of opaque functions.

## Why ordinary frameworks pay this cost, and the one idea that changes it

In most frontend frameworks, your state updates, derived calculations, and views are ordinary JavaScript functions. A function can only be executed. Because tools cannot inspect a function's body at build time or on the server, the browser has to discover dependencies while running, ship the machinery that interprets your definitions, and re-run code to check whether values changed.

**MetaKit** (a TypeScript library for typed rules and state changes) and **MetaKit UI** (the planned UI runtime built on it) start from one change: keep the program as data. Four kinds of data stay inspectable instead of disappearing inside closures:

- **Expressions and transitions.** An **expression** is a typed formula over your state fields (`price * qty`), stored as a tree. A **transition** is one state change: a **guard** (the condition under which it is allowed), the field writes it performs, and any records it emits.
- **Footprints.** A **footprint** is the static set of state paths a transition or expression reads and writes, classed as *must* (always) or *may* (conditionally).
- **Declared states.** A **machine** groups named lifecycle states (such as `Empty`, `Open`, `Paying`, and `Paid`) where each state holds only its own fields and valid transitions.
- **Schemas and facts.** Effect **Schemas** describe each field's type and constraints (for example, an integer between 1 and 99). Analyzers turn those constraints and machine invariants into **facts** that hold before any code runs.

Because those four structures are plain values built in TypeScript, compilation is a function over your application rather than a separate language with its own parser. Every claim below carries a status label. **Built** means code exists in `@doeixd/metakit` or a workspace package, naming the API. **Measured** gives a figure and what measured it. **Designed** links to a design page for unbuilt work, and **Idea** marks a later option.

## Five kinds of optimization

This project's design notes slice these passes in two different ways. An earlier note groups them by stack layer (server rendering, data, client updates, bundle size, and styles), while a December 2026 bundle audit lists the five largest first-load byte savings. Both views are linked under [Sources](#sources). To explain how bundle size and runtime speed fit together, this guide groups every optimization into five kinds by the work each eliminates:

1. **Ship less code.** Compile definitions to plain JavaScript, drop unused libraries, and load interactions on demand.
2. **Do work earlier.** Move styles, SQL, constants, and data planning to build time or the server.
3. **Do less work when state changes.** Route writes directly to affected slots and update totals from row deltas.
4. **Skip work that cannot matter.** Use Schema bounds and proofs to fold branches and leave unchanged values alone.
5. **Resume instead of re-running.** Continue from a minimal server slice without hydrating the page.

### 1. Ship less code

A page should pay only for the code that can run on it. Because transitions, expressions, and operator descriptors are data, tools can strip the interpreter, Schema AST machinery, unused operators, and (on cold interactive paths) the Effect runtime before anything reaches the browser. Each interaction is triggered by a **Message** (a typed input naming a transition and carrying its payload), so code can also be split per Message.

**How it works.** This example compiles a guarded line-item transition into a standalone ES module with `Compile.transition` and `Compile.source` (**Built**, `@doeixd/metakit/compile`):

```ts
import { Schema } from 'effect'
import { Num, Ord, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const Line = Schema.Struct({
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  stock: Schema.Int,
})
const AddOne = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.qty, state.stock),
  apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
})

const step = Compile.transition(AddOne)
const result = step({ qty: 1, stock: 5 }, {})
const jsModule = Compile.source(step)
```

Running `step({ qty: 1, stock: 5 }, {})` returns `{ ok: true, state: { qty: 2, stock: 5 }, emitted: [], writes: [['qty']] }`. Calling `Compile.source(step)` prints a plain JavaScript module that imports only `{ add, at, guardRefused, lt, put, read, refused, unguarded }` from `@doeixd/metakit/lowered`. No Effect module, no Schema AST, and no expression interpreter appear in the output.

**Which information makes it possible.** Expression trees let `Compile` emit direct calls to plain operator functions. Portable Schema checks extracted at definition time replace runtime `Schema.is` decoding on the cold path. Operator descriptors carry their own laws and metadata, so bundlers keep only the operators a transition calls. Declared states and event plans tell the build which transitions a page can reach, so unreachable states and arms drop out.

**What is built, measured, and designed.**

| Optimization | Status | Evidence or design |
| --- | --- | --- |
| Lower transitions, machines, expressions to plain JS | **Built** | `Compile.transition`, `Compile.machine`, `Compile.expr`, `@doeixd/metakit/lowered` |
| Lower `Schema.Option` to plain tagged records | **Built** | Emits `{ _tag: 'None' } \| { _tag: 'Some', value }` with zero Effect imports |
| Counter and cart step bundle sizes | **Measured** | Counter: 30,985 B with Schema -> 10,291 B loaded -> 1,025 B lowered (Brotli) |
| Keyed cart step vs array cart step | **Measured** | Array cart step: 1,723 B Brotli; keyed cart step: 3,851 B (zero Effect) |
| Build-time loadables and hash index | **Built** | `loadables()` in `@doeixd/metakit/vite`; zero-Effect `@doeixd/metakit/loadables` |
| Subpath namespaces instead of object literals | **Built** | `@doeixd/metakit/expr`, `/num`, `/ord`; `Expr.lit` in esbuild: 395.6 kB -> 15.8 kB min |
| Cut lazy chunks per Message on SSR pages | **Built** | `Binder.start` chunks (`327 B` Brotli); [Cut script by Message](./cut-script-by-message.md) |
| Lower views and bindings into per-placement chunks | **Designed** | `Plan.emit`, `Compile.arm`; [MetaKit UI design](../design/metakit-ui-DESIGN.md) |
| Effect-free micro-runners for first-press effects | **Designed** | HTTP, timers, reads (~25–30 kB est.); [effects design](../design/metakit-ui-effects-DESIGN.md) |
| Drop keyed-table runtime on small bounded lists | **Designed** | Array runtime on small `isMaxLength`; [view core](../design/metakit-ui-view-core-DESIGN.md) |
| Drop unreachable transitions and states | **Designed** | Pruned from event plan and machine edges ([MetaKit UI design](../design/metakit-ui-DESIGN.md)) |

For scale, a scratch comparison build of whole applications measured Solid's counter at 2,831 B Brotli (cart: 4,730 B) and Marko 6's counter at 1,784 B (cart: 2,807 B). MetaKit's lowered figures above are the step alone because view lowering is not built yet.

**What it costs and where it loses.** Lowering requires a build step, although interpretation stays the default with zero build. An emitted Effect-free page gives up Effect's tracing spans, log annotations, supervision, and runtime Layer swapping; the server, tests, and development keep Effect as written. Streams, sockets, and author-written `Effect.gen` handlers load Effect lazily after the first press. That avoids building a second full concurrency runtime beside Effect. Unsupported or **opaque** terms (ordinary JavaScript code that analyzers can run but not inspect) are declined with `Compile.Unlowerable` rather than approximated. Finally, the persistent keyed-list table (`KeyedTable`) adds roughly 2.1 kB Brotli over an array step, so a keyed cart step alone (3,851 B) exceeds Marko 6's whole cart unless static max-length elimination applies.

### 2. Do work earlier, at build time or on the server

Any computation whose inputs are fixed at build time, fixed for the HTTP response, or owned by the database should run there once instead of running in every visitor's browser.

**How it works.** This example uses `pruneStatic` (**Built**, `@doeixd/metakit/graph/prune`) to fold page bindings against known server or configuration values before rendering:

```ts
import { Schema } from 'effect'
import { Bool, Eq, Path } from '@doeixd/metakit'
import { pruneStatic } from '@doeixd/metakit/graph/prune'

const Page = Schema.Struct({
  currency: Schema.String,
  taxEnabled: Schema.Boolean,
  qty: Schema.Int,
})
const page = Path.from(Page)

const pruned = pruneStatic(
  {
    currencyLabel: page.currency,
    showsTax: Bool.and(page.taxEnabled, Eq.is(page.currency, 'USD')),
    itemCount: page.qty,
  },
  { currency: 'USD', taxEnabled: false },
)
```

`pruned.staticValues` holds `{ currencyLabel: 'USD', showsTax: false }`, computed once up front. `pruned.liveBindings` keeps only `itemCount`, and `pruned.resumePaths` narrows to `Option.some([['qty']])`, so neither `currency` nor `taxEnabled` needs reactive code or client state.

**Which information makes it possible.** Static style definitions let the build emit CSS files ahead of time. Expressions and aggregate folds lower directly to SQL. Query parameter expressions let `queryReadiness` identify independent reads before a view runs. Footprints on authorization policies show whether a read depends on `principal` or `session`, which decides safe HTTP caching and server stream sharing.

**What is built, measured, and designed.**

- **Build-time stylesheets (Built, Measured).** `Style.stylesheet` (`foldkit-mixins`) compiles CSS before the page loads. In the four-page bundle audit, `domains-plus` ships **0.0 kB** of style runtime, whereas `todo-app` (11.0 kB Brotli) and `widgets` (11.3 kB Brotli) still compile themes in the browser.
- **SQL lowering (Built).** `@doeixd/metakit/sql`, `@doeixd/metakit/aggregates/sql`, and `@doeixd/metakit/drizzle` compile expressions, `CHECK` constraints, `WHERE` filters, guarded `UPDATE` statements, and aggregates to Postgres and SQLite SQL.
- **Startup closure preparation (Built, Measured).** `Interpreter.prepare` (`@doeixd/metakit/interpreter`) compiles expressions into plain closures once when a server starts. On a stock-label expression, prepared evaluation ran in **0.497 µs** compared to **13.88 µs** interpreted (measured in the specialization benchmark).
- **Batched reads and single-flight mutations (Built, Measured).** `foldkit-remote` batches missing fields (556 rows in 1 POST; 2,500 in 3) and returns affected re-reads on each mutation response. Measured in [Benchmarks](../benchmarks.md), posting dropped from **2 requests to 1** and archiving from **3 to 1**. `queryReadiness` (`@doeixd/metakit/graph/readiness`) checks when dependent queries have all required inputs.
- **Constant and server materialisations (Designed).** A **derived member** is a formula declared on a machine and read like a stored field. Members whose reads no reachable transition writes become build-time **Constants**; members over server tables run **Elsewhere** via `Server.query` ([change plans design](../design/metakit-ui-change-DESIGN.md)).
- **Parallel demand, derived cache headers, and shared server streams (Designed).** **Demand** is the set of server reads and background work the current model needs. The server starts independent reads in parallel from demand and holds the first HTML flush only for reads reaching `<head>` or HTTP `status`. Any policy or root reading `principal` or `session` emits `Cache-Control: private, no-store`, while live server streams share one source across viewers with matching `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` ([MetaKit UI design](../design/metakit-ui-DESIGN.md), [streams design](../design/metakit-ui-streams-DESIGN.md)).
- **Static single-flight reads and partial prerendering (Designed).** Computing affected server reads statically from footprints before writing removes the current 8-list cap ([direction](../direction.md)), and static regions can prerender once at build time ([declared optimization design](../design/declared-optimization-DESIGN.md)).

**What it costs and where it loses.** Build-time stylesheets mean a page that lets users edit themes live (such as a theme creator) must lazy-load the style compiler. Moving reads and rendering onto the server shifts work onto server CPU and Worker limits. Any opaque policy hides whether it reads `principal`, which forces `private, no-store` and disables cross-viewer stream sharing.

### 3. Do less work when state changes

Profiling `domains-plus` showed why fine-grained DOM patching alone is not enough. Removing DOM drawing and diffing from two slow frames left **59 to 72%** and **87 to 101%** of their time intact ([direction](../direction.md)). Recomputing derived values took more than half of each frame. Keeping updates fast requires narrow work at every layer: stepping the state, routing the write, updating derived values, and patching the DOM.

**How it works.** First, footprints let you check whether a transition can affect a derived value before either runs (**Built**, `@doeixd/metakit/graph`):

```ts
import { Schema } from 'effect'
import { Arr, Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'

const Cart = Schema.Struct({
  note: Schema.String,
  lines: Schema.Array(Schema.Struct({ price: Schema.Int, qty: Schema.Int })),
})
const cart = Path.from(Cart)
const SetNote = Transition.make({
  state: Cart,
  input: Schema.Struct({ text: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.note, input.text)],
})
const total = Arr.sum(cart.lines, row => Num.mul(row.price, row.qty))

const unaffected = Graph.disjoint(Transition.footprint(SetNote).writes, Graph.readsOf(total))
```

`unaffected` is `true` without stepping `SetNote` or summing `cart.lines`.

Second, when a transition *does* change one line item, an exact integer aggregate updates the total in O(1) from the old and new row (**Built**, `@doeixd/metakit/aggregates`):

```ts
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'

const LineRow = Schema.Struct({ price: Schema.Int, qty: Schema.Int })
const CartTotal = Rows.sum(LineRow, row => Num.mul(row.price, row.qty))

const nextTotal = Rows.replaceTotal(CartTotal, 2500, { price: 500, qty: 1 }, { price: 500, qty: 2 })
```

`nextTotal` is `3000`. None of the other rows in the cart are read.

**Which information makes it possible.** Footprints identify exact read and write places, including keyed row pins (`lines[Key(id, v)].qty`). Declared keys (`Arr.keyed`) allow persistent O(log n) lookup and update without scanning arrays. Algebraic fold properties (commutativity, associativity, and invertibility over safe integers) prove when a delta rule equals recomputing from scratch. Static view templates index dynamic **holes** (text nodes or attributes) once per row template rather than allocating subscriptions per mounted row.

**What is built, measured, and designed.**

- **Static footprints and dependency graphs (Built).** `Transition.footprint`, `Graph.footprints`, `Graph.readsOf`, `Graph.disjoint`, and `Graph.analyze` (`@doeixd/metakit/graph`) compute what each transition touches before it runs; see [See what a Message can affect](./message-impact.md). `Machine.stepObserved` (`@doeixd/metakit/machine`) reports the exact paths and keyed row fields a step wrote.
- **Persistent O(log n) keyed tables (Built, Measured).** `Keyed` (`@doeixd/metakit/keyed`) and `KeyedTable` (`@doeixd/metakit/lowered`) use a zero-import persistent hash trie plus a 32-way order-statistic B-tree (`entryAt`, `rankOf`). In the lowered keyed-step benchmark, patching one row by key takes **2.6 to 2.9 µs at 1,000 rows** and **1.8 to 2.5 µs at 100,000 rows** (down from 350 to 480 ms linearly before `KeyedTable`).
- **Incremental sums, counts, and maintained queries (Built, Measured).** `@doeixd/metakit/aggregates` computes O(1) deltas for integer `sum` and `count`, and `foldkit-remote/maintained` maintains loaded queries (placing a changed row among 100,000 in 17 comparisons); see [Keep a list up to date](./maintained-lists.md).
- **Precomputed commit programs and persistent kept collections (Designed).** Each placed transition `(placementPath, transitionHash)` compiles to a **commit program** that runs the step, writes direct holes, and applies ordered delta rules to kept derived members with an O(1) empty-delta stop. Filters, sorts, groups, joins, and `min`/`max` run on persistent 32-way B-trees and HAMTs so optimistic rollbacks and branches restore prior indexes in O(1), and a separate `Membership` footprint place keeps row-field edits disjoint from `Arr.count(lines)` ([change plans design](../design/metakit-ui-change-DESIGN.md)).
- **In-place mutation when unshared (Idea).** Mutating state in place when a page proves no branch, pending list, deferred derivation, or devtool holds an older version ([MetaKit UI design](../design/metakit-ui-DESIGN.md)).

**What it costs and where it loses.** A transition step has a fixed cost of 2 to 5 µs, compared to well under 1 µs for setting a reactive signal. High-frequency updates like dragging a slider should stay in browser host state until release rather than committing every frame. A wide transition that replaces an entire list falls back to recomputing every dependent value. Ordered B-tree indexes cost memory and O(log n) work per write, so below 400 rows a simple scan beats an index for `min` and `max`. Floating-point sums are not invertible (`0.1 + 0.2 + 0.3 - 0.2 !== 0.4`), so they always recompute.

### 4. Skip work that cannot matter

Dependency tracking tells you what *might* have changed. Schema bounds, invariants, and transition formulas let tools prove what *cannot* change or *must* be true before the expression ever runs.

**How it works.** This example specializes a stock-status expression using only the `Line` Schema's bounds (**Built**, `Expr.specialize` in `@doeixd/metakit/expr` and `Abstract.facts` in `@doeixd/metakit/abstract`):

```ts
import { Schema } from 'effect'
import { Expr, Ord, Path } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

const Line = Schema.Struct({
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
})
const line = Path.from(Line)
const stockLabel = Expr.when(Ord.gt(line.qty, 0), { then: 'In stock', else: 'Out of stock' })

const { expr, receipt } = Expr.specialize(stockLabel, {}, { facts: Abstract.facts(Line) })
```

Because `qty` is constrained to `1..99`, `Abstract.facts(Line)` proves `qty > 0` is always true. `expr` collapses to the literal `"In stock"` with `Expr.reads(expr)` equal to `Option.some([])`, dropping the branch and the read of `qty` completely. The returned **receipt** (an audit record of every assumption and fact applied) records in `receipt.assumptions` that this result relies on `Line` having been decoded.

If `minimum` is `0` instead of `1`, the guard can be false. `Expr.specialize` leaves `(if (qty > 0) then "In stock" else "Out of stock")` untouched and records `['missing-env', 'fact-unknown']` in `receipt.leftAlone`.

**Which information makes it possible.** Effect Schema checks (integer bounds, literal unions, non-nullability), stated machine invariants, algebraic operator laws (identity, absorbing, idempotent, monotone), and the symbolic expressions inside transition writes.

**What is built, measured, and designed.**

- **Fact-directed specialization with receipts (Built, Measured).** `Expr.specialize`, `Expr.residualize(..., { facts })`, `Expr.judge(..., { facts })`, and `Abstract.facts` fold branches, `Match` arms, and one-point constants (`lo === hi`, or a path pinned to one literal). Measured on Windows (Node 26.5):

| Term | Build facts + specialize | `Expr.eval` before -> after | `prepare` before -> after | Break-even (eval / prep) |
| --- | --- | --- | --- | --- |
| `when(qty > 0, ...)` (`qty: 1..100`) | 184 + 121 µs | 13.88 -> 2.76 µs | 0.497 -> 0.009 µs | 11 / 247 runs |
| `match(status)` + `when(qty > 0 && price >= 100, ...)` | 172 + 598 µs | 36.51 -> 8.33 µs | 2.562 -> 0.723 µs | 22 / 326 runs |
| **Loser:** `when(qty > 0, ...)` (`qty: 0..100`) | 122 + 167 µs | 12.81 -> 12.58 µs | 0.490 -> 0.482 µs | Never (pure overhead) |

- **Transition and machine proving (Built).** `Prove.transition` and `Prove.machine` (`@doeixd/metakit/prove`) combine Interval/Zone checks with Z3 to prove invariants over transitions or return a concrete counterexample.
- **Four-tier change plans with *preserved* and *conditional* answers (Designed).** Each `(transition, derivedMember)` pair is classified cheapest-first: footprints, then algebraic substitution, then `Abstract.facts`, then Z3. The answer is *unaffected*, *preserved* (with a hashed proof receipt), *delta*, *conditional* (using monotone bounds, such as a threshold that stays true after adding a non-negative input), or *recompute*. On an integer transfer between two accounts, `(a - x) + (b + x) = a + b` proves the grand total over 100,000 accounts is *preserved*, so it runs **zero** times. Shared closed subterms are proved once per content hash across every derived member that reads them ([change plans design](../design/metakit-ui-change-DESIGN.md)).

**What it costs and where it loses.** As the loser row in the table shows, specializing a term that facts cannot shrink costs ~167 to 288 µs and saves zero nanoseconds. Even winning terms need 11 to 326 evaluations to pay back their specialization cost. Run `Expr.specialize` at build time or once at startup, never in a per-event hot path. Every specialized residual is sound only on environments satisfying its `receipt.assumptions` (decoded inputs or proved machine states). Solver calls need strict timeouts and content-hash caching, and any float, overflow risk, or `Unknown` verdict falls back to recomputing.

### 5. Resume instead of re-running

Traditional hydration downloads component code and re-executes the page in the browser to recreate state and event listeners for HTML that is already on screen. Resuming skips that boot pass: the server embeds an inert JSON **envelope** holding only the state reachable transitions read (plus already-computed kept totals) and a tiny inline listener. Nothing parses or executes until the user clicks, and with scripts disabled every control still works as an HTML form or link.

**How it works.** Because waiting for network work is a named state instead of a suspended closure, a resumed or reloaded page knows what it was waiting for without serializing functions (*Design sketch*, from [MetaKit UI design](../design/metakit-ui-DESIGN.md)):

```ts
// Design sketch (not yet built): work in flight is a named state, not a closure.
const Checkout = Machine.states({
  Idle: {},
  Paying: { orderId: OrderId },
  Paid: { receipt: Receipt },
})
  .start(({ state }) => state.Idle())
  .runs(({ state, send }) => [
    state.Paying.runs(({ orderId }) =>
      Http.post(chargeUrl, { id: orderId, body: { orderId } }).answers(send.Settled, send.Refused),
    ),
  ])
```

If the server renders this checkout in `Paying { orderId: 'o-2' }`, the envelope carries that plain state record. No continuation closure is lost across the network boundary: the browser resumes the request under the same idempotency `orderId`, and the guard on `Settled` refuses any late answer for a different order. For a working SSR binder example that runs today, see [Make a page answer before the framework loads](./resume-before-runtime.md) and [Pages that work without JavaScript](../progressive-enhancement.md).

**Which information makes it possible.** Transition footprints and reachability decide the minimal state slice the envelope must hold. Named states say which controls and transitions are active right now and which async work is in flight. Content hashes verify that the loaded chunk matches the build that rendered the HTML. Input Schemas drive both browser form attributes (`required`, `min`, `max`) and server-side POST validation.

**What is built, measured, and designed.**

- **SSR binder, static pruning, and zero-script forms (Built, Measured).** `foldkit-ssr/binder` (`Binder.start`, `Binding.define`, `liveSet`, `SSR.static`) answers clicks before the full runtime loads. `Resume.builder` turns each **intent** (a transition with its input expressions filled in as data) into a native POST form (~0.1 kB gzipped client JS on `domains-plus`; [Pages that work without JavaScript](../progressive-enhancement.md)). The first Foldkit-based resume build measured **54.6 kB Brotli** before first press (4.18 kB binder plus 50.4 kB shared `effect/Schema` + `metakit` chunk, against a **20 kB** target). Blocking time measured **1.4 to 1.5 s** against a **200 ms** target, which is why Kind 1 compiles Schema and Effect off cold pages.
- **Zero-Effect observed-write fold (Built).** `applyObserved` (`@doeixd/metakit/lowered/observed`) folds observed writes and streamed chunks onto plain state and `KeyedTable`s without importing Effect, Schema, or the evaluator.
- **Reachable-set slicing and principal-safe envelopes (Designed).** A conservative fixed point over bound Messages, emitted records, and named states computes the exact state slice per page while refusing to embed any private field a viewer may not read ([effects design](../design/metakit-ui-effects-DESIGN.md)).
- **Lazy cold-resume parsing and streamed SSR chunks (Designed).** The envelope stays unparsed until the first press, and row holes are located only for the pressed row. `KeyedTable` indexes can also build lazily on cold resume to protect the 200 ms blocking budget. Streamed SSR sends each committed journal entry beside its changed region markup, so a tiny inline swapper updates the DOM before view code loads. With scripts off, regions stream in document order in plain light DOM ([streams design](../design/metakit-ui-streams-DESIGN.md), [view core](../design/metakit-ui-view-core-DESIGN.md)).

**What it costs and where it loses.** A large page's JSON envelope adds HTML bytes and `JSON.parse` cost on first press (not yet measured on the 1,000-row MetaKit UI slice). View-local state (such as whether a dropdown menu is open) is excluded from the envelope and starts closed after resume. An opaque transition with undeclared reads forces the envelope to include the entire state conservatively. After a deploy changes the build hash, an already-open page cannot resume and falls back to a fresh mount.

## How all five combine on a shopping cart page

Follow one 1,000-row shopping cart page from initial request through clicking "Add one" on row 42 to paying for the order:

1. **At build time (Kinds 1, 2, 4).** Stylesheets compile to CSS. Reachable transitions specialize under Schema bounds (dropping always-true stock checks) and lower to plain zero-Effect ES modules, one chunk per placed Message.
2. **On the server request (Kinds 2, 5).** Declared demand starts independent product and cart reads in parallel and pushes aggregates into SQL. The server renders HTML once with the initial cart total already computed, and embeds an inert JSON envelope holding only reachable reads plus that kept total. If JavaScript is off, every button is already a working HTML `<form>`.
3. **At first paint (Kinds 1, 5).** The browser loads only the HTML, CSS, inert envelope, and tiny inline listener. No hydration runs, no Schema library loads, and no Effect runtime loads.
4. **On clicking "Add one" on row 42 (Kinds 1, 3, 4, 5).** The listener fetches only the `Add` chunk, parses the envelope lazily, and steps row 42 in persistent `KeyedTable` time (a few microseconds). Its precomputed commit program updates row 42's quantity hole and line-total hole, applies an O(1) delta to the cart total, and skips the row-count binding completely because row fields and list membership are disjoint. Zero sibling rows are evaluated.
5. **On clicking "Pay" (Kinds 1, 5).** `Checkout` enters `Paying { orderId }`, and the tree-shaken plain HTTP micro-runner posts the charge with that `orderId`. If the user reloads mid-payment, the envelope carries `Paying { orderId }` and resumes cleanly without serialized closures.

Here is where the numbers stand today versus the design targets:

| Metric (cart / example pages) | Measured today | Designed target |
| --- | --- | --- |
| First-load JS on 4 Foldkit Plus examples | 166–214 kB Brotli (four-page audit) | Cut via the five bundle savings below |
| Lowered cart step alone (`Compile`) | 1,723 B array / 3,851 B keyed (budget suite) | Whole counter < Solid (2,831 B); cart near Marko (2,807 B) |
| First-press resume script (1,000 rows) | 54.6 kB Brotli on Foldkit binder | < 20 kB Brotli before and for first press |
| First-press blocking time (4x CPU) | 1.4–1.5 s on Foldkit binder | < 200 ms median total blocking time |
| One-row keyed write (100,000 rows) | 1.8–2.5 µs lowered (step benchmark) | 0 sibling evaluations; O(1) sum; O(log n) filter/sort |

## How to write code that gets these optimizations, and what defeats them

You get most of these wins by keeping declarations readable and modular.

**Do this:**

- **Import by subpath.** Use `@doeixd/metakit/expr`, `/num`, `/ord`, `/compile`, and `/graph/match` so both Vite/Rolldown and esbuild drop unused modules.
- **Keep definitions pure at module scope.** Build Schemas, transitions, and machines without touching `window` or `document` at import time so build plugins (`loadables()`) can evaluate them.
- **Export compiled steps from `*.loadable.ts` modules.** Wrap browser-hot transitions in `Compile.transition(t)` or `Compile.machine(m)` so pages receive plain zero-Effect modules.
- **Use `Arr.keyed` and exact integers for totals.** Keyed lists unlock O(log n) writes; integer fields (such as cents via `Schema.Int`) unlock O(1) deltas and *preserved* proofs.
- **Put real constraints in your Schemas.** Bounds (`Schema.isBetween`), literals, and named states give `Abstract.facts` and `Compile` the facts they need to fold branches and eliminate dead code.
- **Compile stylesheets at build time.** Use `Style.stylesheet` for fixed themes and lazy-load theme compilers only on pages that edit themes live.
- **Keep high-frequency UI state out of the model.** Pointer drags, hover, scroll position, and focus belong in host state or view-local machines until a real intent commits.

**Avoid what defeats them:**

- **Opaque terms without declared footprints.** `Transition.opaque` and `Expr.opaque` stop lowering (`Compile.Unlowerable`), block proofs, force derived values to recompute, and widen resume envelopes to the whole state. If you need ordinary TypeScript for an edge case, declare its reads and writes and export the handler by name.
- **Importing a reader inside a value module.** A module that constructs expressions, paths, or transitions must never import evaluators, judges, provers, or SQL lowerers, or every chunk that builds a definition drags those readers along.
- **Grouping functions in an exported object literal.** `export const Helpers = { a, b }` forces bundlers to keep `b` whenever a page reads `Helpers.a`. Export named functions from a module and re-export with `export * as Helpers from './helpers.js'`.
- **Floating-point sums for maintained totals.** Floating-point arithmetic is not invertible and forces O(n) recomputation on every row change.
- **Calling `Expr.specialize` on hot paths.** Specialization costs hundreds of microseconds and only pays off when run once at build time or startup.
- **Putting unrelated lazy features in a shared start module.** Bundlers assign whole modules to chunks; keep admin tools, agent adapters, and dialogs in modules your startup entry never imports.

## Where this is going

The project builds these optimizations in three stages ([`docs/direction.md`](../direction.md)):

1. **Stage 1 (MetaKit core, in progress).** Footprints (W12 item 2), fact-directed specialization with receipts (W12 item 20), and lowering for transitions, machines, and `Schema.Option` (W12 item 13, row 157) are built. Persistent `KeyedTable` (W12 item 42), zero-Effect `loadables` and `lowered/observed`, and the four bundle rules (plan §4.4 rules 26–29, W12 item 41) are built too. Soundness reviews of footprints and core readers finish before W12 items 3, 21 (change plans), 24 (persistent O(log n) kept collections), and 14 (reachable resume slices) land.
2. **Stage 2 (MetaKit UI, designed).** Adds derived members (W12 item 43), commit programs, view lowering (`Plan.emit`, `Compile.arm`), tree-shaken Effect-free micro-runners for first-press effects (rows 150, 158), and streamed SSR (W12 item 60). Verification gates G1–G35 hold the shopping cart vertical slice to its claims. Key gates cover zero unnecessary evaluations (G1, G2) and resume bars under 20 kB and 200 ms (G6, G7). Others measure timings vs Solid and Effect UI `9a74c82` (G12, G15, G19), whole-app bytes vs Solid and Marko 6 (G28), and zero Effect on first press (G30).
3. **Stage 3 (Foldkit Plus rebuilt as MetaKit submodules).** Refactors existing packages onto MetaKit UI, held to the five bundle savings measured in the 2026-12-05 audit. Those savings are build-time stylesheets (11–16 kB), compiled definitions without interpreter or Schema (6–10 kB + 5–10 kB), split namespaces (5–9 kB), lazy non-first-paint features (3–14 kB), and Effect off emitted pages (25–30 kB).

**What is still unproved.** View lowering does not exist yet, so whole-app Brotli sizes against Solid and Marko 6 (G28) are open. Nobody has counted how often Z3 proves *preserved* on a real app like `domains-plus`. Cold-resume `JSON.parse` plus index construction latency on 1,000 rows at 4x CPU slowdown (G7) and TypeScript check time across hundreds of separate machine modules (G32) remain to be measured once built.

## Sources

- **Earlier optimization outlines:**
  - [Optimizing from what a program declares](../design/declared-optimization-DESIGN.md): five stack-layer pass groups (Server rendering, Data, Client updates, Bundle size, Styles).
  - [What the example pages' first-load bundles are made of (2026-12-05)](../design/metakit/probes/page-composition-2026-12-05.md): five largest first-load bundle savings, echoed in [`docs/direction.md`](../direction.md).
- **Architecture and rules:** [`docs/direction.md`](../direction.md), [`docs/design/metakit-PLAN.md`](../design/metakit-PLAN.md) (§4.4 rules 26–29), [`docs/design/successor-SKETCH.md`](../design/successor-SKETCH.md) (citing issues `#612` and `#681`).
- **MetaKit UI design pages:** [Main design](../design/metakit-ui-DESIGN.md) (§2, §6, §7, gates G1–G35), [derived members and change plans](../design/metakit-ui-change-DESIGN.md), [the view core](../design/metakit-ui-view-core-DESIGN.md), [effects and resume](../design/metakit-ui-effects-DESIGN.md), [streams](../design/metakit-ui-streams-DESIGN.md), [event sourcing](../design/metakit-ui-event-sourcing-DESIGN.md).
- **Key decision rows:** [row 150](../design/metakit/decisions/150.md) (compiling as a function and compiling Effect away), [row 157](../design/metakit/decisions/157.md) (lowering `Schema.Option`), [row 158](../design/metakit/decisions/158.md) (scoping the Effect-free runner to first-press effects), [row 186](../design/metakit/decisions/186.md) (one-point constant folding).
- **Workstream W12 items:**
  - Analysis and facts: [item 2](../design/metakit/workstreams/W12/item-02.md) (footprints), [item 3](../design/metakit/workstreams/W12/item-03.md) (semantic impact), [item 20](../design/metakit/workstreams/W12/item-20.md) (fact specialization), [item 21](../design/metakit/workstreams/W12/item-21.md) (change plans).
  - Lowering, slices, and maintenance: [item 13](../design/metakit/workstreams/W12/item-13.md) (lowering and G28), [item 14](../design/metakit/workstreams/W12/item-14.md) (reachable slices), [item 24](../design/metakit/workstreams/W12/item-24.md) (kept collections), [item 41](../design/metakit/workstreams/W12/item-41.md) (bundle closures).

## Next

- Split individual transitions into lazy browser chunks today: [Cut script by Message](./cut-script-by-message.md).
- Inspect which views and queries a Message touches before it runs: [See what a Message can affect](./message-impact.md).
- Answer clicks on server-rendered HTML before the full runtime loads: [Make a page answer before the framework loads](./resume-before-runtime.md).
