# The journal's head is what its log replays to

**Status (2026-12-21).** Proposed as [row 301](./metakit/decisions/301.md) for `#928`; not built. It waits for an adversarial review by the other model family (row 298), which could not run on the day it was written. Until a review adopts it, [item 75 §1.6](./metakit-construction-DESIGN.md) stands as written.

## The problem

A journal is a list of segments. A segment holds a start state and the entries recorded since, and replaying it (applying each entry's stored writes to the start) gives the state it ends in. A `JournalStore` keeps the segments and, beside them, `headState`: a copy of what the last segment replays to.

The operations read the copy, not the log. With a log that replays to 1 and a copy that says 0, `checkpoint` starts a new segment at 0, `compact` drops the segments that said 1, and `verify` passes on 0. The evidence is gone and the check accepts the result.

The class is a stored copy read as the source of truth. A search of the journal found these, each confirmed by running it or by reading the line named:

| Stored copy | Its truth | What goes wrong |
| --- | --- | --- |
| `StreamSnapshot.headState` | replaying the last segment | the four rows of `#928` |
| the same field, beside segments that did not come from a recording | the log's in-process brand | `append` takes the state from the copy, so it never asks whether the log is branded; `finish` then brands the result. A log `replay` refuses as `unbranded` is accepted after one append (run) |
| `headRevision`, `floorRevision`, `endRevision` | the first `baseRevision` and the entry counts | `replay` and `compact` choose segments by them (`journalReplay.ts`, `computeRetentionFloor`), and `verify` reads neither of the first two (by reading) |
| a checkpoint's `start`, once the segment before it is dropped | the dropped segment | nothing checks it before the drop |
| a segment's pins (the hashes of the definitions that ran its entries) | the definitions that ran them | `append` works them out again over every entry with the machine it is given, so older entries are relabelled and `verify` says `Pinned` (`#930`, run) |
| the head revision, as the version a commit compares | the log | a checkpoint does not move the revision. An append that read before a checkpoint and commits after it passes the comparison and replaces the checkpoint, leaving two segments with index 0 (run) |

## The idea

**The store holds the log and nothing that can be worked out from it. The journal works out the head, and starts a segment only from a head it worked out.**

### A. The store has no copy to be wrong

`headState` leaves `StreamSnapshot`, all three `CommitUpdate` variants and `JournalStoreService.create`. `headRevision`, `floorRevision` and `endRevision` leave them too; `Journal.headRevision(snapshot)`, `Journal.floorRevision(snapshot)` and one internal `endOf(segment)` compute them. What is left is the stream, the policy, the segments (`index`, `baseRevision`, `boundary`, `recorded`) and `entriesSinceCompact`. That last one is a counter nothing else records; a wrong one makes automatic compaction early or late, and never changes a state.

So a wrong cached head, a malformed one and a missing one are no longer cases. There is nothing to refuse, and nothing to repair.

### B. Remembering the head without trusting anyone

Replaying the last segment for each append costs time in proportion to its length. The saving is kept, in a place no store or caller can write: a module-private weak map from the recorded segment itself to the state it replays to. A recorded segment is frozen and branded in process (`brandHistory`), so what it replays to never changes, and the map holds only what the fold gave. It is keyed by the segment and the state Schema, since the Schema decides how a stored write is read back.

`append` makes a new recorded segment with one more entry. Its state is the remembered state with **that entry's stored writes** applied, not the state the step returned. The remembered state is therefore a replay by construction, taken one entry at a time.

Three rules keep it one:

- It is the state before markers are normalised (markers stand where a secret was), as `History.replaySegment` folds it. Normalising happens on the way out.
- What a step, a foreign operation or a caller receives is a copy (`recording` already makes one), so a `Date` changed outside does not reach the map.
- A segment the map does not know is folded from its start, admitted once (section E), and then known. Section G says when that happens and what it costs.

Measured with `bench/journal-append.ts` and a probe over it (Windows, Node 26.5, medians, ms; the machine was shared, so read them to about a factor of two):

| | 100 entries | 1,000 | 3,000 |
| --- | --- | --- | --- |
| counter: append today, from the copy | 1.4 | 2.4 | 13 |
| counter: append, replaying each time | 3.1 | 8.8 | 44 |
| cart of 1,000 rows: append today, from the copy | 4.3 | 8.6 | 17 |
| cart of 1,000 rows: append, replaying each time | 45 | 74 | 81 |
| counter: hashing the segment | 6.0 | 49 | 143 |

Folding one more entry on the cart takes 0.013 ms. Append already grows with the segment today, because `finish` walks and freezes every entry again; this design neither causes nor fixes that.

The hash row is why the copy is not kept in the store and bound to the log by the segment's hash and revision. Checking that binding costs five to eight times the replay it saves. It would also prove little: the hash has no secret in it, so a store that writes a wrong state writes the matching hash beside it, and a stale store returns an old state with its own old hash.

### C. A segment's start is computed, never passed

One module, `journalSegment.ts`, makes every segment. None of its functions takes a state except `begin`, the start the author opens with:

- `begin(machine, start)`: the first segment.
- `extend(segment, machine, message, options)`: one more entry.
- `follow(segment, by)`: the next segment. `by` is `Checkpoint`, `Installed { authority, writes }` or `Migration { migration, … }`, and the start is worked out from it: the head, the head with the stored writes applied, or the migration run on the head.

**A segment's pins do not change under its entries.** `extend` works out the pins of the longer segment, as `finish` does today, and compares them with the pins the segment has:

- The state Schema differs: refused. A changed state Schema is what `migrate` is for.
- An arm or a foreign operation the segment has already run now has another hash: `extend` does not lengthen it. It follows it with a checkpoint and puts the entry in the new segment, in one commit.
- An arm the segment has not run yet: its pin is added.

So `#930` is closed here, and `verify` can say `Drifted` of the old segment and `Pinned` of the new one. An arm with no hash (one holding opaque code) cannot be compared; its pin says so already.

**A link is a proven fact about two segments:** the later one's start is what the earlier one replays to, with the boundary's own step (the installed writes, or the migration) applied. It depends on two frozen values, so once shown it stays true. There are two ways to show it, and one function, `proveLink`, that asks:

1. `follow` made the later segment from the earlier. It records the fact in a private weak map.
2. Otherwise it is worked out again: fold the earlier segment, apply the boundary's step, admit the result, and compare with §1.6's `journalPersistedEqual`. If they are equal the fact is recorded; if not, the answer is no.

Nothing else grants a link: not decoding, not a branded segment, and not the stored `previous` hash, which shows only which segment came before.

For the second way to work after a migration, the log must hold what the migration was given. Today the boundary keeps the migration's digest and not its supplied values. It gains `supplied`, encoded with the redacting codec that commands' supplied values already use.

### D. One reading of the log, and one commit

`readLog(stream)` is the only way an operation that writes gets a log. It reads the store's answer once into its own frozen value, then refuses with one error, `JournalLogError { stream, segmentIndex, reason }`:

| `reason` | When |
| --- | --- |
| `empty` | there are no segments |
| `unbranded` | a segment's `recorded` was neither made here nor restored (section G) |
| `discontinuous` | an index or base revision does not follow from the segment before and the boundary |
| `schema-changed` | the machine's state Schema is not the one the last segment is pinned to (`append`, `checkpoint`, `install`) |

The rule for a base revision (the same after a checkpoint, one more after an install or a migration) is one function. `readLog`, `follow`, `verify` and `decodeEnvelope` read it; three of those hold their own copy today.

A commit has one shape in place of three: `{ extended: Option<segment>, opened: ReadonlyArray<segment>, appendedEntries }`. It is compared against the **position** the log was read at, `{ revision, segmentIndex }`, not the revision alone. A checkpoint moves the index, so two writers can no longer both pass, on one server or two.

**Links are required where evidence is destroyed, and only there.** `compact` proves the link across every boundary it is about to drop, up to and including the new first segment, and refuses with `JournalUnlinkedError { stream, segmentIndex, reason }`: `state-mismatch`, `replay-failed`, `state-refused` or `migration-needed`. An append adds evidence and destroys none, so it does not pay for this. If it builds on a checkpoint whose start is wrong, the segment that shows it is still in the log, `verify` reports it, and `compact` will not drop it.

**Refuse, not repair.** There is no second source to repair from; the copy that might have served was the defect. `replay` still answers from such a log, and `verify` reports on it.

### E. What each operation checks

"Admitted" means normalised and accepted by the state Schema: item 75's `admitPersistedHead`.

| Operation | Reads | Checks before it commits |
| --- | --- | --- |
| `open` | nothing | the live start and its normalised form are admitted |
| `append`, `appendRaw` | `readLog` | the pins still hold, or a new segment is cut; a head folded from its start is admitted; the new entry folds, and the folded state is admitted where normalising changed it |
| automatic checkpoint | the segment `append` just made | the new start is admitted |
| `checkpoint` | `readLog` | the new start is admitted |
| `install` | `readLog` | the writes, read once, name places the Schema has; the live result is admitted; the new start, from the stored writes, is admitted |
| `migrate` | `readLog` | `crossSegment`'s own checks; the new start is admitted |
| `compact` | `readLog` | every dropped boundary is linked |
| `verify` | the store, and it reports instead of failing | section F |
| `replay` | the store | the brand and the revisions, as today; it promises an observation, not an admitted state |

`append` does not run the full Schema check on every entry: that is about 50 ms on the 1,000-row cart, against 5 to 9 ms for the append. The step has already admitted the state it returned, and applying a step's recorded writes gives that state (`Machine.stepObserved`'s law, held by its tests). The case the law does not cover is a removed secret, and that one is checked. If the law were broken, the next step's own check of its state refuses it, and `verify` finds it.

A failed automatic compaction is discarded today (`Effect.catch` in `appendInternal`). The append has committed, so it still succeeds, and its result carries the answer: `compaction: Option<Result<Compacted, CompactError>>` replaces `compacted: boolean`.

`compact` takes the machine, `compact(stream, machine, { migrations })`, since working a link out needs the Schema. `migrations` is needed only for the boundaries it must work out again.

### F. What `verify` says

- **It admits each segment's start before anything else**, and reports `StartRefused { segmentIndex, at }`. Only admitted states are compared. This settles the `SchemaError`: `verifySegments` encodes both sides of a checkpoint to compare them, `encodeForCompare` uses `encodeSync`, and a start the Schema refuses makes it throw, which leaves `verify` as a defect its type does not mention (run). It also closes a quieter case: a single segment with a refused start and no entries verifies as `Agreed` today (run).
- It compares neighbouring segments as it does now, by replaying them. It does not read links. It is the independent check of what links claim, and the only one for a decoded envelope, which has none.
- **After compaction it can say less, and its report says so.** `givenStart: Option<{ segmentIndex, revision }>` is `None` when the first verified segment is the stream's first, and otherwise names the start that was taken as given. Everything after that start is re-run. The start itself rests on the links `compact` proved when it dropped what came before, and no later run can check it again. `fromSegment` gives the same answer for the same reason.

### G. After a restart, and on a second server

The head map and the links live in one process. Neither is part of the log, and no answer depends on having them: they save work.

**Getting the log back.** A durable store keeps text (`encodeEnvelope`) or rows. Today a decoded log cannot be used again at all, because only values recorded in this process are branded. `Journal.restore(machines, text, options)` closes that gap. It runs `decodeEnvelope` (limits, Schemas, write places, revisions) and brands what it decoded. It takes text and never a decoded object, so nobody can hand it a value of their own making. It is for the application's own store; text from a client goes to `decodeEnvelope` and `verifyDecoded`, as now. Restoring says "this is the log", which is a store's to say (row 253 §5). It does not say the log is right, and grants no link.

**What each fact then costs.** Decoding was measured; the rest follows from the table in B.

| After a restart | Work | Measured |
| --- | --- | --- |
| first read | decode the retained log | 47 ms for 1,000 counter entries (165 kB), 141 ms for 3,000 |
| first append | fold the last segment, admit the state | 6 ms at 1,000 entries; on the 1,000-row cart about 65 ms, and about 50 ms to admit |
| next append | nothing extra | as today |
| first compaction | fold each dropped segment, compare one state for each boundary | the same folds, once |

A log checkpointed every k entries folds at most k of them for an append.

**`compact` runs after a restart with no `verify`.** A link needs a fold and a comparison. It needs no transition, guard or foreign operation, apart from a migration's own. Each entry is folded once for its compaction and then dropped, so the cost for each append stays constant over a log's life. `verify` answers a different question, whether the entries are what these rules give, and compaction does not claim that.

A boundary made by a migration needs the migration, which is code. After a deploy that migrated, call `compact` once with `{ migrations: [migration] }`; until then an automatic compaction reports `migration-needed` in its result, and drops nothing. The supplied values come from the boundary. One case needs them given again: a secret, which the log does not hold. Any stand-in does where the migration only moved the secret, since the comparison is of absent forms. Where a kept value was worked out from the secret, it takes the real one.

**A second server** reads the same rows, folds its own head, and proves its own links. Correctness rests on the store's comparison of positions, not on shared memory.

**A store that returns new objects on every read** never finds the map warm. Every append then decodes the retained log and folds the last segment: at 1,000 counter entries about 47 + 6 ms, against 2.4 ms warm. Folding is the small part of that. The remedy is the store's, and it is one line of its contract: return the snapshot you decoded for as long as its position has not moved. `commit` already hands back the segments it was given, so a store that keeps its last snapshot is warm after its own writes, and cold after another server's.

So a cold fold happens at the first use in a process, after another server's write, on every read from a store that keeps nothing, and when a machine has another state Schema value.

### The other cases

- **A head the Schema refuses.** It cannot arrive from a cache. `restore` refuses a stored start like that when it decodes. In one put in the store by other means, the fold's admission refuses the append, `compact` says `state-refused`, and `verify` reports `StartRefused`.
- **Redacted markers.** The remembered state holds markers. Every state that leaves, and every start, holds the absent form. Whether an absent form is allowed is admission's question (E).
- **Foreign operations.** Replaying applies stored writes and runs none. A migration may run them, when `migrate` makes the segment and when a link across it is worked out again.
- **`verify` and migrations.** It still reports `UnverifiedMigration`, because it is given no migration.

### H. What this does not catch

- A store that returns an older log, whole and consistent. `commit` compares the store's own revision, so a store that is merely behind fails there; one that has lost the newer entries everywhere is believed.
- A store that ignores `truncateBefore`'s index and drops more. The next reading sees a log that starts later, which looks like one that was compacted.
- A store that lies about both sides: a wrong checkpoint with an earlier segment altered to replay to it. The link is then true. `verify` finds it if the altered entries do not re-run, and nothing here finds a log rewritten throughout. That takes an authenticated store (row 253 §11).
- Code that calls the store itself. The store is inside the application's trust (row 253 §5).
- A store whose fields are throwing getters. They are read once, and a throw is a defect.
- The same package loaded twice in one process. The two copies share no brand, so each refuses the other's log.

## Item 75, section 1.6

If this is adopted, §1.6 changes as follows, in the commit that builds it, so that one design is left:

| §1.6 today | Becomes |
| --- | --- |
| `readHead` admits `snap.headState` or the replayed segment | there is no `snap.headState` and no `readHead`; D and B |
| `verify` checks the cached head: `HeadStateMismatch`, with a rule for `Option.none()` | removed, with mutation 15 and its two fixtures |
| `install` stores `admitPersistedHead(liveChecked)`, with a law that it equals the stored writes applied to the persisted head | `install` stores the stored writes applied to the persisted head, admitted. The law is how it is computed. The live result is admitted and returned, never stored |
| `append` stores `admitPersistedHead(stepped state)` | the same change: the entry's stored writes applied to the remembered state |
| `resumeRecording` for the `{ ...baseRec }` spread | the same helper, called only by `extend` |
| `verifySegments` admits the installed state | it admits every segment's start first (F) |

`admitPersistedHead` and `journalPersistedEqual` stay as §1.6 defines them. This note can be built before item 75, with `checkerOf(rebuilt(schema))` in the kernel's place, as `open` and `install` use it today; item 75 then changes that one call.

## The four questions of row 298

- **Forgery and hostile JavaScript.** Links and remembered states are module-private and keyed by identity. A copied, spread or rebuilt segment has neither, and no brand. A recording made through the public `History.recording` and put in a store as a checkpoint is branded and has no link, so `compact` works it out and refuses it when it is wrong. `restore` takes text, so no accessor or prototype reaches it.
- **Composition.** `extend` and `follow` are the closed set of transforms, and each keeps the links true: lengthening a segment does not change its start, and only `follow` records one. Tests cross restore, automatic checkpoint, a changed arm, install, migration, compaction, a removed secret, a keyed list and `keepRefused: false`.
- **Seam duplication.** No new copy; three removed (below).
- **Wire surface.** One field: a migration boundary's `supplied`, data only, redacted, decoded by the migration's own Schema when it is used. The format becomes `metakit-journal@2`. The envelope never carried `headState`; it goes on carrying the three revisions, which `encodeEnvelope` computes and `decodeEnvelope` checks, as now.

## Rejected

- **Compare the stored head with a replay on every use.** This closes `#928`, but it pays for the replay, at which point the stored head saves nothing.
- **Bind it by hash and revision.** Section B's measurement.
- **Let the store keep a head and only `checkpoint` and `compact` check it.** `append` would still step from a wrong state and write what it did into the log.
- **Links from `follow` alone.** An earlier draft of this note. After a restart no log would have one, so a restarted server could never compact.
- **Links granted by decoding,** or by the `previous` hash. The first proves nothing. The second proves order; a store that writes a wrong start can hash it.
- **Only working links out, never recording them.** Simpler by one map. Each compaction in a running process would then fold and compare what `follow` had just made, and would need the migration at hand straight after `migrate` ran it.
- **Require every link on every append.** It would find a wrong checkpoint sooner, at the cost of folding the whole retained log on the first append after a restart.
- **Replay each time and remember nothing.** Simplest, and 2 to 10 times slower per append in the table. The map is one small module and can be deleted without changing an answer, which is also its test.

## Tests

- *The law:* over generated walks (keyed rows, secrets, refusals, each boundary), the remembered head equals `Journal.replay`, which folds from the start with the other reader of observed writes.
- *Conformance:* `JournalLifecycle.tla` loses the cached head, `DropCache`, `Recover` and both head-tampering actions. It gains `Checkpoint`, `Restart` (which forgets every link and head), the segments a compaction may drop, and an environment action that replaces a retained segment's start. Every action must end the same with links known and forgotten. Its invariants: a compaction never drops the evidence against a replaced start, and `verify` rejects a log that still holds it. The eight listed differences go with the state they were about. The model's `Compact` needed a matching head only because there was a head to match. The proof and both planted faults follow.
- *Mutations:* the remembered state taken from the step, a link granted without a comparison, a link granted by `restore`, pins taken from the new machine, a commit compared by revision alone, each `readLog` reason dropped, admission skipped where a secret was removed, the start check dropped from `verify`, a compaction failure discarded.
- *Restart:* the operations' tests run a second time over a store that encodes on each commit and restores on each read, and give the same answers.
- *Performance:* `bench/journal-append.ts` before and after, with a warm append no slower than today beyond noise. The bytes of `./journal` are reported against its unchanged ceiling.

It breaks every `JournalStore` implementation and `StreamSnapshot`'s shape. In this repository that is the memory store, `journalOps.ts`, `journalMigrate.ts`, `journalReplay.ts`, `journalVerify.ts`, `journalCodec.ts`, their tests and one example test (`dogfood-cart.test.ts`).

## Seams

| Concept | Today | After |
| --- | --- | --- |
| What a segment replays to | `History.replaySegment` in `readHead`; `Journal.replay`'s fold over the evaluator-free `applyObserved`; `foldRecordedState` in `verify`; a loop in `replayAcross`; and the stored copy | one fold in the journal over `transitionObserve.applyObserved`, read by the operations, `verify` and `replayAcross`. `Journal.replay` stays separate because a cold page must not load evaluators; the law above holds the two together. `History.replaySegment` stays in `historyMigrate.ts` for `crossSegment`, held by the same law |
| Admission of a persisted state | `open` and `install` check; `checkpoint`, `append` and `migrate` do not | *consumes* item 75's `admitPersistedHead`, in `journalSegment.ts` and `verify` |
| Equality of persisted states | `encodeForCompare` with `sameInMemoryRedacted`, in `verify` | *consumes* §1.6's `journalPersistedEqual`, in `verify` and `proveLink`, only on admitted states |
| Whether a segment's start follows from the one before | `verify` | `proveLink` for `compact`; `verify` keeps its own walk, which re-runs the entries and carries what is unknown because of secrets. Both apply the boundary's step with one function and compare with the row above |
| Whether definitions drifted | `checkIdentity` in `verify`; `pinsMatch` in `crossSegment` | `extend` compares two pin values of one format; a table of cases holds it to `checkIdentity` |
| Redaction (the absent form) | `normalizeRedactedMarkers` | unchanged: *consumes* it |
| Revision arithmetic at a boundary | written out in `journalOps.ts`, `journalVerify.ts` and `journalCodec.ts` | one function they all read |

No *own copy* cell is added to `packages/metakit/docs/seams.md`.
