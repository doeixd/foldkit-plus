# Code review of the journal's head, round 6 (Codex, gpt-6.3-astra, high)

The confirming round over three constructions that answer round 5: one way in for what a caller gives, what goes forward, and what decodes and is told. It reviewed git trees, not commits, since the pieces had not landed. The reviewer read the source and ran nothing.

All 13 findings of round 5 are closed by its tracing. It found 11 more, and rejected. What became of each, in the held patches:

| Finding | What was done |
|---|---|
| 1, 2, 5, 7, 8 | Repaired in the way in: each part of a runner's answer is a copy before the next is read, and a reason holds its declared fields alone; identities are found by their own names, listed or not; a list's length is a count; the recorded arm is read before the runner has the command. |
| 3, 9 | Repaired in what is recorded: the first copy of a command shares nothing that can change, and a step never runs on a second reading. |
| 4 | Repaired where a place is stopped at a secret, which a journal, a migration and a carried command all ask. The refusal `Machine.step` itself gives still names a map's key by the object: that is the copier's, for every caller of a step, and is in item 80. |
| 6 | Not changed. A journal never writes the older spelling of a number, so only a text made by hand holds one, and the answer errs towards not passing. |
| 10 | Repaired in `sameLive`. |
| 11 | Repaired: `space` is a number. |

A test and a mutation go with each repair. No round has read these repairs. The report follows as it was given.

---

**Verdict: Reject**

All 13 original counterexamples are closed by source tracing. The constructions still permit a false verification pass, a command recorded differently from what ran, and live secrets in public failure reports.

I reviewed the final tree `39d8c9e6f54238a29f956440f6a7e3f02bfdbb45` and the supplied intermediate trees. All source paths below are relative to `packages/metakit`.

## Construction review

| Construction | Verdict | Remaining counterexample |
|---|---|---|
| A. One way in | **Open** | A runner's refusal remains caller-owned. Its admitted state can share a mutable built-in with the runner. Install has a separate list reader. Non-enumerable foreign identities disappear. |
| B. What goes forward | **Open** | The folded state goes forward correctly inside the journal. The recording copy of an input or supplied value can still share a mutable built-in with its original caller. |
| C. What decodes and what is told | **Open** | Migration and upcasting still expose object-valued map keys. A compatible, noncanonical encoding of a public number causes a secret skip. Both text encoders accept invalid indentation from JavaScript. |

## The 13 original programs

These verdicts concern the original counterexamples specifically. A closed row does not imply that the entire class is closed.

| # | Original finding | Verdict | Trace through the final source |
|---|---|---|---|
| 1 | Escaped secret marker passes verification | **Closed** | The escaped marker decodes to `null`. Re-encoding gives `null`, which differs from the recorded escape. `journalVerify.ts:146–154` counts a redacted skip. The documented replacement with plain `null` remains possible. |
| 2 | Retained date changes a checkpoint | **Closed** | `journalEntry.ts:76–93` applies the stored writes, compares and admits the fold, then returns that fold. The checkpoint uses it. `historyRecord.ts:223–234` separately lends the step a copy of a fresh input. |
| 3 | Changing outcome tag and hostile emitted `map` | **Closed** | `journalRunner.ts:66–77` reads the outer tag once and copies the list by index. `journalVerify.ts:184–216` counts within the comparison branches. The incorrect state and extra emission are detected. |
| 4 | Identity getter reconciles incompatible segments | **Closed** | `journalVerify.ts:102–106` captures the identities before selection. Both segments see `one`. The second drifts. Append captures them before execution at `journalOps.ts:282`. |
| 5 | Failed start exposes a map key | **Closed** | `journalHead.ts:29–44` drops the object key and everything below it before `wireSegments` constructs the start error. |
| 6 | Undecodable pending command and empty envelope | **Closed** | `journalPending.ts:60–71` fails when the decoded `None` violates the enclosing check. `journalCodec.ts:102–104` reaches `readSegments`, which refuses an empty log. |
| 7 | Missing opaque arm passes migration | **Closed** | `journalPins.ts:50–52` gives `Gone` before comparing hashes. `journalMigrate.ts:115–123` refuses it. |
| 8 | Shrinking pending list, hostile in-flight `map`, changing stream | **Closed** | `ownList` captures length and indexes. `journalMigrate.ts:213–222` captures and rebuilds the stream before constructing either error. |
| 9 | `sameLive` joins decorated built-ins and hidden fields | **Closed** | `journalSame.ts:72–78,114–119` checks enumerability and rejects own properties on the named built-ins. Another admission-law counterexample remains below. |
| 10 | First matching signature wins | **Closed** | `variantWrite.ts:249–276` combines the checks of every declaration. `wholeCheckPath.ts:98–112` carries the applicable ASTs into the next issue segment. Both signature orders retain the restriction and the `n` path. |
| 11 | Declared field suppresses matching signature | **Closed** | `declaredAt` returns both. The original field walkers consume that list, and `journalRedactNormalize.ts:339–348` applies every applicable plan. |
| 12 | Generated law never exercises a remembered head | **Closed** | `test/journal-head.test.ts:600–658` adds generated settled states. Append remembers them before the original segment is read. A separately restored segment folds independently. A wrong-head mutation is present. |
| 13 | Numeric key fails signature membership | **Closed** | `indexSignatures.ts:36–52` narrows the lookup key and normalizes declaration names. Numeric callers such as `wholeCheckPath.ts:78` use `named(key)`. |

## High

### 1. A runner's refusal can change after ingress and expose a live secret

`src/journalRunner.ts:63–69` · `src/historyWire.ts:336–374,390–404` · `src/journalVerify.ts:184–190`

**Breaking declared types required — Yes for the changing discriminant. No for the secret-bearing extra property. Evidence — Read.**

Record a sent command refused by a false guard. Have a full-fidelity runner with the correct hashes return `Refused`, with a reason whose `_tag` initially answers `Input` and subsequently answers `Guard`, and whose `answer` is `false`.

`stopWhyWire` returns the original object for `Input`, `Guard`, `GuardRefused`, `Evaluation` and several other variants. Consequently, the reason used for comparison can be different from the reason first inspected. The original `Input` can agree as `Guard`, and the comparison can be counted.

There is a simpler, fully typed disclosure. Return a reason constructed separately as:

```ts
const why = {
  _tag: 'Guard' as const,
  answer: null,
  extra: Redacted.make('SENTINEL'),
}
```

Against a recorded `Guard(false)`, verification reports `Differs`. Its refusal difference contains `actual: why`, including the live `Redacted`. Structural typing permits the extra property.

The comment at `journalRunner.ts:68` also overstates what `stopWhyWire` validates. For example, it does not validate the answer of a guard.

**Fix** — Snapshot the reason into owned data, validate it against `WhyWire`, and construct the stopped reason exclusively from that data. Use that same reason for comparison, reporting and counting. Apply the boundary recursively to places and origins.

### 2. A runner can correct its wrong state after admission and pass

`src/journalRunner.ts:72–77` · `src/journalHead.ts:58–71` · `src/stateCopyBuiltins.ts:143–145,182–190` · `src/journalVerify.ts:194–216`

**Breaking declared types required — No. Evidence — Read.**

Use a machine with state `{ when: Schema.Date }` and an admitted `Stay` arm that emits nothing. Start at time 5.

The runner receives the state returned by `lent`, whose date was admitted and marked `ours`. Have it set that date to 9 and return:

```ts
{
  _tag: 'Admitted',
  next: state,
  get emitted() {
    state.when.setTime(5)
    return []
  },
}
```

`ownAnswer` admits `next` while the date is 9. Ordinary admission can reuse this date because it is already in `ours`. Reading `emitted` subsequently changes the admitted answer to time 5.

The state comparison now agrees, the empty emission lists agree, and the segment can pass.

The runner's separately copied input protects the folded reference state. It does not protect the runner's answer from subsequent reads of that answer.

**Fix** — Give runner state ingress an admission operation that always detaches mutable built-ins, including previously admitted ones. Finish owning each component before reading the next caller-controlled component.

### 3. A previously admitted date can change the command being recorded

`src/historyRecord.ts:118–142,215–234,297–305` · `src/stateCopyBuiltins.ts:143–145,182–190` · `src/journalEntry.ts:53–69`

**Breaking declared types required — No. Evidence — Read.**

Use the `Setting` fixture in `test/journal-callers.test.ts:185–197`. Obtain a date `d` from an earlier public journal result, for example `Journal.install` with no writes. Its returned `state` is the admitted value at `journalOps.ts:436–439,471`. Start with time 5.

Send `Set` with `{ at: d }`. Implement `hour` through `Operation.implement` with a closure over `d`:

```ts
Operation.implement(hour, when => {
  const answer = when.getTime()
  d.setTime(9)
  return answer
})
```

The step receives an independent date at time 5. The first copy, which the recording retains, uses ordinary `copying()` and can reuse `d`. The closure changes that retained date to 9.

The step writes `n = 5`. The command encodes time 9. Its read-back comparison succeeds because the recording's copy is already at time 9. Folding the stored write also produces 5, so the entry commits.

Running that recorded command again gives 9.

The supplied-value path has the same construction. This example uses the normal implementation API and does not depend on a handwritten `{ run }`.

**Fix** — Detach mutable values at the first recording boundary, before retaining the input or supplied value. Continue to give execution its own independent copy. A failed attempt to create the execution copy must never fall back to lending the retained value.

### 4. Migration and upcasting still return live secrets through map keys

`src/journalMigrate.ts:132–162,234–243` · `src/migrationRun.ts:58–93` · `src/historyMigrate.ts:284–314,444–456` · `src/stateCopyBuiltins.ts:129–137`

**Breaking declared types required — No. Evidence — Read.**

Use the original finding 5 values:

```ts
const key = { id: 'a', extra: Redacted.make('SENTINEL') }
const value = Object.assign(new Date(5), { extra: 1 })
const items = new Map([[key, value]])
```

Give a migration a supplied field `items` declared as `Schema.ReadonlyMap(Schema.Struct({ id: Schema.String }), Schema.Date)`.

The copier refuses the decorated date and prepends the original key. `migrationRun.scrubSegments` maps `Key` directly to `MigrationSegment.Key({ key })`. `Journal.migrate` propagates the resulting `MigrationRefused`. The caller's live secret is reachable through its `why.at`.

The same input in an in-flight command reaches `UpcastRefused.at` through `historyMigrate.toWireSegments`. A failed migration replay can also retain the refusal in `crossings[].refused`.

There is a further append path. Replace the decorated date with an instance of a `Date` subclass that the copier cannot rebuild. That gives `Unreadable` with a place. `historyRecord.ts:268–277` retains the original step refusal in the public result, even though the recorded rejection is place-free. See `transitionStep.ts:339–353` and `journalOps.ts:290–297,376–380`.

**Fix** — Move the object-key cutoff into the shared conversion of unvalidated failure paths. Apply it to public step refusals, migration refusals and upcast errors as well as start and install errors. Keep the original key out of every public failure object.

## Medium

### 5. Non-enumerable foreign identities silently become unknown

`src/journalTake.ts:64–68` · `src/historyRecord.ts:369–375` · `src/journalChoose.ts:60–73`

**Breaking declared types required — No. Evidence — Read.**

Use the `Adder` fixture from `test/journal-take.test.ts:121–143` and construct its identity record as follows:

```ts
const ids = { 'test.take.plus@1': Option.some('one') }
Object.defineProperty(ids, 'test.take.plus@1', { enumerable: false })
```

The property is an own data property, with the expected `Option<string>`. The previous pin reader used `Object.hasOwn`, so it found the identity. `ownIds` uses `Object.keys`, omitting it.

A new append records an unknown identity. Verification of a previously pinned log reports drift with the same implementation and identity.

This is an honest-caller regression.

**Fix** — Capture own string property names, including non-enumerable properties, and continue reading each selected identity once. Alternatively, explicitly reject unsupported descriptors at ingress. Silent disappearance loses evidence.

### 6. A compatible public number encoding causes a secret skip

`src/journalVerify.ts:81–85,146–154` · `src/historyRedact.ts:354–380` · `test/soundness-history-review.test.ts:1655–1683`

**Breaking declared types required — No. Evidence — Read.**

Use an arm with input:

```ts
Schema.Struct({
  secret: Schema.NullOr(Schema.Redacted(Schema.String)),
  reading: Schema.Number,
})
```

Have it increment a counter independently of both fields. Give `verifyDecoded` a log whose last command contains:

```json
{ "secret": null, "reading": "NaN" }
```

The codec explicitly supports this legacy spelling of a number. It decodes to numeric `NaN` and re-encodes as a `metakit/NonFinite` envelope.

The arm can hold a secret, so the whole-command comparison treats this public encoding difference as evidence of a removed secret. Verification reports `Partial` and increments `redacted`, although the secret was absent and the command could have been compared.

The previous marker check would have run this command. This is a compatibility regression for accepted text. I did not establish that the current journal encoder itself emits this spelling.

**Fix** — Derive the skip from the redacting decoder's consumption of a secret marker. Preserve compatibility normalization of unrelated public values. A failed re-encoding also deserves its own diagnostic rather than automatically counting as a secret.

### 7. Install can silently discard every supplied write

`src/journalOps.ts:421–426,455–471` · `src/historyBudget.ts:380–393`

**Breaking declared types required — No for the numeric proxy result. It violates the ordinary array-length invariant. Evidence — Read.**

Give `Journal.install` a proxy around a genuine one-element array containing a valid write setting `n` to 7. Have its `get` trap answer `NaN` for `length` and forward everything else.

`snapshotPayloadOnce` captures the length but never checks it. The loop executes zero iterations. The empty copy passes the write-shape check, and the install commits a new revision with the original state.

`ownList` would refuse this length. Install takes another path.

**Fix** — Share the validated array-length operation between the snapshot reader and `ownList`. Preserve the snapshot reader's deeper property and value checks. Test malformed lengths on nested arrays too.

### 8. Verification asks the runner's command which emission codec to use

`src/journalVerify.ts:143–145,159–169,177,204–213` · `src/historyEntryEncode.ts:223–247`

**Breaking declared types required — Yes, mutation of a readonly command. Evidence — Read.**

Use the `Counter.Add` fixture from `test/journal-take.test.ts:20–33`. Wrap the reference runner, obtain its completely correct answer, then execute:

```ts
Object.assign(command, { arm: 'Elsewhere' })
```

Return the unchanged answer.

The state comparison succeeds. The emission comparison calls `encodeEmittedList(Option.some(command.arm), …)` using the changed arm. Lookup fails, and the verifier reports an emission difference at index 0.

The new test at `test/journal-take.test.ts:295–304` exercises the changed command alongside a wrong state. That exits before this emission lookup.

**Fix** — Use the recorded arm, captured before calling the runner, for every later codec selection. Keep the existing independent route reconstruction.

### 9. A failed recording copy can cause another read and execute the step

`src/historyRecord.ts:134–142,218–242` · `src/copyWalk.ts:278–295`

**Breaking declared types required — No for `appendRaw`. Evidence — Read.**

Give `appendRaw` an input proxy whose first descriptor for `by` is an accessor and whose subsequent descriptors are enumerable data properties holding `1`. Use an arm with a foreign operation that records whether it was called.

The initial recording copy fails. The recorder falls back to `read.input`, then `lentUnder` tries to copy that original input again. The second copy can succeed and the step can run.

Only after execution does the recorder notice the missing first copy and return `UnrecordableError`.

Consequently, a command whose first reading was refused can execute caller code. This is independent of the known unobservable-write double execution.

**Fix** — Preserve the first copy failure with its stage and classification. Construct the corresponding rejection without asking the original input again. Never execute a step using a value recovered by retrying failed ingress.

## Low

### 10. `sameLive` still joins an `Option` the whole check refuses

`src/journalSame.ts:120–123` · `src/stateCopyForms.ts:170–200` · `test/journal-same.test.ts:148–168`

**Breaking declared types required — No. Evidence — Read.**

Compare:

```ts
const a = Option.some(1)
const b = Object.assign(Option.some(1), { extra: 1 })
```

`sameLive` compares the contained numbers and returns true. The whole check for `Schema.Option(Schema.Int)` requires exactly the own property `value`, so it refuses `b`.

This is the same admission-law class as old finding 9. The new explicit admission of the folded state protects the append path from relying solely on this law. I found no committed invalid head from this example.

**Fix** — Share the representation check for `Option` between copying and equality, or restrict the law to values already admitted and enforce that restriction at its call sites. Include decorated `Some` values in the generated table.

### 11. The text encoders can return syntactically invalid JSON

`src/journalCodec.ts:102–114` · `src/journalPending.ts:75–78,106–108`

**Breaking declared types required — Yes. Evidence — Read.**

Call either encoder from JavaScript with `{ space: 'x' }` and a nonempty value.

`JSON.stringify` accepts a string indentation argument and inserts `x` before nested fields. The resulting text is invalid JSON. Both corresponding decoders refuse it at parsing.

The read-back checks validate the values before this final formatting operation.

**Fix** — Validate `space` as a number at both public entry points through one shared option reader.

## Search coverage

| Area | What I searched and traced |
|---|---|
| A | Handle reconstruction, own versus enumerable properties, `Option` contents, array lengths and methods, runner preparation, hashes, outcome tags, refusal conversion, emitted records, post-run command reads, comparison counters and missing pins. I also checked the separate installation and compaction list readers. |
| B | `copied`, `copiedUnder`, `lentUnder`, `apart`, `ours`, `made`, mutable built-in reuse, ordinary and fallback recording, returned public states, folded states, checkpoint construction and references retained across calls. |
| C | Command and entry encoders and decoders, `withEscapes`, redacting links, compatible numeric encodings, `sameText`, pending and envelope validation, JSON formatting, and failure paths through state copying, migration, upcasting and append. |
| Key declarations | `declaredAt`, `named`, signature selection, declared-field lookup, variant-check combination, issue-path descent, History field walkers, redaction plans and the new overlap fixtures. |
| Remembered heads | The settled-state predicate, lookup and insertion sites, the generated plain-state walks, independent restored folds and the new mutation anchor. |

## What I did not check

- I ran no programs, test suites, typechecks, builds, mutations or model checkers. Every verdict and counterexample above is from source tracing.
- I did not independently establish runtime behavior for every Effect Schema combination, or prove that all possible encoded commands have unique secret-erasure interpretations.
- I did not run the remembered-head mutation. The generated walk now reaches the cache by construction, although its `settled` assertion alone would not detect a disabled cache.
- I excluded the known cases and modules specified in the request. I inspected supporting modules only where needed to follow a journal call.
- I made no edits and did not use the working tree as the source under review.

**The principal blockers are findings 1–4.** The journal now carries the correct folded head forward, but it still needs ownership of the complete runner answer, independent recording copies at first ingress, and a shared safe failure-path conversion.