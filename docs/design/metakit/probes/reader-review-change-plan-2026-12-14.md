# Answering-Reader Soundness Review: `Change.plan` and `Change.next`

- **Date:** 2026-12-14
- **Scope:** `packages/metakit/src/change.ts`, `changePlan.ts`, `changeRules.ts`, `changeShape.ts`, `changeLinear.ts`, `changeRows.ts`, `changeShift.ts`, `changeStep.ts`, `footprintApart.ts`, `keyedRegion.ts`, `footprintWrites.ts`, `footprintWalk.ts`, `abstract/factSource.ts` (`withSlice`)
- **Contract checked:** Rule 1 & Rule 24 — for every committed step of `Transition.step`, `Change.next(plan, step)` must produce the exact same value, `null`, or refusal (including refusal `reason` and `detail`) as fresh `Expr.evalResult(derived, step.after)`.

## Verdict

**1 High, 0 Medium, 1 Low.**

| # | Severity | Summary | File:Line |
|---|----------|---------|-----------|
| 1 | **High** | `footprintWalk` drops order-dependence for inner `keep`/`patch` folds (`returnsRows = false` and `emitNarrowedCount` forcing `ordered: false`), causing `Change.plan` to emit `Plan.Keep(Unchanged.Footprints)` under `Transition.move` (`Dynamic.Order`) when `keep.where` (or `patch.where`/`patch.set`) can refuse. Reordering changes which refusal `Expr.evalResult` returns while `Change.next` keeps the stale refusal. | `packages/metakit/src/footprintWalk.ts:134-138`, `193-201`, `297`, `320-326` |
| 2 | **Low** | `regionGuard` records only the first list prefix (`list ??= prefix`) in `KeepCondition.Region({ list, writeKeys })` when a transition writes to multiple lists, while `when` and `writeKeys` span all of them. `when` itself is sound; only the evidence metadata `list` is incomplete. | `packages/metakit/src/footprintApart.ts:526` |

---

## Findings

### Finding 1 (High): Inner `keep`/`patch` with refusable predicate/set drops `Dynamic.Order` and `Region.ordered`, yielding unsound `Plan.Keep` under `Transition.move`

#### Locations
- `packages/metakit/src/footprintWalk.ts:193-201`: `listProvenance` walks inner `keep` / `patch` with `returnsRows = false`.
- `packages/metakit/src/footprintWalk.ts:297`: `const ownOrdered = returnsRows && !orderIndependent(rows)` — always `false` when `returnsRows === false`.
- `packages/metakit/src/footprintWalk.ts:320-326`: `Dynamic.Order({})` is only emitted when `ownOrdered && declared !== undefined && elements[i] === EVERY`.
- `packages/metakit/src/footprintWalk.ts:134-138`: `emitNarrowedCount` unconditionally overwrites `ordered: false` (`Dynamic.Region({ ...narrowed, ordered: false })`).
- `packages/metakit/src/footprintApart.ts:313` & `356`: `apartDynamic(Order, Region)` returns `concreteTrue` when `!rReg.ordered`, and `apartPlace(Order, [EVERY, field])` returns `concreteTrue` when `rField === true`.

#### Mechanism
When a derived expression wraps `Arr.keep(list, where)` (or `Arr.patch`) inside `Arr.count`, `Arr.isEmpty`, or any `orderIndependent` fold (`Arr.sum` over safe integers, `Arr.any`, `Arr.every`, `Arr.min`, `Arr.max`, `Arr.the`, `Arr.countDistinct`):

1. **Un-narrowed `keep`/`patch`:** `listProvenance` calls `walkRows(inner, ..., returnsRows = false)`. Because `ownOrdered` is gated on `returnsRows`, `Dynamic.Order({})` is never emitted even when `inner.where` (or `inner.set` for `patch`) can refuse. The enclosing fold checks only its own `where`/`value` in `orderIndependent(rows)`. Under `Transition.move(list, key, to)` (`writes = [[...list, Dynamic.Order({ key })]]`), every read place is either `[...list, EVERY, field]` or `[...list, Dynamic.Membership()]`, both of which `apartPlace` / `apartDynamic` declare `concreteTrue` against `Dynamic.Order`. `Change.plan` emits `Plan.Keep(Unchanged.Footprints)`.
2. **Region-narrowed `keep`:** When `keep.where` extracts a `Dynamic.Region` via `Expr.when(r.id >= 10, { then: <refusable>, else: false })`, `walkRows` sets `ownOrdered = false` and `emitNarrowedCount` forces `ordered: false`. `apartDynamic(Order, Region(ordered: false))` returns `concreteTrue` even when `Transition.move` moves a row **inside** the region `id >= 10`. `Change.plan` emits `Plan.Keep(Unchanged.Footprints)` instead of `Plan.KeepWhile(Region)`.

Because `keepFold` scans elements in list order and returns the first refusal encountered, moving a row with a different refusal ahead of another refusing row changes the refusal `reason` and `detail` returned by `Expr.evalResult`, while `Change.next` returns the pre-step refusal.

#### Concrete Minimal Counterexamples (Verified Against `Expr.evalResult` + `Transition.step`)

```ts
const Row = Schema.Struct({
  id: Schema.Int,
  a: Schema.Int,
  b: Schema.Int,
  score: Schema.Int,
})
const State = Schema.Struct({ items: Arr.keyed(Row, each => each.id) })
const Input = Schema.Struct({ id: Schema.Int, to: Schema.Int })
const s = Path.forSchema(State)

const move = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.move(state.items, input.id, input.to)],
})

const stateBefore = Schema.decodeUnknownSync(State)({
  items: [
    { id: 10, a: 1, b: 0, score: 10 }, // division by zero
    { id: 20, a: 10, b: 2, score: Number.MAX_SAFE_INTEGER }, // unsafe-integer
  ],
})
const input = { id: 20, to: 0 }
```

All six derived expressions below receive **`Plan.Keep(Unchanged.Footprints)`** from `Change.plan(move, derived)` and diverge on `Transition.step(move, stateBefore, input)`:

1. `Arr.count(Arr.keep(s.items, r => Bool.and(Ord.gt(Num.div(r.a, r.b, { rounding: 'floor', onZero: 'refuse' }), 0), Ord.gt(Num.add(r.score, 1), 0))))`
2. `Arr.isEmpty(Arr.keep(s.items, ...))`
3. `Arr.sum(Arr.keep(s.items, ...), r => r.score)`
4. `Arr.any(Arr.keep(s.items, ...), r => Eq.is(r.id, 999))`
5. `Arr.count(Arr.keep(s.items, r => Expr.when(Ord.gte(r.id, 10), { then: Bool.and(Ord.gt(Num.div(r.a, r.b, { rounding: 'floor', onZero: 'refuse' }), 0), Ord.gt(Num.add(r.score, 1), 0)), else: false })))`
6. `Arr.sum(Arr.keep(s.items, r => Expr.when(Ord.gte(r.id, 10), { then: ..., else: false })), r => r.score)`

Observed output on all six:
- `Expr.evalResult(derived, stateBefore)`: `Failure(ill-typed @ num.div: division by zero)`
- `Expr.evalResult(derived, step.state)`: `Failure(unsafe-integer @ num.add: the result of 9007199254740991, 1 is past ±(2^53−1))`
- `Change.next(plan, { held, before, evaluate })`: `Failure(ill-typed @ num.div: division by zero)` (**diverges**)

#### Recommended Fix
In `packages/metakit/src/footprintWalk.ts`:
1. Add a helper `bodyMayRefuse(rows: Node.Rows): boolean`:
   - `true` if `Option.isSome(Node.ownerOf(rows.fold)) || Option.isSome(Node.unknownFold(rows))`
   - `true` if `Option.isSome(rows.where) && !cannotRefuse(rows.where.value)`
   - `true` if `rows.fold.id === 'patch' && rows.set.some(([, v]) => !cannotRefuse(v))`
2. At line 297, compute:
   ```ts
   const ownOrdered = (returnsRows && !orderIndependent(rows)) || (!returnsRows && bodyMayRefuse(rows))
   ```
   This emits `Dynamic.Order({})` for un-narrowed refusable `keep`/`patch` (Probes 1–4 -> `Evaluate`), and sets `ordered: true` on `Region`-narrowed refusable `keep` (Probes 5–6 -> `KeepWhile(Region)` guarding `!(input.id >= 10)`).
3. At line 135 (`emitNarrowedCount`), preserve `narrowed.ordered` instead of unconditionally setting `ordered: false`:
   ```ts
   const reg = narrowed.ordered ? narrowed : Dynamic.Region({ ...narrowed, ordered: false })
   ```
   Non-refusable `Arr.count(Arr.keep(L, R))` continues to emit `ordered: false` and remains `Plan.Keep` under `Transition.move`.

---

### Finding 2 (Low): `KeepCondition.Region.list` only records the first list prefix in multi-list transitions

#### Location
- `packages/metakit/src/footprintApart.ts:526`: `list ??= prefix`

#### Detail
If a single transition writes dynamically to two different keyed lists (e.g. `listA[input.k1]` and `listB[input.k2]`) and the derived expression reads regions on both `listA` and `listB`, `regionGuard` conjoins guard terms for both lists into `when` (so `Change.next` is sound), but `KeepCondition.Region({ list, writeKeys })` records only the first list's path in `list` while `writeKeys` contains keys from both lists.

#### Recommended Fix
Either reject multi-list `regionGuard` (return `Option.none()` if `list !== undefined && text(list) !== text(prefix)`), or record per-list entries in `KeepCondition.Region` if multi-list region guards are intended.

---

## Areas Checked with No Soundness Bugs Found

- **W12 Item 57 (`Dynamic.Region`, `Dynamic.Order`, `regionGuard`, `KeepWhile`, `Change.next` `hasRequiredSlices`, `FactSource.withSlice`):**
  - `Change.next` (`change.ts:211-260`): `hasRequiredSlices` checks `Object.hasOwn(before, root) && before[root] !== undefined` for all unbound non-`held` paths, preventing missing/undefined slices from turning `not(is(null, k))` into `true`. Verified with `before: undefined`, `before: {}`, and `before: { input: undefined }`.
  - `regionGuard` (`footprintApart.ts:443-545`): `not(tested)` evaluates to `null` or `Refusal` when `tested` is `null` or `Refusal`, and `Change.next` checks `=== true`, safely falling through to `otherwise`.
  - `apartRegions` & `FactSource.withSlice` (`footprintApart.ts:214-276`, `abstract/factSource.ts:248-260`): `chooseSliceName` avoids collisions with existing assumptions; `withSlice` checks prefix collisions against `fields`, merges key field schemas, and preserves `assumptions` without leaking synthetic `__key` assumptions. `ext.narrow(t1, true).decide(t2)` returning `False` soundly proves `t1 === true && t2 === true` is unsatisfiable.
  - `extractRegion` (`keyedRegion.ts:231-260`): drops non-key conjuncts only when `safeConjunct` (`cannotRefuse && kindOf === 'boolean'`) holds, and handles `If(cond, then, false)` by recursing into `cond`.
  - `orderIndependent` (`keyedRegion.ts:276-318`): `sum` uses `BigInt` for safe integers (`ops/folds.ts:199-208`) and `isSafeValueTerm` ensures all summands are safe integers; `min`/`max` require `cannotRefuse && kindOf === 'number'` (ruling out `NaN`/`Infinity`); `countDistinct` requires `cannotRefuse` and known kind or `null`; `any`/`every`/`count`/`the` require `whereSafe`.
- **`Monotone` `threshold()` (`changeRules.ts:217-284`):**
  - Verified with `NullOr(Finite)` (`null` held falls through to `Evaluate`), `addOp`/`subOp`/`time.addDays`/`time.addMonths`, and `reaching.length === 1` + `unwritten(otherSide)`. IEEE 754 finite addition/subtraction is monotone; `proves(facts, gte/lte(amount, 0))` rules out `null`, `NaN`, and refusals.
- **`Update(Term)` (`changePlan.ts:307-317`, `changeShift.ts`, `change.ts:267-275`):**
  - Requires `integral(before)`, `exact(by)`, and `rangedBy([...subterms(before), ...subterms(after), ...subterms(by)])`. Because `before`, `by`, and `after` are all proven integers in `[-MAX_SAFE_INTEGER, MAX_SAFE_INTEGER]` (ruling out `null`, `NaN`, `±Infinity`, and overflow), `step.held + amount` is exact in IEEE 754 with no rounding or `-0` divergence (`evalNode` normalizes `-0` to `0`). Unbounded `Schema.Int` properly falls back to `Evaluate`.
- **`Update(Rows)` (`changePlan.ts:281-304`, `changeRules.ts:145-210`):**
  - `keptSource` requires `integral` value for `sum`, `rowWise` requires every reaching write to derive from the same list, and `rowTerms.some(term => !unwritten(term))` rejects folds whose row body reads written state outside the row.
- **`Unchanged.Linear` & `Unchanged.Rows` (`changePlan.ts:170-197`, `changeLinear.ts`, `changeRows.ts`):**
  - `substituted` rejects bare `Path` reads and overlapping write targets; `Linear` requires `integral` and `rangedBy` on all subterms; `keptByKeys` requires `wholeNumber` on row fields, `holds` conjuncts for every key, pairwise inequality, `exact` on every rewritten term, and `ranged` on external reads.
- **`Unchanged.Permutation` (`changePlan.ts:94-111`, `changeRules.ts:115-136`):**
  - Requires `reorders` (`arr.move` of target) and every read of target to be `isMembership` (length/emptiness only).
- **`Unknown` handling (`changePlan.ts:319-334`, `footprintApart.ts:396-412`):**
  - `apartFor` never treats `Unknown` as `True`; `byDecider` treats `Unknown` as `None` and falls through to `Evaluate(Undecided)`.
