# The successor: a design sketch

**Status:** a sketch, written 2026-12-04 by a delegated session for the maintainer. It gathers what the project has already said about stage 2 into one place and takes positions. It is not the plan. The plan is `docs/design/successor-PLAN.md`, which does not exist yet and is step 1 of [workstream W7](./metakit/workstreams/W7.md). Nothing here was compiled, run or measured for this page. Every code block is proposed API that does not exist.

**Coordinator's note, same day.** Reviewed and committed as written. Since it was drafted: row 28 was decided in part (overlapping writes fail where the transition is built, as this sketch proposes; its sequencing form is recorded there as a proposal); row 140 changed a definition's content hash to a hash per node (W12 item 38), which is what "a definition named by its content" below will mean; an audit found that every W12 item this sketch lists as planned has no code yet; and the seven things it found missing from the plan are W12 item 39. Its answers to rows 14, 17, 35, 36 and 39 are recorded in those rows as proposed, not decided.

**How to read the claims.** Each claim about the state of things carries one of four words. **Built** means the code is in the repository and I saw it or a document cites it. **Measured** means a number with a source. **Designed** means written down and not built. **Hoped** means it follows from the design if the design works, and nothing shows it yet.

The reasons for the direction are in [`docs/direction.md`](../direction.md) and are not repeated here.

## The problem, and the idea in one page

You write a user interface as state, things that change the state, and a picture of the state. In most frameworks the things that change the state are functions. A function can only be run, so the framework learns what a click changed by running code afterwards: it calls the view again and compares the result, or it tracks which values were read while the view ran. Either way it finds out late, in the browser, on every update.

Four costs follow from finding out late:

- A page drawn on the server is drawn again in the browser before a click can be answered, because nothing else says what the click will touch.
- A total over 100,000 rows is added up again when one row changes, because nothing says how the change relates to the total.
- The server cannot tell which data a screen needs without drawing the screen.
- Nobody can check that a change keeps a rule (stock never below zero) except by testing many inputs.

The idea: **write the state change as data, not as a function.** A state change says three things in a form a program can read: the condition under which it is allowed, the fields it writes and the value each gets, and the records it sends out for the outside world to act on. The values and the condition are small typed formulas over the state's fields.

Write everything else that depends on state the same way. A value worked out from state (a line total, "is the cart empty") is a formula. The picture is a tree of markup whose changing parts are each a formula. The data a screen needs is a list of queries whose parameters are formulas.

Now a program made of these four things can be read before it runs:

| A program is made of | Written as | So this is known before anything runs |
|---|---|---|
| State | A schema: the fields and their types | Which states are valid |
| Changes | Condition, writes, sent records | What each change reads and writes |
| Worked-out values | Formulas over fields | Which changes can affect each one, and how |
| The picture | Markup with a formula in each changing place | Which places each change can reach |

One consequence explains the rest. **A change is routed, not discovered.** When a change writes the quantity of one row, a lookup built once says which formulas read that field, and which places on screen show those formulas. Only those are touched. The same lookup, read on the server, says which fields a page must carry so a click can be answered without drawing the page again. Read by a prover, the change and a rule give a proof or the input that breaks the rule. Read against a query, the change says which server reads to send back with the answer.

That is the whole design. The rest of this page is its parts, what they are called, and what is against it.

## The pieces, and one cut that differs from the issue

Issue `#612` names five pieces: Block, Machine, Surface, Layer and commit. Its own comments of 2026-11-28 ask for fewer ("derive the Block abstraction… rather than making every component an application"). This sketch goes one step further than those comments, and the difference should be argued about, so it is stated first.

**Position: there is no Block type. The unit an author writes and reuses is a MetaKit `Machine`, which is built.** A `Machine` in `@doeixd/metakit/machine` is a state schema, an optional start value and a record of named transitions (**built**: `Machine.make`, `examples/metakit/src/dialog`). A transition is MetaKit's word for the state change described above: a guard (the condition), writes and emitted records. That is everything `#612` asks of a Block. `packages/successor/src/block.ts` shows it: `Block.make(id, machine)` adds a name to a machine and nothing else (**built**, 136 lines, half of them keyed routing that `Machine.each` now does).

Placing a machine inside a larger one is also built: `Machine.lift` moves a child's transitions under a field of the parent, `Machine.each` moves them over each element of a keyed list, and `Machine.compose` joins several. So "many Blocks, one Machine" is "many machines lifted into one", with no second concept. The word Block can stay in prose for "a machine meant to be placed". It should not be a type.

The pieces, then:

| Piece | What it is | State |
|---|---|---|
| **Machine** | State schema, start, named transitions. The unit of authorship and reuse | Built in MetaKit |
| **Derived value** | A formula (a MetaKit expression) over state, named with a `const` | Built |
| **View** | A tree of markup terms; each changing part holds an expression | Designed here |
| **Intent** | A transition with its input filled by expressions; what a control sends | Partly built |
| **Surface** | The reads and intents a view (or agent, or test) is allowed. No markup | Built on Foldkit |
| **Binding** | One changing place in a mounted view: an expression and a target | Built, small |
| **Commit** | One atomic change everyone sees: a version and the paths that changed | Built, partial |
| **Program** | A machine, a view and the Effect Layers that run them | Designed here |

Four of these need a sentence more.

**A view is data, built once.** A view is not a function called on every update. The function that builds it runs once, with symbolic stand-ins for the state's fields, and returns a tree. Where a formula is passed (`h.span(state.count)`), that place is a binding. A branch on state is a term (`h.when`, `h.match` over named states), and a list is a term (`h.each`). This is what makes the lookup static. It is how MetaKit's transition builders already work (`({ state, input }) => [...]` runs once).

**A component is a plain function.** A reusable piece of view is a TypeScript function that takes expressions and intents and returns view terms. It owns no state and registers nothing. `#612`'s comment says the same: "a reusable Slider can… accept a readable expression and an admissible typed change intent, without declaring a Block at all." A piece that needs its own state is a machine plus such a function, placed with `Machine.lift` and moved with the same path substitution (`View.at`).

**A Surface is inferred, and declared only where a boundary is wanted.** Every view already has a Surface: the set of expressions it reads and intents it can send. The runtime computes it. You write one by hand (`Surface.make({ reads, intents })`) when something other than your own view will use it: another renderer, an agent, an authorization check, a test. This follows the blog post and Foldkit Plus's built `foldkit-surface` (reads and permitted Messages), not `packages/successor/src/surface.ts`, where a Surface is a list of slots.

**Layer is Effect's Layer, unchanged.** It supplies whatever runs effects: the DOM host, handlers for emitted records, the journal, the transport. No concept of ours is added.

What this cut breaks: `packages/successor`'s `Block` and `Surface` modules are replaced (about 360 private lines; the event-sourced machine and journals stay). `Machine.make` gains a builder form (below), which is additive. `Machine.intent` is reshaped. Nothing published depends on any of it.

## The smallest application as it should read

**Proposed API. None of it exists. It was not compiled.** The package name `metakit-ui` is a placeholder; the name is an open question in `docs/direction.md`.

A counter:

```ts
import { Schema } from 'effect'
import { Machine, Num, set } from '@doeixd/metakit'
import { Dom, h } from 'metakit-ui/dom'

const Counter = Machine.make({
  state: Schema.Struct({ count: Schema.Int }),
  start: { count: 0 },
  transitions: ({ state }) => ({
    Increment: { apply: set(state.count, Num.add(state.count, 1)) },
    Decrement: { apply: set(state.count, Num.sub(state.count, 1)) },
  }),
})

const { state, Increment, Decrement } = Counter

const view = h.div([
  h.button({ onClick: Decrement }, '−'),
  h.span(state.count),
  h.button({ onClick: Increment }, '+'),
])

Dom.mount(Counter, view, document.body)
```

What each part is for:

- `Machine.make` takes the state schema once. The `transitions` builder receives `state`, a typed handle whose members are the schema's fields, so no transition repeats the schema.
- Each key of the returned record names a transition, once, where it is defined. Everywhere else it is the value (`Increment`), never the string.
- `Counter` exposes `state` and each transition as members, so a view needs no second call to get a field handle.
- `h.span(state.count)` passes a field, so that text is a binding. `'−'` is a string, so it is static and costs nothing after the first draw.
- `onClick: Decrement` passes the transition itself. A transition with no input is already an intent.
- `Dom.mount` is the short form of running the program as an Effect with the DOM Layer provided.

What happens: the page shows `− 0 +`. A press on `+` writes `count`, and one text node changes. No view function runs, because there is none.

One step up, a keyed list with a derived total:

```ts
import { Schema } from 'effect'
import { Arr, Expr, Machine, Num, Ord, patch, remove } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { Dom, h } from 'metakit-ui/dom'

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  stock: Schema.Int,
})
const Lines = Arr.keyed(Line, line => line.id)

const Cart = Machine.make({
  state: Schema.Struct({ lines: Lines }),
  start: { lines: Keyed.empty(Lines) }, // row 143: a keyed list is held as a `Keyed` value; readers still see a list (built, W12 item 42)
  transitions: ({ state, on }) => ({
    Add: on(state.lines.key, ({ row }) => ({
      when: Ord.lt(row.qty, row.stock),
      apply: patch(state.lines, row, { qty: Num.add(row.qty, 1) }),
    })),
    Remove: on(state.lines.key, ({ row }) => ({ apply: remove(state.lines, row) })),
  }),
})

const { state, Add, Remove } = Cart
const lineTotal = Expr.over(Line, line => Num.mul(line.price, line.qty))
const total = Arr.sum(state.lines, lineTotal)

const view = h.section([
  h.ul(h.each(state.lines, line =>
    h.li([
      h.span(line.name),
      h.span(line.qty),
      h.button({ onClick: Add.for(line), disabled: Add.for(line).cannot }, '+'),
      h.span(lineTotal(line)),
      h.button({ onClick: Remove.for(line) }, 'Remove'),
    ]),
  )),
  h.p(['Total ', h.text(total)]),
])

Dom.mount(Cart, view, document.body)
```

What each new part is for:

- `Arr.keyed(Line, line => line.id)` says the list has one element per `id`. The key is a field selector, not the string `'id'`.
- `on(input, build)` gives a transition an input. An input is usually a schema. Here it is `state.lines.key`, a key of that list, so the builder also receives `row`: the element the key names, with typed fields. A missing row is a refusal, never a write to another row.
- `when:` is the guard. It is the same expression the button uses to disable itself and the server uses to refuse.
- `lineTotal` is a formula over one `Line`. It is used twice: per row in the view, and inside the sum. It is one definition, so the two cannot disagree.
- `total` is a plain `const`. Its name is the variable. Its identity is its content.
- `h.each(state.lines, line => …)` runs its builder once, with `line` standing for any element. The result is a row template.
- `Add.for(line)` fills the transition's input from the row: an intent. `.cannot` is the negated guard with that input filled in, as an expression.

What happens when `+` is pressed on one row among 1,000: the row's quantity text changes, its line total changes, `total` changes by one price, and the button disables itself if the row reached its stock. No other row is read.

### What must change in MetaKit for this to be real

Today's authoring (**built**, `examples/metakit/src/cart/index.ts`) is heavier in exact, listable ways:

1. **Every transition restates the schema.** `Transition.make({ state: CartState, input, when: ({ state }) => …, apply: ({ state, input }) => […] })`, four times in the cart example. Needed: the `transitions` builder on `Machine.make`. The phases API already does this (`from(phase.Closed).to(…, ({ state }) => […])`), so the builder is that idea without phases.
2. **A field handle is a separate call.** `const $cart = Path.from(CartState)`. Needed: `machine.state`, and each transition as a member.
3. **An intent cannot take expressions.** `Machine.intent(arm)` (**built**, `can.ts`) gives `message(input)` over plain values and `can(partial)` as a function that returns a verdict. A view needs the input as expressions over its own fields and the guard as an expression it can bind. Needed: `transition.for(…)` / `transition.with({ … })` returning a value with reads. This is in no W12 item I read.
4. **A keyed row is addressed by a loose key.** `Transition.patch(state.items, input.id, () => ({ qty: input.qty }))`. Needed: an input schema that is a key of a declared keyed list, giving `row` (W12 item 30 plans the keyed list; the `row` handle is not in it).
5. **Tags are written as text.** `Eq.is(state.checkout.step, 'idle')` breaks the plan's rule 22. W12 item 32 fixes it.
6. **A formula over a row is declared apart from the list.** `Aggregates.sum(CartItem, $ => …)` and `Arr.sum` are two entries for one fold. Needed: one, with the kept form chosen by the runtime (W12 items 1 and 24, row 26).
7. **Imports.** The cart example imports from four MetaKit entries. The counter above needs one. The entries stay (they are how a page ships only what it uses); the root re-exports the dozen names a small program needs, checked by the byte budget.

None of this changes what a transition means. It is all in the constructors, which the plan's admission rule already keeps separate from the nodes they build.

## What happens on a state change, end to end

The press on `+` for row B, in order. Each step says what exists.

1. **The event becomes a Message.** One listener on the root finds the pressed element's binding, which names the intent and the row's key and incarnation. An incarnation is a counter that changes when a key is removed and added again, so a late event cannot hit a new row with an old key. **Built** for keyed targets in `packages/successor` (`StaleTarget`); the delegated listener is **built** on Foldkit in `packages/ssr/src/binder.ts`.
2. **Admission.** The input is decoded against its schema. The guard is evaluated against the current state. A refusal is a typed value with its reason and nothing is published. **Built**: `evaluateStep`.
3. **The step.** The writes are computed against the state before the step, all at once. The result is a new state value that shares every untouched part with the old one. **Built**. Not built: a step whose cost does not grow with the list (see "What is against the design").
4. **The delta.** The step reports which paths actually changed: a field, a list's membership, one field of one keyed row. A write that sets a value to what it was reports nothing. **Built**: `Machine.stepObserved`.
5. **The commit.** The new state and its version are published together with the delta and the emitted records. Observers never see half of it. **Built** for the event-sourced machine with journals (`packages/successor/src/eventSourced.ts`); **designed** as the general protocol (`#612` §5).
6. **Selecting the derived values.** A path index built once per program maps the changed paths to the expressions that read them. **Built**: the trie in `@doeixd/metakit/graph`. Only expressions with something watching them (a mounted binding, a guard shown on screen, a query parameter) are kept at all; the rest are computed when first asked for.
7. **Updating each one.** For this transition and this derived value there is a **change plan**: an answer worked out ahead of time, one of *unaffected*, *preserved* (the write provably leaves it equal), *delta* (a cheaper update from the old value), or *recompute*. `total` gets a delta: add `price × 1`. Row B's `lineTotal` is recomputed, which is one multiplication. **Built**: O(1) sum and count deltas (`@doeixd/metakit/aggregates`). **Designed**: the change plan (W12 items 3 and 21). Where no plan exists the value is recomputed and compared with the old one.
8. **Stopping.** A derived value whose result did not change stops there. Nothing that reads only it is visited.
9. **The bindings.** Each changed value maps to its mounted targets. A target is one text node, one attribute or property, or one keyed range. **Built** in miniature: `packages/successor/src/surface.ts` holds five slot kinds and reports which were evaluated and which patched.
10. **The patch.** Structure first (rows inserted, removed, moved), then leaves, each once. All values in one paint come from one version.
11. **After the commit.** Emitted records go to their handlers, which Layers supply. A handler's result comes back as a new Message. The step never ran an effect and never started a fiber.

**The claim, as a count** (`#612` §10): among 1,000 rows, this press costs one step, one row read, three or four expression evaluations, and three or four DOM writes. Zero for the other 999 rows. Zero view calls. **Hoped**; `packages/successor`'s Todo fixture asserts the binding half of it for five slot kinds.

### A server read

A view reads rows the server holds by naming a query: `h.each(Products.matching(state.filters), …)`. A query's parameters are expressions over state, so:

- **Which queries a screen needs is itself a derived value** of the state and the route. It is computed without drawing anything. **Designed** (`#679`); the piece that orders them is **built** (`Graph.readiness` says which reads are ready and what each waiting one lacks).
- Ready reads run together in one batched request. **Built** on Foldkit (`packages/remote`: 556 rows in one POST, **measured**, source `docs/direction.md`).
- The answer arrives as row changes: per key, the row before and the row after. Row changes are a commit too, with a version. They flow through the same steps 6 to 10. A filtered or sorted list in the view is kept from those changes, one row re-tested, not the list rebuilt. **Built** for Remote's lists by hand-written keepers; **designed** in general (W12 item 24).

Rows the server owns are not copied into machine state. They are a second root that expressions can read, with their own revision. One paint still shows one version of both.

### A mutation

An intent whose authority is the server (`Dispatch` policy, `#636`) does three things:

1. **Predicts.** The same transition runs locally over a copy: the base plus the ordered list of pending intents. Emitted records are not delivered. The prediction and the real change are one definition, so they cannot drift. **Built** on Foldkit as derived optimistic layers (`packages/remote/src/replay.ts`); the "one transition is both" form is **designed**.
2. **Sends** the Message with an id that survives a retry.
3. **Receives** the disposition and, in the same response, the fields of every declared read the write reached. **Built** and **measured** on Foldkit (posting went from 2 requests to 1). What is new: the server decides which reads to carry *before* it writes, from the transition's footprint against each query's dependencies (`reaches`, **built** with one caller; W12 item 3).

A rejected intent is dropped from the pending list and the visible state is refolded. Nothing is undone.

### A page that resumes

The server runs the same program to produce HTML. Then it computes, without drawing again:

- **the reachable Messages**: those the page's controls can send, plus those their emitted records can cause;
- **the slice**: the fields those transitions' guards and writes read, plus the fields read by any binding they can change;
- **the kept state**: for each maintained value, its value and helper state, or a mark that it is rebuilt on first use.

The page carries the slice, the machine's content hash, and anchors in the HTML for the bindings that can change. It does not carry the product description that nothing can change. **Built** on Foldkit, opt-in: `packages/ssr`'s binder, live set and static pruning. **Designed**: the reachable set and slice in MetaKit (W12 item 14).

On the first press a listener of about a kilobyte reads the anchor and loads one small chunk: that Message's step as a plain function, with its input check written as plain tests (row 37). It loads no schema library and no interpreter. The chunk writes the affected anchors. If the page's hash differs from the build's, the page takes over in full instead. **Designed**; the first attempt **measured** 54.6 kB against a 20 kB bar and 1.4 to 1.5 s of blocking against 200 ms.

## Routing, declared data and the server

**Position: the route is a field of the state, and a navigation is a transition.** The URL is the printed form of that field. A parser and a printer that agree (`parse(print(r)) = r`) are **built** as a small language (`examples/metakit/src/routes`, W5 step 2), and W12 item 36 makes the agreement a checked claim. Layouts are `h.match` over the route. A route guard is a transition guard, so the prover, the server and the link's disabled state read one rule.

**Position: no loaders.** `docs/direction.md` records the decision and it stands here: a route that fetched would be a second cache. A screen's data is the queries its active views name. Because the active views are a function of the route field, "what does `/cart` need" is answered by evaluating the demand for a state whose route is `/cart`. The same evaluation serves preload on link intent, the server's read, and the resume plan. `#679` proposes a separate authored resource graph; this sketch declines it as a second way to say what a query's parameters already say. What would change that: a dependency between reads that cannot be written as "this query's parameter reads that query's result".

**The server** handles a request in a fixed order: decode the URL into a start state; check who is asking; evaluate the demand; run ready reads in parallel and dependent reads as their inputs arrive; render once; write the envelope. Rendering once and never re-parsing its own output is what an own runtime adds over today's three renders (**hoped**; the three renders are **built** fact, forced by upstream).

**Without script.** Every intent in a view has a form it takes with no script: a `<form>` posting the Message for a transition, a link for a navigation. The server runs the same step and renders the next page. This is **built** on Foldkit with end-to-end tests (`docs/progressive-enhancement.md`). In the successor it is the default output of `h.button({ onClick: intent })` and is in the first slice. An intent whose input only a script can supply (a drag position) says so, and the view must give it a fallback or mark it script-only, which the build reports.

**Streaming.** The view is written to a sink that accepts pieces, from the first version, so streaming is never a rewrite. Beyond that it is not in the first slice. The old decision's two conditions stand as written in `docs/direction.md`:

1. A page that declares a no-script fallback arrives complete and in order.
2. Nothing is built on the claim until a page with a slow read below its first screen has been measured.

The case for reopening is sound on paper: a region waiting for data is a binding target filled later, in any order, with no second render. It is **hoped**, with no measurement.

## Rendering on more than one target

The design on record is `#637` and it holds. In short: a view is written against a vocabulary, which is a typed set of tags. A host is one Effect service that implements a vocabulary. A lowering is a pure function from one vocabulary to another, and it carries each binding through, so one changed field still patches one target after two translations.

Three positions:

- **The first slice has one vocabulary (HTML) and two hosts (DOM and headless).** The headless host is the test runner and proves the core imports no DOM. The semantic vocabulary and lowerings come after the slice, in `#637`'s order.
- **One service per vocabulary, not per slot kind.** `packages/successor/src/surface.ts` has five services (`Text`, `Checkbox`, …). That made a missing ability a compile error, which is the property to keep. Tags carrying their requirements in the view's type keep it with one host contract, as Effect UI's single `Host` interface shows is workable.
- **The four meanings of "capability" get four names before any of this is built** (`docs/direction.md`). Proposed: *ability* for what a tag or host can do; *code declaration* for `#378`; *child helper* for `#495`; *tool* for an agent-exposed Message.

An agent, a command line and a test are targets too. They consume a Surface directly and need no vocabulary.

## Sync, offline, branches and undo

One mechanism covers all four: **the visible state is a base plus an ordered list of pending intents, folded by the reference step with emitted records held back.**

- **Optimistic update:** one pending intent. Acknowledged, it leaves the list once the base includes its result.
- **Offline:** the list is stored. On reconnect each intent is sent again under its original id.
- **Branch:** a base checkpoint and a list of its own. State values are immutable and share structure, so a branch costs nothing until it writes. Promoting a branch submits its intents to the current authority. It never overwrites.
- **Undo:** dropping a pending intent is always safe. Undoing a committed change is a new transition. Where one operation is claimed to undo another (W12 item 36's retraction claim), the undo can be derived; otherwise you write it. An effect that left the process is never undone by restoring state.

**Built** on Foldkit: the outbox, replicated documents, typed refusals, layers that rebase, held to eight temporal laws over 42 cases. **Built** in `packages/successor`: journals, replay, atomic commits across streams. **Not built**: forking, branches, general undo.

Which intents may be applied offline without asking a server is row 39, answered below.

## What the successor needs from MetaKit

Against [W12](./metakit/workstreams/W12.md)'s items and the decision rows. "Runtime's" means stage 2 builds it and MetaKit only has to not prevent it.

| Need | Where | State |
|---|---|---|
| A step that reports what it changed | `Machine.stepObserved` | Built |
| A path index from writes to readers | `@doeixd/metakit/graph` | Built |
| Machines lifted under a field and over a keyed list | `Machine.lift`, `each`, `compose` | Built |
| Named states (phases) with typed edges | `Machine.phases`; W5 step 5 | Built in part |
| A start state | Row 38 | Built |
| O(1) sum and count from a change | `/aggregates`; item 1 | Built, not general |
| Guard as a verdict over partial values | `Machine.can`, `affordances` | Built |
| Which reads are ready | `Graph.readiness` | Built |
| A definition named by its content | `definitionHash.ts`; W4 | In progress |
| Reads as exact, must, may, unknown | Item 2 | Planned |
| Change plans: preserved, delta, recompute | Items 3, 21; rows 74 to 77 | Planned |
| The maintenance law in three clauses | Item 1; row 135 | Planned |
| Kept collections: filter, group, order, first k | Item 24; rows 90 to 94 | Planned |
| Writes that overlap, and a sequencing form | Item 4; row 28 | Planned, row open |
| A transition typed by the phase it leaves and enters | Item 5 | Planned |
| Focus through an optional or keyed path | Item 6 | Planned |
| Shared subterms read once | Item 7; row 42 | Planned |
| A step lowered to a plain function | Item 13; rows 36, 37 | Planned, row open |
| Reachable Messages and the slice | Item 14 | Planned |
| Safe together under an invariant | Item 15; row 39 | Planned, row open |
| Message sequences generated from a machine | Item 16 | Planned |
| Specialising under schema facts, with a receipt | Item 20 | Planned |
| Path substitution with laws, exported | Item 23 | Planned |
| Records, and writes of records | Items 17, 25 | Planned |
| Lists declared keyed | Item 30 | Planned |
| Tags by reference | Item 32 | Planned |
| `parse(print(r)) = r` as a checked claim | Item 36 | Planned |

**Missing from the plan, as far as I read it:**

1. **An intent as a value.** A transition with its input given as expressions over another environment (a row, an event), with reads of its own and its guard as a bindable expression. Item 5 mentions "available intents" per phase; nothing defines the value a view passes. It is a small thing built from item 23's substitution, and the view layer cannot be typed without it.
2. **The builder form of `Machine.make`** and the machine exposing `state` and its transitions (points 1 and 2 of the authoring list). W3 and the ledger's ceremony entry count statements for a language; nothing counts them for a machine.
3. **A keyed input.** A transition input declared as a key of a keyed list, giving a typed `row` and a refusal on absence. Item 30 has the list. Item 6 has the absence question. Neither has the input.
4. **What a step costs on a large keyed list.** A keyed write is a fold over the list (`patchFold`, read from the source, not measured). Then the step is linear in the list and no renderer can fix it. Either MetaKit says a keyed list may be held in an indexed form with the array as its encoded form, or the runtime holds the index and a lowered step uses it. Item 13 is where this would land; it does not mention it.
5. **What an emitted record may be answered by.** Item 14(a) says "the design decides how that is declared". The successor needs it decided: proposed, an emit names the transitions that may receive its outcome, by value.
6. **An event's fields as an environment.** The value a control reads from an event (`event.value`) must be a term, so a cold page can fill an input with no closure. This is the successor's own small language under the plan's rule 8, not MetaKit's, but it needs item 23's exported rewrite.
7. **A type-check budget for an application**, not only for MetaKit's files. `#612`'s first comment reports editor latency on large compositions in the upstream Blocks preview. W3 holds instantiation counts for MetaKit's own entries. Nothing holds twenty lifted machines and a view over them.

## Proposed answers to the open rows

**Row 14. Keep an Effect UI adapter? No.** Close `#644`. An adapter can run a MetaKit transition inside an Effect UI `update`. It cannot give bindings, the slice or resume, because Effect UI's renderer draws a component and compares. So it would carry the correctness half of the bet and none of the speed half, on an upstream with several hundred pull requests a month. The interoperability that matters costs nothing: Effect services, Layers and Schemas are shared as they are. Show the twenty lines (`Machine.step` inside `$.evolve`) in an example, not a package. *Would change it:* a user who asks for it, or Effect UI publishing a hook that patches below the component.

**Row 17. First application: the keyed cart, with one `domains-plus` gate inside it.** The cart is small, its count gate is exact, and its Effect UI and Solid versions can be written idiomatically in a day each. But the repository's own measurement says slow frames were mostly derivation, and a cart with cheap totals cannot test that. So two things. The cart carries a costly derived set (a filtered, a sorted and a grouped collection beside the totals, as W7 step 3 already asks). And the slice replays `domains-plus`'s two slow frames against the successor's derivation engine alone, headless, with no renderer: the Remote reads and derivations of that page, the same Messages, evaluations counted. That is a week, not a port. `domains-plus` whole is the second application. *Would change it:* the replay being impractical because the page's derivations are not expressible (then that is the finding, and it ranks above any cart number).

**Row 28. Overlapping writes: refused where the transition is built, by path; one field is written once.** If two writes of one transition name the same path, or one names a prefix of the other, the constructor throws and the type rejects it on that line. This needs no solver, so it holds in every build. A field that takes different values in different cases is one write whose value is a conditional (`Expr.when`), not two guarded writes. Two keyed writes whose keys might be equal cannot be decided at construction: the step refuses when they collide, and the prover may discharge it. *The sequencing form* is `Transition.sequence(a, b)`, a helper and not a new meaning: it substitutes `a`'s write values into `b`'s reads (the checker's `afterWrites` already does this) and yields one transition of simultaneous writes. It refuses, by name, where `a` holds an opaque write. *Would change it:* a real machine where a conditional value reads worse than two guarded writes; or the line-level type error proving unreachable in TypeScript, in which case the throw at construction alone remains.

**Row 35. What speed is measured on.** Fixtures: the cart at 1,000, 10,000 and 100,000 rows with the costly derived set; a transfer between two rows with a displayed total; a small page (one counter, twenty bindings); a mostly static product page with one control, for resume; the `domains-plus` replay. Baselines: idiomatic Effect UI, idiomatic Solid, a hand-written update, and Marko 6 or Qwik for the resume page.

- *Blocks the slice:* the count gate; equality of every optimised path with the reference on generated Message sequences; the two resume bars; the keyed step reading one row.
- *Recorded, and gates the sentence:* wall-clock time against each baseline. The words "faster than" are not published for a fixture the successor did not win at p50 and p95.
- *Recorded with a ceiling set after the first run:* memory, proof time, bytes, type-check time.

Counts block because they are exact and are the design's own claim. Times are recorded because they depend on machines we do not control. *Would change it:* the count gate passing while wall-clock loses on the costly fixture. Then the bookkeeping costs more than it saves, and that is the result that matters most.

**Row 36. Lowering to plain code is MetaKit's for terms and steps, and the successor's for views.** Turning an expression or a transition into a plain function is one more reader with a target, as SQL is. The reference, the equivalence harness and the refusal rules are MetaKit's, and a lowered step is useful with no user interface (a Worker, a constraint, a test). Turning a view template into DOM operations, and cutting chunks by Message, needs mounts and anchors, which MetaKit does not have. Two representations, each owned once: MetaKit's term (authored, residual and lowered are stages of it), and the successor's binding plan. The runtime interprets both by default; lowering is a build option that must give the same answers or is not used. *Would change it:* the lowered step needing knowledge of the runtime's indexed list form (missing item 4). Then that form must become MetaKit's, or lowering moves.

**Row 39. Merge safety is decided per pair from the invariant; a policy is declared only for what is not proved safe.** MetaKit answers the question (`/pairs`): for two transitions and the invariant, *safe together*, *needs an order* with the state that shows it, or *unknown*. Sync owns what to do with the answer. The default for anything not proved safe is the server's order, which is what Sync does today, so a build with no solver behaves exactly as now. A proof only widens what may be applied offline without asking. An author never writes "these commute"; they write the invariant once and it serves the prover, the form and the merge. A declared policy exists for one case: a pair that needs an order where the author wants a named resolution instead of rejection. *Would change it:* proofs timing out on real machines often enough that authors cannot predict the answer. Then policies are declared per operation and the prover checks them, which is the other option in the row.

## The first vertical slice and its gates

One page, the cart, built in three cuts. Each cut ends with its gates measured. Nothing in a later cut starts before the earlier one's blocking gates are met or recorded as missed with a decision.

**Cut A: the core, headless.** A machine with named states for checkout, the keyed list, the totals and the costly derived set. One Message stays an ordinary TypeScript handler (`Transition.opaque`). The headless host. No DOM.

**Cut B: the DOM host and the measurements.** The HTML vocabulary, bindings, keyed ranges, the four baselines.

**Cut C: the server.** Two routes, a server read, one mutation that returns its affected reads, the form baseline, the envelope and a cold resume.

Not in the slice: streaming, a second vocabulary, sync, branches, a general router, lowering views.

| Gate | Requirement | Kind |
|---|---|---|
| G1 Count | 1,000 rows, one quantity: 1 step, 1 row read, 0 sibling evaluations, 0 view calls | Blocks |
| G2 Preserved | Transfer between two rows: the total is evaluated 0 times | Blocks |
| G3 Reference | Every plan equals the reference on generated sequences, refusals included | Blocks |
| G4 Flat step | Step time at 100,000 rows within 2× of 1,000 rows | Blocks |
| G5 Fallback | The opaque Message gives correct output; its extra evaluations are counted | Blocks |
| G6 Resume bytes | Under 20 kB of script before the first press, on the lowered path | Blocks |
| G7 Resume blocking | Under 200 ms of main-thread blocking at 4× slowdown | Blocks |
| G8 Resume law | Running on from the slice equals running on from the whole state | Blocks |
| G9 No script | Every intent on the page completes with script disabled | Blocks |
| G10 Same on resume | G1 holds on a resumed page as on a fresh mount | Blocks |
| G11 Authoring | The counter compiles as written above: 3 imports, no annotation, no cast | Blocks |
| G12 Times | p50 and p95 update latency against all four baselines, three sizes | Recorded |
| G13 Small page | Fixed cost on the small page against Effect UI and Solid | Recorded |
| G14 Replay | `domains-plus`'s two slow frames: evaluations and time, derivation alone | Recorded |
| G15 Costs | Memory of kept state, proof time, bytes the plans add, type-check time | Recorded |

The thresholds in G4 and G7's slowdown are proposals with nothing behind them but the earlier protocol. The plan should set them after a first run and say so.

Baselines are pinned before code, as W7 step 3 says: the Effect UI commit, the Solid version, the browser, the machine, the build settings, and the raw traces published. The upstream figure of 0.7 to 1.1 ms per update at 1,000 rows is upstream's report and has not been reproduced here.

## What is against the design

**Our own measurements, first.** They were taken on upstream Foldkit and are the only numbers the project has.

- **Drawing was under half of a slow frame** (`#433`, 2026-11-10, **measured**). With drawing removed, two frames kept 59 to 72% and 87 to 101% of their cost. A renderer that patches one node saves the small part. The design's answer is that the grain reaches derived values. That answer is **designed**, and it is the whole bet.
- **A fine-grained runtime was parked** (`#376`) because what remained "was a derivation over Remote reads, which a fine-grained renderer would recompute too".
- **Skipping static regions at hydration moved boot by −7 and +96 ms** (`#432`, **measured**). Not kept.
- **The resume path misses both its bars by a wide margin** (**measured**): 54.6 kB against 20 kB, 1.4 to 1.5 s against 200 ms. Row 37 explains the bytes (the schema library is 24.3 kB alone) and designs a path around it. No lowered step has been built or weighed.
- **Upstream's Blocks preview reported its optimised rendering slower in all eight pairs of its workload**, and editor latency on large compositions (`#612`, first comment). That preview is the closest prior attempt at this shape.

**Where the evidence is thin.**

- Nothing has been measured against Effect UI or Solid. At 1,000 rows upstream reports under a millisecond with `h.lazy`. The room to win there is small, and an index may cost more than a redraw on a small page.
- "The gain grows with the depth of the chain" (`#731`) has no measurement, and row 135 says so. The repository's numbers put the cost in folds over rows.
- For a cheap derived value, finding the plan can cost what evaluating does (row 77).
- Proof cost grows with transitions times derived values. Item 21 bounds it on paper.
- 31 of 39 of `domains-plus`'s Messages could be written as data. The other 8 run with a footprint of "everything" unless the author narrows it, and a narrowed footprint is a promise nothing checks.
- The keyed write is linear in the list today (missing item 4). At 100,000 rows that alone may exceed the frame budget.
- Effect UI has three working hosts. We have a DOM renderer of 66 lines and a design.
- A view built once cannot hold an arbitrary closure. Every escape (`h.opaque`) is a region that redraws. How much of a real view needs one is unknown.
- TypeScript: a view typed by its environment and its required abilities, over lifted machines, may be slow to check. Unmeasured.

**What would show the bet is wrong.**

1. G1 and G2 pass, and G12 loses to Solid on the costly fixture. The counts are right and the bookkeeping eats the gain.
2. G14 shows the `domains-plus` frames are no cheaper under the derivation engine, or cannot be expressed.
3. G6 or G7 is missed with the lowered path built. Then resume at these bars is not reachable this way and the first press goes to the server.
4. More than a small share of a real page's Messages decline to lower or stay opaque.
5. G11 fails: the counter cannot be made to read like the one above without an annotation or a cast.
6. Type-check time on the slice is several times Effect UI's for the same page.

Any one of the first three is a reason to stop and decide, not to tune.

## Where the sources disagree, and which I followed

| Question | The sources | Followed |
|---|---|---|
| Host | `#612` 2026-11-26: Effect UI first. `docs/direction.md`: own runtime | `docs/direction.md` |
| Unit | `#612` body: Block-based runtime. Its 11-28 comment: Block derived | The comment, further |
| Surface | Slots (`successor/surface.ts`); reads and intents (blog, `foldkit-surface`) | Reads and intents |
| Naming a derived value | `#635`: `Derived.make("lineTotal", …)`. W12 item 7: a `const` | A `const` |
| Transition syntax | Fluent `.when().set()` (`#612`, blog). Built: a record and a write list | The built form |
| Typestate syntax | Blog: `Machine.define({ states })`. Built: `Machine.phases` | The built form |
| Loaders | `#679`: loaders stay as sugar. `docs/direction.md`: none | None |
| Resource graph | `#679`: authored. `Graph.readiness` and query parameters: derived | Derived |
| Streaming | `#679`, `#737`: assumed. `docs/direction.md`: two conditions first | The conditions |
| Depth | `#731`: gain grows with depth. Row 135: unsupported | Row 135 |
| First press | `#607`: load the chunk and the runtime. Row 37: a lowered step, no schema | Row 37 |
| Overlapping writes | `#612` §3: fail. 11-28: fail unless ordered or resolved. Row 28: open | Fail by path |
| Renderer services | Built: one per slot kind. `#637`: one per vocabulary | Per vocabulary |
| Shared context | `#612` 08:39: Effect services with observables. 11-28: one model | One model |
| First application | W7: "the keyed cart… or `domains-plus`" | Cart, with a replay |
| Name | Blog and rows 74, 85: "MetaKit UI". `docs/direction.md`: open | Left open |

On shared context: inside one machine a tooltip's active id is a field and any view reads it by path, so no provider protocol is needed. Across machines, or for state a service owns, `#636`'s observation roots apply. This sketch does not design them.

## What I read and did not read

**Read whole:** `docs/direction.md`; `docs/agents/writing-docs.md`; `AGENTS.md`'s "What a delegated judgement aims for"; `W7.md`; `W12.md` items 1 to 32 (items 33 to 36 in their first 600 characters); the plan's §1 and §4; decision rows 14, 17, 28, 35, 36, 37, 39, 74, 85, 90, 94, 95 and 135; issues `#612` (body and every comment), `#608`, `#643`, `#635`, `#607` and `#636`, each with every comment; `docs/blog/2026-11-28-beyond-components.md`; `packages/successor/src/block.ts`, `surface.ts` and `dom.ts`; `examples/metakit/src/dialog/index.ts`; `examples/metakit/src/cart/index.ts`; `packages/metakit/src/can.ts` in its first 100 lines.

**Read in part:** `#637` (acceptance steps and open decisions; the rest through `docs/direction.md`'s account); `#679` (its decision, §2, §4 and §6); `#681` §6 to §8; `#737` §6 to §9; `#731` (the opening of §7 and §8, and §10); `#705` §6 and §9; `#697` §5; `metakit-AIMS.md` (the summary table only); the query-planner post (headings and two sections); the first 28 lines of `packages/ssr`'s `binder.ts`, `liveSet.ts` and `resumable.ts`, of `eventSourced.ts`, `machineEach.ts`, `graph/structure.ts`, `graph/readiness.ts` and `aggregates.ts`; export lists of `machine.ts` and the `transition*.ts` files; rows 13, 16, 26, 38 and 40 in their question and first lines.

**Not read:** Effect UI's source, Solid's, Marko's or Qwik's (every statement about them is from `docs/direction.md`, `#643` or the blog); `packages/surface` beyond its header; the bodies of the `machine*.ts` files, `graph/`, `journal.ts` and `sqlite.ts`; `packages/ssr` beyond the headers; `packages/remote` and `packages/sync` (cited through rows 90 and 94 and `docs/direction.md`); the ledger and the unification LEDGER's missed gates (their numbers are quoted from `docs/direction.md` and row 37); `docs/design/376-433-148-149-renderer-DESIGN.md`; issues `#376`, `#384`, `#432`, `#433`, `#581`, `#626`, `#629`, `#644`, `#701` and `#708`; the other blog posts; the other MetaKit examples, the route language among them; the decisions index.

**Not done:** nothing was compiled, run or measured. No snippet was type-checked, so "infers with no annotation" is a design intent throughout. The term check and the cold-reader check that `writing-docs.md` asks for were not run. Three claims rest on a quick read of source and should be probed before anything is built on them: that a keyed write folds over the whole list; that `Machine.intent` cannot take expressions as input; and that no W12 item defines an intent value or a keyed input.
