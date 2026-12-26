# W12 Item 63 `History` — Code Security Review (Pass 3)

- **Date:** 2026-12-14
- **Commit:** `b342d9106` (after Pass 2 fixes `85e643852` and `tags:check` / `historyExpect.ts` cleanup `8067aafbc`)
- **Scope:** `packages/metakit/src/history*.ts`
- **Probe script:** `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-history-security-3\probe.ts` (31 probes via `npx tsx`)
- **Verdict:** **Fix before shipping** — **3 High**, 1 Medium, 2 Low. Do not wire `./history` export until the 3 Highs are fixed and confirmed.

---

## High Findings

### H1 — `snapshotHistory` shallow copy allows TOCTOU forgery of `Verified<M>` certificates
- **Where:** [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L481-L527), [historyVerify.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyVerify.ts#L70)
- **Cause:** `snapshotHistory` only shallow-copies top-level fields and `[...raw.entries]`. Nested objects (`start`, each `entry`, `entry.command`, `entry.command.input`, `entry.command.supplied`, `entry.outcome`, `entry.expect`, `claim`) are neither deep-cloned nor frozen.
- **Repros (both confirmed):**
  1. **Synchronous getter TOCTOU (Probe 1a):** A `Decoded<M>` whose `entries[0]` has a getter on `command` returning `{ delta: 1 }` on the first 3 reads (`usedArms` + step loop) and `{ delta: 9999 }` on `hashAny` yields `run: Agreed` and mints `Verified<M>` with `cert.hash === evilHash` (the hash of the unverified, failing `{ delta: 9999 }` history).
  2. **Async mutation TOCTOU (Probe 1c):** A plain `Decoded<M>` (no getters) verified against an async `fromHost` runner where the caller mutates `decoded.entries[0].command.input.delta = 9999` while `host.run` awaits yields `run: Agreed` and mints `Verified<M>` with `cert.hash === evilHash`.
- **Fix:** Deep-clone and freeze plain objects, arrays, `Option`, `Map`, and `Set` in `snapshotHistory` (materializing every own property once into fresh frozen objects/arrays while preserving immutable `Expr`, `Redacted`, and `HeldList` references).

### H2 — `valueHasRedactedForAst` omits `Option<Struct>`, `ReadonlyMap`, and `KeyedList`, bypassing redacted-command skipping and minting false `Verified<M>`
- **Where:** [historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L159-L215), [historyCodec.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyCodec.ts#L270-L280), [historyVerify.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyVerify.ts#L303-L310)
- **Cause:** `collectRedactedPaths` traverses `optionInner`, `mapOf`, and `keyedListOf`, but `valueHasRedactedForAst` only handles `Objects`, `Arrays`, and `Union`. Any redacted secret nested inside `Schema.Option(Schema.Struct(...))`, `Schema.ReadonlyMap(...)`, or `Arr.keyed(...)` makes `commandHasRedacted` return `false`.
- **Repros (confirmed):**
  1. **Probe 2a (`Option(Struct({ secret: Option(Redacted(String)) }))`):**
     - `History.decode` accepts a non-exact `Authored` history (`Expect.admitted`) holding that redacted command instead of failing with `HistoryDecodeError(schema)`.
     - `History.verify` on a decoded `Recorded` history fails to skip the redacted command (`skipped.redacted === 0`), executes the arm with `Option.none()` substituted for the secret, reports `run: Agreed`, and mints `Verified<M>`.
  2. **Probe 2c (`ReadonlyMap(String, Option(Redacted(String)))`):**
     - `History.verify` on a decoded `Recorded` history fails to skip the redacted command, reports `run: Agreed`, and mints `Verified<M>`.
- **Fix:** Add `optionInner(cur)` (unwrap with `readHeld` and recurse if non-null), `mapOf(cur)` (iterate `value.values()` when `value instanceof Map`), and `keyedListOf(cur)` (iterate `isHeldList(value) ? value.toArray() : value`) branches to `valueHasRedactedForAst`.

### H3 — `containsLiveRedacted` skips getter properties, leaking live `Redacted` across `fromHost`
- **Where:** [historyRunner.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRunner.ts#L230-L259), [historyRunner.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRunner.ts#L392-L433)
- **Cause:** `containsLiveRedacted` checks `'value' in desc` on `Object.getOwnPropertyDescriptor(value, key)`, skipping accessor properties (`'get' in desc`). `escapeWireValue(command.message)` then reads `value[key]` via `Object.keys`, invokes the getter, and forwards the returned live `Redacted` instance untouched into `host.run(request)` (because `!isPlainRecord(redacted)`).
- **Repro (Probe 12d, confirmed):** A `Raw` command with `{ get secret() { return Redacted.make('s4-getter-secret') } }` bypasses `containsLiveRedacted`, calls `host.run`, and delivers the live `Redacted` object to the host (`run: Agreed`, `leakedLiveRedacted: true`).
- **Fix:** Deep-snapshot in `snapshotHistory` (H1) materializes getters before `step`, and as defense in depth `containsLiveRedacted` should also check the post-`escapeWireValue` wire request (`stateWire` and `cmdWire`) right before `host.run` (and/or read enumerable getters or refuse accessor descriptors).

---

## Medium & Low Findings

- **M1 — `isOptionalRedactedProp` uses `.some(...)` over unions** ([historyEscape.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyEscape.ts#L133-L135), Probe 4b): In a union where variant `A` has `s: optionalKey(Redacted(String))` and variant `B` has `s: optionalKey(String)`, an unescaped `{ _id: 'metakit/Redacted' }` marker on variant `B` is silently omitted during `unescapeWireValue` instead of failing `decode` with `HistoryDecodeError(envelope)`.
- **L1 — `History.witness` does not check `claim.arm === tag` for `Ensures`** ([historyWitness.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyWitness.ts#L435), Probe 7d): `witness(machine, machine.transitions.a, ..., { _tag: 'Ensures', arm: 'b' })` mints a branded `Witness` with mismatched `claim.arm` (`verify` properly rejects it as `Differs`).
- **L2 — `Arr.keyed` fails closed on `History.decode`** ([historyRedact.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/historyRedact.ts#L343-L344), Probes 2d & 6c): `rewriteAst`'s `keyedListOf` link decodes to a plain array instead of a `HeldList`, causing `History.decode` to reject encoded histories containing `Arr.keyed` fields (`HistoryDecodeError(schema)`). Fails closed (no security bypass), but breaks round-tripping.

---

## Verified Clean (Pass 2 Fixes & Refactor Confirmed)

| Check | Probes | Result |
|---|---|---|
| Union-universal `isRedactedStateTarget` | `4a` | PASS (`HistorySchemaError('secret-flow')`) |
| `optionalKey(Redacted)` in `commandHasRedacted` & escaped structs | `5a`, `5b` | PASS |
| Start-state container taint (`Array`, `KeyedList` fail-closed) | `6a`, `6c` | PASS |
| 0-entry & wrong-arm `Witness` claims in `decode` & `verify` | `7a`, `7b`, `7c` | PASS |
| `pins.foreign = {}` drift & unidentified foreign blocking `Verified` | `8a`, `8b` | PASS |
| Deep-frozen `brandHistory` & `WeakMap` `Verified` hash | `9a`, `9b` | PASS |
| `Authored` `Raw` taint skipping | `10` | PASS |
| Zero-emit `emitted` envelopes in `decode` & `fromHost` | `11a`, `11b` | PASS |
| `containsLiveRedacted` in `Map`, `Set`, and classes | `12a`, `12b`, `12c` | PASS |
| `Schema.Class` refusal (`custom-codec`) & `History.schema` direct encode | `2b`, `3`, `13` | PASS (fails closed) |
| `History.Expect` namespace & `Match.valueTags` refactor | `14` | PASS |
