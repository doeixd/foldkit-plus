# Reader review: `Abstract.checkInvariant` and `Abstract.checkGoal`

Independent, adversarial answering-reader soundness review of `Abstract.checkInvariant` and `Abstract.checkGoal` (`packages/metakit/docs/inventory.md` row 979, Lane 3 of `docs/design/metakit-PLAN.md`) against `Expr.evalResult` and `Transition.step` (Rules 1, 2, 3, 24).

- **Date:** 2026-12-15
- **Commit:** `0d2ef1e90`
- **Files reviewed:** `packages/metakit/src/abstract.ts`, `abstract/check.ts`, `abstract/state.ts`, `abstract/entail.ts`, `abstract/facts.ts`, `abstract/fields.ts`, `abstract/stepCheck.ts`, `abstract/afterWrites.ts`, `abstract/values.ts`, `abstract/normalize.ts`, `abstract/ops.ts`, `abstract/opsDecide.ts`, `abstract/opsRows.ts`, `abstract/opsTypes.ts`, `abstract/rowOf.ts`, `abstract/interval.ts`, `abstract/zone.ts`, `abstract/matches.ts`, `abstract/lists.ts`, `abstract/mulScaled.ts`, `abstract/support.ts`, `abstract/readers.ts`, plus kernel inputs `schemaChecks.ts`, `exprRules.ts`, `absence.ts`, `ops/foreignCall.ts`.
- **Verdict:** **4 High**, **1 Medium**, **0 Low** (all reproduced directly against `Expr.evalResult` and `Transition.step`).

---

## High findings

### H1. Upper-only numeric bounds (`isLessThan` / `isLessThanOrEqualTo`) on non-finite `Schema.Number` admit `NaN`, yet `checkInvariant` and `checkGoal` answer `True`/`False` where evaluation refuses `non-finite`

Effect's `Order.Number` orders `NaN` below every number, so `Schema.Number.check(Schema.isLessThanOrEqualTo(10))` and `Schema.Number.check(Schema.isLessThan(10))` admit `NaN` (`Schema.is(S)({ x: NaN }) === true`). MetaKit's ordering and equality operators refuse `NaN` with `Refusal('non-finite')`. Both `Abstract.checkInvariant` and `Abstract.checkGoal` return `True` or `False` on goals that refuse on `{ x: NaN }`.

- **Exact locations:**
  1. `packages/metakit/src/schemaChecks.ts:68-83` (`compileNumeric`): lowers `isLessThan` (`<`) and `isLessThanOrEqualTo` (`<=`) on non-finite `Schema.Number` to `ord.lt` / `ord.lte` without checking `isFiniteNumber`. Assuming those rules (`abstract/check.ts:53`, `abstract/stepCheck.ts:163`) calls `markOperands` (`abstract/facts.ts:62`), marking the field valued and non-`NaN`.
  2. `packages/metakit/src/abstract/values.ts:172-175` (`notNaN` on `Path`): returns `true` whenever `Number.isFinite(iv.lo) || Number.isFinite(iv.hi)`. Because `abstract/fields.ts:134-142` populates `Zone` with `[-Infinity, 10]`, a finite upper bound alone makes `notNaN` return `true` even without the lowered rule.
- **Minimal counterexamples (reproduced):**
  ```ts
  const S = Schema.Struct({ x: Schema.Number.check(Schema.isLessThanOrEqualTo(10)) })
  const $ = Path.of(S)
  // Schema.is(S)({ x: NaN }) === true
  ```
  - `Abstract.checkInvariant(S, Ord.lte($.x, 10))` → `True`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite: NaN has no order and no equal)`
  - `Abstract.checkInvariant(S, Ord.gt($.x, 20))` → `False`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite)`
  - `Abstract.checkInvariant(S, Eq.is($.x, $.x))` → `True`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite)`
  - `Abstract.checkInvariant(S, Bool.not(Eq.is($.x, $.x)))` → `False`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite)`
  - `Abstract.checkInvariant(S, Bool.or(true, Ord.lt($.x, 11)))` → `True`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite)`
  - `Abstract.checkInvariant(S, Bool.and(false, Eq.is($.x, 11)))` → `False`, `Expr.evalResult(..., { x: NaN })` → `Refusal(non-finite)`
  - Same for `Schema.isLessThan(10)` with `Ord.lt($.x, 10)` → `True` vs `Refusal(non-finite)`.
  - `Abstract.checkGoal(S, identityTransition, { goal: Ord.lte(next.x, 10) })` → `True`, while `Transition.step(tr, { x: NaN }, undefined)` succeeds and `Expr.evalResult` → `Refusal(non-finite)`.
- **Recommended fix:** Fix both sites:
  1. In `packages/metakit/src/schemaChecks.ts:68-83`, refuse lowering `Bound` with `comparison === '<' || comparison === '<='` when the number AST is not finite (unless a lower bound or `isFinite`/`isInt` check is also present on `ast`), matching how `textTest` (`schemaChecks.ts:94-100`) refuses `str.*` on plain `Schema.String`.
  2. In `packages/metakit/src/abstract/values.ts:172-175`, check `Number.isFinite(iv.lo)` rather than `Number.isFinite(iv.lo) || Number.isFinite(iv.hi)` (only a finite lower bound excludes `NaN`).

---

### H2. `monotoneForeignTerm` (`abstract/rowOf.ts`) assumes interior points never refuse, return `null`, or violate `returns` Schema checks

When a foreign operation declares `claims: { monotone: [...] }` and `rewritePolicy` applies `'monotone'`, `monotoneForeignTerm` (`abstract/rowOf.ts:138-178`) evaluates the implementation at the interval corners (`evaluateCorners`, lines 95-136) and uses that to answer both `forward` and `unrefused` (lines 161-174). Because `unrefused` returns `true` whenever the corners return finite numbers and the argument/result Schemas are convex numeric shapes:

1. **Missing `total` gate:** `rowOf.ts` never checks `RewritePolicy.applies(reader.rewritePolicy, op, 'total', foreign)`. A partial monotone operation (no `total` claim) that throws or refuses at an interior point `x` in `(lo, hi)` is treated as `unrefused` and `hasValue === true`.
2. **Interior `null` return:** Even with `total: true`, `Operation.implement` (`operationImplementations.ts:214`) and `applyForeign` (`ops/foreignCall.ts:141`) allow any foreign implementation to return `null` (which bypasses `op.checkResult` on line 153). `monotoneForeignTerm` has no `valued` hook, so `hasValue` returns `true` even when an interior input evaluates to `null`.
3. **Interior `returns` Schema refusal:** Even without throwing or returning `null`, a monotone function with `returns: Schema.Int` (e.g., `x => x / 2`) can pass `checkResult` at integer endpoints (`f(0) = 0`, `f(2) = 1`) while failing `checkResult` (`Refusal('ill-typed')`) at an interior integer (`f(1) = 0.5`).

- **Exact locations:**
  - `packages/metakit/src/abstract/rowOf.ts:161-174` (`unrefused`), `149-177` (missing `valued` guard), `194-204` (`abstractOf` only checks `'monotone'`, not `'total'`).
  - `packages/metakit/src/ops/foreignCall.ts:141` (`if (result === null || result === undefined) return null` before `op.checkResult`).
- **Minimal counterexamples (reproduced):**
  ```ts
  const S = Schema.Struct({ x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })) })
  const $ = Path.of(S)
  // For each op below: Abstract.checkInvariant(S, Ord.gte(op($.x), 0), { foreign, rewritePolicy: Expr.RewritePolicy.trusted })
  ```
  - **2a (no `total`, throws at `1`):** `claims: { monotone: ['up'] }`, `x => { if (x === 1) throw new Error('hole at 1'); return x }`
    - `checkInvariant` → `True`, `Expr.evalResult(..., { x: 1 })` → `Refusal(failed: test.monoThrow@1: hole at 1)`.
  - **2b (`monotone` + `total`, returns `null` at `1`):** `claims: { monotone: ['up'], total: true }`, `x => (x === 1 ? null : x)`
    - `checkInvariant` → `True`, `Expr.evalResult(..., { x: 1 })` → `Success(null)`.
  - **2c (`monotone`, non-int interior result with `returns: Schema.Int`):** `claims: { monotone: ['up'] }`, `x => x / 2`
    - `checkInvariant` → `True`, `Expr.evalResult(..., { x: 1 })` → `Refusal(ill-typed: test.monoHalf@1: the implementation gave 0.5, outside its result Schema (Expected an integer))`.
- **Recommended fix:**
  - In `packages/metakit/src/abstract/rowOf.ts:161-174`, only allow `unrefused` to return `true` when `iv.lo === iv.hi` (exact singleton evaluation at the one point) OR when `RewritePolicy.applies(reader.rewritePolicy, op, 'total', foreign)` holds (and note that `total` must also guarantee non-null, or `valued` must return `false` unless `iv.lo === iv.hi` or a non-null claim/check holds; otherwise `total` alone does not rule out `null` under `foreignCall.ts:141`).
  - For `forward`, interval bounding from corners remains sound for the *values when defined* (if `monotone` holds), so `forward` can still bound the interval while `valued` / `unrefused` stay conservative on non-singleton intervals.

---

### H3. `Abstract.checkGoal` substitutes unsorted distinct literal writes to `Sets.of` raw, ignoring canonical set ordering

When a transition writes a literal array of distinct primitives such as `[2, 1]` to a `Sets.of(...)` field, `Transition.step` canonicalizes the set into `compareCanonical` order (`[1, 2]` when read back via `readHeld`). However, `isDistinctSetExpr` (`abstract/afterWrites.ts:28-46`) only checks that the array elements are distinct, not that they are in canonical sorted order. As a result, `stepCheck.ts:119-125` sets `deduplicates = false` and `afterWrites` substitutes `next.tags` with the unsorted literal `[2, 1]`.

- **Exact locations:**
  - `packages/metakit/src/abstract/afterWrites.ts:33-46` (`isDistinctSetExpr` on `Lit`).
  - `packages/metakit/src/abstract/stepCheck.ts:119-125` (`deduplicates` flag).
- **Minimal counterexample (reproduced):**
  ```ts
  const S = Schema.Struct({ tags: Sets.of(Schema.Int) })
  const tr = Transition.make({
    state: S,
    input: Schema.Undefined,
    when: () => true,
    apply: ({ state }) => [Transition.set(state.tags, [2, 1])],
  })
  // Transition.step(tr, { tags: new Set([3]) }, undefined) succeeds; readHeld(next.tags) is [1, 2]
  ```
  - `goal = Eq.is(next.tags, [2, 1])`: `Abstract.checkGoal` → `True`, `Expr.evalResult` → `Success(false)`.
  - `goal = Bool.not(Eq.is(next.tags, [2, 1]))`: `Abstract.checkGoal` → `False`, `Expr.evalResult` → `Success(true)`.
- **Recommended fix:** In `packages/metakit/src/abstract/afterWrites.ts:33-46`, either require the literal array to be strictly ascending under `Node.compareCanonical` (and not a `Set`, or normalize `Lit` values to their canonical sorted array before substitution in `stepCheck.ts:116-126`). Marking unsorted literals as `deduplicates: true` (or canonicalizing them) closes both the `True` and `False` divergences.

---

### H4. `Schema.Unknown`, `Schema.Any`, and `Schema.Void` are treated as non-nullable

`absenceOf` (`absence.ts:44-45`) only checks `SchemaAST.isNull` and `SchemaAST.isUndefined` on flattened union members. It does not treat `SchemaAST.isUnknown`, `SchemaAST.isAny`, or `SchemaAST.isVoid` as admitting `null`/`undefined`. Consequently, `fields.ts:102` marks such fields `nullable: false` and `state.ts:131` seeds `nullFacts.set(key, false)`.

- **Exact locations:**
  - `packages/metakit/src/absence.ts:44-45` (`admitsNull`, `admitsUndefined`).
  - `packages/metakit/src/abstract/fields.ts:102` and `packages/metakit/src/abstract/state.ts:131`.
- **Minimal counterexamples (reproduced):**
  ```ts
  // For each of Schema.Unknown, Schema.Any, Schema.Void:
  const S = Schema.Struct({ x: Schema.Unknown })
  const $ = Path.of(S)
  // Schema.is(S)({ x: undefined }) === true
  ```
  - `Abstract.checkInvariant(S, Opt.isSome($.x))` → `True`, `Expr.evalResult(..., { x: undefined })` → `Success(false)`.
- **Recommended fix:** In `packages/metakit/src/absence.ts:44-45`, treat `SchemaAST.isUnknown` and `SchemaAST.isAny` as admitting both `null` and `undefined`, and `SchemaAST.isVoid` as admitting `undefined`.

---

## Medium findings

### M1. `rulesUnder` (`abstract/stepCheck.ts:48-63`) drops only `isProjectedRead` unread checks, leaving `state.dropped` empty for unread `Schema.makeFilter` and union checks

`rulesUnder` converts `unread.filter(Expr.isProjectedRead)` into `Opaque` nodes so `state.assume` records them in `state.dropped` and `unlessDropped` (`stepCheck.ts:70-78`) converts `Verdict.False` into `Unknown`. Non-`isProjectedRead` unread checks (such as `Schema.makeFilter(...)` or checks inside multi-branch unions) are silently ignored, leaving `state.dropped` empty.

- **Exact location:** `packages/metakit/src/abstract/stepCheck.ts:55`.
- **Minimal counterexample (reproduced):**
  ```ts
  const S = Schema.Struct({
    x: Schema.Int.check(Schema.isGreaterThan(5), Schema.makeFilter(n => n < 0)),
  })
  const $ = Path.of(S)
  // S admits 0 states
  Abstract.checkInvariant(S, Ord.lt($.x, 0)) // -> Verdict.False
  ```
  Under `check.ts:13` (`False` means there is an admitted environment where the goal does not hold) and `stepCheck.ts:66-68` (`unlessDropped`: "a refutation by a state that left out an assumption is `Unknown`: the counterexample may be one the dropped rule excludes"), this should be `Unknown` rather than `False`.
- **Recommended fix:** In `packages/metakit/src/abstract/stepCheck.ts:55`, drop all `unread` checks (or all unread checks that are not already represented in `fieldsOf`, i.e., excluding `isInt`/`isFinite`/`noNul` `Kind` checks) into `state.dropped`, not only `isProjectedRead`.

---

## Areas checked and found sound on HEAD (`0d2ef1e90`)

- **Built-in string checks on `Schema.String` with NUL:** Fixed on HEAD (`schemaChecks.ts:94-100` checks `isText`); `Schema.String` with `isStartingWith` etc. no longer marks fields NUL-free.
- **`Infinity` / `-Infinity` with lower-bounded `Schema.Number` (`isGreaterThanOrEqualTo(0)`):** `Ord.gte`, `Ord.lt`, `Eq.is` agree with `evalResult` on `Infinity`; `Num.add` / `Num.sub` stay `Unknown` (`inRange` fails `Interval.within(..., SAFE)`).
- **`-0` normalization:** `Lit(-0)`, `{ x: -0 }`, `Ord.lt(-0, 0)`, `Ord.lte(-0, 0)`, `Eq.is(-0, 0)` all agree with `evalResult`.
- **`Option` / `optionalKey` / `NullOr`:** `Opt.isNone`, `Opt.isSome`, `Bool.or(Opt.isNone(x), ...)`, `Expr.implies(Opt.isSome(x), ...)` all agree across `Option.none()`, `Option.some(v)`, omitted key, and present key.
- **Tagged unions:** Variant fields absent from `fieldsOf` are blocked by `portable` / `notNaN` / `operandsFit` before equality, ordering, or arithmetic can produce a wrong verdict.
- **`Arr.keep` / `Arr.count` with nested `Option` (`Schema.Option(Schema.Option(Schema.Boolean))`):** Protected because `Path` leaves `ast: Option.none()` on nested `Option`, so `lists.ts:refusesNothing` returns `false`.
- **`Time.overlaps`, `Zone` (`addUp` directed rounding), `Opaque` in `assume`/`goal`/`writes`, and `assume` with `null`/refusing assumptions:** All agreed with `Expr.evalResult` and `Transition.step` across targeted probes.
