# W12 Item 63 `History` — Code Security Review (Pass 4)

- **Date:** 2026-12-14
- **Commit:** `9a9a28b0c` (`fix(metakit): resolve Pass 3 security findings in History`)
- **Scope:** All `packages/metakit/src/history*.ts` files and `packages/metakit/test/history-security.test.ts` (23/23 passing)
- **Probe script:** `C:\Users\Patrick\.gemini\antigravity-cli\brain\355e775e-33b2-4c0f-9158-915e23399baa\scratch\probe.ts` (9 adversarial probes via `npx tsx`)
- **Verdict:** **Request Changes** — **2 High**, **2 Medium**, **2 Low**. Do not wire `./history` export until the 2 Highs (and ideally the 2 Mediums) are fixed and confirmed.

---

## Pass 3 Findings Verification

| Pass 3 ID | Finding | Status | Verification Notes |
|---|---|---|---|
| **H1** | `snapshotHistory` shallow copy allows TOCTOU forgery of `Verified<M>` | **Incomplete (Bypassable)** | Nested plain-object getters and plain-object async mutation are fixed, **but** `deepFreezeClone` is still bypassable via `isExprLike` spoofing, non-plain prototypes, mutable `Date`, and uncloned `h.invariants` / `h.previous` (see Pass 4 **H1**). |
| **H2** | `valueHasRedactedForAst` omits `Option<Struct>`, `ReadonlyMap`, and `KeyedList` | **Fixed** | `optionInner`, `mapOf`, and `keyedListOf` branches are implemented in [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L181-L203) and covered by tests. |
| **H3** | `containsLiveRedacted` skips getter properties, leaking live `Redacted` across `fromHost` | **Fixed** | `containsLiveRedacted` ([historyRunner.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRunner.ts#L252-L259)) now refuses own accessor descriptors without invoking them, and `fromHost` re-checks `stateWire` / `cmdWire` post-`escapeWireValue` right before `host.run` ([historyRunner.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRunner.ts#L433-L435)). |
| **M1** | `isOptionalRedactedProp` uses `.some(...)` over unions | **Partially Fixed** | Fixed when both union variants declare the field (one redacted, one plain). Still bypassable when another variant omits the field entirely (see Pass 4 **M2**). |
| **L1** | `History.witness` does not check `claim.arm === tag` for `Ensures` | **Fixed** | [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L462-L463) now rejects mismatched `claimArm !== tag` with `WitnessError('claim-did-not-stand')`. |
| **L2** | `Arr.keyed` fails closed on `History.decode` | **Unchanged (Fail-Closed)** | [historyRedact.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRedact.ts#L343-L344) still decodes `keyedListOf` to a plain array; no security bypass, but breaks round-tripping. |

---

## High Findings

### H1 — `snapshotHistory` / `deepFreezeClone` has 4 bypasses allowing `Verified<M>` certificate forgery
- **Where:** [historyReplay.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyReplay.ts#L125-L249)
- **Cause:**
  1. **Duck-typed `isExprLike` bypass (lines 125–128, 137):** `isExprLike` checks `Object.hasOwn(value, 'node') && typeof value.node === 'object' && 'pipe' in value`. Because `typeof null === 'object'`, any object carrying `{ node: null, pipe: 0 }` is returned uncloned and unfrozen. `encodeValue` ignores excess keys on `entry` / `command`, so a getter on `command` or `input` returns benign data during `verify` and evil data during `hashAny`.
  2. **Non-plain prototype bypass (lines 168–188):** Any object whose prototype is neither `Object.prototype` nor `null` (e.g. `Object.create({})`) falls through to `return value` uncloned and unfrozen.
  3. **Mutable `Date` bypass (lines 168–188):** `Schema.Date` is on `BUILTIN_DECLARATIONS`, yet `deepFreezeClone` returns `Date` instances uncloned. Mutating `date.setTime(...)` during an async `fromHost` step changes the hashed history after verification.
  4. **Uncloned `h.invariants` and `h.previous` (lines 214, 222):** `h.invariants` is only shallow-copied (`[...h.invariants]`) and `h.previous` is copied by reference. An invariant object with a getter on `node` evaluates `true` in `checkInvariants` and encodes a failing invariant in `hashAny`.
- **Confirmed Probes:**
  - **Probe A1 (`isExprLike` getter TOCTOU):** `{ node: null, pipe: 0, get command() { ... } }` → `run: Agreed`, `reads: 6`, `forgedEvilHash: true`.
  - **Probe A2 (non-plain prototype getter TOCTOU):** `Object.assign(Object.create({}), { get command() { ... } })` → `run: Agreed`, `reads: 6`, `forgedEvilHash: true`.
  - **Probe A3 (`Date` async mutation TOCTOU):** `mutableStart.setTime(t2.getTime())` inside async `fromHost` → `run: Agreed`, `forgedEvilHash: true`.
  - **Probe A4 (`invariant.node` getter TOCTOU):** getter on `invariants[0].node` → `run: Agreed`, `invReads: 3`, `forgedEvilHash: true`.
- **Recommended Fix:**
  - Clone `Date` (`new Date(value.getTime())`) and `URL` (`new URL(value.href)`) in `deepFreezeClone`.
  - Remove the duck-typed `isExprLike` bypass from general value cloning. Instead, snapshot `History` structurally:
    - Explicitly snapshot `Expr` slots (`invariants[i]`, `expect.predicates[i]`, `claim.expr`) by materializing and deeply freezing `expr.node`.
    - For all structural history records (`entry`, `command`, `expect`, `outcome`, `pins`, `claim`, `bounds`, `assumptions`) and any non-builtin object in `deepFreezeClone`, copy own enumerable properties into a fresh frozen plain object rather than returning unknown non-plain objects untouched.
    - Clone `h.previous` via `deepFreezeClone` (or normalize through `Option.map`).

### H2 — `Raw` command taint-skip bypass via numeric/boolean `_tag` (pure JSON) or non-plain object
- **Where:** [historyVerify.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyVerify.ts#L314-L337) vs [loweredStep.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/loweredStep.ts#L252-L302)
- **Cause:** When `tainted.size > 0`, `verify` only skips a `Raw` command if `isPlainRecord(msg) && typeof msg._tag === 'string' && Object.hasOwn(machine.transitions, msg._tag)`. However, `runner.step` delegates to `dispatched()`, which accepts **any** non-null object (ignoring prototype) and converts any scalar `_tag` via `keyText(held)` (e.g. `1` → `'1'`, `true` → `'true'`).
- **Confirmed Probes:**
  - **Probe B1b (pure JSON):** A decoded `Authored` history with `Raw` `{ _tag: 1, input: {} }` targeting an arm named `'1'` that reads tainted start state bypasses the taint check (`typeof 1 !== 'string'`), runs the arm against tainted `Option.none()`, reports `run: Agreed`, and mints `Verified<M>` (`mintedVerified: true`).
  - **Probe B1a (non-plain prototype):** `Object.assign(Object.create({}), { _tag: 'CheckSec', input: {} })` bypasses `isPlainRecord(msg)` and runs the tainted arm (`run: Agreed`).
- **Recommended Fix:** Extract the target arm tag for `Raw` commands using the exact same own-data + `keyText` logic as `dispatched()` in `loweredStep.ts` (any non-null object, own data descriptor `_tag`, scalar-to-string coercion via `keyText`).

---

## Medium Findings

### M1 — `sameInMemoryRedacted` omits `Map` and `HeldList`, allowing mismatched in-memory secrets to pass exact comparison
- **Where:** [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L84-L113)
- **Cause:** `compareExact` relies on `encodeForCompare` (which redacts all `Redacted` values to `{ _id: 'metakit/Redacted' }`) plus `sameInMemoryRedacted(expectedNext, act.next)` to catch differing live secrets. `sameInMemoryRedacted` traverses `Option`, `Array`, and `isPlainRecord`, but returns `true` immediately for `Map` and `HeldList`.
- **Confirmed Probe (D1):** On a state containing `ReadonlyMap(String, Option(Redacted(String)))`, a runner returning `Redacted.make('SECRET_B')` when `expectedNext` holds `Redacted.make('SECRET_A')` reports `run: Agreed` and mints `Verified<M>`.
- **Recommended Fix:** Add `Map` (compare sizes, keys, and recurse on values) and `isHeldList` (compare `.toArray()`) branches to `sameInMemoryRedacted`.

### M2 — `isOptionalRedactedProp` silently strips excess `metakit/Redacted` markers on union variants that omit the field
- **Where:** [historyEscape.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyEscape.ts#L137-L149), [historyEscape.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyEscape.ts#L262-L268), [historyEscape.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyEscape.ts#L293-L299)
- **Cause:** In a union `[VarA, VarB]` where `VarA` declares `s: optionalKey(Redacted(String))` and `VarB` does not declare `s` at all, `hasFieldProp(VarB, 's')` is `false`, so `matching` is `[VarA]` and `isOptionalRedactedProp` returns `true`. During `unescapeWireValue`, an unescaped `{ _id: 'metakit/Redacted' }` on a `VarB` object is silently deleted instead of failing `decode` with `envelope` or `schema` (excess property).
- **Confirmed Probe (C1):** `History.decode` accepts `{ box: { _tag: 'B', x: 1, s: { _id: 'metakit/Redacted' } } }` (`accepted: true`).
- **Recommended Fix:** In `isOptionalRedactedProp` for unions, require every union member to declare the field as `optionalKey(Redacted)` (or narrow the union by discriminant `_tag` of the concrete `value` before deciding whether to strip `k`).

---

## Low Findings

### L1 — `checkIdentity` reads `pins.arms[tag]` without `Object.hasOwn`
- **Where:** [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L320), [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L347)
- **Cause:** `pins.arms[tag] ?? Option.none()` walks `Object.prototype` when `tag` is absent from `pins.arms`.
- **Confirmed Probe (E1):** When a machine has an arm named `'toString'` and `pins.arms` omits it, `pins.arms['toString']` resolves to `Object.prototype.toString` (`pinnedType: 'function'`), leaking a function into `identity.arms[0].pinned`.
- **Recommended Fix:** Guard both lookups with `Object.hasOwn(pins.arms, tag) ? pins.arms[tag]! : Option.none()` (matching `pins.foreign` at line 372).

### L2 — `Arr.keyed` fails closed on `History.decode` (carried over from Pass 3)
- **Where:** [historyRedact.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRedact.ts#L343-L344)
- **Note:** Fails closed with `HistoryDecodeError(schema)` (no security bypass), but prevents round-tripping histories with `Arr.keyed` fields.

---

## Pass 5 Confirming Review

- **Date:** 2026-12-14
- **Commit:** `b4353bd55` (`fix(metakit): resolve Pass 4 security findings in History`)
- **Tests:** `packages/metakit/test/history-security.test.ts` — 28/28 passing
- **Probes:** Re-ran all 9 Pass 4 adversarial probes (`A1`, `A2`, `A3`, `A4`, `B1a`, `B1b`, `C1`, `D1`, `E1`) against `HEAD` — **9/9 closed**
- **Verdict:** **Approve (0 High, 0 Medium)** — ready to wire `./history` export.

| Pass 4 ID | Finding | Pass 5 Status | Verification Notes |
|---|---|---|---|
| **H1** | `snapshotHistory` / `deepFreezeClone` 4 TOCTOU bypasses (`isExprLike`, non-plain prototype, mutable `Date`, uncloned `invariants`/`previous`) | **Closed** | `isExprLike` removed; `Date`/`URL` cloned; all non-builtin objects copied into fresh frozen plain records; `Expr`/`Node`/`RowsOver` structurally snapshotted and frozen (`snapshotNode`, `snapshotExpr`, `snapshotAuthoredEntry`, `snapshotWitnessClaim`); `pins`/`previous`/`bounds`/`assumptions` deep-cloned. Probes `A1`–`A4` all report `forgedEvilHash: false` (`reads: 1`). |
| **H2** | `Raw` command taint-skip bypass via numeric/boolean `_tag` or non-plain object | **Closed** | [historyVerify.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyVerify.ts#L315-L334) now delegates directly to `dispatched(...)` with the exact same mode filter as `runner.step`. Probes `B1a` and `B1b` both report `run: Partial`, `mintedVerified: false`. |
| **M1** | `sameInMemoryRedacted` omits `Map` and `HeldList` | **Closed** | [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L84-L125) now checks both-sides `Redacted`, `HeldList`, and `Map` recursively. Probe `D1` reports `run: Differs`, `mintedVerified: false`. |
| **M2** | `isOptionalRedactedProp` strips excess `metakit/Redacted` markers on union variants omitting the field | **Closed** | [historyEscape.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyEscape.ts#L127-L167) now narrows union candidates via `memberMatchesRecord` (required props + literal discriminants) and requires all matching candidates to declare `optionalKey(Redacted)`. Probe `C1` reports `accepted: false`. |
| **L1** | `checkIdentity` reads `pins.arms[tag]` without `Object.hasOwn` | **Closed** | [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L320-L327) introduces `ownPin` guarded by `Object.hasOwn` for `pins.arms`, `pins.foreign`, and `foreignIdentities`. Probe `E1` returns `Option.none()` (`pinnedType: 'object'`). |
| **L2** | `Arr.keyed` fails closed on `History.decode` | **Accepted (Fail-Closed)** | Non-security round-trip limitation carried as Low; fails closed with `HistoryDecodeError(schema)`. |
