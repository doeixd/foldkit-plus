# History confirming review — Round 2

**Verdict: NEEDS WORK**

Reviewed commit `0284a5d7e7d5b226da0fb68e3725daebf5ec69ae` against the Round 1 findings. The commit resolves several specific defects, but four High findings and two blocking Mediums remain. I would withhold soundness and Rule 43 approval.

All citations below refer to the pinned commit, relative to `packages/metakit/`.

## 1. Round 1 disposition

| Finding | Status | Round 2 assessment |
|---|---|---|
| H1 — Read-once ingress | **Partial** | Header, command and tag dispatch are snapshotted. Nested payloads and expression nodes remain live. `src/historyRedactedMarkers.ts:364–375,390–394,465–488`, `src/historySchema.ts:517–551` |
| H2 — Immutable certificates | **Partial** | Restoration is integrated into snapshot construction, but mutable built-ins and fallback references survive. `src/historyReplay.ts:243–314,440–560`, `src/historyTypes.ts:291–300` |
| H3 — Keyed-write identity | **Partial** | Scalar and structured key checks, key-field protection and insertion identity checks exist. Keyed-field value resolution loses branch correlation. `src/historyFlow.ts:187–244,291–299,343–371`, `src/historySchema.ts:245–276` |
| H4 — Union preservation | **Partial** | Field alternatives survive traversal in either order. Keyed writes can combine incompatible alternatives. `src/historyEscape.ts:71–134`, `src/historyFlow.ts:291–304`, `test/soundness-history-review.test.ts:1539–1634` |
| H5 — Legacy numeric wire | **Partial** | Pure-number compatibility and string-union separation are implemented. Historical hash compatibility remains untested. `src/historyRedact.ts:345–389,409–427,523`, `test/version-keys.table.ts:1070–1076`, `test/soundness-history-review.test.ts:1637–1682` |
| M1 — Whole-value checks | **Closed** | Raw `ReadonlySet` adaptation is scoped to the leaf. Both whole-value checks remain active. `src/historyRedactedMarkers.ts:151–224`, `src/historySchema.ts:149–180` |
| M2 — Executable non-plain payloads | **Partial** | Ordinary non-plain records are rejected. Array subclasses retain executable behavior. `src/historyEncode.ts:61–82,93–105`, `src/historyEscape.ts:344–357` |
| M3 — Emitted restoration | **Closed** | Both admitted outcomes and authored admitted expectations receive emitted-schema restoration. `src/historyReplay.ts:404–423,451–486`, `test/soundness-history-review.test.ts:1256–1403` |
| L1 — Schema fallback and bundle isolation | **Closed** | Registration removed, expression decoders relocated, internal callers use `getMachineCodecs`. `src/historyCodec.ts:48–109`, `src/historyRecord.ts:68`, `src/historyMigrate.ts:161`, `src/journalOps.ts:379`, `src/temporalBfs.ts:210`, `src/temporalShrink.ts:196` |
| L2 — Constructor failure | **Closed** | Missing constructor links throw, and snapshot failure prevents verification. `src/historyReplay.ts:150–165`, `src/historyVerify.ts:97–102` |
| H10 — Redacted expressions | **Closed** | Encode checks redacted paths. Verification checks post-predicate and witness-predicate taint. `src/historySchema.ts:541–553`, `src/historyVerify.ts:435–443,499–500`, `src/historyWitness.ts:259–280` |
| Rule 43 | **Open** | New silent fallbacks and duplicated schema adaptation remain. `src/historyReplay.ts:251–255,415–423,512–526`, `src/historyRedactedMarkers.ts:132–138`, `src/historyRedact.ts:396–402` |

## 2. Remaining and new findings

### High 1 — Expression nodes escape the typed ingress boundary

**Class:** Rule 35 / Row 298

`src/historySchema.ts:523–551`

The `try` protects retrieval of `expr.node`. The subsequent core-operator traversal, redaction analysis and artifact encoding consume the original node outside that boundary.

Minimal reproduction, substituting an invariant in an otherwise valid authored history:

```ts
const expr = {
  node: {
    get _tag() {
      throw new Error("unreadable node")
    },
  },
}
```

`hasOnlyCoreOps(node)` dispatches through `Node.$match` at `src/historySchema.ts:122–126`. The exception can escape as an Effect defect.

Additionally, `snapshotSentFields` retains `input` and `supplied` by reference at `src/historyRedactedMarkers.ts:390–394`.

**Required fix:** Snapshot the expression tree and schema-directed payloads before their answering readers run. Exercise nested throwing and changing getters.

### High 2 — Verified histories retain mutable built-ins

**Class:** Row 298 / immutable evidence

`src/historyReplay.ts:264–281,294–314`, `src/historyVerify.ts:196–208`

The snapshot creates fresh `Date`, `URL`, `Map` and `Set` instances, but their internal state remains mutable through the certificate.

Minimal reproduction using the existing built-in fixture at `test/soundness-history-review.test.ts:248–302`:

```ts
const certificate = verification.verified.value
const before = certificate.hash

certificate.history.start.at.setTime(0)

// The stored certificate digest remains unchanged.
expect(certificate.hash).toEqual(before)
```

The equivalent operations are `Map.clear()`, `Set.clear()` and assigning `URL.href`.

Freezing the containing record does not prevent these mutations. Even freezing a native `Date` does not disable `setTime`.

**Required fix:** Protect every admitted mutable representation across certificate access, including descendants of Class instances, writes and emitted values.

### High 3 — Keyed-field validation combines incompatible union branches

**Class:** H6/H8 — disconnected validation decisions

`src/historyFlow.ts:291–299,353–361`, `src/historyCodec.ts:119–123,163–173`

`isValidWritePlace` establishes that *some* collection branch accepts the key. `writeValueAst` independently merges field schemas from *all* branches matching the key-field name.

Minimal reproduction:

```ts
const A = Schema.Struct({ id: Schema.Int, v: Schema.String })
const B = Schema.Struct({ id: Schema.String, v: Schema.Int })

const rows = Schema.Union([
  Arr.keyed(A, row => row.id),
  Arr.keyed(B, row => row.id),
])
```

Inject this observed write:

```ts
{
  kind: "keyed-field",
  path: ["rows"],
  key: { field: "id", value: 1 },
  field: "v",
  value: 42,
}
```

A accepts the key. B accepts the value. Neither accepts the complete operation.

The new union fixture uses `Schema.String` for both key domains at `test/soundness-history-review.test.ts:1554–1555`, so it misses this case.

**Required fix:** Resolve key admissibility, field mutability and value decoding against the same branch descriptor, as insertion decoding already does at `src/historySchema.ts:250–268`.

### High 4 — Verification silently replaces malformed evidence with empty arrays

**Class:** Rule 43 / fail-open normalization

`src/historyReplay.ts:415–423,462–479,512–526`

The new snapshot construction converts malformed arrays into `[]`.

Minimal reproduction:

```ts
const forged = {
  ...validAuthoredHistory,
  invariants: {},
  entries: {},
}
```

The snapshot constructs an authored history with zero invariants and zero entries. Verification then operates on that replacement history. A valid start and otherwise acceptable metadata can allow verification of evidence the caller never supplied.

The same pattern affects admitted writes, emissions and predicates.

**Required fix:** Reject malformed containers at snapshot ingress. Preserve empty arrays only when the supplied value was actually an empty array.

### Medium 1 — Raw array subclasses retain inherited `toJSON`

**Blocking.** `src/historyEncode.ts:82,349–366,478–481`, `src/historyEscape.ts:344–357`

Both sanitizers invoke the caller's `.map()` before rejecting non-plain objects. Array species can preserve the subclass.

Minimal reproduction:

```ts
class Payload extends Array {
  toJSON() {
    return "inherited"
  }
}

JSON.stringify(new Payload(1, 2).map(x => x))
// "inherited"
```

I executed this JavaScript behavior independently. Using such a value as `Raw.message` permits inherited serialization behavior to survive sanitization.

**Required fix:** Construct ordinary arrays through bounded indexed copying, without invoking caller-controlled array methods or species constructors.

### Medium 2 — Keyed snapshot restoration silently retains the original value

**Blocking.** `src/historyReplay.ts:168–185,251–255`

Two paths return the original held collection:

```ts
if (rowAst === undefined) return value
// ...
return isRefusal(rebuilt) ? value : rebuilt
```

Minimal reproduction shape: supply a held collection whose schema-directed row reconstruction produces a refused rebuild. The snapshot returns the original collection instead of failing verification.

`findKeyedRowAst` also selects the first matching union member, reintroducing first-branch selection during restoration.

**Required fix:** Resolve the applicable collection descriptor and propagate restoration refusal through the existing verification failure boundary.

### Low 1 — Compatibility evidence remains incomplete

`test/soundness-history-review.test.ts:1647–1682`, `test/version-keys.table.ts:1070–1076`, `src/historyEncode.ts:497–502`

The legacy fixture is manually constructed. It tests decoding and canonical re-encoding, but contains no historical digest or chain-link assertion.

The revised version record correctly narrows the non-finite claim to decoding. It still needs evidence for its finite-history hash claim and an explicit policy for historical non-finite chain links.

### Low 2 — Schema adaptation has a new duplicate implementation

`src/historyRedactedMarkers.ts:132–138`, `src/historyRedact.ts:396–402`

Both modules implement `withContextAndChecks` independently. This is a new synchronization obligation for preserving Schema checks and context.

Extract the shared operation into one dependency-safe module.

## 3. Rule 43 assessment

**Approval withheld.**

- No raised numerical census, budget or ceiling identified in the commit.
- The tree-wide raw-set bypass and mutable schema registration have been removed.
- The version-key explanation is materially improved.
- The new empty-array and original-collection fallbacks undermine verification guarantees.
- The duplicated schema adaptation and independent keyed-branch resolution leave multiple answering implementations.

The committed mutation inventory contains 36 cases, including the new confirming-review cases at `test/soundness-history-review.mutations.ts:334–509`. It does not establish coverage of the counterexamples above.

## 4. Executed read-only checks

- Inspected `git show 0284a5d7e --stat`.
- Loaded the requested committed source, tests and version table using `git show 0284a5d7e:<path>`.
- Read the pinned Round 1 report, project direction and Rule 43.
- Inspected the parent diff for newly introduced verification fallbacks.
- Searched the pinned source for remaining `registerHistorySchemaBuilder` references.
- Executed an isolated JavaScript array-subclass serialization probe.

**Verification limits:** This was a static repository review with one isolated JavaScript probe. I did not execute the pinned Vitest suite, mutation runner, typecheck or bundle measurements. The reported 36/36 mutation kills and bundle reductions remain author-reported evidence. The repository-specific reproductions above are static counterexamples pending runtime confirmation.

No working-tree files, index entries, branches or commits were changed.

**Recommendation:** Keep the soundness review open. Resolve the four High findings and both blocking Mediums before another confirming review.