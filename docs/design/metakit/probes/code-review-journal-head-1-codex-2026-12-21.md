**Verdict: Reject**

The implementation has several paths that break the guarantees in decision 301. The most serious is a mutation between read-back and checkpoint creation. The findings below are from static review. The concrete inputs are proposed reproductions, not executed tests.

## High

### 1. A checkpoint can record a different state from the entry immediately before it

**Files:** `src/journalOps.ts:321–335`, `src/journalEntry.ts:76–79`

`writtenEntry` establishes agreement between the recorded writes and the step result. The append then exposes that result to `collapseOnExit` before writing the checkpoint. For a state without secrets, `settledState` can return the original step result, including mutable children.

Use the `Clock` machine already in `test/journal-head.test.ts:344`, with `collapseStreamsOnExit: true`, starting at `new Date(5)`.

```ts
yield* Journal.append(s, Clock, { _tag: 'Tick', input: {} }, {
  collapseOnExit: (_, after) => {
    after.when.setTime(9)
    return true
  },
})
```

The entry changes only `n`. Its replay leaves `when` at 5. The checkpoint can start at 9 because `writeStart` checks the mutated value against its own encoding. Both segments are committed together.

**Fix:** Isolate predicate arguments from the state used to construct the commit. For mutable states, give the predicate detached values or reconstruct the checkpoint from the stored entry after the predicate runs. Add a regression that compares replay, the checkpoint start and verification following this callback.

### 2. Verification can pass with a required foreign pin removed

**Files:** `src/journalPins.ts:83–90`, `src/journalChoose.ts:52–69`, `src/journalReport.ts:64–70`

`pinnedAs` iterates only the recorded foreign names. `computePins` discovers foreign dependencies from the arm, but `chosen` never checks whether the recorded pins cover those dependencies.

**Input:** Record a single-segment stream whose arm calls a foreign operation with a stable identity. Encode the stream, replace `segments[0].pins.foreign` with `{}`, then call `verifyDecoded` with the original machine and a working foreign implementation.

The arm hash remains valid. Neither `Changed` nor `Unknown` sees the missing foreign name. The runner can reproduce the answer and the segment can be classified as `Pinned`, allowing `passed` to return true.

There is no following segment whose hash would detect this edit.

**Fix:** Compare the required and recorded foreign dependencies in both directions. A required dependency absent from the recording must prevent `Pinned`. Share that completeness check with migration's pin check. Test removal of one dependency from an arm using several.

### 3. Compaction can cross a migration that the caller never named

**File:** `src/journalCompact.ts:112–131`

The migration barrier delegates its authorization decision to the supplied array's `includes` method.

```ts
const accepted: number[] = []
accepted.includes = () => true

yield* Journal.compact(s, Named, {
  earlier: [State],
  acceptMigrations: accepted,
})
```

With the migration fixture at `test/journal-head.test.ts:703–706` and a retention floor beyond that migration, the empty array authorizes the crossing.

The same problem permits a getter on `includes` to change answers between migrations.

**Fix:** Snapshot the accepted indexes into an internally constructed collection, validating dense own data elements and safe integer indexes. Use the internal collection for membership. Test an overridden method, accessor elements and a list naming only the second of two migrations.

## Medium

### 4. A store's segment list is read repeatedly and can change the head being operated on

**File:** `src/journalSegment.ts:199–216`

`readLog` reads `segments.length` for the empty check and again on every loop iteration.

**Input:** Return a snapshot containing two genuine segments behind an array proxy. Its `length` getter returns 2 for the initial check and 1 thereafter.

The operation accepts only the first segment, retains the version belonging to the two-segment snapshot, and computes the change against the wrong head. A length that changes to zero can instead produce an accepted empty list and a subsequent defect in `headRevision`.

**Fix:** Capture and validate the length once, then read exactly that many elements. Convert unreadable snapshot fields and elements into typed log failures. Include a changing-length proxy in the existing hostile-store tests.

### 5. Retention policy validation leaves mutable values in the store

**Files:** `src/journalRetention.ts:55–74`, `src/journalOps.ts:214`, `src/journalCodec.ts:169–173`

The policy constructor freezes its containing record but retains the caller's `Option` objects. Effect's installed `Some` implementation stores `value` as a writable property.

```ts
const maximum = Option.some(100)
const policy = JournalRetention.make({ maxEntries: maximum })

// Open the stream with this policy.
Object.assign(maximum, { value: 0 })
```

The stored policy now permits dropping history that the original policy retained, without any commit or version change. A caller can also mutate the equivalent object reached through a returned snapshot.

Separately, `open` reads `options.policy` twice. An accessor can supply one policy for the undefined check and another for construction.

**Fix:** Read the policy option once. Reconstruct each numeric option from its validated primitive, freeze the reconstructed values, and use the same constructor for restored policies. Test mutation through both the original option and a returned snapshot.

### 6. Install, migration and checkpoint can exceed safe revision or segment counts

**Files:** `src/journalSegment.ts:89–92,112–124`, `src/journalOps.ts:280–287`, `src/journalCodec.ts:21–27`

Append checks its next revision and counter. `follow` increments the segment index and computes the new base revision without the corresponding checks.

**Input:** Restore a structurally valid retained checkpoint with `baseRevision: 9007199254740991`, a positive index and no entries. Install a valid write. The resulting base revision is 9007199254740992. A subsequent increment can produce the same JavaScript number.

Likewise, a retained segment with `index: Number.MAX_SAFE_INTEGER` can be checkpointed into an unsafe index.

**Fix:** Validate derived end revisions, successor indexes and successor base revisions centrally. Apply the same arithmetic rules during restoration, store reads and construction. Refuse before committing. Cover the last safe value and the first overflowing operation for every boundary kind.

### 7. Forged identifiers can create logs that the module cannot restore

**Files:** `src/journalTypes.ts:73–97`, `src/journalOps.ts:230,438`, `src/journalCodec.ts:109–119,155–157`

The constructors validate names, but the operations accept any runtime object having the expected shape.

**Input:** From JavaScript, pass `{ name: '../other' }` as the authority to `install`, with otherwise valid writes. The segment constructor accepts the name as JSON text. Encoding succeeds, while restoration refuses the authority.

A forged stream handle also reaches `open` without validation. A mutable handle can subsequently change the name exposed by a stored snapshot.

**Fix:** Establish runtime ownership of handles or validate and reconstruct them at operation ingress. Use the resulting immutable handle throughout the operation. Check all operations accepting either identifier, including repeated reads of an accessor-backed name.

### 8. `replayAcross` does not establish that the supplied migration is the recorded migration

**File:** `src/journalMigrate.ts:196–219`

The implementation runs the supplied migration and compares its resulting state. It never compares its executable hash with `boundary.migration`, and subsequent crossings do not establish the supplied migration's source schema against the preceding segment before running it.

**Input:** Record migration A, which increments a field. Supply migration B with the same source and destination schemas, implemented differently but yielding the same result for this particular starting value. `replayAcross` can report `Agreed` despite different available executable hashes.

This matters because `compact` directs callers to `replayAcross` before accepting migrations.

**Fix:** Check both schema endpoints and compare the migration digest wherever the boundary provides one. Report a distinct mismatch or an unknown identity where agreement cannot be established. Test two different migrations that happen to agree on the recorded state.

## Low

### 9. The TLA+ compaction invariant repeats the condition that permits the drop

**File:** `test/tla/JournalLifecycle.tla:122–142,244`

`Drop` takes its changing branch only when `Agrees(kept)` holds. That branch updates `droppedBad` using `~Agrees(kept)`. Consequently, `NothingBadIsDropped` cannot discover that `Agrees` itself omits a required check.

**Concrete mutation:** Remove the link conjunct from `Agrees`. A segment with a broken link can then be dropped while `droppedBad` remains false.

**Fix:** Define the safety property independently of the operational decision. Preserve enough pre-drop evidence to check the required relation, or use an independent specification predicate. Confirm that removing the link check and removing checkpoint agreement each produce a counterexample.

### 10. The migration oracle does not exercise selective acceptance

**File:** `test/tla/JournalLifecycle.tla:114–120,146–152`

The model has a Boolean `accepting` that permits either every migration or none. The implementation takes a set of individually named indexes.

**Input:** Two migrations, with only the later migration accepted. The implementation must retain the predecessor of the earlier migration. Neither modeled acceptance mode expresses this case.

**Fix:** Model acceptance as a subset of migration indexes and check that every crossed migration belongs to that subset. Add the corresponding concrete conformance case.

## What I did not check

- I ran no test suites, typecheck, mutation runs, TLC or benchmarks, and made no file changes.
- I did not execute the proposed reproductions. The findings are based on control flow and the inspected dependency implementations.
- I did not exhaustively audit all redaction-plan combinations, every history codec, every schema family's admission/equality law, or every scoped test assertion. I cannot give a clean verdict on secret containment across all those paths.
- I did not review `journalVisible*.ts`, unrelated working-tree changes, or the accepted exceptions listed in the request.

The three High findings are sufficient to withhold confirmation independently of the remaining coverage gaps.