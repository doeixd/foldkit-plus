# Code review of the journal's head, round 5 (Codex, gpt-6.3-astra, high)

Reviewed at `e4b15cb6c`, by class of fault and not by diff. The reviewer read the source and could run nothing. The JOURNAL lane then ran the five Highs and finding 6 against that commit's source:

| Finding | Run | What it gave |
|---|---|---|
| 1 | Reproduced | The log as written gives `Partial`, and does not pass. With the marker escaped it gives `Agreed` and passes. A plain `null` in the same place passes too, so for this Schema the escape gives an editor of the log nothing they did not have. |
| 2 | Reproduced, by `Operation.implement` and by hand | The entry folds to time 5 and the checkpoint committed after it starts at time 9. `Journal.verify` then reports `CheckpointStateMismatch`. |
| 3 | Reproduced (the changing `_tag`) | `next` of 99 where the log gives 1: `Agreed`, `compared: 1`, `admitted: 0`, and it passes. The `map` case was not run. |
| 4 | Reproduced | Two segments pinned `one` and `two` pass together when the getter answers `one` and then `two`. With one honest identity they do not pass. |
| 5 | Reproduced | `JournalInvalidStartError.at` holds the caller's key object, and the live `Redacted` in it. |
| 6 | Reproduced (the pending command) | `encodePending` writes the text and `decodePending` refuses it. The empty envelope was not run. |

Findings 7 to 13 were not run. Nothing was fixed after this round. The report follows as it was given.

---

**Verdict: Reject**

| Class | Verdict | Counterexample or remaining guarantee |
|---|---|---|
| 1. Read twice, or used before checking | **Not held** | A runner’s changing outcome tag bypasses comparison. Foreign identities are read repeatedly. A failed start can expose an unvalidated map key. |
| 2. Written, then refused | **Not held** | Pending commands are encoded without checking that their redacted form decodes. The public envelope encoder also accepts structurally invalid logs. |
| 3. Handed to the caller’s code | **Not held** | A foreign operation can retain a mutable value that subsequently becomes the source of a checkpoint. |
| 4. The journal’s own rule for sameness | **Held for recorded comparisons** | All five advertised comparisons use `recordedDifference`. The separate live-equality law has counterexamples. |
| 5. What ran | **Not held** | Foreign identities can change during verification, and migration can accept an absent arm whose recorded hash is `None`. |
| 6. A name from a text | **Held in the reviewed paths** | I found no remaining unchecked lookup of a name supplied by journal text. The guard has narrower coverage than the claim. |
| 7. Counts | **Held** | Segment construction checks the index, base and end. The append counter is checked separately. Memory-store versions use `bigint`. |
| 8. Models and tests | **Not held** | The generated head law never exercises a remembered head. The ingress guard misses several kinds of caller-controlled data. |
| 9. Index signatures | **Not held** | Two readers discard all but the first matching signature. Others bypass signatures when a declared field matches. The detectors permit both patterns. |

All paths below are relative to `packages/metakit`. All findings are from source tracing at `e4b15cb6c`. No runtime probe completed.

## High

### 1. An escaped secret marker can make Journal verification pass

`src/journalVerify.ts:75–84,144–159` · `src/historyEscape.ts:492–520` · `src/historyRedact.ts:318–336`

**Breaking declared types required — No. Evidence — Read.**

Use an arm with input `{ secret: Schema.NullOr(Schema.Redacted(Schema.String)) }` that increments a counter independently of the secret. Record a command containing a live secret.

In the last entry of the encoded journal, replace the input’s marker with:

```json
{
  "_id": "metakit/Escape",
  "value": { "_id": "metakit/Redacted" }
}
```

`holdsSecret` looks inside the escaped record at its values. It sees the string `metakit/Redacted` and finds no marker. The History decoder reconstructs the inner record, and the redacted codec accepts that record and yields `null`.

The reference runner can therefore run the command with an absent secret, agree with the recorded counter increment and give `Agreed` at full fidelity. The original spelling would have given `Partial`.

This is a Journal verification fault independent of History’s own verifier.

**Fix** — Derive whether decoding consumed a secret marker from the schema-directed decoding operation. Alternatively, refuse noncanonical escaped representations of a secret at a secret position. Keep the existing public-data marker case passing.

### 2. A foreign operation can change a checkpoint after the read-back comparison

`src/journalEntry.ts:76–86` · `src/journalOps.ts:308–315,336–355` · `src/stateCopyBuiltins.ts:141–143,178–182`

**Breaking declared types required — No. Evidence — Read.**

Use `Clock` from `test/journal-callers.test.ts:50–91`, starting at `new Date(5)`. Enable `collapseStreamsOnExit`.

Have the implementation of `hour` retain its argument without changing it. In `collapseOnExit`, call `setTime(9)` on that retained argument and return `true`. Leave both arguments of the predicate untouched.

The step’s copy of the date is reused by subsequent copies because it is already in `ours`. The step changes only `n`. Its result therefore still contains the date the foreign operation retained.

`writtenEntry` compares the folded state with the step result successfully at time 5. It then returns `next: absent`, which is the step result when no secret was removed. The predicate changes that date through its earlier reference. `writeStart(schema, next)` writes time 9 into the checkpoint.

The preceding entry replays to time 5. The checkpoint starts at time 9. Both are committed together.

The design explicitly says that the folded state goes forward where the step result can change. The implementation loses that distinction at `journalEntry.ts:86`.

The same ownership problem applies to command inputs and supplied values. `historyRecord.ts:204–218,275–283` runs the step on the copies the command keeps. A foreign operation that changes an input date in place can change what the entry subsequently encodes.

**Fix** — Carry the independently folded state forward after agreement. Isolate mutable command inputs and supplied values from the copies retained for recording. Test retained references across callbacks as well as immediate mutation inside each callback.

### 3. A runner can bypass both outcome comparisons

`src/journalVerify.ts:176–212` · `src/journalReport.ts:66–73`

**Breaking declared types required — Yes for the changing discriminant. No for the array-method case below. Evidence — Read.**

Prepare a runner with the correct hashes and full fidelity. For a recorded admitted command, return an answer whose `_tag` getter gives these successive answers:

1. `Admitted` at line 177.
2. `Admitted` at line 181.
3. `Refused` at line 188.

Give it an incorrect `next` state.

Neither comparison body executes. Line 212 increments `compared` anyway. The segment can finish as `Agreed`, with `compared: 1`, `admitted: 0` and no refusal count. `passed` accepts it.

There is a sibling problem at `journalVerify.ts:202–207` and `historyEntryEncode.ts:244–248`. A real one-element emitted array can have its own `map` method returning `[]`. A runner returning that array can agree with a log from which the emission was removed. A function returning an empty array is compatible with the generic array `map` return type.

**Fix** — Snapshot and validate each runner answer once. Dispatch exhaustively on the captured outcome. Count a comparison only inside a successfully compared branch. Copy emitted lists by captured length and indexed reads before encoding.

### 4. Foreign identity getters can make two incompatible segments both appear pinned

`src/journalVerify.ts:109–113,226–228` · `src/journalChoose.ts:55–64` · `src/historyRecord.ts:347–354` · `src/historyRunner.ts:50–53`

**Breaking declared types required — No. Evidence — Read.**

Use the reduction fixture in `test/journal-callers.test.ts:251–302`. Append once with identity `one` and once with identity `two`. The fixture already demonstrates that these go into distinct segments.

Verify with the same implementation and an identities record whose getter for `test.journal.sum@1` returns `Option.some('one')` on its first read and `Option.some('two')` on its second.

`verifyLog` captures the identities record by reference. `chosen` calls `pinsOf` for every candidate machine in every segment, and `computePins` reads the getter anew. Each segment can receive the hash it wants. Both runs agree and `passed` can be true, although no single supplied identity matches the log.

The guard’s empty identity records cannot detect this.

**Fix** — Capture the identities and their `Option` contents into owned data once per verification, before choosing any machine. Use that one snapshot across all segments and candidates. Apply the same rule before execution in append, where identities are currently obtained after the step.

### 5. A failed start can return a live secret through its map key

`src/journalOps.ts:116–125,227–232` · `src/stateCopyBuiltins.ts:120–136` · `src/journalHead.ts:30–35`

**Breaking declared types required — No, using structural extra properties. Evidence — Read.**

Use a state containing `Schema.ReadonlyMap(Schema.Struct({ id: Schema.String }), Schema.Date)`.

Construct the key and value separately:

```ts
const key = { id: 'a', extra: Redacted.make('SENTINEL') }
const value = Object.assign(new Date(5), { extra: 1 })
const start = { items: new Map([[key, value]]) }
```

The key structurally satisfies the declared key type. The date is a `Date`. The copier refuses the date’s extra own property.

On that failure, the map copier prepends `Segment.Key({ key })` using the original caller-owned key. The journal’s failure conversion copies that key verbatim into `JournalInvalidStartError.at`. The live `Redacted` remains reachable through `key.extra`.

Stopping the path at a redacted Schema node does not protect an unvalidated value carried inside a path segment.

**Fix** — Never put an unvalidated runtime key in a public failure path. Use a validated, portable representation or stop at the containing collection. Cover failures while copying both the key and the value, including extra properties on a structurally typed key.

## Medium

### 6. Pending encoding can write a command its decoder refuses

`src/journalPending.ts:62–85,144–166` · `src/historyRedact.ts:318–328`

**Breaking declared types required — No. Evidence — Read.**

Use an arm whose input is a struct containing `Option(Redacted(String))`, with a check on the struct requiring that option to be `Some`. Give `encodePending` a valid command holding `Some(Redacted.make('x'))`.

The live input meets the check. The redacting codec writes a `Some` marker. Its decoder deliberately produces `None`, which fails the enclosing check. Pending encoding performs no read-back check before returning the text.

The segment path has `writtenEntry` for this reason. The pending path shares the ID and arm checks but lacks the corresponding command guarantee.

There is also a simpler envelope counterexample at `journalCodec.ts:97–108,186–188`. `Journal.encode({ ...log, segments: [] })` accepts a value of the declared `JournalLog` type and produces text that `restore` refuses. This second case requires a caller-assembled log.

**Fix** — Give pending commands a shared encoding and read-back constructor. Require an owned or validated nonempty log at the public envelope encoder, or narrow its contract accordingly.

### 7. Migration treats a missing opaque arm as an unknown hash

`src/journalPins.ts:43–58,103–124` · `src/journalMigrate.ts:112–121` · `src/journalChoose.ts:61–67`

**Breaking declared types required — No. Evidence — Read.**

Record an entry from an opaque arm `Old`, whose pin is `None`. Supply a migration whose `from` machine has the same state Schema but no `Old` arm.

`computePins` omits `Old`. `comparePin` converts the missing current entry to `Option.none()`. Comparing that with the recorded `None` gives `Unknown`. Migration refuses only `Changed` and `Missing`, so it proceeds.

Verification separately computes `gone` and diagnoses `Drifted`.

A missing definition and a present definition without an executable hash are different cases. `chosen` still decides the missing-arm case independently.

**Fix** — Make presence on both sides part of the shared pin comparison. An arm that disappeared must be distinguishable from two present opaque definitions. Have migration and machine selection consume the same result.

### 8. Several caller-owned collections and handles still escape read-once ingress

`src/journalPending.ts:56–57` · `src/journalMigrate.ts:147–152,210–218` · `test/journal-ingress.test.ts:61–93,225–244,334–355`

**Breaking declared types required — No for the changing collections and handles. Yes to return a live secret as a stream name. Evidence — Read.**

Three concrete cases:

- A proxy around two pending commands reports length `2` on its first read and `1` on its second. Encoding silently drops the second command.
- A genuine `inFlight` array supplies its own `map` returning `[]`. Migration commits and returns no upcast results for the commands supplied.
- A `replayAcross` log’s `stream` getter returns different handles on successive reads. Force a schema mismatch. Line 218 reads one handle and line 217 reports another. A forged handle containing a live secret as its name also puts that value in the error.

The guard intentionally excludes array lengths and methods. Its successful `replayAcross` fixture never exercises the second handle read.

**Fix** — Capture collection lengths once, copy by index without caller methods, and rebuild the `replayAcross` handle through the same identifier constructor as the store operations. Exercise failure paths in the ingress census.

### 9. `sameLive` joins values the whole check distinguishes

`src/journalSame.ts:106–125` · `src/stateCopyBuiltins.ts:27–35,141–143` · `test/journal-same.test.ts:143–163`

**Breaking declared types required — No. Evidence — Read.**

Compare:

```ts
const a = new Date(5)
const b = Object.assign(new Date(5), { extra: 1 })
```

`sameLive(a, b)` is true because only the time is compared. `admit(Schema.Date, a)` succeeds, while `admit(Schema.Date, b)` fails because the date has an extra own property.

Sets and maps have the same discrepancy. A non-enumerable data property on an otherwise identical plain record is another example. `properties` compares descriptor values without comparing enumerability.

This disproves the stated unrestricted admission law. I did not establish a committed invalid head through this particular pair, since other checks reject many of these values earlier.

**Fix** — Define the actual domain on which live equality transfers admission. Either enforce its representation requirements before equality or make equality reject these extra properties and descriptor differences. Extend the law’s fixtures accordingly.

### 10. Two index-signature readers still select the first match

`src/variantWrite.ts:281–289` · `src/wholeCheckPath.ts:46–50,82–95` · `test/seams-map.test.ts:869–899`

**Breaking declared types required — No for the variant check. An invalid value is needed to exercise the failure-path case. Evidence — Read.**

Construct a record with overlapping signatures:

- `pr${string}` admits a struct with an optional numeric `x`.
- `priv_${string}` admits a tagged union of `A` with numeric `x` and `B` without `x`.

Ask `variantChecks` about `['priv_a', 'x']`. With the broad signature first, `walkBranch` descends through the optional field and misses the tagged-union restriction. Reverse the signatures and it discovers the restriction.

For the failure-path reader, use a broad signature accepting an empty struct and a narrower one requiring `{ n: Schema.Int }`. Give `priv_a` the value `{ n: 'bad' }`. The issue originating beneath the second signature can lose its `n` segment when `stepInto` follows the first signature.

Both readers call the kernel. Both then make their own selection.

The detectors prohibit `ast.indexSignatures[0]` and destructuring directly from `ast.indexSignatures`. They permit `signaturesOf(ast, key)[0]` and `const [signature] = signaturesOf(ast, key)`, the two forms present here.

**Fix** — Carry all applicable obligations through variant checking. For diagnostic paths, retain the originating signature or resolve the issue against all applicable paths. Add both current selection forms to the detector fixtures.

### 11. A declared property can suppress its index-signature obligations

`src/historyEscape.ts:91–94,121–124` · `src/redactedFlow.ts:95–100,297–305` · `src/journalRedactNormalize.ts:354–362` · `src/variantWrite.ts:282–289` · `src/wholeCheckPath.ts:82–95`

**Breaking declared types required — No. Evidence — Read.**

Use `StructWithRest` with a declared `priv_a` field and a `priv_${string}` signature. Give the declared field the broad optional-`x` struct from finding 10 and the signature the tagged union.

`stateCopyForms.ts:65–78` and `wholeCheck.ts:244–267` visit both roles. The variant reader follows only the declared property. The two History field walkers likewise return before asking for signatures. `redactedFlow` uses an `else` or `continue`, and the journal normalizer selects either the field plan or the rest plans.

The journal normalizer can therefore miss a second nested redaction obligation when the field already has a redaction plan of its own.

The signature tests build their overlapping records with `Schema.Struct({})`. No declared field competes with a signature.

**Fix** — Share the operation that obtains a key’s declared property and every applicable signature. Specify how each reader combines simultaneous obligations. Test declared-plus-index overlap independently of index-plus-index overlap.

### 12. The generated head law never checks a remembered head

`test/journal-head.test.ts:445–465,536–596` · `src/journalHead.ts:73–88` · `src/stateCopyMarks.ts:35–37`

**Breaking declared types required — No. Evidence — Read.**

Every generated `Rich` state holds a `Date` and a set. Such a state cannot be `settled`, so `rememberHead` never records it.

Consequently, comparing `headOf` for the original and restored segment in this generated test compares two folds. A defect confined to caching a settled head would survive this law.

The fixed counter walk exercises settled states, but it does not give the generated law its claimed coverage. The conformance bridge also omits the actual remembered value from its `Seen` comparison (`test/tla-conformance-journal.test.ts:74–79,101–142,274–275`).

**Fix** — Run generated walks over a settled state family as well. Establish that the original segment actually used its remembered head, then compare against the independently restored fold. Include a mutation that remembers the wrong settled state.

## Low

### 13. Numeric property keys are not normalized by the signature kernel

`src/indexSignatures.ts:29–36` · `src/platform.ts:302–304` · `test/index-signatures.test.ts:45–75`

**Breaking declared types required — No. Evidence — Read.**

Call `signaturesOf` on a string-indexed record with numeric key `1`. The synthetic record contains the property `"1"`. Effect returns that string key. The captured `includes` compares it with numeric `1` using strict equality and finds no match.

The kernel accepts `PropertyKey`, which includes numbers. Its test uses `'1'` only. I did not find an ordinary journal text path supplying a numeric record key.

**Fix** — Normalize numeric keys to their property-name strings before constructing the record and comparing membership, or narrow the kernel’s accepted key type.

## Search and guard coverage

| Class | Source shapes searched | What the guard or construction misses |
|---|---|---|
| 1 | Repeated option, handle, outcome, identity, length and descriptor reads. Caller array methods and error construction. | The ingress watcher skips frozen objects, functions, array lengths and non-plain containers. It counts getter reads independently of descriptor reads and watches successful fixtures. It does not instrument runner answers. |
| 2 | `begin`, `extend`, `follow`, `made`, `misshapen`, `restoreSegment`, entry codecs, write codecs, both `JSON.stringify` sites. | The segment construction is substantially stronger. Pending command values and freely assembled public envelopes do not share its guarantee. |
| 3 | `lent`, `recording`, `record`, `prepared.step`, `collapseOnExit`, `migrated`, `upcastCommand`, references returned after comparison. | The caller tests mutate the directly supplied argument. They miss a reference retained from a previous callback. |
| 4 | `recordedDifference`, `stateDifference`, `liveDifference`, `sameLive`, `canonical`, `Object.is`, emitted-list comparison. | No independent recorded-state equality found. The live-law table lacks built-ins with extra properties, descriptor variations and an evaluator comparison. |
| 5 | `foreignRunBy`, `foreignCallsIn`, `Rows.op`, derived definitions, `computePins`, `compareHash`, `pinnedAs`, `gone`, prepared hashes. | The collector covers the reduction and derived-operation cases. Pin presence and stable identity snapshots remain incomplete. |
| 6 | Computed transition, pin, record, field and route lookups. `hasOwn`, `Object.keys`, `Map.get` and prototype names. | The existing prototype-name test exercises extra arm pins. It would miss a new unchecked lookup confined to pending decoding, routing or a nested placement. I found no such current text lookup. |
| 7 | Revision addition, segment-index increments, retention arithmetic, counters, safe-integer checks and version generation. | No further overflow case found within the committed operations. |
| 8 | Generated fixtures, comparison oracles, mutation anchors, lifecycle invariants and conformance-state projection. | A wrong cached value can escape the generated rich-state law. A new exported function can also receive a string exemption in `CASES` without exercising ingress. |
| 9 | `indexSignatures`, `indexKeys`, `signaturesOf`, first-element selection, property-signature early returns and `stepAstElement`. | The detectors miss selection after calling the kernel and declared-field branches that bypass it. They also miss a known record key discarded by `stopSegmentsAtRedacted` at `redactedFlow.ts:445`, which asks about every signature instead. |

## What I did not check

- I ran no suite, typecheck, build, mutation run or model checker, and edited no files.
- The small `npx tsx` probe could not start. Volta attempted to initialize its directory, and the installed Node alternative reached `tsx` but could not create its temporary IPC directory in the read-only environment.
- I did not independently execute Effect’s parser or establish the runtime reachability of every overlapping-signature combination. Findings 10–11 distinguish the source-level reader disagreement from any resulting public runtime consequence.
- I excluded the known cases and out-of-scope modules you listed. I inspected supporting committed modules where necessary to trace the journal’s behavior, without reviewing the package as a whole.

The highest-priority fixes are the escaped-marker verification path, mutable references surviving comparison, runner-answer ingress and foreign identity snapshotting. Each can defeat a core journal guarantee despite the new class-level checks.