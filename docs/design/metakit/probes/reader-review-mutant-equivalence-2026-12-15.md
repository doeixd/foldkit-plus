# Answering-Reader Soundness Review: W12 Item 65 Equivalence Prover

**Date:** 2026-12-15  
**Subject:** [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts) and [`mutantEquivalenceGoals.ts`](../../../../packages/metakit/src/mutantEquivalenceGoals.ts) (`proveExprEquivalent`, `proveTransitionEquivalent`) against `Expr.evalResult` ([`exprRead.ts`](../../../../packages/metakit/src/exprRead.ts#L40-L47)) and `Transition.step` ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L136-L285)), per [W12 item 65](../workstreams/W12/item-65.md)'s *Reviewed* clause ("a reader review of the equivalence answer (rule 24: an 'equivalent' is a `True`)").  
**Verdict:** **Request Changes — 4 High, 4 Medium findings** (every High finding is a live-reproduced Rule 24 false `Verdict.True` / `Equivalent` verdict).

---

## High Findings (Live-Reproduced False `Verdict.True` / `Equivalent`)

### H1. Lone-surrogate text collapse in Z3 produces false `Equivalent` in `proveExprEquivalent` and `proveTransitionEquivalent` (writes and emits)

- **Where:**
  - [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L53-L58) (`exactEq`), [`L129`](../../../../packages/metakit/src/mutantEquivalence.ts#L129), [`L265`](../../../../packages/metakit/src/mutantEquivalence.ts#L265), [`L365`](../../../../packages/metakit/src/mutantEquivalence.ts#L365)
  - [`prove/lowerContext.ts`](../../../../packages/metakit/src/prove/lowerContext.ts#L33-L34) (`codeOf` normalizes via `Node.wellFormed(raw)`)
- **Cause:** Z3 maps every string literal through `Node.wellFormed(raw)` (replacing lone UTF-16 surrogates such as `'\uD800'` with `'\uFFFD'`), matching `eq.is`'s `Node.textIdentity` comparison. However, `Expr.evalResult` and `Transition.step` return the **raw** string value (`'\uD800'` ≠ `'\uFFFD'`). Consequently, `exactEq(e1, e2)` (built on `eq.is`) proves `Unsat` → `Verdict.True` for expressions, writes, and emits that evaluate to distinct strings.
- **Concrete minimal reproductions (live-verified):**
  1. **`proveExprEquivalent`:**
     - `schema = Schema.Struct({ x: Schema.Int })`, `original = Expr.lit('\uD800')`, `mutant = Expr.lit('\uFFFD')`.
     - `proveExprEquivalent` returns **`Verdict.True`**.
     - `Expr.evalResult(original, { x: 0 })` → `Result.succeed('\ud800')`; `Expr.evalResult(mutant, { x: 0 })` → `Result.succeed('\ufffd')` (`sameAnswer` is `false`).
  2. **`proveTransitionEquivalent` (state write):**
     - `stateSchema = Schema.Struct({ s: Schema.String })`; `t1` writes `state.s := '\uD800'`; `t2` writes `state.s := '\uFFFD'`.
     - `proveTransitionEquivalent` returns **`Verdict.True`**.
     - `Transition.step(t1, { s: '' }, {})` → `{ s: '\ud800' }`; `Transition.step(t2, { s: '' }, {})` → `{ s: '\ufffd' }`.
  3. **`proveTransitionEquivalent` (emit field):**
     - `stateSchema = Schema.Struct({ n: Schema.Int })`; `t1` emits `('E', { s: '\uD800' })`; `t2` emits `('E', { s: '\uFFFD' })`.
     - `proveTransitionEquivalent` returns **`Verdict.True`**.
     - `Transition.step` emits `[{ _tag: 'E', s: '\ud800' }]` vs `[{ _tag: 'E', s: '\ufffd' }]`.
- **Recommended fix:** Before calling `refute` with `exactEq`, scan the terms being compared for any string literal containing a lone surrogate (`!s.isWellFormed()`) or `U+FFFD` (`s.includes('\uFFFD')`), mirroring [`prove/fits.ts`](../../../../packages/metakit/src/prove/fits.ts#L384-L394), and decline to `Verdict.Unknown` whenever two non-identical terms (`Node.key(a) !== Node.key(b)`) may produce distinct UTF-16 code units that `Node.wellFormed` collapses.

---

### H2. `Sets.of` deduplication is omitted from `w1`/`w2`, producing false `Equivalent` in `ensures` and `Why.Invalid.origin`

- **Where:**
  - [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L241-L242) (`w1`/`w2` construction omits `deduplicates`), [`L390-L394`](../../../../packages/metakit/src/mutantEquivalence.ts#L390-L394) (`ensures` substitution)
  - [`mutantEquivalenceGoals.ts`](../../../../packages/metakit/src/mutantEquivalenceGoals.ts#L127-L129) (`stateRules` after `afterWrites`)
  - Compare [`prove/transition.ts`](../../../../packages/metakit/src/prove/transition.ts#L406-L415), which sets `deduplicates: true` via `isDistinctSetExpr`.
- **Cause:** `mutantEquivalence.ts` builds `w1` and `w2` without `deduplicates: isSetPath(...) && !isDistinctSetExpr(...)`. When a transition writes a non-distinct array expression (e.g. `Expr.lit([1, 1])`) to a `Sets.of` field, `afterWrites` substitutes the raw array into `ensures` and `stateRules`. Z3 evaluates `Arr.count(Lit([1, 1]))` as `2`, whereas `Transition.step`'s `holdWrite` deduplicates `[1, 1]` into `new Set([1])` of count `1`.
- **Concrete minimal reproductions (live-verified):**
  1. **Divergent `ensures`:**
     - `S = Schema.Struct({ tags: Sets.of(Schema.Int) })`
     - `t1`: `when: true`, writes `tags := Expr.lit([1, 1])`, `ensures: Eq.is(Arr.count(next.tags), 2)`
     - `t2`: `when: true`, writes `tags := Expr.lit([1, 1])`, `ensures: Expr.lit(true)`
     - `proveTransitionEquivalent(S, t1, t2)` returns **`Verdict.True`**.
     - On `{ tags: new Set() }`, `next.tags` is `Set(1) { 1 }`, so `t1.ensures` evaluates to **`false`** while `t2.ensures` evaluates to **`true`**.
  2. **Divergent `Why.Invalid.origin` on `drop-write`:**
     - `S = Schema.Struct({ tags: Sets.of(Schema.Int), x: Schema.Int }).pipe(Expr.refine(s => Ord.gte(Arr.count(s.tags), 2), { id: 'minTwoTags' }))`
     - `t1`: writes `[x := state.x, tags := Expr.lit([1, 1])]`
     - `t2`: writes `[tags := Expr.lit([1, 1])]` (`drop-write` of `x`)
     - `proveTransitionEquivalent(S, t1, t2)` returns **`Verdict.True`** (Z3 proves `2 >= 2` for `stateRules`).
     - On `{ tags: new Set([1, 2]), x: 0 }`, `t1` refuses with `Why.Invalid({ origin: Origin.Write(['x']), at: [] })` while `t2` refuses with `Why.Invalid({ origin: Origin.Write(['tags']), at: [] })`.
- **Recommended fix:** Construct `w1` and `w2` with `deduplicates: isSetPath(['state', ...w.target]) && !isDistinctSetExpr(w.value.node, isSetPath)` (using `isDistinctSetExpr` from [`abstract/readers.ts`](../../../../packages/metakit/src/abstract/readers.ts#L10)), matching [`prove/transition.ts`](../../../../packages/metakit/src/prove/transition.ts#L406-L415).

---

### H3. `proveTransitionEquivalent` ignores mismatches in `inputSchema`, `suppliedSchema`, and `carried` owners

- **Where:**
  - [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L163-L166) (reads only `t1.inputSchema` and `t1.suppliedSchema`), [`L269-L303`](../../../../packages/metakit/src/mutantEquivalence.ts#L269-L303) (skips `carried` entirely when `writesDiffer === false`).
- **Cause:** `proveTransitionEquivalent` quantifies only over `t1`'s `inputSchema` and `suppliedSchema`, and never checks that `t2` enforces the same `inputSchema`, `suppliedSchema`, or `carried` owner Schemas as `t1`. Two transitions with the same TypeScript types but different runtime Schemas/refinements are proved `Equivalent` even though one refuses at `Input`, `Supplied`, or `Written` while the other succeeds.
- **Concrete minimal reproductions (live-verified):**
  1. **Differing `inputSchema` (both directions):**
     - `S = Schema.Struct({ n: Schema.Int })`; `t1` has `input: { d: Schema.Int.check(Schema.isGreaterThan(0)) }`, `t2` has `input: { d: Schema.Int }`; both write `state.n := input.d`.
     - `proveTransitionEquivalent(S, t1, t2)` and `proveTransitionEquivalent(S, t2, t1)` BOTH return **`Verdict.True`**.
     - On `({ n: 0 }, { d: -1 })`, one refuses with `Why.Input()` and the other succeeds with `{ n: -1 }`.
  2. **Differing `suppliedSchema`:**
     - `t1` has `supplied: { now: Schema.Int.check(Schema.isGreaterThan(0)) }`, `t2` has `supplied: { now: Schema.Int }`; both write `state.n := supplied.now`.
     - `proveTransitionEquivalent(S, t1, t2)` returns **`Verdict.True`**.
     - On `({ n: 0 }, {}, { now: -1 })`, `t1` refuses with `Why.Supplied()` and `t2` succeeds with `{ n: -1 }`.
  3. **Differing `carried` owner (`writesDiffer === false`):**
     - `LooseParent = Schema.Struct({ child: Schema.Struct({ x: Schema.Int }) })`; `t1` is lifted from `ChildStrict ({ x: Int > 0 })`, `t2` is lifted from `ChildLoose ({ x: Int })`; both write `child.x := input.n`.
     - `proveTransitionEquivalent(LooseParent, t1, t2)` returns **`Verdict.True`**.
     - On `({ child: { x: 1 } }, { n: -5 })`, `t1` refuses with `Why.Invalid({ origin: Write(['child', 'x']), at: ['child', 'x'] })` while `t2` succeeds with `{ child: { x: -5 } }`.
- **Recommended fix:** At entry to `proveTransitionEquivalent`, require `t1` and `t2` to share identical `inputSchema` ASTs, `suppliedSchema` ASTs, `keeps`/`accepts` presence, and `carried` owner lists (same length, `at` paths, and `schema.ast`), declining to `Verdict.Unknown` on any mismatch.

---

### H4. `writeSafetyGoals` and `checkTransitionGaps` miss unread `Schema.filter` checks on `carried` owners, producing false `Equivalent` with differing `Why.Invalid.origin`

- **Where:**
  - [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L293-L302) (`checkTransitionGaps` is only run on `stateSchema`, never on `carried` owners)
  - [`mutantEquivalenceGoals.ts`](../../../../packages/metakit/src/mutantEquivalenceGoals.ts#L124-L129) (reads only `Expr.refinementsOf(owner.schema)`, silently skipping unread `Schema.filter` checks and carried-owner field `fits`)
- **Cause:** When `writesDiffer === true`, `checkTransitionGaps(stateSchema, t1/t2)` only inspects `Expr.rulesOfExact(stateSchema)`. Any unread `Schema.makeFilter` or tighter field Schema on a `carried` owner (e.g. a lifted child transition) produces zero gaps and zero `writeSafetyGoals`, so Z3 proves `Unsat` (`Verdict.True`) even when both transitions refuse in `Written` with different `Why.Invalid.origin` values.
- **Concrete minimal reproduction (live-verified):**
  - `Child = Schema.Struct({ a: Schema.Int, b: Schema.Int }).check(Schema.makeFilter(c => c.b % 2 === 0, { identifier: 'evenB' }))`
  - `LooseParent = Schema.Struct({ child: Schema.Struct({ a: Schema.Int, b: Schema.Int }) })`
  - `t1 = Transition.lift(Path.from(LooseParent).child, childT1)` writing `[a := state.a, b := input.n]`
  - `t2 = Transition.lift(Path.from(LooseParent).child, childT2)` writing `[b := input.n]` (`drop-write` of `a`)
  - `proveTransitionEquivalent(LooseParent, t1, t2)` returns **`Verdict.True`**.
  - On `({ child: { a: 0, b: 2 } }, { n: 3 })`:
    - `t1` refuses with `Why.Invalid({ origin: Origin.Write(['child', 'a']), at: [Field('child')] })`
    - `t2` refuses with `Why.Invalid({ origin: Origin.Write(['child', 'b']), at: [Field('child')] })`.
- **Recommended fix:** When `writesDiffer` is true, either check `Expr.rulesOfExact(owner.schema).unread.length > 0` (and run carried-owner `fits`) for every `owner` in `t1.carried` and `t2.carried`, or conservatively return `Verdict.Unknown` whenever `writesDiffer && (t1.carried.length > 0 || t2.carried.length > 0)`.

---

## Medium Findings

### M1. `g1.refused` and `g2.refused` from `checkTransitionGaps` are silently dropped

- **Where:** [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L293-L302) (compare [`prove/transition.ts`](../../../../packages/metakit/src/prove/transition.ts#L598), which adds `...refused.map(neverTaken)`).
- **Cause:** `checkTransitionGaps` returns `{ verdict, gaps, refused }`. When Tier 3 refutes a write outright (e.g. `Expr.when(state.flag, { then: Expr.lit(1), else: Expr.lit(1.5) })` written to a `Schema.Int` field), `gaps` is empty while `refused` is non-empty. `mutantEquivalence.ts` ignores `g1.refused` and `g2.refused`, allowing `proveTransitionEquivalent` to return `Verdict.True` on transitions that actually refuse in `Written` (live-verified with `a := state.a, b := when(flag, 1, 1.5)` vs `b := when(flag, 1, 1.5)`).
- **Recommended fix:** Include `...g1.refused.map(neverTaken)` and `...g2.refused.map(neverTaken)` in `stepGoals` whenever `writesDiffer` is true.

---

### M2. `writeSafetyGoals` silently omits `keysDistinct` for unbounded `Keyed` lists and non-`arr.append(path, path)` writes

- **Where:** [`mutantEquivalenceGoals.ts`](../../../../packages/metakit/src/mutantEquivalenceGoals.ts#L65-L106).
- **Cause:** The `keysDistinct` loop only emits goals when `list.positions !== undefined` AND `value` is `arr.append(Path(list), Path(row))`. For unbounded `Keyed` lists, `arr.with`, `Rows.patch`, or `arr.append(list, rec.make(...))`, it emits **zero goals** instead of throwing `unsupported(...)`. Today this is partially masked because `2a` (`defined`) fails to lower `arr.append`, but `arr.with` on bounded lists *does* lower ([`prove/lowerNode.ts`](../../../../packages/metakit/src/prove/lowerNode.ts#L118-L121)), and any future lowering of `arr.append` or `Rows.patch` would turn this into a live false `Equivalent`.
- **Recommended fix:** Whenever `Option.isSome(keyed)` on a write target and the write is neither an identity `Path` of the same keyed list, nor a `Lit` checked by `listFits`, nor a bounded `arr.append(list, row)` whose `keysDistinct` goals were emitted, `throw unsupported(...)`.

---

### M3. `proveExprEquivalent`'s `Node.key` shortcut collapses nested `-0` vs `+0` in array/object literals

- **Where:** [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L122-L124) and [`nodeKey.ts`](../../../../packages/metakit/src/nodeKey.ts#L54).
- **Cause:** `Front.standard` ([`passes/normalize.ts`](../../../../packages/metakit/src/passes/normalize.ts#L4-L6)) intentionally leaves nested `-0` inside array/object literals untouched because `evalNode` returns them as-is. However, `Node.key` normalizes `-0` to `0` recursively inside `litKey`.
- **Concrete minimal reproduction (live-verified):**
  - `e1 = Expr.lit([-0])`, `e2 = Expr.lit([0])`.
  - `proveExprEquivalent(S, e1, e2)` returns **`Verdict.True`** (`Proved('zone')`).
  - `Expr.evalResult(e1, env)` returns `[-0]`; `Expr.evalResult(e2, env)` returns `[0]` (`Object.is(r1[0], r2[0]) === false`).
- **Recommended fix:** Before taking the `Node.key(e1) === Node.key(e2)` shortcut in `proveExprEquivalent`, ensure any nested `-0` in `Lit` nodes is not conflated with `+0` (or check strict literal identity on `Lit` arrays/objects).

---

### M4. `drop-write` on `Schema.Finite` turns `-0` into `+0` (`Object.is` divergence)

- **Where:** [`mutantEquivalence.ts`](../../../../packages/metakit/src/mutantEquivalence.ts#L275-L284).
- **Cause:** `Schema.Finite` admits `-0`. Reading `state.x` normalizes `-0` to `+0` ([`ops/eval.ts`](../../../../packages/metakit/src/ops/eval.ts#L18)), so `Transition.set(state.x, state.x)` on `{ x: -0 }` returns `{ x: +0 }`, while dropping the write (`[]`) returns `{ x: -0 }`.
- **Concrete minimal reproduction (live-verified):**
  - `S = Schema.Struct({ x: Schema.Finite })`; `t1` writes `x := state.x`; `t2` writes `[]`.
  - `proveTransitionEquivalent(S, t1, t2)` returns **`Verdict.True`**.
  - On `{ x: -0 }`, `r1.state.x` is `+0` and `r2.state.x` is `-0` (`Object.is` is `false`, though `sameAnswer(0, -0)` is `true`).
- **Recommended fix:** Either document explicitly that transition equivalence identifies `+0` and `-0` (matching `sameAnswer` and `Eq.is`), or decline `drop-write` on `sort === 'real'` fields if `Object.is` state identity is required.

---

## Verified-Sound Areas (Probed & Confirmed Safe)

The following adversarial probes were run live and confirmed **not** to produce false `Verdict.True`:

| Area | Probe | Result |
|---|---|---|
| `Why.Guard({ answer: false })` vs `Why.Guard({ answer: null })` | `state.x` vs `Opt.getOrElse(state.x, false)` on `NullOr(Boolean)` | `False` at `fidelity: 'full'`, `True` at `fidelity: 'state-only'` |
| `Why.GuardRefused` vs `Why.Guard` | `Ord.gt(Num.rem(1, state.x), 0)` vs guarded `x !== 0 && ...` | `Unknown` at both `full` and `state-only` |
| `NaN` (scalar, nested struct, array) | `Eq.is(x, x)` / `Eq.is(box, box)` / `Eq.is(xs, xs)` vs `true` | `Unknown` (blocked by `nanReads` / NUL screen) |
| `+Infinity` | `Eq.is(x, x)` vs `true` on `Number.check(isGreaterThanOrEqualTo(0))` | `True` (genuinely agrees on `+Infinity`) |
| `Sets.of` union order | `Sets.union(a, b)` vs `Sets.union(b, a)` | `True` (`Sets.of` canonicalizes iteration order) |
| `Schema.Class` / `Schema.Redacted` | `drop-write` on `Box` and `Redacted(String)` | `Unknown` |
| `Schema.optionalKey(Schema.Int)` | `drop-write` of `x := state.x` on `{}` and `{ x: 1 }` | `True` (`putAt` preserves absent keys) |
| `Opaque` terms | `Expr.opaque('a', () => 1)` vs `Expr.opaque('b', () => 2)` | `Unknown` |
| Duplicate / overlapping write targets | `[u._tag, u._tag]` and `[p, p.x]` | Rejected at `Transition.make` definition time |
