# The journal's head is what its log replays to

**Status (2026-12-21).** Proposed as [row 301](./metakit/decisions/301.md) for `#928` and `#930`; not built. [Round 1](./metakit/probes/design-review-journal-head-codex-2026-12-21.md) of the review by the other model family said *revise*. This is the revised design; "What round 1 changed" answers each finding. Until a review adopts it, [item 75 §1.6](./metakit-construction-DESIGN.md) stands as written.

## The problem

A journal is a list of segments. A segment holds a start state and the entries recorded since; replaying it (applying each entry's stored writes to the start) gives the state it ends in. A `JournalStore` keeps the segments and, beside them, `headState`: a copy of what the last segment replays to.

The operations read the copy. With a log that replays to 1 and a copy that says 0, `checkpoint` starts a new segment at 0, `compact` drops the segments that said 1, and `verify` passes on 0. The evidence is gone and the check accepts the result.

The class is a copy that could be worked out, read as the truth. In the journal it has these members:

| Copy | Its truth | What goes wrong |
| --- | --- | --- |
| `StreamSnapshot.headState` | replaying the last segment | `#928` |
| the same field, beside segments nobody recorded | the log's in-process brand | one `append` launders a log that `replay` refuses as `unbranded` (run) |
| `headRevision`, `floorRevision`, `endRevision` | the first `baseRevision` and the entry counts | `replay` and `compact` choose segments by them; `encodeEnvelope` copies them |
| a checkpoint's `start`, once the segment before it is dropped | the dropped segment | nothing checks it before the drop |
| a segment's pins (the hashes of the definitions that ran its entries) | the definitions that ran them | `append` works them out again over every entry with the machine it is given, so older entries are relabelled (`#930`, run) |
| the head revision, as the version a commit compares | the snapshot that was read | a checkpoint does not move it, so an append that read before one replaces it, and leaves two segments with index 0 (run) |
| `migrationDigest`, passed to `Journal.migrate` | the migration, passed beside it | the boundary records whatever hash the caller names |

## The idea

**The store holds the log. What can be worked out from the log is worked out, and what cannot be is part of the log and is said to be.**

### A. What the store holds

A `StreamSnapshot` is the stream, the policy, the segments (`index`, `baseRevision`, `boundary`, `recorded`), `entriesSinceCompact`, and `version`. The four derived fields go. `Journal.headRevision(snapshot)` and `Journal.floorRevision(snapshot)` compute two of them.

`version` is the store's own number for the snapshot, moved by every change, compaction included. A store has one way to change a stream, and it compares the version that was read:

```ts
commit(stream, version, {
  extended: Option<JournalSegment>,   // the last segment, one entry longer
  opened: ReadonlyArray<JournalSegment>,
  dropBefore: Option<number>,         // a segment index
  appendedEntries: number,
})
```

`truncateBefore` goes. `expectedRevision` stays as the caller's condition and is checked against the log that was read; it is never sent to the store in the version's place. So two writers cannot both succeed, whichever two operations they run and on however many servers.

### B. A log the journal owns

One module, `journalSegment.ts`, makes every segment. It keeps a private weak map from a recording to what it knows of it: **the machine that wrote or decoded it** (its contract), and perhaps its head (section C). A recording in the map is *owned*. There are four ways into it:

- `begin(machine, start)`: the first segment.
- `extend(segment, machine, message, options)`: one more entry.
- `follow(segment, by)`: the next segment, started by a checkpoint, an install or a migration. It takes no state.
- `restore`: section F.

Each copies what it is given through the copier steps already use, so an owned recording holds no accessor and nothing a caller can reach. Owning is not the History brand, which says "these entries came from running the rule". The journal does not hand that brand out: `JournalSegment.recorded` is `RecordedData`, `History.replay` and `History.cut` refuse it, and `Journal.replay` reads it. So restoring text never gives anyone a branded history.

Because a recording carries its contract, hashing or encoding it uses the machine it was written with. Today both use whichever machine was passed last, so an envelope cannot be encoded at all once an arm's input Schema has changed (run). `encodeEnvelope(snapshot)` and `compact(stream)` take no machine.

**Pins never change under their entries.** `extend` works out the pins of the longer segment and keeps every pin the segment already has.

- If the machine's state Schema is another one: refused, as `schema-changed`. That is what `migrate` is for.
- If a pin would change, or the machine no longer writes the old entries as they were written (their hash differs under it): the entry goes into a new segment, after a checkpoint, in one commit.
- Otherwise new arms add their pins.

The hash is compared only when the machine is not the object that wrote the segment. An arm holding opaque code has no hash, and its pin says so.

### C. One fold, and what may be remembered

One function folds a segment: admit the start, then apply each entry's stored writes, and after each put the absent form where a secret was. That is what ran, since every append steps from a state with its secrets already absent. The operations and `verify` use it. ("Admit" means normalised and accepted by the state Schema: item 75's `admitPersistedHead`.)

**A committed head is the fold, admitted.** `append` folds its new entry onto the head it stepped from, and compares the result with what the step returned, secrets made absent in both.

- They differ: the entry does not say what ran. The append is refused as `UnrecordableError` and nothing is written.
- They are equal and the step's state held no secret: the step has admitted this very value.
- They are equal and a secret was made absent: the absent form is admitted now.

The comparison is `sameStored`, which stops at every part the two share, and §1.6's `journalPersistedEqual` where that says no. So no law about `stepObserved` is relied on, and the fallback recording path is held to the same test.

The head may then be remembered in the map, **only if nothing can change it**. `settled` (`stateCopyMarks.ts`) already answers that: a scalar, or a frozen value MetaKit made whose every part is one. A state holding a `Date`, a `Map` or a class instance is not settled, and is folded from the log each time. A remembered head is therefore a value that was shown equal to the fold and cannot have moved since. Removing the map changes no answer.

Measured on a keyed list of 1,000 rows, after one patch (medians, ms): a step 3.1; folding its entry 0.18; making secrets absent 0.01; a full admission 50; encoding the state for a comparison 19. The last two are why append compares first and admits only what the step did not. `bench/journal-append.ts` has the cost of today's append and of a fold from the start:

| | 100 entries | 1,000 | 3,000 |
| --- | --- | --- | --- |
| counter: append today / with a fold from the start | 1.4 / 3.1 | 2.4 / 8.8 | 13 / 44 |
| cart: append today / with a fold from the start | 4.3 / 45 | 8.6 / 74 | 17 / 81 |
| counter: hashing the segment | 6.0 | 49 | 143 |

Append already grows with the segment, since `finish` walks every entry again; a checkpoint policy bounds that. This design neither causes nor cures it.

### D. What `compact` checks before it drops anything

`compact` drops a segment only after showing that the log it keeps says everything the segment did about the state. For each dropped segment and the one after it:

1. The segment folds, and its start and end are admitted.
2. The later segment's `previous` is this segment's hash.
3. At a checkpoint, the later start equals the fold. At an install, it equals the fold with the boundary's writes applied, admitted.
4. At a migration, the state Schema pins match on both sides.

Otherwise it refuses with `JournalContinuityError { stream, segmentIndex, reason }` and drops nothing.

**A migration's start is not a copy.** It came from code, supplied values and foreign answers that the log does not hold, so nothing in the log can work it out. It is the log's only record of what the migration gave, as an install's writes are the only record of what an authority sent. `compact` takes it as given and says so: its result lists `givenAt`, the segment index of each migration it crossed. An earlier draft stored the supplied values to run the migration again. That needs deployment code at every compaction, cannot recover a secret or a foreign answer, and would make old boundaries unreadable once the code is gone.

What this does not claim: that the entries are what the rules give. That is `verify`'s question. Nor can it see a segment altered together with every hash after it, which takes an authenticated store (row 253 §11).

The cost is a hash and a fold for each dropped segment, once in its life: about 0.055 ms for each entry on the counter, paid by the compaction. An automatic compaction that fails is tried again after another `compactEvery` entries, not at every append.

### E. What each operation does

`readLog(stream)` is the one way to a log. It reads the store's answer once and refuses with `JournalLogError { stream, segmentIndex, reason }`: `empty`, `wrong-stream`, `not-owned`, `discontinuous` (index, base revision, or a count that is not a safe integer), or `schema-changed` between segments with no migration. One function gives the rule for each boundary; `readLog`, `restore`, `decodeEnvelope`, `verify` and `follow` read it. Three hold their own copy today.

| Operation | Before it commits |
| --- | --- |
| `open` | the live start is admitted, then its absent form |
| `append`, `appendRaw` | section C, and the pins (B) |
| automatic checkpoint | nothing more: the start is the admitted head |
| `checkpoint` | nothing more: the head is folded and admitted, or remembered |
| `install` | the writes, copied once, name places the Schema has; the live result is admitted; the start, from the stored writes, is admitted |
| `migrate` | the pins match `from`; the migration reads no secret's place except to copy it; the new start is admitted |
| `compact` | section D |
| `replay` | ownership and revisions; it promises an observation, not an admitted state |

An operation plans its whole change before it commits it, and commits once. A refused step that the policy does not keep writes nothing: no entry, no checkpoint for a changed arm, no count. An append that opens a segment for a changed arm and then reaches its checkpoint policy opens two segments in the one commit.

`migrate` computes the migration's hash, and `None` where the migration holds opaque code. Whether a migration may read a removed secret is decided today by looking for a marker in the state, so the same migration is refused before a checkpoint and allowed after it. In a journal a removed secret is always absent, so the answer comes from the Schema instead: any read of a secret's place that is not a copy is refused, always.

`AppendResult.compacted` becomes `compaction: Option<Result<Compacted, CompactError>>`. A failed automatic compaction is discarded today.

### F. After a restart, and on a second server

Nothing above needs memory of an earlier process. The map saves work in one; the log decides.

**Coming back.** A durable store keeps text (`encodeEnvelope`) and its own version. `Journal.restore(machines, text, limits)` decodes it, checks it as `readLog` does, and owns what it decoded. It is for the application's own store, whose place it is to say which log is the log (row 253 §5). Text from anyone else goes to `decodeEnvelope` and `verifyDecoded`. Today no decoded log can be appended to or replayed.

Each segment is matched to a machine by its pins: the one whose hashes are the segment's; else the only one with its state Schema; else refused as ambiguous. So an application that changed an arm's input Schema lists the old machine too, for as long as the log holds entries it wrote.

**What it costs.** For a log of 1,000 counter entries in one segment:

| | Work | About |
| --- | --- | --- |
| first read | decode every retained segment | 47 ms (165 kB); 141 ms for 3,000 entries |
| first append | fold and admit the last segment, then a normal append | 6 ms more. On the 1,000-row cart, about 65 to fold, and 50 to admit the start and 50 the end |
| next append | nothing extra | as today |
| first compaction | section D | as in any process |

**A restarted server can always compact a log it could read.** `compact` runs no transition, guard, foreign operation or migration, and needs only the contracts `restore` used. It does not need `verify`, and does not stand in for it.

**A second server** folds its own heads and hashes its own segments. After another server's write it decodes and folds again.

**A store that returns new objects on every read** pays the first two rows on every append. Decoding is most of it, and is the store's to avoid: keep the snapshot until the version moves. `commit` returns the snapshot it made, so a store that keeps that one is warm after its own writes. A checkpoint policy bounds the fold, and compaction bounds the decoding.

### G. What `verify` says

- It admits each segment's start first and reports `StartRefused { segmentIndex, at }`. Today a refused start makes the comparison throw, so `verify` dies (run), and a segment with a refused start and no entries verifies as `Agreed` (run). A comparison that cannot be made is a reported failure, `NotComparable`, not a throw.
- Hashes use each segment's contract. Entries are re-run with the machine it was given, as now.
- `givenStarts` lists every start it took as given: the first one when the log was compacted or `fromSegment` was used, and each migration's. `UnverifiedMigration` stays.

### H. What this does not catch

- A store that returns an older log, whole and consistent, everywhere. One that is only behind fails at `commit`.
- A log rewritten together with its hashes, and any change to the first retained start that its entries overwrite and no hash records.
- Code that calls the store itself, which is inside the application's trust (row 253 §5).
- A store whose fields are throwing getters: each is read once, and a throw is a defect.
- The package loaded twice in one process: neither copy owns the other's log.

## What round 1 changed

| Finding | Answer |
| --- | --- |
| H1 mutable values | confirmed by a run (`setTime` on a stored start changes the log). Owned recordings are copies; only a settled head is remembered. A `Date` in a stored log can still be changed by code holding the store's own value, and then the log says so: nothing remembered disagrees with it |
| H2, H7 links and migrations | there are no links; section D works each boundary out, and takes a migration as given |
| H3 evidence dropped | section D adds the hash and both admissions, and the claim is narrowed |
| H4 append's exemption | the comparison in section C. The reviewer's double run of a foreign operation was not reproduced: the secret-flow check refused that machine |
| H5 two redaction answers | one fold, normalised at each entry; the migration question is asked of the Schema |
| H6 contracts | confirmed by a run; a recording carries its contract |
| H8 the compared position | the store's `version`, one `commit` |
| H9 the History brand | the journal owns its log and hands out no brand |
| M1 pins | `extend` asks only whether a stored pin would change, which is equality of two stored values. `checkIdentity` and `pinsMatch` keep their own question and are not touched here |
| M2 to M9, L1, L2 | taken: one fold driver, a total comparison, `readLog`'s reasons, no wire change, the costs above, one planned commit, the seams below, the model below, item 75's other lines, and the wrong sentences |

## Item 75, section 1.6

In the commit that builds this, so that one design is left:

| Today | Becomes |
| --- | --- |
| `readHead` admits `snap.headState` or the replayed segment; `verify` checks the cached head (`HeadStateMismatch`) | removed, with mutation 15 and its fixtures. Its place is taken by: a wrong checkpoint in an owned log cannot be compacted away |
| `install` and `append` store `admitPersistedHead(live state)`, with a law relating it to the stored writes | they store the fold, and the law is a comparison made at each append |
| `resumeRecording` for the `{ ...baseRec }` spread | the same helper, called only by `extend` |

The section's inventory rows, the acceptance matrix, the mutation list and decision 293 A name the cached head too, and change with it. `admitPersistedHead` and `journalPersistedEqual` stay as §1.6 defines them. This can be built before item 75, with `checkerOf(rebuilt(schema))` in the kernel's place, as `open` uses it today.

## The four questions of row 298

- **Forgery and hostile JavaScript.** Ownership, contracts and heads are module-private and keyed by identity; a copied, spread or rebuilt recording has none. Inputs are copied once. `restore` checks that it was given a string.
- **Composition.** `begin`, `extend`, `follow` and `restore` are the closed set.
- **Seam duplication.** Below.
- **Wire surface.** None added. The envelope still carries its three revisions; they are computed when written and checked when read. `metakit-journal@1` stays.

## Rejected

- **Compare a stored head with a replay on use.** It pays for the replay, so the copy saves nothing.
- **Bind a stored head by hash.** Hashing costs five to eight times the fold it saves, and a store that writes a wrong state can write its hash.
- **Remember that a boundary was shown** (the links of the earlier draft). It saves one hash and one fold per segment, once, and brought four rules to keep true.
- **Admit the whole head on every append.** 50 ms on the cart, to learn what the comparison shows.
- **Refuse an append whose arm changed.** Every deploy that edits an arm would stop its streams until something cut a checkpoint.

## Tests

- *The law:* over generated walks (keyed rows, secrets, refusals, every boundary, changed arms), three answers agree at every revision: the head as remembered, a fold with the map cleared, and `Journal.replay`, which uses the other reader of stored writes.
- *Restart:* the operations' tests run again over a store that encodes at each commit and restores at each read, and give the same answers.
- *Races:* each pair of operations from one snapshot; the second fails with a conflict.
- *Conformance:* `JournalLifecycle.tla` loses the cached head, `DropCache`, `Recover` and both head-tampering actions. It gains two servers with their own snapshots and remembered heads, the store's version, `Checkpoint` and `Compact` as separate actions, a migration, `Restart`, and an environment action that replaces a retained start. Its invariants: a compaction drops nothing whose fold or hash disagrees with what is kept, no commit succeeds against a version that has moved, and a remembered head equals the fold. The eight listed differences go with the state they were about; the proof and planted faults follow.
- *Mutations:* one for each check named above, and for each fact in the map being trusted where it should not be.
- *Performance:* the bench rewritten over real commits and a restoring store, before and after. A warm append is no slower than today beyond noise. Bytes of `./journal` are reported against its unchanged ceiling.

It breaks `JournalStoreService` (`create`, `commit`, `truncateBefore`), `StreamSnapshot`, `CommitUpdate`, `JournalSegment`, `AppendResult.compacted`, `encodeEnvelope`'s arguments and `migrate`'s `migrationDigest`. `historyRecord.ts` splits `finish` into its pinning and its branding, and `historyMigrate.ts` lets the journal cross a segment it owns from a head it folded.

## Seams

| Concept | Today | After |
| --- | --- | --- |
| What a segment replays to | `replaySegment` in `readHead`; `Journal.replay`; `foldRecordedState` in `verify`; a loop in `replayAcross`; and the stored copy | one fold for the operations, `verify` and `replayAcross`. `Journal.replay` stays apart, since a cold page must not load evaluators; `replaySegment` stays for History's own segments. The law above holds the first two together, and a case over one log holds the third |
| Admission of a persisted state | `open` and `install` check; `checkpoint`, `append` and `migrate` do not | *consumes* `admitPersistedHead`, in the fold |
| Equality of persisted states | `encodeForCompare` with `sameInMemoryRedacted`, in `verify` | *consumes* `journalPersistedEqual`, made total, in `verify`, `compact` and `append`; `sameStored` only ever shortens a yes |
| Whether a value can change | not asked | *consumes* `settled` |
| A removed secret | `normalizeRedactedMarkers` in the journal; a second function of that name in `historyRedactedMarkers.ts`, read by `crossSegment` | the journal *consumes* its own one everywhere. The second stays for History's segments, which keep their markers |
| Which machine wrote a segment | whichever was passed | the recording's contract |
| The rule for a boundary's index, revision and Schema | written out in `journalOps.ts`, `journalVerify.ts` and `journalCodec.ts` | one function they all read |

No *own copy* cell is added to `packages/metakit/docs/seams.md`.
