# MetaKit UI: work in flight, effects, resume and history

**Status:** a design page, written 2026-12-05. It fills in sections 3, 4 and 7 of [the MetaKit UI design](./metakit-ui-DESIGN.md), which the maintainer adopted the same day, and gives the detail behind [workstream W12](./metakit/workstreams/W12.md) (MetaKit core prerequisites) items 46, 47 and 51, workstream W7 (the MetaKit UI build plan) steps 2c and 6, and verification gates G6, G7, G8, G14, G25 and G30 (listed under "What would prove it"). Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**. **Probed** was compiled for this page (`packages/metakit/.rdesign2/shapes.ts`, untracked); **proposed** does not exist.

## The problem

A page starts a charge, and before the answer comes the user reloads. Or leaves the screen. Or the server rendered the page while the charge was pending and the browser must carry on. In each case something has to know what was being waited for, what may answer it, and whether to start it again. If the waiting is a suspended function, nothing can know: a function cannot be stored, sent or read.

The main design's answer is that a wait is a named state of a machine, and what should be running is worked out from the model. This page says exactly which kinds of work can be declared that way, what a runner must guarantee, what a server hands a browser, and how the past is kept.

Terms used here, from the main design. A **root** is a part of the model with one owner (its **authority**, such as the browser, the server, or the URL). A **Message** is a typed input naming a transition and carrying its payload; an **intent** is a transition with its input expressions filled in as data. **Admission** checks a Message against the machine's current state and guard before a **commit** (one atomic state change) happens; an **installation** is an authority handing over state it already decided, applied atomically without a guard. A **description** is a piece of work written as data: what to do, with its parameters as expressions. A state **runs** a description while the machine is in it. The **demand** is the set of descriptions the current model wants running, each with its parameters evaluated. A **runner** starts what joined the demand and stops what left. The **journal** is the ordered record of every change to the model.

## The effects a page can declare

The set is closed: these seven, each a constructor that returns data (W12 item 51(a)).

| Description | Parameters, as expressions | Answers with | Runs |
|---|---|---|---|
| `Http.request` (`get`, `post`, …) | Method, URL, headers, body; a Schema for the response | One success transition or one failure transition | Once per attempt |
| `Timer.after`, `Timer.every` | A duration | One transition, once or each period | Until left |
| `Socket.connect`, `Events.source` | A URL; a Schema per message | A transition per message kind, which stay in the state; one for closed | Until left |
| `Storage.watch` | A key and a Schema, in local or session storage | A transition with the value, when another tab changes it | Until left |
| `Signal.of` | One of a fixed list the host provides: online, page visible, a media query | A transition with the new value | Until left |
| The framework's read | A query, its parameters | An installation into the server's root | Until left or answered |
| The framework's intent to a server | A Message and a retry id | An installation: the verdict and the reads the write reached | Once, retried under the same id |

Three things an application might expect in this table are not effects, and each has another home.

- **Navigation.** The URL is a root whose authority is the browser's history. The application changes it with a transition on the route's machine and the host mirrors the commit into the address bar. Back and Forward are installations. So a route is state, a link is an intent, and nothing "performs" a navigation.
- **Writing to storage.** Where a root lives between visits is that root's declaration (main design, section 9), and the stored value arrives as an installation when the page starts. Only *watching* a key is work in flight.
- **The clock and randomness.** A time or a random value is an input of a Message, recorded in the journal (decision row 25).

**A custom description** is allowed and is the extension point: a host package may define one (a clipboard read, a geolocation fix) with a parameter Schema, an answer Schema and a runner. It is named by value, never registered by string. If it brings a plain runner it costs a page what that runner weighs; if it brings only an Effect runner, Effect loads in the chunk that needs it, and the build-time compilation plan's report says so. The closed set is what the framework promises to run with no Effect, not a limit on what can be described.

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
- **Debounce is a state.** `Typing { query }` runs `Timer.after('300 millis')` answering `send.Fire`, which moves to `Searching`. Each keystroke stays in `Typing` with a new query, so the timer restarts.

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

### The plain runner

*proposed*. Its whole interface is one function per kind of description (taking a demand `Member`, a callback to `deliver` an answering `Message`, and a real or virtual `Clock`, and returning a `Stop` callback):

```ts
type Start = (member: Member, deliver: (answer: Message) => void, clock: Clock) => Stop
type Stop = () => void
```

It keeps a table from a member's identity to its `Stop` and a number that changes on each start, so a late event from an earlier start is recognised and dropped. A request is `fetch` with an `AbortController`; a timer is `setTimeout`; a socket is a `WebSocket`; a storage watch is the `storage` event. Retry is a counter and a timer. A page ships only the kinds its reachable states declare.

Known edges, each to be a schedule before it is code: an abort while a response body is being read; a retry timer firing in the same tick as a state exit; a browser slowing timers in a background tab (so a delay is "at least", on the real clock, and exact only on the virtual one); a socket that closes and is reconnected by a retry policy while messages from the old connection are still queued.

## Streams

A request that answers many times (the rows of a report, the tokens of an AI answer, a live feed) is a description of this set whose elements each arrive as an answer that stays in its state, with the end and a failure leaving it. The state holds the request's id and the stream's cursor, so a late or repeated element is refused by the guard, and a reconnect, a reload and a handoff from the server all resume from the cursor in the model. A server render streams the same way: each committed entry is sent with the markup of the places it wrote. Element kinds (deltas and snapshots), the buffer and idle policies, eight laws added to the seven above, the `Live.states` helper, streamed server rendering and its handoff, and a comparison with Solid 2.0's `live` and `broadcast` are on [the streams page](./metakit-ui-streams-DESIGN.md) (W12 item 60).

## A chain of waits

Three waits in a row are three states and their transitions, each holding what the next needs. Written by hand that is tedious, and W12 item 47 says a helper is admitted once a build shows the tedium. Its shape, assuming `OrderId`, `Reservation` and `Receipt` are Effect Schemas and `reserveUrl`/`chargeUrl` are endpoint URLs, so the question is settled before then:

*proposed*:

```ts
const Order = Flow.make({ id: OrderId })
  .wait('Reserving', ({ id }) => Http.post(reserveUrl, { body: { id }, response: Reservation }))
  .wait('Charging', ({ id, Reserving }) => Http.post(chargeUrl, { body: { id, hold: Reserving.hold }, response: Receipt }))
  .done('Paid')
```

Each `wait` names a state, says what it runs given everything gathered so far, and adds its answer to what later steps see. The result is an ordinary machine: states `Reserving`, `Charging`, `Paid` and `Failed`, with transitions between them and the id carried through. It is **defunctionalizing** (turning suspended async continuations into explicit named state records) done where the program is built: the fields each state holds are the earlier answers, which have Schemas because the responses do. Nothing reads TypeScript source, the states have the names the author gave, and the machine's diagram shows them.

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

On the first press the chunk brings the **lowered step** (the transition compiled to a plain JavaScript function), the predicates that check the Message's input, the helpers the step calls, and the assignments for the **holes** (dynamic DOM slots in the static template) that Message can change. The envelope is parsed then, and the holes of the pressed row are found then, by walking that row's markup only.

### The two bars, and how each is measured

Both are measured on the shopping-cart vertical slice's page at 1,000 rows, server-rendered, on the production build, with the browser, machine and versions pinned as decision row 152 requires.

**G6: under 20 kB of script before and for the first press.** The sum, in Brotli at its highest level, of every script the page inlines or fetches from navigation until the first press of `Add` has painted: the listener, the event plan where it is script, the chunk for `Add` and everything that chunk imports. The envelope is data and is reported beside it, not in it. Measured twice: from the build's output, with every module named and sized; and in a browser test, from the transfer sizes the page reports, so a chunk the build missed is seen.

**G7: under 200 ms of blocking.** Total blocking time: the sum, over every task longer than 50 ms, of the part beyond 50 ms, from navigation start until the paint that follows the first press. The press is sent 100 ms after first paint. The CPU is slowed fourfold through the browser's own throttle. The figure is the median of ten runs, and the ten are published. Reported beside it: the time from the press to its paint.

The first attempt on Foldkit (this project's earlier UI framework) recorded 54.6 kB and 1.4 to 1.5 s. Where its method is recorded it is reused, so the two numbers compare; workstream W7 step 3 pins it.

What the lowered steps already say about G6 (**measured**, W12 item 13, Brotli): the cart's step is 1,713 bytes and the keyed cart's 3,818. The view's part does not exist, so the bar is unmet and unrefuted.

## History

**Revised the same day** by [the event sourcing page](./metakit-ui-event-sourcing-DESIGN.md), which answers the maintainer's question of whether recording transitions gives event sourcing. It keeps the three entries below and changes two things. An admitted *stepped* entry also records what the step wrote, with values, and what it emitted; those are the truth, and state is rebuilt by applying them, with the command kept as the cause. And redaction is then of written places: a redacted input never stops a replay, so the two-case rule under "Redaction" below is superseded. That page also covers changes of Schema, sync as commands one way and events the other, and how Alchemy fits (detailed on that page).

### What an entry is

One of three (**probed** as a Schema; W12 item 46(a)):

- **Stepped.** A sequence number; the root and its revision; the transition, as an index into the header's table of definition hashes; the input; the outcome (admitted, or refused with the reason); the origin (the user, an answer from a named piece of work with its attempt, or an authority); and the instant, as a recorded input.
- **Installed.** The root, its new revision, what was installed and by which authority.
- **Checkpoint.** A whole state, encoded through its Schema.

A **header** opens every journal: the format's version, the build's plan hash, the table of definition hashes with the names people read, and the places that were redacted. Hashes are written once in the table and an entry holds a small number, so a journal of 1,000 presses holds each definition's hash once.

### Replaying

Replaying from a checkpoint steps each entry through the reference and compares the outcome with the one recorded. A difference stops the replay and names the entry: it means the code is not the code that recorded it. No effect is started, because every answer is itself an entry.

An entry whose hash is not in the code replaying it is refused by name. W12 item 11's migration is how an old entry is carried forward on purpose.

### Checkpoints and what is kept

A retention policy is data: how many entries (the last *n*, or all), how often a checkpoint is written, and whether refused entries are kept. In memory a checkpoint costs almost nothing to take, since versions share structure, and costs what it pins to hold. On disk it is the encoded state.

The defaults proposed: in development, the last 1,000 entries with a checkpoint every 100, in memory. In production, nothing unless the application asks (decision row 153, decided 2026-12-05 by the maintainer, as it is a decision about users' data).

### Redaction

A field is secret when its Schema says so. Effect already has the type: a field of `Schema.Redacted` is secret by construction, and the journal uses that and adds no annotation of its own. A secret field is replaced by a marker before an entry is written, in an input and in an installed value, and its place is listed in the header.

A replay meets a redacted input in one of two ways, and the transition's footprint says which (**proposed**; W12 item 46(d)):

- **The secret is read only by the guard**, or only passed to a description. The outcome was recorded, and no write depends on the missing value. The replay takes the recorded outcome and carries on.
- **A write reads the secret.** The state after cannot be rebuilt. The replay stops at that entry and names the field, or continues from the next checkpoint.

So a login form's password does not break the replay of a session, and a note field marked secret does.

### Time travel

A cursor into the journal. Looking at an earlier version is a replay from the nearest checkpoint before it, shown through a mount that is read-only: its controls send nothing and its demand starts nothing. Looking never changes the world. Carrying on from an earlier version is a branch (main design, section 3): a checkpoint and a list of its own.

### Replaying a production journal

The header and entries, redacted as above, are exported as a file. A developer loads it against the build the header names. The replay runs with no effect, the tools of [the devtools page](./metakit-ui-devtools-DESIGN.md) walk it, and every instant and random value is the recorded one. Against a different build, entries are refused by name where a definition changed, which is the report a developer wants: "this session used `Settled`, which you have since edited".

## What MetaKit must provide

| Need | W12 item |
|---|---|
| `runs`, `answers`, the id rule, `Machine.demand`, the status type | W12 item 47 |
| The seven descriptions, the policies, the seven laws, the scripted world and its generated schedules | W12 item 51 |
| The entry, header and retention Schemas; replay with its law; redaction by `Schema.Redacted`; replay by recorded outcome | W12 item 46 |
| The reachable slice the envelope carries | W12 item 14 |
| An installation as the second way in | W12 item 52(b), (c) |
| Streams: element kinds, cursors, the stream laws, `Live.states`, the streamed chunk's entry | W12 item 60 |

## What would prove it

- **G25, work is a state.** Leaving stops the work; a late answer is refused; a reloaded page runs it again under the same id.
- **G30, no Effect on the page.** The two runners give equal journals on generated schedules, including an exit and an answer at one instant in both orders, a failure followed by an exit during the backoff, and a response that fails its Schema. A runner that delivers after exit, retries once too often, starts in another order, or retries under a new id each fails by name. The modules on the emitted cart's path to its first press name none of `effect`.
- **G6 and G7**, as above.
- **G8, the resume law.** For every reachable Message, stepping from the envelope's slice gives what stepping from the whole model gives.
- **G14, replay.** Every prefix of generated Message sequences replays to the stepped version with zero effects started. A journal recorded on one build is refused by name on a build with one transition changed. A field of `Schema.Redacted` appears in no byte of a stored journal, and a session with a redacted password replays to its end.

## What is not known

- The plain runner's size. The budget is the bytes left under 20 kB after the step and the view, and nothing has been written.
- Whether two implementations of retry and stop can be held equal at every edge by schedules alone. The laws make a defect a failed test once someone thinks of the schedule.
- How large an envelope is for a page of 1,000 rows. It is data and outside G6, and it is still bytes on the wire. If the server-rendered rows repeat what the markup already says, the slice should send keys and the fields that reachable transitions read, and nothing else.
- Whether a flow helper is wanted at all. No example in the repository has yet been written as states.
