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
- A segment the map does not know is folded once. This is the whole of "a cold store".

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

`follow` also records a **link**: this segment was started from that one, at this index and revision, with this boundary value. Links sit in the same kind of private weak map, keyed by the new recorded segment, and `extend` carries a segment's link to its longer form. A link names the earlier segment by a token, not by holding it, so dropped segments are still freed. A link stays true whether or not its commit succeeds.

A link and not a second comparison, for two reasons. It covers a migration, which cannot be compared without the old machine, the migration and its supplied values. And it is a lookup, so it can be asked every time.

### D. One reading of the log

`readLog(stream)` is the only way an operation that writes gets a log. It reads the store's answer once into its own frozen value, then refuses with one error, `JournalLogError { stream, segmentIndex, reason }`:

| `reason` | When |
| --- | --- |
| `empty` | there are no segments |
| `unbranded` | a segment's `recorded` was not made in this process |
| `discontinuous` | an index or base revision does not follow from the segment before and the boundary |
| `unlinked` | a retained segment has no link to the one before it, or its link names other values |

Since `compact` can only act on what `readLog` returned, every segment it drops was linked, through to the new first one. `append`, `checkpoint`, `install` and `migrate` refuse for the same reasons while the evidence is still there.

The rule for a base revision (the same after a checkpoint, one more after an install or a migration) is one function. `readLog`, `follow`, `verify` and `decodeEnvelope` read it; three of those hold their own copy today.

**Refuse, not repair.** A log that breaks one of these rules has no second source to repair it from; the copy that might have served was the defect. The operations stop and say which segment. `replay` still answers from such a log, and `verify` reports on it.

### E. What each operation checks

"Admitted" means normalised and accepted by the state Schema: item 75's `admitPersistedHead`.

| Operation | Reads | Checks before it commits |
| --- | --- | --- |
| `open` | nothing | the live start and its normalised form are admitted |
| `append`, `appendRaw` | `readLog` | the new entry folds; the folded state is admitted where normalising changed it |
| automatic checkpoint | the segment `append` just made | the new start is admitted |
| `checkpoint` | `readLog` | the new start is admitted |
| `install` | `readLog` | the writes, read once, name places the Schema has; the live result is admitted; the new start, from the stored writes, is admitted |
| `migrate` | `readLog` | `crossSegment`'s own checks; the new start is admitted |
| `compact` | `readLog` | nothing more |
| `verify` | the store, and it reports instead of failing | section F |
| `replay` | the store | the brand and the revisions, as today; it promises an observation, not an admitted state |

`append` does not run the full Schema check on every entry: that is about 50 ms on the 1,000-row cart, against 5 to 9 ms for the append. The step has already admitted the state it returned, and applying a step's recorded writes gives that state (`Machine.stepObserved`'s law, held by its tests). The case the law does not cover is a removed secret, and that one is checked. If the law were broken, the next step's own check of its state refuses it, and `verify` finds it.

A failed automatic compaction is discarded today (`Effect.catch` in `appendInternal`). The append has committed, so it still succeeds, and its result carries the answer: `compaction: Option<Result<Compacted, CompactError>>` replaces `compacted: boolean`.

### F. What `verify` says

- **It admits each segment's start before anything else**, and reports `StartRefused { segmentIndex, at }`. Only admitted states are compared. This settles the `SchemaError`: `verifySegments` encodes both sides of a checkpoint to compare them, `encodeForCompare` uses `encodeSync`, and a start the Schema refuses makes it throw, which leaves `verify` as a defect its type does not mention (run). It also closes a quieter case: a single segment with a refused start and no entries verifies as `Agreed` today (run).
- It compares neighbouring segments as it does now, by replaying them. It does not read links. It is the independent check of what links claim, and the only one for a decoded envelope, which has none.
- **After compaction it can say less, and its report says so.** `givenStart: Option<{ segmentIndex, revision }>` is `None` when the first verified segment is the stream's first, and otherwise names the start that was taken as given. Everything after that start is re-run. The start itself rests on the links `compact` required when it dropped what came before, and no later run can check it again. `fromSegment` gives the same answer for the same reason.

### G. The cases asked about

- **A head the Schema refuses.** It cannot arrive from a cache. It can arrive from a log made outside the journal: `readLog` refuses a checkpoint like that as `unlinked`, `verify` reports `StartRefused`, and `append` on such a first segment is refused by the step.
- **Redacted markers.** The remembered state holds markers. Every state that leaves, and every start, holds the absent form. Whether an absent form is allowed is admission's question (E).
- **Foreign operations.** Replaying applies stored writes and runs none. `migrate` may run them once, when it makes the segment; the link records that the start came from that run, and nothing re-runs it.
- **Migration.** `verify` still reports `UnverifiedMigration`, because it has no migration to run. `compact` may drop segments from before one, on its link.
- **A cold store.** One fold on the first operation. A store that decodes segments from disk has no branded ones, and is refused as `unbranded`. Accepting one is a later design (row 253 §11): it would verify the decoded log, then brand and link it in one step, and this note gives that step the two facts it must produce.

### H. What this does not catch

- A store that returns an older log, whole and consistent. `commit` compares the store's own revision, so a store that is merely behind fails there; one that has lost the newer entries everywhere is believed.
- A store that ignores `truncateBefore`'s index and drops more. The next `readLog` sees a log that starts later, which looks like one that was compacted.
- Code that calls the store itself. The store is inside the application's trust (row 253 §5).
- A store whose fields are throwing getters. They are read once, and a throw is a defect.
- The same package loaded twice in one process. The two copies do not share links, so each refuses the other's log.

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

- **Forgery and hostile JavaScript.** Links and remembered states are module-private and keyed by identity. A copied, spread or rebuilt segment has neither. A recording made through the public `History.recording` and put in a store as a checkpoint is branded and unlinked, so it is refused.
- **Composition.** `extend` and `follow` are the closed set of transforms, and each carries or makes the link. Tests cross automatic checkpoint, install, migration, compaction, a removed secret, a keyed list and `keepRefused: false`.
- **Seam duplication.** No new copy; three removed (below).
- **Wire surface.** None added. `metakit-journal@1` never carried `headState`; it goes on carrying the three revisions, which `encodeEnvelope` computes and `decodeEnvelope` checks, as now.

## Rejected

- **Compare the stored head with a replay on every use.** This closes `#928`, but it pays for the replay, at which point the stored head saves nothing.
- **Bind it by hash and revision.** Section B's measurement.
- **Let the store keep a head and only `checkpoint` and `compact` check it.** `append` would still step from a wrong state and write what it did into the log.
- **Give `compact` the machine and have it compare states.** It could not pass a migration, and it repeats `verify`'s comparison to learn what `follow` knew.
- **Replay each time and remember nothing.** Simplest, and 2 to 10 times slower per append in the table. The map is one small module and can be deleted without changing an answer, which is also its test.

## Tests

- *The law:* over generated walks (keyed rows, secrets, refusals, each boundary), the remembered head equals `Journal.replay`, which folds from the start with the other reader of observed writes.
- *Conformance:* `JournalLifecycle.tla` loses the cached head, `DropCache`, `Recover` and both head-tampering actions. It gains `Checkpoint`, the segments a compaction may drop, and an environment action that replaces a retained segment's start. Its invariants: a compaction never drops the evidence against a replaced start, and `verify` rejects a log that still holds it. The eight listed differences go with the state they were about. The model's `Compact` needed a matching head only because there was a head to match. The proof and both planted faults follow.
- *Mutations:* the remembered state taken from the step, a link not carried by `extend`, each `readLog` reason dropped, admission skipped where a secret was removed, the start check dropped from `verify`, a compaction failure discarded.
- *Performance:* `bench/journal-append.ts` before and after. The bytes of `./journal` are reported against its unchanged ceiling.

It breaks every `JournalStore` implementation and `StreamSnapshot`'s shape. In this repository that is the memory store, `journalOps.ts`, `journalMigrate.ts`, `journalReplay.ts`, `journalVerify.ts`, `journalCodec.ts`, their tests and one example test (`dogfood-cart.test.ts`).

## Found beside it, not decided here

`finish` computes a segment's pins (the hashes of the definitions that ran it) again on each append, over all its entries, with the machine in hand. Appending with a changed machine therefore rewrites which definition the older entries are said to have run under, and `verify` then calls the segment `Pinned` (run). A behaviour change still shows, as `Differs`. The likely answer is that `extend` refuses a machine whose pins differ and `append` follows with a new segment first, but this is its own question.

## Seams

| Concept | Today | After |
| --- | --- | --- |
| What a segment replays to | `History.replaySegment` in `readHead`; `Journal.replay`'s fold over the evaluator-free `applyObserved`; `foldRecordedState` in `verify`; a loop in `replayAcross`; and the stored copy | one fold in the journal over `transitionObserve.applyObserved`, read by the operations, `verify` and `replayAcross`. `Journal.replay` stays separate because a cold page must not load evaluators; the law above holds the two together. `History.replaySegment` stays in `historyMigrate.ts` for `crossSegment`, held by the same law |
| Admission of a persisted state | `open` and `install` check; `checkpoint`, `append` and `migrate` do not | *consumes* item 75's `admitPersistedHead`, in `journalSegment.ts` and `verify` |
| Equality of persisted states | `encodeForCompare` with `sameInMemoryRedacted`, in `verify` | unchanged: *consumes* §1.6's `journalPersistedEqual`, now only on admitted states |
| Redaction (the absent form) | `normalizeRedactedMarkers` | unchanged: *consumes* it |
| Revision arithmetic at a boundary | written out in `journalOps.ts`, `journalVerify.ts` and `journalCodec.ts` | one function they all read |

No *own copy* cell is added to `packages/metakit/docs/seams.md`.
