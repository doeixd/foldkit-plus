---
title: Beyond Components: Why MetaKit UI Is a Different Successor to Foldkit
description: Why MetaKit UI, our planned successor to Foldkit, treats an application as one inspectable transition system instead of a tree of stateful components, what that could buy, and how little of it is built so far.
date: 2026-11-28
author: Foldkit Plus
tags: [successor, metakit, metakit-ui, architecture, state-machines, incremental-computation]
---

# Beyond Components: Why MetaKit UI Is a Different Successor to Foldkit

*On explicit semantics, state machines that compose, provable correctness, and the possibility of doing less work than fine-grained reactivity.*

The rules of a shopping cart do not depend on where the cart is drawn. Yet in most UI frameworks, the place where you draw a component boundary also decides who owns the state, what re-renders, and when data is fetched. Move a piece of the interface and its state moves with it.

The Elm Architecture (TEA) never had that problem, which is much of why I like it. A whole application is one state (the Model), the Messages it receives, an `update` function that turns a Model and a Message into the next Model, and a view of the result. A few concepts, and larger systems grow out of them.

That was the appeal of Foldkit, a TypeScript framework that brought TEA to [Effect](https://effect.website). Foldkit has now become [Effect UI](https://github.com/Effect-TS/ui), and its architecture has moved in a direction I find less compelling: an application is a tree of components, and each component is its own small TEA program.

This post explains why we are going a different way, and what we are building instead. There are three pieces, each the foundation of the next:

1. **MetaKit** is a library for writing rules and state changes as data that programs can read, not only run. It exists today in [this repository](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/README.md).
2. **MetaKit UI** is the name we have chosen for the successor to Foldkit: a runtime and renderer of its own, built on MetaKit and Effect.
3. **Foldkit Plus**, our set of packages that extend Foldkit, will then be rebuilt on MetaKit UI.

All of it is work in progress, and you should read the rest with that in mind. MetaKit is unreleased, and the current work on it is fixing correctness defects that two independent reviews found. MetaKit UI is a design: there is no runtime yet. A written plan comes first, then one small application measured against the same application built idiomatically in Effect UI. Every code sample below that shows MetaKit UI is a sketch of a proposed API, and it will change. The order of work and its gates are in [the project's direction page](https://github.com/doeixd/foldkit-plus/blob/ui-polish/docs/direction.md).

The thesis is this. If an application keeps its own meaning (what each state change reads, writes and guarantees) in a form that tools can inspect, then one description can serve many purposes. Type checking, proofs, incremental computation, data fetching, offline operation, resuming a server-rendered page and developer tooling stop being separate problems. The information that solves one of them usually helps with the others.

## What component boundaries cost

Consider an ordinary shop. Products, inventory, pricing, authentication, carts and checkout are domains with relationships between them. Those relationships exist whatever interface a person uses.

A cart might appear in a sidebar, a navigation bar, a checkout page, a mobile application or a terminal. Its position in any of them has little to do with the rules that govern it.

When each component owns its own state, the structure of the presentation starts to shape the computation. We add props to pass information down, events to pass intentions up, and shared stores, providers and services to coordinate state that the hierarchy keeps apart.

Take a button several levels deep in a product listing, whose purpose is to add a product to the cart. No business rule says that this intention must travel through the product card, the product grid and the page that holds them. Those hops are consequences of layout.

The [Elm guide](https://guide.elm-lang.org/webapps/structure.html) makes a related observation: organising modules around what the screen looks like leads people to introduce state and update functions where ordinary types and functions would do.

I want to see how far that observation goes. An interactive application has at least four structures:

- the structure of its information;
- the structure of its behaviour;
- the graph of what is computed from what;
- the structure of its presentation.

They should compose independently. Effect UI makes the component the unit of all four at once: it owns a Model, it is where an update re-renders, it is where queries are declared, and it is what the server saves and the browser adopts. That is a coherent design with real advantages, and I return to them below.

The [successor design](https://github.com/doeixd/foldkit-plus/issues/612) separates them. Its working names:

- A **Block** is what an author writes and reuses: some state, the transitions over it, and what it needs from outside.
- A **Machine** runs many Blocks as one state machine, so that a change across several of them is one atomic step, called a **commit**.
- A **Surface** says what one piece of interface may read and which Messages it may send. It owns no state.
- A **Layer**, as in Effect, provides the services an implementation needs.

A Block is still something to write and reuse. What goes is the rule that the unit you write is also the unit that renders, fetches and owns state. Splitting a file should not change performance.

One caution applies to us. Components are also how people reason locally, and a small counter must not require assembling a graph by hand. Plain TEA has to remain available, with the extra precision added only where you want it.

## An application is a transition system that composes

Every TEA application is already a state machine in the broad sense.

```ts sketch
type Update<Model, Message> =
  (model: Model, message: Message) => UpdateResult<Model>
```

Given its current state and an input, the application decides its next state and describes any effects that should follow.

There is much more we could say about that relationship. Which states accept a given Message? What must be present? Which states can the transition produce? What does it preserve? Which fields does it read or write? What services does it need?

These questions are old. Typestate, the idea that the operations allowed on a value depend on its current state, goes back at least to [Strom and Yemini in 1986](https://dblp.org/rec/journals/tse/StromY86.html). David Harel's [statecharts](https://doi.org/10.1016/0167-6423(87)90035-9) describe reactive systems as hierarchical and parallel regions of state. Robert Atkey's [parameterised notions of computation](https://bentnib.org/paramnotions-jfp.html) give a foundation for composing computations whose starting and ending state types differ.

Our aim is to make these ideas native to TEA. An authentication flow might be a set of named states, sketched here in the proposed MetaKit UI style:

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

Inside `Login`, you would receive the exact types of the source state and the Message, and the declared destination says what the transition must produce. A transition that needs an authenticated user cannot follow one that only starts authentication, and where the types carry enough information the compiler rejects the composition.

A state that should not exist, such as a checkout in progress with nobody signed in, then has no spelling. This part is designed and not built: MetaKit's machines do not yet have named states with their own data.

The whole application could be made of such machines:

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

Nobody enumerates the product of every region's states. Each region is defined alone, and the whole is ordinary data composition.

A transition can also span regions:

```ts sketch
const Logout = App.transition(Msg.Logout).sequence(
  Auth.transitions.Logout,
  Cart.transitions.Clear,
  Checkout.transitions.Cancel,
  Navigation.transitions.GoHome,
)
```

These four steps become one commit. No observer sees a state in which the user is signed out while an authenticated checkout is still open. This is a relationship between domains, written in the terms of those domains. The view hierarchy plays no part in it.

One logical state machine does not mean one giant `update` function, one physical store, or every piece of logic running on every Message. The runtime stays free to split the work up.

## More said about meaning, less about plumbing

"Explicit" can sound like a threat: more declarations, more types, more configuration. What matters is which things you make explicit.

A Message forwarded through three components says little about the problem being solved. A hand-maintained cache key describes a convention of the implementation. An effect that keeps two copies of one value in step describes the architecture's own coordination needs.

Compare those with these statements:

- This operation moves inventory between two warehouses.
- It keeps the total inventory the same.
- It needs enough stock at the source.
- It changes the quantities at two named locations.
- It needs authorisation from a particular principal.

Each can be used by the application, the compiler, the tests or the runtime. The first kind of explicitness is incidental. The second is about meaning, and MetaKit is our foundation for it.

MetaKit has three central ideas, and they exist today. A *path* names a piece of information in a state. An *expression* computes a value from paths, and is a typed tree over [Effect Schema](https://effect.website) that code can walk. A *transition* is a state change written as data: a guard that says when it is allowed, and the writes it makes.

Because a rule is a tree and not a closure, several *readers* can use the one declaration. Today's readers include an evaluator, SQL for Postgres and SQLite, a fast interval checker, and the Z3 solver. The rule that governs them: each reader gives the reference evaluator's answer, or refuses and names what it cannot read. The [MetaKit introduction](https://github.com/doeixd/foldkit-plus/blob/main/docs/blog/2026-11-26-introducing-metakit.md) walks through one rule read four ways.

Foldkit Plus has explored the application-level half of this on top of Foldkit. Its [Surface](https://github.com/doeixd/foldkit-plus/blob/main/docs/surface-vs-bundles.md) separates what a feature may observe and which Messages it may send from who owns the state. Its Bundles package a reusable state machine that a parent places in its Model.

MetaKit UI should distil those experiments into fewer primitives, and drop the adapter code they needed to sit on another framework. The goal is that you describe a meaningful relationship once, and as much as possible is derived from it.

## From type safety to proofs

TypeScript can tell you that a function takes two numbers and returns a number. That says little about what the function does.

Suppose an inventory transfer is written as a transition. This is the proposed MetaKit UI spelling:

```ts sketch
const Transfer = Transition.on(Msg.Transfer)
  .when(
    Num.gt(input.amount, 0),
    Num.gte(model.source, input.amount),
  )
  .set(model.source, Num.sub(model.source, input.amount))
  .set(model.destination, Num.add(model.destination, input.amount))
```

Both writes read the state as it was before the transition. Unlike a JavaScript callback, the definition exposes its operations and how they relate to the state.

With integer fields, and a source and destination that are different places, two properties follow:

1. The transfer cannot make the source's inventory negative.
2. The combined inventory is unchanged.

Rules for the whole application can be stated the same way:

```ts sketch
const Invariants = [
  Inventory.nonnegative,
  implies(Checkout.isActive, Auth.isAuthenticated),
]
```

For an invariant *I*, a guard *G* and a transition *T*, the obligation is:

```text
I(state) ∧ G(state, message)  ⇒  I(T(state, message))
```

If the invariant holds at the start and every admitted transition preserves it, it holds in every reachable committed state. That is a much stronger claim than "every state matches a TypeScript interface".

The first half of this is not hypothetical. MetaKit today takes a Schema with an invariant and a transition, and either proves the transition keeps the invariant or prints the input that breaks it. The interval checker runs first, and Z3 is an optional escalation. [Proving transitions](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/docs/proving-transitions.md) shows it on a bank account.

What does not exist yet is the rest of the picture: named states, invariants across the regions of an application, and a UI runtime whose every state change goes through such transitions. Those are aims of MetaKit UI.

A proof is only worth something if it is about the program that runs. A fact about unbounded integers does not justify a rewrite over JavaScript's floating-point numbers. This is where most of this week's MetaKit work went. Arithmetic past the safe integer range is refused, not rounded. Postgres and SQLite disagree about `NaN` and about text holding a NUL character, so MetaKit refuses both instead of picking a side. A [generated test](https://github.com/doeixd/foldkit-plus/blob/ui-polish/packages/metakit/test/reader-agreement.test.ts) now holds three evaluators to the same answer on 2,000 random expressions.

Input from outside, authorisation, asynchronous Messages and plain TypeScript handlers still need run-time checks. The point is architectural: formal reasoning becomes an extension of the definitions the application already has. There is no second specification to keep in step by hand.

## Doing less work than fine-grained reactivity

The consequence I find most surprising is what the retained meaning allows a compiler to skip. I should say first that this section is an aim to be measured. Nothing here has been benchmarked against Effect UI or Solid.

[SolidJS](https://docs.solidjs.com/concepts/derived-values/memos) is an excellent example of fine-grained reactivity. Its dependency graph sends a change only to the computations that read it, and memos stop an unchanged value from spreading further. Here is a familiar example in its 1.x API:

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

After a transfer, the reactive system sees that the memo's inputs changed, runs the memo, and finds that the total is the same. Its consumers do not update. That is the system working well.

Yet the answer was knowable before the memo ran. Here is the same program in the proposed style:

```ts sketch
const total = Num.add(model.a, model.b)

const transfer = Transition.on(Msg.Transfer)
  .set(model.a, Num.sub(model.a, input.amount))
  .set(model.b, Num.add(model.b, input.amount))
```

Both the transition and the expression can be inspected. A compiler can establish, for arithmetic that stays in range:

```text
(a - x) + (b + x) = a + b
```

So there is nothing to invalidate, nothing to re-evaluate, no new value to compare with the old one, and nothing to send to whatever depends on the total. The plan for this transition can leave the total alone.

Now take the combined balance of 100,000 accounts:

```ts sketch
const Total = Expr.sum(model.accounts)
```

A transfer between any two accounts keeps the sum. The balances themselves still change, and so do any views that show them one by one. For the aggregate, though, the choices are:

| Strategy | Work to maintain the sum after a transfer |
| --- | --- |
| Recompute the reduction | O(n): 100,000 additions to learn nothing changed |
| Maintain the sum incrementally | O(1): subtract one change, add the other |
| Prove the transfer preserves it | None |

A Solid developer can write any of these by hand. The difference would be that a compiler derives the choice from the application's description. Nobody keeps a second representation of the total or writes its maintenance algorithm.

I call this semantic invalidation. A dependency graph says what might have changed. The meaning of a transition can sometimes show what cannot have changed.

Where this stands: the middle row exists in a small form. MetaKit has sums and counts over rows that are kept by a constant-time change, and Foldkit Plus maintains some query results the same way. The last row, a compiler that proves preservation and plans around it, is not built.

Our own measurements are also a warning against assuming the result. Earlier this month we took apart two slow frames on a production-shaped page of ours and found that drawing and diffing were under half of the cost. Most of the rest was computing derived values. So a renderer that patches one text node but recomputes a filter to learn its value has saved the small part. The grain has to reach derived values, which is why incremental computation is the next section.

## Deriving incremental computation

Preservation is one case of a general problem. Suppose a projection *P* (a named derived value) is computed from the state, and a transition *T* changes the state. A compiler might establish:

```text
P(T(state, message)) = P(state)
```

Then the existing result stands. Or it might derive a function *D* that updates the previous result from the change:

```text
P(T(state, message)) = D(P(state), change, message)
```

Then we compute the change, not the whole value again.

The theory is well established. In [A Theory of Changes for Higher-Order Languages](https://arxiv.org/abs/1312.0658) (PLDI 2014), Cai, Giarrusso, Rendel and Ostermann give a program transformation that derives incremental computations statically. [DBSP](https://arxiv.org/abs/2203.16684) treats incremental view maintenance algebraically: the incremental forms of primitive operations compose into incremental query plans.

That fits MetaKit, because its expressions are built from operations that compose. An operation could carry several interpretations:

```ts sketch
Operation.make("sum", {
  signature: SumSignature,
  evaluate: ...,
  differentiate: ...,
  laws: [...],
  lower: ...
})
```

An expression built from such operations would inherit their incremental behaviour. MetaKit operations already carry an implementation, SQL lowerings and algebraic claims that are tested on samples. The `differentiate` entry is the proposed part.

Some examples of what a compiler could choose:

| Operation | Derived value | Possible strategy |
| --- | --- | --- |
| Rename a product | Number of products | Preserve |
| Transfer inventory | Total inventory | Preserve |
| Insert an item | Collection size | Add one |
| Remove an item | Collection size | Subtract one |
| Change a line's quantity | Cart total | Apply the difference |
| Reorder a collection | Sum | Preserve |
| Modify one product | Filtered collection | Re-test that one product |

An incremental algorithm is not always the right answer. Indexes, caches and dependency graphs cost memory and time of their own. A good implementation chooses among specialised code, incremental maintenance, dynamic reactivity and plain recomputation, and on a small page a redraw may beat an index.

There are subtleties too. A conditional can keep its value while changing which fields it will depend on next, so keeping a cached value does not always mean keeping its dependencies. I think these are solvable for the supported parts of the language, provided the framework treats anything it does not understand conservatively: recompute when unsure.

Fine-grained reactivity is one strategy in this space. We want to combine it with reasoning about meaning, so that the runtime does as little work as the application's meaning allows.

## One compiler for the application

[Svelte](https://svelte.dev/docs/svelte/svelte-compiler) shows what compiling a declarative description of an interface can do. [Qwik](https://qwik.dev/docs/concepts/resumable/) shows the value of keeping enough information to resume an application without conventional hydration.

MetaKit UI has the chance to extend compilation past the view. The inputs could include state Schemas, operation definitions, transitions, invariants, projections, service requirements and view descriptions.

A compiler could lower these in stages. The application's descriptions become a typed representation of its meaning. Dependency and transition analysis runs over that. Optimisation and incrementalisation follow, then plans for a specific target, then code. This is the idea behind [MLIR](https://mlir.llvm.org/docs/Rationale/Rationale/): keep high-level information until the point where it can be used, and only then lower it.

A typed path might become a field access. A transition might become an ordinary JavaScript function. A projection might become a function that computes a change. A view might become direct DOM instructions. An application with a counter should not ship a symbolic arithmetic interpreter to add one.

Sequences of pure operations can also be simplified:

```text
add(10)
add(20)
subtract(30)
```

Where the arithmetic is exact and nothing can observe the intermediate values, these have no net effect on the state. A compiler could drop the writes and keep whatever the commit itself must still do.

Refinements are another source of information:

```ts sketch
const AdultAge = Schema.Int.pipe(
  Expr.refine($ => Expr.all(Num.gte($, 18), Num.lte($, 120))),
)

const IsAdult = Num.gte(model.age, 18)
```

If every value that reaches `IsAdult` is known to satisfy `AdultAge`, the expression is a constant, and there need not be a reactive node for it at all.

None of this compiler exists. MetaKit has pieces that such a compiler would stand on: partial evaluation, which folds the known part of a state into an expression, and rewrites that fire only with evidence that their law holds. The aim is that richer descriptions in the source produce more specialised programs, and that you do not pay at run time for the abstraction you wrote.

## Data fetching and caching are questions of meaning too

Consider a screen that shows products matching some filters, their availability, and the current cart.

Usually you work out what to request, define queries, give them cache identities, and invalidate the right ones after each mutation. This works. Libraries such as TanStack Query have refined it a long way, and Effect UI has its own Query abstraction.

The same information that describes what a screen observes can also drive the fetching. A Surface, sketched here in the proposed style, says what an interface may read and which intentions it may express:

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

This is the most built part of the story, in Foldkit Plus today. A Surface declares a selection of fields and relations. The read is planned from that declaration: compared with a normalised store, with only the missing data fetched, in one batched request. A write's response carries the fields the screen shows, read again, so a mutation and its refresh are one round trip. What a write affects is computed, and there are no hand-written invalidation keys.

MetaKit UI should keep this and strengthen it. Today the affected reads are worked out from the changes seen in a response. With transitions as data, a write's declared footprint can be compared with a query's declared dependencies before anything runs.

Take a rename of a product. A projection that shows the name may change. A query for total inventory need not be invalidated. A search whose predicate reads the name may gain or lose that one product, without fetching the collection again. Fetching, caching and rendering would share one analysis.

Research on language-integrated query is the precedent. [Links](https://links-lang.org/) explores one language for a web application and its database queries. A query written as data can be run in memory, turned into SQL, sent to a server, or maintained incrementally.

A known footprint cannot show that a remote database was not changed by someone else. Server revisions, freshness policies, authorisation and subscriptions are still needed. The gain is that they can use what the application means, instead of resting only on cache keys kept in step by hand.

## Offline work and correctness across machines

An explicit transition system suits offline operation. A local application admits an intention, applies its local consequences, records the operation in a journal, and sends it when a connection returns. The other machine's answer arrives as another typed Message. That is already the shape of TEA.

Some operations merge without coordination and others cannot. Two people editing a product's description can often be reconciled later. Two people reserving the last unit of stock cannot both succeed: each reservation is valid locally, and accepting both breaks a shared rule.

The research on invariant confluence, from [Bailis and colleagues](https://arxiv.org/abs/1402.2237), studies exactly when operations run independently can be merged while keeping an application's invariants. It ties formal correctness to distributed execution. If operations and invariants can be inspected, we may be able to derive or check how they behave under replication, and distinguish:

- operations that commute;
- operations that can be applied optimistically;
- operations that reconcile without coordination;
- operations that need one authority to decide.

A first step exists. MetaKit can be asked whether two transitions give the same result in either order. It answers yes where their footprints and kinds of write show it, and otherwise "unknown", with a test to run both orders. It never guesses. Foldkit Plus also has an outbox that survives a reload and typed refusals for rejected writes. Conflict policies per operation are designed and not built.

The [local-first software](https://www.inkandswitch.com/essay/local-first/) essay from Ink & Switch describes the wider goal: ownership of data, collaboration, offline availability and durability. A typed state machine does not solve distributed consistency. It gives a replication system an explicit account of the behaviour and rules it has to respect.

## Resuming an application instead of rebuilding it

A server-rendered catalogue may hold thousands of descriptions, prices and images, of which a small part takes part in anything interactive. Conventional hydration still has the browser run code to rebuild a representation of content that is already in the document. Qwik's answer is to serialise enough on the server that the client can continue from there.

Our architecture offers another way to find the boundary of "enough". Projections describe what is observed and transitions describe what can change, so a compiler could work out what the client needs for the interactions it permits:

- a small projection of the state that this user is allowed to see;
- identifiers for the places in the existing HTML that can change;
- the entry points for interactions;
- the transitions that can run locally;
- adapters for the ones that must run on the server.

A region that no permitted interaction can change does not need its rendering code in the browser. The code for a stage of a workflow not yet reached can load when it becomes reachable.

Server facts that arrive later, navigation, changing authorisation and opaque handlers all complicate this. A region that is static now is not static forever.

This too is an aim with a sobering first attempt behind it. Foldkit Plus has an opt-in resume mode on the current runtime. By our own project ledger it ships 54.6 kB of script before the first press against a bar of 20 kB, and blocks for 1.4 to 1.5 seconds against a bar of 200 ms. Whether a runtime of our own can meet those bars on a real page is one of the things the first measured application has to answer.

## One rule, wherever it runs

A business rule easily acquires several implementations. A pricing rule appears in a component, an API handler, a database query and an analytics job. Each is right alone, and they drift.

Effect helps by letting you write an implementation against typed service requirements and supply it through Layers. MetaKit addresses a complementary problem: holding the meaning of an operation in a form several environments can interpret.

```ts sketch
const DiscountedPrice = Money.sub(
  Product.price,
  Money.percent(Product.price, Product.discount),
)
```

The application defines the rule once, and each target supplies the semantics of the operations it supports. This is what MetaKit does now for evaluation, SQL and the provers. A native target is planned through Reffect, a separate project of ours that compiles a small typed language to Rust.

Portability needs exact contracts. SQL's nulls, database collations, numeric representations, JavaScript equality and native arithmetic do not agree with each other. The language should represent what each interpreter can do, not hide the differences. A translation a target cannot do faithfully is a named refusal, never a slightly different answer.

## Rendering on more than one target

Effect UI deserves credit here, and it is ahead of us. It ships browser, terminal and native hosts under one small host contract. We have one DOM renderer and a design.

The design is to separate rendering from meaning one step further. A Surface exposes the information and operations of a cart, and several interfaces can consume it:

```ts sketch
const WebCart = View.make(CartSurface, htmlTags, ...)

const TerminalCart = View.make(CartSurface, terminalTags, ...)

const PortableCart = View.make(CartSurface, portableTags, ...)
```

The cart's state machine is the same in all three.

Rendering vocabularies could themselves compose. One vocabulary might describe actions, fields, collections, groups, navigation and text. A higher one might describe a form or a whole design system, and be translated down until it reaches HTML, terminal controls or native widgets. What differs between platforms stays explicit: measuring a DOM element and measuring a native widget are different operations that need different services.

Some interfaces have no rendering at all. An AI agent can consume a Surface as observations and permitted intentions. A command-line program can treat the intentions as commands. A test can send them directly. Components stop being the main unit through which business behaviour is reused.

## Tools that know what the application means

Inspecting a program's execution and inspecting its meaning are different things. A debugger tells you a function ran. A tool that reads transitions could say why an operation was allowed, what it may change, which invariants it keeps, and what depends on it.

It could answer questions such as:

- Why is checkout unavailable right now, and which transitions would make it available?
- Can this operation run offline?
- What will be requested when this Surface becomes active?
- What is the smallest state this page needs in order to resume?
- Could a late response break an invariant?
- Why did the compiler skip this computation?

Some of these can be answered statically. Others need run-time information, tests or a solver. Where the evidence is missing, the tool should say so.

You could go from a button to the intention it expresses, to its transition, to the fields that transition writes, to the projections and invariants those fields touch. Statecharts, dependency graphs and model-based tests could be derived from the application itself.

Effect UI already has a message log with time travel in its devtools, and test styles that need no host. What we propose is richer information underneath such tools. MetaKit has a start: it can list what a partly known state allows, index named definitions, and report what a change to one of them affects. There is no command-line tool, editor integration or devtools for it yet.

## Why this over Effect UI?

The question is which abstraction is the foundation. Effect UI applies TEA recursively, through components that each own state. We want to enrich what TEA says about itself, and let components emerge from that.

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

This compares emphasis. It does not say Effect UI cannot do these things, and the MetaKit UI column is mostly intention.

Effect UI is a serious framework with real strengths: components described by Schemas, composition with Layers, typed Commands, headless components and three hosts. Its component model also has a practical advantage. Efficient local boundaries are much easier to build from independent components than a general incremental engine and a compiler are.

Our approach carries more risk: compiler correctness, the complexity of the analyses, the memory held by retained graphs, TypeScript inference speed, distributed consistency, and the chance that people find symbolic descriptions tiresome to write. Two numbers of ours show the last risk is real. The smallest MetaKit language takes five imports and nine statements today. And when we declared the Messages of one of our own applications as data, 31 of 39 fit. The rest stayed ordinary TypeScript, and that fallback has to be easy.

For the applications I want to build, I still prefer one transition system that composes. It keeps relationships that would otherwise be scattered across component boundaries, and makes them available to more of the framework.

## What happens next, in order

We should be able to show the value of this in steps, and each step has a gate.

**MetaKit first.** The kernel defects from this week's reviews are fixed, each with a test that failed before the fix. Fixing the toolkit around the kernel is under way. Then the public API is simplified, two small languages are built with it without casts, definitions get identities derived from their content, and a final audit has to find nothing serious before a release.

**Then a plan for MetaKit UI and one measured application.** The plan is written before any runtime code, with its gates set in advance. The first application is small. The leading candidate is a keyed cart, with named states, updates at the level of a single binding, a subtotal maintained incrementally, and a cold resume.

It will be measured against the same behaviour built idiomatically in Effect UI, not a weakened version. Upstream reports 0.7 to 1.1 ms per update on 1,000 keyed rows, so the comparison also has to run at 10,000 and 100,000 rows on a slowed CPU. It will report counts as well as times: view calls, projection evaluations and DOM mutations per update. The target for one changed quantity among 1,000 rows is one text patch, the changed totals, and no work for the other rows. Since this essay compares against fine-grained signals, I also want a Solid implementation beside it.

Every optimisation has to give the answers of the reference interpreter, and anything unsupported needs a correct fallback. We should drop an optimisation that costs more than it saves. Best-in-class performance is a reasonable aim. It is something to establish by measurement.

**Then the rest of MetaKit UI, and Foldkit Plus on top of it.** That is a large move: 28 of our 50 packages import Foldkit. Until MetaKit UI has run two real applications, Foldkit Plus stays on Foldkit, which is frozen but keeps working.

## Keeping the meaning of software

Many hard problems in application development are attempts to recover information that was available when the application was written.

Tests try to discover the valid behaviours. A reactive runtime discovers dependencies. Data fetching works out what is needed. A cache works out what changed. A compiler recovers the properties that allow an optimisation. A sync system reasons about concurrent operations.

What if the application kept that information from the start?

A law used for verification could also justify an optimisation. A projection used for rendering could describe what to fetch. An invariant that guards a transition could inform a replication policy. A typed Message could be an interaction, a test input, an agent's intention and an entry in a journal.

That is why I think the architecture is worth the risk. Expressiveness improves correctness, correctness improves our ability to reason about execution, and explicit meaning lets us remove work that was never needed. In the cases this essay describes, the result could be algorithmically cheaper than fine-grained reactivity. Whether it is, on real pages, is what the next months have to show.

I want TEA's economy, and I want it to grow into something that can do more. I would like to describe the application itself precisely enough that its components, and much of the machinery around them, can be derived.

That is MetaKit UI, the successor to Foldkit we are working towards.

## Where to go next

- **What can I run today?** MetaKit: start with its [README](https://github.com/doeixd/foldkit-plus/blob/main/packages/metakit/README.md) and the [introduction](https://github.com/doeixd/foldkit-plus/blob/main/docs/blog/2026-11-26-introducing-metakit.md).
- **What is the order of work, and what is known and unknown?** The [direction page](https://github.com/doeixd/foldkit-plus/blob/ui-polish/docs/direction.md) and the [MetaKit plan](https://github.com/doeixd/foldkit-plus/blob/ui-polish/docs/design/metakit-PLAN.md).
- **What is the design of MetaKit UI?** The [successor RFC](https://github.com/doeixd/foldkit-plus/issues/612) and the [MetaKit RFC](https://github.com/doeixd/foldkit-plus/issues/598). One part of the successor RFC is out of date: MetaKit UI has its own runtime, and is not an adapter onto Effect UI.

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
