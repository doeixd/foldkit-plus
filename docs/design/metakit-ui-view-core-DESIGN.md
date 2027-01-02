# MetaKit UI: the view core

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 188, 190, 193): specified opaque branded `RefineNode<Roots, R>` and probed `Ui.local` `LocalRoot<M, Id>` branding with optional `id?: string | symbol` + runtime `Symbol('local')` isolation (proving higher-rank callback polymorphism fails inference in TypeScript, row 193); exposed read-only `Expr`-valued `.needs` on `Machine.Placed` and public `Ui.FormIntent<Roots, Input>` for reusable form helpers (row 190); and refreshed built status for strict zero-oracle `Transition.refusal`, `Machine.dispatchClient` (`options: { supplied }`), and Row 175's `loweredObserved` while recording owed `Compile.machine` / `Compile.machineClient` wire security (row 188). It is the canonical specification of sections 1, 6, 8 and 9 of [the MetaKit UI design](./metakit-ui-DESIGN.md) (decision rows 148, 149, 161, 164, 166, 170, 173, 179–184, 188, 190, 193), and builds on [the views design](./metakit-ui-views-DESIGN.md), which holds the capability table, layout, style, accessibility, host interpreters and the survey of other systems. It gives the detail behind workstream W7 (the MetaKit UI build plan) step 2b, [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) item 49, and verification gates G11, G21, G28, G31, G32 and G33. Nothing on this page is built unless it says **built**. **Probed** was compiled or measured for this page (`packages/metakit/.rdesign2/` and `.rrevision3/probe-local.ts`, untracked); **measured** is a number with a source; **designed** / **proposed** does not exist.

## The problem

The main design says a view is data built once, written over a machine's placement, typed by the capabilities it needs, and lowered to a template with numbered holes. That is four claims with no detail behind them: what the data is, how a view is written so that TypeScript infers it and stays fast, what lowering produces and how big it is, and what happens to the things every real interface has (a menu's open state, a list of 100,000 rows, focus, an animation, a form with errors). This page gives the detail.

Terms from the main design. A **placement** is what you get when a machine is placed: `state`, its fields as expressions, and `send`, one function per transition. A **Message** is a typed input naming a transition and carrying its payload; an **intent** is what `send.Add()` returns: a transition with its input filled by expressions, as data. A **host** is whatever draws (the DOM, a server string writer, a terminal, a headless test). A **hole** is a numbered dynamic slot in a host's static output that can change. A **capability** is a typed token declaring what a UI part is and can do (described below).

## What a view is, as data

A view is a tree of **six** kinds of node (decision rows 149, 166). A host or lowering understands the first four; the runtime handles the other two and the host never sees them.

| Node | Holds | Who reads it |
|---|---|---|
| **Term** | Its capabilities; each property as a constant or an expression; each event bound by capability-scoped token (`on(Cap.events.x, intent)`); children | The host |
| **Match** | An expression of a machine's named state or a tagged value; one subtree per variant | The host: it shows one case |
| **Each** | A placed `Machine.each` child (`open.children.lines`) or a **keyed collection** expression; one row subtree, built once; optionally a visible **window** (below) | The host: it keeps one instance per key |
| **Refine** | Opaque branded `RefineNode<Roots, R>` constructed solely via `Ui.refine<Roots1, Roots2, R, Cap>(portable, Cap, refined): View<Roots1 \| Roots2, R>` where `refined: View<Roots2, R \| Cap>` (rows 182, 193) | Lowering / host: draws `refined` where `Cap` is provided, `portable` elsewhere |
| **Local** | A machine, optional `needs` expressions, and a subtree built over its placement | The runtime: makes a **view-local root** (a machine owned by that mount, below) when mounted |
| **Region** | An ordinary function that draws, with the reads it declares | The runtime: calls it; this is the opaque escape hatch |

Every node has a **content hash** (a hash computed from the node's data tree itself) made as MetaKit makes a definition's (W12 item 49(d)), so a template is cached by hash and two builds agree on what changed.

**Canonical type: `View<Roots, R>` (decision rows 166, 182, 193).** A view carries two flat unions of nominal tokens:
- `Roots`: the nominal root tokens read by expressions or targeted by intents inside the view. `Ui.each` discharges **only** its locally introduced row binder token from `Roots` (retaining parent root tokens such as `RootOf<typeof Cart>` read inside the row template); `Ui.form` discharges its draft root token; and `Ui.local` introduces `LocalRoot<typeof Machine, Id>` (`const Id extends string | symbol = 'default'`, always distinct from `RootOf<typeof Machine>`, with optional `id` for compile-time isolation of nested same-machine mounts and fresh runtime `Symbol('local')` `RootRef`s enforced by `View.plan` — probed in `.rrevision3/probe-local.ts` after disproving higher-rank callback polymorphism, row 193). Mounting checks that the mounted app/root provides every remaining token in `Roots`, so passing an expression from an unmounted machine is a compile-time error at `mount` naming the missing root.
- `R`: the nominal capability tokens required by its terms. `Ui.refine(portable, Cap, refined)` seals `Cap` in an opaque branded `RefineNode<Roots1 | Roots2, R>` and requires `refined: View<Roots2, R | Cap>` (never unconstrained `Capability.Any`), discharging only `Cap` so an unprovided capability such as `Canvas` cannot escape `mount`'s check (rows 182, 193).

**Multi-root expression paths (decision row 166).** Because a single binding expression may combine reads from the application's roots, a view-local root, a row binder, a draft root, and an event payload, MetaKit's `PathNode` carries a typed `RootRef` tag (W12 items 49(b), 52(c)). Footprints record exact `(root, place)` pairs, and `Compile` lowers multi-root expressions to distinct parameters `(r0, r1, ...)` with zero name collisions.

A **capability** is a value: a name, a Schema for its properties (with disjoint property names across portable capabilities; colliding property names with incompatible Schemas on one tag throw at definition time, row 166), a Schema for each event's payload, and its laws as text and tests. Its TypeScript type is one nominal interface. Event handlers are bound by capability-scoped event tokens (`on(Pressable.events.press, ...)`, `on(Toggleable.events.change, ...)`, decision row 161); closed `Ui.*` tags whose capabilities have disjoint event names may offer short prop keys (`onPress`) as sugar.

## Writing a view over a placement

Assuming `Line` is a machine with `name` and `qty` fields and `Add` and `Rename` transitions, `Cart` places `lines: Machine.each(Lines, Line)` inside `Open`, `Ui` is the portable view vocabulary, and `Dom` is the DOM host — *designed* (decision rows 161, 163, 166; reduced types **probed** in `view.ts`):

```ts
const LineView = ({ state, send }: Machine.Placed<typeof Line>) =>
  Ui.row(
    {},
    Ui.text(state.name),
    Ui.text(state.qty),
    Ui.action({ label: 'Add one', on: [on(Pressable.events.press, send.Add())] }),
    Ui.form(send.Rename, (f, form) =>
      Ui.row({}, f.name.field({ label: 'Name' }), form.submit({ label: 'Save' })),
    ),
  )

const cart = Machine.place(Cart)
const view = Ui.match(cart.state, {
  Empty: _empty => Ui.text('Empty'),
  Open: open => Ui.column({}, Ui.each(open.children.lines, row => LineView(row))),
})
Dom.mount(Cart, view, document.body)
```

- **Separated `.state`, `.children`, `.needs`, uniform state-scoped `Ui.match`, and canonical `Ui.each` (rows 166, 182, 190).** A placement (`Machine.Placed<M>`) exposes read-only stored+derived expressions on `.state`, child-machine placements on `.children` (`open.children.lines`, `open.children.checkout`), read-only `Expr`-valued declared reads on `.needs` (excluding opaque `ServerTable` handles), and client transition senders on `.send`. Every arm of `Ui.match(placement.state, { ... })` receives a state-scoped placement (`empty`, `open`) whose `.send` exposes **only** client transitions valid from that state (while the outer placement's `.send` exposes only transitions valid from every state). `Ui.each` has two type-distinct overloads:
  1. Over a placed `Machine.each` child (`Ui.each(open.children.lines, row => ...)`): `row` is `Machine.Placed<typeof Line>` (`row.state`, `row.send`, `row.children`).
  2. Over a plain keyed-collection `Expr` (`Ui.each(rows, product => Ui.text(product.name))`): `product` is a read-only row `PathAccessor` (no `.state` wrapper, no `.send`).
- **Canonical `mount` (row 166).** `Dom.mount(app, view, target)` (or `Dom.mount(Machine, view, target)` as single-root shorthand) checks both `Roots` and `R` at compile time.
- **Client-only intents (row 164).** View controls (`Ui.action`, `Ui.form`, `on(...)`) accept only `'client'` transition intents; passing an `'answer'` or `'internal'` intent is a compile-time error.

A view is a plain function from a placement to a node. The parameter's type, `Machine.Placed<typeof Line>`, is the only annotation, and it is one a function parameter needs in any TypeScript. Everything else is inferred: `Roots`, `R`, the input each `send` takes, and the handles a form gives.

What the probe showed, each as an error on its own line: a `send` with a missing, wrong or mistyped input; a transition the machine lacks; a field the state lacks; a form handle for a field the input lacks; a `Ui.match` with a case missing, and a case reading a field its variant does not hold; a mount on a host that lacks a capability, naming it.

### The type-check budget

The risk the main design names is that a tree of many machines makes the editor slow. The design keeps three things small on purpose.

- **A view's type is two flat unions of nominal tokens, not a picture of its tree.** `Ui.row(…)` returns `View<RootOf<typeof Cart>, Layout | Text | Pressable | Focusable | Semantic>`. However many children a view has, `Roots` has at most the number of roots in scope (typically 1–5) and `R` has at most the number of capabilities (about twenty). Nesting adds nothing.
- **A placement's type is computed once per machine.** `Machine.Placed<typeof Line>` is one alias applied to one argument, which TypeScript caches; hierarchical `children` (row 163) eliminates the `UnionToIntersection` over descendants' arms.
- **A parent sees a child as one named type.** `LineView(row)` is a call whose result is `View<Roots, R>`. The parent's type does not contain the child's fields.

**Measured** for this page (`scale-gen.mjs`; TypeScript 7.0.2; one run each, on a machine other sessions were using; the run of 400 machines alone also reported one error in a source file another session was editing). Each fixture is one file of *n* machines of five fields and two transitions. The second column adds a view over each machine's placement, with a form, mounted in groups of ten that are nested twelve columns deep.

| Machines | Instantiations, machines only | With views | Check time, machines only | With views |
|---|---|---|---|---|
| 50 | 331,568 | 346,375 | 0.52 s | 0.53 s |
| 100 | 412,218 | 440,490 | 0.87 s | 1.00 s |
| 200 | 573,518 | 628,825 | 1.52 s | 2.00 s |
| 400 | 896,070 | 1,003,833 | 3.68 s | 5.37 s |

Read by differences: a machine costs 1,613 type instantiations at every size. A view over it costs about 270 more, also at every size (269, 270 and 262 between successive rows). So by the count of instantiations, the view layer adds a sixth to a machine's own cost and the cost per placed machine is flat from 50 to 400, twelve levels deep.

Check time is not flat: the views' share grows from about 0.1 s at 100 to 1.7 s at 400. Instantiations do not explain it. One file of 400 machines and one mount of forty groups is not how an application is laid out, and each figure is a single run, so this is a caution and not a finding. The gate measures both.

**Gate G32, types stay flat** (new; sharpened 2026-12-06 per M4). On generated fixtures of 50, 100, 200 and 400 placed machines, **one module per machine**, written against the real 20-capability `Ui`, `h`, and nested `Machine.states` (including `TS7056` depth checks): instantiations per added machine within a tenth of constant; check time per added machine within a quarter of constant, as the median of five runs; and a completion request at the deepest view answered in under 200 ms by the language server. It blocks cut B (the second incremental cut of the shopping-cart vertical slice in workstream W7), because a view layer that makes the editor slow has failed whatever else it does.

What the probe does not cover: `states` on `Machine.make` and a placement narrowed to one state, which are being built; a list over a machine placed inside a state; and the real `Ui`, which has more capabilities and properties than the six builders probed.

## Lowering: what a view becomes

`View.plan(view)` is a pure function from a view to three tables. Each is data.

- **The template.** The host's static output with holes. For HTML: one string of markup per row template and per case, and for each hole its number, its kind (text, an attribute, a property, a class, a style property, an event) and where it is, as a walk of child positions from the template's root.
- **The binding plan.** For each hole that shows a value: the expression, its reads (from MetaKit's **footprints**, the static sets of state paths read or written), and its scope: the root, a row of a given list, or a case of a given match. Within a row template the bindings are indexed by the field they read, once for the template.
- **The event plan.** For each control: the event, the intent (keyed by placement-qualified arm identity `(placementPath, transitionHash)` per row 179, never leaf transition hash alone, plus each input field as an expression over the model, the row and the event's payload), and the hole that shows whether its guard holds.

Three things are derived from the tables and not written by anyone: a control is disabled when its intent's guard is false (a binding like any other); a control's form with no script (main design, section 9); and the **semantic tree** (the role, name, state and intent tree) a test or an agent reads.

### What runs on each kind of page

The same tables run three ways (main design, section 6). Interpreted, the host walks them. Prepared, each expression is a closure made at start. Emitted, the build prints modules:

- one **listener**, which finds a pressed element's event-plan entry and imports its chunk;
- per placed Message `(placementPath, transitionHash)` (row 179), one **chunk**: the **lowered step** (compiled by `Compile.arm(machine, placementPath)` / `Compile.transition` — excluding `'answer'` and `'internal'` arms and refusing `message.supplied` per row 188, with keyed/valued write deltas, W12 items 13 and 48; `Schema.Option` lowering **built** per row 157; explicit `delete`/`keyed-field-delete` markers and plan-following `loweredObserved` **built** in `50347ba6b`, `589599fbe`, `f2d95b1ef`), the predicates for its input, any author-declared `Transition.label` form-refusal metadata (kept outside executable content hashes so rewording a label never invalidates hashes, row 184), and one inline assignment per hole its **commit program** (the precomputed post-step update list keyed by `(placementPath, transitionHash)`; see [change plans](./metakit-ui-change-DESIGN.md)) can change. Before Cut B, `Compile` must gain wire security in `Compile.machine` / `Compile.machineClient` (row 188), per-placement `Compile.arm` lowering, keyed/valued delta output, structured-key list construction (`keyedStructured`, row 184; `Sets.of` and `Option`-keyed list writes currently stay `Unlowerable` in `compileScope.ts:544, 551`), `Transition.label` metadata preservation, and inlineable expression lowering for `sum`/`min`/`max`/`reduce`, folds over filtered collections, and formatting operations (currently `Compile.expr` wraps each expression in a `{ ok, value }` module and declines those folds).

A row instance on the DOM host is its cloned markup and one array of references to its holes. There is no object per binding.

### Binding refusals (decision row 173)

If a binding expression evaluates to a `Refusal` (for example safe-integer overflow or division by zero in a display formula), the host never crashes the page or writes a raw object string. A view may wrap a subtree in `Ui.boundary({ onRefusal: refusal => fallbackView })` to render a typed fallback. Without an enclosing boundary, the hole retains its last valid rendered value (or renders empty on initial mount), emits a `BindingRefused` event to `Inspect`, and throws in strict development/test mode so defects surface immediately.

### The byte budget for gate G28

G28 compares whole applications, and today only the steps exist. So the view has a budget, which is the difference (**measured**, W12 item 13, all Brotli).

| | Step alone | Solid, whole | Left for the view to beat Solid | Marko 6, whole | Left to beat Marko 6 |
|---|---|---|---|---|---|
| Counter | 1,016 B | 2,831 B | 1,815 B | 1,784 B | 768 B |
| Cart, list held as an array | 1,713 B | 4,730 B | 3,017 B | 2,807 B | 1,094 B |
| Cart, list held as a keyed table | 3,818 B | 4,730 B | 912 B | 2,807 B | none: the step alone is larger |

"The view" here is the full first-press closure beyond the step: the listener, the event plan, the template where it is script, keyed-list DOM reconciliation, delta aggregates, form errors, the plain micro-runner for first-press effects, the stream swapper where used, and the assignments.

Two things this says plainly. Beating Solid on the counter and the array cart looks reachable, while beating Marko 6's whole cart (2,807 B) with a full keyed cart closure is tight and unproved until emitted and measured. **Separating G28 bytes from G7 latency (decision row 183, amending row 173):** an adaptive `KeyedTable` (inline array promoting to HAMT + B-tree) ships *both* code paths and makes bundles larger, not smaller. Therefore:
- For **G28 bundle bytes**, the plan uses **static whole-page `KeyedTable` elimination**: ship the array-only lowered runtime (zero `KeyedTable` code) only when *every* keyed list on the page carries a small `Schema.isMaxLength(n)` bound; otherwise ship `KeyedTable` alone (never shipping two keyed-list runtimes on one page).
- For **G7 cold-resume latency and memory** on pages that ship `KeyedTable`, build the persistent index lazily on cold resume (or promote an inline array inside `KeyedTable`) — optimizing runtime latency, never claimed as a Brotli byte reduction. Both strategies are held equal to the reference evaluator by gate G3, and the static bound threshold is set by measurement in G28.

## State that belongs to a piece of the screen

Decision row 148 decided that a menu's open state is a **view-local root**: a machine placed by a view for as long as that part of the view is mounted. The detail (assuming `Menu` is a machine declaring `.needs({ items: Schema.Array(Item) })` with `Closed` and `Open` states, and `Expr` is MetaKit's typed expression wrapper):

*designed* (decision rows 148, 166, 173; base `Ui.local` typing **probed**):

```ts
const MoreMenu = (items: Expr<ReadonlyArray<Item>>) =>
  Ui.local(Menu, { needs: { items } }, menu =>
    Ui.match(menu.state, {
      Closed: closed =>
        Ui.action({ label: 'More', on: [on(Pressable.events.press, closed.send.Open())] }),
      Open: open => Ui.column({}, /* the items, with open.state.highlighted */),
    }),
  )
```

- **Declaration (row 193).** `Ui.local(machine, { needs?, id? }?, placed => view)`. The machine is an ordinary machine with a `start`. Facts it needs from the application are its declared reads (`.needs(...)`, W12 item 45(a)), supplied in `{ needs }` as expressions; a machine with no options omits the second argument. `Ui.local` introduces `LocalRoot<typeof Machine, Id>` (`const Id extends string | symbol = 'default'`, always distinct from `RootOf<typeof Machine>` so an unmounted `Machine.place(Menu)` can never be silently discharged) and discharges only that token from `Roots`. When nesting two `Ui.local` mounts of the same machine where the inner view reads the outer placement, pass an explicit literal or unique-symbol `id` (`Ui.local(Menu, { id: 'outer' }, ...)` / `Ui.local(Menu, { id: 'inner' }, ...)`) for distinct compile-time tokens (**probed** in `.rrevision3/probe-local.ts`, which also proved higher-rank callback polymorphism fails inference in TypeScript by widening `OuterRoots` to `RootToken`). At plan/runtime, `View.plan` unconditionally gives every `Local` node a fresh `Symbol('local')` `RootRef` and refuses any escaped local reference outside its defining subtree.
- **Identity.** One root per mounted instance of the `Local` node: its position in the template, and the keys of the rows it sits under. Reordering a keyed list moves the instance and keeps its root. Removing the row, or leaving the case of a match it sits in, ends it.
- **Reading.** A binding may read a view-local root and the application's model in one expression (using root-tagged paths, row 166). A transition of the application may not read a view-local root. When the application needs a fact from one, the fact is an input of an intent, evaluated when the event arrives: `send.Choose({ id: open.state.highlighted })`.
- **Writing.** Its own transitions, through its own `send`. A commit to a view-local root is a commit like any other: a step, a change, the bindings that read it. It has its own revision and is not part of the application's sequence.
- **Out of the Schema, and still inspectable.** It adds no field to the application's Schema and no entry to its journal, because it lives in a table the runtime keeps beside the model, keyed by identity. The tools list it under the view that mounted it, with its machine, state and transitions, and its commits appear in the inspection stream marked with its root (see [devtools](./metakit-ui-devtools-DESIGN.md)).
- **On the server, on resume, and during exit animations (row 173).** On SSR, a view-local root renders at its `start` and its `runs` effects **never execute during SSR**. It is not in the **envelope** (the serialized state JSON a server sends in the page for resume). With no script it does not exist: the widget lowers to an element that works alone (`<details>`), or the build lists it as script only. When a row or subtree unmounts with an exit animation, the view-local root detaches immediately on logical unmount (stopping its `runs` and making its controls inert) while the exiting DOM clone freezes its last painted values until the animation finishes.

## A list that declares its window

Decision row 149 says a large list declares its window. The detail, in one idea: **the window is a machine, and where it is placed decides who can see it.**

*proposed*:

```ts
Ui.each(open.children.lines, row => LineView(row), { window: Ui.window({ rowSize: 44, overscan: 8 }) })
```

`Ui.window` is a small machine whose state is the first visible position and how many are visible, with one transition, `Moved`. The host sends `Moved` when scrolling crosses a row's edge, at most once a frame. The list mounts instances only for positions in the window plus the **overscan** (extra rows mounted just outside the viewport to keep scrolling smooth), and gives the host the total size so the scrollbar is right.

- **By default the window is a view-local root.** The application never sees it, and it costs the application's journal nothing.
- **When the window decides what is fetched, place the same machine in the application's model** and hand its placement to the list: `{ window: open.children.window }`. Now the **demand** (the derived set of active server reads and effects) reads the window, and a server query takes its range. Nothing else changes.

Reading rows by position needs the keyed table to find the row at an index without walking. **Built**: MetaKit's keyed table (`keyedTable.ts`) keeps a size per subtree and has `entryAt` and `rankOf`, so a window of *k* rows from position *i* costs a logarithm and *k*. A window over a kept, filtered or sorted collection needs the same of that collection, which is on W12 item 24.

Rows of unequal size, a sticky header and scrolling to a key are the host's, and are not in the first **slice** (the initial shopping-cart vertical slice).

## Memory for each mounted row

A mounted row holds: its markup; one array of hole references; one entry in the list's table from key to instance; and one view-local root for each `Local` node in the row template, if any. No binding object, no subscription, no closure per row. Rows outside the window hold nothing.

The number is unmeasured. Gate G15 (the memory and cost benchmark gate on [the change page](./metakit-ui-change-DESIGN.md)) records bytes per mounted row on the 1,000-row cart, beside Solid's.

## When the screen is written

Each root commits atomically, advancing its slot in the runtime's current multi-root snapshot tuple and marking affected holes without writing the DOM yet (decision row 170). Marked holes are evaluated against that one consistent snapshot tuple and written once, in a microtask after the task that committed. So several commits in one task (a socket delivering ten messages, or a server installation beside a click) give one write per hole, with the last consistent snapshot, and a test that awaits a microtask sees a settled screen. This is how "one paint shows one commit" holds across multiple roots without a frame of delay on a press.

## Focus

Focus is host state (main design, section 1). Four things about it need a rule, and each is one already in the design.

- **Moving focus after a change** is a binding whose target is the host's focus: `Ui.focusWhen(condition, ref)`, where `ref` is a value made by `Ui.ref()` and attached to a term. When the condition becomes true in a live commit, the host focuses that term. It fires on the change and not on the value, so a replay, a resume and time travel do not move focus. Opening a dialog focuses its first field this way.
- **Keeping focus when a list reorders.** A keyed row's instance is moved, not made again, so the focused element is the same element.
- **Roving focus, a focus trap, a list box's active option** are view-local roots: a machine holds which item is active, and the `Focusable` capability's `tabStop` property is an expression over it.
- **With no script**, focus after a post is the browser's. The server marks the first field in error with `autofocus`.

## Animation

A running animation is host state. What a view declares is data on a term, each naming the theme's motion tokens (`docs/agents/styling.md`), which already go to zero under reduced motion.

- **A property that animates when it changes**: the property is a binding, and the term says the property transitions. On the DOM this is a CSS transition; the runtime writes the new value once.
- **Enter and exit.** A term may name an enter and an exit. Exit is the one case that needs the host to hold something the model no longer has: the instance of a removed row is kept, inert, with its last values and no intents, until its exit ends.
- **A keyed row that moves** may animate from its old place to its new one. The host measures and animates; the model commits once.
- **A gesture** (a drag, a spring) runs in the host and ends in one intent.

No animation commits per frame. In the first slice only the first of these is built, as a pass-through to CSS.

## Forms

The main design says a form is an intent's input, laid out. What that leaves open is where a half-typed value lives, where errors come from, and what the page looks like after a refused post with no script.

### Where the draft lives

By default, in the host. The inputs hold their own text as a caret holds its position, nothing commits per keystroke, and the values are read into the intent's input when the form is submitted. That is exactly what a form does with no script, so the scripted and the posted form are one path.

When a view **reads** a field's draft (`f.qty.value`, for a live preview or a field that depends on another), that field becomes part of a **draft root**: a view-local root whose machine is derived from the intent's input Schema, with each field possibly absent and one transition per field. Nothing is declared. The plan sees the read and makes the root; a form no view reads into has none. (**Probed**: a form's handles are typed from the input, one per field, and a handle for a field the input lacks is a type error.)

### Where errors come from (decision rows 164, 180, 188)

Three sources, and one wire-safe way of showing them: **`Transition.refusal` (`PublicRefusal`, strict zero-oracle built in `604e5ceb4`, `5d7930789`)** — never raw `Transition.explain`, which belongs only to devtools and carries internal state readings that must not cross HTTP.

1. **The input Schema's checks**, per field. W12 item 28's Schema-check table already gives each of Effect's checks as a term or a named refusal. A check on `qty` that fails is an `InputIssue` at `qty`.
2. **The transition's guard (strict zero-oracle, row 180).** `Transition.refusal` projects failing guard conjuncts into wire-safe issues: an unlabeled `InputIssue` is emitted onto `fields` **only** when a failing conjunct reads `input` paths exclusively. Any conjunct that reads `state` or `supplied` (alone or mixed with `input`, such as `Ord.lte(input.qty, state.stock)` or `Eq.is(input.email, state.adminEmail)`) emits **nothing** unless the author explicitly attached `Transition.label(expr, 'Not enough stock')` (**built** 2026-12-06), which emits the label onto `form.errors` (and onto `f.<field>.errors` for that conjunct's `input` fields), never exposing internal state names or values or creating an accidental state-oracle. `Compile` and `Plan.emit` preserve `Transition.label` strings in emitted form-refusal metadata (outside executable content hashes, row 184) so cold emitted pages show the exact same labeled guard errors.
3. **The authority's refusal**, when the intent goes to a server. The server returns the exact same `PublicRefusal`, and the form maps it the same way.

`f.qty.errors` is an expression of `InputIssue`s for `qty`, and `form.errors` is an expression of form-level public labels. A field message comes from Effect Schema's own annotation (decision row 128) or from `Transition.label(...)`.

When errors show is a property of the field: after it loses focus, or after a submit. That is host state for an uncontrolled field and a field of the draft root for a controlled one.

### Submitting and filling non-control fields (decision rows 166, 173, 181, 190)

`Ui.form(intent, (f, form) => ...)` keeps input field handles strictly on `f` and form-level controls on `form`, preventing collisions with any input field named `submit`, `pending`, `errors`, or `fill`. Reusable form helpers accept `intent: Ui.FormIntent<Roots, InputSchema>` (any `'client'` transition sender whose input Schema is `InputSchema`, such as both `empty.send.AddLine` and `open.send.AddLine`, row 190):

- `form.submit` is a control whose intent is the form's. It is disabled when the guard is known false from what is typed so far (`Machine.intent(…).can(partial)`, **built**).
- `form.pending` is an `Expr<boolean>` that is true while an intent whose authority is a server is in the pending list; a second press sends the same retry id.
- `form.fill(f.field, expr)` explicitly supplies a required **`input`** field that has no visible control (such as `form.fill(f.requestId, Fresh.id())` or `form.fill(f.category, open.state.category)`). `Fresh.id()` is a dispatch/render-time expression filling an untrusted **`input`** field — never a trusted `supplied` field, which is forbidden on the wire by row 164 (decision row 181). Every required field of the intent's input Schema must have either a control (`f.x.field(...)`) or a `form.fill(f.x, ...)`; omitting one throws where the view is built (gate G33).

### With no script

A posted form is decoded by `Machine.messages` (**built** 2026-12-06, W12 item 52(a) & rows 164, 180, 188 — client-callable arms only, excluding `.answers(...)` and `.internal()` arms and forbidding any `supplied` field on the wire) and stepped through `Machine.dispatchClient(machine, state, message, { supplied })` (**built** in `604e5ceb4`; `'internal'` origin and `Compile.machineClient` wire security owed per row 188). For a matched route branch's search transition (`catalog.send.SetSearch`, row 177), `Ui.form` lowers to `<form method="get">`. Fields supplied via `form.fill` render as `<input type="hidden">` (`Fresh.id()` renders one fresh unique value per form render so a double-submit retries with the same id). If a post is refused, the server computes `Transition.refusal` (`PublicRefusal`, never `Transition.explain`) and renders the same page with the form's draft root installed from the post: the values the user typed, each field's `InputIssue`s beside its field, form-level public labels on `form.errors`, and `autofocus` on the first field in error. The HTML constraints (`required`, `min`, `max`, `pattern`, `maxlength`) are printed from the checks that have one; a check with no HTML form is checked by the server only.

**Gate G33, a form is its intent** (new). On the cart's `AddLine` form: an input the Schema refuses and one the guard refuses each show an error beside the right field (through wire-safe `Transition.refusal`, leaking zero internal state), with script and with script disabled, from one view and no code written for either case; a required field with no control or `form.fill` is refused where the view is built; a submit while the intent is pending sends the same id.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| `Machine.place` and `Machine.Placed`; an intent as a value with reads | W12 items 39(a), (b), 49(a) |
| An event's payload as an environment | W12 item 49(b) |
| An intent's input as typed handles with its checks | W12 items 49(c), 28 |
| A content hash for a capability and a view node | W12 item 49(d) |
| Formatting operations | W12 item 49(e) |
| An explanation of a guard by part, with places; a label on a part | W12 item 50(a) |
| A keyed list held as an array where its bound is small | W12 items 13, 42 |
| The fixture of many machines that gate G32 measures | W12 item 39(f) |
| A row by position in a kept collection | W12 item 24 |

## What would prove it

- **G11, authoring, and G18, no cast.** The counter and the cart compile as written, with no annotation but a view function's parameter.
- **G32, types stay flat.** Above.
- **G21, two vocabularies.** One cart row view, on the DOM and as a terminal text plan, with the same Messages.
- **G28, small by a function.** The emitted counter and cart, whole, in Brotli, with every module named, against Solid and Marko 6, with the budget table above as the bar for each.
- **G31, a view-local root.** A menu has named states, appears in the tools, adds no field and no journal entry, survives a reorder of its row and is gone when its row is.
- **G33, a form is its intent.** Above.

## What is not known

- Whether the real `Ui`, with twenty capabilities and capability-scoped event tokens, keeps the instantiation count the probe's six builders gave (measured by G32).
- Whether check time stays linear when machines are in separate modules. The one-file fixture did not.
- The size of the view's full first-press closure on a real emitted page, and whether static whole-page `KeyedTable` elimination on small bounded pages meets G28 against Marko 6 (row 183).
- Cold-resume latency of `JSON.parse(envelope)` + index build + 20-chunk fold on 1,000 rows at 4× CPU slowdown (measured inside G7 before Cut C).
- Whether a draft root made from a read is clear to an author, or surprising. It is one idea in place of a flag; a build will show which it feels like.
