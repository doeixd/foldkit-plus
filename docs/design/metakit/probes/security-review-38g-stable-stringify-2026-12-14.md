# Security Review: W12 Item 38 (g) & Remote `stableStringify` (`450b5b8c1`)

- **Date:** 2026-12-14
- **HEAD commit:** `0a6b40cfb`
- **Areas reviewed:**
  1. W12 item 38 (g): decoded artifact and bundle carried-interface checking and wire validation (`packages/metakit/src/artifactDecode.ts`, `artifactClaims.ts`, `artifactCalls.ts`, `artifactEntry.ts`, `artifactWire.ts`, `artifactSchema.ts`, `artifactRegistry.ts`, `artifactCanonical.ts`, `artifactResult.ts`, `artifactKinds.ts`, `bundleDecode.ts`, `bundleSlots.ts`, `bundle.ts`, `schemaInterface.ts`).
  2. Remote's `stableStringify` / `queryIdentity` fix (`450b5b8c1`, `packages/remote/src/queryIdentity.ts` and callers in `coalesce.ts`, `remote.ts`, `domain.ts`).
- **Reviewer:** Gemini 4 Neon

## Overall Verdict

**NOT APPROVED — High findings in both areas require fixes before closing either owed review.**

| Area | High | Medium | Low | Verdict |
|---|---:|---:|---:|---|
| W12 item 38 (g) — Artifact & Bundle Decode / Carried Interfaces | 2 | 3 | 2 | Needs fixes (DAG DoS & resource-limit bypasses) |
| Remote `stableStringify` / `queryIdentity` (`450b5b8c1`) | 4 | 3 | 1 | Needs fixes (coalesce poisoning, sparse-array & symbol-key collisions, `queryOf` crash) |

---

## Part 1: W12 Item 38 (g) — Decoded Artifact & Bundle Carried Interfaces

### What Held Up
- **Carried-interface forgery resistance:** `chooseRead` (`artifactClaims.ts:90-116`), `checkCalls` (`artifactClaims.ts:130-156`), `checkInterface` (`bundleDecode.ts:201-214`), and `checkReads` (`bundleDecode.ts:135-194`) properly reject forged non-null `Path.read` interfaces, mismatched foreign `Call.calls` digests, `calls: null` on typed foreign operations, omitted `calls` on foreign operations, and forged `bundle.nodes` `read` claims even when the attacker recomputes the bundle `fingerprint`.
- **Prototype-pollution & inherited-key lookups:** `decodeExpr` (`artifactDecode.ts:590`) uses `Object.hasOwn(options.env, slice)`, `isCoreOpId` (`ops/table.ts:80`) uses `Object.hasOwn(coreOps, id)`, and `copyLiteral` (`artifactWire.ts:68-79,125-133`) copies object literals via `Object.defineProperty` (`setOwn`). Probing `__proto__`, `constructor`, `toString`, `valueOf`, and `hasOwnProperty` as path segments, core op IDs, and JSON literal keys did not pollute `Object.prototype` or bypass resolution.
- **Cycle protection at wire entry:** `boundJson` (`artifactWire.ts:43-45`) stops cyclic JS objects at `maxDepth` with `ArtifactLimitError`.

### High Findings

#### 1-H1. Exponential DAG blowup (CPU DoS) in `decodeExpr` and `decodeBundle`
- **Files & lines:**
  - `packages/metakit/src/artifactDecode.ts:545,556`
  - `packages/metakit/src/artifactKinds.ts:116-182` (`inferNodeKind`)
  - `packages/metakit/src/artifactResult.ts:132-156` (`withReads`), `164-295` (`fitsResult`)
  - `packages/metakit/src/bundleDecode.ts:226,316` (`checkParts`), `packages/metakit/src/bundleSlots.ts:275-298` (`kindOf`)
- **Description:** The node-table wire format is a DAG (shared sub-expressions by index), and `tableProblem` / `rebuild` memoize per node so a 17-node DAG of depth 16 easily passes `DEFAULT_LIMITS` (`maxDepth: 64`, `maxNodes: 2048`). However, `inferNodeKind`, `fitsResult`, `withReads`, and `bundleSlots.ts`'s `checkParts`/`kindOf` walk the decoded `Node` graph **as a tree with no memoization**. A tiny 2-way sharing DAG (`node[i] = op(node[i-1], node[i-1])`) triggers $O(2^d)$ traversal.
- **Repro input (`probe-38g-deep.ts`):**
  - `decodeExpr`: `nodes[0] = { _tag: 'Lit', value: 1 }`, `nodes[i] = { _tag: 'Call', op: { _tag: 'Core', id: 'null.coalesce' }, args: [i - 1, i - 1] }` for `i = 1..depth`.
    - `depth=10` (11 nodes): `73.1 ms`
    - `depth=12` (13 nodes): `155.2 ms`
    - `depth=14` (15 nodes): `531.9 ms`
    - `depth=16` (17 nodes): `1965.8 ms`
    - Extrapolating at `depth=30` (31 nodes, ~2 KB JSON): hangs the JS event loop for hours.
  - `decodeBundle`: same DAG using `num.add`, valid `fingerprint`, profile `Language.safeIntK3`:
    - `depth=10` (11 nodes): `23.2 ms`
    - `depth=12` (13 nodes): `58.6 ms`
    - `depth=14` (15 nodes): `226.9 ms`
    - `depth=16` (17 nodes): `1009.8 ms`
- **Fix:** Memoize `inferNodeKind`, `fitsResult` (keyed by `(node, target)`), `withReads`, and `bundleSlots`/`readiness` walks by `Node.Node` reference (`Map` / `WeakMap`).

#### 1-H2. Resource-limit bypasses (DoS + unbounded error echo) on `Path.read`, `Call`, and bundle metadata
- **Files & lines:**
  - `packages/metakit/src/artifactWire.ts:27-61` (`boundJson`)
  - `packages/metakit/src/artifactDecode.ts:108-122`
  - `packages/metakit/src/artifactEntry.ts:154-192` (`measureTable`), `195-227` (`boundStrings`)
  - `packages/metakit/src/artifactClaims.ts:112-115` (`chooseRead`)
  - `packages/metakit/src/bundleDecode.ts:367-376`
- **Description:**
  1. `boundJson` enforces only `maxDepth` and `maxStringLength` — **never total element/key count**.
  2. `artifactDecode.ts:108` disables string bounding before `decodeWire` by passing `{ ...limits, maxStringLength: Infinity }`.
  3. `measureTable` counts `literalSize` **only** for `Lit` entries; `Path`, `Call`, `Match`, and `Rows` each add `1` regardless of `Path.read` size, `Call.args.length`, `Match.cases.length`, or `Rows.set.length`.
  4. `boundStrings` skips `Path.read`, `Call.op.id`, `Call.calls`, `Rows.op.id`, and `Rows.calls`.
  5. Consequently, a hostile `Path.read` with a 200 KB string or 5,000-element flat array passes `boundJson`, `decodeWire`, `tableProblem` (`canonical`), `measureTable`, and `boundStrings`, then is canonicalized again in `chooseRead` and echoed verbatim into `ArtifactClaimError.detail`.
  6. In `bundleDecode.ts:367-376`, `bundle.slots`, `bundle.writes`, `bundle.emits`, `bundle.state`, `bundle.input`, and `bundle.supplied` have no total node/element bound in `boundJson` or `measureTable`.
- **Repro inputs (`probe-38g.ts`):**
  - `Path.read` = `'x'.repeat(200_000)` with `limits: { maxStringLength: 100 }` -> bypassed all limit checks; failed as `ArtifactClaimError` with `detail.length === 200145`.
  - `Path.read` = `Array.from({ length: 5000 }, (_, i) => i)` with `limits: { maxNodes: 10 }` -> bypassed all limit checks; failed as `ArtifactClaimError` with `detail.length === 24034`.
  - `Call.op.id` = `'a'.repeat(500)` with `limits: { maxStringLength: 100 }` -> bypassed limits; failed as `UnknownOperationError`.
  - `Call.args` = 5,000 references to node `0` with `limits: { maxNodes: 10 }` -> bypassed limits; failed as `ArtifactDecodeError` (arity).
  - `decodeBundle` with `slots` = 5,000 entries -> bypassed limits; failed as `BundleRefusedError`.
- **Fix:** Add a total visited-value budget to `boundJson` before `decodeWire`, bound strings inside `Path.read`, `Call.op.id`/`calls`, and `Rows.op.id`/`calls` in `boundStrings`, count `Path.read` and `args`/`cases`/`set` sizes in `measureTable`, and truncate untrusted `claimed` text in `ArtifactClaimError.detail`.

### Medium Findings

#### 1-M1. `decodeExpr` / `decodeForSchema` silently accept excess properties
- **Files & lines:** `packages/metakit/src/artifactDecode.ts:70,109` (compare `bundleDecode.ts:368`).
- **Description:** `decodeBundle` calls `decodeWire(raw, { onExcessProperty: 'error' })`, whereas `artifactDecode.ts` calls `decodeWire(raw)` with no `onExcessProperty` option. Effect Schema silently strips unknown properties on both the top-level `PortableArtifact` and every `ArtifactEntry`.
- **Repro input (`probe-38g.ts` Probe 1):** Adding `extraTopLevel: { evil: true }` and `extraNodeField: 'injected'` to a valid artifact is accepted (`Success`) by `decodeExpr`.
- **Fix:** Pass `{ onExcessProperty: 'error' }` to `decodeWire(raw, { onExcessProperty: 'error' })`.

#### 1-M2. `textOf` quiet fallback to `JSON.stringify` on `canonical` failure
- **Files & lines:** `packages/metakit/src/artifactClaims.ts:17-18`, `packages/metakit/src/artifactEntry.ts:91-92`.
- **Description:** `const textOf = (value: Hashable): string => Result.getOrElse(canonical(value), () => JSON.stringify(value))`. If a receiver Schema carries a non-JSON `metakit/domain` annotation (`schemaInterface.ts:41-42`, e.g., `NaN`, `-0`, or a `Date`), `canonical(own)` fails with `Unhashable` and `textOf` silently falls back to `JSON.stringify(own)` (unsorted keys, `NaN` -> `null`, `-0` -> `0`, invokes `.toJSON()`), rather than failing closed.
- **Fix:** Propagate the `Unhashable` failure from `canonical` in `chooseRead` (refusing the claim) instead of falling back to `JSON.stringify`.

#### 1-M3. `bundleDecode` constructs `Node.Lit` directly from `decodeWire` without `copyLiteral`
- **Files & lines:** `packages/metakit/src/bundleDecode.ts:89` (compare `artifactDecode.ts:283-289`).
- **Description:** `bundleDecode.ts:89` does `Lit: ({ value }) => Effect.succeed(Node.Lit({ value }))` without running `copyLiteral` (`setOwn`). Under `safeIntK3` object literals are refused by `checkParts`, so this is not currently exploitable for `safeIntK3`, but any future bundle profile admitting object literals would bypass `copyLiteral`'s `Object.defineProperty` hardening for `__proto__`.
- **Fix:** Route `bundleDecode`'s `Lit` branch through `copyLiteral` (just as `artifactDecode` does).

### Low Findings

#### 1-L1. `Path` with `read: null` in `decodeExpr` skips `Match` case-label literal validation
- **Files & lines:** `packages/metakit/src/artifactDecode.ts:297-300`, `packages/metakit/src/exprMatch.ts:68-75`.
- **Description:** When an untrusted artifact sets `read: null` on a `Path`, `artifactDecode` builds `Node.Path` with `ast: Option.none()`. If that path is the `on` subject of a `Match`, `caseProblem` sees `Option.isNone(on.ast)` and skips verifying that case labels are valid members of the receiver Schema's literal union.
- **Fix:** Pass `receiverRead(on)` (when `on.ast` is `None`) to `checkCaseLabels`.

#### 1-L2. Non-canonical key order inside `Path.read` is accepted by `decodeExpr`
- **Files & lines:** `packages/metakit/src/artifactDecode.ts:115`, `packages/metakit/src/artifactEntry.ts:91-92`.
- **Description:** `probe-38g.ts` Probe 8 confirmed that reversing the object key order inside `Path.read` is accepted by `decodeExpr` because `entryKey` and `chooseRead` canonicalize before comparing. Safe for semantic equality, but callers must not assume an accepted wire artifact is already in byte-for-byte canonical JSON order without calling `canonicalJson`.

---

## Part 2: Remote's `stableStringify` & `queryIdentity` (`450b5b8c1`)

### What Held Up
- `queryIdentity` correctly distinguishes `NaN`, `Infinity`, `-Infinity`, `-0`, `0`, `null`, `[undefined]`, `BigInt` (`1n` vs `1` vs `'1n'`), and `Object.keys` order.
- `queryIdentity` (strict mode) refuses functions (including `toJSON` traps on plain objects), symbol values, cycles, and non-plain objects such as `Date`, `Map`, `Set`, `Uint8Array`, and `Option.some`.
- `AskedUnder` (`Option<number>`) and `AskedAs` (`Option<string>`) in `coalesce.ts:109` hold only primitives, so `askedStamp` itself does not suffer from non-plain-object collapse.

### High Findings

#### 2-H1. `coalesceQueries` keys on non-strict `stableStringify(request.input)`, causing end-to-end cache/coalesce poisoning
- **Files & lines:**
  - `packages/remote/src/coalesce.ts:403-409`
  - `packages/remote/src/queryIdentity.ts:55-70,93-94`
  - Also affects `packages/remote/src/domain.ts:2090` (`stableStringify([policy, ask])`).
- **Description:** In `write` (`queryIdentity.ts:55`), the plain-object check runs only when `strict === true`. In `stableStringify` (`strict === false`), every non-plain object with no own enumerable string keys collapses to `"{}"`:
  - `{}`, `new Date(0)`, `new Date('2026-12-14T00:00:00Z')`, `new Map([['a', 1]])`, `new Map([['b', 2]])`, `new Set(['admin'])`, `new Set(['guest'])`, `/a/`, `/b/`, `new Number(1)`, `new Number(2)`, `new URL('https://a.example')`, `new URL('https://b.example')`, and `Option.none()` **all serialize to `"{}"`**.
  - Additionally, `Option.some(1)` serializes to `{"value":1}` (colliding with plain `{ value: 1 }`), `Uint8Array([1, 2])` serializes to `{"0":1,"1":2}` (colliding with plain `{ "0": 1, "1": 2 }`), and `[() => 1]`, `[Symbol('x')]`, and `[undefined]` all serialize to `[undefined]`.
  - Because `coalesceQueries` (`coalesce.ts:403`) keys in-flight query deduplication with `stableStringify([request.query, request.input, request.window, request.select ?? null, asked])`, two concurrent requests with distinct `Date`/`Set`/`Map` inputs share one cache key and the second caller receives the first caller's response.
- **Repro (`probe-remote-coalesce.ts`):**
  - Concurrent `runQuery({ query: 'items', input: { since: new Date('2020-01-01T00:00:00Z') }, window: { first: 10 } })` and `runQuery({ query: 'items', input: { since: new Date('2026-12-14T00:00:00Z') }, window: { first: 10 } })`:
  - Observed: `Server calls made: 1 (expected 2)`, both callers received `for-2020-01-01T00:00:00.000Z` (`POISONED: true`).
- **Fix:** Use `queryIdentity` / `strictText` (or tag non-plain types explicitly) for `coalesceQueries` (`request.input`, `request.window`, `request.select`) and any cache/memo key that can receive user or principal-scoped data.

#### 2-H2. Sparse array collision in both `queryIdentity` (strict) and `stableStringify`
- **Files & lines:** `packages/remote/src/queryIdentity.ts:61-62`.
- **Description:** `value.map(item => write(item, ancestors, strict)).join(',')` skips empty slots (holes) in sparse arrays. A 1-element sparse array `new Array(1)` maps to `[ <1 empty item> ]` whose `.join(',')` is `""`, producing `"[]"`.
- **Repro (`probe-stable-stringify.ts` §1):**
  - `queryIdentity('Q', [])` === `"Q\u0000[]"`
  - `queryIdentity('Q', new Array(1))` === `"Q\u0000[]"` (**COLLISION: `true`**)
  - `stableStringify([]) === stableStringify(new Array(1))` (**COLLISION: `true`**)
  - `queryIdentity('Q', new Array(2))` === `"Q\u0000[,]"` (distinct from `[undefined, undefined]`).
- **Fix:** Iterate arrays with an indexed `for (let i = 0; i < value.length; i++)` loop (checking `!(i in value)` to either refuse holes in strict mode with `QueryInputNotEncodable` or emit a distinct token).

#### 2-H3. Symbol-keyed properties are silently dropped in `queryIdentity` (strict mode)
- **Files & lines:** `packages/remote/src/queryIdentity.ts:63-70`.
- **Description:** `Object.keys(value)` returns only enumerable string keys and ignores own symbol keys (`Object.getOwnPropertySymbols(value)`). Although `queryIdentity` documents *"Throws `QueryInputNotEncodable` for an input holding a function, a symbol, a cycle or an object that is not plain"*, symbol-keyed properties are silently dropped, causing distinct objects to collide.
- **Repro (`probe-stable-stringify.ts` §2):**
  - `const s = Symbol('role')`
  - `queryIdentity('Q', {})` === `"Q\u0000{}"`
  - `queryIdentity('Q', { [s]: 'admin' })` === `"Q\u0000{}"` (**COLLISION: `true`**)
  - `queryIdentity('Q', { [s]: 'guest' })` === `"Q\u0000{}"` (**COLLISION: `true`**)
- **Fix:** In strict mode, check `Object.getOwnPropertySymbols(value).length > 0` and refuse with `QueryInputNotEncodable`.

#### 2-H4. `remote.ts` `queryOf` crashes with uncaught `SyntaxError` on `queryIdentity` bare tokens
- **Files & lines:**
  - `packages/remote/src/remote.ts:1327-1337` (`queryOf`)
  - `packages/remote/src/queryIdentity.ts:36-45,87`
- **Description:** Commit `450b5b8c1` changed `queryIdentity` to emit non-JSON bare tokens (`12n`, `NaN`, `Infinity`, `-Infinity`, `undefined`) and documented *"A text with a bare token is not JSON: `JSON.parse` refuses it."* However, `remote.ts:1333` still recovers the encoded input via `JSON.parse(identity.slice(separator + 1))`. Any connection keyed with a `BigInt`, `NaN`, `Infinity`, `-Infinity`, or `[undefined]` input throws an uncaught `SyntaxError` whenever `queryOf` runs (`shownEdges`, `placedNews`, `impactOf`).
- **Repro (`probe-stable-stringify.ts` §8):**
  - `queryIdentity('Q', { n: 12n })` -> `"Q\u0000{\"n\":12n}"` -> `JSON.parse` throws `SyntaxError: Expected ',' or '}' after property value in JSON`.
  - Same `SyntaxError` for `{ n: NaN }`, `{ n: Infinity }`, `{ n: -Infinity }`, `{ a: [undefined] }`.
- **Fix:** Either refuse non-JSON bare tokens in `queryIdentity` when the identity must round-trip through `JSON.parse`, or replace `JSON.parse` in `queryOf` with a matching parser (or store the encoded input alongside the connection).

### Medium Findings

#### 2-M1. `Array` subclasses and arrays with extra own properties collide with plain arrays in `queryIdentity`
- **Files & lines:** `packages/remote/src/queryIdentity.ts:55-62`.
- **Description:** `if (strict && !Array.isArray(value))` skips the prototype check for `Array` subclasses and never checks for extra non-index own properties.
- **Repro (`probe-stable-stringify.ts` §5):** `class MyArr extends Array { tag = 'secret' }; queryIdentity('Q', new MyArr(1, 2)) === queryIdentity('Q', [1, 2]) === "Q\u0000[1,2]"`.
- **Fix:** In strict mode, check `Object.getPrototypeOf(value) === Array.prototype` and `Object.keys(value).length === value.length` (and no symbol keys).

#### 2-M2. `query` parameter in `queryIdentity` is not validated against `IDENTITY_SEPARATOR` (`\u0000`)
- **Files & lines:** `packages/remote/src/queryIdentity.ts:107-108`, `packages/remote/src/remote.ts:1330,1421,1486`.
- **Description:** `queryIdentity` assumes `query` never contains `\u0000` (comment at line 14), but does not enforce it. If `request.query` from an untrusted wire message (`remote.ts:1421`) contains `\u0000`, `identity.indexOf(IDENTITY_SEPARATOR)` splits at the wrong boundary.
- **Repro (`probe-stable-stringify.ts` §7):** `queryIdentity('a\u0000{"x":1}', undefined)` produces `"a\u0000{\"x\":1}\u0000null"`, which `queryOf` splits as query `"a"` and payload `"{\"x\":1}\u0000null"`.
- **Fix:** Refuse `query.includes(IDENTITY_SEPARATOR)` in `queryIdentity` with `QueryInputNotEncodable`.

#### 2-M3. Unbounded recursion (stack overflow DoS) in `stableStringify` / `queryIdentity`
- **Files & lines:** `packages/remote/src/queryIdentity.ts:30-73`.
- **Description:** `write` recurses without a depth limit; deeply nested inputs crash with `RangeError: Maximum call stack size exceeded`.
- **Repro (`probe-stable-stringify.ts` §10):** 15,000-deep `{ a: { a: ... } }` throws `RangeError: Maximum call stack size exceeded`.
- **Fix:** Enforce a reasonable recursion depth bound (or use an explicit stack) and fail with `QueryInputNotEncodable`.

### Low Findings

#### 2-L1. Double property read (TOCTOU) on getters in `write`
- **Files & lines:** `packages/remote/src/queryIdentity.ts:63-70`.
- **Description:** `Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => write(value[key], ...))` reads every property twice. A getter that returns a defined value on the first read and `undefined` on the second emits `"a":undefined` inside an object (`probe-stable-stringify.ts` §9: `"Q\u0000{\"a\":undefined}"`), breaking the invariant that undefined-valued object keys are dropped.
- **Fix:** Read each property once into `[key, val]` pairs before filtering and sorting.

---

## Probes Run

All probe scripts were written to scratch files before execution and run from `C:\Users\Patrick\ui-sdk-work`:
1. `probe-38g.ts` (`npx tsx`, exit 0): verified excess-property acceptance (`1-M1`), `Path.read` / `Call.op.id` / `Call.args` / `bundle.slots` limit bypasses (`1-H2`), `__proto__` / inherited-key safety, `read: null` behavior, foreign `calls` enforcement, and non-canonical `Path.read` key order (`1-L2`).
2. `probe-38g-deep.ts` (`npx tsx`, exit 0): verified $O(2^d)$ DAG blowup in `decodeExpr` (`73ms -> 155ms -> 532ms -> 1966ms` for depth `10..16`) and `decodeBundle` (`23ms -> 59ms -> 227ms -> 1010ms` for depth `10..16`) (`1-H1`), circular-object depth bound, and `arr.append` evaluation with `read: null`.
3. `probe-stable-stringify.ts` (`npx tsx`, exit 0): verified sparse-array collision (`2-H2`), symbol-key drop (`2-H3`), non-plain object collapse to `"{}"` and `Option.some`/`Uint8Array` collisions (`2-H1`), `Array` subclass collision (`2-M1`), NUL in `query` name (`2-M2`), `JSON.parse` crash on bare tokens (`2-H4`), getter double-read (`2-L1`), and stack overflow at depth 15,000 (`2-M3`).
4. `probe-remote-coalesce.ts` (`node`, exit 0): verified end-to-end `coalesceQueries` poisoning with two distinct `Date` inputs (`Server calls made: 1`, `POISONED: true`) (`2-H1`).
