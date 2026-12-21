# Pre-code adversarial design review: row 301, round 3

By Codex (`gpt-6.3-astra`, read-only) on 2026-12-21, of [the note](../../metakit-journal-head-DESIGN.md) as revised after [round 2](./design-review-journal-head-2-codex-2026-12-21.md). Its text is unchanged below. The note says what became of each finding.

**Verdict: Adopt with changes**

| Round 2 High | Closed? | Remaining counterexample |
|---|---|---|
| H1b — Exclusive ownership | **Yes** | A retained `Date` can no longer change the authoritative recording. This depends on enforcing the stated plain-JSON restriction at construction. |
| H2b — Stability of a remembered fold | **Partly** | Frozen source data and plans resolve the original problem. A remembered live step result can still differ from decoding the same recording. See H1c. |
| H3b — Unsound equality shortcut | **Partly** | Removing `sameStored` resolves the collection-order problem. Equal encodings can still represent different live values. See H1c and M1c. |
| H4b — Admission transferred through equality | **No** | Section D admits `A` and can remember it without establishing that the actual recovered `F` is admitted and interchangeable with `A`. See H1c and H2c. |
| H5b — Changed machine produces an unrestorable log | **Yes** | Structural restoration needs no machine. A named rejected command still needs an explicit verification outcome when its arm is unavailable. |
| H6b — Ambiguous restoration after deployment | **Yes** | Empty and partially pinned segments no longer require machine resolution to restore or fold. Verification still needs a resolution rule. |
| H7b — Secret survives normalization | **Partly** | The optional-literal matcher has already changed in the working tree. The new absence postcondition addresses surviving secrets, but does not prevent removal of legitimate public data. See H3c. |

The encoded log, machine-independent restoration, whole-segment predecessor hash, fresh compaction checks and store-issued version are the right design. I would retain all five.

The main correction is to make the decoded recording authoritative **during the operation that creates it**, including the choice of what may be remembered. The current proposal establishes a weaker property than its central claim.

### High

#### H1c. Equal encodings do not establish that the log records what ran

Sections C and D, lines 74–91, use equality of canonical encodings for two different questions:

- Do these values have the same persisted representation?
- Will recovering that representation give the value on which subsequent operations may safely run?

Only the first follows from the definition.

Consider a state field whose Schema admits both an Effect `Option<string>` and an ordinary struct with `_tag: "Some"` and `value: string`.

`plainOption.ts:1–5,46–60` documents the collision. The JSON codec for an Effect `Some("x")` writes the same object as that ordinary struct. The distinction between the two live forms exists in MetaKit's readers and copier.

A decoder choosing one interpretation cannot recover both originals. For either original, re-encoding the selected interpretation can nevertheless give identical canonical text.

Consequently:

1. A step produces the live interpretation `A`.
2. Reading its write back produces the other interpretation `F`.
3. `samePersisted(F, A)` succeeds.
4. A warm append can use `A`, while a restarted server uses `F`.

The same class includes unions of a `Date` and its textual representation, a bigint and its decimal string, a declared collection and its array representation, and classes whose encoded representations overlap another union member. Which particular cases the installed Effect codec accepts needs an executable probe. The design presently requires no law excluding them.

There is a second, independent hole. Section D compares only states. An arm that ignores its input, emits nothing and performs no writes can record a changed input without affecting either operand of the comparison. A retained refusal has the same problem. An emitted record does not enter either operand either.

`historyEncode.ts` encodes `input`, `supplied`, emitted records and writes separately. `historyCodec.ts:293–329` decodes them separately. Successful decoding establishes membership in the receiving Schema, not fidelity to the original value.

**Correction.** Add a recording-fidelity law distinct from persisted equality.

For every supported Schema and recording position, require the following before committing:

1. Encode the captured value using the actual recording codec.
2. Decode the exact wire data that will be stored.
3. Establish agreement with the captured value under a Schema-directed comparison of **live representations**, after precisely the documented redaction projection.
4. Refuse when the decoding is ambiguous or the comparison cannot establish agreement.

Apply it to starts, command inputs, supplied values, emitted records, refusal data, and the values and targets of writes. Retain the final-state comparison as an additional check of write application.

The comparison must distinguish the active representation wherever a later reader can distinguish it. It must also distinguish property absence from a present `undefined`, preserve ordered collection representations, and compare classes and keyed collections through their declared forms.

Permit a declaration or union without this per-value check only where its recording codec has a demonstrated faithful round-trip law over the admitted domain. Otherwise refuse it by name. A versioned tagged encoding is an alternative for a form which deserves support despite an ambiguous existing wire encoding.

This does not require changing the journal architecture. It does require correcting the claim that consuming the current History codecs alone supplies the necessary guarantee.

#### H2c. Section D still has two candidates for the authoritative head

Section C ends a fold by admitting its result. Section D explicitly avoids that admission in steps 4–5, and line 236 rejects admitting the whole head on every append.

Those descriptions cannot both specify the first implementation.

`transitionObserve.ts:245–266` reconstructs fields through object spread. Its plan-only application path at lines 317–394 omits the whole-state check. `wholeCheck.ts:330–395` checks obligations beyond the encoded contents, including complete keyed lists, declared collection forms and class structure.

Moreover, `historySchema.ts:148–186` uses different checks on the encoding and decoding sides. The encoder checks a copied value against a rewritten AST and rejects excess properties. The decoder calls the underlying Schema decoder. Neither operation establishes the journal's complete admission law for the exact result of applying the writes.

There are two failure cases to exclude:

- `F` and `A` encode equally, but `F` lacks an admission obligation carried by `A`.
- Both are admitted, but they are observably different live representations, as in H1c.

Remembering `A` can hide either failure until restart. A later write can even repair the defective representation before the final admission of a longer segment.

**Correction.** Replace section D with this sequence:

1. Recover the admitted persisted head `H`, or reuse a valid remembered fold.
2. Execute and capture one step against `H`.
3. Encode the entry and validate its recording fidelity.
4. Apply the decoded stored writes to `H`, normalize, and establish admission of that actual result `F`.
5. Normalize the captured step result `A`, admitting it where normalization changed it. Establish the required representation agreement and persisted equality between `F` and `A`.
6. Plan and commit the entry and any boundaries atomically. Remember only the admitted `F`, subject to the cache restrictions.

A retained refusal leaves the admitted `H` unchanged. A discarded refusal does not create an entry or boundary.

For a new start, admit the normalized source, encode it, decode it, admit the decoded result, and establish recording fidelity before installing it. Use the decoded, admitted result as the segment's initial fold value.

For the optimized implementation, permit admission reuse for identical admitted values or through checked reconstruction with a demonstrated preservation law. Include the rule for intermediate persisted prefixes. A successful recovery must not depend on a later write repairing an inadmissible earlier state.

The 50 ms cart measurement makes the checked-reconstruction work worth doing. It does not establish that the admission can be omitted.

#### H3c. The absence postcondition can pass after deleting public data

The revised matcher at `journalRedactNormalize.ts:363–373` now checks a literal only when present. This fixes the original optional-literal example in the working tree.

However, lines 335–345 retain only union members with redaction plans, and lines 492–498 apply every matching redaction plan. The matcher checks required names and literal fields, without selecting the member through its complete Schema.

Consider a union of these shapes:

- A private record with required `value: number` and optional `payload: Redacted<string>`.
- A public record with required `value: string` and optional `payload` containing an ordinary record whose sole field is `_id: "metakit/Redacted"`.

The public value `{ value: "public", payload: { _id: "metakit/Redacted" } }` has the required names of the private member. Neither member needs a literal discriminator.

The private plan can match it. `isRedactedValue` at lines 110–111 recognizes the ordinary marker-shaped record, and `normalizeRecordFields` at lines 387–398 removes it.

The resulting public record is still valid. The proposed postcondition finds no live secret. All subsequent encoding and read-back comparisons can agree with the already damaged result.

Escaping the marker in the wire codec is too late if normalization has already removed it.

**Correction.** Give normalization two postconditions:

- Every secret in the selected representation becomes its prescribed absence.
- Every non-secret part is preserved under the recording-fidelity relation.

Resolve unions using the same validated member-selection semantics as admission, including optional properties, overlapping members and `oneOf`. Where multiple admissible interpretations disagree about which data is secret, refuse the ambiguous representation.

Distinguish an escaped public marker from a marker introduced by the recording codec. Carry that distinction through decoding and normalization, or eliminate the marker at its Schema-directed decoding position.

Use this operation for live starts, stored starts, every entry, installs, migration outputs, verification and the independent replay interpreter. The public-data preservation law belongs beside the absence law in the seam table.

#### H4c. `replayAcross` is not currently the migration check promised by section E

The three questions in section E have substantially the right answers. The proposed means of checking a migration before authorizing deletion does not yet supply the required evidence.

`journalMigrate.ts:137–162` runs the supplied migration and then applies the later segment's entries to the computed result. It never compares that result with the stored migration start.

For example:

1. The predecessor folds to `10`.
2. The migration should produce `11`.
3. The stored migration start says `99`.
4. The first entry after the migration unconditionally sets the value to `0`.

Both replay paths end at `0`. Replaying across the migration can succeed while the migration start is wrong. An empty migration segment also lacks an explicit comparison.

There is a separate question of which migration was supplied. The existing implementation selects migrations positionally. A different transform can happen to produce the recorded result for this input.

**Correction.** Specify `replayAcross` as checking each crossing before applying any entry in the successor:

1. Fold and admit the predecessor under its own state contract.
2. Check the supplied migration's source and target contracts and its computed identity where available.
3. Run it with the supplied evidence.
4. Normalize, admit and compare its result with the decoded, admitted stored start.
5. Report agreement, disagreement or unavailable evidence at that boundary.
6. Continue from the authoritative stored start.

An opaque migration or unavailable historical foreign answer must remain explicitly qualified. Agreement on a rerun establishes agreement for that rerun. It cannot establish that the same opaque implementation or foreign answer was historically used.

Keep `acceptMigrations` an explicit authorization to discard evidence even when the execution cannot be established. Do not describe a successful current `replayAcross` as sufficient evidence.

### Medium

#### M1c. `settled` establishes immutability, not successful or context-independent encoding

`stateCopyMarks.ts` deliberately defines `settled` in terms of immutability. Every scalar qualifies, including values that a particular codec cannot encode.

Section C's rationale, “one unchangeable value has one encoding,” needs two additional premises.

First, encoding must be defined. An identical scalar under an unsupported recording position does not acquire an encoding through identity. An identity shortcut must not turn an encoding refusal into equality.

Second, a part must have the same effective encoding context. `historyRedact.ts` uses separate rewrite memos for numbers inside and outside string-accepting unions. `historyEscape.ts` chooses child interpretations using the surrounding Schema and record. An enclosing declaration can also encode a collection as a whole.

Two references to the same child therefore establish less than equality of their contributions to two enclosing encodings.

**Correction.** Define `samePersisted` as a typed result with equal, different and unavailable outcomes. Permit skipping only when:

- Both values are identical under the exact same effective codec and selected branch.
- Both are settled.
- Encodability under that contract has already been established.
- The enclosing encoding is compositional at the skipped boundary.

Treat custom transformations and declaration encodings as indivisible unless their decomposition law is known. Use the complete canonical encoding as the reference implementation.

Do not inherit the `JSON.stringify` fallback from `historyWitness.ts:51–64` when canonicalization fails.

#### M2c. The frozen-JSON requirement needs an exact wire-domain rule

A frozen JavaScript object and the object obtained from its JSON text need not agree.

For example, an object containing raw `-0` is accepted by ordinary JSON serialization, which writes `0`. `JSON.parse` can also materialize `Infinity` from a syntactically valid oversized exponent. A direct object comparison or freeze before the text boundary cannot establish the intended representation.

There are already several different routes through this code:

| Form | Existing relevant behavior |
|---|---|
| `undefined`, `NaN`, infinities, `-0` | `historyEscape.ts:41–59,332–335` and `loweredObservedTable.ts:117–131` provide explicit sentinel representations. |
| Bigint | `transitionObserveDomain.ts` excludes it from ordinary observed writes. `historyEncode.ts:55` rejects a raw bigint in the sanitizer. |
| Classes, maps and dates | Outside the ordinary observed-write domain. They depend on the Schema codec and fallback path. |
| Keyed lists | `historyRedact.ts:470–505` rebuilds through the declared builder. Admission separately requires a complete held list. |
| Effect and plain Options | The Schema JSON form, Effect's `toJSON` form and the live Effect wrapper have different recognition rules in `plainOption.ts`. |

In particular, a valid bigint write can enter the fallback and encounter `sanitizeValue` before its target Schema codec has the opportunity to encode it. That is a legitimate step the proposed reuse of History can refuse or throw on.

**Correction.** Specify one strict journal wire-data constructor shared by encoder output and restoration. It accepts only dense arrays, plain data records, strings, booleans, null and finite JSON numbers excluding raw negative zero. Require own data properties, safe structural integers and the existing explicit escaping rules. Reject non-JSON values before ownership is granted.

Specify which recording positions support each declaration. A supported bigint write must reach its Schema codec without passing through a raw-JSON sanitizer first. Unsupported forms must produce a typed refusal before commit.

The required law is that the accepted owned data survives actual stringification and parsing unchanged. Test the text path, including special tokens, rather than only the codec object path.

#### M3c. Verification needs a journal-specific execution policy

Section H says that verification runs each segment's commands again and uses the shared fold. The current History verifier does something different.

- `historyVerify.ts:257–306` skips rejected, redacted and tainted commands. A failed application in the skipped-entry path can be caught without establishing the next state.
- Lines 358–386 apply expected writes to the runner's current state, compare with the runner's next state, and advance through that live answer.
- `historyWitness.ts:81–121` retains the native-key-identity comparison for maps.
- `journalVerify.ts:403–431` uses a stored fold as a fallback for selected partial outcomes.

For a command which writes a secret, the next journal append starts from absence. The verifier must not feed the next command the preceding runner's unsanitized result. That remains true even if the segment's final boundary state is obtained independently.

There is another overclaim in line 157. The original initial start is also given unless verification has an independently supplied expected initial state.

**Correction.** Make the journal verification policy explicit:

- Obtain each command's pre-state from the authoritative persisted prefix fold.
- Compare the runner's normalized outcome with that entry's persisted outcome.
- Advance using the stored fold, independently of the runner's success.
- Report skipped, unavailable, undecodable, drifted and failed coverage separately.
- Define whether `givenStarts` includes the initial start, or rename it to identify only additional trust boundaries.
- Define `passed` for a report containing migration assumptions, missing definitions or partial coverage.

Use the new comparison kernel for journal verification. The existing History comparison can remain where its distinct contract requires it.

#### M4c. Pin compatibility still has several meanings

Section D says extension compares pins, section F requires migration pins to match, and the seam table assigns verification and migration to existing readers.

These readers differ today.

- `historyRecord.ts:346–380` computes pins only for available arms, and collects foreign operations with `ensures` removed.
- `historyMigrate.ts:125–137` permits an absent recorded foreign identity when the running side supplies one.
- `historyWitness.ts:382–414` treats two missing foreign identities as equal and can report `Pinned`.

Consider an arm using foreign operation `p`. The original recording has no identity for `p`. A deployment provides an identity, or changes its implementation while continuing to provide none.

There is no evidence that the implementation stayed the same. Absence of a hash is also not evidence that an opaque arm remained unchanged.

**Correction.** Define one comparison of recording dependencies with explicit equal, changed, missing and indeterminate outcomes. State the policies separately.

- Extension preserves every historical pin. A known conflict cuts a segment. Unknown identity never becomes known retroactively.
- Migration states explicitly which indeterminate dependencies it permits and what that means for provenance.
- Verification never reports an unqualified pinned executable identity for indeterminate dependencies.

Inventory which parts actually execute, including the treatment of `ensures`, once. Resolve the apparent difference between the prose at line 93 and the seam table at line 260.

#### M5c. Deployment is resolved for folding, but not completely for interpretation

A machine-independent `restore` is a substantial improvement. Empty segments, removed arms and changed command codecs no longer obstruct state recovery.

Two remaining contracts need writing down.

**Verification selection.** A rejected-only segment may contain `Rejected(Some("Set"))` with no executed arm pins. Machine A contains `Set`, and machine B removed it. Both match the state pin and the empty set of executed arm pins. `historyCodec.ts:310–329` requires a named rejected arm to exist and be mode-appropriate.

Choosing B by array order can cause a decoding refusal even when A is available.

**State interpretation.** `schemaInterface.ts:248–289` fingerprints the decoded Schema interface. That fingerprint is sufficient only if it identifies the journal's permitted persistence interpretation as well. An extension of the supported codec domain must not silently introduce different encodings under the same state pin.

**Correction.**

- Resolve the state Schema independently for every segment that needs folding. Refuse a mismatched supplied Schema before decoding.
- For verification, resolve the actual dependencies of each entry, including named rejected arms, mode and emitted codecs. Equivalent candidates are interchangeable. Distinct unresolved interpretations produce a named unavailable result.
- Require the journal's supported recording-codec interpretation to be determined by its wire version and pinned Schema interface. Reject codecs that violate this condition, or supply an additional versioned recording-contract identity.
- Specify missing-source-Schema behavior per operation. Appending to a current-schema head need not require earlier Schemas. Crossing or checking an older segment does.

The earlier machines and earlier state Schemas are different resources. The API and documentation should make that distinction visible.

#### M6c. Migration retention needs a precise floor calculation and authorization scope

Keeping the immediately preceding segment is the right minimum for checking a migration against its recorded source state. Keeping all segments after that segment follows naturally from prefix-only truncation.

The statement at line 111 that accepting migrations “drops them” is too broad. The retention policy still determines what may be dropped.

There is also a timing problem if an operator checks a migration and then authorizes an unrestricted later compaction. Another migration can be appended between those operations. The later `compact({ acceptMigrations: true })` may accept a crossing the operator never examined, even with a correct commit version.

**Correction.** Specify the floor algorithm:

1. Compute the ordinary retention-policy floor.
2. Without authorization, clamp it to the earliest predecessor of a migration that the proposed drop would cross.
3. Validate the remaining proposed drop.
4. With authorization, allow only the crossings covered by the authorization, still subject to the ordinary floor.
5. Return the exact boundaries crossed by the committed drop.

A broad boolean is acceptable **if documented as accepting every eligible migration in the snapshot read by that call**, including unexamined migrations. For a check-then-accept workflow, support binding the request to the inspected version or explicit migration boundaries.

A migration already at the retained floor has no remaining predecessor to protect. Its status remains given. A subsequent compaction must not claim to have checked or newly accepted that missing predecessor.

#### M7c. The counter and store snapshot still need two explicit rules

The single-commit design resolves the original race. I found no pair of committing operations that can both succeed from one read version under the stated compare-and-commit contract.

Two details remain.

First, the counter is bounded by JavaScript arithmetic. A stream with indefinitely refused automatic compactions and a rolling retention policy can eventually encounter an unsafe increment. More immediately, `compactEvery` is only validated with `Number.isInteger` in `journalRetention.ts:40–74`.

Second, the snapshot is described as containing `version`, while `Journal.encode(snapshot)` is described as `JSON.stringify` and restoration returns owned data. An imported text version must not become the store's current compare-and-commit authority merely because the text contains it.

**Correction.** Specify the transition directly.

- A retained entry increments the counter once, including a retained refusal.
- A discarded refusal leaves it unchanged.
- Checkpoint, install and migration leave it unchanged unless an actual drop occurs.
- An automatic attempt occurs on the post-append counter at the specified interval.
- A failed attempt or no eligible floor preserves the incremented counter.
- Any successful drop resets it to zero.
- Counter arithmetic and policy intervals must remain representable. A bounded phase counter is sufficient if the public contract no longer promises an unbounded count.
- Distinguish the serialized log envelope from the store-issued version. Importing or replacing a stream issues a fresh generation.

The version comparison, segment replacement, ordered openings, drop and counter update must all be validated and applied atomically. A conflict publishes none of the candidate operation's results.

#### M8c. The double execution remains a prerequisite for recording fidelity

Line 195 correctly identifies the existing double run. Its conclusion that an append commits nothing wrong is too strong.

`transitionObserve.ts:210–242` can successfully execute and subsequently return `Unobservable`. `historyRecord.ts:229–242` then executes again.

A foreign computation returning different values on the two successful executions can produce a perfectly self-consistent recording of the second execution. Reading that recording back does not detect that the first execution also occurred.

The same class appears in `journalVisibleCore.ts:134–145`.

**Correction.** Make single execution an explicit dependency of the unqualified recording guarantee. Preserve the successful evaluated result when observation is unavailable and derive fallback writes from it, or refuse recording without executing again.

This can remain a separate implementation task. The journal design must state the dependency and the weaker guarantee until it is satisfied.

### Low

#### L1c. The performance claims still exclude work required by this design

Lines 145–150 and 177 say a subsequent append has no extra work and touches no earlier entry.

Even with an admissible remembered head, a normal immutable JSON array extension can copy all earlier entry references. `readLog` can still scan every retained segment. A definition change can require checking historical dependencies, and a checkpoint requires hashing the preceding segment.

A mutable head cannot benefit from the proposed `settled` cache at all.

**Correction.** Separate the costs of executing a step, encoding and decoding one entry, admission, checking recording fidelity, extending the entry sequence, validating segment structure, hashing boundaries and writing the store. Make the warm-append figure a measured target under named conditions.

#### L2c. Decision 301 and the seam table overstate the amount of existing machinery that can be consumed unchanged

Decision 301 says item 75's equality stands. The design note at lines 215–218 explicitly replaces it.

The seam table at lines 254–263 also omits the distinction between recording fidelity, persisted equality and execution comparison. `historyWitness.ts:51–78` currently uses an encoding helper with a fallback and a separate emitted-record comparison.

**Correction.** Amend decision 301 and the seam table together. Name recording fidelity, persisted equality, authoritative prefix admission, verification coverage and recording-contract resolution separately. Identify which existing functions are consumed, which are replaced and which independent reader is held to an agreement law.

### Compaction and the row 302 C exception

Subject to the corrections above, I would adopt section E's local continuity algorithm.

For a retained chain `A → B → C` where `A` and `B` will be dropped, it requires an admitted fold of each relevant segment, `B.previous = hash(A)`, `C.previous = hash(B)`, and the correct start equation at both crossings. A changed predecessor start subsequently overwritten by an entry is still detected by the hash. An install additionally requires the admitted application of its decoded boundary writes.

That is sufficient for the stated local continuity property. It establishes neither historical execution nor authenticity. Section I appropriately excludes a consistently rewritten chain and an uncommitted change to the last segment.

I would amend the migration exception as follows.

| Question | Assessment |
|---|---|
| Who vouches? | The process that executed and admitted the migration at the original commit. After restoration, the store vouches for the selected log. A successor hash establishes continuity with the stored bytes, without establishing who produced them. |
| What would a wrong start do? | It can change every subsequent derived state, command outcome and verification result. An unconditional later write can also conceal the error. Even a Schema-valid wrong start can therefore permanently escape detection after evidence is discarded. |
| Why can it not be checked then? | The log generally lacks the executable definition, supplied values and historical foreign answers. Some deterministic migrations can be checked with additional evidence. An opaque migration may remain uncheckable even when code is supplied. |

One refinement to the classification is important. Where the migration result genuinely cannot be derived from retained information, it is an authoritative input to the retained log. Row 302 C's prohibition on treating a derivable copy as evidence does not make that input independently verifiable.

The exception concerns **permission to destroy the remaining source evidence**. Keeping the predecessor by default and requiring explicit acceptance for a crossing is the correct contract. Apply M6c's authorization rule and H4c's actual boundary check.

### Leave to implementation

- Exercise `-0`, `0`, `NaN`, both infinities, present `undefined`, omitted properties and nested escaped sentinel records through actual text.
- Exercise bigint writes, dates, classes, maps with independently decoded object keys, ordered sets and declared keyed collections through every supported recording path.
- Exercise Effect Options, plain Options, `Option.toJSON` records and ordinary data shaped like each of them.
- Exercise keyed removal and reinsertion, rename plus patch, incomplete lists, duplicate keys and multiple writes to the same position.
- Exercise secret writes followed by absence-sensitive steps, including optional discriminators, recursive unions, classes and maps.
- Compare every prefix with the cache populated, cleared, restored and independently replayed.
- Exercise empty, rejected-only and opaque-arm segments with changed, removed and reordered machine candidates.
- Exercise missing earlier state Schemas with and without an eligible migration crossing.
- Exercise every pair of committing operations, simultaneous creates, discarded refusals and no-op compactions.
- Exercise simultaneous changed-arm and automatic checkpoints, automatic compaction refusal, conflict and successful counter reset.
- Exercise maximum safe indices, revisions, counts, malformed primitive-text input and unsupported envelope versions.
- Measure real commits, text-only restoration, alternating servers, repeated refused compactions and growing retained segment counts.

### What I did not check

This was a read-only design and source review against the shared working tree, which already contained concurrent modifications, including `historyMigrate.ts`. The optional-literal matcher also differs from the version described in the review history.

I did not execute the tests, mutations, benchmarks or TLC. I attempted small read-only Effect codec probes, but the environment denied access to the installed Effect runtime. The overlapping-codec examples are therefore source-derived counterexamples and design obligations, without an independently executed reproduction of each Effect codec combination.

I did not inspect the GitHub discussions, independently reproduce the original issue reports, or audit the complete implementation of Schema fingerprinting and every Effect declaration.

No files were edited.

**Adopt with changes.** Keep the encoded log and the transactional design. Write the recording-fidelity law, authoritative decoded-head rule, redaction preservation law and migration boundary check into the decision before implementation. Those are the four substantive corrections on which adoption depends.
