# Pre-code adversarial design review: row 301, round 1

By Codex (`gpt-6.3-astra`, read-only) on 2026-12-21, of [the note](../../metakit-journal-head-DESIGN.md) as committed in `481b07d05`. Its text is unchanged below. The note says what became of each finding.

**Verdict: Revise**

Removing the stored head is the right decision. The proposed replacement still permits compaction to destroy evidence, relies on immutable values that the current constructors do not produce, and makes restart correctness depend on information the log does not retain.

### High

#### H1. A branded recording is neither immutable nor evidence of its origin

`historyTypes.ts:233–254` freezes arrays and plain records. It skips `Date`, `Map`, `Set`, class instances and Effect wrappers. Freezing a plain record also preserves its accessors. `historyRecord.ts:385–403` publicly accepts a structurally constructed recording and brands its contents through `finish`.

Two counterexamples:

- Open a stream containing a `Date`, checkpoint it, obtain the recorded start through the store, and call `setTime` on the date. Neither recording identity nor its brand changes. A remembered head can now disagree with a fresh fold, or an established link can become false.
- Pass `History.finish` a recording whose entry has a getter returning different writes on successive reads. The freezer reads the getter and freezes the containing object. The getter remains executable.

The note's assertions at lines 34, 41 and 190 are false for today's code. `recording` even falls back to the original start when copying fails (`historyRecord.ts:89`).

**Fix:** Make the cached key an internally owned, sealed journal recording with a private immutable representation. Admit only recordings produced by closed constructors or the journal's validated restoration path. Reject failed copies. Keep mutable built-ins behind a boundary that returns fresh materializations, including through store reads, replay, migration results, callbacks and append results. Until that exists, bypass both caches for values whose immutability cannot be established.

#### H2. A link does not bind all the facts it proves

The note defines a link between two frozen segments, but its head map uses the recorded segment, and its composition argument requires a link to survive extension of the later segment. Those are different identities.

Consider `A → B`, where `B` is an install setting `count = 1`. Keep both recorded histories and replace `B.boundary.writes` with a write setting `count = 2`. A cache keyed by the recordings still finds the old link. The memory store only shallow-freezes the segment (`journalStore.ts:65`). Conversely, a cache keyed by the outer segment loses its link on every extension, store copy and ingress snapshot.

A migration link also depends on the migration definition, supplied values, foreign implementations and applicable state contracts.

**Fix:** Give the immutable segment origin its own stable identity, containing the start, boundary, predecessor reference and applicable contracts. Extension preserves that origin by construction. Cache a proof against the exact predecessor recording and successor origin, including the interpretation under which the comparison succeeded. A changed boundary must necessarily have a different origin.

#### H3. Compaction can erase evidence against a replaced start

The invariant at line 209 is stronger than the proposed algorithm.

Take a stream with a retained first segment starting at `0`, an entry that sets `count = 1` regardless of its input, and a checkpoint starting at `1`. Replace the first start with `42`. Folding still produces `1`. `proveLink` succeeds and compaction deletes the altered segment.

There is an even clearer case if the original change leaves the successor's `previous` digest unchanged. `verify` detects `PreviousHashMismatch` at `journalVerify.ts:306–313`. The proposed `compact` checks only state agreement and can delete the evidence of that mismatch.

A first retained start has no incoming boundary left to prove. No local comparison can establish its original value after that evidence disappears.

**Fix:** Require structural integrity, predecessor digest agreement and a successful admitted fold for every discarded segment, in addition to boundary agreement. Bound the invariant to detectable inconsistencies. Explicitly distinguish continuity-preserving compaction from verified-history compaction. If the requirement really is to retain evidence of every altered start, an independently trusted commitment or retained audit record is necessary.

#### H4. Warm append's admission exemption is unsound

The claimed law at line 118 is about the observed step. The journal records through another path too.

`historyRecord.ts:229–242` handles `Unobservable` by executing the transition again and synthesizing writes using `fallbackObservedWrites`. That helper reads values through `Path.get`, uses `Object.is`, and sanitizes through `sanitizeValue`. It does not use the normal observed-write preparation pipeline (`transitionObserve.ts:210–236`).

Consequences include:

- A foreign operation can execute twice and return different answers.
- The fallback can produce a whole-value write with different wire semantics from a normally observed write.
- A fallback containing an ordinary record shaped like `{ _id: 'metakit/Undefined' }` can be interpreted as the wire sentinel on replay. `sanitizeValue` only escapes reserved IDs with `rejectNonPlain` enabled (`historyEncode.ts:98–106`), which the fallback does not request.
- Applying writes with `{ plan }` skips the whole-state check performed with `{ schema }` (`transitionObserve.ts:317–394`).

An admitted live step is insufficient evidence for the admission of this other result. Discovering a bad state on the next append is too late. The current append has already committed it.

**Fix:** Require `admitPersistedHead` on the actual folded and normalized result before every commit. Optimize later by producing reusable admission evidence from the same execution that produces the stored writes, with a demonstrated preservation law covering every recording path. Eliminate the second execution on `Unobservable`.

#### H5. Raw replay, normalized execution and migration disagree about secrets

The proposal assumes one redaction kernel. There are already two.

- `journalRedactNormalize.ts:416–504` handles live secrets, markers, keyed collections, maps, unions and classes.
- `historyMigrate.ts:13,213–229` uses `historyRedactedMarkers.ts:39–105`, which tracks marker paths, traverses plain records and arrays, and does not implement the same cases.

There is also a semantic difference between a removed secret and an unknown secret. A keyed row containing a marker survives in the remembered raw fold. The next transition executes against the normalized row. A subsequent operation that replaces the row or collection can discard that marker. A checkpoint discards it deliberately. `crossSegment` uses the remaining marker paths to prohibit non-identity migration reads.

Consequently, migrating immediately after a secret write can be refused while checkpointing and then running the same migration can erase the information that caused the refusal.

**Fix:** Define whether removed secrets are actual absence or unknown data. Use one schema-directed normalization operation that can also return the necessary provenance. Preserve that provenance across checkpoints, installs, keyed changes, migration and restoration wherever it affects a later answer. Test migration before and after an otherwise redundant checkpoint.

#### H6. The envelope cannot reliably restore the changed-arm design

`journalCodec.ts:108–120` indexes machines solely by state Schema fingerprint. Equal fingerprints overwrite one another.

Construct two machine versions with the same state Schema. Version 1 accepts `Set({ value: number })`. Version 2 changes that input to `{ value: string }`, or removes `Set` entirely. The proposed append cuts a checkpoint and retains the old segment.

Passing both machines to `encodeEnvelope` or `restore` still selects one machine for both segments. One segment can fail encoding or decoding. `historyCodec.ts:310–329` also checks named rejected commands, although `finish` collects pins only from `Sent` commands.

Even cutting the checkpoint can fail earlier because `cutEmpty` hashes the preceding recording with the new machine (`journalOps.ts:163`).

**Fix:** Resolve every segment against its exact recording contract, covering command, supplied and emitted codecs as well as state. Store a definition or codec identity sufficient to resolve that contract unambiguously. Use the previous segment's contract for hashing it. Include rejected named arms in the compatibility design. Exercise removed arms and changed input Schemas through actual encode, restore, append, verify and compact.

#### H7. Migration supplied values are necessary in some cases and insufficient in others

`journalMigrate.ts:27–34,82–86` accepts an optional caller-supplied migration digest. `historyMigrate.ts:180–258` also consumes foreign implementations and checks source pins.

Two migrations can have identical source and target Schemas and different transforms. The boundary can currently omit the digest. A restarted process cannot establish which definition to run. Even an available definition and supplied value do not recover a foreign operation's historical answer.

A supplied secret that determines a retained value is deliberately unavailable after restart. Section G acknowledges this, but `compact(stream, machine, { migrations })` provides no mechanism to supply it again. A stand-in is unsafe if a guard, refinement or foreign operation depends on the original secret.

There is another restart problem after compaction. The first retained segment can itself be a migration. A future envelope must remain encodable and decodable after its predecessor and migration definition have been retired.

**Fix:** Choose one of two explicit contracts.

1. Persist a deterministic migration proof recipe with a computed definition identity, both contracts, representable supplied inputs, foreign identity requirements and an explicit resolver for unavailable evidence. Refuse compaction when it cannot be reconstructed.
2. **Preferably**, treat migration as an authoritative persisted state replacement, with its source commitment and declared provenance. Require independent migration verification only for a claim that the transform was correctly executed.

The second design avoids replaying arbitrary deployment code during routine retention. It requires a narrower and explicit migration guarantee.

#### H8. The proposed position does not version compaction or the complete snapshot

`{ revision, segmentIndex }` is sufficient to serialize head-changing operations if both fields are derived from the actual read, increment safely and are compared atomically. It does not change when compaction advances the floor.

Server A reads a snapshot with ten segments. Server B compacts it to two. Server A's cached snapshot still has the same position. Following line 153, A can return compacted revisions, retain obsolete evidence and make decisions using a stale `entriesSinceCompact`.

`truncateBefore` currently has no expected position (`journalStore.ts:49–57`). Its implementation resets the counter to zero (`journalStore.ts:179–209`). A concurrent append can therefore be omitted from the counter. The subtraction in `journalOps.ts:254` can also report the wrong number of dropped segments when another operation opens segments.

There is a separate lost-update hazard in carrying over `expectedRev ?? snap.headRevision` from `journalOps.ts:143`. A caller-supplied future revision must never replace the actual read position in the commit comparison.

**Fix:** Introduce one monotonic, store-issued snapshot generation, changed atomically by every successful mutation, including truncation. Compare the generation of the snapshot actually read. Treat the caller's expected revision as a separate precondition. Return the actual committed delta from the transaction. Require safe integer arithmetic or a non-overflowing generation representation.

#### H9. Restoration creates a public route from arbitrary text to trusted History brands

The statement at line 134 that text prevents callers from supplying their own values is incorrect. Anyone can construct JSON representing a schema-valid history that never ran.

If `Journal.restore` returns ordinarily branded `Recorded` histories, those histories can subsequently reach `History.replay`, `cut`, `adopt` and `crossSegment`. That changes the public meaning of the History brand documented in `history.ts:5–9` and `historyTypes.ts:208–209`.

JSON protects against accessors inside a successfully parsed document. It establishes no provenance.

**Fix:** Separate structural validation, journal ownership and execution provenance. Restore into a private journal representation accepted by journal operations. Keep arbitrary restored bytes incapable of minting the ordinary run-produced History brand. A store's authority to select its log should be explicit at the store integration boundary.

### Medium

#### M1. Pin comparison has three competing meanings

`historyRecord.ts:346–381`, `historyWitness.ts:322–415` and `historyMigrate.ts:103–137` do not implement identical pin semantics.

For example, `checkIdentity` considers absent foreign identities on both sides equal and can report `Pinned`. `pinsMatch` tolerates a missing recorded foreign identity when the expected identity is present. Missing arms are skipped by `computePins`. All three foreign-operation scans need review for operations appearing only in `ensures`, which is explicitly removed before traversal.

A changed implementation without a usable identity cannot support the claim that definitions stayed unchanged.

**Fix:** Produce one structured pin comparison with explicit equal, changed, missing and indeterminate outcomes. `extend`, `verify` and migration consume that result under their respective policies. Preserve old pins exactly. Never upgrade missing evidence into a successful identity claim.

#### M2. The proposed fold law needs sharper preconditions

Incremental folding is mathematically equivalent to folding from the start **when it uses the identical immutable initial state, entry sequence, interpreter, plan and entry boundaries**. That part of the proposal is sound.

It does not establish agreement among the current readers:

| Reader | Current behavior |
|---|---|
| `historyMigrate.ts:79–100` | Raw fold with observed plan |
| `journalReplay.ts:126–160` | Lowered interpreter with initial and final holding |
| `journalVerify.ts:201–217` | Normalizes and checks after each admitted entry |
| `journalMigrate.ts:147–165` | Applies writes with full Schema checking |
| `historyReplay.ts:57–77` | Applies writes with full Schema checking |

`applyObserved` also creates a per-call removed-row tracker (`transitionObserve.ts:327`). Flattening several entries into one application can change keyed membership semantics.

**Fix:** Extract one entry-fold driver with explicit interpreter and admission policies. Preserve entry boundaries. Test keyed removal and reinsertion, rename plus field changes, replacement after redaction, zero writes, zero entries and schema-plan changes. Compare every prefix across all readers, with cold and warm execution.

#### M3. `verify` still has unreported failure paths and weaker coverage than claimed

Admitting stored starts fixes the specific refusal described at line 126. It does not make the entire verifier total.

- `historyWitness.ts:51–64` calls `Schema.encodeSync` without a failure channel.
- `journalVerify.ts:411–427` takes the runner's final state and substitutes a stored fold only for certain partial results.
- `historyVerify.ts:274–280` catches a failed tainted fold and continues.
- A single machine is used for all versions at `journalVerify.ts:461–498`.

An exceeded budget, missing arm, failed runner, skipped secret or unavailable migration does not establish a verified predecessor state. The statement that everything after `givenStart` is rerun is too strong.

**Fix:** Make persisted comparison return a typed result. Distinguish a proved match, mismatch and unavailable comparison. Carry an explicit successful-fold result instead of using `undefined` as the absence of a predecessor. Resolve contracts per segment. Report verification coverage separately from the given starting point.

#### M4. `readLog` leaves structural holes

The reasons at lines 87–92 omit several cases:

- The returned stream differs from the requested stream.
- A non-initial boundary has index zero.
- A later segment changes state Schema without a migration.
- A branded history is `Generated` or `Authored` instead of `Recorded`.
- An entry count or index causes unsafe revision arithmetic.
- A restored recording lacks a pin for an executed arm.
- Store policy or nested boundary data changes across reads.

`journalCodec.ts:334–379` currently allows a first checkpoint or install without checking its index, and only checks adjoining state pins for migration boundaries.

**Fix:** Share one structural log parser among store ingress, restore, decoded verification and replay selection. Validate the stream binding, origin, continuity, safe arithmetic, boundary contracts, pins and policy. Snapshot nested values once before interpreting them. Keep malformed log structure distinct from an unverifiable semantic claim.

#### M5. The wire amendment needs an actual codec and upgrade policy

The new `supplied` field cannot safely be described as data that is decoded when used. Its schema, secret treatment and representation must be known when it is written and validated.

`journalCodec.ts:123–174` currently encodes migration boundaries without a migration definition. `historySchema.ts:53–99` reads limits and string properties repeatedly, so a TypeScript `string` annotation alone does not enforce a primitive string at hostile JavaScript ingress.

The note also incorrectly says envelope encoding computes all three revisions today. `journalCodec.ts:172,184–185` copies them from the snapshot.

**Fix:** Specify the exact `@2` wire schema, bounded primitive-text ingress, validated limits, strict field rejection, escaping, secret handling, definition resolution and failure behavior. Require a typed refusal or explicit conversion for `@1`. Do not silently manufacture missing migration evidence. Include re-encoding after compaction in the wire tests.

#### M6. The performance evidence does not support the stated complexity

The benchmark at `bench/journal-append.ts:74–88` replaces `commit` with a function returning the original snapshot. Its cold case removes the cached head from the same object graph. It measures neither durable restoration nor the new cache design.

Even accepting the note's measurements:

- A fresh 1,000-entry counter append costs approximately 47 ms decoding, 6 ms folding, admission, ordinary append work and persistence. The stated 53 ms excludes several of these.
- The cart incurs approximately 65 ms folding plus 50 ms admission before the remaining work.
- A fresh-object store pays those costs repeatedly.
- `readLog` scanning all retained segments costs at least linear time in segment count. Deep snapshotting all entries costs linear time in retained log size.
- `finish` already scans the growing segment. Repeated appends without a segment bound accumulate quadratic work.
- Repeated failed compactions can revisit the same prefix indefinitely.

A checkpoint interval bounds the last fold. It does not bound envelope decoding or validation of the retained prefix.

**Fix:** State separate costs for retained bytes, segment count, head entries, state size and durable writes. Measure real commits, a genuinely restored store, alternating servers, repeated failed compaction and a fixed checkpoint interval with a growing retained log. For scalable storage, support an immutable sealed prefix plus an independently readable head and transactional generation.

#### M7. Refused appends and automatic checkpoints need one atomic transition specification

`journalOps.ts:287–295` currently returns before committing a refusal when `keepRefused` is false.

If a definition change causes a pre-append checkpoint, then the attempted step refuses, does the checkpoint persist? The proposed `commit` shape permits several answers. A changed definition plus an admitted append plus an automatic checkpoint can also require two newly opened segments in one operation.

`collapseOnExit` receives actual state objects at `journalRetention.ts:78–89`, creating another alias and mutation opportunity.

**Fix:** Plan the complete operation privately. A discarded refusal produces no log change, no new pins, no link published to an externally reachable origin, no counter increment and no automatic compaction. An admitted or retained refusal commits the entire ordered change atomically. Give predicates isolated state materializations.

#### M8. The seam table understates the number of independent answers

The proposed table at lines 216–228 overlooks the two redaction implementations, the fallback observation path, the three pin comparisons, the two observed interpreters and the distinction between stored fold and runner state.

The assertion that there are no new *own copy* cells is premature. `packages/metakit/docs/seams.md` currently records shared marker recognition. It does not establish shared normalization or persisted-state admission.

**Fix:** Add explicit seam rows for persisted replay, redaction normalization and provenance, recording-contract identity, persisted equality, origin continuity and revision arithmetic. Put the fold driver and normalization in evaluator-free leaves where possible. Retain independent interpreters only with an explicit differential law and the required decision record.

#### M9. The proposed TLA+ invariant cannot establish restart equivalence as written

The existing model represents one counter and one cached value. The conformance test combines checkpoint and compaction at `tla-conformance-journal.test.ts:165–166` and deliberately fixes `keepRefused: false`.

The new claim that every action ends identically with links remembered or forgotten contradicts section G, where a warm migration link permits compaction and a forgotten link requires unavailable migration code or secrets.

**Fix:** Model two readers, independent cache state, snapshot generations, pending commits, floor movement, migration evidence availability and distinct checkpoint/compact actions. Require identical results when the same evidence is available. Otherwise require that unavailable evidence can only cause refusal, never an unjustified truncation. Include mutations for stale truncation and reuse of a link under changed boundary data.

### Low

#### L1. Item 75 would still contain two designs

The amendment table does not cover all references to the old contract.

`metakit-construction-DESIGN.md:905,926,1019,1041–1042,1069,1090,1101` still references cached-head recovery, the old commit variants, mutation 15 or the old admission guarantee. Decision 293 A also mandates the old recovery and cached-head verification contract.

**Fix:** Amend the active requirements, acceptance matrix, mutation inventory and decision 293 together. Keep historical review findings explicitly historical. Replace mutation 15 with a test that a validly branded but inconsistent checkpoint cannot be compacted away.

#### L2. Several descriptions of today's implementation need correction

- Line 34 describes recursively immutable branded histories, which `brandHistory` does not produce.
- Line 41 implies `recording` always copies the resumed state. `journalOps.ts:273` substitutes the separately obtained state after constructing the recording.
- Line 134 says decoded logs cannot be used at all. They can already be verified through `verifyDecoded`.
- Line 193 says encoding computes revisions today. It copies them.
- Line 220 describes the verification fold as the general mechanism. It is a fallback for selected partial runs.
- Line 159 implies that admitting a folded head necessarily detects a refused start. A subsequent unconditional write can repair an invalid start before final admission.

**Fix:** Correct the claims and turn each material distinction into a regression fixture.

### Recommended design

Adopt the removal of the stored head. Revise the rest around four invariants.

1. **One owned log representation.** Immutable segment origins, immutable recorded entries, explicit recording-contract identities and no publicly accessible mutable internals.
2. **One persistence fold.** Apply stored entries through a shared driver, normalize through one kernel, and admit the actual persisted result before committing. Cache only demonstrably stable facts.
3. **One transactional generation.** Every mutation, including compaction, compares and advances the generation. Revision remains the application's logical position.
4. **Explicit evidence levels.** Restoration establishes structural validity. Compaction establishes the specified continuity guarantee. Verification establishes the scope of execution agreement it actually checked. Migration evidence has a defined lifetime and failure mode.

The first implementation should work correctly with both weak maps disabled. Introduce each cache only after demonstrating that enabling it cannot change any accepted result or erase any required evidence.

### Not checked

This was a static design review against the working tree, which already contained concurrent modifications, including `historyMigrate.ts` and `seams.md`. I did not independently reproduce the issue reports, inspect their GitHub discussions, run benchmarks, execute hostile-JavaScript probes, run TLC or run the test suite. The performance figures are the note's measurements. No files were edited.
