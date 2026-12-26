# Confirming Security Review (Pass 2): Three Hardened Boundaries

- **Date:** 2026-12-15
- **Commit reviewed:** `5380919c0` (verifying fixes in `716cdc841`, `b941af68a`, `e865e8909`)
- **Prior reports:**
  - `docs/design/metakit/probes/security-review-owed-boundaries-2026-12-15.md`
  - `docs/design/metakit/probes/w6-reviews-2026-12-15.md`
- **Method:** Fresh source audit of all three hardened boundaries followed by new runnable adversarial probes executed via `tsx` targeting the fixes themselves.

## Summary

| # | Boundary | Fix Commit | Verdict | High | Medium | Low |
|---|---|---|---|---:|---:|---:|
| 1 | Artifact & Bundle Decode (`artifactDecode.ts`, `bundleDecode.ts`, `artifactClaims.ts`, `artifactDecodeOptions.ts`) | `716cdc841` | **Approve** | 0 | 0 | 1 |
| 2 | Remote `queryIdentity` / `strictStringify` / `stableStringify` / `parseCanonical` (`queryIdentity.ts`) | `b941af68a` | **Approve (with hardening notes)** | 0 | 1 | 1 |
| 3 | W6 Host Batch / Wire / Law / Table (`hostBatch.ts`, `hostWire.ts`, `hostLaw.ts`, `targetTableBuilder.ts`) | `e865e8909` | **Approve (with hardening notes)** | 0 | 2 | 1 |

All High findings from Pass 1 are verified fixed. No new High findings were discovered.

---

## Boundary 1: Artifact & Bundle Decode (`716cdc841`)

### Fresh Attack Vectors Cleanly Blocked
- **Irrelevant `Match` DAG (`d = 24`, 49 nodes):** Decodes linearly in **22.7 ms** via `narrowingProjector` (previously hung/OOM'd).
- **Relevant `Match` DAG (`d = 18`, 71 nodes, leaf reading all `u0..u17`):** Cut off by `maxVisits` with `ArtifactLimitError` in **34.5 ms** (`Artifact.decodeExpr`) and **21.0 ms** (`BundleDecode.decodeBundle`).
- **Bitset word-boundary stress (`40` distinct union fields, crossing `k = 31` sign bit and `k = 32` second `Uint32Array` word, 199 nodes):** Decodes cleanly in **24.4 ms**.
- **Deep `Call` DAG (`d = 25` shared `num.add`):** Deduplicates via `memo` in **1.6 ms**.
- **`Path.read: null` bypass attempts:** Refused with `ArtifactClaimError` on nested paths (`['row', 'nested', 'x']`), root paths (`[]` in `decodeForSchema`), fold-bound paths (`Rows` with `bound: 0`), `PortableExprBundle`, and `PortableTransitionBundle` (even with valid `state`/`input`/`supplied` and recomputed fingerprint).
- **`allowUntypedReads: true` type safety:** Still enforces `fitsResult` (`ArtifactDecodeError`, phase `type`) when the path's receiver Schema is incompatible with `options.result`.
- **Malformed `codecVersion` inputs:** `Object.create(null)`, `Symbol`, throwing `codecVersion` getter, Proxy throwing on `'codecVersion' in raw`, raw `Symbol`, and raw `Object.create(null)` all return typed `ArtifactDecodeError` in both `decodeExpr` and `decodeBundle`.

### New Findings

#### Low 1.1 — Throwing getter after `codecVersion` escapes `boundJson` as an uncaught defect
- **Location:** `packages/metakit/src/artifactWire.ts:59`
- **Reproducer:**
  ```ts
  const raw = { codecVersion: 2, get nodes() { throw new Error('boom-nodes') } }
  Effect.runSyncExit(Artifact.decodeExpr(raw, { env: Env, result: Schema.Number }))
  Effect.runSyncExit(BundleDecode.decodeBundle(raw, { env: Env, profile: Language.safeIntK3 }))
  ```
- **Observed:** Both die with an uncaught `Die` defect from `Object.entries(at)` inside `boundJson`. (`JSON.parse` output cannot contain getters, so this only affects callers passing untrusted in-memory JS objects/proxies.)
- **Recommended fix:** Wrap `boundJson` traversal in `try/catch` and return a typed `ArtifactDecodeError` (or `ArtifactLimitError`) on unreadable properties.

---

## Boundary 2: Remote `queryIdentity` / `strictStringify` / `stableStringify` / `parseCanonical` (`b941af68a`)

### Fresh Attack Vectors Cleanly Blocked
- **String & object-key escape expansion:** `'\u0000'.repeat(1_048_576)` (6× expansion), `'\u0000'.repeat(200_000)` (1.2M escaped), `{ ['\u0000'.repeat(1_048_576)]: 1 }`, and `{ ['a'.repeat(2_000_000)]: 1 }` are all refused with `QueryInputNotEncodable` in **2.1–15.2 ms**.
- **Huge `BigInt` (`10n ** 1_050_000n`):** Refused with `QueryInputNotEncodable` in **113.9 ms**.
- **Shared-reference DAG (`d = 20`) and sparse array (`sparse[16_384] = 1`):** Refused in **0.1–4.4 ms** in both `strictStringify` and `stableStringify`.
- **Nested object output budget (`550` keys × `2000` chars):** Refused in **1.7 ms**.
- **Array non-enumerable index + extra enumerable key trick:** `Object.defineProperty([1], 0, { value: 1, enumerable: false })` with `.extra = 'secret'` is caught by the `getOwnPropertyNames` check and refused with `QueryInputNotEncodable`.
- **Non-enumerable properties & prototype tricks:** Non-enumerable symbol keys, non-enumerable properties on `Object.create(null)` and `Array`, and prototype chains (`Object.create({ role: 'admin' })`) are all refused. `-0`, `0`, `NaN`, and `-0n` remain distinct.

### New Findings

#### Medium 2.1 — `parseCanonical` has no input-length, node-count, or `BigInt`-digit bounds
- **Location:** `packages/remote/src/queryIdentity.ts:225-353` (called on wire `query.identity` in `packages/remote/src/queryRequest.ts:26` and `packages/remote/src/remote.ts:1339`)
- **Reproducer:**
  ```ts
  parseCanonical('[' + '1,'.repeat(50_000) + '1]')          // Option.some(Array(50001)) in 9.7ms
  parseCanonical('[' + 'hole,'.repeat(100_000) + 'hole]')   // Option.some(sparse Array(100001)) in 21.7ms
  parseCanonical('9'.repeat(200_000) + 'n')                 // Option.some(BigInt) in 11.7ms
  ```
- **Observed:** `parseCanonical` enforces `MAX_DEPTH = 256` but imposes no `MAX_OUTPUT_CHARS`, `MAX_NODES`, or `BigInt` digit cap. A hostile client supplying an oversized `query.identity` can force large allocations or quadratic-time decimal-to-binary `BigInt` conversion.
- **Recommended fix:** Return `Option.none()` when `text.length > MAX_OUTPUT_CHARS`, enforce a `MAX_NODES` element/value counter during parsing, and cap `BigInt` literal length.

#### Low 2.2 — Pre-check gaps, unbounded `query` name, and getter edge cases
- **Location:** `packages/remote/src/queryIdentity.ts:68, 138-144, 197-204`
- **Observed:**
  - `queryIdentity.ts:141` calls `JSON.stringify(key)` without pre-checking `key.length > MAX_OUTPUT_CHARS` (allocating an oversized temporary string before `chargeChars` refuses it); string values of length `MAX_OUTPUT_CHARS` holding `\u0000` similarly allocate a 6× temporary string before refusal.
  - `queryIdentity('q'.repeat(2_000_000), 1)` does not bound `query.length`.
  - Own getters on plain objects are invoked directly (`strictStringify({ get a() { return ++n } })` returns `'{"a":1}'` then `'{"a":2}'`, and throwing getters escape as raw errors instead of `QueryInputNotEncodable`).
- **Recommended fix:** Pre-check `key.length > MAX_OUTPUT_CHARS` before `JSON.stringify(key)` and `query.length > MAX_OUTPUT_CHARS` in `queryIdentity`; optionally reject accessor descriptors in `strict` mode.

---

## Boundary 3: W6 Host Batch / Wire / Law / Table (`e865e8909`)

### Fresh Attack Vectors Cleanly Blocked
- **Whole-message `boundBatchJson` limit:** `decodeBatchResponse` refuses a 100k-node payload (`1000` answers × `100` items) in **2.0 ms** (`maxTotal = limits.maxNodes * 16 = 32,768`).
- **`Stepped.writes` bounded `WireValue`:** Depth-75 nested object inside `writes[0].value` is refused cleanly.
- **Oversized `BigInt` digits:** `65,537`-digit `metakit/BigInt` sentinel is refused by `decodeWireValue`.
- **`Crashed === Crashed` law check:** `hostedLaw` returns `ok: false` when both hosts return `Crashed`.
- **Host protocol forgery in `hostedLaw`:** `Unloadable` with `reasons: []` is refused (`HostTransportError`); forged/missing call IDs yield `ok: false` with `protocolIssues: [UnknownId, MissingId]`.
- **`Table.for` / `Table.uniform` hardening:** Mutating the `allowed` array after construction does not affect the table (`Set` snapshot); adding `__proto__` (via `JSON.parse`) or `constructor` throws; sealing with missing keys throws; `SealedTable.get('toString')` and `SealedTable.get('__proto__')` throw.

### New Findings

#### Medium 3.1 — CPU amplification within `DEFAULT_LIMITS`: $O(N^2)$ `Set` equality and 65k-digit `BigInt` batches
- **Location:** `packages/metakit/src/hostWire.ts:340, 537-547`
- **Reproducer:**
  ```ts
  // 1. 1,000 BigInt sentinels of 65,536 digits (~6,000 JSON nodes << boundBatchJson's 32,768):
  const digits = '9'.repeat(65_536)
  Effect.runSyncExit(decodeBatchResponse({
    _tag: 'Loaded', version: 1,
    answers: Array.from({ length: 1000 }, (_, i) => ({
      id: `b${i}`, answer: { _tag: 'Value', value: { _id: 'metakit/BigInt', value: digits } },
    })),
  })) // => ACCEPTED in 2,577 ms

  // 2. O(N^2) Set equality in wireValuesEqual (10 Sets of 1,020 reversed objects, valid under maxNodes=2048):
  const a = new Set(Array.from({ length: 1020 }, (_, i) => ({ id: i })))
  const b = new Set(Array.from({ length: 1020 }, (_, i) => ({ id: 1019 - i })))
  for (let k = 0; k < 10; k++) wireValuesEqual(a, b) // => 1,108 ms (135 ms per Set)
  ```
- **Observed:** Both payloads pass `DEFAULT_LIMITS` (`maxNodes: 2048`, `maxStringLength: 65_536`, `maxTotal: 32,768`), allowing 1–2.6 s of CPU burn per valid batch.
- **Recommended fix:** Add a dedicated digit-length cap for `BigInt` / `BigDecimal` / `Duration.nanos` sentinels (e.g., `4096` digits), and bucket/hash `Set` elements in `wireValuesEqual` (or bound `Set` cardinality) to avoid $O(N^2)$ scans.

#### Medium 3.2 — Direct `BatchResponseSchema` and `hostedLaw`'s pre-decode `encodeBatchResponse` skip `boundBatchJson`
- **Location:** `packages/metakit/src/hostBatch.ts:201-217`, `packages/metakit/src/hostLaw.ts:166-167`
- **Reproducer:**
  ```ts
  // 1. Direct Schema decode bypasses boundBatchJson (100k nodes accepted):
  Schema.decodeUnknownEffect(BatchResponseSchema)({
    _tag: 'Loaded', version: 1,
    answers: Array.from({ length: 1000 }, (_, i) => ({
      id: `c${i}`, answer: { _tag: 'Value', value: Array.from({ length: 100 }, (_, j) => j) },
    })),
  }) // => ACCEPTED in 10.5 ms

  // 2. hostedLaw encodes rawTargetResponse BEFORE decodeBatchResponse runs boundBatchJson:
  // A hostile host returning 500 Stepped answers x 200 emitted items runs 100k encodeWireValue calls (80.7 ms)
  // before decodeBatchResponse rejects it.
  ```
- **Recommended fix:** Enforce the whole-message node bound in `encodeBatchResponse` (or before `encodeBatchResponse` in `hostedLaw`), and document on `BatchRequestSchema` / `BatchResponseSchema` that untrusted wire data must enter via `decodeBatchRequest` / `decodeBatchResponse`.

#### Low 3.3 — `WIRE_ESCAPE_ID` off-by-one depth and uncaught throwing getter in `boundBatchJson`
- **Location:** `packages/metakit/src/hostWire.ts:401`, `packages/metakit/src/hostBatch.ts:58-62`
- **Observed:**
  - `decodeWireValue({ a: { b: { _id: 'metakit/Escape', value: {} } } }, { maxDepth: 2 })` returns `Success` (`value: {}` sits at depth 3 because `WIRE_ESCAPE_ID` calls `decodePlainFields` without calling `checkNode(budget, depth + 1)`).
  - `decodeBatchResponse({ _tag: 'Loaded', version: 1, get answers() { throw new Error('boom-answers') } })` throws an uncaught error from `boundBatchJson` instead of failing with `HostTransportError`.
- **Recommended fix:** Call `checkNode(budget, depth + 1)` in `WIRE_ESCAPE_ID`, and wrap `boundBatchJson` property reads in `try/catch`.
