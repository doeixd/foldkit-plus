# MetaKit UI: streams

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 190, 192): attached `rowPolicy` and `fieldPolicies` directly onto non-`Expr` `Server.table` descriptors so W12 item 60(f) reads policy footprints from one contract (row 190); replaced the uncheckable "static module-level" `shared: 'public'` prose rule with structural startup registration on `App.make` / `Root.server` (row 192); clarified that `Buffer.frame` over `Live.none` snapshots coalesces to the newest snapshot in the frame (row 192); and refreshed built status for Row 175's explicit delete markers, `HoldPlan`-projected `observedPlanOf`, and plan-following `loweredObserved` (`50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`). It belongs to [the MetaKit UI design](./metakit-ui-DESIGN.md), section 4, and extends [its effects page](./metakit-ui-effects-DESIGN.md), whose descriptions, policies, laws and resume **envelope** it builds on. It gives the detail behind [workstream W12](./metakit/workstreams/W12.md) item 60 and workstream W7 verification gates G34 and G35. Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**; **read** means the source was read for this page; **designed** / **proposed** does not exist. No probe was compiled for this page.

## The problem

A page asks for something that arrives in pieces: the rows of a long report, the tokens of an AI answer, a live feed that never ends, the parts of a server-rendered page whose data comes at different times. Three things go wrong in most frameworks.

- **Nobody knows where the stream is.** The position (how many rows, which cursor) lives in a closure or an iterator. A reload, a handoff from the server to the browser, or a dropped connection starts it again from nothing.
- **Pieces that arrive late or twice are the author's problem.** A stale stream's chunk lands after the user moved on, or a reconnect repeats the last ten rows.
- **The screen is redrawn by guesswork.** Each chunk runs a view again and compares, or marks a signal and lets whoever read it run.

The answer here is the one the main design already gives for a single request, applied to a request that answers many times. The waiting is a named state, and the position in the stream is a field of that state. Each piece is a Message, admitted by a guard and committed atomically like any other. What is running is derived from the model. So a stream needs no new kind of thing. It needs a description of the work, a few policies, the laws a runner keeps, and a helper for the common shape.

Terms from the main design and its effects page, used throughout. A **root** is a part of the model with one owner (its **authority**, such as the browser or the server). A **Message** is a typed input naming a transition and carrying its payload. A **description** is work written as data, with its parameters as expressions over a state's fields; its **content hash** is computed from that data tree, and its **footprint** is the static set of state paths it reads or writes. A state **runs** a description while the machine is in it. The **demand** is the set of descriptions the current model wants running. A **runner** starts what joined the demand and stops what left. An **answer** is a Message the runner sends back, naming one of the machine's transitions. The **journal** is the ordered record of every committed change, each entry holding the command (the Message) and the event (what the step wrote, with values). An **installation** is a value an authority already decided, entering the model with no guard.

## The idea in one paragraph

A stream is a description that answers many times. While its state holds, each element arrives as an answer Message that stays in the state (`Received`), and the end and a failure arrive as answers that leave it (`Done`, `Failed`). The state holds the request's id and the stream's **cursor**, the position of the last element it took. The guard of `Received` admits an element only for this request and only past the cursor, so an element that is late, from an abandoned stream, or repeated after a reconnect is refused by the model itself. A reconnect, a reload and a server-to-browser handoff all restart the description from the cursor the state holds. Every element is a journal entry, so a streamed server render is the server sending, in order, the entries it committed, each with the markup of the places that entry wrote, and the page applying the same entries. Live reads and sync are the same mechanism with installations in place of transitions.

## Elements: deltas or snapshots

A stream's elements mean one of two things, and the description says which. This is the one choice an author makes, and the rest follows from it.

| Kind | Each element is | Examples | Committed as | A reconnect needs | Overflow |
|---|---|---|---|---|---|
| **Deltas** | A change to add to what came before | Rows of an export, tokens of an AI answer, messages of a chat, a server's events for a root | A transition that stays in the state, or an installation for an authority's stream | A cursor, so it resumes after the last element taken | Never dropped: the runner stops and resumes from the cursor |
| **Snapshots** | The whole current value | A stock price, a presence list, a query's current rows re-sent on each change | A transition that replaces one place | Nothing: the next snapshot is complete. A content hash of the last one lets the server skip sending it again | Keep the newest; drop the ones it replaces |

Solid 2.0's `live` yields snapshots only, and says so (each yield is "the current answer for one logical query"); its server skips the first value of a reconnect whose digest matches. Deltas are what the maintainer's question describes: "stream in the new data". A design that has only snapshots re-sends a 100,000-row list on each change; one that has only deltas cannot drop a stale price under load. Both are needed, and they are told apart by the description, never inferred.

## The description

*designed* (decision rows 158, 163, 169). A stream is a declared effect description whose transport delivers many elements: `Http.stream` (newline-delimited JSON or server-sent events over `fetch`), `Events.source`, and `Socket.connect`. By decision row 158, client-side streams and sockets run on the **Effect runner**, loaded lazily in a post-first-press chunk (keeping the Effect-free plain runner scoped to requests, timers, and framework reads/intents; the server-rendered stream swapper below remains tiny and Effect-free before the first press). Each description takes an element Schema and a cursor, and names its answers by value (marked `origin: 'answer'`, excluded from `Machine.messages` per row 164). Assuming `Month`, `Row`, `RequestId` are Effect Schemas and `reportUrl` is an endpoint URL:

```ts
const Report = Live.make({
  params: { month: Month },
  element: Row,
  key: row => row.id,
  cursor: Live.sequence,
  // `element` and `cursor` are declared once above and injected into `Http.stream` by `Live.make` (row 184).
  run: ({ requestId, month, cursor }) =>
    Http.stream({
      url: reportUrl,
      query: { month, after: cursor },
      id: requestId,
    }),
  policy: {
    buffer: Buffer.frame,
    retry: Retry.times(5, Backoff.doubling('250 millis', '8 seconds')),
    idle: '30 seconds',
  },
})
```

`Live.make(...)` returns a complete, ordinary `Machine` built on `Machine.states` (decision rows 163, 169, 184). Because child transitions are routed hierarchically (row 163), any parent machine may place one or many `Live.make` machines as child members with zero transition-name collisions.

What each part is.

- **The element Schema** (declared once on `Live.make`, injected into `run`'s stream description, row 184) checks every element. An element that fails it is the failure answer, never a value (law 5 of the effects page).
- **The cursor** (declared once on `Live.make`) is a value of a Schema with an order. Three constructors, no flag:
  - `Live.sequence`: an integer that rises by one per element. `Received` enforces strict contiguity (`input.cursor === state.cursor + 1`, and under `Buffer.frame`, `firstCursor === state.cursor + 1 && lastCursor === state.cursor + rows.length` with +1 steps across the frame, row 184). Any gap is refused by admission and triggers the runner to reconnect from `state.cursor`.
  - `Live.ordered(schema)`: any ordered value the source sends (a timestamp, an id that sorts). Strictly rising (`input.cursor > state.cursor`) is checked; gaps cannot be seen.
  - `Live.none`: for snapshots only. `Streaming`, `Ready`, and `Failed` hold `lastHash: Schema.Option(ContentHash)` (starting `Option.none()` in `Waiting`), which a reconnect sends so the server can skip an unchanged first snapshot (row 184).
- **The id.** Every `POST` stream requires an explicit `id` bound to a field of the waiting state (decision row 173); `Live.make` always carries `requestId` in `Waiting`, `Streaming`, and `Failed` so late elements from an abandoned stream are refused by admission and a reconnect resumes under the same id.
- **The answers**, named by value and marked `origin: 'answer'` (rows 164, 180): `Received` (a multi-edge `.cases` transition leaving `Waiting` or `Streaming` and entering/staying in `Streaming`, validated with `edges.some(...)` plus full source-state coverage per row 180), `Done` (leaves to `Ready`; omitted for unbounded feeds), and `Failed` (leaves to `Failed`). `Live.make` wires all of them automatically.

### Policies

Each is data, and each adds to the three of the effects page (timeout, retry, stop on leaving).

- **Buffer.** What the runner does when elements come faster than the page commits them.
  - `Buffer.each`: one answer per element. The default for a socket of chat messages.
  - `Buffer.frame`: for delta streams, elements that arrive before the next frame are delivered as one answer holding them in order (`Received { rows: [...], firstCursor, lastCursor }`), with `Live.sequence` checking contiguity across the batch (`firstCursor === state.cursor + 1 && lastCursor === state.cursor + rows.length`, row 184). For `Live.none` snapshot streams, `Buffer.frame` coalesces multiple snapshots arriving within one frame to the **newest snapshot** in the frame (dropping superseded intermediate snapshots, matching `Buffer.bounded` snapshot semantics, row 192). A stream of 1,000 elements a second then commits about 60 times, not 1,000. The frame is an event of the **scripted world** (the effects page's deterministic test harness of a virtual clock and scripted transport driven by schedules), so the journal is the same on every replay.
  - `Buffer.bounded(n)`: at most *n* elements wait. For deltas, overflow stops the connection and resumes from the cursor, so nothing is lost and memory is bounded. For snapshots, overflow keeps the newest.
- **Retry from the cursor.** A reconnect is a retry (effects page, law 7): the same id, after the policy's delay, and from the cursor **the state holds at that moment**, read from the model and not from the runner's memory. That is what makes a reconnect, a reload and a handoff one case.
- **Idle.** A connection that sends nothing (not even a heartbeat) for the given time is a failure of kind timeout. Solid's `live` sends a comment every 20 seconds for the same reason: proxies close quiet connections.
- **Stop on leaving.** Unchanged. Leaving the state removes the member from the demand and the runner aborts the connection.

### What identifies a running stream, and who shares it

A member of the demand is named, as before, by its root, its machine's place, its state, the description's content hash and its evaluated parameters. Two refinements, both from Solid 2.0 (below):

- **One connection per source, many members.** Two members whose description hash and evaluated parameters are equal (two views of the same room, two rows watching one price) share one connection in the runner, and each receives every answer through its own place. The connection closes when its last member leaves. Law 1 (at most one runs per member) becomes: at most one connection runs per source.
- **On a server, authorization equivalence-class sharing across sessions (decision rows 165, 183, 190, 192).** Parameter footprints alone are not safe for sharing: a server query like `Server.query(needs.orders, orders => Arr.keep(orders, o => Eq.is(o.status, 'open')))` has principal-free parameters while the `OrdersTable` `Server.table` descriptor attaches `rowPolicy` (`row.tenantId === principal.tenantId`) or `fieldPolicies` (`costPrice` hidden from non-admins) that depend on the principal (row 190). Therefore the server reads `rowPolicy` and `fieldPolicies` directly off the `ServerTable` descriptor and computes `principalFootprint = union(footprint(params), footprint(table.rowPolicy), footprint(table.fieldPolicies))` restricted to `principal`/`session` roots:
  - *Non-opaque declared sources:* key every source uniformly on `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` with a **bounded LRU / idle-eviction policy** (row 183, dropping the uncheckable static `tenantId`-vs-`userId` cardinality split). When `principalFootprint` is empty, `evaluatedPrincipalSlice` is empty and one public source serves all admitted viewers; when `principalFootprint` includes `tenantId`, `role`, or even `userId`, viewers with identical slices share one source and serialized bytes while viewers with different slices never share a source. `Principal` Schemas may optionally mark high-cardinality fields `@nonShared` solely as a performance hint to bypass shared-table lookup.
  - *Opaque parameters, opaque policies, or opaque Effect handlers:* never shared across sessions unless an opaque Effect stream handler opts into `shared: 'public'`, which requires **both** excluding `Principal` and `Session` from its Effect environment `R` (a compile-time error to `yield* Principal`) **and** declaring the handler statically on `App.make` / `Root.server` at server startup (built once at startup, never passed dynamically per request, structurally ruling out per-request JS closures; row 192).
  - **Mid-stream revocation (Law 9, rows 165, 183):** admission runs when joining, *and* every active tap subscribes to the viewer's `SessionValidity` signal from the auth Layer. If the session expires, is revoked, or its `evaluatedPrincipalSlice` changes, the server closes the tap immediately and sends zero further elements. An auth Layer without push revocation (such as stateless JWT auth on Cloudflare Workers) must declare a **max tap re-check interval** (defaulting to the 20 s idle heartbeat) at which the server re-verifies token validity, or explicitly refuse indefinite shared taps.

## The status union and `Live.make` (decision row 169)

*designed*. `Live.make(…)` constructs a complete, ordinary `Machine` on `Machine.states` with five states and its transitions wired. *params* are the fields the description reads (the report's month, the AI answer's prompt), held while the stream runs so a reconnect, a retry and a reload can send them again:

| State | Holds | Entered by |
|---|---|---|
| `Idle` | nothing | the start, or `Cancel` |
| `Waiting` | `requestId`, *params* | `Open` (or `Retry` when failed before the first element) |
| `Streaming` | `requestId`, *params*, `items` (a keyed list; or `value` for snapshots), `cursor` (or `lastHash: Option<ContentHash>` for `Live.none`) | the first `Received` (or `Retry` when resuming mid-stream) |
| `Ready` | `items` (or `value`), `cursor` (or `lastHash`) | `Done` |
| `Failed` | `requestId`, *params*, `items` (or `value`) so far, `cursor` (or `lastHash`), `failure` | `Failed` |

In `Waiting` the description is handed the cursor's start (zero for `Live.sequence`, `Option.none()` for `Live.none`), so one description serves the first connection and every later one.

Five states, aligned with `Async<T, E>`'s `Waiting` name (rows 169, 184): `Idle` is where a stream that has not been asked for sits, and `Failed` keeps what was received and the cursor (or `lastHash`) so a retry resumes without starting over. The generated transitions are ordinary ones, read by the prover, the diagram and SQL as any other:

- **Client transitions (`origin: 'client'`):**
  - `Open`, from `Idle`, `Ready`, or `Failed` to `Waiting`, taking `{ requestId, ...params }`.
  - `Cancel`, from `Waiting` or `Streaming` to `Idle` (stopping the stream).
  - `Retry`, from `Failed` using `.choose`: for cursored streams, enters `Waiting` when `cursor` is at its initial start (zero items received, avoiding flashing an empty `Streaming` state) and `Streaming` when `cursor` is past start; for `Live.none` snapshots, enters `Waiting` when `Option.isNone(state.lastHash)` and `Streaming` when `Option.isSome(state.lastHash)` (resuming under the same `requestId` and `lastHash`, row 184).
- **Answer transitions (`origin: 'answer'`, excluded from `Machine.messages`, runner-only via `Machine.answers`; multi-edge `.cases` validated per row 180):**
  - `Received`, from `Waiting` or `Streaming` to `Streaming`, checking `input.requestId === state.requestId` plus the cursor guard: strict contiguity (`input.cursor === state.cursor + 1`, or batch contiguity under `Buffer.frame`) for `Live.sequence`, strictly rising (`input.cursor > state.cursor`) for `Live.ordered`, or `Option.isNone(state.lastHash) || input.hash !== state.lastHash.value` for `Live.none` snapshots (row 184), appending rows by key (or replacing `value`) and advancing `cursor` / `lastHash`.
  - `Done`, from `Streaming` (or `Waiting`, for an empty stream) to `Ready`, under the same id test.
  - `Failed`, from `Waiting` or `Streaming` to `Failed`.

Options of `Live.make`, each data: `keep: { last: n }` makes `Received` drop the oldest rows past *n* (a live feed); `element` may be a scalar for snapshots, and then the state holds `value` in place of `items`. Because `Live.make` returns a standard `Machine` and row 163 routes child transitions hierarchically, a parent places one or many `Live.make` machines as child members of any state with zero collisions (and may wrap them with `needs`, `onEmit`, or `runChild`).

A view handles each case with no cast, through `Ui.match` (assuming `report = Machine.place(Report)`, `month` is a month expression, `integer` is a number format, `RowView` takes a read-only row accessor, and `Ui`/`Pressable`/`on` are from `@doeixd/metakit-ui`):

```ts
const view = Ui.match(report.state, {
  Idle: idle =>
    Ui.action({
      label: 'Load',
      on: [on(Pressable.events.press, idle.send.Open({ requestId: Fresh.id(), month }))],
    }),
  Waiting: () => Ui.text('Loading'),
  Streaming: s =>
    Ui.column(
      {},
      Ui.each(s.state.items, row => RowView(row)),
      Ui.text(Str.concat('Loaded ', Num.format(s.state.cursor, integer))),
    ),
  Ready: s => Ui.column({}, Ui.each(s.state.items, row => RowView(row))),
  Failed: failed =>
    Ui.column(
      {},
      Ui.each(failed.state.items, row => RowView(row)),
      Ui.action({ label: 'Retry', on: [on(Pressable.events.press, failed.send.Retry())] }),
    ),
})
```

`Fresh.id()` (decision row 181, amending row 173) is a dispatch/render-time intent expression filling an untrusted **`input`** field (never `supplied`, which is forbidden on the wire by row 164): evaluated at event dispatch on the scripted client, seeded deterministically in the scripted test world, and rendered once as `<input type="hidden">` per form render with no script, keeping random generation out of steps (decision row 25).

Every arm of `Ui.match` receives its own state-scoped placement uniformly (row 182): a case left out is a type error on the `Ui.match` line; `s.state.items` in the `Waiting` case is a type error, because `Waiting` holds no items; `Open` is in scope only in `Idle`/`Ready`/`Failed` and `Retry` is in scope only in `Failed`.

**How `Live.make` relates to `Async<T, E>` (decision rows 169, 178).** One clean split with zero duplication:
- **`Async<T, E>` (`Waiting | Behind | Current | Failed`)** is the read-only status union for **derived members** worked out on a `Root.server` or marked allowed to be behind (such as `Cart.suggestions = Server.query(needs.products, products => Arr.keep(products, p => Eq.is(p.category, state.category)))`, row 178). When a server read streams, it transitions `Waiting` -> `Behind { value, reason: 'streaming', cursor }` -> `Current { value }`.
- **`Live.make` (`Idle | Waiting | Streaming | Ready | Failed`)** is a **Machine** for explicit user-driven streams where the application owns `Open`, `Cancel`, `Retry`, and `requestId` in its own states (such as `Report` or an AI `Answer`).

## The laws a runner keeps for a stream

The effects page's seven laws hold for streams. These add to them, stated over the journal, and are held by the same generated schedules (W12 item 51(d)) with three new kinds of event: an element of a member's connection at an instant; a frame; and a connection's death.

1. **Order.** Elements of one connection are delivered in the order the source sent them.
2. **The cursor rises.** For one member, each delivered element's cursor is past the last one delivered, across reconnects.
3. **At most once per element.** The runner does not deliver an element whose cursor is at or before the last it delivered. The guard of `Received` refuses one anyway, so the model holds this law even under a runner that breaks it; the law is there so the journal does not fill with refusals.
4. **Frames are events.** Under `Buffer.frame`, elements that arrive before a frame event are one answer, in order. On the virtual clock a frame happens only when the schedule says, so the two runners agree.
5. **The end is last.** A done answer comes after the last element and at most once; after a failure no element of that connection is delivered.
6. **A reconnect resumes from the model.** Every reconnect sends the state's id and the cursor the state holds when the reconnect starts. Its delay counts from the delivery of the failure before it.
7. **Overflow loses nothing silently.** A bounded buffer that fills either resumes from the cursor (deltas) or keeps the newest (snapshots), and the inspection stream records which.
8. **A shared source does not leak (decision rows 165, 183, 190, 192).** On a server, every non-opaque declared source keys uniformly on `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` with bounded LRU/idle eviction, where `evaluatedPrincipalSlice` covers parameter footprints and the `ServerTable` descriptor's `rowPolicy` and `fieldPolicies` footprints; an opaque handler marked `shared: 'public'` is statically declared on `App.make` / `Root.server` at startup and has no `Principal` or `Session` in its Effect `R` environment; and an element reaches a viewer only after admission.
9. **Mid-stream revocation (decision rows 165, 183).** Every active stream tap subscribes to the viewer's `SessionValidity` signal (or, under stateless JWT auth with no push revocation stream, re-verifies token validity on a declared max tap re-check interval defaulting to the 20 s heartbeat, or refuses indefinite shared taps). When a session expires, is revoked, or its `evaluatedPrincipalSlice` changes, the server closes the tap immediately and emits zero further elements (tested in the scripted world by a `Revoke(viewer)` event).

Laws 2 and 3 are `foldkit-remote`'s today. Its live events carry "a monotonic cursor ordered per stream: duplicates are ignored, and a gap is surfaced so the caller can resume or invalidate" (**read**, `packages/remote/src/liveEvents.ts`, its header; `LiveOutcome` is `'applied' | 'duplicate' | 'gap'` in `liveState.ts`). The algebraic/cursor rules move into MetaKit while persistent O(log n) indexes are built new on `keyedTable.ts` (decision row 159, amending row 154).

## Streaming a server render

**The question.** A server renders a page whose data arrives at different times. What does it send first, what does it send as each piece arrives, and how does the page apply it without the code that drew it?

### What the server does

The server runs the page's model for the length of the response. It renders the shell from the model as it is, waiting states included, so a `Waiting` case shows its markup. As each answer arrives it steps the model, exactly as a browser would, and for each committed entry writes one **chunk** into the same response. Until the handoff (below) the server holds the browser root's pen: there is one writer at a time.

Nothing decides the order of chunks but the order of commits. A region low on the page whose data came first is sent first. That is out-of-order streaming in the usual sense (out of document order), and it is in journal order.

### What a chunk is

*proposed*. A chunk is a journal entry with markup beside it:

- **The entry**, as the event sourcing page defines it, as a subset: the sequence number, the root and its new revision, the writes with their values, and the transition's index into the header's table. Redaction applies: a place of `Schema.Redacted` is a marker. The command's input is not sent (the page does not re-decide).
- **The regions**: for each **hole** (a dynamic slot in the static template) or row the entry's writes reach through the **binding plan** (the mapping from expressions to holes), its new markup. A row appended to a list is one row of markup; a `Match` whose case changed (`Waiting` to `Streaming` or `Behind`) is that case's markup. Nothing outside what the entry wrote.

In HTML a chunk is an inert `<script type="application/json">` holding the entry, and a `<template>` per region naming the hole or row it fills. The shell carries one small inline **swapper** that, for each chunk, moves each template's content to its place and appends the entry to the envelope's list. Its bytes count in gate G6 (the 20 kB Brotli script budget before first press). The entry is not parsed on arrival; it is folded into the state when the first press needs it, by applying writes with zero-Effect **`@doeixd/metakit/lowered/observed`** (**built** 2026-12-06, `loweredObserved.ts`, supporting both scalar and structured `Keyed` hold plans without importing Effect, the evaluator, or Schema).

Why both the entry and the markup. A resumed page has loaded no view code before its first press (effects page, "Resume"). Without the markup it could not show a chunk without loading the code that draws it. Without the entry, the state it carries would fall behind the screen, and the first press would step from a state the user is not looking at. With both, the screen and the carried state move together, and the page loads nothing to show either. A page whose code for that region is already loaded (after a press) may ignore the markup and apply the entry through its **commit program** (the precomputed post-step update list); gate G34 holds the two results equal.

### The order a page applies chunks in

In sequence order, per root. Chunks arrive in one response, so transport keeps their order; the swapper checks the sequence number and refuses a chunk out of order (a defect, not a case to handle). Within a chunk, the regions are applied before the entry is recorded, so a press that comes between two chunks steps from the state the screen shows.

### With no script (decision row 160)

Decided (2026-12-06, row 160): **drop Declarative Shadow DOM; no-script streaming sends regions in document order in plain light DOM, buffering regions that arrive out of order.**

- *Why Declarative Shadow DOM was rejected.* Shadow roots block document-level Slot stylesheets (`docs/direction.md:315`), break HTML `<form>` ownership across shadow boundaries, break `aria-labelledby`/`aria-describedby` (`Ui.ref()`) references, and produce a different DOM tree than scripted light-DOM hole walking — contradicting gate G34's DOM equality.
- *Document-order light-DOM streaming.* Regions stream in document order directly into light DOM. A tail or in-order append-only stream (such as streamed rows at the end of a page or AI tokens at the end of a thread) flushes immediately as chunks arrive. A region that completes before an earlier region in document order is **buffered on the server** until the regions ahead of it are flushed, then flushed in light DOM.
- *Replaced more than once* (a snapshot stream, a changing count): held until its stream is complete (or until a declared bound for an unbounded feed, with a link to reload). The build lists each region and which mode applies.
- *Result:* one identical light-DOM tree across scripted, unscripted, and unstreamed renders, with working Slot CSS, forms, and ARIA.

### What the server holds back from the first flush

A status code or a head tag must be known before the first byte. Solid makes the author mark such a source (`deferStream: true`). Here it is decided: the shell waits for every member whose answers can write a place the status or the head reads, which is a question of footprints (the answer transitions' writes against the head bindings' reads). A not-found page whose status depends on a lookup holds the flush for that lookup and no other.

### The handoff, truncated responses, and resume mid-stream (decision row 173)

The response ends either when every stream it was serving is done, or at a bound (the server's time budget, or when the page is complete enough). At that point the server writes a terminal **EOF / handoff sentinel** (`<script type="application/json" data-mk-eof>`): the members still running, each resuming from the cursor held in its state (the envelope's existing "work to start with no press" list).

- **Normal handoff:** the browser lazily loads the Effect runner chunk (decision row 158) after idle/first press and starts each listed member from the cursor its state holds. Elements received over the browser's own connection are checked by their element Schema and admitted by the guard. From the handoff on, the browser is the writer of its root.
- **Truncated SSR response recovery (decision row 173):** if a proxy or network drop closes the HTTP response before the EOF sentinel arrives, the swapper observes `DOMContentLoaded` (or stream end) with no EOF sentinel, marks the response truncated, and immediately boots the Effect runner for every active `Waiting`/`Streaming` member found in the shell plus already-received chunks, resuming from each member's last received cursor. No page hangs forever in `Waiting`/`Streaming`.

A reload mid-stream is the same case with a journal or a stored root in place of the document: the state holds `Streaming { requestId, cursor }`, the demand lists the member, and the runner resumes from the cursor. If the source cannot resume (it has no cursor), it restarts under the same id and the guard refuses every element at or before the cursor until new ones come.

### Security (decision rows 164, 165, 173)

- **Chunks in the document** are the server's own output in the same response as the envelope, and have the envelope's trust (decision row 37). Every chunk's entry is redacted per row 168; JSON inside every `<script type="application/json">` block escapes every `<` as `\u003c` (uniformly preventing `</script>`, `</SCRIPT>`, `<!--`, and all script-data breakout sequences); region markup is escaped as any rendered markup is.
- **SSR cache headers (row 173):** any streamed SSR response carrying a per-viewer handoff or touching any principal/session footprint emits `Cache-Control: private, no-store` so CDNs never cache one viewer's stream or envelope for another.
- **Elements after the handoff** cross the network into a running page. Each is decoded by its element Schema before anything else, and an element that fails is the failure answer (law 5). The guard then admits or refuses it; `Received`/`Done`/`Failed` are `'answer'` arms excluded from `Machine.messages` (row 164).
- **A posted Message** never carries a chunk or a cursor the server trusts. A cursor in a resumed request is a position to read from, checked against what the asker may read, like any query parameter.
- **Shared sources and mid-stream revocation (rows 165, 183, 190, 192):** non-opaque sources key uniformly on `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` with bounded LRU/idle eviction covering parameter footprints and `ServerTable`'s `rowPolicy`/`fieldPolicies` footprints (Law 8); opaque `shared: 'public'` handlers must be statically declared on `App.make` / `Root.server` at startup without `Principal` or `Session` in their Effect `R` type; and every active tap closes immediately on `SessionValidity` revocation, principal-slice change, or stateless-JWT max re-check expiry (Law 9).

## Large and unbounded streams

- **Memory.** A stream's items are a keyed list in the model, held as W12 item 42's keyed table, so an append writes one row and copies nothing. A feed with `keep: { last: n }` holds *n*. A list of 100,000 streamed rows shows through a **window** (rendering only the visible range of rows; see [the view core page](./metakit-ui-view-core-DESIGN.md)): rows outside it hold no markup.
- **A stream that should not be in the model.** A 100,000-row export to a file is not state. Its description writes to a host sink (a download) and answers only with progress (`Progress { received }`) and the end. The model holds a count.
- **An AI answer.** Its tokens are deltas of text. Held as one string, each token rewrites the whole string and the journal holds the answer *n* times. Held as a list of chunks (`items`, with a derived `text` worked out on read), each token is one appended row and one appended text node on screen. `Buffer.frame` makes a fast model's 200 tokens a second about 60 commits.
- **The journal.** Two costs, and both have an answer here.
  - *An append's event is the whole list today.* W12 item 46(g), as built, records a change of membership as the list after it, by reference: free in memory, and quadratic once encoded, since a stream of 100,000 rows would store the list 100,000 times. So an entry's encoding records a change of membership as the keys and rows added and removed, worked out against the state before; applying it gives the same state. This is W12 item 60(e), and the test is W12 item 46(g)'s: applying the encoded writes equals the step.
  - *A stream floods retention.* Development keeps the last 1,000 entries (decision row 153's defaults); one AI answer or an unbounded live feed can produce thousands of entries. The retention policy has two stream rules, as data: `collapseStreamsOnExit` collapses a stream's entries into one summary entry when its state is left, and **`compactEvery: n`** (e.g. every 100 elements) periodically collapses preceding stream entries *while staying in `Streaming`*, so an unbounded live feed with `keep: { last: n }` never floods retention. Applying either gives the same state; the default in development enables both, and in production nothing is journaled unless asked (decision row 153).
- **Devtools.** A stream is a member of the demand, so the state tree already shows it running. The devtools page's inspection stream gains, per member: elements received, the cursor, the rate, reconnects, elements dropped as late or repeated (which are inspection events, not journal entries), and the buffer's overflows. The commit log groups a stream's entries into one row that opens.

## Live reads and sync are the same mechanism

Not a second way. Each is a stream of deltas whose answers are installations instead of transitions, because what arrives was decided by another authority.

- **A live read** (the framework's read of server rows, kept current): a stream whose elements are the events of the server's root, whose cursor is that root's revision, and whose answers install into the server root's place in the model. `foldkit-remote` does this today with its own cursor, duplicate and gap rules (**read**, as above), and those rules are law 2 and law 3.
- **Sync** (the event sourcing page): commands go up to the authority; events come down. The way down is this stream, with the document's revision as the cursor.
- **A subscription** (a socket, a timer) is a stream of deltas with no cursor and no end, whose answers stay in the state: what section 4 of the main design already calls a subscription.

So the runner has one loop for all of them, and a live read on a resumed page resumes from the revision the envelope carries, as any stream resumes from its cursor.

## Compared with Solid 2.0's live and broadcast

The maintainer asked, the same day, for Solid 2.0's `live` and `broadcast` to be looked up, with what each does, how it works and what our equivalent is. Solid 2.0 reached stable on 2026-11-16, by [one news report](https://news.lavx.hu/article/solid-2-0-reaches-stable-with-async-built-into-its-reactive-graph) not checked against a release tag. Its server-function design record ([RFC 10, `10-server-functions.md`](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/10-server-functions.md), frozen at 2.0.0) describes both as shipped. What follows was read from that record, from [RFC 5 on async data](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/05-async-data.md), [RFC 12 on SSR](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/12-ssr-http.md), and the pull requests that built them ([#3653](https://github.com/solidjs/solid/pull/3653), live over event streams; [#4191](https://github.com/solidjs/solid/pull/4191), broadcast of a server render; [#4230](https://github.com/solidjs/solid/pull/4230), broadcast of data), through a summarising fetch on 2026-12-05; no Solid source was read or run. The router's experimental `liveQuery` is from the installed `solid-2-full-stack` skill (`references/router-2.md`).

### What each does, and how

**`live(fn)`** (`@solidjs/web/server-functions`) makes a `"use server"` function, usually an async generator, a "standing answer": calling it returns an async iterable at once, which a memo reads (`createMemo(() => price('ACME'))`). Each yield is the current value, not an event. Under it: a `GET` to `<endpoint>/live/<id>`, answered as server-sent events (`text/event-stream`, `no-store`, a heartbeat comment every 20 s), read with `fetch` and not `EventSource` so headers, abort and a `POST` fallback still work. After a connection dies the loop reconnects with exponential backoff, reset by each healthy value; the first connect fails loudly. Position rides `Last-Event-ID`: a source with cursors names its own; a value source gets a digest of its last value, and a reconnect whose digest matches gets no first emission. `break` aborts; the server aborts `request.signal` and ends the generator, and a `finally` must release only what its own connection took, because a death can reach the server after the client has reconnected. Status is one callback, `onstatus` (`connected`, `reconnecting`, `closed`). On the server render, a live source read by a memo puts its first value in the markup and closes; the client re-invokes when that source's own boundary hydrates (per scope, not at the end of the whole page's hydration), yielding the served value locally first so nothing flashes. `live` caches nothing and shares nothing.

**`broadcast(fn)`** declares that a live function's answer is the same for every viewer. Callers with the same function id and encoded arguments share one server render, or one data source; each connection is a tap, and each message is serialized once and the same bytes written to every tap. The outer body still runs per caller, so a permission check refuses a caller before it joins; the shared part runs under its own request event with no request, locals or address. The compiler refuses a shared render or answer that reads the outer body's locals, since the first caller's value would be shown to everyone; an `async function*` escapes the check. A late joiner gets the current frame and the latest record per key, then the shared batches; unchanged objects are sent as references to the previous yield. The source ends with its last tap. Measured in #4191 on a 400-row page at 50 viewers: server CPU from about 1,120 to 172–188 ms per second. Not built there: dropping queued batches for a slow viewer, and multiplexing several live keys on one connection.

**`liveQuery(fn, key)`** (router 2.x, experimental) is a keyed query over a stream whose every yield is the current state: one connection per key, shared by every reader, closed when the last leaves, reconnecting with backoff; `revalidate(key)` reconnects and mutations do not sweep it; `status(key)` reads `idle`, `connecting`, `connected`, `reconnecting`, `closed`.

Around them, from RFCs 5 and 12: a memo may return a promise or an async iterable, and a read of an unready value takes the nearest `<Loading>` boundary's fallback; `<Loading on={id}>` shows the fallback again when `id` changes; `isPending` and `latest` show that an update is coming while the previous view stays (a transition holds the old screen rather than tearing it); a superseded run's iterable is closed with `return()`. `renderToStream` flushes the shell and then streams each `<Loading>` boundary's resolved fragment with an activation script that swaps it in; `deferStream: true` holds the shell for a source that decides status or headers. RFC 12 does not say what a streamed boundary does with no script.

### The mapping

| Solid 2.0 | What it does | Here | Gained or lost |
|---|---|---|---|
| `live(fn)` | A server function's answer kept current over an event stream; each yield a snapshot | A description of the closed set with element kind *snapshots* (or *deltas*), its answers named transitions, run while a state holds | Gained: deltas with a cursor, which `live` has only as an opaque `Last-Event-ID`; the position is in the model, so a reload or a handoff resumes, where `live` re-invokes from the start. Lost: nothing to write; a `live` call is one line, and this is a state, a description and answers (the helper makes it one call) |
| Reconnect with backoff, reset on health | A dropped connection retries | Retry policy from the cursor (law 6), delay from the failure | Equal, and here it is data under a virtual clock, held by generated schedules |
| `Last-Event-ID`, digest-equal skip | Resume position; skip a repeated snapshot | The state's cursor; for snapshots, the content hash of the last value | Adopted (the hash). Here the guard also refuses a repeated delta, which `live` cannot see |
| `onstatus` | Connection state, by callback | Not in the model unless the description names an answer for it (`status: send.Connection`); always in the inspection stream | Different on purpose: a callback is a closure; a status that a view shows is a state field, and one nobody shows is not journaled |
| `request.signal`, `finally` releases its own | Teardown on disconnect | Leaving the state stops the member; a custom runner's stop releases only its own connection | Adopted as a rule for custom runners |
| Per-scope takeover after hydration | Each live node reconnects when its boundary hydrates | Per-member handoff: the last record lists each member with its cursor, and each starts when the page is idle | Equal in spirit; here no hydration happens at all (the page resumes), and the cursor makes takeover exact |
| `broadcast(fn)` | One server render or source per key, bytes serialized once, many viewers | One source per `(descriptionHash, params, evaluatedPrincipalSlice)` on a server with LRU eviction, keyed by parameter + `ServerTable` `rowPolicy`/`fieldPolicies` footprints; startup-declared opaque public handlers exclude `Principal` from `R` (rows 165, 183, 190, 192) | Adopted and hardened. Gained: decided from data and policies (sharing within each authorization equivalence class without leaking across them) plus mid-stream revocation / JWT re-check (Law 9). Lost: Solid shares a whole server-rendered component; this shares data, and each viewer's markup is its own page's |
| Compile-time capture rule | Refuses a shared render that reads per-caller data | Union of parameter and `ServerTable` `rowPolicy`/`fieldPolicies` footprints; opaque `shared: 'public'` handlers must be declared statically on `App.make` / `Root.server` at startup and cannot name `Principal` or `Session` in Effect `R` | Gained: compile-time exclusion + structural startup-only registration on opaque handlers and zero false refusals for data derived from arguments |
| Late joiner: latest record per key, then batches | A new viewer catches up | A checkpoint of the stream's places, then entries | Equal; it is the journal |
| `liveQuery` one connection per key | Readers of one key share a connection | Members with equal description hash and parameters share one connection (refined law 1) | Adopted |
| Memo over an async iterable, `<Loading>`, `isPending`, `latest` | Async values in the reactive graph; fallback while unready; old view held during an update | `Live.make`: `Idle`, `Waiting`, `Streaming`, `Ready`, `Failed` as typed states (and `Async<T, E>` for derived reads); a view matches each (row 169) | Gained: the type makes each case handled, and a state cannot be read where it does not exist. Solid's `latest` (show the in-flight value) is `Streaming`'s `items`; holding the old view is a state that keeps its previous rows |
| `<Loading on={id}>` | Fallback again when an input changes | A transition back to `Waiting` with a new id; the old member leaves the demand | Equal; here the old stream's late elements are refused by the id |
| `renderToStream` with activation scripts | Out-of-order boundaries swapped in by script | Chunks of entry plus region markup, applied in journal order by a small swapper | Gained: the page's carried state moves with the screen, so the first press steps from what is shown; with no script, regions stream in document order in light DOM (out-of-order regions buffered, row 160). Lost, until measured: Solid's swapper and serializer are years old |
| `deferStream: true` | Hold the shell for a source that sets status or headers | Derived: hold for members whose answers write what the head or status reads | Gained: nothing to mark, nothing to forget |
| Slow viewer queues without bound (not built) | | `Buffer.bounded(n)`: resume from cursor, or keep newest | Gained |
| Hidden tabs keep connections (pause deferred) | | A state may read the host signal "page visible" (W12 item 51), so the demand drops the member while hidden | Gained, as data, with nothing added |

### What changed in this design because of it

Four things were adopted, and each is in W12 item 60's asks:

1. **Snapshots as a kind of element**, beside deltas, with the content hash of the last value as its resume position. The first draft of this page had deltas only.
2. **One connection per source in the runner**, shared by the members that want it (`liveQuery`), and law 1 reworded to say so.
3. **One source per authorization equivalence class across sessions on a server** (`broadcast`), decided uniformly from parameter + `ServerTable` `rowPolicy`/`fieldPolicies` footprints with LRU eviction, declared only for startup-registered `Principal`-free opaque handlers on `App.make`/`Root.server`, with law 8 and law 9 (mid-stream revocation + stateless-JWT re-check interval) to keep it from leaking (rows 165, 183, 190, 192).
4. **The idle timeout** and reading streams over `fetch` rather than `EventSource` (on the Effect runner per row 158), for the reasons Solid gives.

What it did not change: the position stays in the model, not in a header; status is a state when shown and nothing when not, never a callback; sharing is decided, not declared.

### Names

- **Kept close to Solid's:** `Live` as the namespace (Solid's word for a standing answer, and `foldkit-remote/live` already uses it for the same idea); "snapshot" for an element that is the whole value.
- **Deliberately not Solid's:** `Waiting` (unified with `Async<T, E>` per row 169) in place of `Loading`; `broadcast` is not a word here, because sharing is decided and has no call to name; `onstatus` is not, because a callback is not data. And not `Stream`: Effect's `Stream` is a pull-based effect, a different meaning, and the server runs our description *on* an Effect `Stream`; two `Stream` imports in one file would be a daily confusion.

## The smallest examples

All *designed*; none compiles yet.

**A streamed list.** The `Report` machine above, and its view. What happens: the button sends `Open`; the state is `Waiting` and the view shows "Loading"; the Effect runner opens the request; each frame's rows arrive as one `Received`, the state becomes `Streaming`, and the rows append, each a new row of markup with no other row touched; a dropped connection reconnects from the cursor; `Done` moves to `Ready`. Leaving the screen (a transition to another state) aborts the request, and a row that was already on its way is refused by the id.

**A streamed AI answer** (assuming `RequestId` and `Token` are Effect Schemas, `answerUrl` is the endpoint URL, and `answer = Machine.place(Answer)`):

```ts
const Answer = Live.make({
  params: { prompt: Schema.String },
  element: Token,
  key: token => token.index,
  cursor: Live.sequence,
  // `element` and `cursor` are injected into `Http.stream` by `Live.make` (row 184).
  run: ({ requestId, prompt, cursor }) =>
    Http.stream({
      url: answerUrl,
      method: 'POST',
      body: { prompt, after: cursor },
      id: requestId,
    }),
  policy: { buffer: Buffer.frame },
})

const view = Ui.match(answer.state, {
  Idle: idle =>
    Ui.form(idle.send.Open, (f, form) =>
      Ui.row(
        {},
        f.prompt.field({ label: 'Ask' }),
        form.fill(f.requestId, Fresh.id()),
        form.submit({ label: 'Send' }),
      ),
    ),
  Waiting: () => Ui.text('Thinking'),
  Streaming: s => Ui.row({}, Ui.each(s.state.items, token => Ui.text(token.text))),
  Ready: s => Ui.row({}, Ui.each(s.state.items, token => Ui.text(token.text))),
  Failed: failed =>
    Ui.column(
      {},
      Ui.text('The answer stopped'),
      Ui.action({ label: 'Continue', on: [on(Pressable.events.press, failed.send.Retry())] }),
    ),
})
```

The form lays out `prompt` and explicitly supplies `requestId` via `form.fill(f.requestId, Fresh.id())` — `Fresh.id()` is a dispatch/render-time `input` expression, never `supplied` (row 181), satisfying gate G33 (no required field omitted; with no script, rendered as `<input type="hidden">`). `s.state.items` is a plain keyed list, so `Ui.each` hands `token` as a read-only expression accessor (`token.text`, decision row 166). The whole text, for copying, is a derived member read when asked, not a stored string.

What happens: each frame appends a few text nodes; nothing already shown is redrawn. "Continue" after a failure sends `Retry`, entering `Waiting` if zero tokens arrived or `Streaming` from the last cursor under the same `requestId` if mid-stream. The journal, in development, holds one collapsed entry per answer once it is `Ready`.

**A streamed server page (decision rows 160, 169, 178).** The cart's `suggestions` (main design, "As it should read") is a per-state derived server read over `Root.server`'s `products` table (`Server.query(needs.products, products => Arr.keep(products, p => Eq.is(p.category, state.category)))`) of type `Async<Keyed<Product>, QueryError>`, with a definite `(serverRoot, queryHash)` installation address in the server root:

1. The shell arrives at once: the cart, its total, and `suggestions`'s `Waiting` case.
2. The first rows arrive: one chunk holding the server-root installation entry at `(serverRoot, queryHash)` (cursor 1, three rows) and three row templates plus the `Behind { value, reason: 'streaming' }` case's frame. The swapper places them in light DOM and records the entry.
3. More chunks arrive the same way, then completion moves `suggestions` to `Current { value }`.
4. If the server's budget runs out first, the terminal EOF / handoff sentinel lists the suggestions' member with its cursor, and the browser's Effect runner continues from it after idle (if the response truncates before the EOF sentinel, the swapper recovers automatically from the last cursor).
5. With script off (decision row 160), regions stream in document order in light DOM (out-of-order regions buffered on the server; no shadow DOM), producing the exact same DOM tree as scripted streaming with working Slot CSS, forms, and ARIA.

A press of `Add` on a cart row at any point steps from the state the page carries, which includes every chunk already shown (folded by zero-Effect `@doeixd/metakit/lowered/observed`).

## What MetaKit must provide

| Need | W12 item |
|---|---|
| Element kinds, cursors, `Http.stream` and the stream forms of `Events.source` and `Socket.connect`, the buffer and idle policies | W12 items 60(a), (b), with 51 |
| The nine stream laws (including Law 9 mid-stream revocation) and the scripted world's element, frame, death, and `Revoke` events | W12 items 60(c), with 51(d) |
| `Live.make` over `Machine.states` (single-spec `element`/`cursor`, composable `Machine`, `Live.sequence` contiguity including under `Buffer.frame`, `Live.none` `Option<ContentHash>` snapshots, cursor-aware `Retry`, multi-edge `.cases` `'answer'` origins; rows 169, 180, 184) | W12 items 60(d), with 44, 47 |
| The chunk's entry as a subset of the journal entry; a change of membership encoded as what was added and removed; `collapseStreamsOnExit` and `compactEvery` compaction | W12 items 60(e), with 46 |
| Zero-Effect `@doeixd/metakit/lowered/observed` with Row 175 explicit `delete`/`keyed-field-delete` markers and `HoldPlan`-projected `observedPlanOf` (**built** in `50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`) | W12 item 46(g), 13 |
| Uniform authorization equivalence-class shareability key `(descriptionHash, evaluatedParams, evaluatedPrincipalSlice)` reading `rowPolicy`/`fieldPolicies` off `ServerTable` + LRU eviction + startup-registered `Principal`-free opaque handlers on `App.make`/`Root.server` + stateless-JWT Law 9 re-check interval (rows 165, 183, 190, 192) | W12 items 60(f), with 2, 22 |
| Unified `Async<T, E>` with `Behind { value, reason: 'stale' \| 'streaming' }` (row 169) | W12 item 60(g), amending 47(e) |
| `foldkit-remote`'s cursor, duplicate and gap rules as laws 2 and 3, with persistent O(log n) indexes built new (row 159) | W12 items 60(h), with 24 |

What is not MetaKit's: the Effect stream runner, the swapper, the chunk's HTML, the EOF sentinel, and the handoff, which are workstream W7's (steps 2c and 6).

## What would prove it

- **G34, a streamed server render (amended by rows 160, 173).** On the shopping-cart vertical slice with its `suggestions` (`Async<Keyed<Product>>`) streamed as 1,000 rows in about 20 chunks: the shell's first byte is sent before the first row is read; every chunk's regions are exactly the holes and rows its entry's writes reach (a counted check against the binding plan); after the last chunk the page's DOM equals a render of the final model with no streaming, and the state the page carries equals the server's final state; no script but the listener and the swapper loads before the first press (swapper counted in G6); a press of `Add` between two chunks steps from the state the screen shows; truncating the response before the EOF sentinel triggers automatic resume from the last received cursor; with script disabled, regions stream in document order in light DOM (out-of-order regions buffered; no Declarative Shadow DOM) and the final page equals the scripted one.
- **G35, resume mid-stream (amended by rows 158, 165).** A stream of 1,000 elements handed off after 400, with generated schedules that reload, drop the connection, or revoke a viewer's session (`Revoke`) at random points: the browser resumes on the Effect runner from cursor 400 with no element before it requested again from a cursored source (counted at the scripted server); exactly the 1,000 elements are admitted, each once; the final state and journal writes equal those of an uninterrupted run; an element of an abandoned stream is refused by the id in every schedule; and a revoked viewer receives zero elements after `Revoke` (Law 9), while viewers in different tenant/role equivalence classes never share a source (Law 8).
- **W12 item 60's own tests**, below its done-when in the plan.

## What is not known

- The swapper's size. Solid's activation script is the comparison; the budget is what G6 leaves after the listener and the first press's chunk.
- Whether `Buffer.frame` should be the default. It is right for a fast source and adds up to one frame of delay to a slow one.
- Whether any real page needs a plain (Effect-free) streaming micro-runner to clear G6 or G28 (row 158's revisit trigger).
- How often a real handler can be read well enough to be shared across an equivalence class. Every framework read can; a hand-written Effect cannot unless marked `shared: 'public'` without `Principal` in `R`.
- Whether collapsing or periodically compacting a stream's entries surprises a developer using time travel. The commit log shows the compaction as one entry that says what it replaced.
