# Security Review: Three Owed Boundaries

- **Date:** 2026-12-15
- **Commit reviewed:** `62b4ae3af`
- **Scope:** Three owed security reviews from `docs/design/metakit/reviews.md` ("Owed"):
  1. W12 item 52(a) / 46(g) / 53 — `Machine.messages`, `Machine.answers`, `Machine.dispatchClient`, `Machine.applyObserved` (`packages/metakit/src/machineMessages.ts`, `machineRun.ts`, `loweredStep.ts`, `transitionObserve.ts`, `transitionObserveSchema.ts`)
  2. W12 item 38(g) — Decoded artifact/bundle carried interfaces checked against the receiver's (`packages/metakit/src/bundleDecode.ts`, `artifactDecode.ts`, `artifactClaims.ts`, `artifactEntry.ts`, `artifactWire.ts`, `schemaInterface.ts`)
  3. Remote's `stableStringify` / `strictStringify` / `queryIdentity` / `parseCanonical` (`packages/remote/src/queryIdentity.ts`, `coalesce.ts`, `index.ts`)
- **Method:** Full source read of each boundary followed by runnable adversarial probes executed via `tsx` against the live modules.

## Summary

| # | Boundary | Verdict | High | Medium | Low |
|---|---|---|---:|---:|---:|
| 1 | `Machine.messages` / `dispatchClient` / `applyObserved` (W12 52a, 46g, 53) | **Approve (with hardening notes)** | 0 | 2 | 1 |
| 2 | Decoded artifact/bundle carried interfaces (W12 38g) | **Request Changes** | 2 | 1 | 1 |
| 3 | Remote `stableStringify` / `queryIdentity` | **Request Changes** | 1 | 2 | 1 |

---

## Boundary 1: `Machine.messages`, `Machine.answers`, `Machine.dispatchClient`, `Machine.applyObserved`

### Findings

#### Medium 1.1 — `dispatched` coerces missing or non-string scalar `_tag` to string via `keyText`
- **Location:** `packages/metakit/src/loweredStep.ts:272, 299-302`
- **Reproducer:**
  ```ts
  // Machine with an arm named 'undefined' or '1'
  Machine.dispatchClient(mWeirdTags, { x: 0 }, { input: { n: 1 } } as any)
  Machine.dispatchClient(mWeirdTags, { x: 0 }, { _tag: 1, input: { n: 1 } } as any)
  ```
- **Observed:** Both return `Result.succeed({ state: { x: 1 }, emitted: [] })`. Because `ownData(message, '_tag')` returns `undefined` when `_tag` is absent, and `keyText(held)` calls `asText(held)` on all non-object/non-function/non-symbol values, a message with **no `_tag` property** dispatches to an arm named `'undefined'`, and `{ _tag: 1 }` dispatches to `'1'`.
- **Expected:** `dispatched` should require `typeof held === 'string'` (matching `Machine.messages`, which already rejects missing or numeric `_tag`).
- **Recommended fix:** Replace `keyText(held)` in `dispatched` (`loweredStep.ts:272`) with `typeof held === 'string' ? held : ''` (and fail immediately with `UnknownMessage` if `typeof held !== 'string'`).

#### Medium 1.2 — `applyObserved` does not validate `ObservedWrite` values against `options.schema` and revives wire sentinels into arbitrary fields
- **Location:** `packages/metakit/src/transitionObserve.ts:315-379`, `packages/metakit/src/transitionObserveSchema.ts:79-89, 250-255`
- **Reproducer:**
  ```ts
  const S = Schema.Struct({ msg: Schema.String })
  const wNan = JSON.parse('{"kind":"path","path":["msg"],"value":{"_id":"metakit/NonFinite","value":"NaN"}}')
  const wUndef = JSON.parse('{"kind":"path","path":["msg"],"value":{"_id":"metakit/Undefined"}}')
  const wOpt = JSON.parse('{"kind":"path","path":["msg"],"value":{"_id":"Option","_tag":"None"}}')
  // All three pass Schema.decodeUnknownSync(Machine.ObservedWrite)
  Machine.applyObserved({ msg: 'hello' }, [wNan], { schema: S })   // => { msg: NaN }
  Machine.applyObserved({ msg: 'hello' }, [wUndef], { schema: S }) // => { msg: undefined }
  Machine.applyObserved({ msg: 'hello' }, [wOpt])                  // => { msg: Option.none() }
  ```
- **Observed:** `ObservedWrite`'s `DefinedValue` only checks for raw `undefined` and non-finite numbers, not wire sentinels or the target state's Schema. Passing `{ schema: S }` only builds an `ObservedPlan` for `Set`/`Keyed`/`Option` hydration; it does not check that the written value matches `S`. Without `{ schema }`, `{ _id: 'Option', _tag: 'None' }` is revived into a live Effect `Option` on a `string` field. In addition, `decodeWireValue`, `reviveAgainst`, and `rebuildHeld` have no depth or cycle guard if invoked on non-JSON in-memory objects.
- **Expected:** If `ObservedWrite` crosses a trust boundary (e.g., from a remote/untrusted journal), `applyObserved` with `{ schema }` should validate or reject values outside the target field's Schema, or clearly document that `applyObserved` is a trusted-replay primitive only.
- **Recommended fix:** Document `applyObserved` as trusted-only (never for untrusted client writes), or add a schema-checked replay variant / validate `next` against `options.schema` when provided; add a recursion depth guard to `decodeWireValue` / `reviveAgainst` / `rebuildHeld`.

#### Low 1.3 — Excess keys silently stripped unless caller passes `{ onExcessProperty: 'error' }`
- **Location:** `packages/metakit/src/machineMessages.ts:80-83, 103-104`
- **Reproducer:**
  ```ts
  const parsed = JSON.parse('{"_tag":"start","input":{"amount":5},"__proto__":{"polluted":true}}')
  Schema.decodeUnknownSync(Machine.messages(m))(parsed)
  // => { _tag: 'start', input: { amount: 5 } } (succeeds; excess keys stripped, Object.prototype clean)
  ```
- **Observed:** `supplied` is always refused by `Schema.optionalKey(forbidSupplied)`, and `Object.prototype` is not polluted, but other excess keys are silently dropped unless the caller passes `{ onExcessProperty: 'error' }`.
- **Expected / Recommended fix:** Already documented in `machineMessages.ts:103-104`. Consider providing a strict decode helper or documenting the `{ onExcessProperty: 'error' }` requirement prominently at every wire entry point.

### Probed and Passed Cleanly (Boundary 1)
- Forging `'answer'` arms via `Machine.messages(m)` (union and `.cases`) and `Machine.dispatchClient`: **refused**.
- Forging `'internal'` arms via `Machine.messages(m)`, `Machine.answers(m)`, and `Machine.dispatchClient`: **refused**.
- Origin markers (`AnswerArm`, `InternalArm`) preserved across `Machine.lift`, `Machine.compose`, `Machine.attach`, and `Machine.each`: **verified**.
- Smuggling `supplied` as an object, `null`, `undefined`, inherited prototype property, or own getter into `Machine.messages` (union and `.cases`) and `Machine.dispatchClient`: **all refused** (`supplied values come from the host, not the wire` / `Refused:Supplied`).
- Prototype keys as `_tag` (`__proto__`, `constructor`, `toString`, `valueOf`, `hasOwnProperty`) on both `Machine.messages` and `Machine.dispatchClient`: **refused** (`Expected ...` / `Refused:UnknownMessage`).
- Machines with arms legitimately named `constructor` or `toString`: `messages.cases` exposes own properties cleanly without prototype collision.
- Empty answer-arm set (`Machine.answers` on a machine with no answers) and empty client-arm set (`Machine.messages` on an internal-only machine): build cleanly and decode nothing (`Expected never`).
- `applyObserved` with `path: ['__proto__', 'polluted']`, `keyed-field` with `field: '__proto__'`, and `rebuildHeld` on own `'__proto__'` key: **`Object.prototype` remains clean** (no prototype pollution).

---

## Boundary 2: Decoded Artifact/Bundle Carried Interfaces (W12 item 38g)

### Findings

#### High 2.1 — Exponential $O(2^D)$ CPU and memory DoS via small valid `Match` DAGs in both `Artifact.decodeExpr` and `Bundle.decodeBundle`
- **Location:** `packages/metakit/src/artifactDecode.ts:202-206, 353-358`; `packages/metakit/src/bundleDecode.ts:159-175, 200-206`
- **Reproducer:**
  Construct a postorder DAG of `d` `Match` nodes (`2d + 1` total entries, depth `d + 1`, well within `DEFAULT_LIMITS = { maxDepth: 32, maxNodes: 1000 }`) over `d` tagged-union fields `u0..u{d-1}` (`A | B`), where `Match_i` matches on `u_i._tag` and both case `'A'` and case `'B'` point to `Match_{i-1}` (with `Lit 1` at the leaf).
- **Observed:**
  | Depth `d` | Total nodes | `Artifact.decodeExpr` time | `Bundle.decodeBundle` time |
  |---:|---:|---:|---:|
  | 8 | 17 | 56 ms | 16 ms |
  | 12 | 25 | 390 ms | 125 ms |
  | 14 | 29 | 1,217 ms | 433 ms |
  | 16 | 33 | 5,073 ms | 1,811 ms |

  Both scale strictly as $O(2^D)$ because `scopeIds = new WeakMap<ReadonlyArray<Narrowing>, number>()` keys memoization by **array object identity**, and every `Match` case creates a fresh array `[...scope.narrowed, narrowing]`. Even though the node table is a 33-node DAG, memoization never hits across branches. At `d = 24` (49 nodes, depth 25 ≤ `maxDepth = 32`), decoding performs $2^{24} \approx 1.68 \times 10^7$ visits and hangs/OOMs the process.
- **Expected:** Decoding a bounded node table must run in time and memory bounded by `limits.maxNodes` (failing with `ArtifactLimitError` if a work budget is exceeded).
- **Recommended fix:**
  1. Add a total visit budget (e.g., `maxVisits = limits.maxNodes * 8`) to `rebuild` in `artifactDecode.ts` and `checkReads` in `bundleDecode.ts`, failing with `ArtifactLimitError({ kind: 'nodes', ... })` when exceeded.
  2. Additionally, key `narrowed` scopes structurally by only the narrowings whose prefix is actually referenced in the target entry's subgraph (or canonical narrowing key), so irrelevant outer `Match` branches share one memo entry.

#### High 2.2 — Setting `Path.read = null` completely bypasses carried interface verification in `decodeBundle` (`PortableExprBundle`) and `decodeExpr` (`PortableArtifact`)
- **Location:** `packages/metakit/src/artifactClaims.ts:111`, `packages/metakit/src/bundleDecode.ts:177-180`, `packages/metakit/src/artifactDecode.ts:298-302`
- **Reproducer:**
  ```ts
  // 1. PortableExprBundle: encoded for USD domain, decoded against EUR domain
  const DomainA = Schema.Int.annotate({ 'metakit/domain': { unit: 'USD' } })
  const DomainB = Schema.Int.annotate({ 'metakit/domain': { unit: 'EUR' } })
  const encoded = Effect.runSync(
    Bundle.encodeExprBundle(Num.add(Path.from(Schema.Struct({ row: Schema.Struct({ x: DomainA }) })).row.x, 1),
      { env: { row: Schema.Struct({ x: DomainA }) }, profile: Language.safeIntK3 }),
  )
  // Unmodified against DomainB -> Fail(ArtifactClaimError)
  // Stripped read: null + recomputed fingerprint:
  const nodes = encoded.nodes.map(n => (n._tag === 'Path' ? { ...n, read: null } : n))
  const hashes = Result.getOrThrow(tableHashes(nodes))
  BundleDecode.decodeBundle(
    { ...encoded, nodes, fingerprint: hashes[encoded.node] },
    { env: { row: Schema.Struct({ x: DomainB }) }, profile: Language.safeIntK3 },
  )
  // => Succeed!

  // 2. PortableArtifact: encoded for PositiveInt (gt 0), decoded against NegativeInt (lt 0)
  // Unmodified -> Fail(ArtifactClaimError)
  // Stripped read: null -> Artifact.decodeExpr(...) => Succeed!
  ```
- **Observed:** Because `chooseRead` returns immediately when `carried === null` (`artifactClaims.ts:111`) and `artifactDecode.ts:298-302` skips `chooseRead` entirely when `read === null`, an attacker can strip `read` to `null` on every `Path` entry (recomputing `fingerprint` for `PortableExprBundle`) and bypass all carried interface, refinement, and `metakit/domain` checks against the receiver's `env`. (`PortableTransitionBundle` is protected at the top level by `checkInterface` refusing `null` for `bundle.state`, `bundle.input`, `bundle.supplied`, though `Path.read: null` inside its node table is still accepted.)
- **Expected:** Untrusted artifacts/bundles decoded against typed receiver Schemas should not be able to opt out of interface verification by setting `read: null`.
- **Recommended fix:**
  - For `PortableExprBundle`: refuse `read === null` in `bundleDecode.ts` (since `encodeExprBundle` always encodes against a typed `env` Schema), or carry top-level `env` interface(s) checked with non-null `checkInterface` as `PortableTransitionBundle` does.
  - For `Artifact.decodeExpr` / `decodeForSchema`: refuse `read === null` whenever the receiver resolves a Schema at that path (`Option.isSome(wide)`), unless the caller explicitly passes an opt-in option (e.g., `allowUntypedReads: true`) for `Path.of` artifacts.

#### Medium 2.3 — Uncaught `TypeError` defect escaping `Effect` when `raw.codecVersion` is a null-prototype object
- **Location:** `packages/metakit/src/artifactDecode.ts:102`, `packages/metakit/src/bundleDecode.ts:382`
- **Reproducer:**
  ```ts
  Artifact.decodeExpr({ codecVersion: Object.create(null) }, { env: SenderEnv, result: Schema.Number })
  BundleDecode.decodeBundle({ codecVersion: Object.create(null) }, { env: SenderEnv, profile: Language.safeIntK3 })
  ```
- **Observed:** Both die with an uncaught defect: `Cause([Die(TypeError: Cannot convert object to primitive value)])` from `String(raw.codecVersion)` before `boundJson` or Schema decoding runs. (A throwing `codecVersion` getter or `toString` causes the same defect.)
- **Expected:** Return a typed `Effect.fail(new ArtifactDecodeError({ phase: 'version', ... }))`.
- **Recommended fix:** Safely read `codecVersion` via `Object.getOwnPropertyDescriptor` (or inside a `try/catch`) and format non-primitives as `typeof v` instead of calling `String(v)`.

#### Low 2.4 — `bundleDecode` compares `slots` and `writes[i].requires` with key-order-sensitive `JSON.stringify`
- **Location:** `packages/metakit/src/bundleDecode.ts:321-322, 439`
- **Observed:** Uses `JSON.stringify(checked.slots) !== JSON.stringify(bundle.slots)` and `JSON.stringify(write.requires ?? []) === JSON.stringify(given.requires ?? [])`.
- **Impact:** Not a security bypass (false-negative rejection only), but a foreign serializer emitting identical JSON objects with differently ordered keys will be rejected inconsistently with canonical JSON used elsewhere in the module.
- **Recommended fix:** Compare using `canonical(...)` from `hash.ts`.

### Probed and Passed Cleanly (Boundary 2)
- `PortableTransitionBundle` with `state: null` (or `input: null` / `supplied: null`): **refused** with `ArtifactClaimError`.
- Cyclic JS objects passed to `decodeExpr` and `decodeBundle`: **refused** cleanly with `ArtifactLimitError` by `boundJson`.
- `schemaInterface` / `schemaFingerprint` fidelity: correctly distinguishes `Int` vs `Number`, `gt(0)` vs `gt(1)` vs `gte(0)`, required vs `optionalKey` vs `optional`, regex flags `/a/` vs `/a/i`, extra/missing struct fields, `Struct` vs `Record`, and union member order; equates `Schema.Literals(['a','b'])` with `Schema.Union([Literal('a'), Literal('b')])`.
- Node-table cycles, forward references, duplicate entries, and unused entries: **refused** by `tableProblem` before `measureTable` or `rebuild`.

---

## Boundary 3: Remote's `stableStringify`, `strictStringify`, `queryIdentity`, `parseCanonical`

### Findings

#### High 3.1 — Unbounded output size / exponential DAG blowup and sparse-array DoS in `strictStringify` and `stableStringify`
- **Location:** `packages/remote/src/queryIdentity.ts:58-92`
- **Reproducer:**
  ```ts
  // 1. Shared-reference DAG (not a cycle, depth 20 << MAX_DEPTH 256)
  let dag: any = { x: 1 }
  for (let i = 0; i < 20; i++) dag = [dag, dag]
  strictStringify(dag) // => 10,485,757 chars in 1,105 ms (depth 28-30 OOMs)

  // 2. Sparse array
  const sparse: unknown[] = []
  sparse[100_000] = 1
  strictStringify(sparse) // => 500,003 chars (sparse[1e8] = 1 hangs/OOMs)
  ```
- **Observed:** `write` tracks only `ancestors` (active recursion stack for cycles) and `MAX_DEPTH = 256`, with no total node-visit or output-character limit. A 20-node DAG expands to $2^{20}$ leaves (~10.5 MB in 1.1 s), and a sparse array with a large index loops `0..length-1` emitting `'hole'` for every missing index.
- **Expected:** Canonical serialization for cache keys must bound total work and output size, throwing `QueryInputNotEncodable` when exceeded.
- **Recommended fix:** Thread a mutable budget (e.g., `maxNodes` / `maxChars`, or array length cap) through `write` and call `refuse('an input larger than the encoding limit')` when exceeded.

#### Medium 3.2 — Publicly exported `stableStringify` silently collapses `Date`, `Map`, `Set`, `RegExp`, `Option.none()`, `Option.some(undefined)`, symbol-keyed objects, and arrays with extra properties
- **Location:** `packages/remote/src/queryIdentity.ts:50-54, 79-92, 115-116`, exported at `packages/remote/src/index.ts:154`
- **Reproducer:**
  ```ts
  stableStringify(new Date(0))            // '{}'
  stableStringify(new Date(1))            // '{}'
  stableStringify(new Map([['a', 1]]))    // '{}'
  stableStringify(new Set([1]))           // '{}'
  stableStringify(/a/)                    // '{}'
  stableStringify(Option.none())          // '{}'
  stableStringify(Option.some(undefined)) // '{}'
  stableStringify({})                     // '{}'
  stableStringify({ [Symbol('role')]: 'admin' }) // '{}'
  stableStringify(Object.assign([1], { extra: 'secret' })) // '[1]'
  stableStringify([() => 1])              // '[undefined]'
  stableStringify([Symbol('x')])          // '[undefined]'
  ```
- **Observed:** All of the above non-plain objects collapse to `'{}'` in `stableStringify` because `Object.keys` returns `[]` for `Date`/`Map`/`Set`/`RegExp`/Effect `Option`. (`queryIdentity` and `coalesce.ts:399` already use `strictStringify`, which refuses all of these with `QueryInputNotEncodable`; internal `stableStringify` callers in `coalesce.ts:109, 128, 535` and `domain.ts` pass plain `Window`/`Requirement`/`AskedUnder`/`AskedAs` structs.) However, `stableStringify` is exported publicly from `@doeixd/remote` without warning that non-plain objects collide to `'{}'`.
- **Expected:** Publicly exported key-serialization helpers should not silently collapse `Date`, `Map`, `Set`, `Option`, or class instances to `'{}'`.
- **Recommended fix:** Export `strictStringify` for external callers and keep `stableStringify` internal (or rename it clearly as internal memo-key serialization and document that non-plain objects collapse to `'{}'`).

#### Medium 3.3 — Non-enumerable own properties silently omitted in `strictStringify` / `queryIdentity`
- **Location:** `packages/remote/src/queryIdentity.ts:59, 75, 86`
- **Reproducer:**
  ```ts
  const hidden = Object.defineProperty({}, 'secret', { value: 'admin', enumerable: false })
  strictStringify(hidden) === strictStringify({}) // true ('{}' === '{}')
  queryIdentity('q', hidden) === queryIdentity('q', {}) // true ('q\u0000{}')
  ```
- **Observed:** In `strict` mode, `write` checks `Object.getOwnPropertySymbols(value).length > 0`, but uses `Object.keys(value)` without checking `Object.getOwnPropertyNames(value)`. An object carrying a non-enumerable own property collides with `{}` even in `strictStringify` and `queryIdentity`.
- **Expected:** `strictStringify` should refuse objects/arrays with non-enumerable own properties (other than `Array`'s `'length'`).
- **Recommended fix:** In `strict` mode:
  - For plain objects: `if (Object.getOwnPropertyNames(value).length !== keys.length) return refuse('a non-enumerable property')`.
  - For arrays: `if (Object.getOwnPropertyNames(value).length !== ownIndices + 1) return refuse('an array with extra or non-enumerable properties')`.

#### Low 3.4 — Documented `undefined` equivalences and non-canonical `parseCanonical` acceptance
- **Location:** `packages/remote/src/queryIdentity.ts:88, 116, 120, 192-207, 245-248, 265-270`
- **Observed:**
  - Top-level `undefined` and `null` both encode to `'null'` (`queryIdentity('q', undefined) === queryIdentity('q', null)`), and `{ a: undefined }` encodes to `'{}'` (both documented).
  - `parseCanonical` accepts non-canonical inputs (`'{"a":1,"a":2}'` overwrites silently, `'{"a":undefined}'` is accepted even though `strictStringify` drops `undefined` keys, `'-0n'` parses to `0n`).
- **Recommended fix:** If `parseCanonical` is ever used for strict canonicality validation, reject duplicate keys, `undefined` object values, and `-0n`.

### Probed and Passed Cleanly (Boundary 3)
- `-0` vs `0` (`'-0'` vs `'0'`), round-tripped faithfully by `parseCanonical`.
- `[undefined]` vs `[null]` vs `[,]` (hole): `'[undefined]'`, `'[null]'`, `'[hole]'`.
- `NaN` vs `null` vs `'NaN'`, `Infinity` vs `-Infinity` vs `null`, `1n` vs `1` vs `'1n'`: all distinct.
- `[]` vs `{}`, `[1]` vs `{'0': 1}`: distinct.
- `queryIdentity` delimiter injection: NUL in query name refused with `QueryInputNotEncodable`; NUL in input escaped to `\u0000` inside JSON string so first `\u0000` is always the separator; key delimiter injection (`{ 'a":1,"b': 2 }` vs `{ a: 1, b: 2 }`) properly escaped.
- `__proto__` own key vs `{}`: distinct (`'{"__proto__":{"x":1}}'` vs `'{}'`); `parseCanonical('{"__proto__":{"polluted":true}}')` uses `Object.defineProperty` (`setOwn`), leaving `Object.prototype` clean.
- `strictStringify` / `queryIdentity` refusal of `Date`, `Map`, `Set`, `RegExp`, `Option`, functions, symbols, symbol keys, `Array` subclasses, arrays with extra enumerable properties, cycles, and nesting > `MAX_DEPTH` (256): all throw `QueryInputNotEncodable`.
- `parseCanonical` rejects top-level `'hole'`, leading zeros (`'01'`), trailing garbage (`'123abc'`, `'true1'`, `'undefined1'`), adjacent tokens (`'[truefalse]'`, `'[1n2n]'`), and nesting > 256.
- `coalesce.ts` cross-principal isolation: `askedStamp` keys on `[Option.getOrNull(AskedUnder), Option.getOrNull(AskedAs)]` (number | null, string | null), and query coalescing (`strictKeyOf`) uses `strictStringify` and skips coalescing on `QueryInputNotEncodable`.
