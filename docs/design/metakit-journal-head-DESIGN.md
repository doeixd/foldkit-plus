# The journal's head is what its log replays to

**Status (2026-12-22).** Decided as [row 301](./metakit/decisions/301.md) for `#928` and `#930`; built, with the repairs of the fifth and sixth reviews of its code held for approval ([item 80](./metakit/workstreams/W12/item-80.md) lists what is open until then). The design was reviewed three times by the other model family: *revise* ([round 1](./metakit/probes/design-review-journal-head-codex-2026-12-21.md)), *revise* ([round 2](./metakit/probes/design-review-journal-head-2-codex-2026-12-21.md)), *adopt with changes* ([round 3](./metakit/probes/design-review-journal-head-3-codex-2026-12-21.md)). The changes are written in below, and "What the reviews changed" says where each finding went. It amends [item 75 §1.6](./metakit-construction-DESIGN.md).

## The problem

A journal is a list of segments. A segment holds a start state and the entries recorded since; replaying it (applying each entry's stored writes to the start) gives the state it ends in. A `JournalStore` keeps the segments and, beside them, `headState`: a copy of what the last segment replays to.

The operations read the copy. With a log that replays to 1 and a copy that says 0, `checkpoint` starts a new segment at 0, `compact` drops the segments that said 1, and `verify` passes on 0. The evidence is gone and the check accepts the result.

The class is a copy that could be worked out, read as the truth (row 302 C). In the journal it has these members:

| Copy | Its truth | What goes wrong |
| --- | --- | --- |
| `StreamSnapshot.headState` | replaying the last segment | `#928` |
| the same field, beside segments nobody recorded | the log's in-process brand | one `append` launders a log that `replay` refuses as `unbranded` (run) |
| `headRevision`, `floorRevision`, `endRevision` | the first `baseRevision` and the entry counts | `replay` and `compact` choose segments by them; `encodeEnvelope` copies them |
| a checkpoint's `start`, once the segment before it is dropped | the dropped segment | nothing checks it before the drop |
| a segment's pins (the hashes of the definitions that ran its entries) | the definitions that ran them | `append` works them out again over every entry with the machine it is given, so older entries are relabelled (`#930`, run) |
| the head revision, as the version a commit compares | the snapshot that was read | a checkpoint does not move it, so an append that read before one replaces it, and leaves two segments with index 0 (run) |
| `migrationDigest`, passed to `Journal.migrate` | the migration, passed beside it | the boundary records whatever hash the caller names |
| the live values in a segment | the text a store keeps and the hash covers | a caller holding a `Date` from an earlier step moves a stored start (run); a hash or an envelope needs the machine that wrote each entry, and fails once an arm's input Schema has changed (run) |

The last row is why the first two versions of this design failed their reviews. A log held as live JavaScript is one thing in memory and another in its text, and every rule had to be kept true of both.

## The idea

**The log is its encoded form, everywhere. A state is worked out from it, and nothing is committed until it has been read back.**

### A. What a log is

A segment holds plain frozen JSON data, the same in memory as in a store's text:

| Field | Meaning |
| --- | --- |
| `index`, `baseRevision` | its place |
| `boundary` | how it began: `Initial`, `Checkpoint`, `Installed` (authority, writes) or `Migration` (its hash, the two state Schemas' hashes) |
| `previous` | the hash of the whole segment before it, boundary and place included |
| `mode`, `pins`, `start`, `entries` | as `metakit/history@1` encodes a recorded history |

`Journal.encode(snapshot)` is `JSON.stringify`, and `Journal.restore(text, limits)` parses and checks the structure. Neither takes a machine. A hash is the hash of the data. Secrets are not in it: the encoder already writes a marker for one, and a start holds the absent form.

Only two things need a machine: working out a state needs its **state Schema**, and `verify` needs the arms, to run them again. So an old log can be restored, appended to, checkpointed and compacted after an arm changed its input, or was removed, with no old code at hand.

One constructor makes the data, for the encoder's output and for restored text alike. It takes dense arrays, plain records of own data properties, text, booleans, null and finite numbers other than `-0`; the encoder already writes `undefined`, `-0` and the non-finite numbers as escaped records. So what is held is exactly what its text gives back. Anything else is refused by name before the journal owns it, a value in a place the recording format does not support (a `bigint` write today) included.

The journal accepts only segments it made or restored itself, known by identity in a private weak set. Each was built from JSON text or by our encoder and then frozen whole, so a caller can hold one and cannot change it, and a hand-made object with a getter is refused as `not-owned`. A segment is not a History: it has no brand, and `Journal.replay` is how it is read.

### B. What the store holds

A `StreamSnapshot` is the stream, the policy, the segments, `entriesSinceCompact` and `version`. The envelope holds all but `version`, which belongs to the store and is given afresh where a log is put in. The four derived fields go; `Journal.headRevision(snapshot)` and `Journal.floorRevision(snapshot)` compute two of them.

`version` is the store's own text for this state of the stream. Every change gives one never used before for that stream. A store has one way to change a stream:

```ts
commit(stream, version, {
  extended: Option<JournalSegment>,   // the last segment, one entry longer
  opened: ReadonlyArray<JournalSegment>,
  dropBefore: Option<number>,         // a segment index
  entriesSinceCompact: number,        // the new value, decided by the operation
})
```

It compares `version` and applies all of it or none. `truncateBefore` goes. `create` fails where the stream exists. A caller's `expectedRevision` is a condition of its own, checked against the log that was read, and never sent in the version's place; `JournalConflictError` says which of the two failed.

### C. One fold

One function works out a segment's state, given the state Schema:

1. Decode `start`. Decoding is the Schema's own check, so a start it refuses is refused here.
2. For each admitted entry, decode its writes, apply them, and put the absent form where a secret was.
3. Admit the result (item 75's kernel).

Secrets are made absent at each entry because that is what ran: every append steps from a state with its secrets already absent. Each state between was admitted when its entry was committed (section D); `verify` admits each of them again, and the other operations admit the start and the end. The operations and `verify` use this fold. `Journal.replay` applies writes with the evaluator-free applier, since a cold page must not load evaluators, and makes secrets absent at the same points. It takes the Schema; the variant that takes a plan without one goes, since a plan cannot decode a `Date`.

**Two questions, two relations.**

- *Do two states persist alike?* They do when their full encodings are the same canonical text. `compact` and `verify` ask it. The answer is yes, no, or cannot be encoded, and never a guess.
- *Is one value the other, to any reader?* `sameLive(a, b)`: the same kind of object, the same own properties (one left out is not one holding `undefined`), sets and maps in the same order, a keyed list of the same kind and completeness with the same rows, dates at the same time, `-0` apart from `0`. It skips a part that is one object which nothing can change (`settled`, `stateCopyMarks.ts`).

The second is needed because two values can encode alike: `Option.some('x')` and a plain record of the same shape do. A log that keeps the text and gives back the other value does not say what ran.

### D. How a step is committed

**Nothing is recorded that does not read back as itself.** A start, an input, a supplied value and an emitted record are each encoded, decoded from the data that will be stored, and compared by `sameLive` with the original, whose secrets are first made absent as its Schema says. The writes of a step are compared by what they do: applied as read back, they must give the state the step gave (step 5). Where they differ the operation is refused as `UnrecordableError`, `reads-back-differently`, naming the place. A `null` where the Schema is `NullOr(UndefinedOr(X))` is one: its stored form reads as `undefined`, and a journal does not take it until `#931` gives the two forms of their own.

`append`, on the admitted head state `H`:

1. Run the step on `H` through `History.record`, with a recording of one entry. Where something in `H` can change (a `Date`, a `Set`), the step runs on a copy read back from its encoding (`lent`), and so does a runner in `verify`.
2. Encode the entry and check that it reads back.
3. Apply the writes as read back to `H`, and make secrets absent. This gives `F`, what the log will say.
4. Take the step's own result, with secrets made absent: `A`. If that changed it, admit `A`; otherwise it is the very object the step admitted.
5. Refuse unless `sameLive(F, A)`. Whatever path recorded the writes, they must say what the step returned.
6. Commit the encoded entry.

**The caller's code never holds a value the log is written from or compared with.** A foreign operation is handed the live parts of the state it runs on, and `collapseOnExit` the state before and after. With `H` itself in their hands, a foreign operation that sets a `Date` changed both sides of step 5, and a predicate that sets one changed the checkpoint that follows (the code review found the second; both run). A state in which nothing can change needs no copy. After an append, `F` is what goes on where `A` can change. The predicate gets copies of `H` and `F`, so a secret the step wrote is absent there as it is in the log.

Step 5 is also what admits `F`. Admission is a function of what `sameLive` compares, so no check can take one and refuse the other. That is a law with its own generated test over every kind the check reads. A refused step that is kept leaves `H` as it was; a refused one that is not kept makes nothing.

A new segment's `start` is made the same way: the state is admitted, encoded, decoded, admitted again and compared, and the segment begins from the decoded value.

**What may be remembered.** A private weak map holds a head for a segment and a state Schema, only where the head is `settled`. Both things the head was worked out from are frozen: the segment, and the compiled plans, which `observedPlanOf` freezes (a caller could edit one before). It freezes only what it builds. The one thing a plan refers to and did not build is the key selector of a structured keyed list, which `Arr.keyed` froze when it was declared, and the literals of a union's tags, which are scalars; the caller's Schemas are not reached. So a remembered head cannot differ from a fold, and clearing the map changes no answer, a refusal included. A state holding a `Date`, a `Set` or a class instance is folded again each time; each caller then gets a value of its own.

**Pins never change under their entries.** A new entry's arm gives pins for that arm and its foreign operations. A pin the segment does not have is added, unless it is of a foreign operation that an arm already in the segment calls: the segment ought to have named it, and adding it now would say what nobody saw, so the entry opens a segment. `migrate` refuses such a segment. If it has the same one, nothing changes. If it has another, or has a hash where there is now none, the entry goes into a new segment after a checkpoint, in the same commit. Where the segment recorded that there was no hash (opaque code, an unnamed foreign implementation), it goes on saying so: a hash known later is never written over it, and an entry that has one starts a new segment. A pin that says "no hash" claims nothing about whether the code changed. A machine with another state Schema is refused as `schema-changed`: that is what `migrate` is for.

### E. What `compact` checks before it drops anything

For each segment it would drop, and the one after it:

1. The segment folds (section C).
2. The later segment's `previous` is this segment's hash. The hash covers the boundary and the place too, so a changed authority or kind of boundary shows.
3. At a checkpoint, the later start is the same persisted state as the fold. At an install, as the fold with the boundary's writes applied.

Otherwise it refuses with `JournalContinuityError { stream, segmentIndex, reason }` and drops nothing. It runs no transition, guard or foreign operation, and does not stand in for `verify`, which asks whether the entries are what the rules give.

**A migration's start is an exception, and is treated as one.** Row 302 C says a value that can be worked out from another is not evidence. This one cannot be worked out from the log.

- *Who vouches for it.* The process that ran `Journal.migrate`. It folded the old head, ran the migration, and admitted the result. After that, only the log's own word and the next segment's `previous` hash.
- *What a wrong one would do.* Every later state is built on it. Replay and `verify` agree with it, since they start from it, and `verify` says only `UnverifiedMigration`. The segments before it are the one thing it could be compared with.
- *Why `compact` cannot check it.* That takes the migration's code, the values it was supplied and the answers its foreign operations gave. The log has none of them, and a supplied secret may be in none of the places the log could name.

So `compact` does not destroy that evidence unasked. It works out the policy's floor, and then moves it back to the segment before the earliest migration it would cross. `Journal.compact(stream, schema, { acceptMigrations: [3] })` names the migrations the caller has looked at, by the index of the segment each one began; the floor moves past those and no others, so one appended meanwhile is not accepted unseen. The list is copied once into data; one with an accessor or a method of its own is a mistake in the program and throws. A migration's start that `compact` keeps must be one its Schema accepts, or the drop would leave no state at all. The result lists the ones it crossed. An automatic compaction accepts none. A migration that begins the first retained segment has nothing left before it: its start stays given, and no later compaction claims to have checked it.

`Journal.replayAcross`, with the migrations at hand, is the check to make first. It compares each migration's result with the stored start, before any later entry can hide the difference, says agreed, different or cannot be known, and goes on from the stored start. Each crossing also says whether the migration at hand is the one the log names, by its hash (`migration: 'Same' | 'Changed' | 'Unknown'`), since another one can give the same start for this state; one whose source Schema is not the log's is refused. Agreement shows that the migration gives this start now. With opaque code or a foreign answer it does not show what ran then.

To fold segments older than a migration, `compact` is given their state Schemas (`earlier`); without one it refuses as `schema-missing`.

An automatic compaction is decided on the log as the append leaves it, and goes in the same commit. If a check refuses, the append commits without the drop and the result says why: `compaction: Option<Result<Compacted, CompactError>>` replaces `compacted: boolean`, which hides a failure today. Every entry kept adds one to the counter, a refusal kept included, and nothing else does. The attempt is made when the new count is a multiple of `compactEvery`, so a refusal costs one attempt in every `compactEvery` appends. Dropping something sets it to 0. A count that would pass the safe integers is refused, and the policy's own numbers must be safe integers.

### F. What each operation does

`readStream(store, stream)` is the one way to a log. It checks the handle's name again and goes on with a handle of its own, since the type stops no JavaScript caller; a bad name throws, as `Journal.stream` does. It reads the store's answer once, the length of its list included, and refuses with `JournalLogError { stream, segmentIndex, reason }`: `empty`, `wrong-stream`, `not-owned`, `discontinuous` (index, base revision, or a count that is not a safe integer), `schema-changed` with no migration between, or `invalid-policy`. An executed arm with no pin entry (which is not a pin that says "no hash") is refused where a segment is restored, so none is owned. One function gives the rule for a boundary. `restore`, `readLog`, `verify` and the module that makes segments read it; three places hold a copy today. The module that makes segments also refuses an index, a base revision or an end revision past the safe integers, so no operation and no text can give one. A policy is copied with options of its own, frozen, since Effect's `Some` can be written to.

| Operation | Before it commits |
| --- | --- |
| `open` | the live start is admitted; its absent form is written as a start |
| `append`, `appendRaw` | section D |
| `checkpoint`, and an automatic one | the head is written as a start |
| `install` | the writes, copied once, name places the Schema has; the live result is admitted, and is the same persisted state as the stored writes give; that state is written as a start; each stored write is one `restore` reads back |
| `migrate` | the pins match `from`; the migration reads no secret's place except to copy it; its result is written as a start |
| `compact` | section E |
| `replay` | nothing is written; it gives an observation and not an admitted state |

"Written as a start" is the reading back of section D. An operation plans its whole change, then commits once. A refused step that the policy does not keep writes nothing at all. Two operations planned from one snapshot cannot both change it, whichever two they are. An operation with nothing to change (a refusal not kept, a compaction with nothing to drop) commits nothing and does not conflict.

`migrate` computes the migration's hash itself, and `None` where it holds opaque code. Whether a migration may read a removed secret is answered from the Schema: any read of a secret's place that is not a copy is refused. Today it is answered from the state, so the same migration is refused before a checkpoint and allowed after one.

**Making a secret absent** has two postconditions: every secret is gone, and nothing else changed. The first had a fault, fixed on its own before this is built: in a union, a member whose literal field is optional was passed over when the field was left out, and its secret stayed (run). The second is not kept today: a union member is chosen by its field names, so public data shaped like the marker can be taken for another member's secret and removed. In this change the member is chosen as the Schema's own check chooses it, a value two members read differently is refused, and a live state's marker-shaped record is data, since only decoding a stored write can give a marker.

### G. After a restart, and on a second server

Nothing above needs memory of an earlier process. A restored log is the same data as before the restart, so every operation takes the same path. The weak map only saves work.

`Journal.restore` is for the application's own store, whose place it is to say which log is the log (row 253 §5). It establishes structure and nothing about truth. Text from anyone else goes to `verifyDecoded`. Today no decoded log can be appended to or replayed.

What it costs, from the measurements below:

| | Work |
| --- | --- |
| first read | parse and check the retained text. Today's decoder, which also decodes every value, takes 47 ms for 1,000 counter entries |
| first append | fold the last segment, which decodes its start; on the 1,000-row cart, tens of milliseconds and the admission |
| next append | one step, one entry encoded and read back, and the structure of the retained segments; the list of entries is copied, not read |
| compaction | a hash and a fold for each segment dropped, and again for each refused attempt |

**After a migration, automatic compaction can go on being refused.** It is given one state Schema, the current one, so a segment from before the migration that its policy would drop has no Schema at hand, and the answer is `SchemaMissing` at each attempt until `Journal.compact` is called with `earlier`. The log grows meanwhile and nothing is lost.

**A restarted server can compact any log it can read,** given the state Schemas of the segments. **A second server** works out its own heads. After another server's write, or with a store that returns new objects on every read, it pays the first two rows again. A store avoids most of that by keeping the snapshot until the version moves; `commit` returns the one it made. A checkpoint policy bounds the fold, and compaction the parsing.

### H. What `verify` says

- It folds each segment itself, with that segment's state Schema, admits every state on the way, and carries the result across the boundary, whatever the runner did. A start the Schema refuses is `StartRefused { at }`, and an entry it cannot read `NotDecodable { entry, reason, at }`, each in its segment's `run`. Before this the first threw out of `verify` (run), and a segment with a refused start and no entries verified as `Agreed` (run).
- It runs each command from the folded state before it, never from the runner's last answer, so a secret the log does not hold is not carried on. It compares the runner's result, secrets made absent, with the folded state after it, and what it emitted with the stored records by `sameLive`, as an append reads them back.
- It checks the chain and the boundaries with the functions `compact` uses.
- It asks a runner which definitions it was made from (`Prepared.hashes`). Another definition can give the same answer for one state, so a runner whose hash for a pinned arm is not the machine's, or that gives none, is `OtherDefinitions { arms }` and runs nothing.
- It takes the current machine and, optionally, earlier ones, and picks by what the segment's entries need: the pinned arms' hashes, and any arm a rejected command names. Machines that all fit are interchangeable. Where none has the hashes it takes one with the state Schema and reports `Drifted`; where two differ and neither can be preferred, `Ambiguous`.
- A pin with no hash is reported as `Unknown`, not as `Pinned`, and does not pass. Pins are compared both ways: a foreign operation that a pinned arm needs and the segment does not name is `Unknown` too, so a name taken out of a text shows. It is an answer of its own: nothing says the code changed, and nothing says it did not.
- A log that is out of place is refused before anything is run (`readLog`, `restore`), so a boundary failure is always about what a segment holds: its link, its start, or an install's writes.
- `givenStarts` lists every start nothing before it could be compared with: the first retained one, and each migration's. `passed` is false while a segment was skipped, not decodable, ambiguous or drifted, or a migration was taken as given. A stream with no entries passes, with `totalCompared: 0`: its start, hashes and pins were checked, and there was nothing to run.

### I. What this does not catch

- A store that returns an older log, whole and consistent, everywhere. One that is only behind fails at `commit`.
- A log rewritten together with its hashes, which takes an authenticated store (row 253 §11), and a change to the last segment, which no hash covers yet.
- Code that calls the store itself, which is inside the application's trust (row 253 §5).
- A store whose fields are throwing getters: each is read once, and a throw is a defect.
- A false write in the entry of a step that is skipped for its secret: the state it gives is taken from the log, and only the next start is compared with it.
- A changed start of the first retained segment, when nothing after it depends on it. `givenStarts` lists it.
- The package loaded twice in one process: neither copy owns the other's segments, and `restore` is the way across.

## Measured

`bench/journal-append.ts` and probes over it (Windows, Node 26.5, medians, ms; the machine was shared, so read them to about a factor of two). These are parts of the cost. The build measures the whole: warm, cold, alternating servers, a changed machine, a refused compaction.

| | 100 entries | 1,000 | 3,000 |
| --- | --- | --- | --- |
| counter: append today | 1.4 | 2.4 | 13 |
| cart of 1,000 rows: append today | 4.3 | 8.6 | 17 |
| counter: hashing the segment today, which encodes it again | 6.0 | 49 | 143 |

On the cart, one patch: the step 3.1; folding its entry 0.18; making secrets absent 0.01; a full admission 50; encoding the whole state 19. An append today also freezes and pins every earlier entry again, which is why it grows with the segment. Section D records one entry and touches no earlier one. The target, on these two machines with the head remembered: a warm append no slower than today at any length. A state that cannot be remembered pays a fold each time.

## What the reviews changed

Round 1:

| Finding | Confirmed? | What it changed |
| --- | --- | --- |
| H1 a recording can be changed | run: `setTime` on a stored `Date` moves the log | at last, section A: a segment is frozen data with nothing live in it |
| H2 a remembered boundary check binds too little | from the design | boundary checks are not remembered; section E works each out |
| H3 compaction drops evidence | from the design | the hash and the fold are checked too, and the claim is narrowed (E, I) |
| H4 `append` skips admission on a law that has a second path | the double run it names is real (below) | steps 2 to 5 of section D: the stored entry is read back and compared on every path |
| H5 two answers about a removed secret | from the source | absence at every entry; the migration question is asked of the Schema |
| H6 one machine cannot encode every segment | run: an envelope with a changed input Schema is refused | encoding a log needs no machine |
| H7 a migration cannot be run again at compaction | from the design | its start is given, and dropping what it could be compared with is asked for (E) |
| H8 the compared position misses compaction | run, for a checkpoint | the store's `version` and the one `commit` (B) |
| H9 `restore` hands out the History brand | from the source | a segment is not a History (A) |

*The double run in H4.* This note's second version said it was not reproduced. That machine had been refused by the secret-flow check before any step ran, so nothing had been tested. With a machine the check admits, a foreign operation in a guard runs twice when the step writes a secret, and an admitted step whose second answer differs cannot be recorded. It is `#933`, in the recording path and not in this design. Until it is fixed the log's claim is weaker there: it records the second run truly, and does not say there was a first.

Round 2:

| Finding | Confirmed? | What it changed |
| --- | --- | --- |
| H1b the step copier shares a `Date` it made before | run | nothing live is stored, so there is nothing to share |
| H2b a head can be fixed while its source is not | from the source | the source is frozen data, and the plans are frozen (D) |
| H3b `sameStored` is not the persisted equality | run, with a set in two orders | one predicate, by encoding (C) |
| H4b equality carries admission from one value to another | from the design | the admitted value itself is kept (D) |
| H5b, H6b a log its own machines cannot restore | from the source | restoring needs no machine |
| H7b a secret left in a union | run | fixed first, with a postcondition (F) |
| M1b to M7b | | the hash covers the boundary; one planned commit and an exact counter; a version never reused; `unpinned`; a state Schema for each segment in `verify`; the install agreement kept; `#933` |

Round 3 (adopt with changes):

| Finding | What it changed |
| --- | --- |
| H1c two values can encode alike | `sameLive`, and nothing is recorded that does not read back as itself (C, D) |
| H2c which head is the log's | the order of section D; `F` is the head, and step 5 is what admits it. The review asked for the fold to be admitted or for a law that carries admission: this is the law |
| H3c public data removed as a secret | the second postcondition (F) |
| H4c `replayAcross` does not check a migration | it compares at each crossing (E) |
| M1c, M2c | persisted sameness compares whole encodings and can answer "cannot"; one constructor of the data (A, C) |
| M3c, M4c, M5c | `verify`'s own policy, what "no hash" says, how it picks a machine (D, H) |
| M6c, M7c | the floor, migrations accepted by name, the counter's rules, the version kept out of the envelope (B, E) |
| M8c | the sentence on `#933` above |
| L1c, L2c | the costs, and the seam table |

Review of the code (first round: reject; all ten accepted):

| Finding | What it changed |
| --- | --- |
| a predicate changes the checkpoint | `lent`, and its sibling, a foreign operation that changes the state it is given (D) |
| a foreign pin taken out still passes | pins are compared both ways (H) |
| `acceptMigrations` answers by its own method | copied once (E) |
| a store's length read twice, a policy's options kept, a handle by hand | each read once and rebuilt (F) |
| counts past the safe integers at an install, a migration, a checkpoint | refused where a segment is made (F) |
| `replayAcross` takes another migration that agrees | it says which one it ran (E) |
| a later append completed the pins; a runner's hashes were never read; a coerced length; the predicate changed the returned state; a mode, an identity and a revision of another type; foreign operations read twice by a migration (second round: reject; all nine accepted) | D, F, H, and each option read once and checked where it enters |
| an installed write with a field of the caller's own could not be restored; two emitted maps compared as `{}`; the runner shared the list its hashes are checked by; a failed read of the foreign operations tried again; limits, versions and pending ids (third round: reject; all eight accepted) | each write is held to the shape `restore` reads before it is stored; H; F |
| a foreign operation a reduction calls was not pinned; a bigint beside a changed field made the report a defect; a pin named `constructor`; a list of segments read twice (fourth round: reject; all nine accepted, and not reviewed again) | the collector of foreign operations; the fields named by the comparison itself; `readSegments`, which `replayAcross` asks too |
| the model's compaction invariant repeated the operation's own condition | the environment now marks what it left showing, and a compaction that ignores a link is caught; naming the later of two migrations is a step of its own |

The 36 findings grouped by class, with what holds each class now: [`metakit/probes/code-review-journal-head-classes-2026-12-21.md`](./metakit/probes/code-review-journal-head-classes-2026-12-21.md).

## Item 75, section 1.6

In the commit that builds this, so that one design is left:

| Today | Becomes |
| --- | --- |
| `readHead` admits `snap.headState` or the replayed segment; `verify` checks the cached head (`HeadStateMismatch`) | removed, with mutation 15 and its fixtures. In its place: a wrong checkpoint cannot be compacted away |
| `install` and `append` store `admitPersistedHead(live state)` | they store encoded data that was read back; the install agreement law stays and is checked at each install |
| `journalPersistedEqual`, two comparisons joined | `recordedDifference`, the whole encoding alone, with a third answer where it cannot be made. The second comparison was for markers and secrets, and neither is in a persisted state |
| `resumeRecording` for the `{ ...baseRec }` spread | not needed: a recording holds one entry |

The section's inventory rows, the acceptance matrix, the mutation list and decision 293 A name the cached head too, and change with it. This can be built before item 75, with `checkerOf(rebuilt(schema))` in the kernel's place, as `open` uses it today.

## The four questions of row 298

- **Forgery and hostile JavaScript.** A segment comes from text or from our encoder. Ownership and heads are module-private and keyed by identity. A caller's live values are copied once at the call and never stored.
- **Composition.** Four functions make a segment: `begin`, `extend`, `follow`, `restore`. Each gives the same kind of data, and the generated walk crosses them.
- **Seam duplication.** Below.
- **Wire surface.** The envelope becomes `metakit-journal@2`: `previous` moves to the segment and covers all of it, and the three derived revisions go. Entries, starts and pins keep the encoding of `metakit/history@1`. `@1` text is refused by name; nothing is guessed.

## Rejected

- **Compare a stored head with a replay on use.** It pays for the replay, so the copy saves nothing.
- **Bind a stored head by hash.** A store that writes a wrong state can write its hash.
- **Keep live values, with a stricter copier and each segment's machine remembered beside it** (the second version). It needs a rule for every kind of value that can change, a private copy beside each public one, and a way to find the machine again after a restart, which round 2 showed cannot always be found.
- **Remember which boundaries were shown** (the first version). It saves one hash and one fold for each segment.
- **Store what a migration was supplied, to run it again.** Compaction would need deployment code, and a secret or a foreign answer still could not be recovered.
- **Admit the whole head on every append.** 50 ms on the cart, for a value the step has admitted.
- **Refuse an append whose arm changed.** Every deploy that edits an arm would stop its streams.

## Tests

- *The law:* over generated walks (keyed rows, dates, sets, secrets, a union, a field left out, refusals, installs, checkpoints), these agree: the head the operations use, the head after `encode` and `restore`, and `Journal.replay`, which is asked again for every revision at the end. A fixed walk covers a changed arm, and the model's conformance walk migrations.
- *Restart:* the operations' tests run again over a store that keeps text only, and give the same answers.
- *Races:* every pair of operations that change a stream, from one snapshot; and two `open`s.
- *Conformance:* `JournalLifecycle.tla` loses the cached head, `DropCache`, `Recover` and both head-tampering actions. It gains a server that holds an older version, the store's version, `Checkpoint` and `Compact` as separate actions, a migration, `Restart`, and an environment action that puts another segment in one's place. Each step of the model is run as the public operation, and no difference is listed. Its invariants: a compaction drops nothing that disagrees with what is kept, and drops no segment a migration could be compared with unless asked; no commit succeeds against a version that has moved; a remembered head equals the fold. The eight listed differences go with the state they were about; the proof and planted faults follow.
- *Reading back:* a value of every kind the recording format supports, through real text; every pair of a table of lookalikes, in every place, by `sameLive`, and for each pair it joins, the same answer from each Schema's check and the encoder (`test/journal-same.test.ts`).
- *Mutations:* one for each check named above.
- *Performance and size:* the bench rewritten over real commits and a text-only store, before and after; the bytes of `./journal` against its unchanged ceiling.

It breaks `JournalStoreService`, `StreamSnapshot`, `CommitUpdate`, `JournalSegment`, `AppendResult.compacted`, the plan variant of `replay`, the machine arguments of the envelope functions, `migrate`'s `migrationDigest`, and the wire format. Outside `journal*.ts`: `historyEncode.ts` gives the encoding of one entry and of one state by themselves, `historyCodec.ts` their decoding, `historyRecord.ts` the pins of one entry, and `hash.ts` a domain for a segment. The History brand is not touched, and `finish` need not be split.

## Seams

| Concept | Today | After |
| --- | --- | --- |
| What a segment replays to | `replaySegment` in `readHead`; `Journal.replay`; `foldRecordedState` in `verify`; a loop in `replayAcross`; and the stored copy | one fold for the operations, `verify` and `replayAcross`. `Journal.replay` stays apart for its bundle, held to the fold by the law above. `replaySegment` stays for History's own live segments |
| The encoded form of a state, a write, a command | `historyEncode.ts` and `historyCodec.ts` | the journal *consumes* them, one part at a time |
| Admission of a persisted state | `open` and `install` check; `checkpoint`, `append` and `migrate` do not | *consumes* `admitPersistedHead` |
| Whether two states persist alike | `encodeForCompare` with `sameInMemoryRedacted`, in `verify` | `recordedDifference`, by the whole canonical encoding, in `compact`, `install`, `replayAcross` and `verify`, for states and for what a step emitted. It gives the fields that differ, so the answer and the place are one. History's own comparison stays for histories |
| Whether a value reads back as itself | not asked | `sameLive`, new: a question no kernel answers (the language's equality and `sameStored` both join values this must keep apart). The law: where it says yes, the whole check, the encoder and the evaluator answer alike |
| Whether a value can change | not asked | *consumes* `settled` |
| A removed secret | `normalizeRedactedMarkers` in the journal; a second function of that name in `historyRedactedMarkers.ts`, read by `crossSegment` | the journal *consumes* its own one everywhere, and no longer calls `crossSegment`. The second stays for History's segments, which keep their markers |
| Whether definitions drifted | `checkIdentity`; `pinsMatch` in `crossSegment` | one comparison of two pins in the journal, with the answers same, changed, missing and unknown; appending, migrating and verifying each state what they do with each. History's two stay for histories, and a table of cases holds them to it where the question is the same |
| The rule for a boundary's index, revision and Schema | written out in `journalOps.ts`, `journalVerify.ts` and `journalCodec.ts` | one function they all read |

No *own copy* cell is added to `packages/metakit/docs/seams.md`.
