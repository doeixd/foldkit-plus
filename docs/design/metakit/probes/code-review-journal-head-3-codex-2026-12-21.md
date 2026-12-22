**Verdict: Reject**

| Round | Finding | Status | Remaining counterexample |
|---|---|---|---|
| 2 #1 | Retroactively supplying foreign pins | Closed | `joinPins` checks earlier dependencies before adding foreign pins. Migration checks missing pins. |
| 2 #2 | Ignoring prepared runner hashes | **Not closed** | The runner receives the mutable array subsequently used to check its hashes. Clearing it bypasses the check. See #3. |
| 2 #3 | Coercible segment count | Closed | `isCount(length)` excludes objects before iteration. The separate version validation gap remains in #6. |
| 2 #4 | Changing runner fidelity | Closed | Fidelity is captured once. Budget fields are copied before verification. |
| 2 #5 | Invalid mode and foreign identity | Closed | `open` validates the mode and `inLog` validates present identities. Another construction-versus-restoration discrepancy remains in #1. |
| 2 #6 | Live secrets in revision errors | Closed | `numberOf` excludes nonnumeric values before constructing those errors. |
| 2 #7 | Checkpoint predicate changes append result | Closed | The predicate receives detached mutable states. The regression checks both returned states. |
| 2 #8 | Migration reads foreign implementations twice | **Not closed** | A failed first read returns the original options to the migration runner, which reads them again. See #4. |
| 2 #9 | Pending encoder changes arms | Closed | The command and arm are captured once. Identifier validation remains asymmetric. See #7. |
| 1 #2 | Missing foreign pin passes verification | Closed | Bidirectional pin comparison and the new append and migration checks cover the earlier counterexamples. |
| 1 #4 | Store segment list read repeatedly | Closed | The length is captured and validated, and each element is read once into an owned array. |

Nine of eleven are closed. The first two new findings below concern ordinary, type-correct application data.

## High

### 1. `install` can commit a segment that `restore` refuses

**Files** — `src/journalOps.ts:412–449`, `src/journalCodec.ts:37–40,101–103`, `src/journalSegment.ts:27–37`.

**Requires breaking declared types?** No.

TypeScript permits additional properties on a structurally assignable variable. An application can attach bookkeeping to an observed write.

```ts
const write = {
  kind: 'path' as const,
  path: ['count'],
  value: 50,
  source: 'server',
}

yield* Journal.install(s, Counter, Journal.authority('ops'), [write])
```

The snapshot preserves `source`. `isValidWritePlace` checks the path. Both `sanitizeObservedWrites` and `encodeWriteWire` spread the write, preserving the additional property. Applying the write and comparing the resulting state succeed.

The segment constructor accepts the resulting JSON. The strict segment decoder subsequently rejects `source` because it is absent from the `ObservedWrite` schema.

A memory-backed application can therefore successfully install a change and lose the ability to restore its journal after saving it.

**Fix** — Establish the exact wire shape of each installed write before committing. Use the same structural validation as restoration, including nested key descriptors. Either construct the canonical write from its declared fields or refuse additional fields consistently. Add an install → encode → restore regression using the variable above.

### 2. Full-fidelity verification can accept different emitted collection contents

**Files** — `src/journalVerify.ts:187–193,364–375`, `src/historyWitness.ts:51–79`, `src/historyEscape.ts:322–367`.

**Requires breaking declared types?** No.

The journal decodes emitted records into live values and compares them through `compareEmitted`. That helper calls `encodeForCompare` without a codec.

Consider an arm emitting a field whose schema is `Schema.ReadonlyMap(Schema.String, Schema.Int)`.

```ts
// Recorded emission, after decoding
{ _tag: 'Updated', values: new Map([['a', 1]]) }

// Runner emission
{ _tag: 'Updated', values: new Map([['a', 2]]) }
```

`escapeWireValue` preserves the nonplain map when `allowNonPlain` is true. Canonicalization rejects the class instance, and the fallback uses `JSON.stringify`. Both maps become `{}`.

The same problem applies to ordinary JavaScript sets. A changed encoded emission in the final segment can consequently compare equal to the original runner answer, allowing `Agreed` and `passed`.

There is a related defect for a live bigint reaching this comparison. `escapeWireValue` explicitly throws for bigint before canonicalization.

**Fix** — Compare emitted records using the arm's actual recorded-value codec, or use the journal's live-value comparison after removing secrets on both sides. Treat an uncomparable emission as a failed comparison. Add regressions that change only an emitted map value and only a set member, leaving the state, command and pins unchanged.

### 3. A runner can remove the arms whose prepared hashes are checked

**File** — `src/journalVerify.ts:261–271,347–360`.

**Requires breaking declared types?** It requires mutating a readonly argument. JavaScript can do this directly. TypeScript can also permit it through array narrowing.

The new hash comparison uses the same array passed to `prepare`.

Extend the stale runner from `test/journal-callers.test.ts:269–293` so that it clears the supplied array after preparing its different definition.

```ts
prepare: (_machine, arms, mode) =>
  Effect.map(
    referenceRunner.prepare(Doubling as never, arms, mode),
    prepared => {
      if (Array.isArray(arms)) arms.length = 0
      return prepared
    },
  )
```

Use the existing example where incrementing and doubling both produce 2.

`preparedFromOthers` now receives an empty list. Its filter examines no hashes. The earlier machine selection still says `Pinned`, and the runner's coincidentally correct answer can pass.

This also works with an empty prepared hash map. The runner need not forge a digest.

**Fix** — Keep the required arm list private. Pass a separate frozen copy to `prepare`, and compare prepared hashes against the independently retained required arms and identities. Add a regression that mutates the preparation argument before returning a stale runner.

## Medium

### 4. Migration retries an unreadable foreign option

**Files** — `src/journalMigrate.ts:74–82,133–151,210–229`, `src/migrationRun.ts:48–55,174–177`.

**Requires breaking declared types?** No. It requires a changing proxy or equivalent unusual in-process behavior.

`foreignOnce` returns the original options when `readForeignOption` fails. Its comment assumes that the migration runner will subsequently refuse them. That depends on the second read producing the same answer.

Modify the proxy in `test/journal-callers.test.ts:456–516` so that its first descriptor lookup throws and its second supplies a valid implementation.

```ts
getOwnPropertyDescriptor(target, key) {
  if (key !== 'foreign') {
    return Reflect.getOwnPropertyDescriptor(target, key)
  }
  if (++asked === 1) throw new Error('unreadable')
  return {
    ...Reflect.getOwnPropertyDescriptor(target, key)!,
    value: table(2),
  }
}
```

Keep `target.foreign` equal to `table(1)`.

The state migration can now use `table(2)`. The subsequent ordinary property access for command upcasting sees `table(1)`. The migration can commit despite the failed first read.

`replayAcross` shares the retry behavior.

**Fix** — Return a `Result` from `foreignOnce`. Convert the first failed read directly into the appropriate `MigrationRefused` and retain only successfully snapshotted implementations. Test a failing first descriptor followed by a readable one, with an assertion that the lookup happened exactly once.

### 5. Decode limits remain vulnerable to changing accessors

**Files** — `src/journalCodec.ts:133–141`, `src/journalPending.ts:70–79`, `src/historySchema.ts:38–91`.

**Requires breaking declared types?** No.

Both journal decoders pass the caller's options directly to `validateJsonLimits`. That function reads the same limits during validation, length testing, byte testing and depth scanning.

```ts
let reads = 0
const limits = {
  get maxBytes() {
    return ++reads <= 2 ? 1 : 1_000_000
  },
  maxDepth: 64,
}
```

A valid journal larger than one byte passes the initial validation of a one-byte limit and can subsequently pass the actual size checks using the larger value.

The equivalent changing `maxDepth` accessor affects the nesting check. This also reaches `verifyDecoded` through `restore`.

**Fix** — Capture both primitives once in the shared limits validator and use those locals for validation, enforcement and diagnostics. Cover changing getters for both limits in the journal and pending decoders.

### 6. Store versions are forwarded without runtime validation

**Files** — `src/journalSegment.ts:208–241`, `src/journalStore.ts:51–59`, `src/journalOps.ts:362–366`.

**Requires breaking declared types?** Yes, by the store implementation.

The segment-list fix validates the captured length, but `readLog` still copies `version` unchanged.

A store can return an otherwise valid snapshot containing:

```js
{
  ...snapshot,
  version: Redacted.make('private'),
}
```

The read succeeds. A subsequent append passes that live object to `store.commit` as its version argument.

A mutable object with a changing string coercion similarly reaches an adapter expecting an immutable version token. This finding does not require a throwing store getter.

**Fix** — Reject a version whose runtime type is not primitive string at `readLog`. Use a typed log error that contains no supplied value. Test that an invalid version prevents the commit callback from being entered.

## Low

### 7. Pending encoding accepts identifiers its decoder refuses

**File** — `src/journalPending.ts:36–67,96–116`.

**Requires breaking declared types?** No.

Using the existing pending command fixture:

```ts
const pending = [
  { id: 'duplicate', command },
  { id: 'duplicate', command },
]
```

`encodePending` returns JSON successfully. `decodePending` refuses the duplicate. An empty identifier or an identifier containing an ASCII control character has the same asymmetry.

The new arm regression establishes that the selected codec and recorded arm agree. It does not establish that the successfully encoded pending queue can be recovered.

**Fix** — Share the identifier and uniqueness checks between encoding and decoding. Add round-trip tests for valid queues and explicit encoder refusals for invalid identifiers.

### 8. `replayAcross` accepts an empty log

**File** — `src/journalMigrate.ts:208–245`.

**Requires breaking declared types?** No. `JournalLog.segments` is a `ReadonlyArray`.

```ts
const empty = { ...log, segments: [] }
const result = yield* Journal.replayAcross(empty, [])
```

The loop never runs. The operation succeeds with `state: undefined` and `crossings: []`, although the journal requires at least one retained segment.

This is particularly easy to encounter when constructing a filtered journal for inspection. Other journal ingress paths refuse an empty segment list.

**Fix** — Apply the common nonempty-log validation before iterating. Reject an empty log with `JournalLogError` and reason `empty`. Consider representing the nonempty requirement in the public log type as well.

## What I did not check

- I made no file changes and ran no test suites, typechecks, mutation runs, TLC or benchmarks.
- I attempted a small read-only comparison probe. The installed Effect dependency was inaccessible in this environment, so the counterexamples above are based on source tracing and were not executed.
- I inspected the targeted caller regressions and relevant lifecycle and conformance paths. I did not establish mutation coverage for every scoped assertion or independently verify every TLA+ invariant.
- I did not exhaustively audit every schema family, custom codec, recursive redaction plan, collection representation or foreign implementation.
- I excluded `journalVisible*.ts`, unrelated working-tree changes and the accepted exceptions.

**The install round-trip failure and full-fidelity emission comparison are sufficient to reject independently of the hostile-input findings.**