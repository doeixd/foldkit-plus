# MetaKit UI: streams

**Status:** a design page, written 2026-12-05 in answer to two questions the maintainer asked the same day: "How would async streaming work with metakit and metakit UI? If the async stuff is all typed data? Continuations. Etc? If in loading state it would just render the loading state and then we could stream in the new data the new state and it would update the global type state? And swap in the new stuff the new data?", and "Is Async streaming somewhere in the plan? It should be." It belongs to [the MetaKit UI design](./metakit-ui-DESIGN.md), section 4, and extends [its effects page](./metakit-ui-effects-DESIGN.md), whose descriptions, policies, laws and resume **envelope** (the serialized state JSON a server embeds in HTML for resume) it builds on. It gives the detail behind [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) item 60 and workstream W7 (the MetaKit UI build plan) verification gates G34 and G35 (listed under "What would prove it"). Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**; **read** means the source was read for this page; **proposed** does not exist. No probe was compiled for this page.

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

*proposed*. A stream is a description of the **closed set** of standard effects MetaKit UI can run with no Effect runtime on an emitted page (W12 item 51) whose transport delivers many elements: `Http.stream` (a response body read as newline-delimited JSON or as server-sent events), `Events.source`, and `Socket.connect`. Each takes an element Schema and a cursor, and names its answers by value. Assuming `Month`, `Row` and `RequestId` are Effect Schemas and `reportUrl` is an endpoint URL:

```ts
const Report = Machine.make({
  states: Live.states({ params: { month: Month }, element: Row, key: row => row.id, cursor: Live.sequence }),
  transitions: ({ state, on }) => ({
    Open: on(Schema.Struct({ requestId: RequestId, month: Month })).from(state.Idle).to(state.Loading, ({ input }) => input),
  }),
  runs: ({ state, send }) =>
    Live.runs(state, ({ requestId, month, cursor }) =>
      Http.stream({ url: reportUrl, query: { month, after: cursor }, id: requestId, element: Row, cursor: Live.sequence }),
      { buffer: Buffer.frame, retry: Retry.times(5, Backoff.doubling('250 millis', '8 seconds')), idle: '30 seconds' },
    ),
})
```

What each part is.

- **The element Schema** checks every element. An element that fails it is the failure answer, never a value (law 5 of the effects page). Its Schema lowers to predicates on an emitted page (W12 item 51(e)).
- **The cursor** is a value of a Schema with an order. Three constructors, no flag:
  - `Live.sequence`: an integer that rises by one per element. A gap (an element whose cursor is not the next) is detected, and the runner resumes from the state's cursor.
  - `Live.ordered(schema)`: any ordered value the source sends (a timestamp, an id that sorts). Rising is checked; gaps cannot be seen.
  - `Live.none`: for snapshots only. The state holds the content hash of the last snapshot in its place, which is what a reconnect sends.
- **The id.** As for a request (W12 item 47(c)), a state that runs a stream holds the id it sends, and a stream restarted after a reload carries the same id, so the source can resume or deduplicate.
- **The answers**, named by value: one element transition that stays in the state, one done transition that leaves it, one failure transition. A stream with no end (a feed) names no done. `Live.runs` fills them from `Live.states`; written by hand they are `answers({ element: send.Received, done: send.Done, failed: send.Failed })`.

### Policies

Each is data, and each adds to the three of the effects page (timeout, retry, stop on leaving).

- **Buffer.** What the runner does when elements come faster than the page commits them.
  - `Buffer.each`: one answer per element. The default for a socket of chat messages.
  - `Buffer.frame`: elements that arrive before the next frame are delivered as one answer holding them in order (`Received { rows: [...] }`). A stream of 1,000 elements a second then commits about 60 times, not 1,000. The frame is an event of the **scripted world** (the effects page's deterministic test harness of a virtual clock and scripted transport driven by schedules), so the journal is the same on every replay.
  - `Buffer.bounded(n)`: at most *n* elements wait. For deltas, overflow stops the connection and resumes from the cursor, so nothing is lost and memory is bounded. For snapshots, overflow keeps the newest.
- **Retry from the cursor.** A reconnect is a retry (effects page, law 7): the same id, after the policy's delay, and from the cursor **the state holds at that moment**, read from the model and not from the runner's memory. That is what makes a reconnect, a reload and a handoff one case.
- **Idle.** A connection that sends nothing (not even a heartbeat) for the given time is a failure of kind timeout. Solid's `live` sends a comment every 20 seconds for the same reason: proxies close quiet connections.
- **Stop on leaving.** Unchanged. Leaving the state removes the member from the demand and the runner aborts the connection.

### What identifies a running stream, and who shares it

A member of the demand is named, as before, by its root, its machine's place, its state, the description's content hash and its evaluated parameters. Two refinements, both from Solid 2.0 (below):

- **One connection per source, many members.** Two members whose description hash and evaluated parameters are equal (two views of the same room, two rows watching one price) share one connection in the runner, and each receives every answer through its own place. The connection closes when its last member leaves. Law 1 (at most one runs per member) becomes: at most one connection runs per source.
- **On a server, one source per key across sessions.** A source whose parameters read nothing that belongs to the person asking (no field of a session root, no **principal** — the authenticated caller) gives every viewer the same elements, so the server may run it once and send each element's encoded bytes to every viewer. Here that is decided, not declared: a description's parameters are expressions, so whether they read a principal is a question of their footprint. A source whose handler is ordinary Effect code cannot be read, so it is declared shared, and is then run with no principal in scope. Admission is still per viewer: the check of who may join runs for each, and a refused viewer never joins.

## The status union

*proposed*. `Live.states(…)` returns a spec for `Machine.make({ states })` built on `Machine.states` (**built**, W12 item 44), with five states and the transitions between them. *params* are the fields the description reads (the report's month, the AI answer's prompt), held while the stream runs so a reconnect, a retry and a reload can send them again:

| State | Holds | Entered by |
|---|---|---|
| `Idle` | nothing | the start |
| `Loading` | `requestId`, *params* | the application's transition that opens the stream |
| `Streaming` | `requestId`, *params*, `items` (a keyed list), `cursor` | the first element |
| `Ready` | `items`, `cursor` | `Done` |
| `Failed` | `requestId`, *params*, `items` so far, `cursor`, `failure` | `Failed` |

In `Loading` the description is handed the cursor's start (zero for `Live.sequence`), so one description serves the first connection and every later one.

Five states, not the four of `Loading | Streaming | Ready | Failed` one might expect: `Idle` is where a stream that has not been asked for sits, and every machine needs a start. `Failed` keeps what was received and the cursor, so a retry from it resumes and does not start again. The generated transitions are ordinary ones, read by the prover, the diagram and SQL as any other:

- `Received`, from `Loading` or `Streaming` to `Streaming`, when `input.requestId` equals the state's and `input.cursor` is past the state's, appending the element's rows by key (W12 item 42's keyed table: a write of one row, flat in the list's length) and setting the cursor.
- `Done`, from `Streaming` (or `Loading`, for an empty stream) to `Ready`, under the same id test.
- `Failed`, from `Loading` or `Streaming` to `Failed`.
- `Retry`, from `Failed` to `Streaming` with a new attempt and the same id and cursor.

Options of the helper, each data: `keep: { last: n }` makes `Received` drop the oldest rows past *n* (a live feed); `element` may be a scalar for snapshots, and then the state holds `value` in place of `items`. An application adds its own states and transitions beside the generated ones, as any spec of `Machine.states` allows.

A view handles each case with no cast, through the match the main design already has (assuming `report = Machine.place(Report)`, `month` is a month expression, `RowView` is a row view function, and `Ui` is the portable view vocabulary):

```ts
const view = Ui.match(report.state, {
  Idle: () => Ui.action({ label: 'Load', onPress: report.send.Open({ requestId: Fresh.id(), month }) }),
  Loading: () => Ui.text('Loading'),
  Streaming: s => Ui.column({}, Ui.each(s.state.items, RowView), Ui.text(Str.concat('Loaded ', Num.format(s.state.cursor)))),
  Ready: s => Ui.column({}, Ui.each(s.state.items, RowView)),
  Failed: s => Ui.column({}, Ui.each(s.state.items, RowView), Ui.action({ label: 'Retry', onPress: s.send.Retry() })),
})
```

`Fresh.id()` (proposed) is how a control supplies a new request id: by decision row 25 a random value is an input of the Message and is recorded in the journal, never made inside a step.

A case left out is a type error on the `Ui.match` line; `s.state.items` in the `Loading` case is a type error, because `Loading` holds no items; `Retry` is in scope only in `Failed`. These are the view core page's probed errors, applied to these states; they were not compiled for this page.

**How it relates to the status type of W12 item 47(e).** That type (current, behind, waiting, failed) is for a value the application does not hold: a derivation allowed to run late, or rows read on the server. `Live.states` is for a stream the application holds in its own states. They meet where a server read is streamed: such a read reports *waiting* until its first element, *behind* with the rows so far until its last, then *current*. This amends W12 item 47(e) in one place: *behind* says why it is behind, either an earlier version (as now) or a prefix of the current answer, with the count received. Four cases stay four.

## The laws a runner keeps for a stream

The effects page's seven laws hold for streams. These add to them, stated over the journal, and are held by the same generated schedules (W12 item 51(d)) with three new kinds of event: an element of a member's connection at an instant; a frame; and a connection's death.

1. **Order.** Elements of one connection are delivered in the order the source sent them.
2. **The cursor rises.** For one member, each delivered element's cursor is past the last one delivered, across reconnects.
3. **At most once per element.** The runner does not deliver an element whose cursor is at or before the last it delivered. The guard of `Received` refuses one anyway, so the model holds this law even under a runner that breaks it; the law is there so the journal does not fill with refusals.
4. **Frames are events.** Under `Buffer.frame`, elements that arrive before a frame event are one answer, in order. On the virtual clock a frame happens only when the schedule says, so the two runners agree.
5. **The end is last.** A done answer comes after the last element and at most once; after a failure no element of that connection is delivered.
6. **A reconnect resumes from the model.** Every reconnect sends the state's id and the cursor the state holds when the reconnect starts. Its delay counts from the delivery of the failure before it.
7. **Overflow loses nothing silently.** A bounded buffer that fills either resumes from the cursor (deltas) or keeps the newest (snapshots), and the inspection stream records which.
8. **A shared source does not leak.** On a server, a source shared across sessions is run with no principal in scope, and an element reaches a viewer only after that viewer was admitted.

Laws 2 and 3 are `foldkit-remote`'s today. Its live events carry "a monotonic cursor ordered per stream: duplicates are ignored, and a gap is surfaced so the caller can resume or invalidate" (**read**, `packages/remote/src/liveEvents.ts`, its header; `LiveOutcome` is `'applied' | 'duplicate' | 'gap'` in `liveState.ts`). The rule moves into MetaKit with the rest of `foldkit-remote`'s maintained rules (decision row 154).

## Streaming a server render

**The question.** A server renders a page whose data arrives at different times. What does it send first, what does it send as each piece arrives, and how does the page apply it without the code that drew it?

### What the server does

The server runs the page's model for the length of the response. It renders the shell from the model as it is, waiting states included, so a `Loading` case shows its markup. As each answer arrives it steps the model, exactly as a browser would, and for each committed entry writes one **chunk** into the same response. Until the handoff (below) the server holds the browser root's pen: there is one writer at a time.

Nothing decides the order of chunks but the order of commits. A region low on the page whose data came first is sent first. That is out-of-order streaming in the usual sense (out of document order), and it is in journal order.

### What a chunk is

*proposed*. A chunk is a journal entry with markup beside it:

- **The entry**, as the event sourcing page defines it, as a subset: the sequence number, the root and its new revision, the writes with their values, and the transition's index into the header's table. Redaction applies: a place of `Schema.Redacted` is a marker. The command's input is not sent (the page does not re-decide).
- **The regions**: for each **hole** (a dynamic slot in the static template) or row the entry's writes reach through the **binding plan** (the mapping from expressions to holes), its new markup. A row appended to a list is one row of markup; a `Match` whose case changed (`Loading` to `Streaming`) is that case's markup. Nothing outside what the entry wrote.

In HTML a chunk is an inert `<script type="application/json">` holding the entry, and a `<template>` per region naming the hole or row it fills. The shell carries one small inline **swapper** that, for each chunk, moves each template's content to its place and appends the entry to the envelope's list. Its bytes count in gate G6 (the 20 kB Brotli script budget before first press). The entry is not parsed on arrival; it is folded into the state when the first press needs it, by applying writes, which needs no transition and no Schema (W12 item 46(g), `Machine.applyObserved`, **built**).

Why both the entry and the markup. A resumed page has loaded no view code before its first press (effects page, "Resume"). Without the markup it could not show a chunk without loading the code that draws it. Without the entry, the state it carries would fall behind the screen, and the first press would step from a state the user is not looking at. With both, the screen and the carried state move together, and the page loads nothing to show either. A page whose code for that region is already loaded (after a press) may ignore the markup and apply the entry through its **commit program** (the precomputed post-step update list); gate G34 holds the two results equal.

### The order a page applies chunks in

In sequence order, per root. Chunks arrive in one response, so transport keeps their order; the swapper checks the sequence number and refuses a chunk out of order (a defect, not a case to handle). Within a chunk, the regions are applied before the entry is recorded, so a press that comes between two chunks steps from the state the screen shows.

### With no script

Decided: **a region that only fills or appends streams with no script; a region that would be replaced more than once waits until it is complete.**

- *Fills and appends.* HTML can place later content into an earlier position with no script through declarative shadow DOM: the shell is a shadow root with a named slot per streamed region, the slot's own content is the `Loading` case (shown while nothing is assigned), and each streamed piece is a later element with that slot's name. Elements assigned to one slot show in document order, so rows append. This is how a streamed list or an AI answer's tokens arrive with script off. *Proposed and unprobed*: the behaviour of slot assignment while the parser is still streaming is the first thing G34's no-script half measures, in each engine.
- *Replaced more than once* (a snapshot stream, a count that changes): no HTML construct replaces earlier markup repeatedly. Such a region is held until its stream is done, and the response sends it complete. A stream with no end (a feed) has no complete form, so with no script the server ends it at a bound the description declares (a count or a time) and writes a link to load the page again. The build lists each region and which it is.

### What the server holds back from the first flush

A status code or a head tag must be known before the first byte. Solid makes the author mark such a source (`deferStream: true`). Here it is decided: the shell waits for every member whose answers can write a place the status or the head reads, which is a question of footprints (the answer transitions' writes against the head bindings' reads). A not-found page whose status depends on a lookup holds the flush for that lookup and no other.

### The handoff, and resume mid-stream

The response ends either when every stream it was serving is done, or at a bound (the server's time budget, or when the page is complete enough). At that point the server writes a last record: the members still running, each with its cursor. It is the envelope's existing "work to start with no press" list, and the cursor needs no field of its own because it is in each member's state, which the page holds.

The browser's runner then starts each listed member from the cursor its state holds, exactly as it would after a reconnect. Elements the browser receives over its own connection are not in the document's trust: each is an answer, checked by its element Schema (as lowered predicates) and admitted by the guard. From the handoff on the browser is the writer of its root.

A reload mid-stream is the same case with a journal or a stored root in place of the document: the state holds `Streaming { requestId, cursor }`, the demand lists the member, and the runner resumes from the cursor. If the source cannot resume (it has no cursor), it restarts under the same id and the guard refuses every element at or before the cursor until new ones come.

### Security

- **Chunks in the document** are the server's own output in the same response as the envelope, and have the envelope's trust (decision row 37: the server decoded the state before rendering, and never accepts state back from a page). What must be right is on the server: a chunk's entry is redacted as a journal entry is; a JSON entry inside a `<script>` is escaped for `</script>` and `<!--`; a region's markup is escaped as any rendered markup is.
- **Elements after the handoff** cross the network into a running page. Each is decoded by its element Schema before anything else, and an element that fails is the failure answer (law 5). The guard then admits or refuses it.
- **A posted Message** never carries a chunk or a cursor the server trusts. A cursor in a resumed request is a position to read from, checked against what the asker may read, like any query parameter.
- **A shared source** (one per key across sessions) runs with no principal, so it cannot carry one person's data to another (law 8); who may join is checked per viewer. A source declared shared whose handler reads the request anyway is the defect Solid's compiler refuses for its `broadcast`; here the handler is given an empty principal, so the read finds nothing.

## Large and unbounded streams

- **Memory.** A stream's items are a keyed list in the model, held as W12 item 42's keyed table, so an append writes one row and copies nothing. A feed with `keep: { last: n }` holds *n*. A list of 100,000 streamed rows shows through a **window** (rendering only the visible range of rows; see [the view core page](./metakit-ui-view-core-DESIGN.md)): rows outside it hold no markup.
- **A stream that should not be in the model.** A 100,000-row export to a file is not state. Its description writes to a host sink (a download) and answers only with progress (`Progress { received }`) and the end. The model holds a count.
- **An AI answer.** Its tokens are deltas of text. Held as one string, each token rewrites the whole string and the journal holds the answer *n* times. Held as a list of chunks (`items`, with a derived `text` worked out on read), each token is one appended row and one appended text node on screen. `Buffer.frame` makes a fast model's 200 tokens a second about 60 commits.
- **The journal.** Two costs, and both have an answer here.
  - *An append's event is the whole list today.* W12 item 46(g), as built, records a change of membership as the list after it, by reference: free in memory, and quadratic once encoded, since a stream of 100,000 rows would store the list 100,000 times. So an entry's encoding records a change of membership as the keys and rows added and removed, worked out against the state before; applying it gives the same state. This is W12 item 60(e), and the test is W12 item 46(g)'s: applying the encoded writes equals the step.
  - *A stream floods retention.* Development keeps the last 1,000 entries (decision row 153's defaults); one AI answer can be 1,000 entries. The retention policy gains one rule, as data: a stream's entries may be **collapsed when its state is left**, into one entry holding the final writes to the stream's places. Applying it gives the same state; the history of the individual elements is gone, which is the policy's to choose (the event sourcing page's note on compaction). The default in development is to collapse; in production nothing is journaled unless asked (decision row 153).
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
| `broadcast(fn)` | One server render or source per key, bytes serialized once, many viewers | One source per key on a server, shared when the parameters' footprint reads no principal; declared only for an opaque handler | Adopted. Gained: decided from data where Solid must ask the author and police a compiler rule; a shared source here carries entries, which are already only the writes. Lost: Solid shares a whole server-rendered component; this shares data, and each viewer's markup is its own page's |
| Compile-time capture rule | Refuses a shared render that reads per-caller data | The footprint of the description's parameters; an opaque handler runs with an empty principal | Gained: no compiler and no false refusals for data derived from the arguments, which Solid's rule refuses because it cannot tell |
| Late joiner: latest record per key, then batches | A new viewer catches up | A checkpoint of the stream's places, then entries | Equal; it is the journal |
| `liveQuery` one connection per key | Readers of one key share a connection | Members with equal description hash and parameters share one connection (refined law 1) | Adopted |
| Memo over an async iterable, `<Loading>`, `isPending`, `latest` | Async values in the reactive graph; fallback while unready; old view held during an update | `Live.states`: `Loading`, `Streaming`, `Ready`, `Failed` as typed states; a view matches each | Gained: the type makes each case handled, and a state cannot be read where it does not exist. Solid's `latest` (show the in-flight value) is `Streaming`'s `items`; holding the old view is a state that keeps its previous rows |
| `<Loading on={id}>` | Fallback again when an input changes | A transition back to `Loading` with a new id; the old member leaves the demand | Equal; here the old stream's late elements are refused by the id |
| `renderToStream` with activation scripts | Out-of-order boundaries swapped in by script | Chunks of entry plus region markup, applied in journal order by a small swapper | Gained: the page's carried state moves with the screen, so the first press steps from what is shown; no-script appends through slots. Lost, until measured: Solid's swapper and serializer are years old |
| `deferStream: true` | Hold the shell for a source that sets status or headers | Derived: hold for members whose answers write what the head or status reads | Gained: nothing to mark, nothing to forget |
| Slow viewer queues without bound (not built) | | `Buffer.bounded(n)`: resume from cursor, or keep newest | Gained |
| Hidden tabs keep connections (pause deferred) | | A state may read the host signal "page visible" (W12 item 51), so the demand drops the member while hidden | Gained, as data, with nothing added |

### What changed in this design because of it

Four things were adopted, and each is in W12 item 60's asks:

1. **Snapshots as a kind of element**, beside deltas, with the content hash of the last value as its resume position. The first draft of this page had deltas only.
2. **One connection per source in the runner**, shared by the members that want it (`liveQuery`), and law 1 reworded to say so.
3. **One source per key across sessions on a server** (`broadcast`), decided from the parameters' footprint, declared only for opaque handlers, and law 8 to keep it from leaking.
4. **The idle timeout** and the plain runner reading with `fetch` and not `EventSource`, for the reasons Solid gives.

What it did not change: the position stays in the model, not in a header; status is a state when shown and nothing when not, never a callback; sharing is decided, not declared.

### Names

- **Kept close to Solid's:** `Live` as the namespace (Solid's word for a standing answer, and `foldkit-remote/live` already uses it for the same idea); `Loading` as the waiting state's name (Solid's boundary); "snapshot" for an element that is the whole value.
- **Deliberately not Solid's:** `broadcast` is not a word here, because sharing is decided and has no call to name; `onstatus` is not, because a callback is not data. And not `Stream`: Effect's `Stream` is a pull-based effect, a different meaning, and the server runs our description *on* an Effect `Stream`; two `Stream` imports in one file would be a daily confusion.

## The smallest examples

All *proposed*; none compiles.

**A streamed list.** The `Report` machine above, and its view. What happens: the button sends `Open`; the state is `Loading` and the view shows "Loading"; the runner opens the request; each frame's rows arrive as one `Received`, the state becomes `Streaming`, and the rows append, each a new row of markup with no other row touched; a dropped connection reconnects from the cursor; `Done` moves to `Ready`. Leaving the screen (a transition to another state) aborts the request, and a row that was already on its way is refused by the id.

**A streamed AI answer** (assuming `RequestId` and `Token` are Effect Schemas, `answerUrl` is the endpoint URL, and `answer = Machine.place(Answer)`):

```ts
const Answer = Machine.make({
  states: Live.states({ params: { prompt: Schema.String }, element: Token, key: token => token.index, cursor: Live.sequence }),
  transitions: ({ state, on }) => ({
    Ask: on(Schema.Struct({ requestId: RequestId, prompt: Schema.String })).from(state.Idle, state.Ready).to(state.Loading, ({ input }) => input),
  }),
  runs: ({ state }) =>
    Live.runs(state, ({ requestId, prompt, cursor }) =>
      Http.stream({ url: answerUrl, method: 'POST', body: { prompt, after: cursor }, id: requestId, element: Token, cursor: Live.sequence }),
      { buffer: Buffer.frame },
    ),
})

const view = Ui.match(answer.state, {
  Idle: () => Ui.form(answer.send.Ask, (f, form) => Ui.row({}, f.prompt.field({ label: 'Ask' }), form.submit({ label: 'Send' }))),
  Loading: () => Ui.text('Thinking'),
  Streaming: s => Ui.row({}, Ui.each(s.state.items, token => Ui.text(token.state.text))),
  Ready: s => Ui.row({}, Ui.each(s.state.items, token => Ui.text(token.state.text))),
  Failed: s => Ui.column({}, Ui.text('The answer stopped'), Ui.action({ label: 'Continue', onPress: s.send.Retry() })),
})
```

The form lays out `prompt` only: `requestId` is filled with a fresh value when the form is sent, as `Fresh.id()` is above, so it needs no control. The whole text, for copying, is a derived member read when asked, not a stored string.

What happens: each frame appends a few text nodes; nothing already shown is redrawn. "Continue" after a failure resumes from the last token taken, under the same request id, so the model on the other side continues rather than starting a second answer (if the source supports it; if not, it restarts and the guard drops the tokens already held). The journal, in development, holds one collapsed entry per answer once it is `Ready`.

**A streamed server page.** The cart's suggestions (main design, "As it should read") as a stream of rows from the server:

1. The shell arrives at once: the cart, its total, and the suggestions' `Loading` case.
2. The first rows arrive: one chunk, holding the entry (`Received`, cursor 1, three rows written) and three row templates plus the `Streaming` case's frame. The swapper places them and records the entry.
3. More chunks, the same way, then `Done`, whose chunk holds the `Ready` case's markup.
4. If the server's budget runs out first, the last record lists the suggestions' member with its cursor, and the browser's runner continues from it after the page is idle.
5. With script off, the suggestions append through the slot; the "Loaded 12" count is a region replaced more than once, so it is held and arrives with the last chunk.

A press of `Add` on a cart row at any point steps from the state the page carries, which includes every chunk already shown.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| Element kinds, cursors, `Http.stream` and the stream forms of `Events.source` and `Socket.connect`, the buffer and idle policies | W12 items 60(a), (b), with 51 |
| The eight stream laws and the scripted world's element, frame and death events | W12 items 60(c), with 51(d) |
| `Live.states` and `Live.runs` over `Machine.states` | W12 items 60(d), with 44 and 47 |
| The chunk's entry as a subset of the journal entry; a change of membership encoded as what was added and removed; collapsing a finished stream's entries | W12 items 60(e), with 46 |
| The decider for a shareable source, from the parameters' footprint | W12 items 60(f), with 2 |
| *Behind* that says why: an earlier version, or a prefix | W12 item 60(g), amending 47(e) |
| `foldkit-remote`'s cursor, duplicate and gap rules as laws 2 and 3, for installations | W12 items 60(h), with 24 and decision row 154 |

What is not MetaKit's: the two runners, the swapper, the chunk's HTML and the handoff, which are workstream W7's (steps 2c and 6).

## What would prove it

- **G34, a streamed server render** (new). On the shopping-cart vertical slice with its suggestions streamed as 1,000 rows in about 20 chunks: the shell's first byte is sent before the first row is read; every chunk's regions are exactly the holes and rows its entry's writes reach (a counted check against the binding plan, so a chunk carrying anything else fails); after the last chunk the page's DOM equals a render of the final model with no streaming, and the state the page carries equals the server's final state; no script but the listener and the swapper is fetched before the first press, and the swapper is counted in G6; a press of `Add` between two chunks steps from the state the screen shows; with script disabled, the appended rows show through the slot in each engine pinned by decision row 152, or the build lists the region as held, and the final page equals the scripted one.
- **G35, resume mid-stream** (new). A stream of 1,000 elements handed off after 400, and generated schedules that reload or drop the connection at random points: the browser resumes from cursor 400 with no element before it requested again from a source that has a cursor (counted at the scripted server); the elements admitted are exactly the 1,000, each once; the final state and journal writes equal those of the same stream run without interruption; an element of an abandoned stream (the user left and came back) is refused by the id in every schedule; and the two runners give equal journals on the same schedules.
- **W12 item 60's own tests**, below its done-when in the plan.

## What is not known

- Whether slot assignment of declarative shadow DOM shows streamed rows as they arrive in every engine. If not, no-script streaming is "held until complete" everywhere, which is still correct.
- The swapper's size. Solid's activation script is the comparison; the budget is what G6 leaves after the listener and the first press's chunk.
- Whether `Buffer.frame` should be the default. It is right for a fast source and adds up to one frame of delay to a slow one.
- How often a real handler can be read well enough to be shared. Every framework read can; a hand-written Effect cannot, and is declared.
- Whether collapsing a stream's entries on leaving surprises a developer using time travel. The commit log shows the collapse as one entry that says what it replaced.
