# Design & Security Review: W12 Item 57 (`metakit-region-DESIGN.md`)

**Reviewed:** `docs/design/metakit-region-DESIGN.md` against `docs/design/metakit/workstreams/W12/item-57.md`, `docs/design/metakit/decisions/202.md`, `AGENTS.md`, and live source in `packages/metakit/src/`.
**Date:** 2026-12-14
**Verdict:** **Request Changes**

The core architecture (no second region algebra, reusing `Node.Node` + existing readers, generalized `Plan.KeepWhile` with zero casts) is sound in spirit and aligns with rows 155, 199, and 202. However, verification against the real codebase surfaced **6 High** findings (soundness defects, a Rule 26 violation, and a non-compiling/unsound `judgeNode` contract), **5 Medium** findings (Rule 17 budget breach, `keep`-narrowing composition gaps, `KeepWhile` planner/receipt gaps, and write-footprint edge cases), and **4 Low** findings that should be resolved in the design note before implementation begins.

---

## High Findings (Must Fix Before Implementation)

### H1. Order-independence check (`cannotRefuse(rows)` + `integral`) is broken in real code and violates Rule 26
- **Where:** `metakit-region-DESIGN.md` §3 (line 130), §2.3 (line 84).
- **Verified against:** `packages/metakit/src/ops/kind.ts` lines 323–332 (`foldCannotRefuse`), `packages/metakit/src/ops/folds.ts` lines 190–241, 308–400, `packages/metakit/test/support/valuesAndReaders.ts` lines 160 & 401.
- **Issues:**
  1. **`cannotRefuse(rows)` is always `false` for `count`, `countDistinct`, `sum`, `min`, `max`, and `the`.** In `ops/kind.ts`, `foldCannotRefuse` explicitly restricts `true` to `rows.fold.id === 'any' || rows.fold.id === 'every'`. As designed, `ordered: false` would *never* trigger for `count`, `countDistinct`, `sum`, `min`, `max`, or `the`—every one of them would emit `Dynamic.Order()` or `ordered: true`, breaking the `item-57.md` "Done when" gate for order-independent `move`.
  2. **Rule 26 violation:** §3 cites `Option.exists(rows.value, integral)` inside `footprintWalk.ts` (`role: 'value'`), but `integral` lives in `passes/shapeExact.ts` (`role: 'reader'`). Importing it fails `import-graph.test.ts`.
  3. **Custom/owned/unknown folds not excluded by `regionOf`:** `regionOf` (§2.3) does not reject `Node.Rows` where `Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))` (e.g., `Machine.each`'s guard fold, which refuses on duplicate keys across the whole list). Admitting such a fold into `Dynamic.Region` violates non-interference.
- **Concrete Fix:**
  - In `keyedRegion.ts` (`regionOf`), reject immediately when `Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))`.
  - Replace the `cannotRefuse(rows)` + `integral` check with an explicit value-level helper `orderIndependent(rows)` using only `'value'` modules (`ops/kind.ts` and `ops/integerTerm.ts`):
    - Reject if `Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))`.
    - Require `whereSafe = Option.isNone(rows.where) || cannotRefuse(rows.where.value)`.
    - `any` / `every`: `whereSafe` (already order-independent when `where` cannot refuse).
    - `count` / `the`: `whereSafe` (`the` only evaluates `value` when `passing.length === 1`, so row order cannot change which row's `value` refuses).
    - `countDistinct`: `partialFoldCannotRefuse(rows)` (already in `ops/kind.ts` line 335).
    - `min` / `max`: `whereSafe` and `Option.exists(rows.value, v => cannotRefuse(v) && Option.exists(kindOf(v), k => k === 'number'))`. (Note `extreme` in `ops/folds.ts` normalizes `-0` to `0` and returns `null` when empty, so once `where` and `value` cannot refuse and `value` is numeric, `min`/`max` are strictly order-independent.)
    - `sum`: `whereSafe`, `Option.exists(rows.value, v => cannotRefuse(v) && (isIntegerTerm(v) || isIntegerLiteral(v)) && isSafeReadOrSafeInt(v))` (so `total()`'s first-unsafe-value refusal `detail` cannot vary with scan order, and the `BigInt` sum is exact and order-independent). Note: `isIntegerTerm` / `isIntegerLiteral` live in `ops/integerTerm.ts` (`role: 'value'`).

### H2. `judgeNode` returns `Verdict` (conflating `false`, `null`, and `Refusal`) and returns no `Receipt`
- **Where:** `metakit-region-DESIGN.md` §4.1 (lines 207, 222–226, 229), §5 item 6 (line 316).
- **Verified against:** `packages/metakit/src/ops/judge.ts` lines 498–550, `packages/metakit/src/ops/residualize.ts` lines 494–504.
- **Issues:**
  1. §4.1 lines 222–226 match on `Known(false) / Known(true) / Known(null) / Known(Refusal) / Open({ verdict })` from `judgeNode(...)`. In real code, `judgeNode` returns `Verdict.Verdict<Node.Refusal>`, **not** `Settled` (`settleNode` returns `Settled`).
  2. Worse, `judgeNode`'s `knownVerdict` (`ops/judge.ts` lines 519–529) maps `false`, `null`, `undefined`, **and** `Node.Refusal` all to `Verdict.False`. Treating `judgeNode`'s `Verdict.False` as "apart" would treat `null` and `Refusal` as apart—a direct soundness violation.
  3. Neither `judgeNode` nor `settleNode` returns a `Receipt` (`settleNode` discards its internal `EvidenceTracker`). Thus `apartWithReceipt` cannot record `FactSource` assumptions relied on when `options?.facts` proves apartness, violating §5 item 6.
- **Concrete Fix:**
  - When `options?.facts` is absent, call `settleNode(substituted, {}, {})` and return `Verdict.True` **only** on `Settled.Known({ value })` with `value === false` (strict `=== false`; `null`, `undefined`, and `Refusal` return `Unknown`).
  - When `options?.facts` is present, either call `specializeNode(substituted, {}, {}, undefined, options.facts)` (checking `Node.$is('Lit')(res.node) && res.node.value === false` and capturing `res.receipt`) or add a `settleNodeWithReceipt` helper in `ops/judge.ts` that returns `{ settled, receipt }`.

### H3. `readsAt` / `exprMemo` / `walk` do not thread `root`, so `Dynamic.Region.termRoot` and `Dynamic.Key.termRoot` will be stamped wrongly
- **Where:** `metakit-region-DESIGN.md` §2.1 (lines 46, 60, 71).
- **Verified against:** `packages/metakit/src/footprintWalk.ts` lines 319–396, 411–468, 509–521.
- **Issue:** `readsAt` (`footprintWalk.ts` lines 512–521) walks `node` once without passing `root`, caches the result in `exprMemo` (keyed only by `node`, with `Root.Env`), and then returns `{ ...walked, root }`. Inside `walk` / `walkRows`, `root` is unknown. If `walkRows` hardcodes `'env'` or `'state'` on `Dynamic.Region.termRoot` / `Dynamic.Key.termRoot`, one of `footprint.of(transition)` (`'env'`) or `readsOf(expr, State)` (`'state'`) will get the wrong `termRoot`, causing either missing `'state'` prefixes or double-prefixing (`state.state.x`) during apartness and `KeepWhile` construction.
- **Concrete Fix:** Stamp `termRoot` when `readsAt` (and `footprint.of` / `written`) finalizes a `Reads` / `Writes` for a given `root` (or key `exprMemo` by `(node, root)` and thread `root` into `walk`/`walkRows`). In `ofState`, preserve existing `termRoot` on every `Dynamic.Key` and `Dynamic.Region` segment (do *not* overwrite `'env'` with `'state'` when stripping the leading `'state'` segment from the `Place`).

### H4. `options?.facts` root normalization breaks `Abstract.facts(State)`
- **Where:** `metakit-region-DESIGN.md` §4.1 (lines 181–184, 218).
- **Verified against:** `packages/metakit/src/abstract/factSource.ts` lines 266–311, `packages/metakit/src/changeStep.ts` line 112.
- **Issue:** §4.1 line 218 states: *"if either side has `termRoot === 'env'` **or `options?.facts` is present**, prefix any `'state'`-rooted unbound paths with `['state']`."*
  - If a caller passes `Graph.apart(writes, reads, { facts: Abstract.facts(State) })` (single-schema facts whose fields are registered at `[]`, e.g. `['cutoff']`), unconditionally prefixing `'state'`-rooted terms turns `['cutoff']` into `['state', 'cutoff']`, which does not exist in `facts`.
  - Conversely, `DisjointOptions.facts` is untyped (`FactSources`), so a caller passing `Abstract.facts(State)` alongside `ofState(footprint).writes` (whose `Key` has `termRoot: 'env'`, reading `['state', 'x']` / `['input', 'k']`) will silently have mismatched slice prefixes.
- **Concrete Fix:** Prefix `'state'`-rooted terms with `['state']` **only** when either side has `termRoot === 'env'` **or** a `FactSource` in `options.facts` declares a `'state'` slice assumption (`a._tag === 'Schema' && a.at[0] === 'state'`). Document in `DisjointOptions` that when comparing `ofState(footprint).writes` against state-rooted reads, `facts` must be sliced (`Abstract.facts({ state, input, supplied })`), matching `Change.plan`.

### H5. `Change.next` silently skips updates (returns stale `step.held`) when `step.before` is missing or malformed
- **Where:** `metakit-region-DESIGN.md` §4.2 (lines 285–292), §5 item 3 (line 313).
- **Verified against:** `packages/metakit/src/change.ts` lines 194–236, `packages/metakit/src/ops/eq.ts` lines 32–42, `packages/metakit/src/ops/bool.ts` lines 49–57.
- **Issue:** In `Change.next`:
  ```ts
  const env = isPlainObject(step.before) ? { ...step.before, held: step.held } : { held: step.held }
  return evalNode(plan.when, env) === true ? step.held : next(plan.otherwise, step)
  ```
  If `plan.evidence` is `KeepCondition.Region` and a caller passes `step.before = undefined` (or passes raw `state` instead of `{ state, input, supplied }`, which compiles because `Next.before` is `unknown`), then `Path(['input', 'warehouse'])` evaluates to `null`. Because `eq.is` is null-safe, `Eq.is(null, 'boston')` evaluates to `false`, and `Bool.not(false)` evaluates to **`true`**. `Change.next` then silently returns stale `step.held`!
- **Concrete Fix:** For `KeepCondition.Region`, verify that `isPlainObject(step.before)` and that every root slice read by `plan.when` (at minimum `'state'`, and `'input'`/`'supplied'` if present in `plan.when`) is an own property of `step.before`; if not, fall through to `next(plan.otherwise, step)` (or throw a defect error matching `Update(Term)` in `change.ts` lines 228–231). Never let an absent slice evaluate `not(is(null, 'boston'))` to `true`.

### H6. `FactSource.withSlice(['__key'], ...)` risks slice collision and missing key-field `SchemaAST`s
- **Where:** `metakit-region-DESIGN.md` §4.1 (lines 228–242).
- **Verified against:** `packages/metakit/src/abstract/factSource.ts` lines 102–117, `packages/metakit/src/transitionLists.ts` line 167, `packages/metakit/src/ops/arrKeyed.ts` lines 160–181.
- **Issues:**
  1. **Slice name collision:** If the caller's environment already has a slice named `'__key'`, merging `fieldsOf([['__key'], keyStructSchema])` into `fields` overwrites the existing slice and mixes hypotheses across two unrelated values—unsound.
  2. **Missing `Path.ast`:** Line 228 assumes each key field's `SchemaAST.AST` can be read from the `Path` nodes inside `R₁` and `R₂`. However, `transitionLists.ts` line 167 (`keyOf`) constructs bound key paths with `ast: Option.none()`. Without the AST, `keyStructSchema` cannot carry `Schema.Int` / bounds / literal unions, causing interval/zone proofs to degrade to `Unknown`.
- **Concrete Fix:**
  - In `abstract/factSource.ts`, `withSlice(at, schema)` must check for any existing key in `fields` sharing prefix `at` (and either pick a collision-free synthetic prefix in `footprintApart.ts`, or throw/decline on collision).
  - Derive `keyStructSchema` from the keyed list's element AST (`listElementAst` / `elementAst`) projected to the key fields (falling back to `Path.ast` only when element AST is unavailable, and to `Schema.Unknown` per missing field).

---

## Medium Findings (Should Fix)

### M1. `Rows('keep')` narrowing propagation (§2.4) omits composition rules, loses `ordered`, and over-widens `arr.count(arr.keep(L, R))`
- **Where:** `metakit-region-DESIGN.md` §2.4 (lines 115–118).
- **Verified against:** `packages/metakit/src/footprintWalk.ts` lines 284–296, 319–396, 434–439.
- **Issues:**
  1. **Malformed stacked segments:** If `Arr.keep(L, R₁)` returns `narrowed: Region(R₁)` and an enclosing fold also extracts `Region(R₂)` or `Key(v)`, appending `[...place, Region(R₁), Region(R₂)]` produces two element segments at one list level. The design must specify combining them at the same list level: `Key(v)` supersedes `Region(R₁)`; `Region(R₁)` + `Region(R₂)` conjoin into a single `Region(R₁ ∧ R₂)` (rebinding `R₂.binder` to `R₁.binder`).
  2. **Lost `ordered` flag:** If an order-dependent outer fold (e.g. `Arr.find(Arr.keep(L, R₁), ...)`) inherits `Region(R₁)` from `list.narrowed`, the emitted `Region` must set `ordered: true` (OR'ing the outer fold's order-dependence with `R₁.ordered`).
  3. **False-positive invalidation on `arr.count(arr.keep(L, R))`:** Emitting whole-row `[L, Region(R)]` (with no trailing field segment) for `arr.count(arr.keep(L, R))` causes a non-key field write `[L, Key(bostonRow), 'reserved']` to **meet** `[L, Region(boston)]` (the segment loop stops at `min(3, 2) = 2` before comparing `'reserved'`). The inner `keep` already emits `[L, Region(R), ...keyFields]`, which meets insertions/removals in `R` (`[L, Key(v)]`) and stays apart from unrelated field writes (`'reserved'`). Emit `[L, Region(R), keyField]` (or rely on `keep`'s emitted key-field reads) rather than whole-row `[L, Region(R)]`.

### M2. `regionGuard` (`KeepWhile`) edge cases, stage ordering, and receipt merging
- **Where:** `metakit-region-DESIGN.md` §4.2 (lines 294–303).
- **Verified against:** `packages/metakit/src/changePlan.ts` lines 59–303.
- **Issues:**
  1. **Missing `field` check and `substituteRegionKey` failure handling:** Line 298 emits `not(is(v, w))` for `Key(v)` vs `Key(w)` without requiring `w_seg.field === r_seg.field` (comparing keys from different declarations is unsound) and without requiring both `v` and `w` to be normalized to `'env'` root. Line 297 must also return `Option.none()` if `substituteRegionKey(R, v)` returns `Option.none()` (e.g. structured key without visible `parts`).
  2. **Missing planner stage placement:** §4.2 does not state where `regionGuard` runs in `changePlan.ts`. Running it before `admission`, `byRules` (`keptByKeys` transfers), or `byDecider` would downgrade unconditional `Plan.Keep` to `Plan.KeepWhile`. Specify running `regionGuard` *after* `admission`, `byRules`, and `byDecider` (and before `keptSource` / `Update(Rows)`).
  3. **Missing receipt merge:** If some `(write, read)` pairs were proven apart statically using `step.facts` while the remaining pairs produced a `KeepWhile` guard, `Plan.KeepWhile.receipt` must merge `apartWithReceipt`'s receipt with `specializeNode`'s receipt (otherwise the assumptions that discharged the statically-apart pairs are dropped).
  4. **Missed `Order({ key: Key(v) })` vs `Region(R, ordered: true)`:** A dynamic `Transition.move(L, input.key, input.idx)` against `Arr.find(L, R)` can use the exact same `not(R[key := v])` guard, but line 295 currently excludes `Order({ key })` pairs.

### M3. `written()` in `footprint.ts` (§3.1) misses `declared !== undefined` guards and `move` key-spec verification
- **Where:** `metakit-region-DESIGN.md` §3.1 (lines 145–152).
- **Verified against:** `packages/metakit/src/transitionLists.ts` lines 243–263, 354–406, 484–521.
- **Issues:**
  1. `insert(L, elem)` (line 147) and key-changing `patch(L, k_old, set)` (line 145) do not state `declared !== undefined`. On an unkeyed list (`declared === undefined`), `insert` and `patch` can accept an ad-hoc `{ key }` option where uniqueness is not enforced; both must fall back to `must: [target]`.
  2. `move(L, k, toIndex)` (line 152) must check `readsTarget(args[0])` **and** verify `args[1]` matches `declared.structured?.shape ?? declared.field` before emitting `Order({ key: Key(k) })`.
  3. Key-changing `patch` (line 145) says `k_new` is "statically derivable from `k_old` + `set` without reading non-key row fields": clarify that (a) if `declared.structured !== undefined` and `k_old.parts === undefined`, fall back to `must: [target]`, and (b) if `set` references `each.<keyField>` (a key field, not a non-key field), substitute `k_old`'s corresponding part for `rows.binder` when building `k_new`.

### M4. Rule 17 (20,000-character limit) will be breached on `footprintWalk.ts` and `footprint.ts`
- **Where:** `metakit-region-DESIGN.md` §7 (lines 348–349, 361).
- **Measured actual sizes:**
  - `packages/metakit/src/footprintWalk.ts`: **19,226 bytes** (only 774 bytes of headroom; §7 erroneously estimates `~18k` *after* edits).
  - `packages/metakit/src/footprint.ts`: **17,890 bytes** (adding `insert`/`append`/`remove`/`removeWhere`/`move`/rekey/`patchWhere` to `written()` will push it near or past 20k even after removing `disjoint`).
- **Concrete Fix:** Split write-footprint recognition (`written` helpers for `insert`/`append`/`remove`/`removeWhere`/`move`/rekey/`patchWhere`) into a new `'value'` module (e.g. `footprintWrites.ts`, ~5k) and put `orderIndependent` in `keyedRegion.ts` so both `footprintWalk.ts` and `footprint.ts` stay comfortably under 18k.

### M5. Rule 26 role table inaccuracies in §7
- **Where:** `metakit-region-DESIGN.md` §7 (lines 351, 353).
- **Verified against:** `packages/metakit/test/support/valuesAndReaders.ts` lines 163 & 328.
- **Issue:** §7 lists `ops/factSource.ts` as `'shared'` and `graph.ts` as `'entry'`. In `valuesAndReaders.ts`, both are `'reader'`. While `footprintApart.ts` (`'reader'`) importing `ops/factSource.ts` (`'reader'`) is legal, mislabeling `ops/factSource.ts` as `'shared'` risks a future `'value'` module (e.g., `place.ts` or `keyedRegion.ts`) accidentally importing it and breaking Rule 26.
- **Concrete Fix:** Correct both roles in §7 to `'reader'`.

---

## Low Findings (Polish & Clarity)

### L1. `Unchanged.Permutation` in `changePlan.ts` becomes shadowed by Stage 1 `Dynamic.Order`
- **Where:** `packages/metakit/src/changePlan.ts` lines 80–97, `metakit-region-DESIGN.md` §6 (line 328).
- **Detail:** Once `Transition.move` emits `Dynamic.Order` and `apart` answers `True` for `Order` vs `Membership` / `Region({ ordered: false })`, Stage 1 (`'footprints'`) will return `Plan.Keep({ evidence: Unchanged.Footprints })` before Stage 3 (`Unchanged.Permutation`, stage `'rules'`) is reached. Existing tests asserting `Unchanged.Permutation` or `stage === 'rules'` for `move` vs `count` will change; note this explicitly in Phase 3 / Phase 4 and decide whether to keep `Unchanged.Permutation` for unkeyed lists or update those tests.

### L2. `readsOnlyKey` foreign calls and `regionCanonicalKey` binder alpha-normalization
- **Where:** `metakit-region-DESIGN.md` §2.3 (line 97), §7 (line 347).
- **Detail:**
  1. `readsOnlyKey` should reject foreign `Call` nodes (`Node.isForeign(op)` -> `{ ok: false, usesKey: false }`), because neither `footprintApart.ts` nor `Change.next` has foreign implementations—admitting them only creates dead `Region` / `KeepWhile` guards that always refuse/decline.
  2. Specify that `regionCanonicalKey` alpha-normalizes `Region.binder` (using `keyWithin(test, [binder])` from `nodeKey.ts`) so two identical region tests with distinct binder symbols deduplicate cleanly in `collector().out` (`placeKey`).

### L3. `substituteRegionKey` structured-key `parts` lookup by field name
- **Where:** `metakit-region-DESIGN.md` §4.1 (lines 219–221).
- **Verified against:** `packages/metakit/src/keyedTerms.ts` lines 69–77 (`partsOf`).
- **Detail:** For `'struct'` keys, `partsOf` can return a partial array when a field is omitted from `rec.make`. `substituteRegionKey` must look up each key field by name in `parts` (not assume positional alignment or `parts.length === R.fields.length`) and return `Option.none()` (`Unknown`) if any referenced key field is missing. Also specify `Path` projection (`[...part.segments, ...rest]`) alongside `Lit` projection for nested key paths like `each.id.tenant`.

### L4. Composition table & `access()` coverage in §6
- **Where:** `metakit-region-DESIGN.md` §6 (lines 323–337).
- **Detail:** Add explicit notes in §6 for: (a) `Graph.access` (`footprint.ts` lines 433–452), which stays in `'value'` and conservatively treats `Region` and `Order` as meeting any string segment via exhaustive `Dynamic.$match`; and (b) `guardExplainRedact.ts` (`astBelow` line 176), which already treats any non-string `Segment` as `elementAst(ast)` and remains sound for `Region` and `Order`.

---

## Summary of Checks Verified Sound

- **Region soundness contract (Row 202 A):** `safeConjunct` on remaining conjuncts, `if(R, x, false)` short-circuiting, excluding `every` and read-`patch`, and rejecting `bool.or` / `bool.not` / mixed `If` / `Match` / `Opaque` satisfy containment and non-interference (once H1's `ownerOf`/`unknownFold` guard is added).
- **Dropping `[...place, EVERY, keyField]` on keyed lists:** Verified sound against `footprintWalk.ts` line 340 and `footprint.ts` lines 218–226 (`setAt` emits `Dynamic.At`, which meets `Key`, `Region`, `Membership`, and `Order`).
- **Two-region conjunction `and(R₁', R₂')`:** Verified sound under Kleene 3-valued `bool.and` + `FactSource.decide`'s strict `False` contract (never `null`, never `Refusal`), once H6's slice-collision and schema-AST issues are fixed.
- **`KeepWhile` `not(R[key := v]) === true`:** Verified sound against `ops/bool.ts` (`notOp` has `nulls: 'strict'` and returns `Refusal` on non-booleans, so only plain `R[key := v] === false` yields `true`), once H5's `step.before` validation is added.
- **Zero-cast `Plan.KeepWhile<A>` typing (Row 202 E):** Verified clean against `changeShape.ts` lines 105–139 and `change.ts` lines 213–236.

---

## Confirming Review (2026-12-14)

**Verdict:** **Approve (0H, 0M)**

Every finding from the initial review has been cleanly resolved in the revised `docs/design/metakit-region-DESIGN.md` with no new regressions:

- **H1:** `regionOf` rejects `Node.ownerOf(rows.fold)` and `Node.unknownFold(rows)` (§2.3); `orderIndependent(rows)` is now an explicit value-level helper in `keyedRegion.ts` importing only `'value'` modules (`ops/kind.ts`, `ops/integerTerm.ts`) and covering `any`, `every`, `count`, `the`, `countDistinct`, `min`, `max`, and safe integer `sum` (§2.4).
- **H2:** `decideFalse` (§4.1) replaces `judgeNode` with `settleNode` (strict `value === false`, no facts) and `specializeNode` (strict `Lit(false)` + `Receipt`, with facts); `null`, `undefined`, and `Node.Refusal` never skip. Mutation (7) added in Phase 4.
- **H3:** `readsAt` uses per-`Root` `WeakMap`s and threads `root` into `walk`/`walkRows`; `ofState` preserves `termRoot` unchanged (§2.1).
- **H4:** Root normalization (§4.1) prefixes `'state'`-rooted terms only when either side has `termRoot === 'env'` or `options?.facts` carries a `'state'` slice assumption, preserving `Abstract.facts(State)`.
- **H5:** `Change.next` (§4.2) validates `isPlainObject(step.before)` and required root slices via `Object.hasOwn` before evaluating `KeepCondition.Region` guards, falling through to `otherwise` when missing. Test and mutation (6) added in Phase 4.
- **H6:** `FactSource.withSlice` (§4.1) checks for prefix collisions (returning `undefined`), `footprintApart.ts` allocates collision-free slice names, and `keyStructSchema` is built from `Region.keyAsts` projected from the list's `elementAst`.
- **M1–M5:** `keep`-narrowing same-level composition, `ordered` propagation, and key-field reads for `measuresList` (§2.5); `regionGuard` stage placement, `field` checks, `Option.none()` handling, merged receipts, and `Order({ key })` support (§4.2); `declared !== undefined`, `move` key-spec verification, and `k_new` derivation rules in `footprintWrites.ts` (§3.1); Rule 17 split (`footprintWrites.ts` + `keyedRegion.ts`, §7); Rule 26 roles corrected (`graph.ts` and `ops/factSource.ts` as `'reader'`, §7).
- **L1–L4:** `Unchanged.Permutation` interaction documented (§6, Phase 3); foreign calls rejected in `readsOnlyKey` and binder alpha-normalization specified for `regionCanonicalKey` (§2.3); name-based `parts` lookup and `Path` projection specified in `substituteRegionKey` (§4.1); `Graph.access` and `guardExplainRedact.ts` documented in §6.

*Implementation note (non-blocking):* During Phase 1, keep `footprintWalk.ts` (currently 19,226 bytes) strictly under the 20,000-character Rule 17 ceiling (move `keyFieldsOfAst`/`declaredKeyOfList` if needed), and in `decideFalse` use an existing closed `Verdict.ProofEvidence` tag from `verdict.ts` (e.g. from `res.receipt.applied` or `'zone'`/`'concrete'`). Ready to implement.
