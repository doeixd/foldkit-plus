---
title: Beyond Components: Why MetaKit UI Is a Different Successor to Foldkit
description: Why MetaKit UI, our planned successor to Foldkit, treats an application as one inspectable transition system instead of a tree of stateful components, what that could buy, and how little of it is built so far.
date: 2026-11-28
author: Foldkit Plus
tags: [successor, metakit, metakit-ui, architecture, state-machines, incremental-computation]
---

# Beyond Components: Why MetaKit UI Is a Different Successor to Foldkit

*On explicit semantics, state machines that compose, provable correctness, and the possibility of doing less work than fine-grained reactivity.*

The rules of a shopping cart do not depend on where you draw the cart on screen. Yet in most UI frameworks, drawing a component boundary also decides who owns the state, what re-renders, and when data is fetched. Move a widget in the layout and its state moves with it.

The Elm Architecture (TEA) avoids that trap, which is why I like it. Instead of scattering state across widgets, a TEA application keeps one state object (the Model) and a list of events it accepts (Messages). A pure `update` function turns the current Model and a Message into the next Model, and a view function draws the result. From those four pieces, large applications grow cleanly.

That was the appeal of Foldkit, a TypeScript framework that brought TEA to [Effect](https://effect.website), a library for typed errors, dependency injection, and managed side effects. Foldkit has now become [Effect UI](https://github.com/Effect-TS/ui), and its architecture has shifted in a direction I find less compelling. In Effect UI, an application is a tree of components, and each component runs its own small TEA program.

This post explains why we are taking a different path and what we are building instead. There are three pieces, each the foundation of the next:

1. **MetaKit** is a library for writing business rules and state changes as structured data that programs can inspect, not only execute. You can read its source in [this repository](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/README.md).
2. **MetaKit UI** is our planned successor to Foldkit: a UI runtime and renderer of its own, built on MetaKit and Effect.
3. **Foldkit Plus**, our set of packages that extend Foldkit, will be rebuilt on MetaKit UI once the new runtime proves itself.

Our goal for you is an application that is **faster than Solid** and **more correct than Effect UI**. Solid sets the bar for fine-grained reactive performance, updating only the exact values a change touches. Effect UI, the framework Foldkit became, is the bar for correctness we mean to clear. The sections on transitions, typestate, and proofs explain the correctness half; the sections on doing less work than fine-grained reactivity explain the speed half.

One note upfront: all of this is work in progress. MetaKit is unreleased, MetaKit UI is a design with no runtime yet, and the code samples below are sketches of a proposed API. You can follow the order of work and release gates on [the project's direction page](https://github.com/doeixd/foldkit-plus/blob/main/docs/direction.md).

The thesis behind both goals is straightforward. If an application stores its own meaning—what each state change reads, writes, and guarantees—in a form that tools can read, then one description solves many problems at once. Type checking, proofs, incremental updates, data fetching, offline sync, resuming server-rendered HTML, and developer tools all draw from the same facts.

## What component boundaries cost

Think of an ordinary online shop. Products, inventory, pricing, sign-in, carts, and checkout all depend on each other, no matter what interface a person uses.

A cart might live in a sidebar, a navigation bar, a checkout page, a mobile app, or a terminal. Where you draw it has nothing to do with the rules that govern it.

When every component owns its own state, layout starts dictating how computation works. You end up threading props down, bubbling events up, and adding shared stores, context providers, and services to reconnect state that the component tree split apart.

Picture an "Add to cart" button buried inside a product card, inside a product grid, inside a page. No business rule says that clicking the button must pass through the card, the grid, and the page. Those hops exist only because of the layout.

The [Elm guide](https://guide.elm-lang.org/webapps/structure.html) makes a related point: organising code around what the screen looks like tempts you into creating state and `update` functions where plain types and functions would do.

I want to push that insight further. An interactive application has at least four separate structures:

- the shape of its data;
- the rules for how that data changes;
- the dependency graph of values computed from that data;
- the layout shown on screen.

Each of those four should compose on its own. Effect UI ties all four to the component: a component owns a Model, defines what re-renders on an update, declares its data queries, and marks what the server serialises and the browser adopts. That is a coherent design with real benefits, which I come back to below.

Our [successor design](https://github.com/doeixd/foldkit-plus/issues/612) separates the four concerns under four working names:

- A **Block** is the unit you write and reuse: a slice of state, the transitions over it, and the external inputs it expects.
- A **Machine** combines many Blocks into one state machine, so a change spanning several Blocks happens in one atomic step called a **commit**.
- A **Surface** declares what a piece of UI may read and which Messages it may send, without owning any state itself.
- A **Layer**, borrowed from Effect, supplies concrete services—such as an HTTP client or database—to the code that needs them.

You still write reusable Blocks, and you keep encapsulation without forcing every widget to own its own state. A reusable piece of UI does not need to be its own running application, and splitting a file should never change how fast the page updates.

There is one guardrail we have to respect. Components help developers reason locally, and building a tiny counter must not require wiring up a graph by hand. Plain TEA has to remain available, with extra precision added only where it pays off.

## An application is a transition system that composes

Every TEA application is already a state machine in the broad sense:

```ts sketch
type Update<Model, Message> =
  (model: Model, message: Message) => UpdateResult<Model>
```

Given the current state and an incoming Message, `update` returns the next state and describes any side effects to run.

A plain function signature leaves a lot unsaid. Which states are allowed to accept a given Message? Which fields must exist before it runs? Which states can it produce, what rules does it preserve, which fields does it read or write, and which services does it require?

Programming-language research has studied these questions for decades. **Typestate**—making the operations allowed on a value depend on its current state—dates back at least to [Strom and Yemini in 1986](https://dblp.org/rec/journals/tse/StromY86.html). David Harel's [statecharts](https://doi.org/10.1016/0167-6423(87)90035-9) model reactive systems as nested and parallel regions of state. Robert Atkey's [parameterised notions of computation](https://bentnib.org/paramnotions-jfp.html) show how to compose steps whose starting and ending state types differ.

MetaKit UI aims to make these ideas native to TEA. An authentication flow can be defined as named states with transitions between them:

```ts sketch
const Auth = Machine.define({
  states: {
    Anonymous: {},
    Authenticating: { requestId: Schema.String },
    Authenticated: { user: User },
  },
})

const Login = Transition
  .from(Auth.Anonymous)
  .on(Msg.Login)
  .to(Auth.Authenticating)
```

Inside `Login`, you get the exact types for `Auth.Anonymous` and `Msg.Login`, and the compiler checks that you produce `Auth.Authenticating`. A transition requiring an authenticated user cannot follow one that only starts sign-in; wherever the types carry enough information, TypeScript rejects that mistake at compile time.

Invalid states—like an active checkout with nobody signed in—then have no valid representation at all.

A whole application is built by combining these smaller machines as separate regions:

```ts sketch
const App = Application.make("Store", {
  model: {
    auth: Auth,
    inventory: Inventory,
    cart: Cart,
    checkout: Checkout,
    navigation: Navigation,
  },
})
```

You never have to list every combination of states across those regions. Each domain is defined on its own, and the application state composes them as ordinary data.

A single transition can also coordinate across regions:

```ts sketch
const Logout = App.transition(Msg.Logout).sequence(
  Auth.transitions.Logout,
  Cart.transitions.Clear,
  Checkout.transitions.Cancel,
  Navigation.transitions.GoHome,
)
```

Those four steps run as one atomic commit. No view or subscriber ever sees a half-finished state where the user is signed out while an authenticated checkout is still open. That rule is written in the language of your domains, with no component tree in the way.

Having one logical state machine does not mean writing one giant `update` function, storing everything in one place, or running every rule on every Message. The runtime stays free to split and schedule the work.

## More said about meaning, less about plumbing

Hearing "make it explicit" can sound like a threat: more declarations, more types, more boilerplate. What matters is *which* things you make explicit.

Forwarding a Message through three wrapper components says nothing about your business problem. Maintaining a cache key by hand only documents a convention in your code. Writing an effect to keep two copies of a value in sync exists only to patch over your architecture.

Compare that plumbing with these domain facts:

- This operation moves stock between two warehouses.
- It keeps the total stock across both warehouses unchanged.
- It requires enough stock at the source warehouse.
- It writes only to the quantities at those two locations.
- It requires permission from an authorised user.

Every one of those facts can be reused by your compiler, your tests, your runtime, and your tools. The first list is incidental plumbing; the second is application meaning. MetaKit is our foundation for keeping that meaning intact.

MetaKit is built around three ideas. A **path** points to a specific field in your state. An **expression** computes a value from paths as a typed data tree over [Effect Schema](https://effect.website) (Effect's runtime-and-type data validator), rather than an opaque function. A **transition** describes a state change as data: a **guard** (the condition that must hold before it may run) and the writes it performs.

Because a rule is a tree of data rather than a JavaScript closure (a black box you can only call), multiple **readers** can interpret the same declaration. MetaKit's readers today include a JavaScript evaluator, SQL generators for Postgres and SQLite, a fast interval checker (which tracks each number's possible min and max), and the Z3 solver (an automated logic checker). One rule governs every reader: return the exact same answer as the reference evaluator, or refuse and name what you cannot handle. The [MetaKit introduction](https://github.com/doeixd/foldkit-plus/blob/main/docs/blog/2026-11-26-introducing-metakit.md) walks through one rule interpreted four ways.

Foldkit Plus has tested the application half of this on top of Foldkit. Its [Surface](https://github.com/doeixd/foldkit-plus/blob/main/docs/surface-vs-bundles.md) separates what a feature may read and which Messages it may send from who owns the state, while its Bundles package a reusable state machine that a parent mounts in its Model.

MetaKit UI aims to distil those patterns into fewer primitives and drop the adapter code needed to sit on top of another framework. You describe a meaningful rule once, and the system derives as much machinery as possible from it.

## From type safety to proofs

TypeScript can verify that a function takes two numbers and returns a number. That tells you almost nothing about whether the function does the right thing.

Suppose you write an inventory transfer as an inspectable transition:

```ts sketch
const Transfer = Transition.on(Msg.Transfer)
  .when(
    Num.gt(input.amount, 0),
    Num.gte(model.source, input.amount),
  )
  .set(model.source, Num.sub(model.source, input.amount))
  .set(model.destination, Num.add(model.destination, input.amount))
```

Both `.set` calls read the state as it stood before the transition ran. Unlike an ordinary JavaScript callback, this definition lays bare its arithmetic and which fields it touches.

For integer fields where the source and destination are distinct, two guarantees follow directly from the definition:

1. The transfer can never push the source warehouse's stock below zero.
2. The combined stock across both warehouses stays the same.

You can state application-wide **invariants**—rules that must stay true in every reachable state—in the same way:

```ts sketch
const Invariants = [
  Inventory.nonnegative,
  implies(Checkout.isActive, Auth.isAuthenticated),
]
```

For an invariant *I*, a guard *G*, and a transition *T*, the proof check is:

```text
I(state) ∧ G(state, message)  ⇒  I(T(state, message))
```

In plain words: if the rule holds before the transition and the guard lets the transition run, the rule must still hold afterward. If it holds at startup and every transition preserves it, then no committed state your app can reach will ever break it. That is a much stronger guarantee than checking that an object matches a TypeScript interface.

Each layer contributes a different check. Schemas verify data shape. Typestate restricts which transitions can run in a given state. Guards check conditions before a write happens. Automated provers check that every transition respects your invariants.

The first piece of this already works in MetaKit. Given a Schema, an invariant, and a transition, MetaKit either proves the transition preserves the invariant or prints a concrete input that breaks it. It runs the fast interval checker first and escalates to an **SMT solver**—an automated mathematical prover, specifically Z3—when needed. [Proving transitions](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/docs/proving-transitions.md) shows this on a bank account. MetaKit UI aims to extend those proofs to named states, cross-region invariants, and every state change in a UI runtime.

A proof only helps if it matches the code that actually runs. A theorem about infinite integers does not hold for JavaScript's floating-point numbers. MetaKit therefore refuses arithmetic outside the safe integer range instead of silently rounding. Because Postgres and SQLite disagree about `NaN` and strings containing a NUL byte, MetaKit refuses both rather than picking a side. A [generated test](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/test/reader-agreement.test.ts) checks that three evaluators return the same answer across 2,000 random expressions.

External inputs, authorisation checks, asynchronous Messages, and plain TypeScript handlers still need runtime validation. The payoff is that formal verification grows out of the definitions your app already uses, with no separate specification to maintain by hand.

## Doing less work than fine-grained reactivity

The result that surprised me most is how much work a compiler can skip when it understands what a transition means. This is how MetaKit UI aims to beat Solid's performance.

[SolidJS](https://docs.solidjs.com/concepts/derived-values/memos) is the gold standard for fine-grained reactivity. Its dependency graph routes each change only to the computations that read it, and memos stop an unchanged result from propagating further. Here is a familiar transfer in Solid's 1.x API:

```ts sketch
const [a, setA] = createSignal(100n)
const [b, setB] = createSignal(200n)

const total = createMemo(() => a() + b())

function transfer(amount: bigint) {
  batch(() => {
    setA(a() - amount)
    setB(b() + amount)
  })
}
```

After a transfer, Solid sees that `a` and `b` both changed, re-runs the `total` memo, and discovers the sum is still `300n`. Nothing downstream updates. That is fine-grained reactivity working at its best.

Yet the answer was knowable before the memo ever ran. Here is the same transfer written as a MetaKit UI transition:

```ts sketch
const total = Num.add(model.a, model.b)

const transfer = Transition.on(Msg.Transfer)
  .set(model.a, Num.sub(model.a, input.amount))
  .set(model.b, Num.add(model.b, input.amount))
```

Because both the transition and `total` are inspectable trees, a compiler can check the algebra for arithmetic that stays in range:

```text
(a - x) + (b + x) = a + b
```

Nothing needs to be invalidated, re-evaluated, or compared against the old value, and nothing downstream needs to be notified. The compiled plan for `transfer` leaves `total` completely untouched.

Now scale that up to the combined balance of 100,000 accounts:

```ts sketch
const Total = Expr.sum(model.accounts)
```

Transferring money between any two accounts leaves the grand total unchanged. The two account balances still update, along with any views displaying them individually. For the aggregate total, however, the runtime has three options:

| Strategy | Work to maintain the sum after a transfer |
| --- | --- |
| Recompute the reduction | O(n): 100,000 additions to learn nothing changed |
| Maintain the sum incrementally | O(1): subtract one change, add the other |
| Prove the transfer preserves it | None |

A Solid developer can code the second or third strategy by hand. The difference is that MetaKit UI's compiler would choose it automatically from the transition definition, without anyone maintaining a duplicate total or writing custom update code.

I call this **semantic invalidation**. A reactive dependency graph tells you what *might* have changed. The meaning of a transition can sometimes prove what *could not* have changed.

MetaKit already maintains sums and counts over rows in constant time (the middle row), and Foldkit Plus does the same for some query results. Proving preservation in a compiler (the last row) is the next step.

Profiling our own code showed why this matters. When we broke down two slow frames on a production-shaped page, drawing and diffing the DOM took less than half the time; most of the frame went to recomputing derived values. A renderer that patches one text node while re-running an entire filter saves only the smaller cost. Speed has to reach derived values too, which brings us to incremental computation.

## Deriving incremental computation

Proving that a value did not change is one case of a broader problem. Suppose a **projection** *P* (a named value derived from state, like a cart subtotal or a filtered list) is read by your UI, and a transition *T* updates the state. A compiler might prove:

```text
P(T(state, message)) = P(state)
```

When that holds, the cached result stands untouched. Otherwise, the compiler can derive a delta function *D* that updates the previous result using only what changed:

```text
P(T(state, message)) = D(P(state), change, message)
```

Instead of re-running the whole calculation from scratch, the runtime applies only the change.

This rests on established research. In [A Theory of Changes for Higher-Order Languages](https://arxiv.org/abs/1312.0658) (PLDI 2014), Cai, Giarrusso, Rendel, and Ostermann show how a compiler can automatically turn a program into its incremental version. [DBSP](https://arxiv.org/abs/2203.16684) applies the same idea to **incremental view maintenance**—the database technique for keeping query results fresh as rows change—by composing small incremental operators into full query plans.

That fits MetaKit naturally, because its expressions are built from composable operations. Each operation can define how to evaluate itself, how to **differentiate** itself (compute a delta from a small change), which algebraic laws it obeys, and how to compile down to a target:

```ts sketch
Operation.make("sum", {
  signature: SumSignature,
  evaluate: ...,
  differentiate: ...,
  laws: [...],
  lower: ...
})
```

Any expression built from these operations inherits their incremental rules, alongside the evaluator, SQL lowerings, and tested algebraic laws that MetaKit operations already carry.

Here are examples of the strategies a compiler could pick for different updates:

| Operation | Derived value | Possible strategy |
| --- | --- | --- |
| Rename a product | Number of products | Preserve |
| Transfer inventory | Total inventory | Preserve |
| Insert an item | Collection size | Add one |
| Remove an item | Collection size | Subtract one |
| Change a line's quantity | Cart total | Apply the difference |
| Reorder a collection | Sum | Preserve |
| Modify one product | Filtered collection | Re-test that one product |

An incremental algorithm is not always faster. Indexes, caches, and dependency graphs use memory and CPU of their own. A good compiler chooses among specialised code, incremental updates, dynamic reactivity, and plain recomputation—on a small list, a full recompute can beat maintaining an index.

There are subtle edge cases, too. A conditional expression (`if (flag) a else b`) can return the same value while switching which fields it depends on next, so keeping its cached answer does not always mean keeping its dependency list. Whenever the compiler cannot prove a shortcut safe, it falls back conservatively to recomputing.

Fine-grained reactivity is one tool in this toolbox. By combining it with algebraic meaning, MetaKit UI aims to do only the work your application's rules actually require.

## One compiler for the application

[Svelte](https://svelte.dev/docs/svelte/svelte-compiler) showed how much work disappears when you compile a declarative UI template into direct DOM updates. [Qwik](https://qwik.dev/docs/concepts/resumable/) showed the value of **resumability**: saving enough state on the server so the browser can continue running without re-executing component setup code (conventional hydration).

MetaKit UI aims to extend compilation beyond the view to the whole application. A compiler can read your state Schemas, operations, transitions, invariants, projections, service requirements, and views together.

Like [MLIR](https://mlir.llvm.org/docs/Rationale/Rationale/)—a compiler framework built around staged translation—it would **lower** those descriptions step by step. First, your declarations become a typed representation of the app's meaning. Next come dependency analysis, transition analysis, and incremental optimisation. Only after those passes finish does the compiler emit target-specific plans and plain code, keeping high-level facts available right up until they are used.

By the time code reaches the browser, the abstractions vanish. A typed path becomes a direct property lookup, a transition becomes a plain JavaScript function, a projection becomes a delta update, and a view becomes direct DOM instructions. A counter app should never ship a symbolic math interpreter just to add one.

Compiling whole transitions also lets you collapse sequences of pure updates:

```text
add(10)
add(20)
subtract(30)
```

When the arithmetic is exact and nothing observes the intermediate steps, these three operations produce no net change. The compiler can drop the state writes while keeping any side effects or commit hooks the transition still requires.

**Refinement types**—types narrowed by a rule on their value—give the compiler even more facts:

```ts sketch
const AdultAge = Schema.Int.pipe(
  Expr.refine($ => Expr.all(Num.gte($, 18), Num.lte($, 120))),
)

const IsAdult = Num.gte(model.age, 18)
```

If every value reaching `IsAdult` is already proven to satisfy `AdultAge`, then `IsAdult` is always `true`. The compiler can replace it with a constant and skip creating a reactive node at all.

MetaKit already includes building blocks for this: partial evaluation (folding known parts of state into an expression ahead of time) and rewrites that fire only when evidence confirms their algebraic law holds. The goal is that writing richer descriptions produces *more* specialised output, so you gain clarity without paying a runtime tax.

## Data fetching and caching are questions of meaning too

Consider a page that lists products matching active filters, their current stock, and the user's cart.

In most apps, you figure out what data the page needs, write queries with hand-picked cache keys, and remember which keys to invalidate after each mutation. That pattern works—libraries like TanStack Query have refined it well, and Effect UI includes its own Query abstraction.

Yet the declaration of what a screen displays already contains everything needed to fetch it. A Surface names the data a screen reads and the user intentions it can emit:

```ts sketch
const ProductSurface = App.surface("Products", {
  reads: {
    products: Products.matching(model.filters),
    inventory: Inventory.forProducts,
    cart: model.cart,
  },
  intents: [Msg.FilterChanged, Msg.AddToCart],
})
```

Foldkit Plus already uses this pattern. A Surface declares which fields and relations it needs, and the runtime plans the fetch against a **normalised store** (a local cache that stores each record once by ID). Only missing fields are requested, in a single batched call. When you perform a write, the response brings back the updated fields shown on screen so the mutation and refresh finish in one round trip, with affected reads computed automatically instead of through hand-written cache keys.

MetaKit UI can push this further. Today Foldkit Plus works out which reads changed by inspecting the write's response. When transitions are inspectable data, the runtime can compare a write's declared **footprint** (the fields it modifies) against every query's declared dependencies *before* anything runs.

Imagine renaming a product. A projection showing the product's name updates. A query calculating total inventory stays cached because the rename never touches stock counts. A search query whose filter checks the product name can re-test just that one product instead of re-fetching the whole catalogue. Fetching, caching, and rendering share one dependency analysis.

Research on language-integrated queries points the same way. [Links](https://links-lang.org/), for example, uses one language for both web application logic and database queries. A query written as data can run in memory, compile to SQL, run on a server, or be updated incrementally.

Knowing a local write's footprint still cannot tell you when someone else changed the remote database. Server revisions, freshness policies, authorisation, and live subscriptions remain necessary. The difference is that they can work from your application's actual data dependencies instead of brittle cache keys kept in sync by hand.

## Offline work and correctness across machines

An explicit transition system fits offline work naturally. While disconnected, the client accepts a user's intention, applies its local effect, writes the operation to a local journal, and sends it when the network returns. The server's reply arrives later as another typed Message—fitting straight into TEA.

The hard part is that some operations merge safely without talking to a server, while others cannot. If two people edit a product's description offline, you can often reconcile their edits later. If two people reserve the last item in stock, both reservations look valid locally, yet accepting both breaks the rule that stock cannot drop below zero.

Distributed-systems research on **invariant confluence**, introduced by [Bailis and colleagues](https://arxiv.org/abs/1402.2237), studies exactly when independent changes can merge without violating application invariants. When transitions and invariants are inspectable, the framework can analyse how each operation behaves under replication and separate:

- operations that **commute** (produce the same result in either order);
- operations that can be applied **optimistically** (shown locally before the server confirms);
- operations that reconcile without central coordination;
- operations that require one authority to decide.

MetaKit already takes a first step here. You can ask it whether two transitions produce the same result regardless of order; it answers yes when their footprints and write kinds prove it, and otherwise returns "unknown" alongside a test that runs both orders. It never guesses. Foldkit Plus adds a reload-safe **outbox** (a persistent queue of pending writes) and typed refusals when the server rejects a write; MetaKit UI would layer per-operation conflict policies on top.

The [local-first software](https://www.inkandswitch.com/essay/local-first/) essay from Ink & Switch outlines the bigger vision: user-owned data, collaboration, offline availability, and durability. A typed state machine does not solve distributed consistency on its own, but it gives a sync engine a clear account of the rules it must protect.

## Resuming an application instead of rebuilding it

A server-rendered product catalogue might show thousands of descriptions, prices, and images, even though only a small part of the page is interactive. With conventional **hydration**, the browser still downloads and runs JavaScript to rebuild component trees for content that is already sitting in the HTML. Qwik avoids that work through **resumability**: serialising enough state on the server so the client picks up right where the server stopped.

MetaKit UI gives a compiler a direct way to compute what "enough" means. Because projections declare what is read and transitions declare what can change, a compiler can determine the exact slice a page needs for its allowed interactions:

- a small projection of the state this user is permitted to see;
- identifiers for the specific places in the server-rendered HTML that can change;
- the entry points for user interactions;
- the transitions that can run locally in the browser;
- adapters for transitions that must run on the server.

Any section of the page that no permitted interaction can change does not need its rendering code shipped to the browser. Typestate helps too: code for later stages of a workflow—such as checkout confirmation while the user is still browsing—can load only when those stages become reachable.

Real applications add wrinkles: live server updates, client-side navigation, changing permissions, and plain JavaScript handlers all mean a region that looks static now might not stay static forever.

Our first experiment with this in Foldkit Plus showed why the runtime itself has to change. Its opt-in resume mode on the current runtime ships 54.6 kB of JavaScript before the first interaction (against a target of 20 kB) and blocks the main thread for 1.4 to 1.5 seconds (against a target of 200 ms). Meeting those budgets on a real page is one of the first tests MetaKit UI's own runtime will have to pass.

## One rule, wherever it runs

A single business rule easily ends up written four times. A pricing calculation lives in a UI component, an API handler, a SQL query, and an analytics job. Each copy looks right on its own until subtle differences creep in.

Effect helps by letting you code against typed service interfaces and plug in implementations through Layers. MetaKit solves the complementary problem: storing the rule itself as data that different environments can execute.

```ts sketch
const DiscountedPrice = Money.sub(
  Product.price,
  Money.percent(Product.price, Product.discount),
)
```

You define the rule once, and each target supplies its own interpretation of the operations it supports. MetaKit already runs the same rule in JavaScript, compiles it to SQL, and checks it with provers. A native target is planned through Reffect, a separate project of ours that compiles a small typed language to Rust.

True portability requires strict contracts. SQL `NULL` handling, database text sorting (collations), floating-point precision, JavaScript equality, and native integer arithmetic do not agree with each other. Instead of hiding those differences, the language records what each target supports. If a target cannot translate an expression faithfully, it fails with a named refusal rather than returning a slightly different answer.

## Rendering on more than one target

Effect UI deserves credit here, and it is ahead of us. It already ships browser, terminal, and native **hosts**—platform backends behind one small contract.

MetaKit UI takes the separation between rendering and application logic one step further. A Surface exposes a cart's data and permitted actions, and any renderer can bind to it:

```ts sketch
const WebCart = View.make(CartSurface, htmlTags, ...)

const TerminalCart = View.make(CartSurface, terminalTags, ...)

const PortableCart = View.make(CartSurface, portableTags, ...)
```

The cart's state machine stays identical across all three.

Rendering vocabularies can also compose on their own. A base vocabulary might describe actions, fields, lists, groups, navigation, and text. A higher-level vocabulary could describe a form or a whole design system, translating down step by step into HTML, terminal controls, or native widgets. Platform-specific work stays explicit: measuring a DOM element and measuring a native widget are different operations that require different services.

Some interfaces do not render pixels at all. An AI agent can read a Surface as structured observations and permitted actions, instead of guessing from raw source code. A CLI can expose those actions as commands, and a test suite can invoke them directly. Components stop being the main vehicle for reusing business logic.

## Tools that know what the application means

Inspecting how a program runs and inspecting what it means are different jobs. A normal debugger tells you a function was called. A tool that reads your transitions can explain *why* an action was allowed, which fields it writes, which invariants it preserves, and what depends on it.

That enables developer tools to answer questions such as:

- Why is checkout disabled right now, and which transitions would enable it?
- Can this action run offline?
- Which data will be fetched when this Surface becomes active?
- What is the smallest slice of state this page needs in order to resume?
- Could a late network response break an invariant?
- Why did the compiler skip this computation?

Some of those answers come from static analysis; others need runtime traces, tests, or a solver. Whenever the evidence is incomplete, the tool should say so rather than guess.

From a single button, you could trace the intention it sends, the transition that handles it, the fields that transition writes, and every projection and invariant affected by those writes. Visual statecharts, dependency graphs, compiler explanations, and **model-based tests** (tests generated automatically from the machine's rules) can all be derived directly from the application.

Effect UI already ships devtools with a message log, time travel, and host-free test helpers. What we want is richer semantic information underneath those tools. MetaKit already lays some groundwork: it can report which transitions are allowed from a partially known state, index named definitions, and trace what a change to one definition affects.

## Why this over Effect UI?

The real choice is which abstraction sits at the bottom. Effect UI applies TEA recursively through components that each own their own state. MetaKit UI enriches what one TEA transition system says about itself, and lets reusable UI pieces emerge from that foundation.

| Concern | Effect UI | MetaKit UI (proposed) |
| --- | --- | --- |
| Basic unit | A component that is a TEA program | One transition system built from Blocks |
| State ownership | Each component's Model | One logical Model per Machine |
| Communication | Props down, events up | Typed intentions and transitions |
| A state change | A function, which can be run | Data, which can be run and read |
| Correctness | Schemas and typed component contracts | Named states, guards, invariants, proofs |
| Derived values | Computed in the view or cached by identity | Inspectable expressions, maintained where a law allows |
| Data fetching | Queries declared by each component | Reads declared by a Surface, planned for the route |
| What re-renders | The changed component | The bindings that read what was written |
| Hand-off from the server | Hydration | Resuming from the state that transitions can reach |
| Rendering targets | Three working hosts | One DOM renderer; vocabularies are a design |
| Tooling | Message log, time travel, host-free tests | Static and run-time inspection of meaning |

This table compares architectural emphasis; it does not claim Effect UI cannot add any of these capabilities.

Effect UI is a serious framework with real strengths: Schema-backed components, Effect Layers, typed Commands, headless components, and three working hosts. Its component model also has a practical edge: enforcing fast local boundaries is much easier with independent components than with a general incremental engine and compiler.

Aiming to be both faster than Solid and more correct than Effect UI carries real engineering risks. We have to get compiler correctness right, keep analyses fast, bound the memory of retained graphs, keep TypeScript inference snappy, handle distributed consistency, and make sure symbolic rules feel natural to write.

Two measurements from our own codebase show that last risk is real. Today, the smallest MetaKit language takes five imports and nine statements. When we rewrote one app's Messages as inspectable data, 31 of 39 fit cleanly. The remaining 8 stayed plain TypeScript, so dropping down to ordinary code always has to be easy.

Even with those risks, I prefer one transition system that composes. It keeps domain relationships together instead of scattering them across component trees, and hands those relationships to the compiler, prover, fetcher, and renderer alike.

## What happens next, in order

We plan to prove this architecture in stages, with a clear gate between each step.

**MetaKit first.** The core kernel defects found by recent reviews are fixed, each backed by a regression test. Toolkit fixes around the kernel are next, followed by a simpler public API, two small cast-free languages built on MetaKit, content-derived IDs for definitions, and a final audit before release.

**Next, a MetaKit UI plan and one benchmarked application.** We will write the plan and set its targets before writing runtime code. The first app will be small—most likely a **keyed cart** (a list where each item has a stable ID) with named states, single-binding DOM updates, an incrementally maintained subtotal, and a cold resume from server-rendered HTML.

We will benchmark it against idiomatic implementations of the same app in both Effect UI and Solid—not weakened versions. Effect UI's upstream benchmark reports 0.7 to 1.1 ms per update on 1,000 keyed rows, so we will test at 1,000, 10,000, and 100,000 rows on a throttled CPU. Alongside timings, we will report exact work counts per update: view calls, projection evaluations, and DOM mutations. Changing one item's quantity in a 1,000-row cart should trigger one text update, update the affected totals, and do zero work for the other 999 rows.

Every compiler optimisation must match the reference interpreter's output, with a safe fallback for unsupported code, and we will drop any optimisation that costs more than it saves. Claiming an app can be faster than Solid is a bold target; real measurements have to earn it.

**Then the rest of MetaKit UI, and Foldkit Plus on top.** Moving Foldkit Plus is a big step—28 of our 50 packages import Foldkit. Until MetaKit UI runs two real applications cleanly, Foldkit Plus stays on Foldkit, which is frozen but continues to work.

## Keeping the meaning of software

Many hard problems in web development come from trying to recover facts that you already knew when you wrote the code.

Tests try to rediscover valid behaviours. Reactive runtimes rediscover data dependencies at runtime. Data-fetching layers guess what a screen needs, and caches guess what a mutation changed. Compilers try to recover mathematical properties for optimisation, and sync engines try to deduce which concurrent edits conflict.

What if your application kept those facts from the start?

A law that proves a rule correct can also justify skipping work. A projection that feeds the UI can tell the network what to fetch. An invariant guarding a transition can guide offline conflict resolution. One typed Message can serve as a UI action, a test input, an AI agent's command, and an offline journal entry.

That shared foundation is why the architecture is worth building. Richer meaning gives you stronger correctness than Effect UI's component contracts, and that same meaning lets a compiler cut out work that even Solid's fine-grained reactivity still has to run.

I want TEA's simplicity, and I want it to scale further than a component tree allows. Instead of organising software around visual components, I want to describe the application clearly enough that its views—and much of the machinery around them—can be derived.

That is MetaKit UI: the successor to Foldkit we are working towards.

## Where to go next

- **What can I run today?** MetaKit: start with its [README](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/README.md) and the [introduction](https://github.com/doeixd/foldkit-plus/blob/main/docs/blog/2026-11-26-introducing-metakit.md).
- **What is the order of work, and what is known and unknown?** The [direction page](https://github.com/doeixd/foldkit-plus/blob/main/docs/direction.md) and the [MetaKit plan](https://github.com/doeixd/foldkit-plus/blob/main/docs/design/metakit-PLAN.md).
- **What is the design of MetaKit UI?** The [successor RFC](https://github.com/doeixd/foldkit-plus/issues/612) and the [MetaKit RFC](https://github.com/doeixd/foldkit-plus/issues/598). One detail in the successor RFC is out of date: MetaKit UI has its own runtime rather than sitting as an adapter on Effect UI.

## Further reading

Architecture and type systems:

- [The Elm Guide: Structuring Web Apps](https://guide.elm-lang.org/webapps/structure.html)
- [Effect UI](https://github.com/Effect-TS/ui)
- [Typestate: A Programming Language Concept for Enhancing Software Reliability](https://dblp.org/rec/journals/tse/StromY86.html), Strom and Yemini, 1986
- [Statecharts: A Visual Formalism for Complex Systems](https://doi.org/10.1016/0167-6423(87)90035-9), Harel, 1987
- [Parameterised Notions of Computation](https://bentnib.org/paramnotions-jfp.html), Atkey, 2009

Compilation and incremental computation:

- [A Theory of Changes for Higher-Order Languages](https://arxiv.org/abs/1312.0658), Cai et al., 2014
- [DBSP: Automatic Incremental View Maintenance for Rich Query Languages](https://arxiv.org/abs/2203.16684)
- [MLIR Rationale](https://mlir.llvm.org/docs/Rationale/Rationale/)
- [SolidJS: Memos](https://docs.solidjs.com/concepts/derived-values/memos)
- [Qwik: Resumable](https://qwik.dev/docs/concepts/resumable/)

Distributed systems and data:

- [Coordination Avoidance in Database Systems](https://arxiv.org/abs/1402.2237), Bailis et al.
- [Local-First Software](https://www.inkandswitch.com/essay/local-first/), Ink & Switch, 2019
- [The Links Programming Language](https://links-lang.org/)
