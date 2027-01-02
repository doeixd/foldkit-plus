# Confirming Code Security Review (Pass 2): W12 Item 63 `History`

- **Target:** `packages/metakit/src/history*.ts` (15 files)
- **Commit:** `ed27d5ede`
- **Date:** 2026-12-14
- **Scope:** Fresh adversarial review following the fixes in `52570ea48` (confirming pass required by `docs/design/metakit/reviews.md` after a review with High findings).
- **Verdict:** **Fix before shipping** (6 High, 4 Medium, 2 Low)

---

## Summary

The fixes in `52570ea48` closed the first pass's issues well: `Rows` (`Arr.any`) and `Opaque` secret-flow leaks are blocked, `Schema.Class` with custom codecs is refused, `__proto__` is defined safely via `Object.defineProperty`, `Schema.toCodecJson(History.schema(M))` refuses live `Redacted` values, and `validateJsonLimits` + `PortableArtifact` bounds block UTF-8 byte overflows, depth overflows, and exponential DAG bombs.

However, a fresh adversarial pass uncovered **6 High**, **4 Medium**, and **2 Low** new vulnerabilities across secret-flow analysis, redaction/taint tracking, `Witness` verification, foreign pin drift checking, and `History<M>` / `Verified<M>` brand integrity. Every finding below was reproduced with executable probe scripts against HEAD `ed27d5ede`.

---

## High Findings

### H1 — Secret-flow bypass via same-named field across union variants
- **Location:** `packages/metakit/src/historyFlow.ts:53-56, 150-165, 194-210` (also `historyEscape.ts:53-58`)
- **Broken invariant:** No arm may copy or derive a plain state field from a `Schema.Redacted` place.
- **Root cause:** `collectRedactedPaths` merges all union members onto the same path prefix (e.g. `['state', 'box', 'secret']`). `isRedactedStateTarget` then returns `true` for `['box', 'secret']` whenever *any* union variant redacts `secret`, even if another variant declares `secret: Schema.String` (plain). In `checkWrite`, `rec.make` recurses into each field, sees `isRedactedStateTarget(['box', 'secret']) === true`, and skips `nodeReadsRedacted`.
- **Repro (`probe1-secret-flow-and-redact.ts`, Probe 1A):**
  - State: `box: Schema.Union([Struct({ _tag: Literal('A'), secret: Option(Redacted(String)) }), Struct({ _tag: Literal('B'), secret: String })])`.
  - Arm `leak`: writes `Rec.make(VarB, { _tag: 'B', secret: If(Opt.isSome(input.tok), 'LEAKED_HAS_SECRET', 'NO_SECRET') })`.
  - Observed: `History.schema(machine)` succeeds (`schemaOk: true`), and `History.encode` emits `"LEAKED_HAS_SECRET"` in cleartext JSON.
- **Fix:** `isRedactedStateTarget` must only treat a target path as redacted when *every* union member that can inhabit that target redacts the field (or match the specific tagged variant constructed by `rec.make`). Similarly, `childFieldAst` in `historyEscape.ts` should not return a redacted AST for a union if another variant has a plain field of the same name.

### H2 — `optionalKey(Redacted)` command redaction bypassed in `verify` and `decode`
- **Location:** `packages/metakit/src/historyWitness.ts:121-143`, `packages/metakit/src/historyVerify.ts:236`, `packages/metakit/src/historyCodec.ts:238`
- **Broken invariant:** Entries whose command contained a redacted input/supplied value must be skipped as `redacted` during `verify` (producing `Partial`, never `Agreed` / `Verified<M>`), and `Authored` non-exact expectations must refuse redacted commands.
- **Root cause:** On decode, `unescapeWireValue` omits `optionalKey(Redacted)` keys (`historyEscape.ts:257-263`), turning `{ note: 'hello', secret: { _id: 'metakit/Redacted' } }` into `{ note: 'hello' }`. `commandHasRedacted` then walks `Object.values(v)` without consulting the schema AST, never sees the omitted key, and returns `false`.
- **Repro (`probe1-secret-flow-and-redact.ts`, Probe 1E):**
  - `Input = Schema.Struct({ note: Schema.String, secret: Schema.optionalKey(Schema.Redacted(Schema.String)) })`.
  - Record with `{ note: 'hello', secret: Redacted.make('OPT_KEY_SECRET') }`, encode, decode (`decodedInput: { note: 'hello' }`), and call `History.verify`.
  - Observed: `run: { _tag: 'Agreed', fidelity: 'full', compared: 1 }` and `verifiedMinted: true` (expected `Partial` with `skipped.redacted === 1` and `verified: Option.none()`).
- **Fix:** Walk `arm.inputSchema` and `arm.suppliedSchema` ASTs in `commandHasRedacted`, treating any absent/omitted `optionalKey(Redacted)` property (or any present/absent redacted position) as redacted.

### H3 — `findRedactedPlacesInStart` misses containers (`Array`, `Tuple`, `Record`, `KeyedList`, `ReadonlyMap`)
- **Location:** `packages/metakit/src/historyFlow.ts:293-329`, `packages/metakit/src/historyVerify.ts:135`
- **Broken invariant:** Redacted places in `start` replaced by absence on decode must taint those paths in `verify` so arms reading them skip (`Partial`, `skipped.tainted > 0`) rather than running against `Option.none()` and minting `Verified<M>`.
- **Root cause:** `findRedactedPlacesInStart` only walks `Suspend`, `Option`, `Objects.propertySignatures`, and `Union`. It ignores `SchemaAST.isArrays` (arrays/tuples), `Objects.indexSignatures` (`Schema.Record`), `keyedListOf`, and `mapOf`.
- **Repro (`probe1-secret-flow-and-redact.ts`, Probe 1D):**
  - State: `{ items: Schema.Array(Schema.Struct({ id: Schema.String, secret: Schema.Option(Schema.Redacted(Schema.String)) })), flag: Schema.Boolean }`.
  - Arm `check`: `when: Ord.gt(Arr.count(state.items), 0)`, `apply: [set(state.flag, true)]`.
  - After `encode` -> `decode`, `start.items[0].secret` is `Option.none()`, yet `verify` does not taint `items`, executes `check`, returns `Agreed`, and mints `Verified<M>` (`verifiedMinted: true`).
- **Fix:** Walk `SchemaAST.isArrays`, `Objects.indexSignatures`, `keyedListOf`, and `mapOf` in `findRedactedPlacesInStart` (with an ancestor `visiting` cycle guard) and record wildcard/concrete tainted paths so `armReadsTainted` catches container reads.

### H4 — `Witness` verification bypass: 0-entry witnesses and cross-arm `Ensures` spoofing mint `Verified<M>`
- **Location:** `packages/metakit/src/historyVerify.ts:447-477`
- **Broken invariant:** A `Witness` may only verify as `Agreed` and mint `Verified<M>` if it executes at least one entry and its last entry actually breaks the claimed invariant/postcondition on the claimed arm.
- **Root cause:**
  1. Line 447 guards the witness-claim check with `if (h._tag === 'Witness' && h.entries.length > 0 && lastAnswer !== undefined)`. When `entries` is `[]`, the claim check is skipped entirely and `verify` falls through to `Agreed` + `Verified<M>`.
  2. Lines 459–477 (`Ensures: ({ arm }) => ...`) evaluate `machine.transitions[arm].ensures` against `prevState`, `lastAnswer.next`, and `lastCommand` without checking `lastCommand.arm === arm`.
- **Repro (`probe2-verify-brand-toctou.ts`, Probes 2C & 2D):**
  - Probe 2C: A decoded `Witness` with `entries: []` and `claim: { _tag: 'Ensures', arm: 'Inc' }` returns `identity: Pinned`, `run: Agreed (compared: 0)`, `verifiedMinted: true`.
  - Probe 2D: A decoded `Witness` with `claim: { _tag: 'Ensures', arm: 'Inc' }` (whose `ensures: next.a >= 0` always holds) and `entries: [SetNeg]` (which sets `a = -99`) returns `identity: Pinned`, `run: Agreed (compared: 1)`, `verifiedMinted: true`.
- **Fix:** Fail `Witness` verification (`Differs` with `WitnessClaim`) whenever `h.entries.length === 0` or `lastAnswer === undefined` (and reject empty `Witness.entries` in `decode`), and require `lastCommand.arm === arm` in the `Ensures` branch.

### H5 — Foreign pin drift bypass when `pins.foreign` omits a required foreign op
- **Location:** `packages/metakit/src/historyWitness.ts:240-252`
- **Broken invariant:** `verify` must report `identity: Drifted` (and never mint `Verified<M>`) when a run-produced history's `pins.foreign` does not match the running foreign implementations' identities.
- **Root cause:** `checkIdentity` only loops over `Object.entries(pins.foreign)`. Unlike `allArmTags` (which unions `usedArms` with `Object.keys(pins.arms)`), it never collects the foreign ops required by `allArmTags`. Stripping `pins.foreign` to `{}` in a decoded JSON history makes `foreignDrifts` empty and produces `identity: Pinned`.
- **Repro (`probe2-verify-brand-toctou.ts`, Probe 2E):**
  - Record an arm calling `ext.double@1` pinned to `'v1'`, encode, overwrite `pins.foreign = {}`, decode, and verify with `History.foreignLayer(impls, { 'ext.double@1': Option.some('v2') })`.
  - Observed: `identity: { _tag: 'Pinned' }`, `run: { _tag: 'Agreed' }`, `verifiedMinted: true`, `certifiedForeignIds: { 'ext.double@1': 'v2' }`.
- **Fix:** Collect all foreign ops referenced by `allArmTags` (via `collectForeignOps` over `transitionParts`), union with `Object.keys(pins.foreign)`, and compare `pins.foreign[id] ?? Option.none()` against `foreignIdentities[id] ?? Option.none()` for every op in the union.

### H6 — Branded `History<M>` / `Verified<M>` mutability and `verify` getter TOCTOU
- **Location:** `packages/metakit/src/historyTypes.ts:244-285`, `packages/metakit/src/historyVerify.ts:169-182`
- **Broken invariant:** (1) Untrusted `Decoded<M>` data must not enter `replay`/`cut`/`adopt` via a branded `History<M>`, and `Verified<M>.hash` must not be forgeable; (2) `Verified<M>.hash` must be the content hash of the exact history that `verify` executed.
- **Root cause:**
  1. `brandHistory` and `brandVerified` insert objects into `WeakSet`s without freezing them. Mutating an empty branded `Recorded<M>` in-place (`Object.assign(emptyRec, { entries: decoded.entries, start: decoded.start })`) preserves its `WeakSet` brand and lets `replay`/`cut`/`adopt` execute untrusted writes; mutating `verified.hash` makes `History.hash(machine, verified)` return the forged hash.
  2. `verify` reads `h.entries` during execution and then calls `hashAny(machine, h)` at the end (`finishRun`). A getter or Proxy on `h.entries` can return a passing history during verification and a different, unverified history during `hashAny`, minting a `Verified<M>` certificate whose `.hash` matches the unverified payload.
- **Repro (`probe2-verify-brand-toctou.ts`, Probes 2A & 2B):**
  - Probe 2A: `Object.assign(emptyRec, { entries: decoded.entries, start: decoded.start })` -> `History.replay` returns `{ a: 9999 }`; mutating `verified.hash` returns `sha256:0000...` from `History.hash`.
  - Probe 2B: Getter on `entries` returning `goodAuthored.entries` for reads 1–5 and `badAuthored.entries` for reads 6+ returns `verifiedMinted: true` with `certifiedHash === badHash`.
- **Fix:** Freeze branded `History<M>` and `Verified<M>` objects (and their `entries` arrays) in `brandHistory` / `brandVerified`. In `verify`, snapshot `history` into a fresh plain value (or encode/hash the snapshot once before executing) and verify that exact snapshot, storing the frozen snapshot on `Verified<M>.history`.

---

## Medium Findings

### M1 — `Authored` `Raw` commands bypass start-state taint tracking in `verify`
- **Location:** `packages/metakit/src/historyVerify.ts:232-255`
- **Details:** `verify` only runs `armReadsTainted(arm, tainted)` inside `if (cmd._tag === 'Sent')`. An `Authored` `Raw` command (`{ _tag: 'Raw', message: { _tag: 'CheckSec', input: {} } }`) targeting an arm that reads a redacted `start` place skips the taint check, executes against `Option.none()`, and mints `Verified<M>` (Probe 2F). Additionally, line 241 checks `'outcome' in entry`, which is false for `Authored` `Expect.exact` entries, so skipped `Authored` entries fail to propagate taint to their written targets.
- **Fix:** When `tainted.size > 0` and `cmd._tag === 'Raw'`, resolve the target arm from `cmd.message._tag` (if present and owned by `machine.transitions`) and apply `armReadsTainted`. For skipped `Authored` entries, propagate taint from `entry.expect.outcome.writes` (for `Exact`) or the arm's `writes` targets.

### M2 — `decodeOutcome` skips `unescapeWireValue` and empty-emits validation on `outcome.emitted` when arm has no emits
- **Location:** `packages/metakit/src/historyCodec.ts:176-195`
- **Details:** When an arm declares no emits (`ac.emitted` is `Option.none()`) or `armTag` is `Option.none()`, `decodeOutcome` neither rejects non-empty `outcome.emitted` (unlike `fromHost` line 419) nor passes elements through `unescapeWireValue`. Forged envelopes (`{ _id: 'metakit/UnknownEnvelope' }`, `{ _id: 'metakit/Redacted', extra: 'forged' }`, `{ _id: 'metakit/Escape', value: 12345 }`) pass `History.decode` untouched (Probe 2G).
- **Fix:** Reject `outcome.emitted.length > 0` when the resolved arm has `emits.length === 0`, and run `unescapeWireValue` on every element whenever `ac.emitted` is `Option.none()`.

### M3 — `fromHost` `Raw` command leaks live `Redacted` inside `Map` / `Set` / class instances across the host boundary
- **Location:** `packages/metakit/src/historyRunner.ts:218-227, 360-365`
- **Details:** `containsLiveRedacted` only recurses into `Option`, `Array`, and `isPlainRecord`. A `Raw` command holding `new Map([['k', Redacted.make('HOST_BOUNDARY_SECRET')]])` bypasses `containsLiveRedacted` and is forwarded verbatim by `escapeWireValue` to `host.run(...)` (Probe 2H: `hostReceivedSecret: "HOST_BOUNDARY_SECRET"`).
- **Fix:** Walk `Map`, `Set`, and non-plain objects in `containsLiveRedacted` (or reject non-JSON / non-plain values in `Raw` commands before calling `host.run`).

### M4 — Escaped structs (`_id: "metakit/..."`) with `optionalKey(Redacted)` fail decode round-trip
- **Location:** `packages/metakit/src/historyEscape.ts:219-239`
- **Details:** `unescapeWireValue`'s `isWireEscape` branch omits the `isOptionalRedactedProp` key-omission check present in lines 257–263. A struct `{ _id: 'metakit/custom', secret: Redacted.make('...') }` encodes without leaking, but fails `History.decode` with `HistoryDecodeError` (Probe 3E).
- **Fix:** Apply the same `isOptionalRedactedProp(curAst, k) && isExactRedactedMarker(inner[k])` omission check inside the `isWireEscape` loop.

---

## Low Findings

### L1 — `ReadonlyMap` with `Option<Redacted>` double-escapes `metakit/Redacted` on wire
- **Location:** `packages/metakit/src/historyEscape.ts:64-74`
- **Details:** `childElementAst` does not handle `mapOf(cur)`, causing `escapeWireValue` to wrap `{ _id: 'metakit/Redacted' }` inside `{ _id: 'metakit/Escape', value: { _id: 'metakit/Redacted' } }` for `ReadonlyMap` values (Probe 1F). No secret leaks and round-trip decoding still produces `Option.none()`.
- **Fix:** Handle `mapOf(cur)` in `childElementAst` (exposing the `[key, value]` entry tuple AST).

### L2 — `armCodec` indexes `machine.transitions[tag]` without `Object.hasOwn`
- **Location:** `packages/metakit/src/historySchema.ts:234`
- **Details:** All current callers validate `tag` beforehand, so this is not currently exploitable, but `armCodec` should guard with `Object.hasOwn(machine.transitions, tag)` for defense-in-depth against prototype property names.

---

## Controls Verified Holding

- `Rows` (`Arr.any`) secret-flow over redacted array elements: blocked (`HistorySchemaError: secret-flow`, Probe 3A).
- `Node.Opaque` secret-flow when machine has redacted state: blocked (`HistorySchemaError: secret-flow`, Probe 3B).
- `Schema.Class` with custom codec annotation: refused (`HistorySchemaError: custom-codec`, Probe 1B).
- `Schema.toCodecJson(History.schema(M))` encoding live `Redacted` in `command.input`: refused (`SchemaError: Expected JSON value`, Probe 1C).
- `__proto__` injection in `RawCommand.message`: no prototype pollution; defined as own property via `Object.defineProperty` (Probe 3C).
- `validateJsonLimits` (`maxBytes` multi-byte UTF-8, `maxDepth` exact boundary) and `PortableArtifact` exponential DAG bomb (2^25 nodes rejected in 6ms): all held (Probe 3D).

---

## Probe Scripts Executed

Stored in `scratch/probe-history-security-2/`:
1. `probe1-secret-flow-and-redact.ts` — Probes 1A–1F (H1, H2, H3, L1, plus 1B/1C verified holding)
2. `probe2-verify-brand-toctou.ts` — Probes 2A–2H (H4, H5, H6, M1, M2, M3)
3. `probe3-edge-cases.ts` — Probes 3A–3E (M4, plus 3A–3D verified holding)
