# MetaKit to Alchemy: a domain and its infrastructure as targets

**Status:** low priority, on the back burner; a design for later; [W6](./metakit/workstreams/W6.md) (targets), building on `#739`. Written 2026-12-05 by a delegated session. Nothing here is to be built now, and nothing in it is built unless it says **built**. **Probed** means compiled for this page, in the untracked folder `packages/metakit/.ralchemy/` (three files: `stock.ts`, `aggregate.ts`, `plan.ts`; each holds a deliberate `@ts-expect-error`, the proof that it was checked). Its sibling on the same shelf is [MetaKit and Nix](./metakit-nix-DESIGN.md), written the same day; both end on the core findings building them would yield.

**The question**, from the maintainer, verbatim: "Theoretically metakit could compile down to Alchemy.run primitives/resources/domain objects, etc?"

**And a second one**, the same day: "If we just record our transitions, voilà, event sourcing pops out? ... And how it relates to alchemy.run?" The general answer is [MetaKit and MetaKit UI: event sourcing](./metakit-ui-event-sourcing-DESIGN.md), whose section "Alchemy" points here. This page gives the Alchemy side of it in "Event sourcing on Alchemy" and does not repeat that page.

## The short answer

Yes, at two layers, and the second is smaller than it first looks.

**Alchemy** ([alchemy.run](https://alchemy.run)) is two things in one project. Its infrastructure half declares cloud resources (a Worker, a D1 database, an R2 bucket, a queue) as Effect code, and a provider per resource type creates, updates or deletes the real thing to match. Its **Domain** half, `@alchemy.run/domain` ([docs](https://alchemy.run/domain/)), is an event-sourcing framework on Effect: a **command** asks for a change, an **aggregate** decides it against its own state and records **events**, and **views**, **policies**, **sagas** and **projections** react to those events. Domain runs in memory for tests and on Cloudflare Durable Objects in production, where it chooses the infrastructure for its own parts.

1. **The domain layer: a MetaKit machine can be lowered to a Domain aggregate.** One transition becomes one command; its guard becomes that command's refusal; its emitted records, carrying what the step wrote, become its events; and `evolve` (Domain's "apply this event to state") becomes "put the written values there", with no author code. Invariants on the state Schema become the aggregate's invariants. **Probed:** a three-transition stock machine and the aggregate a lowering would print, with `decide` running MetaKit's reference step, type-check against the installed `@alchemy.run/domain` 2.0.0-beta.86 with no cast.
2. **The infrastructure layer: most of it Domain already derives, so MetaKit should not.** Domain on Cloudflare already puts each aggregate, view, policy, projection and stream in a Durable Object and runs sagas on Cloudflare Workflows ([Cloudflare](https://alchemy.run/domain/cloudflare)). What is left for a MetaKit plan is what Domain does not host: a server **root** (a top-level state owner with a key and authority) kept in SQL rather than as events (a D1 database with migrations from the SQL lowering), a replicated document (a Durable Object of its own), a journal exported for replay (an R2 bucket), a period not tied to any one instance (a cron trigger), and the grants between them. The plan is data computed from the application's value; applying it is Alchemy's.
3. **What MetaKit adds over Domain is not proofs alone.** Domain now has a verifier of its own that proves rules from the TypeScript source of `decide` and `evolve` (below). What MetaKit adds is that the same rule is also SQL, a disabled button, a form and a **footprint** (the fields a transition reads and writes); that every definition has a content hash; and that nothing is read from source. What Domain adds over MetaKit is a hosted event store, durable delivery, exploration with injected faults, and a lock file over rules.

The thesis of `#739` holds and is sharpened: **MetaKit describes meaning, Effect executes, Alchemy hosts**, and Domain is a *target* of MetaKit (a reader that prints an aggregate), not something MetaKit becomes.

## Where this sits, and its relation to `#739`

`#739` ("MetaKit: lessons from Alchemy Domain") asked, among much else, for an "Alchemy interoperability experiment": map a supported subset to Domain aggregates, commands, decide and evolve handlers, views and invariant verification, against a pinned revision, with named refusals for what does not map. [Row 137](./metakit/decisions/137.md) placed it: "An Alchemy adapter, agents and forms: stage 3, research only until then", and it recorded that "Alchemy's own source was not read". This note is that research, written down for later. It changes no decision.

Three things it found that row 137 did not have, because Alchemy was not read then:

- **Domain has a symbolic verifier** at its current source (`Verify.model`, `Prove.decision`, `Explore.report`; [verifying models](https://alchemy.run/domain/verifying-models)). `#739` P0 asked to compare MetaKit's prover with it; the comparison is now possible and is in the mapping table.
- **Domain has a decision across several aggregates** (`Domain.Decision`, all-or-nothing; [decision](https://alchemy.run/domain/decision)). A MetaKit transition of a common ancestor of two roots has a direct target.
- **The repository pins beta.86, which has neither.** Both are on Alchemy's `main` (`packages/domain/src/Verify.ts`, `Decision.ts`, `Prove.ts`, `Rewrite.ts`, `Compaction.ts` at `67f757b`, 2026-12-05, listed through GitHub's API). The newest published beta is 2.0.0-beta.88 (2026-12-03). A build would pin a revision that has them.

**Stage.** `docs/direction.md`'s order puts this at stage 3 at the earliest for the domain layer (Foldkit Plus rebuilt on the successor, where `foldkit-remote-domain` lives), and after stage 2's roots for the infrastructure layer. Nothing here asks for public surface now.

## The domain layer

### The smallest example

A product's stock, with a rule that reservations never exceed it.

*probed* (`.ralchemy/stock.ts`, abridged: `Restock` and `Release` are omitted; `Release` is `Reserve`'s mirror):

```ts
import { Schema } from 'effect'
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Quantity = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 }))

export const Stock = Schema.Struct({ stock: Schema.Int, reserved: Schema.Int }).pipe(
  Expr.refine($ => Expr.all(Ord.gte($.reserved, 0), Ord.lte($.reserved, $.stock))),
)

const Reserve = Transition.make({
  state: Stock,
  input: Schema.Struct({ quantity: Quantity }),
  when: ({ state, input }) => Ord.lte(Num.add(state.reserved, input.quantity), state.stock),
  apply: ({ state, input }) => [Transition.set(state.reserved, Num.add(state.reserved, input.quantity))],
  emits: ({ state, input }) => [
    Transition.emit('StockReserved', {
      quantity: input.quantity,
      reservedAfter: Num.add(state.reserved, input.quantity),
    }),
  ],
})

export const StockMachine = Machine.make({
  state: Stock,
  start: { stock: 0, reserved: 0 },
  transitions: { Restock, Reserve, Release },
})
```

What a lowering would print, written by hand for this page:

*probed* (`.ralchemy/aggregate.ts`, abridged to `Reserve`; `reserve` is the file's `reserveInline`, and the file builds all three commands through one helper):

```ts
import * as Domain from '@alchemy.run/domain'
import { Result, Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import { Stock, StockMachine } from './stock'
// RestockCmd and ReleaseCmd follow the same pattern as ReserveCmd (abridged).

export class StockReserved extends Domain.Event('StockReserved', {
  quantity: Schema.Int,
  reservedAfter: Schema.Int,
}) {}
export class Refused extends Domain.Rejection('Refused', { reason: Schema.String }) {}
export class ReserveCmd extends Domain.Command('Reserve', {
  target: Schema.String,
  input: { quantity: Schema.Int },
  events: [StockReserved],
  rejects: [Refused],
}) {}

const reserve = (state: typeof Stock.Type, input: { readonly quantity: number }) =>
  Result.match(Transition.step(StockMachine.transitions.Reserve, state, input), {
    onSuccess: ({ emitted }) =>
      emitted.map(r => new StockReserved({ quantity: r.quantity, reservedAfter: r.reservedAfter })),
    onFailure: refused => new Refused({ reason: refused.reason }),
  })

export class StockAggregate extends Domain.Aggregate('Product', {
  id: Schema.String,
  state: Stock,
  initial: { stock: 0, reserved: 0 },
  commands: [RestockCmd, ReserveCmd, ReleaseCmd],
  decide: { Reserve: (state, cmd) => reserve(state, { quantity: cmd.quantity }) /* … */ },
  evolve: { StockReserved: (state, event) => ({ ...state, reserved: event.reservedAfter }) /* … */ },
}) {}
```

What compiling it showed:

- **A command is one transition, not one Message of the machine.** The first draft stepped the whole machine (`Machine.dispatch`) and failed: `dispatch` types the emitted records as the union over every transition, and Domain requires `Reserve`'s `decide` to return only `Reserve`'s events (`Type 'Restocked | StockReleased | StockReserved' is not assignable to type 'StockReserved'`). Stepping the one transition (`Transition.step`) gives exactly its own records, and it compiles. So the lowering is per transition, which is also what Domain's `commands: [...]` list is.
- **Domain's state Schema is MetaKit's.** `state: Stock` takes the refined Effect Schema unchanged, refinement and all.
- **`evolve` copies.** Domain's own rule is "events carry the outcome `decide` worked out, so `evolve` copies it instead of repeating a rule" (its bundled skill, "Rules that keep a model correct"). MetaKit's step knows what it wrote, so an event that carries the written values gives an `evolve` that is "put these values there", derivable with no author code. In the example the author named `reservedAfter`; a lowering would check that every written place is carried, or carry the writes itself (next section).
- **One rejection for every guard is too coarse.** Domain expects each way a command is refused to be its own class (`InsufficientFunds`, `NotOpen`), which a client catches by tag. MetaKit's guard is one expression and its refusal one reason. See "What building it should teach the core", stress point 4.

### What the event is: the writes, plus the facts the author named

The event-sourcing page decided that an admitted entry holds two things with different standing: **the event** (each written place with its new value, and the emitted records) is the truth, and **the command** (the transition's definition hash and its input) is the cause ([event sourcing](./metakit-ui-event-sourcing-DESIGN.md), "The decision: record what was asked, and what happened").

That lands on Domain without strain, in one of two shapes:

| Shape | The Domain event is | `evolve` | Fits Domain's guidance |
|---|---|---|---|
| **A. The named facts carry the outcome** | Each emitted record, as its own `Domain.Event` class, with every written value among its fields | Copy those fields | Yes: events are named business facts in the past tense, "named after what happened in the business, not after what changed in a database" ([event](https://alchemy.run/domain/event)) |
| **B. One generic event per step** | `Stepped { by: hash, writes, records }` | Apply `writes` | No: it is a database change log under a business name, and views and policies must unpack it |

**Recommendation: A, with B's two fields kept beside it.** The lowering checks that each transition's records together carry every place it writes (a reader over the transition; refused by name where they do not, the remedy being one more field). It adds the definition hash of the transition that decided as a field of each event (`by`), because Domain's envelope (`id`, `stream`, `seq`, `at`, `commandId`) has no place for it. A transition that writes and emits nothing gets a record named by the author or is refused by default (opting into Shape B is explicit): the lowering does not invent business names.

### The mapping table

"Exact" means the meaning carries over with nothing lost; "partial" says what is lost or added.

| MetaKit | Alchemy Domain | Fit | Lost or added |
|---|---|---|---|
| A root's machine, one instance per key | `Domain.Aggregate`, one Durable Object per id | Partial | The aggregate is the unit of atomic commit, so it is a whole root instance, not any machine. A row machine placed by `Machine.each` inside a root is part of that root's aggregate, not an aggregate per row |
| The state Schema | `state` | Exact | The same Effect Schema |
| Named states (`states`, phases) | A `TaggedStruct` union as `state` | Exact | Domain's narrowing helpers (`openFor`) are written by hand; MetaKit's `from(state.Open)` is the guard |
| A transition | A `Domain.Command` and its `decide` branch | Partial | Per transition (probed). `decide` becomes data: footprint, SQL, proof, form. Domain's `reply` has no MetaKit counterpart and is derived from the state after, or omitted |
| `Machine.messages(machine)` | The union of an Api's command payloads | Exact on the wire | Domain adds `target` (the aggregate id) outside the input; the lowering takes it from the root's key |
| A supplied value (filled by the server, never by the client) | A `Domain.RequestContext` provided by middleware | Exact | Both refuse a value from the body. Domain's `now` (third argument of `decide`) is a supplied instant ([row 25](./metakit/decisions/025.md)) |
| A guard's refusal | A `Domain.Rejection` listed in `rejects` | Partial | One reason today against named rejections; stress point 4 |
| An emitted record | A `Domain.Event` | Partial | Must carry the outcome (shape A). Domain needs a Schema per event; a record is typed by its expressions, not by a Schema value; stress point 2 |
| The writes | `evolve` | Exact once events carry the writes | `evolve` becomes derived and total by construction, which Domain asks authors to ensure by hand |
| An invariant on the Schema (`Expr.refine`) | An aggregate's `invariants` | Exact meaning | Domain: "an invariant is a claim about `decide` and `evolve`, not a guard", as MetaKit's is. The two provers differ (below) |
| `ensures` and temporal obligations | An aggregate's `transitions` rules; `eventually`, `sometimes` | Partial | Domain checks `eventually` on completed sequences, does not prove it |
| An invariant across two roots | Model `invariants`; `Domain.Relation` | MetaKit has no counterpart yet | Stress point 5 |
| A transition of a common ancestor of two roots | `Domain.Decision`: reads several instances, records on all or none | Partial | A decision cannot call an external system or be scheduled; a MetaKit transition never calls anything, so nothing is lost; the footprint gives `reads` and `keyOf` |
| A footprint | A decision's `reads`; a view's `from` | Partial | MetaKit's is per field and must/may; Domain's is per aggregate |
| A derived member over one root | A `Domain.View` keyed by that aggregate (or its `computed`) | Partial | Domain's view `evolve` is written per event; MetaKit's change plan derives it (W12 items 3, 21) |
| A derived member across keys (a total over every product) | A `Domain.Projection` into D1 and a `Domain.Query` over it | Partial | The query is MetaKit's SQL lowering; the projection's upsert is the delta |
| A derived member's content hash | A view's `version`, an integer bumped by hand | MetaKit adds | A changed definition hash is a changed view; Domain wants a rising integer, so the hash maps to one through a lock file |
| A journal entry, stepped and admitted | An event in its envelope (`stream`, `seq`, `at`, `commandId`) | Partial | MetaKit adds the definition hash (as a field, above); Domain adds deduplication by `commandId` |
| A journal entry, refused | Nothing | Lost | A rejected command records no event in Domain (its receipts are deduplication rows, kept for a window). The event-sourcing page keeps refused entries at the retention policy's choice; on Domain that is a policy or a log outside the store |
| A checkpoint | `Domain.Compaction`: roll-up events that carry the state | Close | Domain checks at run time that folding the roll-up from `initial` gives the state (`CompactionLossy`), which is the same law |
| A migration as a transition (W12 item 11) | `Domain.Rewrite` (rewrites recorded history), adding optional fields, a view `version` bump | Partial | Domain has no upcasting of events ([event](https://alchemy.run/domain/event) covers only optional fields and new events). MetaKit's "new segment at a checkpoint" has no Domain spelling yet |
| Retention, redaction | Dedupe windows (30 days for receipts); `Schema.Redacted`; `Rewrite` with `delete: true` for erasure | Close | Both use Effect's `Schema.Redacted`. Domain's `Vault` (on `main`) may answer the event-sourcing page's open question of erasure; not read |
| A waiting state with `runs` (work in flight) | A policy reacting to the event that entered the state, calling an `ExternalSystem`, answering with a command | Partial | See "Durable execution" |
| A chain of waits (`Flow`) | A `Domain.Saga` | Partial | A saga is an Effect workflow: opaque code, replayed |
| The request id law | `commandId`; deterministic ids for commands sent from handlers | Exact in spirit | Domain's dedupe forgets after its retention window; stress point 6 |
| `Timer.after` in a server root's state | `schedule(ref, command, { after })`: durable, per instance, on the object's alarm | Close | Domain schedules only commands that never reject; MetaKit's answering transition may refuse (a late answer) |
| `Timer.every` on a singleton root | A cron trigger (`Cloudflare.Workers.cron`) | Close | Not per instance |
| A MetaKit `Policy` (who may) | Api middleware, checks in `decide`, a view's `validate` | Partial | One rule lowered to all three, as `foldkit-remote-domain`'s `Lower.write` already does with guard policies |
| Conformance cases, a refuted arm's witness | `Story` (given events, when a command, then events) | Close | `#739` P0 asked for witnesses exported as stories: Domain's `Story` is a ready target |
| `Prove.machine` | `Verify.aggregate`, `Prove.decision` | Different provers | Below |

### Two provers

Domain's verifier ([verifying models](https://alchemy.run/domain/verifying-models), [what can be verified](https://alchemy.run/domain/verifiable-code), both read 2026-12-05; its source was not read) reads the TypeScript of `decide`, `evolve` and `keyOf`. It reports each rule at one of six strengths:

- *proved*: a solver, over all allowed states and inputs;
- *checked*: every sequence up to two commands, with redelivered events, reordered reactions and rerun saga steps injected;
- *sampled*: 200 seeded random walks of up to 12 commands;
- *reached*: for `sometimes`;
- *agreed*: the real code run on the inputs the prover chose, failing where they differ;
- *run on the real model*.

It refuses `async`, `Date.now()`, mutation of inputs and division by an input, naming the file and line. It can suggest a missing invariant (simple integer comparisons). It locks rules in a file and fails CI where a rule disappears or allows more, checking a new invariant against the locked one with the solver.

Against MetaKit's:

- **What Domain's has that MetaKit's lacks:** faults injected into bounded exploration (redelivery, reordering), which is a model of at-least-once delivery MetaKit has nowhere; invariants across aggregates (`Relation`, model invariants); suggestions of missing invariants; and a lock with a direction, which is W12 item 11's "direction of a change" already built as a product.
- **What MetaKit's has that Domain's lacks:** the four outcomes, with `Unknown` never read as true ([plan](./metakit-PLAN.md) rule 2); no source reading, so a rule an agent sent as data is provable; the same term lowered to SQL and a form; proofs kept by content hash and reused (`Artifact.EvidenceStore`).
- **Where they meet usefully:** an aggregate lowered from a machine can be given to Domain's verifier as well. Two provers built differently agreeing on one rule is evidence of a kind plan rule 4 keeps apart from a proof (it is a cross-check, not MetaKit's verdict). An opaque MetaKit transition (`Transition.opaque`), which MetaKit's prover cannot read, may be in the fragment Domain's verifier can, since Domain reads source: the report would name such arms and what Domain said of them.

## What `foldkit-remote-domain` already does

`packages/remote-domain` (0.3.0, experimental, pinned to beta.86) and `examples/writes-domain` bridge two other things than this note does: Foldkit Plus's Remote store on the page, and a Domain Api on the server.

- **`DomainRemote.view`, `.command`, `.query`** bind a Remote `Entity`, `Mutation` and `Query` to a Domain view, command and paged query. **`DomainRemote.layer`** is a `RemoteClient` over the Api client: it derives a deterministic `commandId` from Remote's operation id and a digest of principal, target, keys and input (`commandId.ts`); it turns a command's receipt (`{ stream, version }`) into a read-after floor so a lagging view never overwrites a committed write; and it maps Domain's rejections to Remote's refusals.
- **`Lower.write`** (`lower/write.ts`) compiles a declared `foldkit-entity` `Write` (whose rules are MetaKit expressions, through `foldkit-entity`'s dependency on MetaKit) together with its invariants, transitions and `foldkit-guard` policies into an aggregate. It derives the command, its rejections (`Conflict`, `Unmet`, `Invalid`, `Forbidden`, `Unauthenticated`, `NotFound`, `Reused`), `decide`, `evolve`, the reply and the view; **the event, the record and `apply` are supplied by the author**. `Lower.check` refuses a write that reads across rows (`OutsideBoundary`) or reads an unstored member (`NotPersisted`).
- **`Imported`** wraps a Domain command with no declared write, with a footprint that is derived, declared (with who declared it) or unknown, and prints a Markdown summary to snapshot-test against upstream changes.
- **`Fixture.make`** hosts a Domain model in memory as a `RemoteClient`, with view delivery paused until `drain`.
- **`writes-domain`** holds one write (`ReserveStock`) to one answer under SQLite, memory and a Domain aggregate, and walks a reservation round the loop, a lost reply and its retry included.

**How this note generalises it.** `Lower.write` lowers *one write to one row*. A machine lowering lowers *a root*: named states, several transitions, emitted records, child machines, and through `Domain.Decision`, a transition across roots. Its `event`, `record` and `apply` stop being author-supplied, because shape A derives `apply` from the writes and checks the record against them. The receipts, floors and `commandId` digest of the client half are the server-root installation path of the MetaKit UI design (an authority's answer enters as an installation), already working.

**Recommendation: absorb, do not replace.** The machine lowering goes into `foldkit-remote-domain/lower` as `Lower.machine`, beside `Lower.write`; when stage 3 rebuilds `foldkit-entity`'s writes on MetaKit transitions, `Lower.write` becomes `Lower.machine` over a one-transition machine and is removed (one way to do it). The client half stays and becomes how a page's server root is installed from a Domain authority. The MetaKit kernel imports nothing of Alchemy (plan rule 23: the target reads MetaKit through its public entries). What this breaks, when built: `Lower.write`'s author-supplied `event`/`record`/`apply` options, and every call that passes them.

## Event sourcing on Alchemy

This section answers the maintainer's second question on the Alchemy side. The general answer, that a recorded transition is a command and an event, is [the event-sourcing page](./metakit-ui-event-sourcing-DESIGN.md).

**The journal and Domain's event store.** One root instance's journal is one Domain stream (`Product/p1`): both are totally ordered within the instance and unordered across instances. A stepped, admitted entry is an event (shape A); a checkpoint is a compaction's roll-up; an installation has no Domain counterpart on the server, because on the server the aggregate is the authority and nothing installs into it. Domain keeps the store, the order and the single writer (one Durable Object per instance, committing "its events, state, idempotency receipt and outbox in a single transaction", from its hosting reference). MetaKit keeps the format of what is written and the readers over it.

**A transition standing in for a command handler.** What it gains, against a hand-written `decide`: the footprint (which fields it reads and writes, so a view that cannot change is not woken, and a decision's `reads` are known); the same guard as a SQL `WHERE`, a disabled control and a server's refusal; proofs over the term and kept by hash; a derived and total `evolve`; and a content hash per command, so a changed rule is a changed definition with a name. What it loses: anything a closure can do and a term cannot. A `decide` that reads a service through middleware (Domain allows `yield* CurrentActor` in an `Effect.fn` handler) needs that value as a supplied input; a rule outside MetaKit's vocabulary is an opaque transition, which lowers (its handler is called from `decide`) and is reported.

**Domain's projections and MetaKit's derived values.** A Domain view is a fold per key with an `evolve` per event, written by hand and rebuilt from history when its `version` is bumped by hand. A MetaKit derived member is an expression, and its change plan says per transition whether it is unaffected, preserved, moved by a delta, or recomputed. Lowered, each (transition, derived member) pair whose plan is a delta becomes that view's `evolve` branch for that transition's event; *unaffected* becomes no branch (the view does not subscribe); *recompute* becomes a branch that folds again. The obligation is `#739`'s: the maintained value equals recomputation, held by a generated test against Domain's in-memory host. Across keys, a derived member becomes a projection into D1 plus a query lowered to SQL.

**Durable execution, replay and definition hashes.** Domain replays history through `evolve` only; it never runs `decide` again, so old `decide` code need not exist. That is the event-sourcing page's rule too: "replay applies writes", and re-running the command is a check. So:

- **State is replayable by any later build**, because events are read through their Schemas and `evolve` copies. Content hashes play no part here.
- **The check of history is where hashes pay.** Each event names the transition that decided it (`by`). MetaKit can step that transition again from the state before and compare its records and writes with the stored event. Old definitions are data with content hashes, so they can be kept in a store keyed by hash and loaded to check old history; a portable transition bundle (`encodeTransitionBundle`, **built**) is the form they would be kept in. This is Domain's *agreed* level run against real production history rather than generated inputs. An opaque transition cannot be checked this way: its old code is a closure that is gone.
- **A saga's replay is the other kind**: Domain re-runs the workflow code and returns each finished step's stored result. That needs the saga's code to be the code that recorded it, and Domain's documentation does not say what happens to a running saga when its code changes between deploys ([saga](https://alchemy.run/domain/saga) is silent on it). A waiting state lowered as aggregate state (next section) has no such exposure.

## Durable execution against async as named states

[The MetaKit UI design](./metakit-ui-DESIGN.md)'s section "Async as defunctionalized delimited continuations" says a waiting state is a continuation stored as data, and names two routes it declined for a page: compiling a generator into a state machine, and "the replay one: record each awaited result in the journal and rebuild the frames by running the function again from the start. That keeps Effect on the page and requires the function to be deterministic, so it is a route for a server, later". Domain's saga is exactly that route: an Effect workflow whose `Activity` results are stored and replayed, waiting on a `DurableDeferred` or a durable clock.

**Where they meet.** A server root's machine in a waiting state lowers to Domain without a saga:

| MetaKit (server root) | Domain |
|---|---|
| Entering `Reserving { orderId, requestId }` | The event recorded by the transition that entered it |
| The state's `runs`: `Http.request` answering `send.Reserved`, `send.Failed` | A policy on that event, calling an `ExternalSystem`, then sending `Reserved` or `Failed` to the same aggregate |
| The request id held in the state | The `commandId` of the answering command, derived from the instance and the id |
| A late answer refused by the guard | `decide` refusing it; the policy catches the rejection, as Domain requires policies to |
| Leaving the state cancels | Nothing to cancel on the server: the answer arrives and is refused. A scheduled timeout is `unschedule`d by the transition's policy |
| `Timer.after` in the state | `schedule(ref, command, { after })` |

The continuation is the aggregate's state, which the Durable Object persists with every commit, so it survives restarts and deploys as data, named by the state's tag, with no workflow history to replay. Domain's policies run at least once; the request id law (the id is a field of the state, a state that runs a request without one is refused where the machine is built) is what makes that safe, and it maps to Domain's own rule that "commands sent from a handler get deterministic ids".

**Where they conflict.**

- **A saga's steps are code.** Compensation chains (debit, then credit, refund on failure) and a `DurableDeferred` signal are natural in a saga and are states in MetaKit (a signal is a transition; a compensation is a transition from the failed state). The MetaKit form is longer to write and shows in a diagram; the saga form is shorter and opaque.
- **Domain schedules only commands that never reject.** A MetaKit timeout's answering transition may be refused (the wait already ended). The lowering must give such a timeout an answering command that records a fact in every state ("ExpiredIgnored"), or keep the timeout in a policy that catches the rejection.
- **Decisions cannot call out.** Correct for both: a MetaKit transition never performs I/O either.

**Recommendation.** Lower waiting states to aggregate states, policies and schedules, never to sagas. Lower a `Flow` ([the effects page](./metakit-ui-effects-DESIGN.md)'s chain of waits) to the same, since a flow is defined to be an ordinary machine. Offer a saga lowering only if a build shows the policy form too slow or too many objects; then the saga's steps are each one command with a derived id, and the saga is reported as opaque.

## The infrastructure layer

### The smallest example

A shop with three roots: the server's stock (one instance per product, event-sourced), the server's orders (rows in SQL, queried across keys), and the browser's cart.

| Root | Authority | Declared kept as | What the plan derives |
|---|---|---|---|
| `stock`, keyed by product | Server | Events (Domain) | Nothing of its own: the Domain model gains `StockAggregate`, and Domain's Cloudflare layer gives it a Durable Object class |
| `orders`, keyed by order | Server | Rows | A D1 database, a table from the root's Schema, migrations from the SQL lowering; a read grant to the Worker that serves the page, a write grant to the one that steps `orders` |
| `cart` | Browser | Script only | Nothing |
| A derived total of reserved stock across all products | Server, derived | Derived (D1 projection) | A Domain projection into the same D1 database and a query lowered to SQL |
| `stock`'s state `Reserving` runs `Timer.after('15 minutes')` | Server | (a description) | `schedule` on the aggregate: nothing new in the plan |
| A nightly `Timer.every('1 day')` on a singleton `housekeeping` root | Server | (a description) | A cron trigger on the Worker |
| The server's journal export, retention "all, checkpoint every 1,000" | Server | (a policy) | An R2 bucket and a write grant to the exporter |

Corrections to the first sketch of this, each for a reason found in Alchemy's documentation:

- **A server root does not become a Durable Object by the plan's choice.** If it is event-sourced, Domain decides its objects; if it is rows, it is D1. The plan chooses between the two only by the root's declaration, never by a heuristic.
- **The journal is not a queue.** A Cloudflare queue delivers at least once and keeps a message until it is acknowledged or sent to a dead-letter queue ([queues](https://alchemy.run/cloudflare/messaging/queues)); it is not storage. On Domain the event store is the journal. R2 holds exported journals and checkpoints for replay off the server. A queue earns its place only to deliver emitted records to a consumer outside the Domain model.
- **A timer in a state is not a cron trigger.** A cron is per Worker, not per instance. `Timer.after` in an instance's state is Domain's `schedule`, on that object's alarm. Only a period with no instance (a singleton root's `Timer.every`) is a cron.
- **A replicated document is a Durable Object of its own** (`Cloudflare.DurableObject`), outside Domain, since Domain hosts aggregates and not merged documents.

### The plan as data

*probed* (`.ralchemy/plan.ts`; the shapes compile as Effect Schemas, and `diff` over them). Abridged: the field Schemas named here (`id`, `Hash`, `Migration`, `Because`, `Grant`, `Refusal` and the rest) are spelled out in the file.

```ts
import { Schema } from 'effect'

const PlannedResource = Schema.Union([
  Schema.TaggedStruct('Table', { id, schema: Hash, migrations: Schema.Array(Migration), because: Because }),
  Schema.TaggedStruct('ObjectClass', { id, keyedBy, machines: Schema.Array(Hash), because: Because }),
  Schema.TaggedStruct('Log', { id, store, retention, because: Because }),
  Schema.TaggedStruct('Schedule', { id, every, answers: Hash, because: Because }),
  Schema.TaggedStruct('Channel', { id, answers: Schema.Array(Hash), because: Because }),
])
const ResourcePlan = Schema.Struct({
  build: Hash,                      // the application's plan hash
  resources: Schema.Array(PlannedResource),
  grants: Schema.Array(Grant),      // { holder, resource, access: 'read' | 'write' }
  refused: Schema.Array(Refusal),   // { definition, reason }: what could not be hosted, by name
})
```

- **Every resource says why it exists** (`because`: the definition by hash, and which reading asked for it: a root, a footprint, the journal, a description, a derived member). A resource nobody asked for has no spelling.
- **Logical ids are names, not hashes.** Alchemy treats a changed logical id as a replacement, and a replaced D1 database or a removed Durable Object class loses its data (its docs: "removing a hosted class deletes its stored objects"; renames go through `renamedFrom`). So an id is the root's or definition's name, the one string rule 22 allows where a thing is defined, and a hash is a field that changes.
- **Diffing** is a declaration diff between two plans, by logical id: added, changed, removed (`diff` in the probe). It supports review and the safety checks only MetaKit can perform. A removed `Table` or `ObjectClass` whose root still has data is refused unless the root's removal is declared; a changed `Table` must carry a migration from the old Schema hash to the new; and a `Log` whose retention shrank is named. Whether a change is an in-place update or a replacement is Alchemy's: its providers' `diff` decides that against the props it persisted ([resource lifecycle](https://alchemy.run/infrastructure-as-code/resource-lifecycle)).
- **Applying** is a function from the plan to an Alchemy stack: an Effect that `yield*`s `Cloudflare.D1.Database(id, { migrations })`, `Cloudflare.R2.Bucket(id)`, the Worker with its bindings and crons, and `Model.layer(handlers)` with `DomainCloudflare.layerDurableObjects()`. Alchemy then computes its own plan (`alchemy plan` prints `+ ~ ± - •` per resource) and applies it. Alchemy's plan is not documented as data ([plan](https://alchemy.run/cli/plan) shows only text and a YAML view), which is one more reason MetaKit's plan is the reviewable one and Alchemy's the applied one.
- **Migrations as data.** Alchemy's D1 takes a directory of numbered `.sql` files and records what ran in `__alchemy_migrations` ([D1](https://alchemy.run/cloudflare/data/d1)). The plan's `Table.migrations` are printed into that directory by the stack function. A migration's SQL comes from W12 item 11's migration as a transition, lowered.

**Rule 26 holds.** The plan is a reader: `ResourcePlan.of(app)` takes the application's value and returns data, importing no provider and touching no network. The stack function is a second reader, from the plan to an Alchemy program, which is itself a value until Alchemy runs it. Running it is Alchemy's, outside MetaKit and outside the target package's pure part. A test holds the reader: the same application always gives the same plan, and the plan's hash changes exactly when a definition it cites does.

**How footprints and roots choose.**

| Read from | Decides |
|---|---|
| A root's authority and declared keeping | Event-sourced (a Domain aggregate) or rows (a D1 table), or nothing (browser, URL) |
| A root's key | The aggregate id, or the table's primary key |
| A transition's footprint across roots | One root: a command. Several: a `Domain.Decision` whose `reads` are the roots it reads, or refused where the roots are not all server-kept |
| A derived member's reads | Over one root: a view; across keys: a projection and a query; client only: nothing |
| A state's description | `Timer.after`: `schedule`; `Http.request`: a policy and an external system; `Timer.every` on a singleton: a cron |
| Which transitions each Worker can reach | Its grants: a Worker that only reads `orders` binds it read-only |
| The retention policy | Whether a `Log` exists, and how large |

## Security and authority

**One authority per root becomes one owner per resource.** A server root's instance is one Durable Object, which Domain makes the only writer of its events and state. A rows root is one D1 table, written only through its machine's transitions; no other root's transition may write it (W12 item 52(c)'s check), so no other Worker gets a write grant to it. A browser root has no server resource at all, and an intent from the browser is decoded and decided by the server root: the envelope a page sends back is untrusted, and the server never takes state from a page ([effects page](./metakit-ui-effects-DESIGN.md), "Resume").

**Grants from footprints.** Alchemy's bindings are already narrow by type: `Cloudflare.R2.ReadBucket` reads, `ReadWriteBucket` writes, and its docs say "a Worker that only serves files should bind `ReadBucket`" ([R2](https://alchemy.run/cloudflare/data/r2)). The plan derives each grant from what the Worker's reachable transitions and reads touch, so least privilege is computed, not remembered. Encore and Nitric derive permissions from use in a similar way (prior art).

**Who is asking.** Domain's Api runs middleware that provides a `RequestContext`, and a `decide` that reads it does not type-check without that middleware. MetaKit's supplied values map onto it exactly. Two traps from `docs/agents/traps-cloudflare-and-servers.md` apply directly, since Domain's Api speaks Effect RPC:

- an Effect RPC request's headers override its connection's, so a body can claim `cookie` or `origin`: decide the principal from the real request in front of the route, never from the RPC's own headers, and build Domain's middleware from that principal (as `foldkit-remote-domain`'s `pageReader` already requires);
- a browser `WebSocket` carries none of your headers, so a CSRF header never reaches a live read: check `Origin` on the upgrade.

**Rules are lowered once and checked in three places.** A MetaKit `Policy` rule becomes the check in `decide` (write), the view's `validate` (read), and the query handler's scope (read across keys). `foldkit-remote-domain` already refuses to answer a write with its `written` fields unless the entity's Update rules imply its Read rules; the machine lowering keeps that check.

**Secrets.** A `Schema.Redacted` field is redacted in MetaKit's journal and in Domain's traces alike; Domain's `Rewrite` with `delete: true` removes an instance's events for erasure, which the event-sourcing page left open.

**Physical names.** Alchemy derives physical names from stack, stage and logical id, so two stages of one plan never share a database.

## What building it should teach the core

The maintainer, for the Nix note, and so for this one: "When building it, it should highlight areas to improve the core design." A target is worth building mostly for what it shows about MetaKit. These are the predicted stress points, each with what the core might need and how a build would tell.

1. **A command is one arm, typed as one arm.** *Probed:* stepping the machine gives the union of every arm's records; a target needs each arm's input, emitted records and refusals as its own types and Schemas. *Might need:* per-arm Message Schemas from a typed reference (`Machine.messages` gives the union only). *Tell:* the lowering compiles with no cast and no union narrowing. **Moved into the plan as W12 item 53(a), 2026-12-05.**
2. **An emitted record has no Schema of its own.** Its type is inferred from its field expressions; Domain needs a Schema value per event to build `Domain.Event`. *Might need:* the record's Schema derived from its expressions, and a record's identity (its interface hash) apart from its transition's, so editing `Reserve`'s guard does not change the `StockReserved` event's identity. *Tell:* a guard edit leaves every event class and every view untouched, and a field type edit changes exactly that event. **Moved into the plan as W12 item 53(b) and (c), 2026-12-05.**
3. **The outcome must be in the event.** *Might need:* a reader that lists the places a transition writes against the fields its records carry, and `Machine.stepObserved` reporting written values (the event-sourcing page's item 6). *Tell:* every `evolve` is derived, and the lowering refuses by name a transition whose records omit a write. **The written values moved into the plan as W12 item 46(g), 2026-12-05;** the reader of writes against records stays here.
4. **Named refusals.** A guard is one boolean; Domain, and any client, wants a refusal per way it fails (`InsufficientStock`, `NotOpen`). *Might need:* named conjuncts of a guard as typed refusals, by reference (`guardExplain` already explains by subterm). *Tell:* a client catches the refusal by its tag, and adding a conjunct adds a rejection class.
5. **Invariants across roots.** `Prove.machine` proves one machine. Domain has model invariants, relations and decisions. *Might need:* a prover over several roots with a stated commit model: atomic (a decision) or chained by emitted records (a policy), with `#739` P2's observation scopes. *Tell:* the transfer example: conservation proved under a decision, refuted with a witness under a policy chain at the intermediate state, and the witness replays as a Domain `Story`.
6. **At least once, and for how long.** The request id law makes restarted work safe; Domain forgets a `commandId` after its retention (30 days by default). *Might need:* the id law to state its horizon, and the plan to carry the dedupe window as a declared policy. *Tell:* a redelivery after the window is either refused by the guard or named in the report as unprotected.
7. **Migrations when a Schema changes.** One change must produce a D1 migration (rows), a segment or `Rewrite` (events), an upcast for pending commands, and a view rebuild. *Might need:* W12 item 11's migration as one value with those readers. *Tell:* one migration value lowers four ways, and the prover shows the old invariant implies the new.
8. **The reader-with-a-target contract for an effectful target.** Rule 24 holds a reader to the reference by a test. The reference for a deployed target is the machine. *Might need:* the conformance corpus runnable against a host: generated Message sequences stepped by `Machine.dispatch` and sent to Domain's in-memory host (and `alchemy dev`), comparing states, events and refusals. *Tell:* the test fails when a lowering is mutated, and passes on both hosts. **The contract's written form moved into the plan as W6 step 3, 2026-12-05;** the corpus run against a host stays here.
9. **Opaque handlers.** An opaque transition lowers only if its code can be imported where `decide` runs, which needs the bundler's provenance (the MetaKit UI design, section 6). *Might need:* provenance on opaque terms as data. *Tell:* the report lists each opaque arm with its module, and what Domain's verifier said of it.
10. **Time and the clock.** Domain gives `decide` a `now`; MetaKit's time is an input (row 25). *Might need:* supplied values with a standard instant. *Tell:* no lowered code reads a clock.
11. **Stable names for infrastructure.** A hash cannot be a logical id (a replaced database loses data). *Might need:* every definition that can own storage has a stable declared name apart from its hash, with renames declared. *Tell:* editing any rule produces no `Removed` in the plan's diff. **Moved into the plan as W12 item 52(c)'s sharpened clause (a root's declared name), 2026-12-05.**
12. **Types through a generated class.** Domain's typed client (`api.Reserve(id, { quantity })`) comes from literal types on classes. A lowering that builds classes from MetaKit values must keep those literals. *Might need:* arm names and inputs carried as literal types through placement and lowering. *Tell:* the client call infers with no annotation.
13. **Old definitions by hash.** Checking history needs the transition that decided each event. *Might need:* a definition store keyed by hash (an `EvidenceStore`-like service for portable bundles). *Tell:* a stream recorded under build N is checked on build N+1 with zero refusals and one named mismatch where a rule changed.
14. **A derived view is maintained correctly.** *Might need:* change plans that print an `evolve` branch per event. *Tell:* the generated test that a maintained view equals recomputation, on Domain's host, with a mutation of the delta killed.

**The process.** Friction met while building is logged as a finding against the core, never patched around in target code. Each finding names the core module, the probe that shows it and the line of target code that would have worked around it. A workaround that has to land to make progress is marked in the code with the finding's number and removed when the finding closes. **Done when** includes that list, reviewed by a session that did not build the target, with each finding either fixed in MetaKit (a commit and its test) or recorded as a deliberate limit with its reason (a row of the decision register). A target with no findings is suspect and gets a second look.

## Prior art

Each is described from its public documentation as generally known; none was re-read for this note except Alchemy.

- **Temporal** (and Restate, and Azure Durable Functions): durable execution by replay. Workflow code is deterministic, each activity's result is recorded, and a restarted worker re-runs the code against the history. Changing running code needs explicit versioning (patch markers, worker versioning). MetaKit's waiting state is the opposite choice: the continuation is data, so nothing is replayed and nothing must stay deterministic. Domain's sagas take Temporal's route.
- **Encore**: infrastructure from code by static analysis: a declared database, topic or cron in application source becomes provisioned infrastructure and least-privilege access. The closest in spirit to the plan here; it reads syntax, where MetaKit reads values.
- **SST and Pulumi**: infrastructure as code in TypeScript, with providers, persisted state and a preview diff before apply. Alchemy's infrastructure half is this family, written on Effect.
- **Nitric**: resources declared in application code with the permissions each handler needs (`bucket('x').allow('read')`), from which policies are generated. The grant derivation here does the same from footprints, without the author writing the permission.
- **Alchemy** itself: providers that reconcile, a declaration diff against persisted props, removal policies and protection, and Domain, which already derives its own infrastructure from a model. This note's rule follows from that: what Domain derives, MetaKit does not plan.
- **Event-sourcing frameworks** (EventStoreDB, Axon, Marten) and the CQRS literature are covered on the event-sourcing page.

## Open questions, with recommendations

1. **Event shape A or B?** A, with `by` (the transition's hash) as a field and the writes carried by the named records. B is an opt-in fallback for a root whose author names no facts, refused by default.
2. **One rejection per transition, or per conjunct?** Per named conjunct, which waits on stress point 4. Until then one `Refused` per command, carrying the explanation, and the report says so.
3. **Where does the code live?** The domain lowering in `foldkit-remote-domain/lower` (`Lower.machine`); the plan and the stack function in a new target package when built, depending on MetaKit's public entries and on `alchemy`. Never in the kernel.
4. **Generate classes from values at run time, or print source?** From values, as Domain's constructors are functions returning classes ("compiling is a function over the application"). Print source only if stress point 12 shows types cannot survive.
5. **Should the plan choose Durable Objects for event-sourced roots?** No; Domain's Cloudflare layer does, and a second chooser would disagree with it.
6. **Waiting states as policies or sagas?** Policies and schedules.
7. **Which revision to pin?** The first published beta that has `Decision`, `Verify` and `Compaction`, recorded with its commit, as `foldkit-remote-domain` records beta.86.
8. **Use Domain's verifier on lowered code?** Yes, as a cross-check reported beside MetaKit's verdict, never in its place.
9. **A plan for hosts other than Cloudflare?** Domain also runs on Rivet and Effect Cluster, and Alchemy has AWS and GCP providers. The plan's resource kinds are host-neutral by design (a table, an object class, a log, a schedule, a channel); only the stack function names Cloudflare. Build Cloudflare first, and keep the kinds neutral.

## What would make it worth un-shelving

Any one of these:

- **Roots exist.** W12 item 52(c) is built and the MetaKit UI slice has a server root that needs a host. Then the infrastructure layer has an input.
- **A W11 build wants a backend.** The cart, the order workflow or the invoice permission of W11 step 1 needs to run as a service with durable state, and Domain is the shortest route to one.
- **Domain stabilises.** A non-beta release, or `Decision` and `Verify` in a published beta, so a pin is not chasing a moving `main`.
- **`#739`'s sequence reaches step 4** ("a pinned Domain adapter feasibility experiment"), or a core finding listed above is wanted for its own sake, and an Alchemy target is the cheapest way to exercise it (stress points 5, 7 and 8 especially).

Until then, its main yield is the list of findings it would produce against the core, and this note records the predicted list.

## What was read, run and not

**Read whole:** `#739` and its comment; row 137; `docs/direction.md` up to its stage 2 tables; the plan's rules 22 to 29; `W6.md`; `W11.md`; the MetaKit UI design's sections 1 to 6, its smallest example and gates (`metakit-ui-DESIGN.md`); the effects page; the event-sourcing page (written the same day, read before this note was finished); `docs/agents/traps-cloudflare-and-servers.md`; `packages/remote-domain/README.md`; the start of `examples/writes-domain/README.md` and `IMPORTED.md`; W12 items 11 and 52 (status), 38 (status). From the installed `@alchemy.run/domain` 2.0.0-beta.86: its README and its bundled skill (`SKILL.md`, `references/building-blocks.md`, `references/hosting.md`), and the file lists of its `src`.

**Read on the web, 2026-12-05:** alchemy.run pages for Domain ([overview](https://alchemy.run/domain/), [verifying models](https://alchemy.run/domain/verifying-models), [what can be verified](https://alchemy.run/domain/verifiable-code), [Cloudflare](https://alchemy.run/domain/cloudflare), [decision](https://alchemy.run/domain/decision), [rewrite](https://alchemy.run/domain/rewrite), [compaction](https://alchemy.run/domain/compaction), [saga](https://alchemy.run/domain/saga), [event](https://alchemy.run/domain/event)) and for infrastructure ([resource lifecycle](https://alchemy.run/infrastructure-as-code/resource-lifecycle), [provider](https://alchemy.run/infrastructure-as-code/provider), [plan](https://alchemy.run/cli/plan), [D1](https://alchemy.run/cloudflare/data/d1), [R2](https://alchemy.run/cloudflare/data/r2), [Durable Objects](https://alchemy.run/cloudflare/compute/durable-objects), [queues](https://alchemy.run/cloudflare/messaging/queues), [cron](https://alchemy.run/cloudflare/messaging/cron)), each through a summarising fetch, so a sentence quoted here is as the fetch returned it. The file list of `alchemy-run/alchemy`'s `packages/domain/src` at `67f757b` and npm's version list, read-only. No private content was sent anywhere.

**Not read:** Alchemy's source beyond file names (so the verifier is described from its documentation only); `lower/write.ts` and the adapter's source beyond their imports and the README; Domain's `Vault`, `TwoPhase` and `EffectUI` modules; Temporal's, Encore's, SST's, Pulumi's and Nitric's documentation.

**Ran:** `tsc` (the repository's, through `pnpm exec tsc -p`) over `packages/metakit/.ralchemy/`, with `@alchemy.run/domain` resolved from `packages/remote-domain`'s install, at `37aa82361` with other sessions' uncommitted changes in `packages/metakit/src` (errors in those files, not in the probe, were present on one run and gone on the next). The first draft of `aggregate.ts` failed with the union error quoted above; the final one passes, and each file's `@ts-expect-error` is used. Nothing was executed, bundled or measured, and nothing was deployed.
