**Verdict: Reject**

| Round 6 finding | Status | Remaining counterexample |
|---|---|---|
| 1. Installed writes that cannot be restored | Closed | None found. `isStoredWrite` checks the encoded write against the strict wire codec. |
| 2. Emitted maps and sets compare equal despite different contents | Closed | None found. `firstParted` now uses `liveDifference`. |
| 3. Runner removes the arms used for hash checking | Closed | None found. Preparation receives a separate array. |
| 4. Migration retries an unreadable foreign option | Closed | None found. The failure survives `foreignOnce` as a `Result`. |
| 5. Changing decode limits | Closed | None found. The shared validator captures both limits once. |
| 6. Unvalidated store version | Closed | None found. `readLog` requires a primitive string. |
| 7. Pending encoding accepts identifiers decoding refuses | Closed | None found. Both directions use `idIssueOf`. |
| 8. Empty `replayAcross` succeeds | **Not fully closed** | An accessor returning a nonempty list on the first read and an empty list on the second still gives successful replay with `state: undefined`. See #5. |

All paths below are relative to `packages/metakit`. The findings are based on source tracing.

## High

**1. A foreign reduction can escape pinning and pass verification.** `src/journalPins.ts:25–34`, `src/historyRecord.ts:289–318,367–378`, `src/historyRunner.ts:93–105`. **Breaking declared types required: No.**

Use a transition whose write computes `Arr.reduce(state.items, addOp, each => each.price)`, using the foreign commutative monoid already illustrated in `test/arr-dual.test.ts:32–45`.

The reduction stores its foreign operation in `Rows.op` (`src/ops/arr.ts:395–405`). `collectForeignOps` visits the source, predicate, value and assignments of `Rows`, but never visits `op`.

Consequently:

- Append records no foreign identity for the reduction, even when supplied.
- An append with a different implementation identity can extend the same segment.
- Verification uses the same incomplete dependency collection. With an implementation giving the recorded answer, it can report `Pinned`, `Agreed` and `passed` without an identity for that operation.

This also defeats the protection against retroactively completing foreign pins, because that check asks the same collector.

**Fix:** Include `Rows.op` in the common foreign dependency traversal. Prefer the existing complete operation traversal over maintaining another list of node cases. Test missing and changing reduction identities through append, verification and migration, with an input on which the implementations agree.

**2. A state disagreement containing a bigint can turn verification or compaction into a defect.** `src/journalVerify.ts:183–186`, `src/journalCompact.ts:68–76`, `src/historyWitness.ts:125–148`, `src/historyEscape.ts:329–333`. **Breaking declared types required: No.**

Use a state containing a `Schema.BigInt` field and a numeric counter. Record a checkpoint, then change only its counter in the encoded journal. Leave the bigint unchanged.

The schema-directed comparison can establish that the states differ. Both callers subsequently ask `findDiffPlaces` to explain the difference. It visits every field and passes the live bigint to `escapeWireValue` without its codec. That function explicitly throws for bigint.

The disagreement therefore escapes the typed report or continuity error. Automatic compaction also cannot recover through `Effect.result` from that defect.

**Fix:** Derive diagnostic places through a total comparison that supports the live state domain. At minimum, fall back to the root place when finer localization is unavailable. Test both verification and compaction with an unchanged bigint beside the changed field.

## Medium

**3. A restored pin named `constructor` can crash the reference runner.** `src/journalChoose.ts:56–69,87–91`, `src/journalVerify.ts:260–268`, `src/historyRunner.ts:87–96`. **Breaking declared types required: No.**

Add `"constructor":{"_tag":"None"}` to `pins.arms` in an otherwise valid journal for a machine with no such arm. `chosen` detects drift but still selects the sole candidate. Preparation retrieves the inherited `Object` constructor from the ordinary transition dictionary and passes it to `transitionParts`, which expects a transition with `when.node`.

**Fix:** Require own membership before retrieving a transition in every runner preparation path. Exercise `constructor`, `toString` and `__proto__` through `verifyDecoded`, asserting a report or typed refusal.

**4. An invalid verification budget can put a live secret in the report.** `src/journalVerify.ts:110,226–228`, `src/historyBudget.ts:32–49`. **Breaking declared types required: Yes.**

Pass `{ steps: Redacted.make('private'), evaluations: 10 }` as the budget from JavaScript. The invalid-budget branch constructs `Exceeded` with `limit: budget[which]`, retaining the live object in the report.

This differs from the accepted behavior for invalid options because the supplied value survives.

**Fix:** Reject nonnumeric budget fields before constructing a report, with a value-free error naming the field. Cover both budget dimensions.

**5. `replayAcross` still reads the segment list twice.** `src/journalMigrate.ts:208–220,247`. **Breaking declared types required: No.**

```ts
let reads = 0
const changing = {
  ...log,
  get segments() {
    return ++reads === 1 ? log.segments : []
  },
}
```

`Journal.replayAcross(changing, [])` passes the length guard and iterates an empty array. It returns success with `state: undefined`.

**Fix:** Capture and validate one owned segment sequence before replay, sharing the store's segment-list validation where possible. Check ownership before accessing `segment.index` as well.

## Low

**6. Valid verification budgets implemented with prototype getters are ignored.** `src/journalVerify.ts:110`. **Breaking declared types required: No.** A class with `get steps() { return 100 }` and `get evaluations() { return 100 }` satisfies `VerifyBudget`, but spreading its instance produces `{}` and verification reports exhaustion. Capture the two named properties explicitly.

**7. The memory-store version eventually stops changing.** `src/journalStore.ts:82–95`. **Breaking declared types required: No.** After the numeric counter reaches `2 ** 53`, incrementing it can return the same number, allowing consecutive commits against one version. Use a bigint counter converted to text. This is practically remote.

**8. The decode-limit regression covers only one public decoder.** `test/journal-callers.test.ts:531–551`. **Breaking declared types required: No.** The changing-limit fixture checks `restore` but would remain green if `decodePending` stopped using the shared validator. Run the fixture against both decoders and `verifyDecoded`.

**9. The documented generated replay agreement test is not evident in the scoped tests.** `test/journal-head.test.ts:92–111,480–519`, `docs/design/metakit-journal-head-DESIGN.md:291`. **Breaking declared types required: No.** The inspected examples use fixed walks and separate rich-value fixtures. Add generated mixed walks comparing remembered heads, restored heads and public replay at every retained revision.

## What I did not check

- I made no edits and ran no test suites, typechecks, mutation runs, TLC or benchmarks.
- I did not execute the counterexamples. The bigint finding in particular warrants a focused executable regression.
- I inspected the lifecycle model and its conformance bridge selectively. I did not establish every invariant or independently validate every mutation.
- I did not exhaustively audit recursive schema combinations, custom codecs, every foreign operation form or every scoped test assertion.
- I excluded unrelated working-tree changes, `journalVisible*.ts` and the accepted exceptions.

**The foreign reduction omission is sufficient to reject independently.** It affects ordinary typed applications and undermines the central claim that successful verification establishes the identities of the operations that ran.