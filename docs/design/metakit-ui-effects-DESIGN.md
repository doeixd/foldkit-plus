# MetaKit UI: work in flight, effects, resume and history

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 188, 192, 194): aligned `Machine.dispatchClient` to landed `options: { supplied }` (`604e5ceb4`) while recording owed `Compile.machine` / `Compile.machineClient` wire security, `'internal'` origin, and multi-edge `.cases` answer validation (row 188); sharpened `Journal.verify` redacted-state tracking to concrete instance places with state-exit/parent-replacement clearing and conservative wildcard intersection (row 192); split `Root.storage` runtime to Stage 2 W7 (row 194); and refreshed built status for Row 175's explicit delete markers, `HoldPlan`-projected `observedPlanOf`, and plan-following `loweredObserved` (`50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`). It fills in sections 3, 4 and 7 of [the MetaKit UI design](./metakit-ui-DESIGN.md) and gives the detail behind [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) items 46, 47 and 51, workstream W7 (the MetaKit UI build plan) steps 2c and 6, and verification gates G6, G7, G8, G14, G25 and G30. Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**. **Probed** was compiled for this page (`packages/metakit/.rdesign2/shapes.ts`, untracked); **designed** / **proposed** does not exist.

## The problem

A page starts a charge, and before the answer comes the user reloads. Or leaves the screen. Or the server rendered the page while the charge was pending and the browser must carry on. In each case something has to know what was being waited for, what may answer it, and whether to start it again. If the waiting is a suspended function, nothing can know: a function cannot be stored, sent or read.

The main design's answer is that a wait is a named state of a machine, and what should be running is worked out from the model. This page says exactly which kinds of work can be declared that way, what a runner must guarantee, what a server hands a browser, and how the past is kept.

Terms used here, from the main design. A **root** is a part of the model with one owner (its **authority**, such as the browser, the server, or the URL). A **Message** is a typed input naming a transition and carrying its payload; an **intent** is a transition with its input expressions filled in as data. **Admission** checks a Message against the machine's current state and guard before a **commit** (one atomic state change) happens; an **installation** is an authority handing over state it already decided, applied atomically without a guard. A **description** is a piece of work written as data: what to do, with its parameters as expressions. A state **runs** a description while the machine is in it. The **demand** is the set of descriptions the current model wants running, each with its parameters evaluated. A **runner** starts what joined the demand and stops what left. The **journal** is the ordered record of every change to the model.

## The effects a page can declare

This is the single canonical table of declared effects (W12 item 51(a); decision rows 158, 162, 173). Each constructor returns inspectable data carrying a static `effectKind` (`'read'` or `'write'`) and its runner tier:

| Description | Parameters, as expressions | Answers with | Purity (`effectKind`) | Emitted-page runner (row 158) |
|---|---|---|---|---|
| `Http.request` (`get`, `head`, `post`, `put`, `patch`, `delete`) | Method, URL, headers, body, response Schema; mutating methods require explicit `id` bound to a state field (row 173) | One success transition or one failure transition (once per attempt) | `'read'` (`get`/`head`), `'write'` (mutating) | Plain micro-runner (zero Effect) |
| `Timer.after`, `Timer.every` | Duration, optional `key` expression (for identity/restart) | One transition, once or each period | `'write'` | Plain micro-runner (zero Effect) |
| The framework's read | A query, its parameters | An installation into the server's root | `'read'` | Plain micro-runner (zero Effect) |
| The framework's intent to a server | A client Message and a retry id | An installation: the verdict and the reads the write reached | `'write'` | Plain micro-runner (zero Effect) |
| `Http.stream`, `Events.source`, `Socket.connect` | URL, element Schema, cursor, policy; `POST` streams require `id` | Stream transitions (`Received`, `Done`, `Failed`; see [streams](./metakit-ui-streams-DESIGN.md)) | `'read'` (`GET` stream/SSE), `'write'` (`POST` stream/socket) | Effect runner (post-first-press chunk) |
| `Signal.of` | Fixed host signal: online, page visible, media query | A transition with the new value | `'read'` | Effect runner (post-first-press chunk) |

**Optimistic demand split by purity (decision row 162).** When a server-owned root has unacknowledged optimistic intents, the runtime evaluates `Machine.demand` against two models based strictly on each descriptor's `effectKind` (never an author-supplied boolean):
- `effectKind: 'read'` descriptions read the **visible model** (confirmed + pending intents), so optimistic changes prefetch immediately and cancel cleanly if rejected.
- `effectKind: 'write'` descriptions read only the **confirmed model** (which equals the visible model on browser-owned roots), so an unconfirmed optimistic transition never fires an external charge or mutation.

**Mutating-HTTP idempotency check (decision row 173).** Every mutating `Http` description (`post`, `put`, `patch`, `delete`, and `POST` streams) requires an explicit `id` expression referencing a field of the waiting state, checked where the machine is built (satisfying row 146 rule 4 and Law 7). Safe read-only requests (`Http.get`, `Http.head`, `GET` streams) do not require one.

**Answer origin enforcement (decision rows 164, 180, 188).** Every transition named in `.answers(...)` is marked `origin: 'answer'`, excluding it from `Machine.messages(machine)` (**built** 2026-12-06) and including it only in `Machine.answers(machine)` (**built** 2026-12-06) so clients cannot forge effect answers over HTTP; `Machine.dispatchClient(machine, state, message, options?)` (**built** in `604e5ceb4`) refuses answer arms and `'supplied' in message` (taking host-provided `{ supplied }` solely in `options`, matching `Machine.dispatch` and `Machine.update`). **Code fixes still owed before W7 step 2 (row 188):** wire security in `Compile.machine` / `Compile.machineClient` and emitted client chunks, `'internal'` origin (`ArmOrigin = 'client' | 'answer' | 'internal'`), and multi-edge `.cases` answer validation (`edges.some(...)` plus full source-state coverage in `machineMakeStates.ts:400`) so multi-state stream answers compile.

Three things an application might expect in this table are not effects, and each has another home.

- **Navigation.** The URL is a root (`Root.url(Routes)`, decision row 172) whose authority is the browser's history. The application changes it with `Navigate` / `SetSearch` transitions on the route root, and Back/Forward arrive as installations.
- **Browser storage (decision row 173).** Reading, writing, and watching `localStorage`, `sessionStorage`, or `IndexedDB` are unified into one root adapter: `Root.storage(Machine, { area: 'local' | 'session' | 'indexed', key })` (replacing standalone `Storage.watch`). Local/session loads synchronously at boot; IndexedDB starts at `Machine.start` and delivers the stored value as an async installation. Commits persist automatically; a `QuotaExceededError` (or private-browsing refusal) never crashes the commit — it emits a typed `StorageWriteFailed` inspection event (and optional `onPersistError` installation). Cross-tab changes (`storage` event / `BroadcastChannel`) arrive automatically as installations on that root.
- **The clock and randomness (`supplied` vs `Fresh.id()`, decision rows 25, 164, 181).** Trusted host-only time (`now`), `principal`, and server-minted secrets are `supplied` values — injected only by the executing host/server, recorded in the journal, never serialized into HTML, and forbidden on all wire Schemas by row 164. By contrast, `Fresh.id()` is a **dispatch-time / render-time intent expression filling an untrusted `input` field** (such as a client-generated idempotency `requestId` or new row `id` in `form.fill(f.requestId, Fresh.id())`): evaluated by the host at event dispatch on the scripted client (reusing the same id while pending), seeded deterministically by the test schedule in the scripted world, and rendered once per form render as `<input type="hidden">` with no script (row 181). Neither is ever called inside a pure step.

**A custom description** is allowed and is the extension point: a host package may define one (a clipboard read, a geolocation fix) with a parameter Schema, an answer Schema, an explicit `effectKind` (default `'write'`), and a runner. It is named by value, never registered by string. If it brings a plain micro-runner it costs a page what that micro-runner weighs; if it brings only an Effect runner, Effect loads in the chunk that needs it, and the build-time compilation plan's report says so.

### Policies

Every description takes the same three, as data (**probed** as a Schema).

- **A timeout**, in milliseconds, or none.
- **A retry**: how many times, a backoff (a fixed delay, or a doubling delay up to a cap), and which failures it retries: a network failure, a timeout, a status from a stated list. A response that fails its Schema is never retried, since the same response would fail again.
- **On leaving the state: stop.** There is no other choice, so there is no option.

A failure is one of four values, and the failure transition's input holds it: network, timeout, a status with its code, or a response that did not decode, with a summary of the issue.

Jitter is left out. A delay nobody recorded cannot be replayed, and a seeded one needs the seed in the journal; a later page can add that.

### What identifies a piece of running work

A member of the demand is named by its root, the place of its machine (with the row's key under a list), the state it belongs to, the description's **content hash** (a hash computed from the description data tree itself), and its evaluated parameters. Two consequences.

- **Changing a parameter restarts the work.** A search box whose state is `Searching { query }` and whose `Edit` transition stays in `Searching` with a new query makes the old request leave the demand and a new one join. No cancel call is written.
- **Debounce is a state with a keyed timer.** `Typing { query }` runs `Timer.after('300 millis', { key: query }).answers(send.Fire)`, which moves to `Searching`. Because `key: query` is an evaluated parameter of the description, each keystroke that changes `query` changes the member's identity — the old timer leaves the demand and a new 300 ms timer joins. Without `key`, a constant duration `'300 millis'` would keep the same identity and would not restart.

## The contract a runner keeps

Two runners exist: one on Effect, for a server, tests and development; one in plain code, for an emitted page. The main design gives five laws over the journal. Reading them again to write a test found two that were missing, and both are added to W12 item 51(c).

1. A member starts after the commit that added it to the demand, and at most one runs per member.
2. An answer is delivered as one of the declared transitions, at most once per attempt of a request.
3. After a member leaves the demand, no answer from it reaches admission; an answer already delivered is admitted or refused by the guard alone.
4. A retry happens only after a failure the policy names, at the policy's delays on the clock the runner is given, at most the declared number of times.
5. A response that fails its Schema is the failure answer, never a value.
6. **Start order is the demand's order** (new). Members that join in one commit start in the order of their places. Without this two correct runners can start two requests in different orders, a scripted transport answers them in a different order, and the journals differ for no reason that matters.
7. **A retry is the same request** (new). Every attempt sends the id the state holds, and the delay before an attempt counts from the delivery of the failure before it. Without the first half a retried charge is a second charge.

What is deliberately not in the contract: the instant at which stopped work actually stops. Admission makes it invisible to the model.

### The scripted world

A runner is tested in a world made of two things, both data (W12 item 51(d)): a **virtual clock** that moves only when told, and a **scripted transport** that answers requests from a schedule. A schedule is a list of events: this member's attempt answers with this payload at this instant; it fails this way; this Message is sent by the user at this instant; the clock advances.

One rule makes schedules deterministic: **events at the same instant happen in the schedule's order.** So "an answer and an exit in the same tick" is two schedules, one each way, and both are generated. In the first the answer is admitted or refused by the guard. In the second the member has left, and the answer is dropped before admission.

The test for each runner: on every generated schedule the journal equals the one the laws require. The test between them: on the same schedules, the two journals are equal entry for entry. That is gate G30's agreement half.

What the journal holds matters for this. An answer that reached admission and was refused is an entry, with its reason. An answer dropped because its member had left is not an entry: it never reached the model. It is an inspection event, so a tool can show it.

### The plain runner (decision row 158)

*designed*. Scoped strictly to the first-press path — `Http.request`, `Timer`, and framework reads and intents — partitioned into **separate, tree-shaken micro-runners** so a page using `Http.post` pays zero bytes for timers or framework reads. Streams (`Http.stream`, `Events.source`, `Socket.connect`) and `Signal.of` run on the Effect runner in a post-first-press chunk unless a measured page proves a plain streaming micro-runner is needed for G6 or G28.

Its whole interface is one function per kind of description (taking a demand `Member`, a callback to `deliver` an answering `Message`, and a real or virtual `Clock`, and returning a `Stop` callback):

```ts
type Start = (member: Member, deliver: (answer: Message) => void, clock: Clock) => Stop
type Stop = () => void
```

It keeps a table from a member's identity to its `Stop` and a monotonic generation number that changes on each start, so a late event from an earlier start is recognised and dropped. A request is `fetch` with an `AbortController`; a timer is `setTimeout`. Retry is a counter and a timer. A page ships only the micro-runners its reachable first-press states declare.

Known edges, each to be a schedule before it is code: an abort while a response body is being read; a retry timer firing in the same tick as a state exit; a browser slowing timers in a background tab (so a delay is "at least", on the real clock, and exact only on the virtual one).

## Streams

A request that answers many times (the rows of a report, the tokens of an AI answer, a live feed) is a declared effect description (running on the Effect runner in a post-first-press chunk per row 158) whose elements each arrive as an answer that stays in its state, with the end and a failure leaving it. The state holds the request's id and the stream's cursor, so a late or repeated element is refused by the guard, and a reconnect, a reload and a handoff from the server all resume from the cursor in the model. A server render streams the same way: each committed entry is sent with the markup of the places it wrote. Element kinds (deltas and snapshots), the buffer and idle policies, nine stream laws added to the seven above (including mid-stream revocation, Law 9), the `Live.make` machine constructor, streamed server rendering and its handoff, and a comparison with Solid 2.0's `live` and `broadcast` are on [the streams page](./metakit-ui-streams-DESIGN.md) (W12 item 60).

## A chain of waits

Three waits in a row are three states and their transitions, each holding what the next needs. Written by hand that is tedious, and W12 item 47 says a helper is admitted once a build shows the tedium. Its shape, assuming `OrderId`, `Reservation` and `Receipt` are Effect Schemas and `reserveUrl`/`chargeUrl` are endpoint URLs, so the question is settled before then:

*proposed*:

```ts
const Order = Flow.make({ id: OrderId })
  .wait('Reserving', ({ id }) => Http.post(reserveUrl, { id, body: { id }, response: Reservation }))
  .wait('Charging', ({ id, Reserving }) =>
    Http.post(chargeUrl, { id, body: { id, hold: Reserving.hold }, response: Receipt }),
  )
  .done('Paid')
```

Each `wait` names a state, says what it runs given everything gathered so far (automatically satisfying the mutating-HTTP `id` check by passing `id`), and adds its answer to what later steps see. The result is an ordinary machine: states `Reserving`, `Charging`, `Paid` and `Failed`, with client/answer transitions between them and the id carried through. Because child transitions are routed hierarchically (row 163), a parent can place any number of `Flow.make` machines with zero tag collisions. It is **defunctionalizing** (turning suspended async continuations into explicit named state records) done where the program is built: the fields each state holds are the earlier answers, which have Schemas because the responses do. Nothing reads TypeScript source, the states have the names the author gave, and the machine's diagram shows them.

What it cannot do, and should not grow to do: branch, loop or race. A flow with a choice in it is a machine, written as one.

## Resume

**The question.** A server draws a page. What must it send so the browser can answer the first press without drawing the page again, and what must the browser load first?

### What the server sends

One value, the **envelope**, as JSON in the page (**probed** as a Schema):

- **The build.** The plan's content hash. A page whose hash differs from the script it loads does not resume: it takes over in full, as a fresh mount over the server's markup.
- **Each root's state and revision.** Only the **slice** of fields that transitions reachable on this page read (W12 item 14). The rest of the model was needed to draw the page and is not needed to change it.
- **Kept values the server already has** (cached derived values updated incrementally by commits), by the member's definition hash: the cart's total, so the first press adjusts it and does not add it up.
- **Work to start with no press**: for each, the member and the chunk that runs it.
- **The journal's position**, for a page that keeps one.

**What it does not send: a list of waiting continuations.** A wait is a state, the state is in the model, and the model is in the envelope. Nothing else is needed to know what the page is waiting for.

The one list it does send, the work to start, exists for size and not for meaning. The page could work it out by evaluating the demand, but that needs the machine's definition, which is exactly the code a resumed page has not loaded. The server already evaluated the demand to render, so it writes down which members a browser must run. For most pages the list is empty: the server finished its reads before it rendered, and what is still pending is the server's own work. Where it is not empty (a live query, a countdown), the chunk loads when the browser is idle, and it does not block a press.

Three limits, so the claim is not read too widely:

- A **view-local root** (a machine owned by a mounted view rather than the application model, such as an open menu) is not in the envelope. After a resume it is at its machine's start.
- Host state (scroll, focus, a caret) is the browser's and survives only as the browser keeps it.
- The envelope is untrusted when it comes back. The server never accepts state from a page; a posted Message is decoded and stepped against the server's own model.

### What the page loads before the first press

- The markup.
- The envelope, as inert JSON. It is not parsed until a press needs it.
- One listener on the root, inline. It finds the pressed element's entry in the **event plan** (the static table mapping interactive elements to their Message and chunk: an attribute naming the Message and its chunk, plus the row's key on the row's element) and imports that chunk.

On the first press the chunk brings the **lowered step** (the transition compiled to a plain JavaScript function, with `Schema.Option` lowered to plain `{ _tag: 'None' }` / `{ _tag: 'Some', value }` shapes — **built** 2026-12-06, row 157), the predicates that check the Message's input, the helpers the step calls, and the assignments for the **holes** (dynamic DOM slots in the static template) that Message can change. The envelope is parsed then, any streamed chunks are folded with zero-Effect `@doeixd/metakit/lowered/observed` (**built** 2026-12-06), and the holes of the pressed row are found then, by walking that row's markup only. To protect G7 on 1,000-row pages (decision row 173), the persistent `KeyedTable` index may be built lazily on cold resume rather than eagerly on first press if measurement shows eager construction exceeds the budget.

### The two bars, and how each is measured

Both are measured on the shopping-cart vertical slice's page at 1,000 rows, server-rendered, on the production build, with the browser, machine and versions pinned as decision row 152 requires.

**G6: under 20 kB of script before and for the first press.** The sum, in Brotli at its highest level, of every script the page inlines or fetches from navigation until the first press of `Add` has painted: the listener, the event plan where it is script, the chunk for `Add` and everything that chunk imports. The envelope is data and is reported beside it, not in it. Measured twice: from the build's output, with every module named and sized; and in a browser test, from the transfer sizes the page reports, so a chunk the build missed is seen.

**G7: under 200 ms of blocking.** Total blocking time: the sum, over every task longer than 50 ms, of the part beyond 50 ms, from navigation start until the paint that follows the first press. The press is sent 100 ms after first paint. The CPU is slowed fourfold through the browser's own throttle. The figure is the median of ten runs, and the ten are published. Reported beside it: the time from the press to its paint, broken down into `JSON.parse(envelope)`, keyed-list index build, streamed-chunk `applyObserved` fold (20 chunks), row-hole walk, and step + DOM patch (decision row 173).

The first attempt on Foldkit (this project's earlier UI framework) recorded 54.6 kB and 1.4 to 1.5 s. Where its method is recorded it is reused, so the two numbers compare; workstream W7 step 3 pins it.

What the lowered steps already say about G6 (**measured**, W12 item 13, Brotli): the cart's step is 1,713 bytes and the keyed cart's 3,818. The view's part does not exist, so the bar is unmet and unrefuted.

## History

The canonical specification of the journal format, dual command+event entries, Schema migrations, redaction, and retention lives in one place: **[the event sourcing page](./metakit-ui-event-sourcing-DESIGN.md)** (W12 item 46; decision rows 153, 167, 168). Summary of the rules that affect effects, devtools, and time travel:

- **Dual entries (header + `Stepped` / `Installed` / `Checkpoint`).** A header opens every journal with the format version, build plan hash, definition-hash table (each hash stored once), and redacted places. An admitted `Stepped` entry records both the **command** (definition index, structural placement route + enclosing `Machine.each` keys per row 179, input, origin, instant) and the **event** (written places with values and explicit delete markers per row 175, emitted records).
- **Two playback operations (decision rows 167, 179, 184):**
  - `Journal.replay(journal, upTo?)` rebuilds state by **applying recorded writes** from the nearest checkpoint under the segment's Schema, with **no transition code loaded** and zero effects started. Used for time travel, replicas, and reading older segments across deploys.
  - `Journal.verify(journal, machine)` **re-runs recorded commands** by executable definition hash and structural placement route against `machine` and compares outcome, writes, and emits with the recorded event — refusing by name on the first entry whose hash changed or differs (and reporting entries with redacted inputs **or** read footprints intersecting an active redacted state place — tracked at the concrete instance place including `Machine.each` row keys, cleared on overwrite/state exit/parent replacement, and intersected conservatively with wildcard/list reads — as `skipped-redacted`, rows 184, 192). Used when loading a production journal onto a developer's build to pinpoint changed transitions.
- **Schema-valid redaction (decision row 168, amending row 153).** A production page journals nothing unless the application attaches a journal store (development defaults to the last 1,000 entries in memory with a checkpoint every 100 and stream compaction). Secret inputs use `Schema.Redacted(T)` and never block `Journal.replay`. Secret fields in a *journaled* root's state Schema must allow absence (`Schema.Option(Schema.Redacted(T))`, refused at definition time otherwise) so redacted written places replay as `Option.none()` and every rebuilt state passes `Schema.is`.
- **Time travel.** A cursor into the journal rebuilt via `Journal.replay` from the nearest checkpoint, shown through a read-only mount (controls send nothing, demand starts nothing). Carrying on from an earlier version creates a branch.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| `runs`, `answers`, mutating-HTTP `id` rule, `Machine.demand` split by `effectKind`, `Async<T, E>` | W12 item 47 |
| The effect descriptions, policies, seven laws, scripted world and generated schedules, tree-shaken plain micro-runners (row 158) | W12 item 51 |
| Dual command+event entry/header/retention Schemas; `Journal.replay` and `Journal.verify`; Schema-valid `Schema.Redacted` redaction | W12 item 46 |
| `Schema.Option` lowering (**built**), `@doeixd/metakit/loadables` zero-Effect index (**built**), unified `Compile` `J.Module` lowering (**built** `7c28d1e2b`), explicit `delete`/`keyed-field-delete` markers + `HoldPlan`-projected `observedPlanOf` + plan-following `@doeixd/metakit/lowered/observed` (**built** `50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`); **owed:** `Compile.machine` / `Compile.machineClient` wire security (row 188), keyed/valued delta emission, `keyedStructured` (`Sets.of` and `Option`-keyed list writes stay `Unlowerable`), and `Transition.label` metadata (row 184) | W12 item 13 |
| The reachable slice the envelope carries | W12 item 14 |
| Pure installations, pure root declarations and `App.make` data graph, client-only `Machine.messages` / runner-only `Machine.answers` / `Machine.dispatchClient` (**built**; `'internal'` and hierarchical pruning owed, rows 188, 194); `Root.storage` / HTTP / AEAD runtimes live in Stage 2 `packages/metakit-ui` (`W7-roots-http-storage.md`) | W12 item 52 (Stage 1) / W7 (Stage 2) |
| Streams: element kinds, cursors, stream laws (including Law 9 revocation), `Live.make`, streamed chunk entry | W12 item 60 |

## What would prove it

- **G25, work is a state.** Leaving stops the work; a late answer is refused; a reloaded page runs it again under the same id; an optimistic intent on a server root prefetches read-only demand (`effectKind: 'read'`) and never fires side-effecting demand (`effectKind: 'write'`, row 162).
- **G30, no Effect on the page (row 158).** On the first-press effect set (`Http.request`, `Timer`, framework reads and intents), the Effect runner and the plain micro-runners give equal journals on generated schedules (exit and answer at one instant in both orders, failure followed by exit during backoff, response failing Schema). A runner that delivers after exit, retries too often, starts in another order, or retries under a new id fails by name. The modules on the emitted cart's path to its first press name none of `effect`.
- **G6 and G7**, as above (including G7's cold-resume breakdown on 1,000 rows at 4× slowdown).
- **G8, the resume law.** For every reachable Message, stepping from the envelope's slice gives what stepping from the whole model gives.
- **G14, replay and verify (rows 167, 168).** Every prefix of generated Message sequences rebuilds to the stepped state via `Journal.replay` with zero transitions loaded and zero effects started; every rebuilt state passes `Schema.is` even when redacted written places are present. `Journal.verify` passes on the same build and refuses by name on a build with one transition changed. A field of `Schema.Redacted` appears in no byte of a stored journal, and a session with a redacted password replays to its end.

## What is not known

- The plain micro-runners' sizes. The budget is the bytes left under 20 kB after the step and the view, and nothing has been written.
- Whether two implementations of retry and stop can be held equal at every edge by schedules alone. The laws make a defect a failed test once someone thinks of the schedule.
- How large an envelope is for a page of 1,000 rows, and how many milliseconds cold `JSON.parse` + index build + 20-chunk `applyObserved` takes at 4× CPU slowdown (measured in G7).
- Whether a flow helper is wanted at all. No example in the repository has yet been written as states.
