# MetaKit UI: a design sketch

> **Superseded (2026-12-05).** [`metakit-ui-DESIGN.md`](./metakit-ui-DESIGN.md) and rows 144 to 152 of the [decision register](./metakit/decisions/README.md), which the maintainer decided that day, replace this sketch as the statement of stage 2. It is kept for the record: its probes, and how each position was reached.

**Status:** a sketch for the maintainer, written 2026-12-04 by a delegated session and revised 2026-12-05 by a second one after a review he asked for. It gathers what the project has said about stage 2 into one place and takes positions. It is not the plan. The plan is `docs/design/successor-PLAN.md`, which does not exist yet and is step 1 of [workstream W7](./metakit/workstreams/W7.md). What the revision changed, and why, is in [`successor-SKETCH-REVIEW.md`](./successor-SKETCH-REVIEW.md). A third session revised it again the same day against the maintainer's seven goals and his proposal of one central store; that review is the note's section "Against the maintainer's goals", and what it changed here is the two sections after the opening page, the demand, the no-script and rendering sections, and five gates. It then reworked the foundation to the maintainer's fuller statement of it: one model, like Elm's, whose type is the tree of named states, with derivations as parts of it and asynchronous work as a derivation.

**How to read the claims.** Each claim about the state of things carries one of four words. **Built** means the code is in the repository and I saw it or a document cites it. **Measured** means a number with a source. **Designed** means written down and not built. **Hoped** means it follows from the design if the design works, and nothing shows it yet.

**How to read the code.** A block headed *compiles today* was type-checked and run for this page against MetaKit's working tree on 2026-12-05 (`d3c75e057` plus another session's uncommitted changes to `Machine.each` and footprints); the sources are in the untracked folders `packages/metakit/.rsketch/` and `.rsketch2/`. A block headed *proposed* is API that does not exist.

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

## The foundation: one model

The maintainer's statement of it (2026-12-05), in two parts. First: "one central store with declarative and static derivations/projections in metakit? As the foundation? And everything can build off this". Then, asked what the store is: "something like Elm's model. It's type safe but it's type safe in a particular way, where it's a type state of all of the subtree of type states. Then you can do async and stuff and time slicing by doing a derivation of the model. You don't actually have to clone everything. You can keep everything because everything's declarative and inspectable. Also a derivation of the central model, the central store, is itself a part of the central store, theoretically. Theoretically it's the same thing."

This page adopts it whole. It is what the design above already assumed without saying so: a placement rewrites a part's reads "to its new place", and that place is in one state. This section says it in four statements, then says what care each needs. "Model" and "store" name the same thing below; the page says model, as Elm does.

**1. One model, and its type is the tree of named states.** Everything an application knows that can be replayed, stored or sent is in one value with one Schema. The Schema is built from two things only. A machine's state is one of a set of named states: a sum. A named state holds fields and child machines: a product. So the model's type is the typestate of the root, which holds the typestates of its subtrees, all the way down, and the type alone says which states can exist together. A draft that is a field of `Editing` cannot exist while the dialog is `Closed`. A checkout that is a child of `SignedIn` cannot be active for nobody. Nothing checks that at run time, because there is no value to check.

Two limits, stated here so the claim is not read as more than it is. The type says what can coexist *along the nesting*. A rule between two regions that sit side by side ("the cart's total never exceeds the account's limit") is not a shape; it is an invariant on the Schema, and a prover shows that every transition keeps it. And TypeScript sees the nested unions, while the invariant lives in the Schema, where MetaKit's readers see it and TypeScript does not.

**2. A derivation of the model is part of the model.** A stored field and a derived value are the same kind of thing: a typed expression over the model. MetaKit's kernel already says so (a path is an expression). What differs is not kind but three facts about each: whether it can be written (only a stored field), where its value is held (stored, kept up to date, worked out when asked, or never present at run time at all), and where it is worked out (here, later, on another thread, on the server, in the database). The first is fixed by the definition. The other two are decisions a planner may make and change, and no reader of the value can tell.

So a machine declares derived members beside its stored ones, and everything that reads the machine reads them the same way: a view's binding, another derivation, a guard, a child's declared read, a server query, a proof. A view is itself a derivation, from the model to a tree of a host's terms, and the screen is that derivation kept up to date.

**3. Work in flight is a state, and what is running is a derivation.** Nothing asynchronous lives beside the model. A request being waited on is a named state (`Paying { orderId }`), so the type says what is pending. What should be running right now (the requests, the subscriptions, the timers) is a derived set over the model, and the runtime's only job is to keep one Effect fiber per member of that set. Leaving the state removes the member, which interrupts the fiber. A result comes back as a Message that names the state it answers, and admission refuses it if the model has moved on. Time slicing is the same idea applied to computing: a derivation is pure, so it can be put off, done in pieces, moved to a worker or dropped, and when its value is not current the model says so as a status the view must handle.

**4. Nothing is cloned, and everything can be kept.** A version of the model shares every untouched part with the version before it. A transition is data, so a version is also "that version, then this transition with this input", which is a derivation, not a copy. An optimistic update, an offline queue, a branch, a slice being computed against an older version and a step back in history are all the same construction: a base and an ordered list of transitions. A kept derived value needs no copy for a branch either: its value there is its value at the base moved by the deltas of the branch's transitions, under the same law that keeps it up to date at all.

Four kinds of thing are defined over the model, and nothing else touches it:

| Over the model | Is | Reads or writes |
|---|---|---|
| A **derivation** | An expression: a member of a machine, or a `const` | Reads |
| A **transition** | A guard, writes and emitted records | Writes, through a commit |
| A **machine** | The named states of one region and the transitions that own it | Says what can exist, and who may write where |
| A **view** | A derivation whose value is a tree of a host's terms, with intents on its controls | Reads, and sends |

A derivation is declared, not discovered: it exists before anything runs, so what a write reaches is a lookup. This is what "static" buys, and each consumer is a reader of the same definitions:

- **Routing a change.** A commit's delta selects the derivations that read what was written. **Built**: the path index, the observed delta.
- **Keeping a value instead of recomputing it.** A sum takes a delta; a filtered or sorted collection re-tests one row; a transfer between two rows leaves their total alone, and nothing is run to find that out. **Built** for sums and counts and, by a keeper written per kind, for Remote's lists (`packages/remote/src/maintained/`). **Designed** in general (W12 items 3, 21 and 24).
- **Choosing what to keep.** Whether a derived value is held, rebuilt when asked or folded into the update of the value that reads it is a decision, made from what is observed and what can change. An intermediate value nobody reads need not exist. **Designed**; the post of 2026-12-01 is its statement, and no item of the plan holds the decision yet.
- **Resuming.** A derivation is a definition with a hash, never a closure, so a page carries its value or a mark to rebuild it, and the code is found by the hash. Work in flight is a named state, so a reloaded page in `Paying` wants the same request again, by the same id.
- **The server and the database.** A derivation over rows the server owns lowers to SQL (**built** for expressions and aggregates), so the same definition is the query, the kept value and the check, and where it is worked out is a choice.
- **Sync and history.** Every write is a commit in one sequence, so one journal is the history, the outbox and the undo stack.
- **Compiling away.** A derivation nothing observes costs nothing. One with no reachable writer is a constant in the HTML.
- **Any renderer.** A view holds derivations and intents, not host calls, so a host is whatever can show a value and report an event.

**Three things the statement needs added**, each from what Foldkit Plus already learned.

1. **Roots, each with one authority.** The fields the browser owns, the rows the server owns, the URL and a replicated document are parts of the one model, each with an owner whose word is final and its own revision. A commit names the revision of each root it changed, and one paint shows one commit. What a view reads is always *visible = confirmed + pending* for that root, the rule Remote and Sync both keep today (`docs/state-model.md`), and "visible" is a derivation of the other two. The second revision of this page called server rows "a second root"; they are a root like the others.
2. **Two ways in.** A transition is the only way an application changes the model. An authority installing what it already decided (a server answer, a Sync checkpoint, a URL on Back, the state a resumed page carries) is an *installation*: a commit with a delta and no guard. Foldkit Plus has this split today as `Message → update` against `ModelRef.set` and `WritableProjection.set`. Without it every server answer has to pretend to be a user's Message.
3. **What only the host knows stays in the host.** Focus, hover, scroll position, a caret, text being composed and a running animation are not in the model. The test is `docs/state-model.md`'s: is it replayed, stored, sent, or read by a transition to decide something? When a transition does need one (the scroll offset at the moment of a drop), it arrives as a field of the event.

**How the rest sits on it.** The tree of machines is the model's type (next section). A view is a derivation. The data a screen needs is the part of the server's root that live derivations and reachable transitions read. The state a resumed page carries is the same question asked of the browser's root. A page without script is the model kept by the server and the URL between two requests.

### Where each statement needs care

**The type of the whole tree, without a type-check that never ends.** A Schema of nested unions is an ordinary type and TypeScript handles it. The risk is elsewhere: a transition typed by the whole root, a view's environment that is the whole root, and a product of states multiplied out. Three rules keep it flat. A machine, its transitions and its views are typed against its own region and never the root. A transition's "from" and "to" name states of its own machine, so two regions side by side are never multiplied. Only assembly, the one place children are placed, sees a parent's whole type, and it sees each child as one named type, not its expansion. Whether that is enough is unmeasured; W12 item 39(f)'s fixture of twenty placed machines is where it shows, and it should gain a tree ten states deep.

**Derived and stored being the same, without cycles and without paying for everything.** Three rules. A derived member may read stored members and derived members declared before it, so a cycle has no spelling; the constructor refuses one that is built another way, naming the members. A derived member cannot be written, and that is a type error on the line that tries. Nothing derived is authoritative: only stored fields are journaled, sent as truth or restored, and a derived value is always rebuilt or carried as a cache that its definition's hash can invalidate. On cost: a value is kept only while something observes it. The post of 2026-12-01 shows the trap in deciding per transition (a kept intermediate left stale because one transition's update did not need it); a kept value is either updated by every transition that can change it or marked to rebuild, decided over all of a machine's transitions together, and held to the reference by G3.

**Keeping everything, without keeping everything in memory.** Sharing structure makes an old version cheap, and holding one still pins every row it had. So what is kept is a policy, not a consequence: the journal is the history, a checkpoint is a version held on purpose, and versions between checkpoints are rebuilt by replaying. Kept derived values and their indexes belong to the head; an old version's are rebuilt when it is looked at. A journal also holds whatever inputs it was given, so a field marked secret is redacted before it is written (`#612`, 2026-11-28 15:05, §3).

**Async as a derivation, without losing what Effect gives.** Four cares.

- *Effects stay at the edge, typed.* A member of the running set is a description. What runs it is a handler an Effect Layer supplies, of type `Effect<Message, never, R>`, so its requirements and its possible answers are in its type. The model never holds a fiber, a promise or a closure.
- *Cancelling is leaving the state.* There is no cancel call to forget. It also means leaving a state always interrupts, so work that must finish whatever the user does next (a payment once sent) belongs to a state the user's transitions cannot leave.
- *A race is settled by admission, not by timing.* Interrupting a fiber does not stop an answer already on its way. The answer names the request it is for, and a transition from a state that no longer holds that request is refused. This is the row incarnation of a keyed list, applied to requests.
- *Starting again is at least once, never exactly once.* A reloaded or resumed page in `Paying` runs the request again. That is the point, and it is only safe if the request carries an id the other side deduplicates on. The id is a field of the state, which the type can require.

What this replaces: an emitted record that expects an answer. In the second revision a transition emitted a record, a handler ran, and its result came back as some Message, with nothing saying which. Now work that has a result is a state, and what may answer it is the transitions that leave that state, which the machine's own diagram lists. Emitted records remain for two things with no answer: a child telling its parent something in the same commit, and a notification at the root (a log line, an analytics event).

**Time slicing, without showing two versions of the truth.** A derivation put off is behind the model. If its old value is simply shown, one paint mixes two versions. So "behind" is part of the value: a derivation that may be worked out later has the type of a read (current, behind with the last value, waiting, failed), and a view must say what behind looks like, exactly as it must for rows from a server. A server read is then nothing special. It is a derivation worked out somewhere else.

The smallest example is two regions holding one machine, and a derivation across both.

*compiles today*

```ts
import { Schema } from 'effect'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Machine from '@doeixd/metakit/machine'

// A machine that knows nothing of the store it will sit in.
const Count = Schema.Struct({ count: Schema.Int })
const Increment = Transition.make({
  state: Count,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
})
const Counter = Machine.make({ state: Count, transitions: { Increment } })

// The store: one Schema. Two regions hold the same machine.
const Store = Schema.Struct({ quantity: Count, score: Count })
const store = Path.from(Store)
const quantity = Machine.lift(store.quantity, Counter)
const score = Machine.lift(store.score, Counter)

const App = Machine.make({
  state: Store,
  start: { quantity: { count: 0 }, score: { count: 0 } },
  transitions: { AddQuantity: quantity.transitions.Increment, AddScore: score.transitions.Increment },
})

// Projections: expressions over the store.
const total = Num.add(store.quantity.count, store.score.count)
const scoreShown = store.score.count

const reached = Graph.analyze(App, { total, scoreShown }).affectedBy
```

`reached` is `{ AddQuantity: ['total'], AddScore: ['total', 'scoreShown'] }`. Stepping `AddQuantity` from zero gives `{ quantity: { count: 1 }, score: { count: 0 } }` and reports one write, the path `quantity.count`. So before anything is drawn, the program says a press on the quantity's button leaves the score's text alone.

The same foundation with all four statements in view: a machine whose named states hold a child, a derived member, work in flight as a state, and a derivation that may run later.

*proposed*

```ts
const Checkout = Machine.make({
  states: {
    Idle: {},
    Paying: { orderId: OrderId }, // work in flight is a state
    Paid: { receipt: Receipt },
    Declined: { reason: Schema.String },
  },
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: OrderId })).from(state.Idle).to(state.Paying, ({ input }) => input),
    Settled: on(Schema.Struct({ orderId: OrderId, receipt: Receipt }))
      .from(state.Paying)
      .when(({ state, input }) => Eq.is(state.orderId, input.orderId)) // a late answer is refused here
      .to(state.Paid, ({ input }) => ({ receipt: input.receipt })),
    Refused: on(Schema.Struct({ orderId: OrderId, reason: Schema.String }))
      .from(state.Paying)
      .to(state.Declined, ({ input }) => ({ reason: input.reason })),
  }),
  // What runs while the machine is in a state: a description, answered by the transitions that leave it.
  runs: ({ state }) => ({
    [state.Paying]: ({ orderId }) => Charge({ orderId }).answers(send => [send.Settled, send.Refused]),
  }),
})

const Cart = Machine.make({
  states: {
    Empty: {},
    Open: { lines: Arr.keyed(LineState, each => each.id), checkout: Checkout }, // a child inside a state
  },
  derive: ({ state }) => ({
    // Derived members of Open, read exactly as its stored ones are.
    total: Arr.sum(state.Open.lines, lineTotal),
    byCategory: Arr.groupBy(state.Open.lines, line => line.category).pipe(Derive.later), // may be behind
  }),
})

// The handler is an Effect, supplied by a Layer. Its type says what it needs and what it can answer.
const ChargeLive = Charge.handler(({ orderId }) =>
  Effect.gen(function* () {
    const payments = yield* Payments
    return yield* payments.charge(orderId) // Settled | Refused
  }),
)
```

What each part is for:

- `states` gives the machine's sum. `Open` holds `lines` and a `checkout`, so no checkout exists for an empty cart, and leaving `Open` ends it and anything it was running.
- `derive` adds members to a state. In a view, `open.total` and `open.lines` are both expressions; `set(open.total, …)` is a type error.
- `runs` says what is wanted while the machine is in `Paying`. The runtime starts `Charge` on entering and interrupts it on leaving. `answers` names, by value, the transitions its result may be sent as; both leave `Paying`, and the constructor refuses one that does not.
- `Settled`'s guard compares the order's id, so the answer to an abandoned payment is refused with that guard as the reason.
- `Derive.later` marks a derivation that may be worked out after the commit that changed it. Its type in a view becomes a status, and `h.match` over it must say what "behind" shows.

None of this compiles today. `Machine.phases` (**built**) gives named states over a field of a struct; states holding children, derived members, `runs` and `Derive.later` are proposed.

**What the repository already has toward it, and what it would replace.**

| Have | Becomes |
|---|---|
| MetaKit's paths, expressions, `Keyed` lists, aggregates, the path index, footprints, the observed step, named states | The model's core, used as they are |
| `foldkit-durable`'s journal and replay from a cursor | The history |
| `foldkit-remote`'s normalised entity store and its maintained reads | The server's root, and the first users of the general kept collections |
| `foldkit-surface`'s `Projection` and `ModelRef`; `modifyFields` | A projection is an expression; `ModelRef.set` is an installation; `modifyFields` is a transition's writes |
| `foldkit-sync`'s journal and outbox; `packages/successor`'s event-sourced machine | The store's commit sequence and pending list |
| `packages/successor`'s `Block` and `Surface` modules | Removed |

**What it costs, and the answer to each.**

- **One model as a bottleneck.** A commit shares every untouched part with the state before it and costs what it wrote, not the model's size (**measured**: a one-row step is flat from 1,000 to 100,000 rows). What does go through one door is ordering: every commit is in one sequence. Input that arrives 120 times a second and decides nothing (a pointer moving) must not be a commit, which is why what only the host knows stays in the host.
- **Privacy of local state.** A machine's region is written only by its own transitions (next section), and a view function receives only the placement it is given, so reach is decided by what is passed, as with any function. Nothing is private from a devtool or the journal, by design.
- **Splitting the code of a store.** The store is data and needs no code to hold a region. A region whose machine has not loaded is held as the plain value its Schema encodes, and its transitions arrive by Message. `Machine.lazyChild` is **built** for the machine half.
- **Type-checking.** The root Schema's type is the product of every region. A placement is typed against its own region, so only assembly sees the whole. Unmeasured; W12 item 39(f) is the fixture.
- **State nobody else should see, and state nobody should keep.** A draft in an open dialog is a field of the state that exists only while the dialog is open (next section). Hover is the host's.

## The tree of typestate machines

The maintainer's first goal is a "tree of type State machines", and his account of the model is that its type is "a type state of all of the subtree of type states". This section says what that tree is, what holds today, and four things found by running it that the second revision did not know.

**What the tree is.** A machine is a part of the model. Its state is one of a set of named states (MetaKit calls them phases), each with its own fields, and each transition says which state it leaves and which it enters. A machine's children are machines placed at fields of its states: under a field, over each row of a keyed list, or inside one named state. The root machine is the whole model. So the tree is the model's Schema, and it is the structure of four things at once:

- **State.** A region exists while the state that holds it does. Leaving `Editing` drops the draft, because the draft is a field of `Editing` and of nothing else.
- **Rendering.** `h.match` over a machine's state has one case per named state, and inside a case the view is handed that state's fields and only the intents that can leave it.
- **Data.** A read whose parameters come from one state's fields is wanted exactly while the machine is in that state.
- **Code.** The transitions that leave a state are what a page in that state can send, so they are what its chunk holds.
- **Work.** What a state says is running starts when the state is entered and is interrupted when it is left.

A view is not part of the tree. One machine has any number of views or none, a view may take pieces of several machines, and moving a view moves nothing. The tree says what is true and what may happen; a view says what is shown.

**How a parent and a child talk.** Three channels, each typed, each a substitution, and none a prop or a callback.

*proposed*

```ts
const Quantity = Machine.make({
  state: Schema.Struct({ qty: Schema.Int }),
  reads: Schema.Struct({ stock: Schema.Int }), // facts it needs and does not own
  emits: { Changed: Schema.Struct({ qty: Schema.Int }) },
  transitions: ({ state, reads, emit }) => ({
    Add: {
      when: Ord.lt(state.qty, reads.stock),
      apply: [set(state.qty, Num.add(state.qty, 1))],
      emit: [emit.Changed({ qty: Num.add(state.qty, 1) })],
    },
  }),
})

const Line = Machine.make({
  state: LineState,
  parts: ({ state, send }) => ({
    picker: Machine.lift(state.picker, Quantity, {
      reads: { stock: state.stock }, // down: the parent supplies expressions
      on: { Changed: send.Reprice }, // up: a child's record runs a parent transition in the same commit
    }),
  }),
  transitions: ({ state, on }) => ({
    Reprice: on(Schema.Struct({ qty: Schema.Int }), ({ input }) => ({
      apply: [set(state.total, Num.mul(state.price, input.qty))],
    })),
  }),
})
```

- **Down, by reads.** A child declares the facts it needs and does not own. The placement supplies each as an expression over the parent. Nothing is copied, so nothing has to be kept in step: the child's guard reads the parent's `stock` where it lives. This is `#701` §7's "a feature that declares the observations it needs", which row 85 leaves to this stage.
- **Up, by emitted records.** A child emits a record. The placement may name a parent transition that takes it, and the two steps are then one commit (the "steps taken together" of row 28). A record the placement does not take goes on up, and at the root it goes to a handler that a Layer supplies.
- **Across, by the store.** Two machines that are not parent and child do not talk. Each reads projections of the store, and a transition that must change both is a transition of their common ancestor that runs one of each together.

A parent never writes a child's fields. It runs the child's transitions. That is the rule that makes the child's named states mean something, and today nothing holds it (finding 2 below).

**What running it found** (`packages/metakit/.rsketch2/`, 2026-12-05):

1. **A machine placed over a keyed list now steps in flat time.** `Add` placed by `Machine.each` takes 64 µs at 1,000 rows and 79 µs at 100,000, and reports one write: the field `qty` of the row keyed `r50000`. The second revision **measured** 2.2 ms and 404 ms and a whole-list write, on the code before another session's fix, which is in the working tree and not yet committed. `each` also now reads the key from the list's declaration.
2. **A parent can move a child to a state the child has no edge to.** A checkout with states `Idle`, `Paying` and `Done` and edges `Idle → Paying → Done`, placed under `app.checkout`: a parent transition that writes `state.checkout.step` to `Done` compiles and steps from `Idle`. The child's diagram says that cannot happen. Needed: a write whose target lies inside a placed machine's region is refused where the transition is built, unless it is that machine's own transition.
3. **A placed machine loses its named states.** `Machine.phaseTable` answers for the checkout alone and throws for the parent that holds it ("no transition of the machine was built with from"): `Machine.lift` returns plain transitions and drops the edges. So today the tree is a tree of machines whose states are named only at the leaves, one at a time. Needed: a lifted transition keeps its edges, addressed by the path it was lifted along.
4. **A child cannot live inside one state of its parent.** With `session` a union of `Anonymous` and `SignedIn { user, checkout }`, `Path.from(Root).session.checkout` is a type error, so `Machine.lift` has nowhere to place the checkout. Lifetime by state, the first bullet above, cannot be written. This is W12 item 6 (focus through a variant), which the plan lists as not started and this design now depends on.

A fifth, read in the source and not run: `Machine.each` builds a write below a row's top level, and a write to a keyed list inside a row, as an opaque node that runs the child's step (`machineEach.ts`, `steppedField`). An opaque node has no SQL, no proof and no loadable form. So "placing is substitution" is true of a row machine that writes its own top-level fields and not yet of one that writes deeper.

## The pieces

| Piece | What it is | State |
|---|---|---|
| **Model** | One value whose type is the tree of named states, in roots that each have one authority, changed only by commits | Designed here; its parts are built |
| **Machine** | A part of the model: its named states, what each holds, a start value and transitions. The unit you write and reuse | Built in MetaKit; named states do not survive placement and cannot hold a child |
| **Expression** | A typed formula over the model. A stored field is one and a derivation is one; a derivation is a member of a machine or a `const` | Built; derived members are designed |
| **Placement** | A machine at a place in the store: typed handles to its fields, its transitions ready to send, the reads its parent supplies and the records its parent takes | Half built |
| **Intent** | A transition with its input filled by expressions. What a control sends | Designed; probed below |
| **Read** | A query with its parameters filled by expressions | Built on Foldkit, differently shaped |
| **View** | A tree of markup whose changing parts are expressions, intents and reads | Designed here |
| **Binding** | One changing place in a mounted view: an expression and a target | Built, small |
| **Commit** | One atomic change everyone sees: a version, what changed, what was emitted | Built, partial |
| **Demand** | What must be running for the current model: the reads, the subscriptions and the work its states say is in flight. A derivation | Designed here |
| **Layer** | Effect's Layer, unchanged. It supplies whatever runs effects | Built in Effect |

Four of these carry the design and need more than a row.

**A placement is what a view is written over.** Issue `#612` names five pieces: Block, Machine, Surface, Layer and commit. Its comment of 2026-11-28 14:59 asks for fewer: "derive the Block abstraction… rather than making every component an application", and lists what a Block reduces to: "Placement = Block + optic + instance identity/lifetime policy". This sketch follows that comment, and goes one step past the second revision: **there is no Block in MetaKit UI, as a type or as a word.** The unit you write and reuse is a machine. A widget in a library is a module that exports a machine and one or more view functions over its placement, and everything a consumer needs to know about it (its fields, its intents, the reads it asks for, the records it emits, the Layers its handlers need) is in the machine's type. What was missing is the placement as a value.

The word is dropped because the repository already uses it for something else that does need a name. `packages/composition`'s Block is a kind of content an editor may put on a page: a name stored in a document, a props Schema, regions, and words for the person choosing it. It holds no view and its name is persisted, so renaming one is a content migration. That is a catalog entry, and it stays: on this design it is a name, a props Schema, an optional machine for a node with state (placed over the document's nodes by `Machine.each`, as `Bundle.withEach` places it today) and a view per vocabulary, with the page drawn by an `h.each` over the nodes and an `h.match` over the catalog's kinds. A catalog entry is also the natural place to cut code: a kind's view and machine load when a document first holds one. The reasoning for each use is in the review note.

A placement gives a view two things: `state`, a handle whose members are the machine's fields as expressions over the whole application's state, and `send`, one function per transition that returns an intent. A machine can be placed three ways, and a view function cannot tell which:

- at the root (`Machine.place(Counter)`);
- under a field of a parent (`Machine.lift`, **built**);
- over each row of a keyed list (`Machine.each`, **built**), where the placement of one row also carries that row's key.

A reusable piece of interface with state is therefore a machine and a plain TypeScript function from its placement to view terms. The function owns no state and registers nothing. Placing the machine is the only placement there is, so the state and the picture cannot be put in two different places. One machine can have several views, a view can take pieces of several placements, and moving a view moves no state: `#612`'s acceptance test "one counter mounted twice by domain key, with the view moved between branches without resetting state" is two calls of one function. **Built** today: `lift` and `each` return the lifted transitions only. **Designed**: they also return `state` and `send`.

**An intent is a call.** `send.SetQty({ qty: event.valueAsNumber })` is a transition applied to expressions, exactly as `Num.add(a, b)` is an operator applied to expressions. The register already decided that a mapping between environments "is the argument record of a call" (row 86), so nothing new is admitted: an intent is that call, kept as data. Because its input is expressions, it has reads of its own, and its guard with the input filled in is an expression a view can bind. The same value serves the button's disabled state, the server's refusal, the form a page posts with no script, an agent's tool and a test's step.

**A Surface is the parameter of a view function.** `#612` and the 2026-11-28 post define a Surface as what a piece of interface may read and which Messages it may send, with no markup. A placement is the widest Surface one machine offers. A narrower one, or one across several machines, is a record of expressions and intents that you pass instead. TypeScript's parameter type is its declaration, and the runtime can list what a view actually used. You give it a name (`Surface.of({ reads, intents })`) only when something other than your own view consumes it: an agent, an authorization check, a second renderer. This follows the post and Foldkit Plus's built `foldkit-surface`, not `packages/successor/src/surface.ts`, where a Surface is a list of slots.

**Demand is a derived value, and it is the resume slice asked of another root.** Which rows must be loaded and which subscriptions must be running is the part of the server's root that two things read: the projections something is observing, and the guards and writes of the transitions that can be sent from the current state. The second revision derived demand from the view alone. That left three cases wrong: an agent or a test has no view and still needs the rows; two renderers of one application would ask for different data; and a guard that reads a server row (`stock`) needs it whether or not anything shows it. Observation is the general fact, and a mounted binding is one observer among several. The same formula over the browser's root is the state a resumed page must carry, so the two analyses are one (W12 item 14). The set has a third kind of member besides reads and subscriptions: the work a named state says is in flight ("The foundation: one model", statement 3). The runtime keeps one Effect fiber per member of the set and stops it when the member leaves. No view evaluation starts a request, and a route needs no loader.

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

const rows = Machine.each(cart.lines, LineMachine)

const CartMachine = Machine.make({
  state: Cart,
  start: { lines: Keyed.empty(Lines) },
  transitions: { ...rows.transitions, Remove },
})

const total = Arr.sum(cart.lines, line => Num.mul(line.price, line.qty))
```

`Arr.keyed` declares that the list has one row per `id` and is held as a table (`Keyed`, row 143). `Machine.each` reads that key from the declaration and rewrites the row machine's `Add` into a cart transition whose input is the row's key. With two rows, `a` below its stock and `b` at it, dispatching `Add` for `b` is refused with the guard as the reason. Dispatching `Add` with no key is a type error.

Stepping `Add` for `a` reports one write, `{ kind: 'keyed-field', path: ['lines'], key: { field: 'id', value: 'a' }, field: 'qty' }`.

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
3. **A row machine placed by `each` must step as a keyed write does. Fixed in the working tree, not yet committed.** The second revision **measured** 2.2 ms at 1,000 rows and 404 ms at 100,000 with the whole list reported as written. Rerun on 2026-12-05 after another session's fix: 64 µs and 79 µs, and one field of one row reported. What is left is the fifth finding of "The tree of typestate machines": a write below a row's top level goes through an opaque node.
4. **`each` restated the key. Fixed in the same change:** `Machine.each(list, child)` reads the key `Arr.keyed` declared.
5. **A transition with no input declares one.** `input` is required, so the counter writes `input: Schema.Struct({})`.
6. **Every transition restates the schema**, and a field handle is a separate call (`Path.from`). Needed: the `transitions` builder on `Machine.make`, as `Machine.phases` already works. Item 39(b).
7. **A machine with children has no start.** `Machine.compose` takes no `start`; `Machine.make` takes one and no `children`, so the cart above spreads the lifted transitions by hand. Needed: one constructor with `parts` and `start`. `compose` also names a child's transitions by joining two strings (`${Name}${tag}`), which rule 22 forbids; a placement reaches them by value.
8. **Footprints are coarser than the step.** `Graph.analyze` says `Add`, which writes one row's `qty`, reaches both `total` and `count`. `count` reads the list's membership and no field. Item 2's four classes, which another session was building while this was written, and item 3 decide this.
9. **Tags are written as text** (`Eq.is(state.checkout.step, 'idle')`). Item 32 fixes it.
10. **A formula over a row is declared apart from the list.** `Aggregates.sum(CartItem, …)` and `Arr.sum` are two entries for one fold. Items 1 and 24, row 26.
11. **A placed machine keeps its named states.** `Machine.lift` and `each` return plain transitions, so the parent has no phase table. Needed: the edges carried through the lift. Item 5, widened.
12. **A machine placed inside one named state.** No path leads into a variant's fields. Item 6.
13. **A region has one writer.** A parent's write into a placed child's region is refused where it is built. In no item.
14. **A machine's `reads` and `emits`, and a placement that supplies the first and takes the second.** Row 85 leaves it to this stage; the constructor is MetaKit's. In no item.
15. **Named states declared by the machine, each holding fields and children.** `Machine.phases` names the states of one field of a struct that already exists. Needed: `states` as the machine's own shape, so the Schema is derived from the states and a child can be a member of one.
16. **Derived members.** A derivation declared on a machine and read through its handle as a stored field is, with a write to one a type error and a cycle refused. In no item.
17. **What a state runs, and what answers it.** A description of work attached to a named state, with the transitions that may answer it named by value and checked to leave that state. Replaces item 39(e).
18. **A derivation's status.** One type for a value that may be behind, waiting or failed, used by a server read and by a derivation run later alike. In no item.

## What a view is made of

A view is data, built once. The function that builds it runs once, with handles standing for the state's fields, and returns a tree. This is how MetaKit's transition builders already work (`({ state, input }) => [...]` runs once), and it is what makes the lookup static.

*proposed*

```ts
type View<Env, V extends Vocabulary> =
  | { _tag: 'Term'; tag: TagOf<V>; props: Record<string, Static | Expr<Env>>; on: Record<EventOf<V>, Intent<Env>>; children: ReadonlyArray<View<Env, V>> }
  | { _tag: 'Text'; value: string | Expr<Env, string | number> }
  | { _tag: 'Match'; on: Expr<Env, Tagged>; cases: Record<TagOf<Tagged>, View<Env, V>> }
  | { _tag: 'Each'; rows: Expr<Env, KeyedRows<Row>>; row: View<Env & Bound<Row>, V> }
  | { _tag: 'Opaque'; reads: ReadonlyArray<Expr<Env>>; draw: Draw<V> }
```

These are the view language's own nodes (rule 8 and row 40: a language of another shape has its own representation and shares expressions, not nodes). Every changing part is a MetaKit expression, so every MetaKit reader works on it.

Nothing in the nodes names a host. A tag, its properties and its events come from a vocabulary `V`, which is a type parameter, and HTML is one vocabulary. The second revision wrote `tag: Tag`, `attrs`, `EventName` and a `draw` that returned a `HostNode`, which is the DOM's shape under general names; `h.div` and `onClick` in the examples above are the HTML vocabulary's builders and not the view language. `Match` and `Each` are the only structure a host must understand, and both are stated in terms of the store, not of nodes.

A bare number is shown as its digits. A price or a date reaches the screen through an operation that formats it (`Num.format(total, currency)`, proposed), whose implementation the host's Layer supplies, as any foreign operation's is. Without that, every price on a real page would be an opaque region. Formatting operations are not in any MetaKit item.

- **A branch on state is a term.** `h.match(state.route, { Home: …, User: … })` over a tagged union requires a case per variant, and inside a case the variant's fields are in scope. Over a machine's named states the case is handed a placement narrowed to that state: its fields, and `send` holding only the transitions that leave it, so a `Logout` button in the `Anonymous` case is a type error (`#612`, 2026-11-28 15:05, §6; W12 item 5). The narrowing is about what the view may offer. Admission still checks the state when the Message arrives. `h.when(cond, view)` is `h.match` over a boolean.
- **A list is a term.** `h.each` holds one row template. The row's expressions are bound to the row, so one cannot be used outside it. A transition's constructor already refuses a guard, a write or an emit that reads the element of a fold it is not inside (**built**, `transitionMake.ts`); the view's constructors need the same check, and the row's type says it on the line.
- **An event's fields are an environment.** `h.input({ value: state.draft, onInput: event => send.Edit({ value: event.value }) })` runs its function once, with `event` standing for the event. `event.value` is an expression over a small typed record the vocabulary declares for that event, never the host's event object. So a cold page fills an input with no closure, and the same view works on a host with no DOM. This is the successor's own small language over item 23's substitution.
- **A closure is allowed, and visible.** `h.opaque(reads, draw)` draws a region with ordinary code. It redraws when a declared read changes, and its reads are a promise nothing checks, as `Transition.opaque`'s are.

**How it reaches the browser.** Once per placement kind, the tree is split into three tables, all derived:

- a *template*: the static markup with a numbered anchor at each changing place. The server writes it as HTML with the values filled in; a fresh mount clones it;
- a *binding plan*: for each anchor, its target (one text node, one attribute or property, or one keyed range) and its expression;
- an *event plan*: for each control, its intent.

**What it costs.** A static part costs nothing after the first draw. A binding costs its expression, one entry in the path index, and one reference to its anchor per mounted instance. So memory grows with bindings times rows, where a view function costs nothing until it runs. On a page with few bindings the index may cost more than a redraw; that is gate G13.

**Without script.** This is the HTML vocabulary's lowering of a fact that is not about HTML: an intent whose input is known when the page is written, or is collected by controls the host draws itself, can be sent with no program running on the client. In HTML that is a `<form>` posting the transition's Message, or a link for a navigation. It is the default output of `h.button({ onClick: intent })`, written from the same event plan. The server runs the same step and renders the next page. This is **built** on Foldkit with end-to-end tests (`docs/progressive-enhancement.md`, three Playwright tests).

What each kind of control becomes, with nothing extra written:

| In the view | With no script |
|---|---|
| A button whose intent's input comes from the store or the row | A form with one button; the Message's tag, the row's key and an id that survives a retry are hidden fields |
| A link (`to: send.Go(route)`) | An `<a href>` printed from the route |
| A form whose submit intent reads its fields (`event.fields.title`) | The same form; each field's `name` is the path the intent reads |
| A filter, a sort, a page number | A GET form or links, when the value is part of the route |
| A field's rules | The Schema's checks as `required`, `min`, `max` and `pattern`, and the same checks on the server |
| A guard that is false | The button written `disabled`, and the server's refusal rendered on the next page |

**Where the store lives between two requests** is the one thing this needs that a scripted page does not, and the second revision did not say. With script the browser holds the store. Without it, each root must be somewhere the next request can find it. So a root declares one of four places, once: the URL (the route and anything a link should carry); the server (rows, a session); the page (a small root posted back in a signed hidden field with every form); or script only (it starts again on each page, and the build says which intents read it). That is one declaration per root, not per control, and it is why "no extra authoring" is true of intents and not quite true of an application.

**Where it stops.** An intent whose input only a running program can supply has no such form: a drag position, a value on every keystroke, anything from a timer or a subscription. Live updates do not arrive. An optimistic update has nothing to predict with, so the page waits for the server. A dialog opens only if its state is in the URL or the vocabulary lowers it to an element that opens by itself. Focus after a post is wherever the browser puts it unless the next page marks a target. The build lists the intents with no form, and the view gives each a fallback or marks it script-only.

## What happens on a state change, end to end

The press on `+` for row B, in order. Each step says what exists.

1. **The event becomes a Message.** One listener on the root finds the pressed element's entry in the event plan, which names the intent and the row's key and incarnation. Its input expressions are evaluated against the event and the current state. **Built** for keyed targets in `packages/successor` (`StaleTarget`); a delegated listener is **built** on Foldkit in `packages/ssr/src/binder.ts`.
2. **Admission.** The input is decoded against its schema. The guard is evaluated against the current state. A refusal is a typed value with its reason and nothing is published. **Built**: `evaluateStep`.
3. **The step.** The writes are computed against the state before the step, all at once. The result shares every untouched part with the old state. **Built**. A keyed write on a `Keyed` list reads and replaces one row: 6 to 11 µs at 1,000 and at 100,000 rows (**measured**, item 42). Through `Machine.each` it takes 64 to 79 µs (**measured** for this page, with the uncommitted fix).
4. **The delta.** The step reports which paths actually changed: a field, a list's membership, one field of one keyed row. A write that sets a value to what it was reports nothing. **Built**: `Machine.stepObserved`.
5. **The commit.** The new state and its version are published together with the delta and the emitted records. Observers never see half of it. **Built** for the event-sourced machine with journals (`packages/successor/src/eventSourced.ts`); **designed** as the general protocol (`#612` §5).
6. **Selecting the derived values.** A path index built once maps the changed paths to the expressions that read them. **Built**: the trie in `@doeixd/metakit/graph`. Only expressions with something watching them (a mounted binding, a control's guard, a read's parameter) are kept at all; the rest are computed when first asked for.
7. **Updating each one.** For this transition and this derived value there is a **change plan**: an answer worked out ahead of time, one of *unaffected*, *preserved* (the write provably leaves it equal), *delta* (a cheaper update from the old value), or *recompute*. `total` gets a delta: add `price × 1`. Row B's `lineTotal` is recomputed, which is one multiplication. **Built**: O(1) sum and count deltas (`@doeixd/metakit/aggregates`). **Designed**: the change plan (items 3 and 21). Where no plan exists the value is recomputed and compared with the old one.
8. **Stopping.** A derived value whose result did not change stops there. Nothing that reads only it is visited.
9. **The bindings.** Each changed value maps to its mounted targets. **Built** in miniature: `packages/successor/src/surface.ts` holds five slot kinds and reports which were evaluated and which patched.
10. **The patch.** Structure first (rows inserted, removed, moved), then leaves, each once. All values in one paint come from one version.
11. **After the commit.** The demand is reconciled: a fiber starts for each member that joined the running set and is interrupted for each that left. A handler's result comes back as a new Message, one of the transitions that leave the state that asked for it. Emitted records with no answer go to their handlers, which Layers supply. The step never ran an effect and never started a fiber.
12. **Later, where marked.** A derivation marked as allowed to run later is given its turn when the frame has time, against the version it was scheduled for or, if commits arrived meanwhile, moved forward by their deltas. Until then its status is *behind*, which was patched in step 10 like any other value.

**The claim, as a count** (`#612` §10): among 1,000 rows, this press costs one step, one row read, three or four expression evaluations, and three or four DOM writes. Zero for the other 999 rows. Zero view calls. Zero writes to the disabled property unless the row reached its stock. **Hoped**; `packages/successor`'s Todo fixture asserts the binding half of it for five slot kinds, and item 42's `keyed-reads.test.ts` asserts the row-read half for a hand-written keyed write.

### Against Solid, operation by operation

The goal is "potentially faster than Solid". Solid is the right bar because it already does what steps 6 to 10 describe for drawing: a write reaches the text nodes that read it and nothing else. So the claim cannot rest on fine-grained drawing. It rests on three things Solid does at run time and this design does before, and it is at risk from two things this design does and Solid does not.

**Work Solid does that this skips.**

- *Finding out what reads what.* Solid learns a binding's dependencies by running it, and builds one tracked computation per binding per row when the row is created, each with its own subscriptions to tear down. Here the lookup belongs to the row template and is built once; a row holds an array of anchors.
- *Re-running a derived value to learn it did not change.* Solid's memo over a transfer between two rows runs and compares. A change plan marked *preserved* does not run.
- *Recomputing a fold.* A Solid memo that sums or filters 100,000 rows re-reads them when one changes, unless the author maintains the aggregate by hand. A kept value takes a delta.

**Work this does that Solid does not.**

- *Interpreting.* Solid's compiler turns a binding into a closure that assigns one property. Here a step and a binding are trees walked by an interpreter. **Measured** today: 6 to 11 µs for a hand-written keyed step and 64 to 79 µs for one placed by `each`, A signal write was not measured here. The figure quoted under row 35 bounds it: Solid's whole update of every tenth row of 1,000, a hundred writes with their DOM work, is 2.8 ms of script at four times slowdown, so about 7 µs a row at full speed with drawing included. For one press nobody will notice the difference. For an operation that changes a hundred rows it is the whole budget.
- *Bookkeeping per commit.* A new version of a persistent store, a delta list, an index walk per changed path and a plan lookup, on every commit, including the ones that change one text node.

**So where each stands, by the rows of js-framework-benchmark** (the public benchmark both Solid and Effect UI report against). None of this is measured; the column says what the design predicts and why.

| Operation | Expectation | Why |
|---|---|---|
| Select one row | Level | One class changes in each; Solid has `createSelector` for exactly this |
| Update every tenth row of 1,000 | At risk | One transition over a fold: a hundred interpreted row writes against a hundred signal sets |
| Swap two rows | Level | A keyed move in each |
| Remove one row | Level | One range removed |
| Create 1,000 or 10,000 rows; replace all | At risk on the step, ahead on the mount | The store is built by an interpreted fold; the rows are cloned from one template with no per-binding computation |
| Append 1,000 to 10,000 | As create | |
| Clear | Level | |
| Memory after 1,000 rows | Likely ahead | Anchors, not computations |
| Startup | Behind until a page resumes | The interpreter and the index are script Solid does not ship |

And by the fixtures where the design is meant to win: one row changed among 100,000 with a displayed sum, a filtered and a sorted collection (the fold is the cost, and Solid pays it); a transfer between two rows with a displayed total (preserved); a chain of derived values fifty deep with only the last one shown (equality stops both early, so this one shows whether plans beat comparing, which row 135 says is unsupported).

**What follows for the plan.** Interpretation as the only way to run cannot be the position of a design whose goal names Solid. The second revision moved lowering a step to a plain function out of the slice once resuming no longer needed it. Speed needs it for a different reason. So: the interpreter stays the reference and the default, and nothing is required to run a program (rule 10). A build step that lowers a step and a row template's bindings to plain functions (W12 item 13) is in Cut B, held to the reference by G3, and "faster than Solid" is measured and claimed with it on. If the interpreted numbers win anyway, it is dropped with the measurement that says so.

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

- **Which reads a screen needs is the demand**, an expression of the state. "What does `/cart` need" is answered by evaluating the demand for a state whose route is `/cart`: the conditions under which each projection is observed and each transition can be sent are evaluated, and nothing is drawn. A consumer with no view (an agent, a test) states what it observes as a Surface and gets the same answer. The same evaluation serves preload on link intent, the server's read, and the resume plan. **Designed**; the piece that orders reads is **built** (`queryReadiness` of `@doeixd/metakit/graph/readiness` says whether a read is ready and which parameter paths it lacks).
- A read whose parameter reads another read's result waits for it and starts the moment it arrives; independent reads run together in one batched request. **Built** on Foldkit for the batch (`packages/remote`: 556 rows in one POST, **measured**, source `docs/direction.md`). Server reads are not yet parallel there.
- The answer arrives as row changes: per key, the row before and the row after. Row changes are a commit too, with a version, and flow through steps 6 to 10 above. A filtered or sorted list in the view is kept from those changes, one row re-tested, not the list rebuilt. **Built** for Remote's lists by a keeper written per kind of definition (`packages/remote/src/maintained/`); **designed** in general (item 24).

Rows the server owns are not copied into a machine's region. They are the server's root of the store, with its own revision, and expressions read it as they read any other. One paint shows one commit of the whole store.

**No loaders, and no separately authored resource graph.** `docs/direction.md` records the first decision: a route that fetched would be a second cache. `#679` proposes a resource graph written beside the view. This sketch keeps `#679`'s rules (no view evaluation starts I/O; demand is a projection of committed state; a late answer is rejected by its lease, not only by interrupting a fiber) and declines its authored graph, as a second way to say what a read's parameters already say. A subscription (a live feed, a timer) is demand of the same kind: it is active while a condition on the state holds. What would change this: a dependency between reads that cannot be written as "this read's parameter reads that read's result".

**A mutation.** An intent whose authority is the server (`Dispatch` policy, `#636`) does three things:

1. **Predicts.** The same transition runs locally over the base plus the ordered list of pending intents. Emitted records are not delivered. The prediction and the real change are one definition, so they cannot drift. **Built** on Foldkit as derived optimistic layers (`packages/remote/src/optimistic.ts`, `replay.ts`); the "one transition is both" form is **designed**.
2. **Sends** the Message with an id that survives a retry.
3. **Receives** the disposition and, in the same response, the fields of every declared read the write reached. **Built** and **measured** on Foldkit (posting went from 2 requests to 1). What is new: the server decides which reads to carry *before* it writes, from the transition's footprint against each read's dependencies (`reaches`, **built** with one caller; item 3).

A rejected intent is dropped from the pending list and the visible state is refolded. Nothing is undone.

**The server** handles a request in a fixed order: decode the URL into a start state; check who is asking; evaluate the demand; run ready reads together and dependent reads as their inputs arrive; render once; write the envelope. A posted form adds one step before the demand: run the Message's transition. Rendering once and never re-parsing its own output is what an own runtime adds over today's three renders and a re-parse (**hoped**; the three renders are **built** fact, forced by upstream).

**Streaming.** The view is written to a sink that accepts pieces, from the first version, so streaming is never a rewrite. Beyond that it is not in the slice. The old decision's two conditions stand as written in `docs/direction.md`: a page that declares a no-script fallback arrives complete and in order; and nothing is built on the claim until a page with a slow read below its first screen has been measured. The case for reopening is sound on paper: a region waiting for a read is a binding target filled later, in any order, with no second render. It is **hoped**.

## What a definition gives, and where information is lost

The goal: "preserves lots of information, so it can save work and potentially be resumable, and things can compile away". This is the ledger of it.

**Read from the definitions, with nothing run:**

| Derived | From | State |
|---|---|---|
| What a transition reads and writes, by place, as must, may or unknown | The transition | Built (`footprint.ts`, in progress) |
| Which projections a transition can change | Footprints and the path index | Built, coarse: it says a write to one row's field reaches a count of the rows |
| How to update each from the change: untouched, preserved, by a delta, or again | A transition and a projection | Designed (items 3, 21) |
| The row template, the binding plan and the event plan | The view | Designed here |
| The form a control takes with no script, and a field's HTML constraints | The intent and the input's Schema | Built on Foldkit; designed here |
| SQL for a projection over server rows, and a check constraint for a rule | The expression | Built |
| A proof that a transition keeps a rule, or the input that breaks it | The transition and the rule | Built for the supported fragment |
| The diagram of named states and what is reachable | The machine | Built for one machine |
| The Messages a page can still send, and the state they need | The event plan and the transitions | Designed (item 14) |
| The rows a screen needs | The same analysis over the server's root | Designed |
| A chunk of code per Message, found by hash | The transition | Built for transitions in the integer profile |
| An agent's tools and their availability | The intents and their guards | Built on Foldkit |
| A test's steps and generated sequences | The machine | Planned (item 16) |

**Where information is lost**, each a place where a function is run and cannot be read:

- `Transition.opaque`: an ordinary handler. Its footprint is everything unless the author narrows it, and the narrowing is trusted. 8 of `domains-plus`'s 39 Messages.
- `h.opaque`: a drawn region. Its reads are trusted.
- **`Machine.each` itself**, for a write below a row's top level (the fifth finding above). The framework's own composition should never be a place where information is lost. This one is a defect to fix, not a boundary to accept.
- **What answers an emitted record.** A handler is an Effect, which is right: effects belong at the edge. But nothing declares which Messages its result may come back as, so the set of Messages a page can still send widens to all of them (item 39(e)). Row F closes it: work with a result is a state, and its answers are the transitions that leave the state.
- A formatting or host function with no operation behind it, which forces an opaque region.
- Plain TypeScript in a view function is not lost: it runs once, when the view is built, and its result is static.

## Compiling is a function over the application's value

The maintainer's statement (2026-12-05): "Because we preserve so much information, we should be able to have very small bundle sizes after a few transforms. We don't have to have a separate compiler like Solid does in Vite because it's almost Lisp-like. We have all the data defined in JavaScript. We can just pass it to a function, which can compile it down, or provide it as a layer or a service… It's theoretically like Marko 6. We have just as much information, if not more. We have semantic information as well on top of that and it's all in TypeScript… We could just literally pass everything, our entire app, to a function and optimize it or we could just render it as is."

**The principle.** An application here is a value: machines, derivations and views, each a tree of data. That value is its own syntax tree, so there is nothing to parse and no second language to compile from. Optimising is an ordinary function from the value to a smaller program. Running the value as it is and running what the function returns read one definition, and a test holds them to the same answers (G3). A bundler plugin does not compile anything. It decides when the function is called and where its output is written.

There are three ways to run one application, and they differ only in when the function runs:

| Way | When | What it gives | State |
|---|---|---|---|
| As it is | Never | The interpreter walks the value. Nothing to build; the reference (rule 10) | Built |
| Prepared | In the process, at start | The function returns closures: a path is a property lookup, a step is one function. Faster, no smaller. For a server, a test, development | Built for an expression (`Interpreter.prepare`); designed for a step and a binding |
| Emitted | At build | The function returns modules as data, which the plugin writes: one per Message, each importing only what it calls. Faster and smaller | Built for a transition's definition (`loadables()`); designed for the rest |

*proposed*

```ts
import { Compile } from '@doeixd/metakit-ui/compile'

// A function over the application's value. No plugin is needed to call it.
const program = Compile.app(App, view, { vocabulary: Html })

program.template // the static markup, as data
program.modules  // one per Message: its lowered step and the bindings it can reach
program.report   // what was dropped, what stayed interpreted, and why

// The same choice as an Effect Layer: the application does not know which it runs on.
const Live = Dom.layer.pipe(Layer.provide(Compile.prepared(App, view)))
const Reference = Dom.layer.pipe(Layer.provide(Compile.interpreted))
```

`loadables()` of `@doeixd/metakit/vite` already works this way for one kind of definition: the plugin calls a function on each transition and writes what it returns. The proposal is that this is the only shape a build step ever has.

**Against Marko 6 and Solid.** Solid's compiler turns JSX into DOM instructions and leaves the reactive graph to be found at run time. Marko 6 goes further, and is the right comparison. By its own documentation it uses "compile-time analysis" of `.marko` templates, decides what is interactive from the tree of state a template declares, produces "no client-side JavaScript" for static content, and describes itself as a "streaming, resumable, optimizing compiler" (markojs.com, read 2026-12-05; its source was not read, and the pages state no limits and no sizes). So Marko already does from syntax two of the things this design wants: it leaves static regions out of the script, and it resumes.

What it reads is a template: which variables a tag declares and which expressions read them. What it cannot read is what an assignment means, because the right-hand side is JavaScript. Here that is data too. These are the transforms that follow from the difference, each needing something a compiler of syntax does not have:

| Transform | Needs |
|---|---|
| Leave out a transition no Message on this route can reach, and the states only it enters | The machine's edges and what each control sends (item 14) |
| Write the binding plan and the event plan with no tracking at run time | Footprints: what each transition writes and each derivation reads (item 2) |
| Leave out a derivation's update for a transition that provably does not change it | The transition's writes and the operation's laws (items 3, 21) |
| Work a derived value out at build, or on the server, and ship the value | That it is pure and what it reads; a constant if nothing reachable writes it |
| Fold a chain of derived values nobody observes into one update | Derivations as terms that can be substituted |
| Move a derivation over server rows into SQL | The expression's SQL lowering (**built**) |
| Leave Effect's Schema off the page | The Schema is used at build to write the checks a step needs as plain data (**built**, item 41(i): the loaded counter holds no module of Schema) |
| Send a guard to the server and to a form's `disabled` and constraints from one definition | The guard as an expression |
| Leave an operator's implementation out of a page that never calls it | A module per operation (rule 14, **built**) |

**The limits, plainly.**

- **Effect is most of a small page today.** Effect's own modules were 71 to 82% of the bytes of three small uses (**measured**, W12 item 41). The counter that loads its definition and steps it is 33,072 bytes minified with no Schema; what share of that is Effect was not measured for this page, and by item 41's shares it is most of it. So "very small" is not reached by interpreting less. It is reached by emitting a step and its bindings as plain functions that import neither the interpreter nor Effect, with Effect arriving only when something on the page needs it: a handler with a requirement, a subscription, the full runtime after the first press. That is row 37's original position ("neither `effect/Schema` nor the kernel"), and this principle is the argument for returning to it. The second revision's estimate that the interpreted chunk would pass at about 10 kB of Brotli may still hold for the 20 kB bar; it does not make a page small.
- **A bundler only removes what is not imported.** It cannot see that a transition is unreachable or that an operator's law makes an update unnecessary. So the function must produce the smaller program itself, as modules, at build. Calling it in the browser makes a page faster and never smaller.
- **Output is data until the last step.** A lowered step is built as a tree and printed once, never by `eval` and never by pasting strings (item 13's constraint), so the same function serves the prepared way, where nothing is printed at all.
- **An opaque term stops every transform at its edge.** An ordinary handler is shipped whole with whatever it imports, and its reads widen what must be kept and sent. 8 of `domains-plus`'s 39 Messages are such handlers. `program.report` lists each one and what it cost.
- **Analysis is whole-application.** Reachability and what to keep are decided over every machine together, so a build's time grows with the application, and a change to one transition may change several modules. Hashes per definition (row 140) bound the rework; nothing bounds it yet in code.
- **More information is not automatically less code.** Marko has years of work on its output. This has a counter measured at 33 kB.

**What would prove it.** One measurement, taken before anything else in Cut B, with the method published:

- the **counter** and the **cart** of this page, each built three ways: as it is, with definitions loaded and interpreted, and emitted;
- for each: bytes of Brotli before the first press and for the first press, against the 20 kB bar; and the modules in each, by name, so Effect's share is seen and not inferred;
- the same two applications written idiomatically in **Solid** and in **Marko 6**, built for production, measured the same way;
- update time for the emitted cart against Solid on the rows of G19.

If the emitted counter is not under Solid's and the emitted cart is not within reach of Marko's, the principle is true and not yet worth what it costs, and the page should say so. This is gate G28, and it settles rows 36 and 37 with numbers.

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
| A parent writing a field of a placed child | Where the parent's transition is built | No: it compiles and steps (probed for this page) |
| A control offering a transition that cannot leave the current named state | The `send.X` line inside the `h.match` case | Designed; item 5 |
| A child placed without a read it declares, or with one of the wrong type | The placement line | Designed |
| A state that should not exist | It has no spelling: states are named variants | Built: `Machine.phases` |

Two holes this design does not close: the reads an opaque region or an opaque transition declares are trusted; and an intent's `id` is a `string` where a row's key is wanted, so a wrong string field type-checks unless the key's Schema is branded.

**What this rules out that Effect UI permits**, by class, with what each rests on. Effect UI's side is `docs/direction.md`'s reading of its source, except two cells that are my inference from how a view function works and were not checked against it: that a handler closes over its render's values, and that components redraw one at a time.

| Class of bug | Effect UI | Here | Rests on |
|---|---|---|---|
| A state that should not exist | A Model is any struct; an update is trusted | No spelling for it, and no edge into it | Named states. Holds for one machine; lost on placement today (findings 2 and 3) |
| A handler acting on what was drawn, not what is true | A handler closes over the values of its render | An intent's input is evaluated against the store when the event arrives | The view is built once; there is no closure to be stale |
| A late event reaching a new row that reuses a key | Not addressed | Refused by the row's incarnation | Built in `packages/successor` |
| A stale list of what a write invalidates | Named by hand: a query, an entry, a tag | Computed from the write's footprint | Footprints (item 2, in progress) |
| A prediction that differs from the real change | A patch function written beside the Command | One transition is both | Designed |
| A button enabled for something the server refuses | Two pieces of code | One guard, read by both | Built for the guard; the binding is designed |
| A frame showing two versions of state | One component redraws at a time | One paint shows one commit | Designed |
| A broken rule that no test happened to hit | Tests | A proof, or the input that breaks it | Built for the supported fragment; a `True` is only as good as rule 24's tests of the prover |
| The server's HTML and the browser's first draw disagreeing | Hydration re-runs every view | Nothing is drawn twice | Resume; short of its bars |
| A click before the script loads being lost | "Clicks and submits aren't kept" | The form posts | Built on Foldkit |
| A child written for another host | Fails when it mounts | A type error at the mount | Built for five slot kinds |

The table is the goal "more correct than Effect UI" made checkable. It does not cover what an opaque transition does, what a handler of an emitted record does inside its Effect, or two Messages whose handlers finish in an order nobody chose. The last is Effect's to structure and the store's leases to reject.

## Rendering on more than one target

The design on record is `#637` and it holds. In short: a view is written against a vocabulary, which is a typed set of tags. A host is one Effect service that implements a vocabulary. A lowering is a pure function from one vocabulary to another, and it carries each binding through, so one changed field still patches one target after two translations.

Three positions:

- **The slice has two vocabularies and four readers of one view.** The second revision gave it one vocabulary (HTML) and two hosts, and put a second vocabulary after the slice. A view language built against HTML alone will be shaped like HTML, and "renderer agnostic" is stated twice in the maintainer's goals. So the cart row's view is also written once in a four-tag semantic vocabulary (an action, a text, a field, a list) and lowered to HTML and to a terminal text plan, with each binding carried through (G21). The readers are the headless host, which is the test runner and proves the core imports no DOM; the string writer, which is the server; the DOM host; and the text plan. A second interactive host stays after the slice, as `#637`'s order has it.
- **Where the comparison with Effect UI stands.** It ships three working hosts and one view per host. This has a DOM renderer of 66 lines and a design in which one view reaches several hosts. The design is ahead and the code is far behind, and only G21 turns the first into evidence.
- **One service per vocabulary, not per slot kind.** `packages/successor/src/surface.ts` has five services (`Text`, `Checkbox`, …). That made a missing ability a compile error, which is the property to keep. Tags carrying their requirements in the view's type keep it with one host contract, as Effect UI's single `Host` interface shows is workable.
- **The four meanings of "capability" get four names before any of this is built** (`docs/direction.md`). Proposed: *ability* for what a tag or host can do; *code declaration* for `#378`; *child helper* for `#495`; *tool* for an agent-exposed Message.

An agent, a command line and a test are targets too. They consume a Surface directly and need no vocabulary. State that only the host has (focus, scroll position, a caret, text being composed) stays in the host and is never a field (`docs/state-model.md`).

## Sync, offline, branches and undo

One mechanism covers all four, and it is statement 4 of the foundation: **the visible model is a derivation of a base and an ordered list of pending intents, folded by the reference step with nothing started.** No version is copied to make it, and a kept derived value on it is the base's value moved by the pending intents' deltas.

- **Optimistic update:** one pending intent. Acknowledged, it leaves the list once the base includes its result.
- **Offline:** the list is stored. On reconnect each intent is sent again under its original id.
- **Branch:** a base checkpoint and a list of its own. State values are immutable and share structure, so a branch costs nothing until it writes. Promoting a branch submits its intents to the current authority. It never overwrites.
- **A transition that is not urgent:** the same construction for time. An intent marked as able to wait is applied on a branch, its derivations are worked out in pieces while the committed model keeps answering input, and the branch is promoted when they are ready or dropped if the user moved on.
- **History:** the journal of transitions and inputs, with checkpoints held on purpose. Looking at an old version replays from the nearest checkpoint.
- **Undo:** dropping a pending intent is always safe. Undoing a committed change is a new transition. Where one operation is claimed to undo another (item 36's retraction claim), the undo can be derived; otherwise you write it. An effect that left the process is never undone by restoring state.

**Built** on Foldkit: the outbox, replicated documents, typed refusals, and layers that rebase. Remote's reducer was checked against eight temporal laws in 42 cases, of which four are recorded as differences and one as a missing test (`docs/design/482-temporal-laws-MATRIX.md`). **Built** in `packages/successor`: journals, replay, atomic commits across streams. **Not built**: forking, branches, general undo, and a conflict policy per operation.

Which intents may be applied offline without asking a server is row 39, answered below.

## What the successor needs from MetaKit

Against W12's items and the decision rows, as of 2026-12-05.

| Need | Where | State |
|---|---|---|
| A step that reports what it changed | `Machine.stepObserved` | Built |
| A path index from writes to readers | `@doeixd/metakit/graph` | Built |
| Machines lifted under a field and over a keyed list | `Machine.lift`, `each` | Built; `each` flat in the working tree, opaque for a nested write |
| Named states (phases) with typed edges | `Machine.phases`; W5 step 5 | Built for one machine; dropped by `lift` and `each` |
| A machine placed inside one named state | Item 6 | Not started; no path into a variant |
| One writer per region | None | Not in the plan |
| A machine's declared reads and emits, supplied and taken by its placement | Row 85 | Not in the plan |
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

1. **`each` lowered to pinned writes with a keyed delta** (need 3 above). Built in the working tree on 2026-12-05. Left: a nested write without an opaque node.
2. **A loadable expression.** `Interpreter.load` takes a transition. A Message's chunk also carries the binding expressions that Message can reach, and a kept value's delta rule.
3. **Folds and custom operations in the page profile.** `metakit/safe-int-k3@1` holds neither, so the cart's `total` has no loadable form. Item 41(f) lists it as left.
4. **One constructor for a machine with parts and a start** (need 7 above).
5. **Steps taken together as one transition.** A logout that clears four placed machines in one commit (`#612`, 2026-11-28 15:05) is several placements' transitions run against one state with disjoint writes. Item 4 names it; nothing builds it.
6. **Demand as an expression.** The set of active reads is a collection-valued expression whose members sit under conditions. Item 24's operators are what would keep it; nothing says a read is a value an expression can hold.
7. **The tree's four needs** (needs 11 to 14 above): named states kept through a placement, a placement inside a named state, one writer per region, and declared reads and emits.
8. **Formatting operations** whose implementation a host supplies.
9. **An installation**: a commit an authority makes with a delta and no guard, beside a transition.
10. **The model's four needs** (needs 15 to 18 above): states declared by the machine and holding children, derived members, what a state runs and what answers it, and one status type for a value that may be behind.
11. **Which derived values to keep**, decided over all of a machine's transitions and what is observed, with an unobserved chain folded into the update of its last value (the post of 2026-12-01). Item 21 plans one transition against one value.
12. **A history**: a journal of transitions by hash with their inputs, checkpoints, a retention policy and redaction. `foldkit-durable` and `packages/successor` have journals; MetaKit has none.

## Proposed answers to the open rows

The first version proposed answers to rows 14, 17, 35, 36 and 39 and the open part of row 28. The second revision kept three, changed two and proposed three new rows. The third amended rows 35, 36, A and C and proposes rows D, E and F. Each is a proposal until the successor plan adopts it.

**Row 14. Keep an Effect UI adapter? No. Unchanged.** Close `#644`. An adapter can run a MetaKit transition inside an Effect UI `update`. It cannot give bindings, the slice or resume, because Effect UI's renderer draws a component and compares. Read again at `9a74c82` (2026-11-30): it still redraws the instance that received the message, its routes are still a flat union, a query still starts when its component mounts, and "clicks and submits aren't kept" before hydration. What to adopt outright is its test style, a `Scene` and a `Story` over the reference step, which answers question 5 of `docs/direction.md`. *Would change it:* a user who asks for an adapter, or Effect UI publishing a hook that patches below the component.

**Row 17. First application: the keyed cart, with one `domains-plus` gate inside it. Changed in one way.** The cart is built from a row machine placed by `each` and a checkout placed by `lift`, not as one flat machine. Reuse by placement is the design's second claim, and a flat cart would hide where it does not yet hold: the checkout's named states are dropped by the lift today. The rest stands: the cart carries a costly derived set (a filtered, a sorted and a grouped collection beside the totals), and the slice replays `domains-plus`'s two slow frames against the derivation engine alone, headless. `domains-plus` whole is the second application. *Would change it:* the replay being impractical because the page's derivations are not expressible (then that is the finding, and it ranks above any cart number).

**Row 28. The sequencing form. Unchanged, with one addition.** `Transition.sequence(a, b)` is a helper that substitutes `a`'s written values into `b`'s reads and yields one transition of simultaneous writes; it refuses by name where `a` holds an opaque write. Added: the form the successor needs more often is steps taken *together* against one state (missing item 5), which is the same helper with no substitution and the overlap rule already decided.

**Row 35. What speed is measured on. Changed: three gates added, one baseline's own figure used.** Fixtures and baselines stand: the cart at 1,000, 10,000 and 100,000 rows with the costly derived set; a transfer between two rows with a displayed total; a small page; a mostly static product page with one control; the `domains-plus` replay; against idiomatic Effect UI, idiomatic Solid, a hand-written update, and Marko 6 or Qwik for the resume page. Effect UI's own benchmark (its js-framework-benchmark README, 2026-11-26) reports 16.1 ms of script to update every tenth row at four times slowdown where Solid takes 2.8, and says why: "each message runs `update`, then the whole `view`". So Solid is the baseline that decides the claim, and Effect UI the one that shows the mechanism.

- *Blocks the slice:* the count gate; equality of every optimised path with the reference on generated Message sequences; the two resume bars; the keyed step reading one row; and, new, **the same counts however the application is cut** (G16).
- *Recorded, and gates the sentence:* wall-clock time against each baseline. The words "faster than" are not published for a fixture the successor did not win at p50 and p95.
- *Recorded with a ceiling set after the first run:* memory, proof time, bytes, type-check time.
- *Added by the third revision:* the rows of js-framework-benchmark, each reported against Solid whether won or lost (G19). The earlier fixtures are all ones the design is built to win. A claim about Solid that leaves out the benchmark Solid is known by would not be believed, and "At risk" in the table under "Against Solid" is where the design most needs a number.

*Would change it:* the count gate passing while wall-clock loses on the costly fixture. Then the bookkeeping costs more than it saves, and that is the result that matters most.

**Row 36. Who owns lowering. Changed.** MetaKit owns turning an expression or a transition into something a page can run, in both forms: the loaded definition that the interpreter runs (**built**) and a plain function (item 13). The successor owns the view's three tables and what goes in a Message's chunk. What changes is the order: the loaded, interpreted form is the cold path's default, and the plain function is built only if the measured chunk misses the bar or the step's time does. This reopens the part of row 37 that says the first press loads no kernel module; what it would rest on is one measurement, the Brotli size of a Message's chunk on the slice. *Would change it:* that measurement being over the bar. *Amended by the third revision:* that order is right for the cold path and wrong for the hot one. The plain function is built in Cut B for speed ("Against Solid, operation by operation"), whatever the chunk weighs. And for size: "Compiling is a function over the application's value" argues that a small page needs a first press that imports neither the interpreter nor Effect, which is row 37 as first decided. G28 measures both paths, and the row is settled by its numbers and not by either argument.

**Row 39. Merge safety is decided per pair from the invariant; a policy is declared only for what is not proved safe. Unchanged.** MetaKit answers (`/pairs`): for two transitions and the invariant, *safe together*, *needs an order* with the state that shows it, or *unknown*. Sync owns what to do with the answer. The default for anything not proved safe is the server's order, which is what Sync does today, so a build with no solver behaves exactly as now. *Would change it:* proofs timing out on real machines often enough that authors cannot predict the answer.

**New row A. What a view is written over: a placement, and no Block.** Proposed: yes, as described under "The pieces". `Machine.lift`, `each` and a root `place` return `state` and `send`; a reusable piece is a machine and a function over its placement. The third revision adds: the word goes as well as the type, and `packages/composition` keeps its Block as a catalog entry. *Rejected:* a `Block` value pairing a machine with a view (one machine has several views, and `#612`'s 14:59 comment asks for exactly that freedom); a view placed by a second call such as `View.at(path)` (two placements that can disagree). *Would change it:* a build where a piece needs something of its placement that `state`, `send`, its declared reads and the row's key do not give.

**New row B. What a control sends: an intent that is a call.** Proposed: `send.X(input)` with the input as expressions, kept as data; its guard is an expression; an element given an intent is that intent's control, which decides its disabled state and its no-script form. *Rejected:* `transition.for(row)` from the first version (a keyed input is `each`'s placement, which exists); a closure handler (it cannot be resumed, posted or listed). *Would change it:* real views where most handlers need a closure.

**New row C. What says which data a screen needs: demand, derived.** Proposed, as amended by the third revision: the part of the server's root read by observed projections and by the transitions that can be sent, evaluated as an expression of the state, with `#679`'s safety rules and without its authored graph or a loader. The second revision derived it from the view alone. *Would change it:* stated under "Routing, declared data and the server".

**New row D. What the foundation is: one model.** Proposed: yes, as the maintainer put it, in the four statements of "The foundation: one model": its type is the tree of named states; a derivation is part of it; work in flight is a state and what runs is a derivation; nothing is cloned. With three additions: roots that each have one authority, installations beside transitions, and host state outside. *Rejected:* a model per machine (Effect UI's shape, and the reason a parent and a child need a protocol to agree on a fact); one model with no roots (a server answer and a user's edit would have the same standing); host state as fields (a commit per pointer move); a derived value that can be written (it would need a rule for which stored fields to change, and there is rarely one answer). *Would change it:* a measured cost of one commit sequence on a page with two busy independent regions, or a type-check of a ten-deep tree that an editor cannot keep up with.

**New row F. How work that takes time is written: a state, and a derived running set.** Proposed: work with a result is a named state; what is running is derived from the model; the answer is one of the transitions that leave the state, named by value; emitted records are kept for what has no answer. *Rejected:* a command emitted by a transition and answered by any Message (nothing says what may answer, so the set of Messages a page can still send is all of them, and a reloaded page has lost the command); a fiber or a promise held in the model (it cannot be stored, sent or resumed). *Would change it:* real work that has no natural state to be in. None is known; a fire-and-forget notification is an emitted record.

**New row E. Who may write a region: its machine.** Proposed: a transition may write a field of a placed machine's region only if it is that machine's transition, lifted. A parent changes a child by running the child's transitions together with its own. *Rejected:* leaving it to convention (probed: a parent moves a child along an edge its diagram does not have, and everything compiles); a runtime check (a mistake found where it is made is the aim). *Would change it:* a real application in which parents need bulk writes over children that no child transition can express. Then the child gains a transition, which is the point.

## The first vertical slice and its gates

One page, the cart, built in three cuts. Each cut ends with its gates measured. Nothing in a later cut starts before the earlier one's blocking gates are met or recorded as missed with a decision.

**Cut A: the core, headless, with a route and a read in it.** A cart machine made of a row machine placed by `each` and a checkout with named states placed by `lift`. The totals and the costly derived set. Two routes as a field, one read with a parameter from state, and the demand evaluated for each route. A posted Message answered by the same step. One Message stays an ordinary TypeScript handler (`Transition.opaque`). The headless host. No DOM and no HTTP.

The checkout is placed inside the cart's `Open` state, so it exists only while the cart is open; a parent's write into it is refused; and the cart's diagram shows the checkout's states. The checkout's `Paying` state runs a charge through a recording handler. The total is a derived member, and the grouped collection is marked to run later.

**Cut B: the DOM host and the measurements.** The HTML vocabulary, the three tables, keyed ranges, the four baselines. The row's view in the four-tag semantic vocabulary, lowered to HTML and to a terminal text plan. First, G28: the counter and the cart emitted by `Compile.app` and weighed against the bar, Solid and Marko 6. Then a step and a row template's bindings lowered to plain functions, measured against the interpreter.

**Cut C: the server and the cold page.** The request order above over HTTP, one mutation that returns its affected reads, the page with script disabled and each root's place between requests declared, the envelope and a cold resume.

Not in the slice: streaming, a second interactive host, sync, branches, a second application.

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
| G19 The public benchmark | Every row of js-framework-benchmark against Solid, interpreted and lowered, won or lost | Recorded; gates the sentence |
| G20 The tree holds | The cart's diagram lists the checkout's named states; a parent's write into the checkout does not compile; the checkout's region is absent while the cart is not `Open` | Blocks |
| G21 Two vocabularies | The row's view, written once in the semantic vocabulary, gives the same Messages and the same store on HTML and on the text plan, and G1's counts hold on both | Blocks |
| G22 State without script | Each root declares where it lives between requests; a three-step sequence with script disabled ends in the store the scripted page ends in | Blocks |
| G23 Nothing opaque from composing | No opaque node in any transition of the slice except the one Message chosen to be opaque | Blocks |
| G24 Derived is stored | A child's declared read supplied once by a stored field and once by a derived member gives the same Messages, the same model and the same counts; a write to a derived member does not compile | Blocks |
| G25 Work is a state | Leaving `Paying` interrupts the charge; an answer for an abandoned order is refused with the guard as its reason; a page reloaded in `Paying` runs the charge again under the same id, and the recording handler sees one order | Blocks |
| G26 Later, not torn | With the grouped collection marked to run later, a burst of ten commits keeps input answered within a frame, and no paint shows the collection as current when it is behind | Blocks |
| G28 Small by a function | The counter and the cart, run as they are, loaded and emitted: Brotli bytes before and for the first press with modules named, against 20 kB and against the same two in Solid and Marko 6; the emitted and interpreted programs agree on generated sequences | Blocks for agreement; recorded for size, and gates the words "very small" |
| G27 Nothing copied | A branch of ten pending intents over 100,000 rows allocates in proportion to the rows it wrote; its kept total equals the reference | Recorded |

G4 is met today by a hand-written keyed write (**measured**, `keyed-step-time.test.ts`) and, with the uncommitted fix, through `each`: 79 µs at 100,000 rows against 64 µs at 1,000 (**measured** for this page; the second revision measured a ratio of about 180 before the fix). The thresholds in G4 and G7's slowdown are proposals. The plan should set them after a first run and say so.

Baselines are pinned before code, as W7 step 3 says: the Effect UI commit, the Solid version, the browser, the machine, the build settings, and the raw traces published. The upstream figure of 0.7 to 1.1 ms per update at 1,000 rows is upstream's report and has not been reproduced here.

## What is against the design

**Our own measurements, first.** They were taken on upstream Foldkit and are the only numbers the project has for a page.

- **Drawing was under half of a slow frame** (`#433`, 2026-11-10, **measured**). With drawing removed, two frames kept 59 to 72% and 87 to 101% of their cost. A renderer that patches one node saves the small part. The design's answer is that the grain reaches derived values. That answer is **designed**, and it is the whole bet.
- **A fine-grained runtime was parked** (`#376`) because what remained "was a derivation over Remote reads, which a fine-grained renderer would recompute too".
- **Skipping static regions at hydration moved boot by −7 and +96 ms** (`#432`, **measured**). Not kept.
- **The resume path misses both its bars by a wide margin** (**measured**): 54.6 kB against 20 kB, 1.4 to 1.5 s against 200 ms. A loader that sends 2.3 kB at start made the first press three times slower (1,224 ms against 403), because it deferred the cost and removed none.
- **Upstream's Blocks preview reported its optimised rendering slower in all eight pairs of its workload**, and editor latency on large compositions (`#612`, first comment). That preview is the closest prior attempt at this shape.
- **Placing a row machine over a list cost 404 ms a step at 100,000 rows** until 2026-12-05 (**measured** by the second revision). With the fix it is 79 µs, which is still ten times a hand-written keyed step and far from a signal write.
- **The tree of machines is not yet a tree of machines with named states** (probed for this page): a placement drops the states, a parent can skip a child's edges, and a child cannot be placed inside a state.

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
8. G19 loses the create, replace and partial-update rows with the lowered path built. Then the design is faster than Solid where a fold is the cost and slower where creating and writing rows is, and the sentence has to say so.
9. G21 needs a different view per vocabulary to pass. Then the view language is HTML's, and "renderer agnostic" is Effect UI's kind: one view per host.

Any one of the first three is a reason to stop and decide, not to tune.

## Where the sources disagree, and which I followed

| Question | The sources | Followed |
|---|---|---|
| Host | `#612` 2026-11-26: Effect UI first. `docs/direction.md`: own runtime | `docs/direction.md` |
| Unit | `#612` body: Block-based runtime. Its 11-28 14:59 comment: Block derived, placement named. Its 15:05 comment: "consider making Machine the execution host and Block a package of state and transition definitions, not a second independent semantic object" | The comments; no Block at all in the core |
| Foundation | `#612` 14:59: "one logical authoritative Model". The maintainer, 2026-12-05: one central store, like Elm's model, typed as the typestate of its subtrees, a derivation being part of it. Effect UI: a Model per component | One model |
| Work that takes time | `#612` 15:05 §8 and both posts: a transition emits a command; its result is another Message. The maintainer, 2026-12-05: "async and stuff and time slicing by doing a derivation of the model" | A state, and a derived running set; `#612` §8's `Idle → Loading(id) → Ready` is already this shape |
| Demand | Second revision: from the view. `#679`: "Machine declares domain demand, Surface observes" | Observation and reachable transitions |
| Surface | Slots (`successor/surface.ts`); reads and intents (post, `foldkit-surface`) | Reads and intents |
| Naming a derived value | `#635` and the post of 2026-12-01: `Derived.make("lineTotal", …)`. Item 7: a `const` | A member of its machine where it belongs to one, a `const` otherwise; never a string |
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

**The third revision** (2026-12-05, a different session). *Read whole:* this page and its review note; `docs/direction.md`; the plan's map; `W7.md`; W12 items 5, 6, 14 and 39; row 85; `#612`'s body and its comments of 2026-11-28 14:59, 15:05 and the "less work than Solid" section of 19:29; `#643` and `#644` with their comments; `machineMake.ts`, `machineTypes.ts`, `machineRun.ts`, `machineEach.ts` and the head of `machinePhases.ts`, `footprint.ts`, `interpreterLoad.ts`, `loadables.ts` and `can.ts`; `examples/metakit/src/dialog`; the head of `packages/composition/src/block.ts` and `stateful.ts`, `packages/successor/src/block.ts`; `docs/state-model.md` to its presentation-state section. *Read by their headers only:* `packages/surface`, `packages/remote/src/maintained/`. *Not read:* `packages/sync`, `packages/ssr`, `packages/cms` beyond one file's head, Solid's source, Effect UI's source. *Ran* (`packages/metakit/.rsketch2/`, type-checked with a deliberate error as control, bundled with esbuild, run with `node`): the store example; the counter and cart as printed above; `Add` placed by `each` at 1,000 and 100,000 rows, the median of 21 calls after 20, once; a machine with named states placed by `lift`, its phase table before and after, a parent writing its state field, and a path into a variant. The expectations in "Against Solid" are predictions and nothing behind them was run. For the rework to one model it also read whole the four posts in `docs/blog/` (2026-11-25, 11-26, 11-28 and 12-01); nothing new was run, and every block that shows states holding children, derived members, `runs` or `Derive.later` is proposed. For "Compiling is a function over the application's value" it read W12 item 13's head and item 41's measured shares, and two pages of Marko 6's documentation and its home page through a fetching agent (markojs.com, "Fine-Grained Bundling" and "Targeted Compilation"); Marko's and Solid's source were not read, and `Compile.app` is proposed.

**Not done:** no proposed block was compiled, so "infers with no annotation" is a design intent for the view layer. The Brotli size of a loaded chunk was not measured. The cold-reader check that `writing-docs.md` asks for was not run.
