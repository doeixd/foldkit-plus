# Review of the MetaKit UI sketch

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
