# MetaKit UI: a design sketch

**Status:** a sketch for the maintainer, written 2026-12-04 by a delegated session and revised 2026-12-05 by a second one after a review he asked for. It gathers what the project has said about stage 2 into one place and takes positions. It is not the plan. The plan is `docs/design/successor-PLAN.md`, which does not exist yet and is step 1 of [workstream W7](./metakit/workstreams/W7.md). What the revision changed, and why, is in [`successor-SKETCH-REVIEW.md`](./successor-SKETCH-REVIEW.md).

**How to read the claims.** Each claim about the state of things carries one of four words. **Built** means the code is in the repository and I saw it or a document cites it. **Measured** means a number with a source. **Designed** means written down and not built. **Hoped** means it follows from the design if the design works, and nothing shows it yet.

**How to read the code.** A block headed *compiles today* was type-checked and run for this page against MetaKit as it stood at `1060237e0`; the sources are in the untracked folder `packages/metakit/.rsketch/`. A block headed *proposed* is API that does not exist.

The reasons for the direction are in [`docs/direction.md`](../direction.md) and are not repeated here.

## The problem, and the idea in one page

You write a user interface as state, things that change the state, and a picture of the state. In most frameworks the things that change the state are functions. A function can only be run, so the framework learns what a click changed by running code afterwards: it calls the view again and compares the result, or it tracks which values were read while the view ran. Either way it finds out late, in the browser, on every update.

Four costs follow from finding out late:

- A page drawn on the server is drawn again in the browser before a click can be answered, because nothing else says what the click will touch.
- A total over 100,000 rows is added up again when one row changes, because nothing says how the change relates to the total.
- The server cannot tell which data a screen needs without drawing the screen.
- Nobody can check that a change keeps a rule (stock never below zero) except by testing many inputs.

The idea: **write the state change as data, not as a function.** A state change says three things in a form a program can read: the condition under which it is allowed, the fields it writes and the value each gets, and the records it sends out for the outside world to act on. The values and the condition are small typed formulas over the state's fields. MetaKit calls such a formula an expression and such a state change a transition, and both are built.

Then write everything else that depends on state as expressions too. A view holds only three kinds of changing thing, and each is a definition applied to expressions:

| In a view | Is | Applied to |
|---|---|---|
| A value shown (a count, a line total, "is the cart empty") | An expression | The state's fields |
| A control (a button, a field, a link) | A transition | Expressions that fill its input |
| Rows the server holds | A query | Expressions that fill its parameters |

So a whole program can be read before it runs. One consequence explains the rest. **A change is routed, not discovered.** When a transition writes the quantity of one row, a lookup built once says which expressions read that field and which places on screen show them. Only those are touched. The same lookup, read on the server, says which fields a page must carry so a click can be answered without drawing the page again, and which queries a route needs without drawing it. Read by a prover, the transition and a rule give a proof or the input that breaks the rule.

The second consequence is how parts are reused. An expression means something only relative to the state it reads. Moving a part of an application under a field of a larger state, or over each row of a list, is **substitution**: every read and write of the part is rewritten to its new place. That one operation replaces the component as the way to reuse state, and it is why where you draw a boundary changes nothing about what updates.

That is the whole design: expressions, and substitution. The rest of this page is its parts, what they are called, how each reaches the browser, and what is against it.

## The pieces

| Piece | What it is | State |
|---|---|---|
| **Machine** | A state schema, a start value and named transitions. The unit you write | Built in MetaKit |
| **Expression** | A typed formula over state. A derived value is one, named with a `const` | Built |
| **Placement** | A machine at a place in a larger state: typed handles to its fields, and its transitions ready to send | Half built |
| **Intent** | A transition with its input filled by expressions. What a control sends | Designed; probed below |
| **Read** | A query with its parameters filled by expressions | Built on Foldkit, differently shaped |
| **View** | A tree of markup whose changing parts are expressions, intents and reads | Designed here |
| **Binding** | One changing place in a mounted view: an expression and a target | Built, small |
| **Commit** | One atomic change everyone sees: a version, what changed, what was emitted | Built, partial |
| **Demand** | What the outside world must be doing for the current state: the reads and subscriptions that are active | Designed here |
| **Layer** | Effect's Layer, unchanged. It supplies whatever runs effects | Built in Effect |

Four of these carry the design and need more than a row.

**A placement is what a view is written over.** Issue `#612` names five pieces: Block, Machine, Surface, Layer and commit. Its comment of 2026-11-28 14:59 asks for fewer: "derive the Block abstraction… rather than making every component an application", and lists what a Block reduces to: "Placement = Block + optic + instance identity/lifetime policy". This sketch follows that comment. A Block is a machine written to be placed, and the word stays in prose. It is not a type, because `Machine` already is that type. What was missing is the placement as a value.

A placement gives a view two things: `state`, a handle whose members are the machine's fields as expressions over the whole application's state, and `send`, one function per transition that returns an intent. A machine can be placed three ways, and a view function cannot tell which:

- at the root (`Machine.place(Counter)`);
- under a field of a parent (`Machine.lift`, **built**);
- over each row of a keyed list (`Machine.each`, **built**), where the placement of one row also carries that row's key.

A reusable piece of interface with state is therefore a machine and a plain TypeScript function from its placement to view terms. The function owns no state and registers nothing. Placing the machine is the only placement there is, so the state and the picture cannot be put in two different places. One machine can have several views, a view can take pieces of several placements, and moving a view moves no state: `#612`'s acceptance test "one counter mounted twice by domain key, with the view moved between branches without resetting state" is two calls of one function. **Built** today: `lift` and `each` return the lifted transitions only. **Designed**: they also return `state` and `send`.

**An intent is a call.** `send.SetQty({ qty: event.valueAsNumber })` is a transition applied to expressions, exactly as `Num.add(a, b)` is an operator applied to expressions. The register already decided that a mapping between environments "is the argument record of a call" (row 86), so nothing new is admitted: an intent is that call, kept as data. Because its input is expressions, it has reads of its own, and its guard with the input filled in is an expression a view can bind. The same value serves the button's disabled state, the server's refusal, the form a page posts with no script, an agent's tool and a test's step.

**A Surface is the parameter of a view function.** `#612` and the 2026-11-28 post define a Surface as what a piece of interface may read and which Messages it may send, with no markup. A placement is the widest Surface one machine offers. A narrower one, or one across several machines, is a record of expressions and intents that you pass instead. TypeScript's parameter type is its declaration, and the runtime can list what a view actually used. You give it a name (`Surface.of({ reads, intents })`) only when something other than your own view consumes it: an agent, an authorization check, a second renderer. This follows the post and Foldkit Plus's built `foldkit-surface`, not `packages/successor/src/surface.ts`, where a Surface is a list of slots.

**Demand is a derived value.** Which reads must be loaded and which subscriptions must be running is itself an expression of the state: the set of reads and subscriptions named in the parts of the view whose conditions currently hold. The runtime keeps one Effect fiber per member of that set and stops it when the member leaves. No view evaluation starts a request, and a route needs no loader.

What this cut breaks: `packages/successor`'s `Block` and `Surface` modules are replaced (about 290 private lines; the event-sourced machine and journals stay). `Machine.lift`, `each` and `make` gain members. `Machine.intent` is replaced by the intent value. Nothing published depends on any of it.

## The smallest application

### What compiles today

The machine half exists. This is a counter, with what a press changes read off the definition before anything runs:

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

const label = Path.from(State).count
const reached = Graph.analyze(Counter, { label }).affectedBy.Increment
const stepped = Machine.stepObserved(Counter.transitions.Increment, { count: 0 }, {})
```

`reached` is `["label"]`: the lookup from a transition to the places that show what it writes. `stepped` holds the next state `{ count: 1 }` and the write it made, `[{ kind: 'path', path: ['count'] }]`. A message that names no transition is a type error on its own line.

A cart built from a row machine placed over a keyed list also compiles today, with no cast and no annotation:

*compiles today*

```ts
import { Schema } from 'effect'
import { Arr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  stock: Schema.Int,
})

// One row: a machine over a Line that knows nothing of the list it sits in.
const Add = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.qty, state.stock),
  apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
})
const LineMachine = Machine.make({ state: Line, transitions: { Add } })

// The cart: the row machine placed over each row, and one transition of its own.
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines })
const cart = Path.from(Cart)

const Remove = Transition.make({
  state: Cart,
  input: Schema.Struct({ id: Schema.String }),
  apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
})

const rows = Machine.each(cart.lines, each => each.id, LineMachine)

const CartMachine = Machine.make({
  state: Cart,
  start: { lines: Keyed.empty(Lines) },
  transitions: { ...rows.transitions, Remove },
})

const total = Arr.sum(cart.lines, line => Num.mul(line.price, line.qty))
```

`Arr.keyed` declares that the list has one row per `id` and is held as a table (`Keyed`, row 143). `Machine.each` rewrites the row machine's `Add` into a cart transition whose input is the row's key. With two rows, `a` below its stock and `b` at it, dispatching `Add` for `b` is refused with the guard as the reason. Dispatching `Add` with no key is a type error.

Running these found five things the first version of this sketch did not know. They are in "What must change in MetaKit", below.

### As it should read

*proposed*

```ts
import { Schema } from 'effect'
import { Machine, Num, set } from '@doeixd/metakit'
import { Dom, h } from '@doeixd/metakit-ui/dom'

const Counter = Machine.make({
  state: Schema.Struct({ count: Schema.Int }),
  start: { count: 0 },
  transitions: ({ state }) => ({
    Increment: { apply: [set(state.count, Num.add(state.count, 1))] },
    Decrement: { apply: [set(state.count, Num.sub(state.count, 1))] },
  }),
})

const { state, send } = Machine.place(Counter)

const view = h.div([
  h.button({ onClick: send.Decrement() }, '−'),
  h.span(state.count),
  h.button({ onClick: send.Increment() }, '+'),
])

Dom.mount(Counter, view, document.body)
```

What each part is for:

- `Machine.make` takes the state schema once. The `transitions` builder receives `state`, so no transition repeats the schema, and a transition with no input does not declare an empty one.
- Each key of the returned record names a transition, once, where it is defined. Everywhere else it is reached as a value (`send.Increment`), never as the string.
- `Machine.place(Counter)` is the root placement. `state.count` is an expression; `send.Increment()` is an intent.
- `h.span(state.count)` passes an expression, so that text is a binding. `'−'` is a string, so it is static and costs nothing after the first draw.
- `onClick: send.Decrement()` makes the button that intent's control. The DOM host attaches nothing to the button: one listener on the root finds it.
- `Dom.mount` is the short form of running the program as an Effect with the DOM Layer provided.

What happens: the page shows `− 0 +`. A press on `+` writes `count`, and one text node changes. No view function runs, because there is none: the code above ran once.

The cart, with the row as a reusable piece:

*proposed*

```ts
const Line = Machine.make({
  state: LineState,
  transitions: ({ state }) => ({
    Add: {
      when: Ord.lt(state.qty, state.stock),
      apply: [set(state.qty, Num.add(state.qty, 1))],
    },
  }),
})

const lineTotal = Expr.over(LineState, line => Num.mul(line.price, line.qty))

const LineView = ({ state, send }: Machine.Placed<typeof Line>) => [
  h.span(state.name),
  h.span(state.qty),
  h.button({ onClick: send.Add() }, '+'),
  h.span(lineTotal(state)),
]

const Cart = Machine.make({
  state: Schema.Struct({ lines: Arr.keyed(LineState, each => each.id) }),
  parts: ({ state }) => ({ lines: Machine.each(state.lines, Line) }),
  transitions: ({ state, on }) => ({
    Remove: on(Schema.Struct({ id: Schema.String }), ({ input }) => ({
      apply: [remove(state.lines, input.id)],
    })),
  }),
})

const { state, send, parts } = Machine.place(Cart)
const total = Arr.sum(state.lines, lineTotal)

const view = h.section([
  h.ul(
    h.each(state.lines, row =>
      h.li([
        LineView(parts.lines.at(row)),
        h.button({ onClick: send.Remove({ id: row.id }) }, 'Remove'),
      ]),
    ),
  ),
  h.p(['Total ', h.text(total)]),
])

Dom.mount(Cart, view, document.body)
```

What each new part is for:

- `Line` and `LineView` know nothing of the cart. They are the reusable piece: a machine, and a function from its placement to view terms. The one annotation is the function's parameter type, which is its Surface.
- `parts` places `Line` over each row. The key comes from the list's own declaration; nothing states it twice.
- `h.each(state.lines, row => …)` runs its function once, with `row` standing for any row. The result is a row template. The list may be any keyed collection of those rows, so a sorted or filtered collection is iterated the same way.
- `parts.lines.at(row)` is the placement of `Line` at that row: its `state` reads the row and its `send.Add()` carries the row's key. A late press cannot reach a new row that reuses the key, because the intent also carries the row's incarnation, a counter that changes when a key is removed and added again.
- `send.Remove({ id: row.id })` fills a parent transition's input from the row. A missing or wrongly typed field is an error on that line.
- The `+` button is disabled when `Add`'s guard is false for its row, because a button given an intent binds its `disabled` to the intent's guard unless you set `disabled` yourself.
- `lineTotal` is one definition used twice: per row in the view and inside the sum. `total` is a plain `const`; its identity is its content.

What happens when `+` is pressed on one row among 1,000: the row's quantity text changes, its line total changes, `total` changes by one price, and the button disables itself if the row reached its stock. No other row is read.

### What must change in MetaKit for this to be real

Each line is a constructor's shape. None changes what a transition means, so the plan's admission rule (§4.3) treats each as a helper over existing nodes. Items are [W12](./metakit/workstreams/W12.md)'s.

1. **A placement returns handles and intents.** `Machine.lift` and `each` return `{ transitions }`. Needed: `state` and `send` beside them, and `Machine.place` for the root. Item 39(b), widened.
2. **The intent value.** `Machine.intent(arm)` gives `message(input)` over plain values and `can(partial)` as a function, and its message Schema is `Schema.Unknown` (**measured**: `probes/r39-results.md`, probe 2). Needed: the call form above. A probe for this page built an intent's guard as an expression in fifteen lines over the public `Node.substitutePaths`: `Withdraw`'s guard with `amount` given as `draft + 1` reads `draft` and `account.balance`, and evaluates to true at 5 of 10 and false at 10 of 10 (`.rsketch/intent.ts`). Item 39(a).
3. **A row machine placed by `each` must step as a keyed write does.** **Measured** for this page: `Add` lifted by `Machine.each` over a `Keyed` list takes 2.2 ms at 1,000 rows and 404 ms at 100,000, and `stepObserved` reports the whole list as written (`{ kind: 'path', path: ['lines'] }`). The same change written by hand as `Transition.patch` takes about 50 µs at both sizes and reports one field of one row. So the composition this design rests on fails the count gate and the flat-step gate today, while the hand-written form passes both. `each` must lower its lifted writes to the pinned form item 42 built. Not in any item; proposed as item 42(h).
4. **`each` restates the key.** `Machine.each(list, each => each.id, child)` takes a key selector although `Arr.keyed` declared it, and nothing checks that the two agree. Needed: the key read from the declaration.
5. **A transition with no input declares one.** `input` is required, so the counter writes `input: Schema.Struct({})`.
6. **Every transition restates the schema**, and a field handle is a separate call (`Path.from`). Needed: the `transitions` builder on `Machine.make`, as `Machine.phases` already works. Item 39(b).
7. **A machine with children has no start.** `Machine.compose` takes no `start`; `Machine.make` takes one and no `children`, so the cart above spreads the lifted transitions by hand. Needed: one constructor with `parts` and `start`. `compose` also names a child's transitions by joining two strings (`${Name}${tag}`), which rule 22 forbids; a placement reaches them by value.
8. **Footprints are coarser than the step.** `Graph.analyze` says `Add`, which writes one row's `qty`, reaches both `total` and `count`. `count` reads the list's membership and no field. Item 2's four classes, which another session was building while this was written, and item 3 decide this.
9. **Tags are written as text** (`Eq.is(state.checkout.step, 'idle')`). Item 32 fixes it.
10. **A formula over a row is declared apart from the list.** `Aggregates.sum(CartItem, …)` and `Arr.sum` are two entries for one fold. Items 1 and 24, row 26.

## What a view is made of

A view is data, built once. The function that builds it runs once, with handles standing for the state's fields, and returns a tree. This is how MetaKit's transition builders already work (`({ state, input }) => [...]` runs once), and it is what makes the lookup static.

*proposed*

```ts
type View<Env> =
  | { _tag: 'Element'; tag: Tag; attrs: Record<string, Static | Expr<Env>>; on: Record<EventName, Intent<Env>>; children: ReadonlyArray<View<Env>> }
  | { _tag: 'Text'; value: string | Expr<Env, string | number> }
  | { _tag: 'Match'; on: Expr<Env, Tagged>; cases: Record<TagOf<Tagged>, View<Env>> }
  | { _tag: 'Each'; rows: Expr<Env, KeyedRows<Row>>; row: View<Env & Bound<Row>> }
  | { _tag: 'Opaque'; reads: ReadonlyArray<Expr<Env>>; draw: (values: ReadonlyArray<unknown>) => HostNode }
```

These are the view language's own nodes (rule 8 and row 40: a language of another shape has its own representation and shares expressions, not nodes). Every changing part is a MetaKit expression, so every MetaKit reader works on it.

- **A branch on state is a term.** `h.match(state.route, { Home: …, User: … })` over a tagged union requires a case per variant, and inside a case the variant's fields are in scope. `h.when(cond, view)` is `h.match` over a boolean.
- **A list is a term.** `h.each` holds one row template. The row's expressions are bound to the row, so one cannot be used outside it. A transition's constructor already refuses a guard, a write or an emit that reads the element of a fold it is not inside (**built**, `transitionMake.ts`); the view's constructors need the same check, and the row's type says it on the line.
- **An event's fields are an environment.** `h.input({ value: state.draft, onInput: event => send.Edit({ value: event.value }) })` runs its function once, with `event` standing for the event. `event.value` is an expression over a small typed record the vocabulary declares for that event, never the host's event object. So a cold page fills an input with no closure, and the same view works on a host with no DOM. This is the successor's own small language over item 23's substitution.
- **A closure is allowed, and visible.** `h.opaque(reads, draw)` draws a region with ordinary code. It redraws when a declared read changes, and its reads are a promise nothing checks, as `Transition.opaque`'s are.

**How it reaches the browser.** Once per placement kind, the tree is split into three tables, all derived:

- a *template*: the static markup with a numbered anchor at each changing place. The server writes it as HTML with the values filled in; a fresh mount clones it;
- a *binding plan*: for each anchor, its target (one text node, one attribute or property, or one keyed range) and its expression;
- an *event plan*: for each control, its intent.

**What it costs.** A static part costs nothing after the first draw. A binding costs its expression, one entry in the path index, and one reference to its anchor per mounted instance. So memory grows with bindings times rows, where a view function costs nothing until it runs. On a page with few bindings the index may cost more than a redraw; that is gate G13.

**Without script.** A control's intent has a form it takes with no script: a `<form>` posting the transition's Message, or a link for a navigation. It is the default output of `h.button({ onClick: intent })`, written from the same event plan. The server runs the same step and renders the next page. An intent whose input only a script can supply (a drag position) has none; the build lists those, and the view gives each a fallback or marks it script-only. This is **built** on Foldkit with end-to-end tests (`docs/progressive-enhancement.md`, three Playwright tests).

## What happens on a state change, end to end

The press on `+` for row B, in order. Each step says what exists.

1. **The event becomes a Message.** One listener on the root finds the pressed element's entry in the event plan, which names the intent and the row's key and incarnation. Its input expressions are evaluated against the event and the current state. **Built** for keyed targets in `packages/successor` (`StaleTarget`); a delegated listener is **built** on Foldkit in `packages/ssr/src/binder.ts`.
2. **Admission.** The input is decoded against its schema. The guard is evaluated against the current state. A refusal is a typed value with its reason and nothing is published. **Built**: `evaluateStep`.
3. **The step.** The writes are computed against the state before the step, all at once. The result shares every untouched part with the old state. **Built**. A keyed write on a `Keyed` list reads and replaces one row: 6 to 11 µs at 1,000 and at 100,000 rows (**measured**, item 42). Through `Machine.each` it does not yet (above).
4. **The delta.** The step reports which paths actually changed: a field, a list's membership, one field of one keyed row. A write that sets a value to what it was reports nothing. **Built**: `Machine.stepObserved`.
5. **The commit.** The new state and its version are published together with the delta and the emitted records. Observers never see half of it. **Built** for the event-sourced machine with journals (`packages/successor/src/eventSourced.ts`); **designed** as the general protocol (`#612` §5).
6. **Selecting the derived values.** A path index built once maps the changed paths to the expressions that read them. **Built**: the trie in `@doeixd/metakit/graph`. Only expressions with something watching them (a mounted binding, a control's guard, a read's parameter) are kept at all; the rest are computed when first asked for.
7. **Updating each one.** For this transition and this derived value there is a **change plan**: an answer worked out ahead of time, one of *unaffected*, *preserved* (the write provably leaves it equal), *delta* (a cheaper update from the old value), or *recompute*. `total` gets a delta: add `price × 1`. Row B's `lineTotal` is recomputed, which is one multiplication. **Built**: O(1) sum and count deltas (`@doeixd/metakit/aggregates`). **Designed**: the change plan (items 3 and 21). Where no plan exists the value is recomputed and compared with the old one.
8. **Stopping.** A derived value whose result did not change stops there. Nothing that reads only it is visited.
9. **The bindings.** Each changed value maps to its mounted targets. **Built** in miniature: `packages/successor/src/surface.ts` holds five slot kinds and reports which were evaluated and which patched.
10. **The patch.** Structure first (rows inserted, removed, moved), then leaves, each once. All values in one paint come from one version.
11. **After the commit.** Emitted records go to their handlers, which Layers supply, and the demand is reconciled. A handler's result comes back as a new Message. The step never ran an effect and never started a fiber.

**The claim, as a count** (`#612` §10): among 1,000 rows, this press costs one step, one row read, three or four expression evaluations, and three or four DOM writes. Zero for the other 999 rows. Zero view calls. Zero writes to the disabled property unless the row reached its stock. **Hoped**; `packages/successor`'s Todo fixture asserts the binding half of it for five slot kinds, and item 42's `keyed-reads.test.ts` asserts the row-read half for a hand-written keyed write.

## A page that resumes

The server runs the same program to produce HTML. Then it computes, without drawing again:

- **the reachable Messages**: those the page's event plan can send, plus those their emitted records can cause;
- **the slice**: the fields those transitions' guards and writes read, plus the fields read by any binding they can change;
- **the kept state**: for each maintained value, its value and helper state, or a mark that it is rebuilt on first use.

*proposed*

```ts
interface Envelope {
  readonly program: Hash // the root machine's definition hash (row 140)
  readonly version: number // the commit the HTML shows
  readonly slice: PlainValue // only the fields reachable transitions and their bindings read
  readonly kept: ReadonlyArray<{ readonly of: Hash; readonly state: PlainValue | 'rebuild' }>
}
```

The page carries the envelope and anchors in the HTML for the bindings that can change. It does not carry the product description that nothing can change. **Built** on Foldkit, opt-in: `packages/ssr`'s binder, live set and static pruning. **Designed**: the reachable set and slice in MetaKit (item 14), with its resume law: running on from the slice equals running on from the whole state.

**What loads on the first press.** A listener of a few kilobytes reads the event plan and asks for one module: that Message's chunk. The chunk is the transition and the bindings it can reach, which `Graph.analyze`'s `affectedBy` already lists per transition (**built**). Half of this exists since 2026-12-05. `loadables()` of `@doeixd/metakit/vite` writes a module per transition that holds the definition as a literal and imports exactly the operators it calls, and `@doeixd/metakit/loadables` finds a module by the definition's hash, so a page whose hash is not this build's takes over in full instead (**built**, item 41(f)). Such a module, loaded and stepped, is 33,072 bytes minified with no module of Effect's Schema (**measured**, `metakitBudgets.test.ts`, the `load` use), against 95,425 with the definition built in the page. Still missing: a loadable form of an expression, so a chunk can carry its bindings; folds in the page profile, which the cart's `total` needs; and the listener.

**Where this leaves the two bars.** The first attempt **measured** 54.6 kB of Brotli against a 20 kB bar and 1.4 to 1.5 s of blocking against 200 ms. Row 37 decided the bar is met by a first press that loads "neither `effect/Schema` nor the kernel", through a step lowered to a plain function. The built path is different: it drops Schema and keeps the interpreter. At the ratio of the Schema-holding counter (28.3 kB Brotli of 95.4 kB), 33 kB minified would be near 10 kB of Brotli, which is under the bar with room for the listener. That figure is an estimate and nobody has compressed the chunk. If it holds, lowering a step to plain code is an optimisation to measure, not the condition of resuming, and interpretation stays the default on the cold path as it is everywhere else (rule 10). The blocking bar is untouched by any of this: the earlier 1.4 s was the whole runtime taking over during the measurement, not the binder.

## Routing, declared data and the server

These are in the first cut of the slice, because each is the same mechanism as a click and none needs a renderer to be tested.

**The route is a field of the state, and a navigation is a transition.** The URL is the printed form of that field. A parser and a printer for typed routes are **built** as a small language (`examples/metakit/src/routes`), and item 36 makes their agreement a checked claim. A layout is `h.match` over the route, nested by nesting matches, so a route missing from a layout is a type error. A route guard is a transition guard, so the prover, the server and the link's disabled state read one rule. A link is a control: `h.a({ to: send.Go(User({ id: row.id })) })` prints its `href` from the same intent it sends.

**A read is a query applied to expressions.** `Products.where({ category: state.filters.category })` in a view is a read. Its value is a tagged union (waiting, failed, rows), so the only way to reach the rows is an `h.match` that says what the other two look like. Its parameters are expressions over state, so:

- **Which reads a screen needs is the demand**, an expression of the state. "What does `/cart` need" is answered by evaluating the demand for a state whose route is `/cart`: only the conditions of the view's matches are evaluated, and nothing is drawn. The same evaluation serves preload on link intent, the server's read, and the resume plan. **Designed**; the piece that orders reads is **built** (`queryReadiness` of `@doeixd/metakit/graph/readiness` says whether a read is ready and which parameter paths it lacks).
- A read whose parameter reads another read's result waits for it and starts the moment it arrives; independent reads run together in one batched request. **Built** on Foldkit for the batch (`packages/remote`: 556 rows in one POST, **measured**, source `docs/direction.md`). Server reads are not yet parallel there.
- The answer arrives as row changes: per key, the row before and the row after. Row changes are a commit too, with a version, and flow through steps 6 to 10 above. A filtered or sorted list in the view is kept from those changes, one row re-tested, not the list rebuilt. **Built** for Remote's lists by a keeper written per kind of definition (`packages/remote/src/maintained/`); **designed** in general (item 24).

Rows the server owns are not copied into machine state. They are a second root that expressions can read, with their own revision. One paint still shows one version of both.

**No loaders, and no separately authored resource graph.** `docs/direction.md` records the first decision: a route that fetched would be a second cache. `#679` proposes a resource graph written beside the view. This sketch keeps `#679`'s rules (no view evaluation starts I/O; demand is a projection of committed state; a late answer is rejected by its lease, not only by interrupting a fiber) and declines its authored graph, as a second way to say what a read's parameters already say. A subscription (a live feed, a timer) is demand of the same kind: it is active while a condition on the state holds. What would change this: a dependency between reads that cannot be written as "this read's parameter reads that read's result".

**A mutation.** An intent whose authority is the server (`Dispatch` policy, `#636`) does three things:

1. **Predicts.** The same transition runs locally over the base plus the ordered list of pending intents. Emitted records are not delivered. The prediction and the real change are one definition, so they cannot drift. **Built** on Foldkit as derived optimistic layers (`packages/remote/src/optimistic.ts`, `replay.ts`); the "one transition is both" form is **designed**.
2. **Sends** the Message with an id that survives a retry.
3. **Receives** the disposition and, in the same response, the fields of every declared read the write reached. **Built** and **measured** on Foldkit (posting went from 2 requests to 1). What is new: the server decides which reads to carry *before* it writes, from the transition's footprint against each read's dependencies (`reaches`, **built** with one caller; item 3).

A rejected intent is dropped from the pending list and the visible state is refolded. Nothing is undone.

**The server** handles a request in a fixed order: decode the URL into a start state; check who is asking; evaluate the demand; run ready reads together and dependent reads as their inputs arrive; render once; write the envelope. A posted form adds one step before the demand: run the Message's transition. Rendering once and never re-parsing its own output is what an own runtime adds over today's three renders and a re-parse (**hoped**; the three renders are **built** fact, forced by upstream).

**Streaming.** The view is written to a sink that accepts pieces, from the first version, so streaming is never a rewrite. Beyond that it is not in the slice. The old decision's two conditions stand as written in `docs/direction.md`: a page that declares a no-script fallback arrives complete and in order; and nothing is built on the claim until a page with a slow read below its first screen has been measured. The case for reopening is sound on paper: a region waiting for a read is a binding target filled later, in any order, with no second render. It is **hoped**.

## Where a mistake is caught

The aim is that a mistake is an error on the line where it was made. This is the list, with what holds each today.

| Mistake | Caught | Held today |
|---|---|---|
| A field the state does not have | The line that reads it | Yes: a path handle has no such member |
| A Message that names no transition, or lacks its input | The dispatch line | Yes (compiled for this page) |
| A child placed under a field of another type | The `lift` or `each` line | Yes: the path's type |
| An intent with a missing or wrongly typed input | The `send.X({…})` line | Designed |
| A row's expression used outside its `h.each` | The line that uses it, and where the term is built | Built for a transition's terms; designed for a view's |
| A variant with no case in a layout | The `h.match` line | Designed (`Expr.matchTagsExhaustive` exists for expressions) |
| Server rows read without saying what waiting looks like | The read's value is a union | Designed |
| A view written over one machine, mounted with another | The mount line | Designed |
| A tag the host cannot draw | The mount line, naming the missing ability | Built for five slot kinds in `packages/successor` |
| Two writes to one path in one transition | Where the transition is built (a throw) | Built; the type-level error is item 4 |
| A state that should not exist | It has no spelling: states are named variants | Built: `Machine.phases` |

Two holes this design does not close: the reads an opaque region or an opaque transition declares are trusted; and an intent's `id` is a `string` where a row's key is wanted, so a wrong string field type-checks unless the key's Schema is branded.

## Rendering on more than one target

The design on record is `#637` and it holds. In short: a view is written against a vocabulary, which is a typed set of tags. A host is one Effect service that implements a vocabulary. A lowering is a pure function from one vocabulary to another, and it carries each binding through, so one changed field still patches one target after two translations.

Three positions:

- **The slice has one vocabulary (HTML) and two hosts (DOM and headless).** The headless host is the test runner and proves the core imports no DOM. The semantic vocabulary and lowerings come after the slice, in `#637`'s order.
- **One service per vocabulary, not per slot kind.** `packages/successor/src/surface.ts` has five services (`Text`, `Checkbox`, …). That made a missing ability a compile error, which is the property to keep. Tags carrying their requirements in the view's type keep it with one host contract, as Effect UI's single `Host` interface shows is workable.
- **The four meanings of "capability" get four names before any of this is built** (`docs/direction.md`). Proposed: *ability* for what a tag or host can do; *code declaration* for `#378`; *child helper* for `#495`; *tool* for an agent-exposed Message.

An agent, a command line and a test are targets too. They consume a Surface directly and need no vocabulary. State that only the host has (focus, scroll position, a caret, text being composed) stays in the host and is never a field (`docs/state-model.md`).

## Sync, offline, branches and undo

One mechanism covers all four: **the visible state is a base plus an ordered list of pending intents, folded by the reference step with emitted records held back.**

- **Optimistic update:** one pending intent. Acknowledged, it leaves the list once the base includes its result.
- **Offline:** the list is stored. On reconnect each intent is sent again under its original id.
- **Branch:** a base checkpoint and a list of its own. State values are immutable and share structure, so a branch costs nothing until it writes. Promoting a branch submits its intents to the current authority. It never overwrites.
- **Undo:** dropping a pending intent is always safe. Undoing a committed change is a new transition. Where one operation is claimed to undo another (item 36's retraction claim), the undo can be derived; otherwise you write it. An effect that left the process is never undone by restoring state.

**Built** on Foldkit: the outbox, replicated documents, typed refusals, and layers that rebase. Remote's reducer was checked against eight temporal laws in 42 cases, of which four are recorded as differences and one as a missing test (`docs/design/482-temporal-laws-MATRIX.md`). **Built** in `packages/successor`: journals, replay, atomic commits across streams. **Not built**: forking, branches, general undo, and a conflict policy per operation.

Which intents may be applied offline without asking a server is row 39, answered below.

## What the successor needs from MetaKit

Against W12's items and the decision rows, as of 2026-12-05.

| Need | Where | State |
|---|---|---|
| A step that reports what it changed | `Machine.stepObserved` | Built |
| A path index from writes to readers | `@doeixd/metakit/graph` | Built |
| Machines lifted under a field and over a keyed list | `Machine.lift`, `each` | Built; `each` is linear and coarse (need 3 above) |
| Named states (phases) with typed edges | `Machine.phases`; W5 step 5 | Built in part |
| A start state | Row 38 | Built, not for `compose` |
| A keyed list held as a table | Item 42; row 143 | Built but for the judge |
| A definition loaded on a page by its hash, with no Schema | Item 41(f); `loadables()` | Built for transitions in the integer profile |
| A hash per node | Item 38; row 140 | Built, review owed |
| O(1) sum and count from a change | `/aggregates`; item 1 | Built, not general |
| Guard as a verdict over partial values | `Machine.intent`, `affordances` | Built |
| Whether a read is ready | `queryReadiness` (`/graph/readiness`) | Built |
| Reads as exact, must, may, unknown | Item 2 | In progress |
| An intent as a value; a placement's handles | Item 39(a), (b) | Planned |
| What may answer an emitted record | Item 39(e); item 14(a) | Planned |
| Change plans: preserved, delta, recompute | Items 3, 21; rows 74 to 77 | Planned |
| The maintenance law in three clauses | Item 1; row 135 | Planned |
| Kept collections: filter, group, order, first k | Item 24; rows 90 to 94 | Planned |
| Reachable Messages and the slice | Item 14 | Planned |
| A sequencing form, and steps taken together | Item 4; row 28 | Planned, row open |
| A transition typed by the phase it leaves and enters | Item 5 | Planned |
| Focus through an optional or keyed path | Item 6 | Planned |
| Shared subterms read once | Item 7; row 42 | Planned |
| A step lowered to a plain function | Item 13; rows 36, 37 | Planned; no longer on the resume path |
| Safe together under an invariant | Item 15; row 39 | Planned, row open |
| Message sequences generated from a machine | Item 16 | Planned |
| Specialising under schema facts, with a receipt | Item 20 | Planned |
| Path substitution with laws, exported | Item 23 | In progress |
| Tags by reference | Item 32 | Built, unverified |
| `parse(print(r)) = r` as a checked claim | Item 36 | Planned |
| A type-check budget for an application | Item 39(f) | Planned |

**Missing from the plan**, beyond what item 39 took from the first version of this sketch:

1. **`each` lowered to pinned writes with a keyed delta** (need 3 above). Without it the first gate fails below the view.
2. **A loadable expression.** `Interpreter.load` takes a transition. A Message's chunk also carries the binding expressions that Message can reach, and a kept value's delta rule.
3. **Folds and custom operations in the page profile.** `metakit/safe-int-k3@1` holds neither, so the cart's `total` has no loadable form. Item 41(f) lists it as left.
4. **One constructor for a machine with parts and a start** (need 7 above).
5. **Steps taken together as one transition.** A logout that clears four placed machines in one commit (`#612`, 2026-11-28 15:05) is several placements' transitions run against one state with disjoint writes. Item 4 names it; nothing builds it.
6. **Demand as an expression.** The set of active reads is a collection-valued expression whose members sit under conditions. Item 24's operators are what would keep it; nothing says a read is a value an expression can hold.

## Proposed answers to the open rows

The first version proposed answers to rows 14, 17, 35, 36 and 39 and the open part of row 28. This revision keeps three, changes two and proposes three new rows. Each is a proposal until the successor plan adopts it.

**Row 14. Keep an Effect UI adapter? No. Unchanged.** Close `#644`. An adapter can run a MetaKit transition inside an Effect UI `update`. It cannot give bindings, the slice or resume, because Effect UI's renderer draws a component and compares. Read again at `9a74c82` (2026-11-30): it still redraws the instance that received the message, its routes are still a flat union, a query still starts when its component mounts, and "clicks and submits aren't kept" before hydration. What to adopt outright is its test style, a `Scene` and a `Story` over the reference step, which answers question 5 of `docs/direction.md`. *Would change it:* a user who asks for an adapter, or Effect UI publishing a hook that patches below the component.

**Row 17. First application: the keyed cart, with one `domains-plus` gate inside it. Changed in one way.** The cart is built from a row machine placed by `each` and a checkout placed by `lift`, not as one flat machine. Reuse by placement is the design's second claim, and the measurement above shows a flat cart would hide that it does not yet hold. The rest stands: the cart carries a costly derived set (a filtered, a sorted and a grouped collection beside the totals), and the slice replays `domains-plus`'s two slow frames against the derivation engine alone, headless. `domains-plus` whole is the second application. *Would change it:* the replay being impractical because the page's derivations are not expressible (then that is the finding, and it ranks above any cart number).

**Row 28. The sequencing form. Unchanged, with one addition.** `Transition.sequence(a, b)` is a helper that substitutes `a`'s written values into `b`'s reads and yields one transition of simultaneous writes; it refuses by name where `a` holds an opaque write. Added: the form the successor needs more often is steps taken *together* against one state (missing item 5), which is the same helper with no substitution and the overlap rule already decided.

**Row 35. What speed is measured on. Changed: three gates added, one baseline's own figure used.** Fixtures and baselines stand: the cart at 1,000, 10,000 and 100,000 rows with the costly derived set; a transfer between two rows with a displayed total; a small page; a mostly static product page with one control; the `domains-plus` replay; against idiomatic Effect UI, idiomatic Solid, a hand-written update, and Marko 6 or Qwik for the resume page. Effect UI's own benchmark (its js-framework-benchmark README, 2026-11-26) reports 16.1 ms of script to update every tenth row at four times slowdown where Solid takes 2.8, and says why: "each message runs `update`, then the whole `view`". So Solid is the baseline that decides the claim, and Effect UI the one that shows the mechanism.

- *Blocks the slice:* the count gate; equality of every optimised path with the reference on generated Message sequences; the two resume bars; the keyed step reading one row; and, new, **the same counts however the application is cut** (G16).
- *Recorded, and gates the sentence:* wall-clock time against each baseline. The words "faster than" are not published for a fixture the successor did not win at p50 and p95.
- *Recorded with a ceiling set after the first run:* memory, proof time, bytes, type-check time.

*Would change it:* the count gate passing while wall-clock loses on the costly fixture. Then the bookkeeping costs more than it saves, and that is the result that matters most.

**Row 36. Who owns lowering. Changed.** MetaKit owns turning an expression or a transition into something a page can run, in both forms: the loaded definition that the interpreter runs (**built**) and a plain function (item 13). The successor owns the view's three tables and what goes in a Message's chunk. What changes is the order: the loaded, interpreted form is the cold path's default, and the plain function is built only if the measured chunk misses the bar or the step's time does. This reopens the part of row 37 that says the first press loads no kernel module; what it would rest on is one measurement, the Brotli size of a Message's chunk on the slice. *Would change it:* that measurement being over the bar.

**Row 39. Merge safety is decided per pair from the invariant; a policy is declared only for what is not proved safe. Unchanged.** MetaKit answers (`/pairs`): for two transitions and the invariant, *safe together*, *needs an order* with the state that shows it, or *unknown*. Sync owns what to do with the answer. The default for anything not proved safe is the server's order, which is what Sync does today, so a build with no solver behaves exactly as now. *Would change it:* proofs timing out on real machines often enough that authors cannot predict the answer.

**New row A. What a view is written over: a placement, and no Block type.** Proposed: yes, as described under "The pieces". `Machine.lift`, `each` and a root `place` return `state` and `send`; a reusable piece is a machine and a function over its placement. *Rejected:* a `Block` value pairing a machine with a view (one machine has several views, and `#612`'s 14:59 comment asks for exactly that freedom); a view placed by a second call such as `View.at(path)` (two placements that can disagree). *Would change it:* a build where a piece needs something of its placement that `state`, `send` and the row's key do not give.

**New row B. What a control sends: an intent that is a call.** Proposed: `send.X(input)` with the input as expressions, kept as data; its guard is an expression; an element given an intent is that intent's control, which decides its disabled state and its no-script form. *Rejected:* `transition.for(row)` from the first version (a keyed input is `each`'s placement, which exists); a closure handler (it cannot be resumed, posted or listed). *Would change it:* real views where most handlers need a closure.

**New row C. What says which data a screen needs: demand, derived.** Proposed: reads and subscriptions named in a view under its conditions, evaluated as an expression of the state, with `#679`'s safety rules and without its authored graph or a loader. *Would change it:* stated under "Routing, declared data and the server".

## The first vertical slice and its gates

One page, the cart, built in three cuts. Each cut ends with its gates measured. Nothing in a later cut starts before the earlier one's blocking gates are met or recorded as missed with a decision.

**Cut A: the core, headless, with a route and a read in it.** A cart machine made of a row machine placed by `each` and a checkout with named states placed by `lift`. The totals and the costly derived set. Two routes as a field, one read with a parameter from state, and the demand evaluated for each route. A posted Message answered by the same step. One Message stays an ordinary TypeScript handler (`Transition.opaque`). The headless host. No DOM and no HTTP.

**Cut B: the DOM host and the measurements.** The HTML vocabulary, the three tables, keyed ranges, the four baselines.

**Cut C: the server and the cold page.** The request order above over HTTP, one mutation that returns its affected reads, the page with script disabled, the envelope and a cold resume.

Not in the slice: streaming, a second vocabulary, sync, branches, a second application, lowering a step or a view to plain code.

| Gate | Requirement | Kind |
|---|---|---|
| G1 Count | 1,000 rows, one quantity: 1 step, 1 row read, 0 sibling evaluations, 0 view calls, 0 writes to the disabled property; repeated at the stock threshold | Blocks |
| G2 Preserved | Transfer between two rows: the total is evaluated 0 times | Blocks |
| G3 Reference | Every plan equals the reference on generated sequences, refusals included | Blocks |
| G4 Flat step | Step time at 100,000 rows within 2× of 1,000 rows, for the row machine placed by `each` | Blocks |
| G5 Fallback | The opaque Message gives correct output; its extra evaluations are counted | Blocks |
| G6 Resume bytes | Under 20 kB of Brotli before and for the first press | Blocks |
| G7 Resume blocking | Under 200 ms of main-thread blocking at 4× slowdown | Blocks |
| G8 Resume law | Running on from the slice equals running on from the whole state | Blocks |
| G9 No script | Every intent on the page completes with script disabled | Blocks |
| G10 Same on resume | G1 holds on a resumed page as on a fresh mount | Blocks |
| G11 Authoring | The counter compiles as written above: 3 imports, no annotation, no cast | Blocks |
| G12 Times | p50 and p95 update latency against all four baselines, three sizes | Recorded |
| G13 Small page | Fixed cost on the small page against Effect UI and Solid | Recorded |
| G14 Replay | `domains-plus`'s two slow frames: evaluations and time, derivation alone | Recorded |
| G15 Costs | Memory of kept state and of bindings per row, proof time, bytes the plans add, type-check time | Recorded |
| G16 Same however cut | The cart as one flat machine and as placed machines gives the same counts in G1, G2 and G4 | Blocks |
| G17 Demand | Each route's reads are listed with 0 view terms built and 0 host calls, and equal what the rendered page requested | Blocks |
| G18 No cast | The slice's application code holds no cast and no annotation but a view function's parameter | Blocks |

G4 is met today by a hand-written keyed write (**measured**, `keyed-step-time.test.ts`) and missed through `each`, where the ratio is about 180 and not 2 (**measured** for this page). The thresholds in G4 and G7's slowdown are proposals. The plan should set them after a first run and say so.

Baselines are pinned before code, as W7 step 3 says: the Effect UI commit, the Solid version, the browser, the machine, the build settings, and the raw traces published. The upstream figure of 0.7 to 1.1 ms per update at 1,000 rows is upstream's report and has not been reproduced here.

## What is against the design

**Our own measurements, first.** They were taken on upstream Foldkit and are the only numbers the project has for a page.

- **Drawing was under half of a slow frame** (`#433`, 2026-11-10, **measured**). With drawing removed, two frames kept 59 to 72% and 87 to 101% of their cost. A renderer that patches one node saves the small part. The design's answer is that the grain reaches derived values. That answer is **designed**, and it is the whole bet.
- **A fine-grained runtime was parked** (`#376`) because what remained "was a derivation over Remote reads, which a fine-grained renderer would recompute too".
- **Skipping static regions at hydration moved boot by −7 and +96 ms** (`#432`, **measured**). Not kept.
- **The resume path misses both its bars by a wide margin** (**measured**): 54.6 kB against 20 kB, 1.4 to 1.5 s against 200 ms. A loader that sends 2.3 kB at start made the first press three times slower (1,224 ms against 403), because it deferred the cost and removed none.
- **Upstream's Blocks preview reported its optimised rendering slower in all eight pairs of its workload**, and editor latency on large compositions (`#612`, first comment). That preview is the closest prior attempt at this shape.
- **Placing a row machine over a list costs 404 ms a step at 100,000 rows today** (**measured** for this page), and tells the runtime the whole list changed.

**Where the evidence is thin.**

- Nothing has been measured against Effect UI or Solid. At 1,000 rows upstream reports under a millisecond with `h.lazy`. The room to win there is small, and an index may cost more than a redraw on a small page.
- "The gain grows with the depth of the chain" (`#731`) has no measurement, and row 135 says so. The repository's numbers put the cost in folds over rows.
- For a cheap derived value, finding the plan can cost what evaluating does (row 77).
- Proof cost grows with transitions times derived values. Item 21 bounds it on paper.
- 31 of 39 of `domains-plus`'s Messages could be written as data. The other 8 run with a footprint of "everything" unless the author narrows it, and a narrowed footprint is a promise nothing checks.
- The chunk a first press loads has been weighed minified, for a counter, with no bindings in it. Its Brotli size on a page with a fold is unknown.
- Effect UI has three working hosts. We have a DOM renderer of 66 lines and a design.
- A view built once cannot hold an arbitrary closure. Every escape (`h.opaque`) is a region that redraws. How much of a real view needs one is unknown.
- Bindings are held per mounted row, where a view function holds nothing. Memory at 100,000 rows is unmeasured, and a list that large needs windowing, which this page does not design.
- TypeScript: a view typed by its environment and its required abilities, over placed machines, may be slow to check. Unmeasured.

**What would show the bet is wrong.**

1. G1 and G2 pass, and G12 loses to Solid on the costly fixture. The counts are right and the bookkeeping eats the gain.
2. G14 shows the `domains-plus` frames are no cheaper under the derivation engine, or cannot be expressed.
3. G6 or G7 is missed with both the loaded and the lowered path built. Then resume at these bars is not reachable this way and the first press goes to the server.
4. More than a small share of a real page's Messages stay opaque or outside the page profile.
5. G11 or G18 fails: the counter or the cart cannot be made to read like the ones above without an annotation or a cast.
6. G16 fails after need 3 is built: cutting an application into placed machines costs something at run time, and the component boundary is back under another name.
7. Type-check time on the slice is several times Effect UI's for the same page.

Any one of the first three is a reason to stop and decide, not to tune.

## Where the sources disagree, and which I followed

| Question | The sources | Followed |
|---|---|---|
| Host | `#612` 2026-11-26: Effect UI first. `docs/direction.md`: own runtime | `docs/direction.md` |
| Unit | `#612` body: Block-based runtime. Its 11-28 14:59 comment: Block derived, placement named | The comment |
| Surface | Slots (`successor/surface.ts`); reads and intents (post, `foldkit-surface`) | Reads and intents |
| Naming a derived value | `#635`: `Derived.make("lineTotal", …)`. Item 7: a `const` | A `const` |
| Transition syntax | Fluent `.when().set()` (`#612`, post). Built: a record and a write list | The built form |
| Typestate syntax | Post: `Machine.define({ states })`. Built: `Machine.phases` | The built form |
| Loaders | `#679`: a resource graph. `docs/direction.md`: none | None |
| Dependent reads | `#606`: `Remote.bind`. `#679`: `Resource.graph` | Neither: a read's parameter reads a read |
| Streaming | `#679`, `#737`: assumed. `docs/direction.md`: two conditions first | The conditions |
| Depth | `#731`: gain grows with depth. Row 135: unsupported | Row 135 |
| First press | `#607`: load the chunk and the runtime. Row 37: a lowered step, no kernel. Built: a loaded definition and the interpreter | The built path, measured first |
| Overlapping writes | `#612` §3: fail. 11-28: fail unless ordered or resolved. Row 28: fail | Row 28 |
| Renderer services | Built: one per slot kind. `#637`: one per vocabulary | Per vocabulary |
| Shared context | `#612` 08:39: Effect services with observables. 14:59: one model | One model |
| First application | W7: "the keyed cart… or `domains-plus`" | Cart, with a replay |
| Name | Row 18, decided 2026-11-28: MetaKit UI | MetaKit UI; package names open |

On shared context: inside one application a tooltip's active id is a field, and any view reads it through the root placement, which is an ordinary module-level value. A deeply nested control sends a root intent the same way, with no ancestor passing it down. For state a service owns, `#636`'s observation roots apply. This sketch does not design them.

## What I read, ran and did not

**Read whole by this revision's author:** the first version of this page; `docs/direction.md`; `AGENTS.md`; the plan's map (`metakit-PLAN.md`); `W7.md`; `W12.md` and items 1 to 7, 13 to 16, 20, 21, 23, 24, 36, 39 and 42; item 41's parts (f) and (g); the decisions index and rows 14, 17, 28, 35, 36, 37, 39, 74, 85 and 90; `probes/r39-results.md`; `examples/metakit/src/cart/index.ts` and `dialog/index.ts`; `packages/metakit/src/can.ts`; the signatures of `Machine.make`, `lift`, `each`, `compose`, `dispatch`, `stepObserved`, `Graph.analyze`, `pruneStatic`, `queryReadiness`, `Transition.emit` and `Node.substitutePaths`.

**Read through three research agents, whose reports I did not check line by line:** issues `#612`, `#643`, `#644`, `#608`, `#635`, `#636`, `#637`, `#607` and `#679` whole with every comment, and seventeen more in less depth; Effect UI's source at `9a74c82`; the four MetaKit and successor posts in `docs/blog/`; `packages/successor`, `packages/ssr`, `packages/remote/src/maintained/`, `packages/sync` and `packages/surface`; `docs/progressive-enhancement.md`, `docs/state-model.md`, `docs/upstream-foldkit-ssr.md`; the renderer, resumable and delivery design notes; the unification ledger.

**Ran:** five probes in `packages/metakit/.rsketch/` at `1060237e0`, while another session's uncommitted footprint changes were in the tree: the counter and the cart (type-checked with `tsc`, then bundled with esbuild and run with `node`); the intent's guard by substitution; and the step time and observed writes of `Add` placed by `each` against a hand-written patch, at 1,000 and 100,000 rows, the median of 21 calls after 20 warm-up calls, once, on a machine other sessions were building on. The times are noisy; the 180-fold ratio is not.

**Not read:** Solid's, Marko's or Qwik's source; items 8 to 12, 17 to 19, 22, 25 to 35, 37, 38 and 40 beyond their index lines; `architecture.md`; the ledger of defects; the site's guides, which a research agent reported do not mention the successor.

**Not done:** no proposed block was compiled, so "infers with no annotation" is a design intent for the view layer. The Brotli size of a loaded chunk was not measured. The cold-reader check that `writing-docs.md` asks for was not run.
