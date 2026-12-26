# Reader & Adversarial Code Security Review — W9 Steps 1–2 (`a90849501..d804dc21c`)

**Date:** 2026-12-15  
**Scope:**
- Hashing: `policyHash.ts`, `keptHash.ts`, `languageHash.ts`, `hash.ts`
- Tooling core: `toolingRelations.ts`, `toolingRelationKinds.ts`, `toolingRelationsWalk.ts`, `toolingDefinitions.ts`, `toolingAnalysis.ts`, `toolingManifest.ts`, `toolingDiff.ts`, `toolingContext.ts`, `toolingObligations.ts`, `toolingFormat.ts`, `tooling.ts`
- Verification & diff direction: `toolingVerify.ts`, `toolingVerifyWitness.ts`, `prove/diffDirection.ts`, `prove/diffDirectionKinds.ts`
- CLI: `toolingCliParse.ts`, `toolingCliFs.ts`, `toolingCli.ts`

**Verdict:** **Revise** — **3 High**, **4 Medium**, **5 Low** findings.

---

## High Findings

### H1. False `Certainty.Exact` on `ReadsPath` for short-circuiting calls, refusable operands, and empty-collection folds

- **Files:**
  - `packages/metakit/src/toolingRelationKinds.ts` (`emitReads`, lines 342–382)
  - `packages/metakit/src/toolingRelationsWalk.ts` (`Expr`, `Transition`, `TransitionContract`, `Fn`, `Operation`, `Machine`, `Migration`, `Policy`)
  - `packages/metakit/src/footprintWalk.ts` (`walk` line 434, `walkRows` lines 313–326)
- **Root cause:** `walkNodeEdges` (`toolingRelationKinds.ts:314–338`) carefully downgrades `CallsOperation` and `UsesRelation` to `Certainty.May()` after short-circuiting core ops (`bool.and`, `bool.or`, `null.coalesce`), after any refusable operand (`!cannotRefuse(args[i])`), and inside all `Rows` bodies. By contrast, `emitReads` promotes every place in `readsAt(node, Root.Env).must` (and `footprintOf(transition).reads.must`) straight to `Certainty.Exact()`. However, `footprintWalk.ts` places the following into `reads.must`:
  1. **Every argument of `Call`** (`footprintWalk.ts:434`: `for (const arg of args) visit(arg, must)`), including the right-hand operands of `bool.and`, `bool.or`, `null.coalesce`, and arguments following a refusable operand.
  2. **Element field reads of `scansEvery` `Rows` folds** (`sum`, `count`, `min`, `max`, `reduce`, `the`, `keep`, `patch`) when `where` is absent (`footprintWalk.ts:313–326`), producing wildcard paths such as `state.items.*.amount` in `reads.must`.
- **Concrete repros:**
  1. `Definition.expr`: `Bool.or($.isAdmin, $.balance.gt(0))` or `Null.coalesce($.cached, $.fallback)` emits `ReadsPath('balance', Exact)` / `ReadsPath('fallback', Exact)`. Under short-circuiting evaluation (JS / SQL), when `isAdmin === true` or `cached !== null`, the right-hand path is never read.
  2. `Definition.transition`: `when: Bool.or($.state.isAdmin, $.state.balance.gt(0))` emits `ReadsPath('state.balance', Exact)`, false on admitted runs where `state.isAdmin === true`.
  3. `Definition.policy`: `always: { tenant: row.tenantId.eq(principal.tenantId) }`, `rules: { read: Bool.or(row.public, row.ownerId.eq(principal.id)) }`. Because `buildPolicy` conjoins `always` onto every rule and `readsAt` puts `row.ownerId` in `reads.must`, `ruleMustSets.every(...)` is `true` and `Policy` emits `ReadsPath('row.ownerId', Exact)` even though `row.ownerId` is unread when `row.tenantId !== principal.tenantId` or `row.public === true`.
  4. `Definition.expr` / `Definition.transition`: `Arr.sum($.state.items, r => r.amount)` emits `ReadsPath('state.items.*.amount', Exact)`, which is false whenever `state.items` is `[]` (and tags a wildcard path as `Exact`).
- **Recommendation:** Do not blindly map `readsAt(...).must` to `Certainty.Exact()`. Add an execution-exact read walker in `toolingRelationKinds.ts` mirroring `walkNodeEdges` (downgrading past `SHORT_CIRCUIT_OPS`, `!cannotRefuse(arg)`, and inside all `Rows` bodies), and never tag a `NormalizedPath` with `hasWildcard: true` as `Exact`. For `Policy`, also downgrade `always[i > 0]` and rule-body reads when a preceding `always` clause can be false/refuse.

---

### H2. `scrubFlatWitness` leaks nested `Schema.Redacted` values under non-root witness keys

- **File:** `packages/metakit/src/toolingVerifyWitness.ts` (`scrubFlatWitness`, lines 73–96)
- **Root cause:** `scrubFlatWitness` checks:
  1. `isAtOrUnderRedacted(segments, prefix)` (line 85) — requires `segments.length >= prefix.length`, so it only matches keys at or *below* a redacted leaf.
  2. `segments.length === 1 && Object.hasOwn(sliceSchemas, segments[0]!)` (line 89) — only handles top-level slice keys (`'state'`, `'input'`, etc.).
  For any intermediate nested key (length ≥ 2) that is an *ancestor* of a redacted leaf, line 93 falls through to `out[key] = sanitizeForJson(value)` without calling `maskRedactedPaths`. Because prover models materialize plain JS strings/objects rather than runtime `Redacted` wrappers, `sanitizeForJson` passes the nested secret through verbatim.
- **Concrete repro:**
  - `stateSchema = Schema.Struct({ auth: Schema.Struct({ token: Schema.Redacted(Schema.String) }) })`
  - `collectRedactedPaths(stateSchema.ast, ['state'])` produces `[['state', 'auth', 'token']]`.
  - Call `scrubFlatWitness({ 'state.auth': { token: 'sk-live-secret' } }, { state: stateSchema })`.
  - `segments` is `['state', 'auth']`: `isAtOrUnderRedacted` is `false` (`2 < 3`), `segments.length === 1` is `false`, line 93 returns `{ 'state.auth': { token: 'sk-live-secret' } }`.
- **Recommendation:** Change line 93 to:
  ```ts
  out[key] = maskRedactedPaths(sanitizeForJson(value), segments, redactedPaths)
  ```

---

### H3. `impact()` drops transitive data-flow and `unknown` propagation, falsely classifying affected definitions as `unaffected`

- **File:** `packages/metakit/src/toolingRelations.ts` (`impact`, lines 317–371)
- **Root cause:** Three soundness gaps in `impact()`:
  1. **Single-hop data-flow only:** `dataFlowSet` (lines 327–343) only checks writers in `changedOrAffected`, never iterating to a fixpoint. If `A` (changed) writes `state.x`, `B` reads `state.x` and writes `state.y` (`B ∈ dataFlowAffected`), and `C` reads `state.y`, `C` is classified as **`unaffected`**.
  2. **`anyChangedWrites` ignores `dataFlowSet`:** Line 346 computes `anyChangedWrites` only over `changedOrAffected`. If `B ∈ dataFlowAffected` writes `state.y` and `C` has `Unknown` reads (`Opaque` / `FallbackOp`), `C` is classified as **`unaffected`**.
  3. **Writers in `unknownSet` do not propagate to data-flow readers:** If `A` writes `state.x`, `B` has `Unknown` reads (`B ∈ unknown`) and writes `state.y`, and `C` reads `state.y`, `impact()` runs only structural `reverseBfs(unknownSet, knownSet)` (line 357) and never checks data-flow from `unknownSet`'s writes, placing `C` in **`unaffected`**.
  *(Note: `hasUnknownDep` on line 352 is also dead code because no `DependencyEdge` is ever emitted with `Certainty.Unknown`.)*
- **Concrete repro:** Index three transitions `A` (writes `state.x`), `B` (reads `state.x`, writes `state.y`), `C` (reads `state.y`). Calling `index.impact([A])` returns `dataFlowAffected: [B]` and `unaffected: [C]`. Similarly, if `B` has `Opaque` reads and writes `state.y`, `index.impact([A])` returns `unknown: [B]` and `unaffected: [C]`.
- **Recommendation:** Iterate `dataFlowSet` + `reverseBfs` to a fixpoint; compute `anyKnownWrites` across `knownSet`; and iterate `unknownSet` with both `reverseBfs` and data-flow from `unknownSet` writers to a fixpoint.

---

## Medium Findings

### M1. `dataFlowCertainty` tags `WritesReadField` as `Exact` when `reader.path.hasWildcard` is `true`

- **File:** `packages/metakit/src/toolingRelations.ts` (`dataFlowCertainty`, lines 84–87)
- **Root cause:**
  ```ts
  const cleanMatch =
    (!writer.path.hasWildcard && !reader.path.hasWildcard) ||
    (isWrite && !writer.path.hasWildcard && isPrefix(writer.path.segments, reader.path.segments))
  ```
  When `writer` writes `state.items` (`hasWildcard: false`, `Exact`) and `reader` reads `state.items.*.amount` (`hasWildcard: true`, currently `Exact` per H1), `isPrefix(['items'], ['items', '*', 'amount'])` is `true`, promoting `WritesReadField` to `Certainty.Exact()`. If `state.items` is empty (`[]`), `reader` never reads any element's `amount`.
- **Recommendation:** Require `!writer.path.hasWildcard && !reader.path.hasWildcard` for `Certainty.Exact()`.

---

### M2. `metakit/kept@1` hash collision between unbound `Arr.the([], r => r.x)` and bound `RowTerm` (`r => r.x`)

- **File:** `packages/metakit/src/keptHash.ts` (`normalizeRowTerm` / `hashTerm`, lines 33–49)
- **Root cause:** `normalizeRowTerm` wraps a bound `RowTerm` (`term.binder !== undefined`) in a synthetic `Node.Rows({ fold: theFold, over: List(Lit([])), binder: term.binder, where: none, value: Some(term.node), set: [] })`, while returning `term.node` directly when `term.binder === undefined`. Because `hashTerm` hashes only `normalizeRowTerm(term)` without recording whether `term.binder !== undefined`, an unbound term whose AST equals that synthetic `Rows` node collides with a bound `RowTerm`.
- **Concrete repro:**
  - `op1`: `MapOp` with `binder: undefined`, `node: Arr.the([], r => r.x).node` — always evaluates to `null` for every row.
  - `op2`: `MapOp` (or `FilterOp` / `FoldSpec` from `Kept.fromExpr`) with `binder: b`, `node: Path(['x'], bound: b)` — evaluates to `row.x` for every row.
  - `normalizeRowTerm(op1.transform)` and `normalizeRowTerm(op2.transform)` produce identical `ArtifactEntry` tables and identical `metakit/kept@1` digests.
- **Recommendation:** Include a `bound: term.binder !== undefined` discriminant in `hashTerm`'s payload (e.g. `{ bound: boolean, expr: Digest<'expr'> }`).

---

### M3. $O(N^2)$ CPU DoS in `semanticDiff` on a valid `< 16 MiB` manifest

- **File:** `packages/metakit/src/toolingDiff.ts` (`semanticDiff`, lines 163–170)
- **Root cause:** Inside `for (const [contract, names] of groupNames(afterNames))`, the inner loop calls `was.includes(name)` on an `Array` (`was`). A valid ~10 MiB manifest with 100,000 `names` entries aliased to one `contract` hash passes `MAX_FILE_BYTES` (16 MiB) and `MAX_JSON_DEPTH` (64), then executes $10^{10}$ array comparisons.
- **Recommendation:** Build `const wasSet = new Set(was)` before iterating `names` and check `wasSet.has(name)`.

---

### M4. Wildcard `WritesPath` tagged `Exact` (`arr.append` / `arr.with`) and incomplete `Machine` arm fallback

- **Files:** `packages/metakit/src/toolingRelationsWalk.ts` (lines 110–118, 234–275), `packages/metakit/src/footprintWrites.ts` (lines 428, 464)
- **Root cause:**
  1. `footprintWrites.ts` emits `[...target, Dynamic.Key(...)]` (`arr.append`) and `[...target, Dynamic.At(...)]` (`arr.with`) in `writes.must`. `segmentsOf` widens both to `EVERY` (`'*'`), so `toolingRelationsWalk.ts:116` emits `WritesPath('state.items.*', Certainty.Exact())`.
  2. In `Machine` (lines 234–263), when an arm lacks `accepts` (`fp === undefined`), `armReads` only walks `arm.when.node` (silently dropping all `writes` and `emits` reads) and `wMust` marks every `arm.writes` target as `Exact` even for conditional keyed-list `patch`/`keep` writes.
- **Recommendation:** Downgrade `WritesPath` to `Certainty.May()` whenever `norm.hasWildcard` is `true`. For `Machine` arms without `accepts`, also collect reads from `writes` and `emits`, and emit conditional writes as `May`.

---

## Low Findings

### L1. Prototype property lookup in `cliUsageText` (`metakit help toString`)

- **File:** `packages/metakit/src/toolingCliParse.ts` (lines 446–449)
- **Detail:** `const specific = topics[topic.value]` indexes a plain object with user-controlled `argv[1]` without `Object.hasOwn`. Running `metakit help toString` or `metakit help constructor` returns `Object.prototype.toString` / `Object` (typed as `string`) and prints `function toString() { [native code] }`.
- **Recommendation:** Guard with `Object.hasOwn(topics, topic.value)` or use a `Map`.

### L2. `Kept.Join` over a legacy `Relation` throws `TypeError` in `analyzeEntryRelations`

- **File:** `packages/metakit/src/toolingRelationsWalk.ts` (line 437)
- **Detail:** `sourceAst = Option.some(j.relation.from.ast)` assumes `j.relation` is a typed relation (`isTypedRelation`), unlike `keptHash.ts:198–203`. Passing a `Kept.join` over a legacy `Relation.make` throws `TypeError: Cannot read properties of undefined (reading 'ast')`.
- **Recommendation:** Check `isTypedRelation(j.relation)` and fall back to `j.relation.row.ast`.

### L3. `metakit obligations --evidence-dir <dir>` validates then discards `--evidence-dir`

- **File:** `packages/metakit/src/toolingCli.ts` (lines 130–146)
- **Detail:** `resolveContainedPath(evidenceDir.value, ...)` is called, but the resolved directory is never used when building `index.obligations(...)`. Either wire it to read cached evidence or document/reject the flag if unsupported.

### L4. `resolveNearestDirRealpath` does not immediately reject dangling symlinks

- **File:** `packages/metakit/src/toolingCliFs.ts` (lines 71–91)
- **Detail:** `fs.realpath` throws `ENOENT` for both missing directories and dangling symlinks pointing outside the workspace root, so a dangling symlink inside `root` passes `resolveContainedPath(..., { kind: 'dir' })` (later failing at `fs.mkdir`). Checking `fs.lstat(current)` on `ENOENT` rejects dangling symlinks immediately with a clear containment error.

### L5. `kept@1` and `language@1` omit `op.returns` / `op.result` for primitive ops with `args === undefined`

- **Files:** `packages/metakit/src/keptHash.ts` (lines 70–77), `packages/metakit/src/languageHash.ts` (lines 38–45)
- **Detail:** For a primitive `ForeignOp` where `op.args === undefined`, `signature` is hashed as `null` and neither `op.returns` nor `op.result` is included. Including `returns: op.returns` (and hashing `op.result` when present) closes this edge case.

---

## Verified Controls (No Findings)

- **CLI path containment & extension allowlist (`toolingCliParse.ts`, `toolingCliFs.ts`):** Control characters (`[\0-\x1f]`), UNC paths (`\\...`, `//...`, `\\?\...`), URI schemes (`file:`, `data:`, Windows drive-relative `C:foo`), `..` traversal, and symlinks pointing outside root or to non-allowlisted extensions are all properly rejected (`checkExtension` runs on both logical and `realpath` targets; `isOutsideRoot` handles cross-drive Windows paths via `path.isAbsolute(rel)`).
- **Manifest file size, depth, and prototype pollution (`toolingCliFs.ts`, `toolingDiff.ts`):** `readRegularFileCapped` enforces the 16 MiB cap on both `fh.stat()` and streaming `fh.read`; `scanJsonDepth` enforces depth `<= 64` in linear time before `JSON.parse`; `parseSafeJson` blocks `__proto__`, `constructor`, and `prototype` at every level; `decodeManifest` enforces `onExcessProperty: 'error'`, SHA-256 regex, and full referential integrity.
- **Evidence store (`toolingCliFs.ts`):** Enforces `ev:sha256:<64 hex>` allowlist, `lstat` symlink refusal, 16 MiB cap, and atomic `wx` + `rename` writes.
- **`policy@1` (`policyHash.ts`) & `language@1` (`languageHash.ts`, for schema-typed ops):** Hash all semantically relevant fields (`row`, `principal`, `input`, sorted `always`, sorted effective `rules` with `Policy.readable` inlined in AST, sorted `disclosures`; sorted `families` and `ops`).
- **CLI error formatting & `formatDiff` (`toolingCli.ts`, `toolingFormat.ts`):** `extractErrorInfo` scrubs `Redacted` errors and routes fallback serialization through `safeJsonStringify`; `formatDiff` only prints direction tags/reasons, never raw solver witnesses.

---

## Pass 2 — Confirming Reader & Security Review (`98971a37e`)

**Date:** 2026-12-15  
**Reviewed Commit:** `98971a37e` (`fix(metakit): address all W9 Steps 1-2 security review findings (H1-H3, M1-M4, L1-L5)`)  
**Verdict:** **Approve (0H, 0M)**

### Verification Checklist

| ID | Status | Verification |
|---|---|---|
| **H1** | Fixed | `collectExactReadDisplays` (`toolingRelationKinds.ts`) walks only unconditional reads before `SHORT_CIRCUIT_OPS`, `!cannotRefuse(arg)`, branches, and `Rows` bodies; `emitReads` requires `!forceMay && !norm.hasWildcard && exactReads.has(norm.display)`; `Policy` tracks `alwaysUncond` across `always` clauses and `rules`. |
| **H2** | Fixed | `scrubFlatWitness` (`toolingVerifyWitness.ts`) now wraps the fallback path in `maskRedactedPaths(sanitizeForJson(value), segments, redactedPaths)`, scrubbing nested `Schema.Redacted` fields under ancestor witness keys. |
| **H3** | Fixed | `impact()` (`toolingRelations.ts`) iterates `dataFlowSet` + `reverseBfs` to a fixpoint, computes `anyKnownWrites` across `knownSet`, and iterates `unknownSet` with both `reverseBfs` and `dataFlowReadersOf` to a fixpoint. |
| **M1** | Fixed | `dataFlowCertainty` (`toolingRelations.ts`) removed the `isPrefix` wildcard bypass and strictly requires `!writer.path.hasWildcard && !reader.path.hasWildcard` for `Certainty.Exact()`. |
| **M2** | Fixed | `hashTerm` (`keptHash.ts`) now emits `{ bound: term.binder !== undefined, expr: hashes[0]! }`, preventing collision between bound `RowTerm`s and unbound `Arr.the([], r => r.x)`. |
| **M3** | Fixed | `semanticDiff` (`toolingDiff.ts`) converts `was` to `new Set(was)` before checking membership (`wasSet.has(name)`), reducing complexity to $O(N)$. |
| **M4** | Fixed | `Transition` and `Machine` (`toolingRelationsWalk.ts`) downgrade wildcard `WritesPath` facts to `Certainty.May()`; `Machine` fallback arms (`fp === undefined`) now walk `when`, `writes`, and `emits` reads and classify writes as `May`. |
| **L1** | Fixed | `cliUsageText` (`toolingCliParse.ts`) guards `topics[topic.value]` with `Object.hasOwn(topics, topic.value)`. |
| **L2** | Fixed | `Kept.Join` (`toolingRelationsWalk.ts`) checks `isTypedRelation` and falls back to `j.relation.row.ast` for legacy relations. |
| **L3** | Fixed | `metakit obligations --evidence-dir` (`toolingCli.ts`) provides `makeNodeFsEvidenceLayer(realEvidenceDir.value)` to `index.obligations(...)`. |
| **L4** | Fixed | `resolveNearestDirRealpath` (`toolingCliFs.ts`) calls `fs.lstat(current)` on `ENOENT` and rejects dangling symlinks immediately. |
| **L5** | Fixed | `keptHash.ts` and `languageHash.ts` include `returns` on primitive ops and hash `result` when `args === undefined`. |

No new regressions or security issues were introduced in `98971a37e`. **Final verdict: Approve (0H, 0M).**
