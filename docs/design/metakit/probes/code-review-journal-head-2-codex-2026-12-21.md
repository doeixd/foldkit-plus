**Verdict: Reject**

| Prior finding | Status | Remaining counterexample |
|---|---|---|
| 1. Checkpoint changed by callback | Closed | The checkpoint uses the independently folded state. The returned append result remains mutable, discussed below. |
| 2. Missing foreign pin passes verification | **Not closed** | Verification catches the omission immediately, but a subsequent append can supply the missing pin retroactively. |
| 3. Unnamed migration accepted by compaction | Closed | The accepted indexes are copied and validated before membership checks. |
| 4. Store segment list read repeatedly | **Not closed** | A nonprimitive `length` with changing numeric coercion defeats the captured length. No throwing getter is needed. |
| 5. Mutable retention options | Closed | Numeric options are reconstructed and frozen. The existing `nodeOps.ts` initialization freezes Effect's shared `None`. |
| 6. Unsafe revision and segment counts | Closed | The segment constructor checks the index, base and end revisions. Append checks its counter. |
| 7. Forged stream and authority identifiers | Closed | Operations reconstruct handles from validated names. |
| 8. Migration identity in `replayAcross` | Closed | Crossings compare executable hashes, distinguish unknown identity and check schema endpoints. |
| 9. Circular TLA+ compaction invariant | Closed | `Shows` records independent evidence of disagreement. |
| 10. Selective migration acceptance | Closed | `CompactAcceptingLater` exercises the earlier-unaccepted, later-accepted case in both the model and conformance adapter. |

Eight of the ten findings are closed. Two remain open, and there are additional implementation defects.

## High

### 1. An append can retroactively supply an earlier entry's missing foreign identity

**Files** — `src/journalPins.ts:61–84`, `src/journalOps.ts:302–319`, `src/journalMigrate.ts:102–110`.

The new bidirectional comparison correctly classifies missing dependencies as `Unknown` during verification. The append path still treats every missing pin as a legitimate addition to the existing segment.

**Input**

1. Use the `Clock` fixture in `test/journal-callers.test.ts:149–177`.
2. Record one `Tick` with both foreign identities.
3. Remove `test.journal.hour@1` from the encoded segment's foreign pins.
4. Restore the text into the store. Verification now correctly reports `Unknown`.
5. Append another `Tick` with both identities supplied.
6. Verify again with the original implementations.

`merged` adds the missing identity to the existing segment. Both entries now have that identity attributed to them, and verification can pass. There is no evidence that the earlier execution used that implementation.

Migration has the related problem that it asks `pinnedAs` only for `Changed`, ignoring `Missing`.

**Fix** — Before merging, establish which foreign dependencies the previously recorded arms require. A missing required identity must remain unknown for the earlier entries. Refuse the inconsistent segment or open a separate segment for the new execution. Apply the completeness check to migration too.

Extend the existing missing-pin test through append, migration, encoding and verification.

### 2. Verification ignores the hashes of the definitions the prepared runner actually uses

**Files** — `src/journalVerify.ts:209,255–265,312–318`, `src/journalChoose.ts:52–83`, `src/historyTypes.ts:334–352`.

`chosen` establishes identity from the supplied machine. `runner.prepare` separately returns `Prepared.hashes`. The journal never examines those hashes.

**Input** — Record an arm computing `count + 1` from `count = 1`. Supply the original machine to verification and a full-fidelity runner prepared against a different arm computing `count + count`. Let the runner accurately return that different arm's hash.

Both executions produce 2. The journal can report `Pinned`, `Agreed`, and `passed === true`, despite the runner explicitly reporting a different executable identity.

This requires no dishonest runner or forged result. A runner using a stale compiled definition is sufficient.

**Fix** — Compare the prepared runner's hashes against the recorded pins for every executed arm before accepting its comparisons. Missing, unknown and differing hashes must prevent a pass. Keep the diagnostic distinct from machine selection so callers can identify a stale runner.

### 3. A store can still change the effective segment count after the length read

**File** — `src/journalSegment.ts:211–223`.

Capturing `length` once eliminates repeated property reads. It does not establish that the captured value is a number. Both the initial comparison and each loop comparison can independently coerce it.

**Input**

```js
let calls = 0
const length = {
  valueOf: () => ++calls === 1 ? 2 : 0,
}

const segments = new Proxy([...log.segments], {
  get(target, key) {
    return key === 'length' ? length : Reflect.get(target, key)
  },
})
```

The initial check succeeds. The loop executes zero times. `readLog` returns a successful snapshot holding an empty array, and `headRevision` subsequently dereferences a missing segment.

A coercion sequence of `2, 1, 1` instead accepts only the first segment of a two-segment snapshot while retaining the original version.

I confirmed the empty-array behavior with a small standalone JavaScript probe. Nothing throws during the store read, so the accepted throwing-getter exception does not apply.

**Fix** — Require `isCount(length) && length > 0` before using it. Validate the version as a primitive string at the same ingress. Add both coercion sequences alongside the existing changing-length regression.

## Medium

### 4. Verification can skip full-fidelity comparisons and subsequently report full fidelity

**File** — `src/journalVerify.ts:167,184,312–318`.

The verifier reads `runner.fidelity` separately when comparing refusals, comparing emitted records and constructing its report.

**Input** — Use a single admitted entry whose stored emitted record has been changed, leaving its state untouched. Wrap the reference runner with this property.

```js
let reads = 0
Object.defineProperty(runner, 'fidelity', {
  get: () => ++reads === 1 ? 'state-only' : 'full',
})
```

The emitted-record comparison is skipped. The final report nevertheless says `full`. With matching pins and state, `passed` accepts it.

The same issue applies to a changed refusal reason.

**Fix** — Capture and validate the fidelity once when taking the runner. Use that primitive for every comparison and every segment report. Capture the budget limits similarly, since `resolveBudget` currently retains the caller's budget object after validating its fields.

### 5. `open` can create a segment that its own codec refuses

**Files** — `src/journalOps.ts:208–223`, `src/journalSegment.ts:26–37`, `src/journalCodec.ts:43–48`.

`open` passes `options.mode` directly into the segment constructor. The constructor establishes JSON representability and safe counts, but never establishes the mode's runtime domain.

**Input**

```js
yield* Journal.open(s, Counter, { count: 0 }, {
  mode: 'invalid',
})
```

The in-memory store accepts the segment. `Journal.encode` produces text that `Journal.restore` rejects because the codec permits only `host` and `client`. Meanwhile, history recording decides whether client restrictions apply using `mode === 'client'`, so the invalid mode follows host behavior.

The same class of defect exists for a foreign identity supplied as `Option.some(42)` by JavaScript. It can become JSON data even though the restored pin requires a string.

**Fix** — Validate modes and foreign identity values at ingress, using the same runtime domains as restoration. Ensure construction cannot mint an owned segment whose structural metadata restoration refuses.

### 6. Live secrets can be retained in revision errors

**Files** — `src/journalOps.ts:126–135`, `src/journalReplay.ts:68–75`, `src/journalTypes.ts:225–244`.

The operation paths copy unchecked revision options directly into typed error fields.

**Input**

```js
const secret = Redacted.make('private')

yield* Journal.append(s, Counter, add, {
  expectedRevision: secret,
})
```

The resulting `JournalConflictError.condition.expected` holds the live `Redacted` object. `Journal.replay(s, { schema: Count, upTo: secret })` similarly puts it in `RevisionOutOfRangeError.requested`.

Effect's redacted string rendering does not remove the object from the error. A consumer holding the error can recover it.

**Fix** — Validate revision arguments as primitive safe counts before constructing errors containing them. Invalid runtime types should produce a diagnostic that carries no caller value. Cover both error paths with a recursive live-secret assertion.

### 7. The checkpoint callback can change the successful append result

**Files** — `src/journalOps.ts:324–334,359–365`, `test/journal-callers.test.ts:90–117`.

The checkpoint fix correctly protects the committed state. The callback still receives `stepped.recording.state`, which is subsequently returned as the append's state. The successful step result also contains that same state.

**Input** — Use the existing checkpoint regression unchanged, but retain the entire append result instead of destructuring only `checkpointed`.

After `after.when.setTime(9)`, the returned append state can contain `Date(9)`, while replay and the committed checkpoint contain `Date(5)`.

The new regression checks the latter two and misses the returned value.

**Fix** — Give the predicate detached arguments wherever they can change. Preserve the caller-facing step result independently of the predicate. Assert agreement among the returned state, successful step state, replay and checkpoint in the regression.

### 8. `migrate` reads foreign implementations twice

**Files** — `src/journalMigrate.ts:121–143`, `src/migrationRun.ts:48–51,174–186`, `test/journal-head.test.ts:714–736`.

The migration runner reads and snapshots `options.foreign`. After the migration runs, the journal calls `readForeignOption(options)` again to upcast in-flight commands.

**Input** — Supply a proxy whose `getOwnPropertyDescriptor` trap returns a data descriptor containing implementation table A on the first request for `foreign`, and table B thereafter. Include a migration and an in-flight command transformation that both use that operation.

The state migration and command transformation can execute against different implementation tables within one operation. The second read can also fail, in which case the upcast silently proceeds without the foreign table.

`options.foreignIdentities` is independently read twice as well.

**Fix** — Snapshot the relevant migration options once before executing the migration. Pass the same held foreign table to state migration and command upcasting. Reject an unreadable table consistently.

The existing test exercises a throwing accessor. It does not establish the advertised read-once property for a proxy supplying readable data descriptors.

## Low

### 9. The pending encoder can select one arm's codec and write another arm's name

**File** — `src/journalPending.ts:44–55`.

`encodePending` reads `item.command.arm` to select the codec, then reads it again when constructing the encoded command. It also repeatedly retrieves `item.command`.

**Input** — Give `arm` a getter returning `A` on its first read and `B` on its second, with different input schemas for the two arms.

The encoder can successfully produce a command named `B` containing input encoded under `A`. The pending decoder rejects that text or interprets it under the wrong arm.

**Fix** — Snapshot each command and its arm before selecting the codec. Validate the pending identifier and duplicate policy on encoding as well if successful encoding is intended to guarantee decodability.

## What I did not check

- I made no file changes and ran no test suites, typechecks, mutation runs, TLC or benchmarks.
- I ran only the small standalone coercion probe described in finding 3. The other counterexamples are derived from source inspection.
- I did not exhaustively establish agreement across every Schema family, custom codec, redaction plan, keyed collection or migration transformation.
- I inspected the targeted regressions and relevant model and conformance changes. I did not independently establish mutation coverage for every scoped test assertion.
- I excluded `journalVisible*.ts`, unrelated working-tree changes and the accepted exceptions in the request.

The remaining foreign-pin relabelling, unchecked prepared-runner identity and store-length coercion are independently sufficient to withhold confirmation.