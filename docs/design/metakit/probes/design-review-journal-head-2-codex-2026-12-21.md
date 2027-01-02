# Pre-code adversarial design review: row 301, round 2

By Codex (`gpt-6.3-astra`, read-only) on 2026-12-21, of [the note](../../metakit-journal-head-DESIGN.md) as revised after [round 1](./design-review-journal-head-codex-2026-12-21.md). Its text is unchanged below. The note says what became of each finding.

**Verdict: Revise**

Removing the stored head, eliminating cached boundary proofs, treating migrations as authoritative replacements, and introducing a store-issued version are all sound decisions. I would keep them. The remaining blockers concern ownership, admission, and the ability to restore a log produced by a legitimate sequence of operations.

### Round 1 findings

| Finding | Closed? | Assessment of the revision |
|---|---|---|
| H1 — Mutable recordings | **No** | The step copier deliberately reuses mutable MetaKit-owned objects. A `Date` obtained from an earlier step can enter a recording by reference. The recording also remains publicly reachable. |
| H2 — Insufficiently bound links | **Yes** | Removing links eliminates the stale-proof problem. Section D recomputes the relevant facts. |
| H3 — Compaction erasing evidence | **Partly** | The predecessor hash closes the original overwritten-start example. The guarantee still depends on stable inputs throughout compaction and a sound persisted equality predicate. |
| H4 — Append admission exemption | **No** | The comparison catches ordinary divergent writes. Neither equality predicate establishes that the actual folded value passed admission. `sameStored` also accepts values the specified persistence predicate distinguishes. |
| H5 — Redaction and migration disagreement | **Partly** | Actual absence and Schema-based migration restrictions resolve the checkpoint-dependent rule. The existing journal normalizer has incomplete union-selection semantics, and the independent replay reader needs an explicit per-entry normalization requirement. |
| H6 — Recording contracts and restart | **No** | Per-recording contracts fix warm encoding and predecessor hashing. Named rejected commands evade the compatibility check, and empty or partially pinned segments make restoration ambiguous. |
| H7 — Migration evidence | **Yes** | Section D adopts the preferable contract from round 1. Migration starts are authoritative, provenance is recorded, and compaction makes no execution claim. |
| H8 — Compared position | **Yes, with a specification correction** | A store-issued generation solves the lost-update race for every committing pair, provided it advances atomically without reuse. Automatic compaction and no-op behavior need precise transaction semantics. |
| H9 — History provenance | **Yes** | Separating journal ownership from the History brand closes the new restoration-to-brand route. Existing weaknesses of public `History.finish` remain outside this decision. |

### High

#### H1b. The step copier cannot establish exclusive journal ownership

Section B promises that copying through the existing step copier leaves nothing a caller can reach. The copier explicitly provides a weaker guarantee.

- `stateCopyBuiltins.ts:107–145` reuses sets, maps and dates when `ours.has(value)` and their contents permit reuse.
- `stateCopyForms.ts:239–245` can reuse a `Redacted`.
- `stateCopyForms.ts:378` can reuse a class instance.
- `copyWalk.ts:189–191` distinguishes permanently settled values from other values that MetaKit has previously copied.

Consider this sequence.

1. An application obtains a successful machine step whose state contains a `Date`.
2. It passes that state to `Journal.open`.
3. The journal uses the step copier. The date already belongs to `ours`, so the copier can retain it.
4. The application calls `setTime` on the date it retained.

The recorded start changes without a store commit. No direct access to the store was required.

There is a second route even with a fresh ingress copy. `Journal.open` currently returns the created snapshot, `Journal.migrate` returns its segment, and `Journal.replay` can return the recorded start or unchanged subtrees of it. The memory store shallow-freezes segments at `journalStore.ts:65`.

This also defeats the version guarantee. A date can change between the compactor's comparison and its commit without changing the version.

**Fix.** Give the copier an explicit ownership-transfer mode that shares only `settled` subtrees. Rebuild every other value regardless of `ours`. Use that mode at the journal boundary and wherever mutable journal data leaves it, including callbacks, runners, replay results and migration results.

Keep the authoritative recording private. A publicly accessible representation must contain either permanently immutable data or detached materializations. A private WeakMap keyed by a publicly mutable recording is insufficient.

#### H2b. A settled head does not establish a stable fold

Section C checks whether the result can change. The cache also depends on whether its **source** can change.

For example, consider a state containing an optional date.

1. The segment starts with a date.
2. An entry deletes the date, producing a settled head.
3. The journal remembers that head.
4. A holder of the recorded start changes the date to an invalid date.

A fresh fold can now refuse admission of the start. The remembered head still succeeds. The same distinction arises if an earlier mutable recorded write becomes inadmissible before a subsequent write replaces it, wherever intermediate admission is required.

There is another mutable dependency. `journalRedactNormalize.ts:348–361` caches and publicly returns the normalization plan. Its nested fields, member arrays and nodes are ordinary mutable JavaScript objects. `journal.ts` exports `redactedPlanOf`. Changing a returned plan can change subsequent normalization without changing recording identity.

**Fix.** State the cache invariant over the entire computation.

- The recording and its relevant interpretation remain immutable.
- The exact contract used for the fold remains fixed.
- The cached result is settled or inaccessible to mutation.
- A cache hit preserves both successful results and refusals of an uncached fold.

Enforce the first two by construction. Freeze or privately encapsulate the compiled plans. Until that holds, disable the optimization for recordings with mutable dependencies.

Remembering only settled results is a reasonable additional restriction. It cannot carry the proof by itself.

#### H3b. `sameStored` is not a sound shortcut for the specified persistence equality

Section C and the seam table assert that `sameStored` only shortens a positive answer. The existing definitions disagree.

`storedSame.ts` compares sets as unordered bags and maps without regard to iteration order. It delegates non-plain objects to `Equal.equals`.

Consider two sets containing the same numbers in opposite insertion orders. `sameStored` accepts them. A JSON array representation preserving iteration order distinguishes them. Canonical object-key sorting does not reorder arrays. The same problem applies to maps encoded as entry arrays.

The class branch is more general. A `Schema.Class` can implement Effect equality that compares an identifier while its persisted fields include additional data. `sameStored` has no Schema argument with which to distinguish that case.

In the other direction, `historyWitness.ts:80–122` implements `sameInMemoryRedacted` using native `Map.has(k)`. Two independently decoded maps with structurally identical object keys need not share those key identities. A valid checkpoint can consequently become incomparable or unequal after restart, even when its encoded representation agrees exactly.

This breaks two design claims. The fast and slow comparisons need not agree, and restarting can change whether a legitimate compaction succeeds.

**Fix.** Define one Schema-directed persistence equivalence, including collection ordering, object-keyed maps, classes and absence. Give it an identity shortcut for shared immutable subtrees. Add other shortcuts only where they imply the full predicate for the relevant Schema.

Remove the unconditional `sameStored(a, b) || journalPersistedEqual(a, b)` rule.

#### H4b. Equality is being used to transfer admission without a preservation law

Even after correcting H3b, section C draws an unjustified conclusion.

> They are equal and the step's state held no secret: the step has admitted this very value.

The step admitted its returned value. The fold produced another value through another construction path.

`transitionObserve.ts:317–394` checks the whole state only when supplied with `schema`. The plan-based path reconstructs values without that check. For example, `withField` reconstructs a row through object spread. `wholeCheck.ts` independently checks declaration forms, keyed-list completeness and class structure.

The equality predicate in item 75 §1.6 was designed to compare persisted states. It does not check that both operands satisfy those representation obligations. In particular, `sameStored`'s held-list comparison checks the key field, shape and rows but omits the `whole` requirement enforced by `wholeCheck.ts`.

A second mismatch exists between live admission and wire admission. `wholeCheck.ts` uses a normal type parser, while `historySchema.ts:167–179` additionally refuses excess properties. An otherwise valid input with an extra enumerable property can survive a step and later fail history encoding. Comparing the two resulting states never inspects the command.

I did not establish an end-to-end public append producing an incomplete held list. The missing implication is nevertheless a design obligation, and the command-encoding case is independent of it.

**Fix.** Initially admit the actual normalized fold before committing it. Require the new entry to satisfy the recording codec's admission obligations as well.

For the optimized implementation, let the journal reuse admission evidence only for an identical admitted value, or introduce a checked reconstruction operation whose preservation law covers the relevant write forms. A semantic comparison alone is insufficient evidence of admission.

This changes the proposed performance target. The benchmark should compare the sound versions of the algorithm.

#### H5b. A changed machine can accept the old hash and produce an unrestorable log

The revised compatibility test misses an existing asymmetric codec rule.

- `historyRecord.ts:385–403` collects pins from `Sent` commands.
- `historyEncode.ts`, in `encodeValue`'s `Recorded` case, writes a `Rejected` command's optional arm name without looking up its codec.
- `historyCodec.ts:310–329` requires that a named rejected arm exist and be allowed in the recording's mode.

Concrete sequence:

1. Machine A has arms `Set` and `Inc`.
2. A malformed `Set` input produces a retained `Rejected(Some("Set"))` entry.
3. Machine B removes `Set` and keeps `Inc`, with the same state Schema.
4. Append `Inc` under B.

There is no old `Set` pin to change. Encoding the rejected entry under B produces the same bytes, so the old-entry hash comparison can pass. The longer recording acquires B as its contract.

Encoding the envelope succeeds. Restoring it with B fails because `Set` is missing. Adding A to the resolver can leave both machines matching the `Inc` pins.

**Fix.** Compatibility must cover every contract dependency of historical decoding, including named rejected commands and mode restrictions. Have one recording-contract function enumerate those dependencies for encoding, decoding, extension and restoration.

A hash of the bytes produced by the new encoder is useful evidence, but it does not establish that the new decoder accepts those bytes.

#### H6b. The restoration rule rejects ordinary rolling deployments

Section F's resolver has a counterexample requiring no opaque operations, malformed data or unusual Schemas.

1. Machine A records an entry using `Set(number)`.
2. An automatic checkpoint opens an empty segment.
3. Machine B changes `Set` to accept a string.
4. The server restarts with both machines available.

The old segment identifies A. The empty segment has only the state pin. Both machines match all of its pins. Neither is the sole machine with that state Schema.

The resolver refuses the log immediately after a successful checkpoint.

An empty segment is not special here. A segment using only an unchanged `Inc` arm has the same ambiguity. Rejected-only segments and opaque arms increase its frequency.

The proposed advice to keep old machines available actually creates the ambiguity.

**Fix.** Resolve the **recording contract needed by that segment**, independently of the identity of the entire machine.

For an empty segment, the state contract suffices. For a nonempty one, resolve the codecs and mode requirements of the dependencies identified in H5b. Multiple machines are acceptable when they induce the same required contract. Refuse genuinely distinct interpretations.

If the existing wire cannot distinguish interpretations that matter, introduce a versioned contract identity or a trusted per-segment resolver. Do not promise unconditional restart equivalence under the current pin-selection rule.

The extension rule must also treat an unavailable old-entry encoding under a candidate machine as a reason to cut a segment, provided the original contract still encodes it.

#### H7b. The proposed redaction kernel can leave a live secret present

The revision correctly chooses actual absence as the journal's semantics. The existing normalizer cannot establish that property for every Schema shape it accepts.

`journalRedactNormalize.ts:150–167` collects literal properties for a union matcher independently of whether those properties are required. `matchesUnionMember` at lines 364–374 then requires every literal property to be present.

Consider a union containing these two members:

- A struct with an optional literal `kind: "private"` and a required `secret: Option<Redacted<string>>`.
- A struct with a required literal `kind: "public"` and a public field.

A value containing the secret and omitting the optional discriminator belongs to the first member. The normalizer's matcher can reject that member because `kind` is absent. Members without redaction plans are omitted from the compiled redaction union. The value can consequently emerge unchanged.

Checking that result against the original Schema does not detect the failure. A present secret is a valid live value.

This also undermines the rule that every append starts from a state whose secrets are absent.

**Fix.** Make normalized absence an explicit postcondition of the persistence kernel. Use Schema-consistent union selection, handling optional literals and overlapping members. Where selection cannot establish a safe normalization, refuse by name.

Require the independent replay interpreter to normalize the start and every entry, including the same union rules. Its current implementation at `journalReplay.ts:126–160` normalizes only at the end.

### Medium

#### M1b. Compaction needs an explicit guarantee about boundary metadata

Section D is a good local continuity algorithm once H1b–H4b are resolved. It is important to state what integrity it establishes.

The predecessor hash is a **history hash**. `historyEncode.ts` hashes the recorded payload, excluding the journal boundary, segment index and revision metadata.

Consider an installed boundary whose authority is changed from `billing` to `admin`, leaving the writes unchanged. The recorded hash, resulting state and adjacent revision equations are unchanged. Section D accepts the boundary. An installed boundary can also be replaced with a same-Schema migration boundary at the same revision offset, changing which state comparison is required.

That latter replacement requires no alteration to the recorded histories or their hashes.

**Fix.** Either explicitly place boundary kinds, authority and provenance inside the trusted store contract, and narrow the integrity statement accordingly, or commit the complete segment origin into the chain.

I would choose the narrower guarantee for this work, provided its documentation and TLA+ invariants say exactly which facts remain authoritative. The current section H exclusion about rewriting every subsequent hash does not describe this case.

#### M2b. Automatic compaction has two competing transaction descriptions

Sections A and E promise one planned commit. Section D promises that failed automatic compaction is retried after another `compactEvery` entries.

The proposed update contains `appendedEntries` and `dropBefore`, but no explicit failed-attempt or counter-reset semantics.

Take `compactEvery = 10`. The tenth append succeeds, continuity checking refuses the automatic compaction, and nothing is dropped. If the store computes the counter as today's implementation does, it becomes 10. The next append immediately meets the threshold again.

**Fix.** Specify the transaction as a pure plan over the candidate post-append log.

- Determine extension, opened segments and the candidate revision.
- Evaluate retention against that candidate.
- On a continuity refusal, retain the entire candidate and record the failed attempt in the counter semantics.
- Commit the complete replacement and counter transition under the original version.
- Expose the compaction result only if that commit succeeds.

Define the no-eligible-floor case separately. The store should not infer retention semantics independently from the operation planner.

#### M3b. The race property applies to mutations, not every pair of operations

With a nonrepeating generation and one atomic compare-and-commit, the following matrix is sound. Each cell describes two operations planned from the same existing snapshot.

| First / second | Append¹ | Checkpoint | Install | Migrate | Compact² |
|---|---|---|---|---|---|
| Append¹ | Conflict | Conflict | Conflict | Conflict | Conflict |
| Checkpoint | Conflict | Conflict | Conflict | Conflict | Conflict |
| Install | Conflict | Conflict | Conflict | Conflict | Conflict |
| Migrate | Conflict | Conflict | Conflict | Conflict | Conflict |
| Compact² | Conflict | Conflict | Conflict | Conflict | Conflict |

¹ Includes retained refusals, changed-arm checkpoints and automatic checkpoints.  
² A compaction that changes the snapshot.

A discarded refusal and a compaction with nothing to drop can both return successfully without committing. Reads can also return a snapshot that was current when read. Two concurrent opens require atomic create-if-absent.

The proposed version is a number. After unsafe integer arithmetic, incrementing a number need not produce a different value. `JournalConflictError` at `journalTypes.ts` currently describes only revision conflicts, which cannot explain a compaction-only conflict.

**Fix.** Specify an opaque, nonrepeating store generation or checked safe-integer advancement with exhaustion refusal. Require an atomic read of log and generation. Distinguish conditional revision failure from generation conflict. Model no-op operations and concurrent creation explicitly.

The caller's `expectedRevision` is correctly separated from the store generation in the revision.

#### M4b. `restore` needs explicit pin-coverage validation

Section E's structural failure list omits missing executed-arm pins.

`historySchema.ts:288–297` defines the pin dictionaries structurally. `historyMigrate.ts:180–205` independently checks that executed arms have recorded pins. `historyWitness.ts:322–415` interprets missing identities under its own policy.

Consider valid envelope text with the pin for a `Sent` arm removed. The state Schema still matches a sole candidate machine. A resolver that uses the remaining pins can accept it. Extension can subsequently compute and add the missing pin from the current definition.

That manufactures historical evidence.

**Fix.** Validate the relationship between entries and pin coverage on restoration and store ingress. Distinguish an explicitly recorded unavailable identity from an absent dictionary entry. Preserve historical foreign identities and unavailable pins exactly. Never fill an absent historical pin from the current deployment.

Section B should also say that matching two unavailable hashes proves no definition identity. An opaque arm may remain unpinned, but the design cannot claim its definition stayed unchanged.

#### M5b. Verification needs separate recording and execution contracts

Section G says hashes use recording contracts while entries run with the supplied machine. That separation is useful. The current verifier also derives several other decisions from the supplied machine.

`journalVerify.ts:194–217` derives the state codec, checker, normalization AST and observed plan from one machine. `historyVerify.ts:164–173` similarly derives state comparison and taint information from the runtime machine.

A retained pre-migration segment can have a completely different state Schema from the current machine. Checking its start with the latter can produce `StartRefused` for a perfectly valid historical state.

There is also a representation gap. `decodeEnvelope` returns `RecordedData` without journal ownership. Section G does not explain how `verifyDecoded` obtains the per-segment contracts required for predecessor hashing.

**Fix.** Resolve recording contracts for both owned and decoded logs without granting decoded histories ownership or execution provenance. Use them for historical admission, folding, normalization, boundary comparison and hashing. Select the execution machine separately, reporting unavailable or changed execution contracts explicitly.

Carry the stored fold result independently of runner success. A runner that exceeds its budget or encounters a missing arm must not supply the predecessor state used to establish continuity.

#### M6b. The install amendment drops an existing agreement requirement

Section E requires admission of both the live install result and the start reconstructed from stored writes. Section D subsequently compares the stored writes to that start.

Those checks can all succeed if sanitization changes a non-secret field from `1` to `2`, with both values valid under the Schema. The live result says `1`. The log, replay and compaction consistently say `2`.

Item 75 §1.6, lines 327–337, explicitly requires agreement between the normalized live result and reconstructed stored result. Its mutation 4 covers this case.

**Fix.** Retain the existing install agreement law. Admit both results and compare them using the corrected persistence predicate before committing. State that requirement in section E and the item 75 amendment table.

#### M7b. The fallback comparison does not establish single execution

`transitionObserve.ts:210–236` can complete evaluation successfully and subsequently report `Unobservable`. `historyRecord.ts:229–242` then invokes the transition again.

The earlier foreign-operation fixture being rejected by secret-flow analysis is useful evidence about that fixture. It does not remove the second execution. `transitionObserveDomain.ts` identifies dates, maps, classes and other non-secret values outside the observed wire domain. `historyFlow.ts:71–83` skips secret-flow analysis where there are no redacted paths.

A transition with a date write and an independent foreign computation therefore deserves a separate analysis. Comparing the fallback writes with the second execution's result cannot establish agreement with the first execution.

**Fix.** Preserve the successful evaluated result internally when observation becomes unavailable. Derive fallback writes from that result, or refuse recording. Remove the second evaluation from the shared recording path.

`journalVisibleCore.ts` contains the sibling fallback and should consume the same execution decision when that concept changes.

### Low

#### L1b. The performance claims need the corrected ownership and admission costs

Section F's next-append estimate excludes the additional copying needed for exclusive ownership, compatibility checks after a deployment, and admission where equality cannot transfer evidence.

The statement that compaction costs one fold and hash per segment once in its life also excludes unsuccessful attempts, generation conflicts and retries.

**Fix.** Keep the existing numbers as component measurements. Make warm, cold, alternating-server, changed-machine and failed-compaction costs acceptance measurements of the revised implementation. Include the cost of an increasing retained segment count in `readLog`.

#### L2b. The proposed formal invariant needs a stable source

The planned `JournalLifecycle` invariant says a remembered head equals the fold, while the environment can replace retained starts.

Replacing a recording with a new owned identity invalidates the cache naturally. Changing a mutable value inside an existing recording does not. Those are different model actions.

**Fix.** Model immutable recording identity explicitly, including the contract that interprets it. Either exclude in-place mutation by construction or include it as an environment action until the ownership design rules it out. Model restoration ambiguity and unavailable comparison as refusal outcomes.

### Decisions I would retain

- **Migration starts as given.** This is the right contract. `givenAt` and `givenStarts` make the limitation visible. A migration's computed digest identifies a definition where available. It does not establish historical execution.
- **Fresh continuity checks at compaction.** With stable recording inputs, admitted folds, predecessor agreement and corrected boundary equality, section D establishes the intended local state-continuity property without deployment code.
- **One versioned commit.** The generation design works across all pairs of committing operations.
- **Separate journal ownership and History provenance.** This removes a significant trust-boundary problem.
- **Automatic segment cuts on incompatible changes.** Keep the behavior and strengthen the compatibility and restoration rules.

**Leave to implementation and tests:** safe-integer edge cases, exact error paths, duplicate machine candidates, zero-entry segments, keyed removal and reinsertion, primitive-text checks, cache-clearing differential walks, and the complete race matrix once the transaction rules are settled.

### What I did not check

This was a read-only source and design review against the shared working tree, which already contained changes including `historyMigrate.ts`. I read the revised design, decisions 301 and 302, the first review, the requested journal and history sources, and relevant supporting copier, codec and Schema code.

I did not run the test suite, benchmarks, mutations or TLC. I attempted small read-only Effect probes, but the environment denied access to the installed Effect runtime. The collection and optional-union examples therefore remain source-derived counterexamples rather than independently executed reproductions. I did not inspect the GitHub issue discussions or independently reproduce their original reports.

No files were edited.
