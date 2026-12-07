# MetaKit UI: devtools

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision rows 188, 192): updated `Transition.explain` Schema-guided `Schema.Redacted` scrubbing and `Transition.refusal` strict zero-oracle filtering to **built** (`604e5ceb4`, `5d7930789`) and noted concrete instance-place `Journal.verify` redaction tracking (row 192). It turns section 10 of [the MetaKit UI design](./metakit-ui-DESIGN.md) into a data model and a first three tools, giving the detail behind workstream W7 step 5, [workstream W12](./metakit/workstreams/W12.md) item 50, and verification gate G29. Nothing on this page is built unless it says **built**. **Probed** was compiled for this page (`packages/metakit/.rdesign2/shapes.ts`, untracked); **designed** / **proposed** does not exist.

## The problem

A button is disabled and you want to know why. A total changed and you want to know what changed it and whether the page did more work than it needed. A user reports a bug and you want to see their session. In most frameworks each of these is answered by reading code or adding a log line, because the reasons are inside functions.

In MetaKit UI the reasons are data: a guard is an expression, an update is a transition with a **footprint** (the static set of state paths it reads or writes), a wait is a named state. So one tool, written once, can answer for every application. This page says what data the tools read, how it reaches them, and which three to build first.

Terms used here, from the main design. A **Message** is a typed input naming a transition and carrying its payload; a **placement** is a machine's `state`/`send` handle inside the model. A **derived member** is a formula declared over stored fields, and its **change plan** says whether a transition leaves it *unaffected*, provably *preserved*, updated by *delta*, or *recomputed*. A **hole** is a dynamic slot in a view's static template; the **binding plan** maps holes to expressions and the **event plan** maps controls to Messages. The **demand** is the derived set of active effect **descriptions** (work written as data); a **runner** steps transitions and reconciles the demand, recording commits in the **journal**. A **view-local root** is a machine owned by a mounted view rather than the application model, and an **opaque term** is an ordinary TypeScript or Effect function the analyser cannot look inside.

## Two kinds of data

A tool reads a **static model**, which is the same for every run of a build, and an **event stream**, which is what one run did.

### The static model

It is the compilation **plan** (main design, section 6), which is already data with a **content hash** (a hash computed from its definition trees). A tool loads it once. What it holds, and what it lets a tool draw before anything has run:

| In the plan | Lets a tool show |
|---|---|
| The tree of machines: each placement, its named states and edges | The application's shape, as a tree of diagrams |
| Each transition: its guard and writes as terms, its footprint, its content hash | What a Message can read and change |
| Each derived member: its definition, where its value is held and why | The graph from fields to derived values |
| Each pair's change plan with its evidence | "This transition can never change that value", with the reason |
| The binding plan and the event plan | Which hole shows which expression; which control sends which Message |
| The descriptions each state runs, and what may answer each | What can be in flight, and what happens next from each wait |
| The report: each opaque term and what it cost | What the tools cannot see into, said plainly |

### The event stream

One versioned stream of events, each a plain value with a Schema (**probed**). The runner writes it through a service, as `Interpreter.withObserver` does for evaluation today (**built**), so a page with no tool attached builds none of it.

| Event | Holds | Written when |
|---|---|---|
| Planned | The plan's hash | The page starts |
| Committed | The root; the journal entry it belongs to; the places that changed; for each affected derived member, its plan and whether its value changed; how many holes were written | Each commit |
| Refused | The journal entry; the explanation | A Message is refused |
| Demand changed | The members that joined and the members that left | A commit changes what should be running |
| Work | The member, the attempt, and one of: started, answered, failed, retrying, stopped, dropped | A runner acts |
| Local root | The root, its machine, and mounted or unmounted | A view-local root begins or ends |
| Binding refused | The hole, the expression hash, and the `Refusal` (row 173) | A binding expression refuses at render/patch time |
| Storage write failed | The `Root.storage` key and the failure reason (row 173) | Browser storage refuses persistence (e.g. quota exceeded) |

Three properties of the stream.

- **It names things by placement-qualified hash and place, never by a copy (row 179).** An event says "placed arm `(['Open', 'left'], a41f…)` committed" or "member `b92c…` changed"; the tool looks the arm or member up in the plan. So the stream is small, two placements of one child stay distinct, and a tool that has the plan can show everything.
- **It refers to the journal and does not repeat it.** A commit event points at its journal entry ([history](./metakit-ui-effects-DESIGN.md)). Inputs live in one place, and are redacted in one place.
- **It carries what the journal leaves out.** An answer dropped because its work had been stopped never reached the model, so it is not in the journal. It is a `Work` event with `dropped`, because "my answer vanished" is a question a developer asks.

### The explanation (decision rows 164, 180, 188)

The value a `Refused` event carries, and the one a tool asks for to say why a control is disabled, is W12 item 50(a)'s **`Transition.explain`** (**built**, `f9b87be50`; Schema-guided `Schema.Redacted` scrubbing to `{ _tag: 'Redacted' }` **built** in `604e5ceb4`, `5d7930789`): a verdict, and the smallest parts of the guard that decide it, each with the sub-expression (subterm), the value it has, and every place it read with the value held there (with any `Redacted` instance or value at a `Schema.Redacted` path scrubbed to `{ _tag: 'Redacted' }`). For `Add` on a row at its stock, that is the part `qty < stock`, the value false, and the two readings `qty = 2` and `stock = 2` on the row with key `b`.

**Devtools only — never sent over HTTP.** `Transition.explain` exposes internal state places and runtime values. Over HTTP and in client forms, MetaKit UI exclusively uses **`Transition.refusal` (`PublicRefusal`, strict zero-oracle built in `604e5ceb4`, `5d7930789`)**, which emits unlabeled `InputIssue`s only for pure input-only conjuncts and projects mixed `input + state/supplied` conjuncts onto `labels`/`fields` only when explicitly labeled via `Transition.label(...)` — never exposing state places, `supplied` places, runtime values, or unlabeled state-oracles ([view core](./metakit-ui-view-core-DESIGN.md), "Forms").

## How the data reaches a tool

Three steps, each a boundary a production page stops at.

1. **The service.** `Inspect` is an Effect service the **prepared** (in-process closures) and **interpreted** (reference evaluator) runners write to. A Layer provides a recorder, or nothing. An **emitted** production page (ahead-of-time compiled modules) is linked with no recorder and holds no call to one; the bundle-size budget fixtures check that by naming modules.
2. **The recorder.** A ring buffer of the last few thousand events, in the page. Before any event enters the buffer, a redaction pass scrubs every `Schema.Redacted` value (decision row 173).
3. **The bridge (hardened, decision row 173).** The scrubbed buffer and the plan, sent as JSON over `postMessage` or a socket. The Schemas above are the protocol, with a version, so a tool in another window, a browser extension or an editor reads the same thing. Every `postMessage` call passes an explicit `targetOrigin` (never `'*'`), and every receiver checks `event.origin` against an explicit allowlist (same origin or configured devtools origin) and validates `event.source` before reading a message.

The tools are an entry of their own (`@doeixd/metakit-ui/devtools`, proposed) and are themselves a MetaKit UI application: a machine whose model is the plan and the buffer, with views over it. That is not decoration. It is the second application the framework runs, written by the people who can fix what it shows to be awkward.

## The first three tools

Section 10 of the main design lists eleven. Three are built first, on the shopping-cart vertical slice, and gate G29 is that all three work with no line written for the cart. They are chosen so that each depends on a different part of the data: the definitions, the journal with the plan, and the model with the demand. If all three work, the data model is whole.

### 1. Why

Point at a control, or pick a refused Message from the log.

- For a control: the Message it sends, the verdict (enabled, disabled, or not decided because an input is still missing), and for a disabled one the parts of the guard that are false, each with the values it read: *`Add` is disabled on row `b`: `qty < stock` is false; `qty` is 2, `stock` is 2.*
- For a refused Message: which of the five refusals it was (bad input, a false guard, a guard that could not be evaluated, a write that cannot be made, an unknown Message), and the same parts.
- For a control in a state it cannot be sent from: *`Settled` cannot be sent from `Idle`; it leaves `Paying`.*

Reads: the event plan (the control's intent), the model, and the explanation. **Built** underneath it: `Refused.why`; `Machine.affordances`, which since `bc9fc0d84` answers *disabled* (ruled out by the current state alone) where it used to answer *pending* (needs input to decide); and the explanation.

### 2. The commit log, with time travel

A list of commits, newest first. Each shows the Message and its origin (a press, an answer to named work, or an **installation** — state handed over by an external authority without a guard), the places that changed, and one line per derived member the transition could reach: *unaffected*, *preserved*, *delta* or *recompute*, with the evidence and whether the value changed. A member that recomputed where a delta was hoped for is marked, with the reason from the plan's report.

Selecting a commit moves a cursor. The page is shown at that version through a read-only mount: nothing can be sent and nothing is started. Stepping forward and back uses `Journal.replay` from the nearest checkpoint (applying recorded writes with no transitions loaded, decision row 167); loading a production journal against a modified build also runs `Journal.verify` (re-stepping along each entry's structural placement route and skipping entries with redacted inputs or reads touching active redacted concrete instance places, rows 179, 184, 192) to flag any entry whose transition hash or outcome changed.

Reads: the journal, the `Committed` events, the plan's change plans. This is the tool that shows the speed claim working or failing on a real page, one commit at a time, and it is where a developer sees a fold reading every row.

### 3. The state tree

The tree of machines, each with its current named state lit and its fields shown. View-local roots hang under the view that mounted them, marked as local. Beside each state that runs something: what is running, on which attempt, and what may answer it.

Selecting a machine shows its diagram, with the edges that can be taken now distinguished from the ones whose guard is false, each explained by tool 1.

Reads: the plan's tree, the model, the `Demand changed`, `Work` and `Local root` events. **Built** underneath it: `Machine.diagram`, `reachability` and `phaseTable` (`packages/metakit/src/machinePhaseGraph.ts`) already work through nested placements, and will update to follow hierarchical placement-qualified routing (decision rows 163, 179).

### What comes after, and why later

- **An agent driving the application**, and the **semantic tree** (role, name, state and intent tree) it reads: needs the **headless host's** (in-memory test/agent host's) tree, which cut B (the second cut of the cart vertical slice in workstream W7) builds.
- **Replaying a production journal**: needs the export and the redaction of W12 item 46; the commit log is its screen.
- **The prover's verdicts in the editor**: an editor integration, workstream W9.
- **A diff of two builds by meaning**, and **what this page ships and why**: both are views over two plans or one plan's report, and need no event stream. They fit a command-line tool before a panel.

## What MetaKit must provide

| Need | W12 item |
|---|---|
| The explanation by part, with readings | W12 item 50(a), built |
| An opaque term's declared footprint tested by observation | W12 item 50(c) |
| The inspection events, as Schemas, through a service | W12 item 50(d) |
| A machine's diagram, reachability and state table through placements | W12 items 50(e), 44 (**built** in `machinePhaseGraph.ts`; update for hierarchical routing per row 163) |
| The journal the log reads | W12 item 46 |
| The demand and its members | W12 item 47 |
| Change plans with evidence | W12 item 21 |

## What would prove it

**Gate G29, the tools need no code.** On the cart vertical slice, with the tools attached and nothing written for the cart:

- Tool 1 says why `Add` is disabled on row `b`, naming the part and the two values, and why `Settled` for order `o-1` was refused while the checkout waits on `o-2`.
- Tool 2 lists a press of `Add` on row `a` with the quantity and the two totals changed and every other member unaffected, and a transfer with the total *preserved*; moving the cursor back shows the earlier quantities and starts no request.
- Tool 3 shows the cart `Open`, the checkout `Paying` with its charge on its first attempt, and an open menu as a local root that disappears when the menu's row is removed.
- The same three, attached to the counter, work with no change.
- The emitted cart's modules name none of the tools' or the recorder's.

## What is not known

- How large the stream is on a busy page. A commit event for a press is small; a page that commits on every socket message could fill the buffer in seconds. The buffer's size and what is dropped first are to be set by trying it.
- Whether the tools should also ship as a browser extension. The bridge makes one possible; nothing here needs it.
- Whether a read-only mount of an old version is cheap enough to scrub through, or needs the **kept values** (incrementally cached derived values) of each checkpoint rebuilt first.
