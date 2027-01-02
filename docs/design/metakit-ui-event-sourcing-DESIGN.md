# MetaKit and MetaKit UI: event sourcing

**Status:** a design page, written 2026-12-05, revised 2026-12-06 after the first design review ([`design-review-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-metakit-ui-2026-12-06.md); log [`design-revision-2026-12-06.md`](./metakit/probes/design-revision-2026-12-06.md)), revised 2026-12-06 after the second design review ([`design-review-2-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-2-metakit-ui-2026-12-06.md); log [`design-revision-2-2026-12-06.md`](./metakit/probes/design-revision-2-2026-12-06.md)), and **revised 2026-12-07 after the third design review** ([`design-review-3-metakit-ui-2026-12-06.md`](./metakit/probes/design-review-3-metakit-ui-2026-12-06.md); log [`design-revision-3-2026-12-07.md`](./metakit/probes/design-revision-3-2026-12-07.md)). Changes in the third revision (decision row 192): specified `Journal.verify` concrete instance-place redaction tracking (including `Machine.each` row keys, state-exit/parent-replacement clearing, and conservative wildcard/list intersection, row 192); and refreshed built status for Row 175's explicit `delete`/`keyed-field-delete` markers, `HoldPlan`-projected `observedPlanOf`, and plan-following `loweredObserved` (`50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`). It is the single canonical specification of the journal, event sourcing, redaction, and replay for [the MetaKit UI design](./metakit-ui-DESIGN.md) section 3 and [the effects page](./metakit-ui-effects-DESIGN.md) ("History"), and gives the detail behind [workstream W12](./metakit/workstreams/W12.md) item 46 and gate G14. Numbered *decision rows* refer to the project's decision register. Nothing on this page is built unless it says **built**; **probed** was compiled for this page (`packages/metakit/.rdesign2/shapes.ts`, untracked).

## The short answer

Yes, with one decision to make and four things that do not pop out.

**Event sourcing** is keeping, as the truth, the ordered list of things that happened, and working the current state out from it. The usual cost is that someone must write the events, the code that applies each, and the code that decides which to produce. Here a transition already is all three: it decides (its guard), it says what changes (its writes) and it is data. A step already reports what it wrote. So recording each committed step is an event log, and nothing new has to be authored.

The decision is *what* to record: what was asked, or what happened. The four things that do not pop out are effects, changes of Schema, privacy, and consistency across more than one owner.

## What falls out, in event sourcing's own words

| Event sourcing's term | Here | State |
|---|---|---|
| Command | A Message: a transition's name and input | **Built** (`Machine.messages`) |
| Decision | The transition's guard and writes, run by the step | **Built** |
| Event | The committed step: what it wrote, and the records it emitted | A step reports its writes without their values (`Machine.stepObserved`); the entry is proposed |
| Aggregate | A root: one owner, one sequence, one revision | Proposed (W12 item 52(c)) |
| Expected version | The root's revision an entry was decided against | Proposed |
| Stream | One root's entries | Proposed |
| Projection, read model | A derived member, kept from each commit's change | Sums and counts **built**; the rest W12 items 1 and 24 |
| Snapshot | A checkpoint | Proposed |
| Replay | Folding entries from a checkpoint | Proposed |
| Process manager, saga | A machine whose states wait on other roots' emitted records | Proposed (W12 items 45, 47) |
| Time travel, "as of" | Folding to an earlier position | Proposed |
| Optimistic update | Commands not yet decided by their authority, folded over the last decided state | `foldkit-remote` and `foldkit-sync` (existing repository packages) do this by hand today |
| Sync | Commands go to the authority; events come back | `foldkit-sync` does this for its documents today |

An earlier summary had all of this, and it is right. Two corrections of detail. An emitted record is not the only event: the writes are the event, and an emitted record is the part of it the author named for other machines to hear. And a pending entry is a command, not an event, which matters for the decision below.

## The decision: record what was asked, and what happened

Two things can be written down for one step.

- **The command**: the transition, by the **content hash** (a hash computed from its definition data tree) of its definition, and its input. Replaying it means running the transition again. This is what W12 item 46 and the effects page first specified.
- **The event**: the places the step wrote with the value each now holds, and the records it emitted. Replaying it means putting those values there. No code is run.

They fail differently. A log of commands is only readable by the exact code that wrote it. Content hashes make that checkable, and old definitions can be kept and found by hash, but the store then depends on keeping every old definition for as long as the log lives. A log of events is readable by anything that knows the Schema, and has lost why each change was made.

**Decided: a committed entry holds both, and playback is two distinct operations (decision row 167).**

- **`Journal.replay(journal, upTo?)` — the event is the truth.** State is the nearest checkpoint with every subsequent entry's writes applied in order, under the segment's Schema, with **no transition code loaded**. A store, a replica, time travel, and a later build read events directly.
- **`Journal.verify(journal, machine)` — the command is the cause.** Re-steps each recorded command against `machine` by executable definition hash and structural placement route (placement path + enclosing `Machine.each` keys, row 179) and compares outcome, writes, and emitted records with the recorded event. Any entry whose hash is absent or whose result differs is refused by name; entries whose input was redacted **or** whose read footprint intersects any currently active redacted state place — tracked at the concrete instance place including `Machine.each` row keys (e.g. `users[id = 'u1'].apiKey`), cleared on direct non-redacted overwrite, enclosing state exit, or parent-struct replacement/row removal, and intersected conservatively with wildcard/list reads (e.g. `Arr.any(state.users, ...)`) — are reported as `skipped-redacted` (rows 184, 192). This is the determinism and build-compatibility check (e.g. loading a production journal onto a modified build to pinpoint which transition changed).
- A **branch** (a local speculative timeline of pending commands over a checkpoint) re-decides its pending commands against the base state using ordinary transitions.

Three reasons for both and not one.

1. **The writes are nearly free.** The step already works them out and reports their places. An entry for a press that writes one field of one row holds one place and one value.
2. **Each alone leaves a hole the other fills.** Commands alone tie stored data to code. Events alone cannot be re-decided, so an optimistic update or a branch could not be rebased, and a refusal has no event at all.
3. **It gives sync its shape with no further rule.** A pending entry is a command only: nothing has happened yet, because its authority has not decided. The authority decides it and answers with the event. So commands travel toward an authority and events travel away from it, and a replica that receives an event applies writes and runs no guard. This is what "an **intent** (a transition with its input expressions filled in as data) to a server is answered by an **installation**" (main design, section 7) already said; an installation is an event that arrived from elsewhere.

**Header and entries.** A **header** opens every journal segment: format version, build plan hash, table of definition hashes with human-readable names (so a 1,000-entry journal writes each hash once), and redacted places. Three entry kinds (**probed** as Effect Schemas):

| Entry | Is, in event sourcing's terms | Holds |
|---|---|---|
| Stepped, admitted | A command and the event it caused | Sequence, root, revision, definition index, structural route (placement path + enclosing `Machine.each` keys, row 179), input, origin, instant; writes with values (explicit delete marker, row 175); emitted records |
| Stepped, refused | A command that caused nothing | Sequence, root, revision, definition index, structural route (placement path + enclosing `Machine.each` keys, row 179), input, reason. Kept or dropped by the retention policy; never needed to rebuild state |
| Installed | An event decided elsewhere | Sequence, root, new revision, writes with values, authority |
| Checkpoint | A snapshot | Sequence, root, revision, whole state encoded through its Schema |

What a wide transition costs is the one real price: a step that replaces a list of 10,000 rows records 10,000 rows (membership changes encode added/removed keys and rows, W12 item 60(e)).

**Schema-valid redaction (decision row 168, amending row 153).** A field is secret when its Schema is Effect's `Schema.Redacted(T)`. Before an entry is written, any secret value in an input or written place is replaced by `{ _tag: 'Redacted' }` so no secret byte ever enters the journal:

- **In transition inputs:** `Schema.Redacted(T)` needs no wrapper. Because `Journal.replay` applies recorded writes and never reads inputs, a redacted input (such as a login password) never stops replay. `Journal.verify` marks such entries `skipped-redacted`.
- **In a journaled root's state Schema:** any secret field must allow absence (`Schema.Option(Schema.Redacted(T))`, or `Schema.NullOr` / `Schema.optionalKey`). A required `Schema.Redacted(T)` field in a journaled state is **refused at definition time** (`App.make` / `Journal.attach`). On `Journal.replay`, a redacted written place installs `Option.none()` (matching `absenceOf`), so every rebuilt state passes `Schema.is` and keeps downstream guards, derived members, checkpoints, and views sound. On `Journal.verify`, the verifier tracks active redacted state at the concrete instance place (including `Machine.each` row keys, clearing on direct non-redacted overwrite, enclosing state exit, or parent-struct replacement/row removal, and intersecting conservatively with wildcard/list reads) and marks any subsequent entry whose read footprint intersects one as `skipped-redacted` (preventing false build-mismatch reports, rows 184, 192).

## The four things that do not pop out

### Effects

An effect cannot be replayed and must not be. Three rules, all already in the design, are what event sourcing practice arrives at too.

- **A result enters as a fact.** An answer to work in flight is a Message that is stepped and recorded; rows from a server are an installation. Either way the log holds what came back, so a replay reads it and starts nothing.
- **What should be running is derived, not recorded.** The **demand** (the derived set of effects currently wanted running for the state) is worked out from the state, so a rebuilt state knows what to restart with no log of "started" events.
- **Restarted work carries an id** the other side deduplicates on (main design, section 4).

The clock and randomness are inputs of a command and so are in the log (decision row 25).

### Changes of Schema

This is where event-sourced systems hurt most, and the two halves of an entry need different treatment.

- **Old events.** A write to a place the new Schema renamed or reshaped must still be readable. The way that keeps cost bounded is a **new segment at a migration**: take a checkpoint under the old Schema, migrate that one state to the new Schema, and start a new segment whose header names the new build. Old segments are kept as they are, readable with their own Schema, and are never rewritten. A reader that needs state crosses the migration once, at the checkpoint, and not once per event.
- **Old commands.** A pending command written under an older version (an offline device's queue) is **upcast**: turned into the current version's Message before it is decided. `foldkit-sync` does this today (**built**, `packages/sync/src/migrations.ts`, read for this page with its tests' names): a document's Message history is a list of Schemas, each with a function from the version before, applied wherever an old operation is read.

One correction to that earlier summary: `foldkit-sync`'s upcast is an ordinary function that promises to be pure, not a transition. What this design should add is the upcast and the state migration **as data** where they can be: an expression from the old Schema's value to the new one's (W12 item 11). Then purity is by construction, the prover can show a migration keeps an invariant, and a migration has a content hash like any definition. A migration that cannot be written as an expression is **opaque** (an ordinary function the analyser cannot inspect or prove) and is reported as such.

A change that only adds an optional field needs neither: old events never wrote the field, and old commands lack an input the new Schema does not require.

### Privacy and retention

An event log is meant never to change, and a person may have the right to be forgotten. Three things keep those apart: a secret place is replaced before an entry is written (`Schema.Redacted`, with `Schema.Option(Schema.Redacted(T))` required on journaled state fields per row 168); a production page records nothing unless the application turns it on (decision row 153, decided; development defaults to the last 1,000 entries in memory with a checkpoint every 100); and retention is a declared policy (`maxEntries`, `checkpointEvery`, `keepRefused`, `collapseStreamsOnExit`, and `compactEvery` for periodic compaction of unbounded live feeds that never leave `Streaming`). Deleting one person's data from a kept log (by encrypting their fields under a key that can be destroyed, as event-sourced systems commonly do) is not designed here.

### More than one owner

An entry is atomic within one root. Two roots (the browser's and the server's, or two documents) have two sequences and no order between them. What crosses is an emitted record, delivered at least once with an id, and a machine that waits for it: a state per step of the process, which is section 4's model of work in flight and is what event sourcing calls a saga. There is one writer per root, so a root's revision is the expected version, and a command decided against a stale revision is refused or re-decided, never merged silently. Decision row 39 says which pairs may be applied in either order without asking.

## What practice has learned, and what the design must respect

Named sources are cited for the idea each is known for. None was re-read for this page.

- **An event is a fact, named in the past tense, and is never edited** (Greg Young's writing on CQRS and event sourcing; Martin Fowler, "Event Sourcing", 2005). A mistake is corrected by a later event. *Here:* an entry is never rewritten. Names need care: a transition is named as a command (`Add`, `Pay`), and that is right, because it is one. The names that should be in the past tense are the ones the author gives to facts: emitted records (`OrderPaid`) and transitions that answer the world (`Settled`, `Refused`, which already are). The design should say so in its guidance and not invent a past-tense name per transition.
- **External calls are switched off during replay** (Fowler, the same article). *Here:* by construction, since a replay applies writes and the demand is derived.
- **Versioning is the long-term cost** (Young, *Versioning in an Event Sourced System*). *Here:* segments and upcasts, above. The design must not claim content hashes solve this. They detect a mismatch; they do not migrate anything.
- **A stream per aggregate, appended with an expected version** (EventStoreDB). *Here:* a root's entries and its revision.
- **Replay cost grows without snapshots** (every one of these). *Here:* checkpoints, and a fold of writes is cheaper than re-deciding because no guard runs. Kept derived values are rebuilt at a checkpoint, not per entry.
- **The database as a value, and "as of"** (Datomic). A Datomic fact is an entity, an attribute, a value and the transaction that asserted it. *Here:* a recorded write is a place, a value and the entry that made it: the same shape, which is why "the model as of entry *n*" is a fold and versions share structure.
- **Order is only total within a partition; a log can be compacted to the last value per key** (Kafka). *Here:* order is total within a root and nowhere else. Compaction is a checkpoint by another name, and it gives up history, so it is the retention policy's to choose.

## What is new, against W12 items 46, 47 and 52

Already held: an entry by definition hash with its input and outcome; replay that starts no effect; checkpoints, retention, redaction; the visible model as a base and pending intents (W12 item 46); answers as Messages (W12 item 47); an installation and roots (W12 item 52).

New on this page:

1. An admitted entry records its **writes with their values and its emitted records**, and those are the truth; the command is kept as the cause. W12 item 46(a) recorded the command only.
2. **Replay applies writes.** Re-running the command is a check of determinism. W12 item 46(b) had re-running as the replay.
3. **Commands go toward an authority and events come from it**, which makes a pending entry a command and an installation an event.
4. **A migration starts a new segment at a checkpoint**; old segments are never rewritten; pending commands are upcast as `foldkit-sync` does; both are data where they can be.
5. **Redaction is of written places**, and a redacted input never stops a replay.
6. `Machine.stepObserved` reports the value at each written place (**built** 2026-12-06, W12 item 46(g)), and explicit `delete`/`keyed-field-delete` markers, `HoldPlan`-projected `observedPlanOf` (`Option`, `Set`, `Array`-nested keyed lists, scalar and structured `Keyed`), and plan-following zero-Effect `@doeixd/metakit/lowered/observed` are now **built** (`50347ba6b`, `589599fbe`, `f2d95b1ef`, `85e3a57f8`). `Compile` must still gain wire security in `Compile.machine`/`Compile.machineClient` (row 188), keyed/valued write-delta emission, and structured-key list construction (`keyedStructured`; `Sets.of` and `Option`-keyed list writes currently stay `Unlowerable` in `compileScope.ts:544, 551`) before Cut B (W12 item 13).

## Who provides what

**MetaKit provides the parts, as a library**, and does not become a framework for event sourcing (the MetaKit plan's §1 keeps MetaKit free of side effects; decision row 137, recording the review of issue `#739`): the entry, header and segment Schemas; the fold of writes; the determinism check; upcasts and migrations as data; kept derived values as projections. It runs no store and no effect. A store is a host's, behind an Effect service.

**MetaKit UI uses one journal for five things** that are usually five mechanisms: optimistic updates (pending commands), sync (commands up, events down), resume (a checkpoint and a position), time travel and the devtools' commit log, and replaying a user's session. The browser's root and the server's root each have their own sequence in the same format.

## How this fits with Alchemy

Alchemy's Domain is event sourcing with durable execution: it hosts an event store and aggregates, and runs handlers that decide. The fit, in one sentence each: this journal's entries can be stored in its event store, one stream per root; a MetaKit transition can stand where a Domain handler does, and is then provable and lowerable where a handler is a function; and Alchemy, not MetaKit, hosts the log and keeps aggregates alive. That design is [`metakit-alchemy-DESIGN.md`](./metakit-alchemy-DESIGN.md): one transition lowers to one Domain command, each event carries the values the step wrote so Domain's `evolve` needs no author code, and the transition's hash rides in an event field. This page says nothing more about Alchemy, and nothing here was checked against Alchemy's documentation or source.

## What would prove it

Added to W12 item 46's done-when, and to verification gate G14 (replay, on [the effects page](./metakit-ui-effects-DESIGN.md)):

- On generated Message sequences over the cart, the state rebuilt by `Journal.replay` (applying recorded writes) equals the stepped state at every prefix, with no transition loaded, and passes `Schema.is` even when redacted written places are present (row 168).
- `Journal.verify` passes when re-running each recorded command along its structural placement route on the same build (including identically placed sibling children and `Machine.each` rows, row 179); with one transition changed, it refuses by name on the first entry that differs (row 167); entries with redacted inputs or read footprints intersecting active redacted state places are reported as `skipped-redacted` (row 184).
- A pending entry holds no writes, and an entry received from an authority is applied with no guard run (a counted observation).
- A journal crossed by one migration rebuilds the current state from the old segment's checkpoint, the migration and the new segment; the old segment's bytes are unchanged.
- A place whose Schema is `Schema.Redacted` appears in no byte of a stored entry, as an input or as a written value; a required `Schema.Redacted` field in a journaled state is refused at definition time; and a session with a redacted password replays to its end.

## What is not known

- The size of events for real transitions. One field of one row is small; nobody has measured `domains-plus`'s (the repository's full-size sample application) Messages.
- Whether a state migration can usually be written as an expression, or is usually opaque.
- How a kept derived value's index is rebuilt across a migration: from the migrated checkpoint, presumably, at the cost of one full pass.
- Whether a server and a browser sharing one format also share one retention policy. Probably not.
