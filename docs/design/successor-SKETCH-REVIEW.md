# Review of the MetaKit UI sketch

> **Superseded (2026-12-05).** The sketch it reviews is replaced by [`metakit-ui-DESIGN.md`](./metakit-ui-DESIGN.md) and rows 144 to 152 of the [decision register](./metakit/decisions/README.md), which the maintainer decided that day. This review is kept for the record. Questions in it that rows 144 to 152 answer are answered there.

**Status:** written 2026-12-05 by a delegated session, for the maintainer, who asked for a review of [`successor-SKETCH.md`](./successor-SKETCH.md) by six measures: powerful, flexible, retains information, achieves the aim, maintains type safety, elegant. The sketch was revised in the same change. This note says what changed and why, what in the first version was weak, what the revision still does not fix, and what only the maintainer can answer.

**What the review rests on.** The sketch's own last section lists what was read and run. In short: the plan, W7, W12's items and the rows the sketch touches were read whole; the issues, Effect UI's source and the existing packages were read by three research agents; and five probes were compiled and run against MetaKit at `1060237e0`. The probes are in the untracked folder `packages/metakit/.rsketch/`, kept so a number here can be rerun.

## The verdict in a paragraph

The first version had the right idea and stated it well: write the state change as data, and a change is routed, not discovered. Its weakness was in the second half of the design, reuse. It said a reusable piece is "a machine plus a function, placed with `Machine.lift` and moved with the same path substitution (`View.at`)", which is two placements that must agree, and it invented two constructors (`on(state.lines.key, …)` and `Add.for(line)`) for what `Machine.each` already does. It also compiled nothing, and the composition it called built turned out, when run, to miss two of its own gates. The revision names the missing value (a placement), makes an intent a call, and replaces "nothing was compiled" with code that was.

## What changed, and why

1. **A placement is the thing a view is written over.** `Machine.lift`, `Machine.each` and a root `Machine.place` each give `state` (typed handles) and `send` (intents). A reusable piece is a machine and a function from its placement to view terms. Why: placing the machine becomes the only placement there is, so state and picture cannot be put in two places. It is `#612`'s own reduction (comment of 2026-11-28 14:59: "Placement = Block + optic + instance identity/lifetime policy"), and it meets that comment's acceptance test of one machine shown twice and moved without resetting. The position "no Block type" stands, now with the value that makes it workable. *Measures: elegant, type safety, flexible.*

2. **An intent is a call, and the keyed input is gone.** `send.SetQty({ qty: … })` is a transition applied to expressions, which row 86 already says is what a mapping between environments is. The first version's `transition.for(row)` and its keyed-input constructor are dropped: a row's intent is the `send` of `each`'s placement at that row. One concept fewer in MetaKit (W12 item 39(c) is no longer needed), and the key reaches the intent from the placement and not from a string the author passes. A probe built an intent's guard as an expression in fifteen lines over the public API, so this is known to be small. *Measures: elegant, retains information, type safety.*

3. **One table for what a view holds.** A value is an expression; a control is a transition applied to expressions; server rows are a query applied to expressions. The first version listed four unrelated-looking things and a Surface beside them. A Surface is now the parameter of a view function: a placement is the widest one, a hand-written record a narrower one. *Measure: elegant.*

4. **Code that compiles.** The page now holds the counter and a cart built from a row machine placed over a keyed list, both type-checked and run against today's MetaKit with no cast and no annotation, and marks every other block *proposed*. Running them is what found items 5 and 6 below. *Measure: concrete.*

5. **A measured defect in the composition the design rests on.** A row machine's transition placed by `Machine.each` over a `Keyed` list steps in 2.2 ms at 1,000 rows and 404 ms at 100,000, and reports the whole list as written. The same change written by hand as `Transition.patch` takes about 50 µs at both sizes and reports one field of one row. Item 42 fixed the hand-written form and its probe had listed `each` as not tested. So gates G1 and G4 pass for a flat machine and fail for one cut into pieces, which is the opposite of the design's claim that where you cut changes nothing. The revision records it as a need, makes the slice use `each` so it cannot be hidden (row 17), and adds gate G16: the same counts however the application is cut.

   *2026-12-05, fixed (W12 item 42, part (h)):* measured again on the cart's row machine before the fix, `Add` took 2.9 ms at 1,000 rows and 649 ms at 100,000, `Rename` 6.0 ms and 607 ms, and a write below a row's top level 1.5 ms and 226 ms (and wrote null over the list); a guard reading a list of the row's own refused every step. After it, each takes 22 to 47 µs at both sizes, reads the fields of the addressed row and of no other, and reports the fields of that row it changed, as the hand-written `Transition.patch` does. G16 is held by `each-agreement.test.ts` (equal states, refusals, reported writes and rows read over random walks) and `each-step-time.test.ts` (the ratio at 100,000 rows to 1,000 within 2).

   *2026-12-05, fixed (W12 item 42, part (h)):* measured again on the cart's row machine before the fix, `Add` took 2.9 ms at 1,000 rows and 649 ms at 100,000, `Rename` 6.0 ms and 607 ms, and a write below a row's top level 1.5 ms and 226 ms (and wrote null over the list); a guard reading a list of the row's own refused every step. After it, each takes 22 to 47 µs at both sizes, reads the fields of the addressed row and of no other, and reports the fields of that row it changed, as the hand-written `Transition.patch` does. G16 is held by `each-agreement.test.ts` (equal states, refusals, reported writes and rows read over random walks) and `each-step-time.test.ts` (the ratio at 100,000 rows to 1,000 within 2).

6. **Six smaller findings about today's authoring**, each now in the list of what must change: `Machine.each` restates a key the list's Schema already declares; a transition with no input must declare an empty one; `Machine.compose` takes no `start` and `Machine.make` no children, so a machine with parts and a start is assembled by hand; `compose` names a child's transitions by joining two strings; `Graph.analyze` says a write to one row's field reaches a count of the rows; and `Machine.intent`'s message Schema is `Schema.Unknown` (the last is from item 39's probe, not this one).

7. **The resume section follows what was built on 2026-12-05.** The first version said the first press loads "no schema library and no interpreter", after row 37. Item 41(f) built a different path: a definition written by the build, found by its hash, loaded with the operators it calls and run by the interpreter, with no Schema, at 33,072 bytes minified. That is probably near 10 kB of Brotli, under the 20 kB bar, though nobody has compressed it. So lowering a step to plain code moves from the condition of resuming to an optimisation, and row 36 and part of row 37 are reopened on one measurement. The section also gives the envelope's shape and says what a Message's chunk holds: the transition and the bindings `Graph.analyze` already says it can reach.

8. **Routing, a read and the no-script page move into the first cut.** The first version put all three in the last cut, behind the DOM host. Each is the same mechanism as a click and needs no renderer, so Cut A now holds a route field, one read with a parameter from state, the demand evaluated per route, and a posted Message answered by the same step, all headless. Gate G17 holds the claim that a route's reads are known without building a view. *Measure: achieves the aim.*

9. **Demand is named and given a shape.** The first version said "the demand" without defining it. It is now a piece: the reads and subscriptions under the conditions of the view that currently hold, as an expression of the state, with one fiber per member. It keeps `#679`'s safety rules and declines its authored graph and `#606`'s `Remote.bind`, which the first version did not mention.

10. **A view's data shapes, and where a mistake is caught.** The page now gives the view's node types, the three tables a view is split into, what each costs, how an event's fields reach an intent without a closure, and a table of eleven mistakes with the line each errors on and whether that holds today. It names the two holes the design leaves open.

Smaller corrections: the name is decided (row 18), so "left open" is gone; "held to eight temporal laws over 42 cases" was Remote's reducer, with four differences and one missing test recorded, and is now said so; `Graph.readiness` is `queryReadiness` in `/graph/readiness`; `packages/successor` is 1,551 lines, and the two modules replaced are 291.

## What was weak in the first version

| Claim in the first version | What checking found |
|---|---|
| "Nothing here was compiled" | True, and it mattered: compiling found five things it could not have known, and one of them is that a composition it relied on fails its gates |
| "`Machine.each` moves [a child's transitions] over each element of a keyed list" (built) | Built, and linear in the list with a whole-list delta |
| `Add.for(line)`, `on(state.lines.key, …)` | A second way to do what `Machine.each` does |
| `View.at` moves a view "with the same path substitution" | Undefined, and a second placement |
| "It loads no schema library and no interpreter" | The built path loads the interpreter and no Schema |
| Routing and the server as Cut C | Against `docs/direction.md`: "part of its first slice, not features added once a client runtime works" |
| "Name: left open" | Decided 2026-11-28, row 18 |
| "eight temporal laws over 42 cases", under Sync | Remote's, with five rows not held |
| Effect UI's source "not read" | Read now at `9a74c82`. Of eight points of `docs/direction.md`'s account checked, six still hold; invalidation gained a second form (`reactivityKeys`), and the absence of capabilities could not be verified |

What the first version did well, and the revision keeps: the opening page; the built, measured, designed, hoped marking; "What is against the design" and "What would show the bet is wrong"; the gates as counts; and the table of where the sources disagree.

## What the revision does not fix

- **No view code exists.** The `h` builders, the three tables and the DOM host are designed. "Infers with no annotation" is unproved for the view layer, and TypeScript cost over many placed machines is unmeasured. Gate G18 and item 39(f) are where it will show.
- **The bet is still unmeasured.** Nothing here was run against Effect UI or Solid. The repository's own measurements still say most of a slow frame was derivation, and the answer to that (change plans, kept collections) is W12 items with no code.
- **The first-press chunk is an estimate.** 33 kB minified is measured for a counter with no bindings. A chunk with its bindings and a fold needs a loadable expression and a wider page profile, neither built.
- **Demand is the least worked-out piece.** A read as a value an expression can hold, and the set of them as a kept collection, has no MetaKit item behind it. It may turn out to need the authored graph it declines.
- **Memory.** A binding holds a reference per mounted row. A list of 100,000 rows needs windowing, which the page does not design.
- **Two type holes are named and left**: opaque reads are trusted, and a row's key passed to a parent's intent is a `string`.
- **How a placed machine's view reaches a lazily loaded child, focus management, animation and forms** are not designed. `#612` §4 has a nested-dismissal rule and `#637` a rule for presentation-time state; neither is carried into the page.
- **The cold-reader check was not run**, and the research agents' reports were not checked line by line.

## The decision rows

| Row | First version | This revision |
|---|---|---|
| 14, Effect UI adapter | No | Unchanged; adds what to adopt (the `Scene` and `Story` test style) |
| 17, first application | Cart, with a `domains-plus` replay | Cart built from placed machines, same replay |
| 28, sequencing form | `Transition.sequence` | Unchanged; adds steps taken together |
| 35, what speed is measured on | Five fixtures, four baselines, G1 to G15 | Adds G16 to G18; G1 gains `#612` §10's disabled-property and threshold clauses; Solid named as the deciding baseline |
| 36, who owns lowering | MetaKit for terms and steps | Same owner; the loaded form is the cold path's default and the plain function waits on a measurement; reopens part of row 37 |
| 39, merge safety | Per pair, from the invariant | Unchanged |
| A (new) | | A view is written over a placement; no Block type |
| B (new) | | A control sends an intent that is a call |
| C (new) | | Demand is derived; no loader, no authored resource graph |

Documents that now lag the sketch, which this change did not edit: the files of rows 14, 17, 35, 36 and 39 summarise the first version; row 37 says the first press loads no kernel module; W12 item 39 still lists part (c), the keyed input, and its done-when quotes the first version's cart; item 42 has no part for `each`.

## Questions only the maintainer can answer

1. **Is a Block allowed to be only a word?** `docs/direction.md` says "a Block is what an author writes". The revision keeps the word and gives it no type: it is a machine written to be placed. *Recommendation:* yes. A `Block` type that wraps a machine was already written once (`packages/successor/src/block.ts`) and adds a name and nothing else, and a type that pairs a machine with one view forbids two views of one machine.

2. **May the placement handles and the intent be built in MetaKit now?** They are MetaKit constructors (W12 item 39), and the rule is no public surface for a later stage while an earlier gate is open. *Recommendation:* yes, as stage 1 work, because they add no node and the successor plan cannot be checked by compiling without them. Fix `each` (need 3) first: it is a defect in what is already published.

3. **May a first press load the interpreter?** Row 37, decided on 2026-11-29 by the coordinating session, says no kernel module. *Recommendation:* measure the Brotli size of one Message's chunk before anything else in the slice, and accept the interpreted path if it is under 20 kB. It keeps one way to run a definition.

4. **Must every intent work without script, by default?** The revision makes the form or link the default output and has the build list the intents that have none. *Recommendation:* a listed intent is a build warning in the slice and an error once two applications run on it. An error from the start would make a drag handle fail the build.

5. **Functions or JSX for views?** The page uses plain functions (`h.div`), which need no compiler and keep rule 10. *Recommendation:* functions for the slice. JSX can be added later as another way to write the same nodes; it cannot be taken away once examples use it.

6. **Where does the code live, and under what package name?** *Recommendation:* a new `packages/metakit-ui`, published as `@doeixd/metakit-ui`, with `packages/successor`'s event-sourced machine and journals moved into it and its `Block`, `Surface` and `dom` modules deleted when Cut B replaces them.

7. **What happens on GitHub.** Closing `#644`, and saying on `#612` that its 2026-11-26 comments are superseded and its 14:59 comment is the one followed, are yours to do or to ask for. *Recommendation:* both, once the plan adopts row 14 and row A.

8. **Is "faster than Solid" the sentence to keep?** It is the goal in the 2026-11-28 post, and Effect UI's own benchmark puts Solid well ahead of it on small updates. The second post already says a fine-grained system could run the same specialised updates. *Recommendation:* keep Solid as the baseline that decides, and publish the sentence only per fixture won, as row 35 says.

## Against the maintainer's goals

**Status:** written 2026-12-05 by a third session, asked for a second and independent review. It measures the sketch against the maintainer's goals in his own words, and against his proposal, made while the review ran, of "one central store with declarative and static derivations/projections in metakit" as the foundation. It was asked not to confirm the review above, and it disagrees with it in seven places, listed below. The sketch was edited in the same change. What was read and run is in the sketch's last section; the probes are in `packages/metakit/.rsketch2/`.

### The verdict per goal

| Goal | Verdict | Evidence | Gap | What would close it |
|---|---|---|---|---|
| "Tree of type State machines" | Partly | Machines place under a field and over a keyed list with no cast; one machine has named states with typed edges and a diagram; a placed row machine now steps in 64 µs at 1,000 rows and 79 µs at 100,000 | The states do not survive placement: the parent has no phase table. A parent can write a child's state field and skip its edges. A child cannot be placed inside one state. No parent and child protocol was designed. The sketch barely mentioned named states | Four MetaKit needs (the sketch's needs 11 to 14) and gate G20 |
| "Potentially faster than solid" | Unproven; likely on folds, unlikely as designed on the public benchmark | A sum takes a delta in O(1) (built); a keyed step is flat (measured) | Nothing measured against Solid. Every fixture chosen favours the design. A step is interpreted and costs 6 to 79 µs. The second revision took lowering out of the slice | The rows of js-framework-benchmark as G19; a lowered step and bindings in Cut B |
| "Potentially more correct than Effect UI" | Yes in design; partly in code | Named states, guards as data, footprints, a prover, typed refusals, row incarnations: each built somewhere | Named states are lost on placement; opaque reads are trusted; nothing says what answers an emitted record | The sketch's table of bug classes; one writer per region (row E) |
| "Preserves lots of information… resume… compile away" | Mostly yes | Thirteen things read from definitions, about half of them built | `Machine.each` itself emits opaque nodes for a nested write; what answers an emit is undeclared, so the reachable set is everything; no formatting operations | G23; W12 item 39(e); formatting operations |
| "Renderer agnostic" | Partly; the view type as written was HTML's | A headless host in the first cut; `#637`'s vocabularies and lowerings | `tag`, `attrs`, `EventName` and `HostNode` in the node type; one vocabulary in the slice; a 66-line DOM renderer against Effect UI's three hosts | The view parametric in its vocabulary; a second vocabulary and a text plan in the slice (G21) |
| "Graceful degradation / progressive enhancement seamlessly" | Partly; yes for buttons, links and forms | Built on Foldkit with three Playwright tests; the form is the default output of a control | Nothing said where the store lives between two requests with no script. Drag, per-keystroke input, timers and live data have no form | One declaration per root of where it lives (G22); the build lists what has no form |
| "Elegant, correct. Type safe. Agnostic." | Partly | Expressions and substitution explain most of it; the cart compiles with no cast | See "Casts, strings and second ways" below | The store as the stated foundation; the listed removals |

### Each goal, concretely

**The tree.** In the second revision the tree of machines was the structure of state and of nothing else. Rendering followed views, data followed views (demand was "the reads named in the parts of the view whose conditions hold"), and code followed Messages. A view not being part of the tree is right and should stay. Data following the view is wrong, for the three reasons the sketch now gives, and it is changed. Parent and child did not communicate at all in the second revision: a placement gave a view `state` and `send`, and nothing said how a child reads a fact its parent owns or how a parent hears a child. The sketch now has three typed channels: declared reads supplied by the placement, emitted records taken by the placement in the same commit, and the store for everything else. All three are proposed.

**Solid.** Solid already routes a write to the text node that reads it, so fine-grained drawing wins nothing against it. What this design skips is discovering dependencies by running, building a computation per binding per row, re-running a memo to find it unchanged, and re-reading a list to fold it. What it adds is an interpreter on every step and binding, and a persistent store, a delta and an index walk on every commit. The per-frame cost is therefore in the step and the bindings, which is the opposite of where Solid's is. The fixtures that decide it are named in the sketch: every row of js-framework-benchmark (select, partial update, swap, remove, create 1,000 and 10,000, replace, append, clear, memory, startup); one row changed among 100,000 with a sum, a filter and a sort kept; a transfer with a displayed total; and a chain fifty deep. My expectation, unmeasured: ahead on the kept folds and the transfer, level on select, swap and remove, behind on create, replace and partial update until a step is lowered to plain code.

**Effect UI.** Eleven classes of bug are in the sketch's new table, each with what it rests on. The strongest are the ones that need no prover: a state with no spelling, an intent evaluated against the store when the event arrives and not against what was drawn, an invalidation list that is computed, and a prediction that is the same transition as the change. The weakest is the one the project talks about most: a proof is only as good as the tests that hold the prover to the evaluator (rule 24), and only one of 25 readers has a finished outside review.

**Information.** The sketch now has the ledger: what is read from a definition, and the five places a function is run and cannot be read. Two of the five are the project's own and are defects: `Machine.each` building opaque nodes, and an emit that does not say what may answer it.

**Renderer.** The view nodes are now parametric in a vocabulary and name no host. Three leaks remain in the sketch's examples and are marked as the HTML vocabulary's: `h.div`, `onClick`, and a button's `disabled`. The no-script form is restated as HTML's lowering of a host-neutral fact. Against Effect UI: it has three hosts and a view per host; this has one view for several hosts on paper and one small host in code.

**Progressive enhancement.** An intent whose input comes from the store, the row or a form's fields becomes a form post with nothing written. A link, a filter, a sort and a page number work when their value is part of the route. A field's Schema checks can be written as HTML constraints, which the sketch had not said. Optimistic update needs script by definition. It breaks down at input only a program can supply, and at state that lives nowhere a request can find it, which is why each root must say where it lives.

**Casts, strings and second ways** that remain, in the sketch or in the code it stands on:

- Strings: a tag written as text (`Eq.is(state.step, 'idle')`, item 32); `compose` and `attach` naming a child's transitions by joining two strings; `lazyChild(prefix: string)`; a row's key typed `string`; an emitted record's tag.
- Casts and annotations: no cast in any compiled block. One annotation, the parameter type of every view function. A start value reaches through a reference for its string (`phase.Closed.name`).
- Second ways: `Machine.make`, `compose` and `attach` for one job; `Machine.intent` beside `send`; `Aggregates.sum` beside `Arr.sum`; `Expr.in` (built) beside the sketch's `Expr.over` (proposed); `h.span(expr)` beside `h.text(expr)` in the sketch's own cart; `Surface.of` beside a parameter type; a transition beside an installation, which is deliberate and is the only pair here that should stay.

### One central store

*The maintainer later said more exactly what he means by the store. The last section of this note answers that, and the sketch's foundation was rewritten to it; what follows is the first answer and still holds.*

The proposal is right, and the sketch already depended on it without saying so: a placement rewrites a part's reads into "the whole application's state". It is now the sketch's foundation section, with a compiled example of two regions and a projection across both. `#612`'s comment of 2026-11-28 14:59 says the same thing in other words: "one logical authoritative Model, one application transition relation and one coherent commit boundary".

**Store and tree are both true.** The store is the state. The tree of machines is the store's Schema read as ownership: which region each machine owns, which named states a region has, and who may write it. A machine is a lens over a region, which is what `Machine.lift` and `each` already build. A view is projections laid out. A store-first design does not replace the machines; it says what they are machines *of*.

**What static projections buy**, each with its state: routing a change (built); keeping a value by a delta (built for sums and counts and for Remote's lists by hand-written keepers; designed in general); resume, because a projection is a hashed definition and never a closure (designed; the loadable form is built for transitions only); SQL for a projection over server rows (built); sync through one sequence of commits (built in pieces: Sync's journal, the successor's event-sourced machine); compiling away what nothing observes or nothing can change (designed); and any renderer, because a view holds projections and not host calls (designed).

**Three amendments**, without which it would be wrong:

1. *Roots with one authority each.* Browser fields, server rows, the URL and a replicated document are regions of the one store with different owners. One store with no roots would give a server's answer and a user's edit the same standing.
2. *Installations beside transitions.* An authority's already-decided value enters as a commit with no guard. Foldkit Plus has this split today (`ModelRef.set` against `Message → update`), and `docs/state-model.md` explains why.
3. *Host state outside.* Focus, hover, scroll, a caret and animation are not fields. One commit sequence is the single real bottleneck of one store, and a pointer move must not be a commit.

**Costs.** A commit costs what it writes (measured flat to 100,000 rows), so size is not the bottleneck; ordering is, and amendment 3 answers it. Scoping is by what a view function is handed and by one writer per region. Code splitting is unaffected, because a store is data: a region whose machine has not loaded is held as the value its Schema encodes. Type-checking the root's product type is the open risk and is unmeasured.

**Reuse and replace.** Reused as they are: MetaKit's paths, expressions, `Keyed`, aggregates, path index, footprints and observed step. Reused as a root: `foldkit-remote`'s normalised store, with its maintained reads as the first users of general kept collections. Replaced: `foldkit-surface`'s function-shaped `Projection` and `ModelRef` (an expression and an installation), `modifyFields` (a transition's writes), Remote's keeper per kind of definition (item 24), and `packages/successor`'s `Block` and `Surface`.

### Blocks

The question: does the design need a unit of authorship and reuse, a named thing, a type, or nothing beyond a machine and a view function?

| Choice | Reuse across applications | A widget library | Editor and CMS | Code splitting | Progressive enhancement |
|---|---|---|---|---|---|
| Nothing beyond a machine and view functions | Import both; place the machine | A module exporting a machine and views; its type says everything | Not enough: a document stores a kind by name | By Message and by row template | Unaffected |
| A word only (the review above) | Same | Same | The word then means two things in one repository | Same | Unaffected |
| A named value pairing a machine with a view | Same, less free: one view per machine | A registry to look names up in, which rule 9 forbids | What a catalog needs | A natural cut | Unaffected |
| A type | Adds a wrapper over `Machine` that carries nothing more; it was written once (`packages/successor/src/block.ts`) and is a name and a machine | Same | Same | Same | Unaffected |

**Recommendation: no Block in MetaKit UI, as a type or as a word, and keep `packages/composition`'s Block where a name is the point.**

- *In the core, the unit is the machine.* Once a machine declares the reads it needs and the records it emits, its type is the whole contract of a reusable piece: fields, intents, inputs, outputs and the Layers its handlers need. A view is a function over a placement. A library is modules. Nothing is left for a Block to say. This is also what the maintainer's first goal says: a tree of state machines, not of Blocks.
- *The word is worse than no word.* "Block" already means three things here: `direction.md`'s unit of authorship, `packages/successor`'s named machine, and `packages/composition`'s kind of content. `docs/direction.md` records what four meanings of "capability" cost.
- *Where a named thing is needed, it exists and is a different concept.* An editor's document stores "a `Hero` with these props" and must find it again after a deploy. That needs a persisted name, a props Schema and words for a person. `packages/composition`'s Block is exactly that, holds no view, and says so. On this design it becomes a catalog entry: name, props Schema, an optional machine for a node with state placed over the document's nodes, and a view per vocabulary. The page is an `h.each` over nodes with an `h.match` over the catalog's kinds, and a kind is where code is cut.
- *Progressive enhancement and code splitting do not need it.* A form comes from an intent, and a chunk from a Message or a kind.

This differs from the review above in two ways: the word goes too, and the claim "a placement gives everything a piece needs" was not true until reads and emits were added.

### Where the review above was wrong or too generous

1. **Its measured defect is already fixed, and its compiled cart no longer compiled.** `Machine.each` in the working tree takes two arguments and steps in flat time. The sketch's block is corrected and rerun.
2. **"Where you cut changes nothing" was accepted on one probe of one kind of machine.** It never placed a machine with named states. Doing so shows the states dropped, a parent skipping a child's edges, and no way to place a child inside a state. For a goal that begins "tree of type State machines" this is the largest gap in the design, and the review's own list of what it did not fix does not mention it.
3. **It kept "faster than Solid" while removing the one thing that claim needs.** It moved lowering to plain code out of the slice because resuming no longer needed it, and chose only fixtures the design should win. The public benchmark was not named.
4. **Demand derived from the view** contradicts its own position that a view is not where things live, and fails for an agent, for two renderers and for a guard that reads a server row.
5. **"A Block is a word"** left three meanings of the word and no account of what `packages/composition` needs.
6. **Progressive enhancement was accepted without asking where state lives with no script.** "The server runs the same step" needs a state to run it on.
7. **The view type it wrote is the DOM's** with general names, in a design whose goals say "agnostic" twice, and it put a second vocabulary after the slice.

What it got right and this review keeps: the placement as a value; the intent as a call; compiling what claims to compile; the gates as counts; putting routing and a read in the first cut; and its section on what is against the design, which this review adds to and does not soften.

### Questions only the maintainer can answer, added by this review

9. **Is the store the foundation, with the three amendments?** *Recommendation:* yes (row D). It is your proposal; the amendments are roots with one authority each, installations, and host state outside.
10. **Does "Block" leave the core entirely?** *Recommendation:* yes, word and type, with `packages/composition`'s kept as a catalog entry. This replaces question 1 above.
11. **May a parent write a child's fields?** *Recommendation:* no (row E). It breaks any existing machine that does, and it is what makes a child's named states true.
12. **Is a build step acceptable for the speed claim?** Interpretation stays the default and nothing is required to run. *Recommendation:* yes: lower steps and bindings to plain functions in a Vite plugin, hold them to the interpreter by test, and make the Solid claim only with it on. Without this I expect the claim to fail on the public benchmark.
13. **Is a second vocabulary worth its cost in the first slice?** *Recommendation:* yes, four tags and a text plan, as a blocking gate. It is the only thing that tests "renderer agnostic" before the view language sets.
14. **Where does local state live with no script, by default?** *Recommendation:* a root that declares nothing is script-only and the build lists the intents that read it; the route is in the URL; a root opts in to being carried in the page. A default of carrying everything in the page would put private state in a hidden field by accident.
15. **Does stage 1 take the four needs of the tree now?** Named states through a placement, a placement inside a state, one writer per region, and declared reads and emits are MetaKit constructors. *Recommendation:* yes, before the successor plan is written, for the reason question 2 above gives: the plan cannot be checked by compiling without them.

Documents that now lag, which this change did not edit: W12 items 5 and 6 do not say the successor depends on them; item 39 has no part for reads and emits or for one writer per region; W7 step 3 does not name js-framework-benchmark. (`docs/direction.md` lagged too and was brought up to date by the next section's change.)

## The model as the maintainer described it, and what the posts promise

**Status:** written 2026-12-05 by the same third session, after the maintainer said what he means by the central store:

> "When I say a store I'm imagining something like Elm's model. It's type safe but it's type safe in a particular way, where it's a type state of all of the subtree of type states. Then you can do async and stuff and time slicing by doing a derivation of the model. You don't actually have to clone everything. You can keep everything because everything's declarative and inspectable. Also a derivation of the central model, the central store, is itself a part of the central store, theoretically. Theoretically it's the same thing. What this enables is everything I laid out in the blog post. Does that all make sense?"

The four posts in `docs/blog/` (2026-11-25, 11-26, 11-28 and the untracked 12-01, "A Query Planner for the Whole Application") were read whole for this section. The sketch's foundation section was rewritten to it, and `docs/direction.md`'s stage 2 now says it in plain words. Nothing new was run.

### Does it make sense?

Yes. It is one idea, and it is a better statement of the design than either earlier revision had. Said in one sentence: the application is one value whose type is the tree of named states, and everything else, including what is shown, what is being fetched and what the world looks like with a pending change applied, is a derivation of that value and can be treated as part of it.

**Where it is strong.**

- *It removes distinctions the earlier revisions carried.* Stored against derived, local state against server data, a command against a subscription, the current model against an optimistic one: each pair is one thing with one difference (writable or not, who is the authority, nothing, and a list of pending transitions).
- *Each claim has code under it.* MetaKit's kernel already treats a path as an expression. Named states with typed edges are built. A version sharing structure with the one before is how a step works, and a one-row step is flat from 1,000 to 100,000 rows. "Base plus pending, refolded" is what Remote's optimistic layers and Sync's outbox do today.
- *It is what the posts need.* The post of 2026-12-01 turns on choosing which derived values exist at run time and where they are worked out. That choice is only free if no reader can tell a stored value from a derived one, which is exactly the fourth sentence of the statement.

**How I read each sentence, and one place I read it differently from the coordinating session.**

1. *"A type state of all of the subtree of type states."* The model's Schema is sums of products: a machine is one of its named states, a state holds fields and child machines. Agreed with the coordinator's reading.
2. *"Async and time slicing by doing a derivation of the model."* The coordinator read this as: pending work is a derived value with its status in the model. I think the sentence means two things, and the design should have both. First, a derived *model*: the world with a pending change applied is a derivation of the committed model and that change, so work can go on against it while the committed model keeps answering, and nothing is copied to make it. That is how the next two sentences ("you don't have to clone everything… you can keep everything") follow from this one. Second, what is *running* is a derived set over the model, and a value that is not yet current says so as a status. The sketch has both: statement 3 and statement 4 of its foundation.
3. *"You don't have to clone everything."* Read by the coordinator as history. I read it first as about the derived model above (a branch, an optimistic layer, a slice of work), with history as a consequence. Both are in the sketch.
4. *"A derivation is itself a part of the store."* Agreed: the difference between stored and derived is where a value is held and where it is worked out, not what kind of thing it is.

**Where it needs care.** Each of these has a paragraph in the sketch under "Where each statement needs care"; this is the short form.

| Hard part | The risk | The rule proposed |
|---|---|---|
| Typing the whole tree | A type that multiplies every region's states, or a view typed by the root, makes the editor crawl. `#612`'s first comment reports that of the nearest earlier attempt | Everything is typed against its own machine. Only the one place a child is placed sees the parent's type, and sees the child as a name. Unmeasured |
| What the type cannot say | "Which states can coexist" is true along the nesting only. A rule between two side-by-side regions is not a shape | It is an invariant on the Schema, shown by the prover. Say so wherever the claim is made |
| Derived is stored: cycles | A derived member that reads itself through another | A member reads stored members and members declared before it; a cycle built another way is refused by name |
| Derived is stored: writing | "The same thing" must not mean a derived value can be assigned | A write to one is a type error. Only stored fields are journaled, sent as truth or restored |
| Derived is stored: cost | Keeping every derivation up to date; or, per the 12-01 post's own example, leaving an intermediate stale because one transition did not need it | Kept only while observed; kept-or-rebuilt decided over all of a machine's transitions together; held to the reference on generated sequences |
| Keeping everything | An old version pins every row it had; a journal holds every input, secrets included | History is the journal plus checkpoints held on purpose, with a retention policy and redaction. Kept values belong to the head |
| Async as a derivation: cancelling | If leaving a state always interrupts, a payment can be cut off by a click | Work that must finish belongs to a state the user's transitions cannot leave |
| Async as a derivation: races | Interrupting a fiber does not stop an answer already sent | The answer names its request; a transition from a state that no longer holds it is refused |
| Async as a derivation: starting again | A resumed or reloaded page runs the work again | At least once, never exactly once. The request's id is a field of the state, and the other side deduplicates on it |
| Async as a derivation: effects | A derivation is pure; an effect is not | The derived set holds descriptions. A handler supplied by an Effect Layer runs each, typed `Effect<Message, never, R>` |
| Time slicing | Showing a value that is behind beside ones that are current is two versions in one paint | "Behind" is part of the value's type, the same status a server read has, and a view must handle it |

### What the posts promise, and the mechanism for each

Each row is a capability a post states, the mechanism in the revised sketch that delivers it from the one model, and how far that mechanism exists. "Built" means in the repository today, not in MetaKit UI, which has no runtime.

**From "Beyond Components" (2026-11-28).**

| Promised | Mechanism | State |
|---|---|---|
| Layout does not decide state, re-rendering or fetching | One model; a view is a derivation of it and owns nothing | Designed |
| Reuse without a mini-application per widget; splitting a file never changes speed | A machine placed by substitution; gate G16 | Half built |
| Plain TEA stays available for a small counter | An ordinary handler as an opaque transition, with a wide footprint | Built |
| Named states; a transition typed by the state it leaves and enters; invalid states have no spelling | The model's type is the tree of named states | Built for one machine; not through placement |
| Parallel regions without listing every combination | A state is a product of fields and children | Built (a struct) |
| One transition across regions as one atomic commit (`Logout`) | Steps taken together against one state (row 28) | Planned |
| One declaration read by evaluation, SQL, an interval checker and a solver, each agreeing or refusing | MetaKit's readers and rule 1 | Built |
| Invariants proved, or a counterexample | `Prove`; cross-region invariants on the Schema | Built for one machine's Schema |
| A total left alone by a transfer, with nothing run | A change plan answering *preserved* (W12 items 3, 21) | Planned |
| A derived value updated from the change, per operation | Each operation's delta rule; kept collections (items 1, 21, 24) | Built for sum and count |
| The compiler chooses among preserving, a delta and recomputing, and falls back | The plan per transition and value; gate G3 | Planned |
| Abstractions vanish in the browser; a counter ships no math engine | Lowering to plain functions (item 13); a module per operation; a chunk per Message | Chunk built; lowering planned |
| A pure sequence that nets to nothing writes nothing | `Transition.sequence` and simplification | Planned (row 28) |
| A value known from a refinement folds to a constant | Specialising under what the Schema says (item 20) | Planned |
| A screen's reads say what to fetch; missing fields batched; a write returns the fields it changed | A read is a derivation over the server's root; demand is derived | Built on Foldkit; designed here |
| A write's footprint compared with each query before it runs | `reaches` | Built, one caller |
| Offline journal; which pairs of edits merge safely | Base plus pending; `/pairs` and the invariant (row 39) | Built in part |
| A page resumes with only the state reachable transitions read; later stages deferred by named state | The slice and the reachable set (item 14); chunks by hash | Planned; chunk built |
| One rule in the UI, the API, SQL and native code | MetaKit's targets (W6) | Built for JS and SQL |
| One machine on a web page, a terminal and native; an agent, a command line and a test as targets | A view parametric in its vocabulary; a Surface | Designed; one small DOM host |
| Tools that say why an action is disabled, what a screen will fetch, why a computation was skipped | A refusal carries its reason; a plan carries its evidence (W9) | Built for guards |
| Tests generated from the machine | W12 item 16 | Planned |
| One typed Message as UI event, test input, agent command and journal entry | An intent | Designed |

**From "A Query Planner for the Whole Application" (2026-12-01).**

| Promised | Mechanism | State |
|---|---|---|
| The change in a derived value worked out from the operation, by rules per operator | Delta rules on operations (item 21) | Planned |
| A delta that simplifies to nothing means no maintenance | *Preserved*, under the laws of the number type; floats refuse | Planned; laws built |
| A chain of a hundred derived values updated in one step when only the last is observed | Substituting a derived value's definition into its reader, and keeping only what is observed | **In no item.** Needs derived values as first-class terms, which the model now gives |
| The stale intermediate (its "Something went wrong") avoided | Kept-or-rebuilt decided over all transitions together | **In no item** |
| Grouped sums over related rows, with changes that cancel per key | Kept collections with keyed deltas (item 24); `/relation` | Planned; relations built |
| A count that changes only when a threshold is crossed | A delta with a condition, specialised under known facts (items 20, 21) | Planned |
| A summary nobody declared, discovered by differentiating and factoring | Synthesising an auxiliary kept value | **In no item.** The post calls it research, and it should stay that until the rest is measured |
| Choosing between algorithms by cost | A cost model over the workload | **In no item.** Research |
| Work limited to what an operation can affect and an observer needs | Keeping only what is observed; the derived running set | Designed |
| The same observation worked out on the client or the server, by what the client may see and already has | Where a derivation is worked out is a decision, not part of its kind; the slice per principal (item 14(c)); row 90 | Designed |
| Database, server, sync and client programs from one declaration | SQL lowering; server-side keeping; revisioned patches; bindings | Built for SQL; the rest designed |
| Independent branches run at the same time | Effect; ready reads run together | Designed |
| The maintenance law as test, proof and explanation | Row 135; item 1; gate G3 | Planned |
| A preserved remote observation sends nothing | Sync publishes only observations whose value changed | Designed |

**From "Stop writing the same business rule four times" (2026-11-26) and "One declarative kernel" (2026-11-25).** These describe what exists, and the model reuses each as it is: a rule on a Schema as a database check; a guard judged on partial input to disable a button; a transition as a parameterised SQL update; a proof with a replayable counterexample; functions with contracts; the interpreter as an Effect service; a subpath per namespace; one machine driving `update`, graphs, forms and agents; Messages held for a chunk that has not loaded; a write placed into 100,000 loaded rows in 17 comparisons; journal replay from a cursor; and a page that answers a press before the framework loads. All built, the last four on Foldkit.

**What the map shows.** Every promise has a mechanism on this foundation. Four are in no plan item, all from the 12-01 post, and two of those are research by the post's own account. The async and time-slicing sentence of the maintainer's statement is in no post at all: it is new, and the sketch's row F and gates G25 and G26 are its first design.

### Proposed W12 items

Not added to the plan files; listed for the coordinating session. Each is a MetaKit constructor or reader, so each passes §4.3 before it is built.

1. **A machine declares its named states, and a state holds fields and child machines.** The Schema is derived from the states. Subsumes item 6's focus through a variant for this use, and widens item 5: a placed machine keeps its states and edges.
2. **One writer per part of the model.** A write into a placed machine's part by another machine's transition is refused where it is built.
3. **A machine's declared reads and emitted records, supplied and taken by its placement** (row 85).
4. **Derived members.** Declared on a machine, read through its handle as a stored field is, not writable, with a cycle refused. A reader cannot tell which it has.
5. **What a state runs, and what answers it.** A description of work on a named state, with its answering transitions named by value and checked to leave that state. Replaces item 39(e).
6. **One status type for a value that may be behind, waiting or failed**, with the maintenance law extended to say what *behind* promises.
7. **Which derived values to keep, decided per machine**, with an unobserved chain folded into its last value. Extends item 21, which plans one transition against one value.
8. **A history**: a journal of transitions by definition hash with inputs, checkpoints, retention and redaction; and a derived model (a base and pending transitions) whose kept values move by deltas.
9. **A type-check fixture for a tree ten states deep**, added to item 39(f).
10. **Research, not gated:** an auxiliary summary found by differentiating and factoring, and a cost model for choosing a plan.

### Questions for the maintainer, added by this section

16. **Is my reading of "async by a derivation" yours?** Both a derived model that work proceeds against, and a derived set of what is running. *Recommendation:* both; if you meant only one, the other still follows from it.
17. **May work with a result stop being an emitted command and become a state?** It changes how every asynchronous flow is written, and it is what makes a reloaded page resume its work. *Recommendation:* yes (row F).
18. **Is "at least once" acceptable for work restarted on resume?** *Recommendation:* yes, with the type requiring an id on any state that runs something.
19. **Does a derived member get a name on its machine, or stay a `const`?** The posts name them with strings (`Derived.make("total", …)`); item 7 chose a `const`. *Recommendation:* a member of the machine it belongs to, reached by value, and a `const` for one that crosses machines. No string either way.
20. **Do the two research items of the 12-01 post wait?** *Recommendation:* yes, until the count gates and the Solid comparison are in. They are where the largest gains are and also the least certain.
