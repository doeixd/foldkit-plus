# Answering-Reader Soundness Review: Core Abstract & Z3 Provers (`Abstract.checkTransition`, `Prove.transition`, `Prove.fn`, `Prove.machine`, `Prove.invariant`)

**Date:** 2026-12-15
**Scope (Rule 20 / Row 79):**
- `Abstract.checkTransition`, `Abstract.checkInvariant`, `Abstract.checkGoal` (`packages/metakit/src/abstract/{check,stepCheck,afterWrites,facts,fields,fits,fitsTypes,recordFits}.ts`)
- `Prove.transition`, `Prove.fn`, `Prove.machine`, `Prove.invariant` (`packages/metakit/src/prove.ts`, `packages/metakit/src/prove/{transition,fn,machine,facts,fits,fitsKinds,patchRows,shape,solve,witness,lower,lowerContext,lowerNode,lowerLists,lowerRows,lowerTerms,lowerOpsCore,lowerOpsNum,lowerOpsSets,text}.ts`)

All findings below were verified live against `Transition.step`, `Fn.runChecked`, `Machine.dispatch`, and `Expr.evalResult` using `tsx` against the current workspace source (no `src/` or `test/` files were modified).

---

## Summary Table

| ID | Severity | Affected Reader(s) | Failure Mode | Location |
|---|---|---|---|---|
| **H1** | **High** | `Abstract.checkTransition`, `Prove.transition` | `Verdict.True` on invalid transition (`Sets.of` deduplication missed under struct/record writes) | `abstract/afterWrites.ts:150-167`, `abstract/stepCheck.ts:159-169`, `prove/transition.ts:408-415` |
| **H2** | **High** | `Prove.transition` | `Verdict.True` on invalid `ensures` (`isDistinctSetExpr` assumes `arr.include`/`arr.exclude` always deduplicate, but `raw === null` returns `list` unchanged) | `abstract/afterWrites.ts:52-58` vs `ops/arrOps.ts:197` |
| **H3** | **High** | `Prove.invariant` (and `Prove.transition` / `Prove.fn` with `Related`) | `Verdict.True` on invalid `Relation.countDistinct` goal (`guaranteedNonNullValue` checks only leaf `node.ast`, ignoring nullable ancestors) | `prove/lowerRows.ts:10-15, 104-106` |
| **H4** | **High** | `Prove.invariant`, `Prove.fn` | `Verdict.True` on expressions that refuse `ill-typed` at runtime (`str.len`, `str.trim`, `str.lowerAscii`, `str.upperAscii`, `str.concat`, `arr.count`, `arr.isEmpty`, fallback `arr.has` omit operand type checks) | `prove/lowerOpsSets.ts:206-226, 270-285`; `prove/text.ts:165-186, 221-234` |
| **H5** | **High** | `Abstract.checkTransition` | `Verdict.False` (false refutation) on vacuously valid transition where another write always refuses (`num.div` by 0) | `abstract/stepCheck.ts:210, 651-667`; `abstract/facts.ts:132-147` |
| **M1** | **Medium** | `Prove.fn` | Completeness: `options.facts` (`Prove.assume` / `Prove.whole`) are not prefixed with `['params']`, causing Z3 lowering failure (`Unknown`) | `prove/fn.ts:81-84, 217` |
| **M2** | **Medium** | `Prove.fn` | Completeness: witness replay calls `Schema.decodeUnknownResult` (Encoded form) on Type-form `readModel` output, degrading `OptionFromNullOr` refutations to `Unknown(unreplayed)` | `prove/fn.ts:215, 219` |

---

## High-Severity Findings

### H1 — `afterWrites` misses `Sets.of` deduplication on projected struct/record writes (`Verdict.True` on invalid transition)

- **Readers:** `Abstract.checkTransition`, `Prove.transition`
- **Locations:**
  - `packages/metakit/src/abstract/afterWrites.ts:150-167` (`resolve`)
  - `packages/metakit/src/abstract/stepCheck.ts:159-169` (`stepState`)
  - `packages/metakit/src/prove/transition.ts:408-415` (`solveTransition`)
- **Cause:** `deduplicates` is computed solely on each write's top-level `target` (`isSetSchema(targetInfo.ast)`). When a transition writes a struct or union variant whole (e.g., via `Rec.make` or `Transition.replace`) that contains a nested `Sets.of` field (`state.box.tags`), `deduplicates` is unset on the write to `state.box`. When `afterWrites` resolves a post-state rule or `ensures` reading `state.box.tags`, it projects into `rec.make` (`project(...)`) and substitutes the raw non-deduplicated expression (e.g., `[1, 1]`) instead of returning `unfollowable`. At runtime, the hold plan deduplicates `[1, 1]` into `Set { 1 }` (count `1`).
- **Live-verified counterexample:**
  ```ts
  const Box = Schema.Struct({ tags: Sets.of(Schema.Int) })
  const State = Schema.Struct({ box: Box }).pipe(
    Expr.refine($ => Ord.gte(Arr.count($.box.tags), 2)),
  )
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.box, Rec.make(Box, { tags: [1, 1] as any })),
    ],
  })
  ```
  - `Abstract.checkTransition(State, tr)` → `Verdict.True` (`Proved('zone')`)
  - `Prove.transition(State, tr)` → `Verdict.True` (`Proved('zone')`)
  - `Transition.step(tr, { box: { tags: new Set([1, 2]) } }, {})` → `Result.Failure(Refused(Why.Invalid))` (runtime `next.box.tags` is `Set { 1 }`, count `1 < 2`).
- **Fix direction:** In `afterWrites` (`resolve`), check whether the *read* path (`segments`) itself is a `Sets.of` (or passes through one) and whether the projected value is `isDistinctSetExpr`, rather than checking `deduplicates` only on the top-level write target.

---

### H2 — `isDistinctSetExpr` assumes `arr.include` / `arr.exclude` always deduplicate, ignoring `raw === null` (`Verdict.True` on invalid `ensures`)

- **Readers:** `Prove.transition` (and `Abstract.checkTransition` / `Abstract.checkGoal` wherever `afterWrites` substitutes a `Sets.of` write)
- **Locations:**
  - `packages/metakit/src/abstract/afterWrites.ts:52-58` (`isDistinctSetExpr`)
  - `packages/metakit/src/ops/arrOps.ts:197` (`setOp`)
- **Cause:** `isDistinctSetExpr` unconditionally returns `true` for `arr.include` and `arr.exclude`. However, `setOp` in `ops/arrOps.ts:197` short-circuits `if (raw === null) return list`, returning the first operand unchanged without deduplicating it. When the first operand is not already distinct (e.g., literal `[1, 1]` or a plain array) and the second operand is `null`, `arr.include([1, 1], null)` evaluates to `[1, 1]` (count `2`), whereas writing it to a `Sets.of` field deduplicates it to `Set { 1 }` (count `1`). Because `deduplicates` is `false`, `afterWrites` substitutes `arr.include([1, 1], input.x)` raw for `next.s`.
- **Live-verified counterexample:**
  ```ts
  const State = Schema.Struct({ s: Sets.of(Schema.Int) })
  const Input = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
  const tr = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(state.s, Sets.include([1, 1] as any, input.x) as any),
    ],
    ensures: ({ input, next }) =>
      Eq.is(Arr.count(next.s), Arr.count(Sets.include([1, 1] as any, input.x))),
  })
  ```
  - `Prove.transition(State, tr)` → `Verdict.True` (`Proved('z3')`)
  - `Transition.step(tr, { s: new Set() }, { x: null })` → `Result.Success({ state: { s: Set { 1 } } })`
  - `Expr.evalResult(tr.ensures, { state, input, supplied: {}, next })` → `Result.Success(false)` (`1 !== 2`).
- **Fix direction:** For `arr.include` and `arr.exclude`, `isDistinctSetExpr` may return `true` only when either the first operand is itself `isDistinctSetExpr(args[0], isSetPath)` or the second operand is guaranteed non-null (or canonicalize on `raw === null` in `setOp` if that matches the intended semantics).

---

### H3 — `lowerRows` `guaranteedNonNullValue` ignores nullable/optional ancestor segments (`Verdict.True` on invalid `Relation.countDistinct` invariant)

- **Readers:** `Prove.invariant` (and any `Prove.*` reader lowering `RowsOver.Related` with `countDistinct`)
- **Location:** `packages/metakit/src/prove/lowerRows.ts:10-15, 104-106`
- **Cause:** `guaranteedNonNullValue` checks only `Node.$is('Path')(node) && Option.exists(node.ast, ast => !absenceOf(ast).mayBeAbsent)`. For a nested path such as `row.box.v` where `box` is `Schema.NullOr(Schema.Struct({ v: Schema.Int }))`, `node.ast` is the leaf `Schema.Int.ast`, whose `mayBeAbsent` is `false`. `lowerRows` therefore emits `z3.Implies(matching.ge(1), distinct.ge(1))`, even though `row.box` can be `null` for all matching rows, making `row.box.v` evaluate to `null` and `countDistinct` return `0`.
- **Live-verified counterexample:**
  ```ts
  const Child = Schema.Struct({
    id: Schema.String,
    parentId: Schema.String,
    box: Schema.NullOr(Schema.Struct({ v: Schema.Int })),
  })
  const Parent = Schema.Struct({ id: Schema.String })
  const R = Relation.define({
    name: 'children',
    parent: Parent,
    child: Child,
    foreignKey: c => c.parentId,
    cardinality: 'many',
  })
  const p = Path.of(Parent)
  const goal = Bool.or(
    Ord.lt(Relation.count(p, R), 1),
    Ord.gte(Relation.countDistinct(p, R, (row: any) => row.box.v), 1),
  )
  ```
  - `Prove.invariant(Parent, goal, { facts: [Prove.whole(p, R)] })` → `Verdict.True` (`Proved('z3')`)
  - `Expr.evalResult(goal, Relation.withRows({ id: 'p1' }, R, [{ id: 'c1', parentId: 'p1', box: null }]))` → `Result.Success(false)`.
- **Fix direction:** Only treat a `Path` as guaranteed non-null when `node.segments.length === 1` (and `node.ast` is non-absent and not a partial-variant field), or walk every prefix segment from `over.ref.from.ast` (when available) to verify no ancestor is absent/nullable/optional/variant-only.

---

### H4 — Z3 lowering omits operand type checks on string/array operators (`Verdict.True` on `ill-typed` refusals)

- **Readers:** `Prove.invariant`, `Prove.fn` (and `Prove.transition` `ensures`)
- **Locations:**
  - `packages/metakit/src/prove/lowerOpsSets.ts:206-226` (`str.len`, `arr.count`, `arr.isEmpty`)
  - `packages/metakit/src/prove/lowerOpsSets.ts:270-285` (`arr.has` fallback path)
  - `packages/metakit/src/prove/text.ts:165-186` (`str.lowerAscii`, `str.upperAscii`, `str.trim`)
  - `packages/metakit/src/prove/text.ts:221-234` (`str.concat`)
- **Cause:** Unlike `str.startsWith`/`str.endsWith`/`str.contains` (`text.ts:124`) and `str.lt`/`str.lte`/`str.gt`/`str.gte` (`text.ts:193`), which reject non-text operands via `unsupported`, the lowerers above accept arbitrary operand kinds (including `Schema.Int` or mixed unions like `Schema.Union([Schema.Array(Schema.Int), Schema.Int])`) and emit `refused: false` with non-negative integer measures (`length >= 0`, `arrCount >= 0`) or a boolean variable (`arrHas`). At runtime, `Expr.evalResult` and `Fn.runChecked` refuse with `Refusal('ill-typed')`.
- **Live-verified counterexamples (all return `Verdict.True` (`Proved('z3')`) while runtime fails `ill-typed`):**
  1. `Prove.fn(Fn.make({ x: Schema.Union([Schema.Array(Schema.Int), Schema.Int]) }, ({ x }) => Arr.count(x as any)))` → `Verdict.True`; `Fn.runChecked({ x: 5 })` → `FnContractError(phase: 'body', Refusal: arr.count: expected an array, got number)`.
  2. `Prove.invariant(Schema.Struct({ x: Schema.Union([Schema.String, Schema.Int]) }), Ord.gte(Arr.count(x as any), 0))` → `Verdict.True`; `Expr.evalResult({ x: 5 })` → `Refusal('ill-typed', 'arr.count')`.
  3. `Prove.invariant(Schema.Struct({ x: Schema.Int }), Ord.gte(Str.len(x as any), 0))` → `Verdict.True`; `Expr.evalResult({ x: 5 })` → `Refusal('ill-typed', 'str.len')`.
  4. `Prove.fn` with `x: Schema.Int` and bodies `Str.trim(x)`, `Str.lowerAscii(x)`, `Str.concat(x, 'a')`, `Arr.isEmpty(x)`, `Arr.has(x, y)` → all `Verdict.True`; `Fn.runChecked({ x: 5 })` fails `ill-typed` in every case.
- **Fix direction:** Require `term.kind === 'text' || term.kind === 'null'` in `str.len`, `str.trim`, `str.lowerAscii`, `str.upperAscii`, `str.concat` (throwing `unsupported` otherwise); require the operand to be a known array/set expression (or literal array/null) in `arr.count`, `arr.isEmpty`, and `arr.has` (and scalar needle in `arr.has`), throwing `unsupported` otherwise.

---

### H5 — `Abstract.checkTransition` returns `Verdict.False` (false refutation) when another write in the step always refuses

- **Reader:** `Abstract.checkTransition` (note: `Prove.transition` does not leak `Verdict.False` because it replays through Z3 and degrades to `Unknown(unreplayed)`)
- **Locations:**
  - `packages/metakit/src/abstract/stepCheck.ts:210, 651, 661, 667`
  - `packages/metakit/src/abstract/facts.ts:132-147` (`assumeEvaluated`)
- **Cause:** `stepState` assumes each write evaluates without refusal via `state.assumeEvaluated(write.value)`. However, `assumeEvaluated` only records safe-integer bounds (`keepInRange`) and NUL-freeness (`markPortable`); it neither enforces `divisor !== 0` for `num.div(..., { onZero: 'refuse' })` / `num.rem` nor records a dropped assumption in `state.dropped` when a write's refusal condition cannot be modelled. Because `state.dropped` remains empty, `unlessDropped` lets `Verdict.False` stand on a transition where every step is refused (`Why.Evaluation`) and no invalid state can ever be reached.
- **Live-verified counterexample:**
  ```ts
  const State = Schema.Struct({
    x: Schema.Int.check(Schema.isGreaterThan(0)),
    y: Schema.Int,
  })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({ d: Schema.Int }),
    when: ({ input }) => Eq.is(input.d, 0),
    apply: ({ state, input }) => [
      Transition.set(state.x, -5),
      Transition.set(state.y, Num.div(1, input.d, { rounding: 'floor', onZero: 'refuse' })),
    ],
  })
  ```
  - `Abstract.checkTransition(State, tr)` → `Verdict.False`
  - `Transition.step(tr, { x: 1, y: 0 }, { d: 0 })` → `Result.Failure(Refused(Why.Evaluation: division by zero))` (every valid `(state, input)` satisfying `when` refuses; no invalid state exists).
- **Fix direction:** In `assumeEvaluated`, when a write contains an operation with a refusal condition Tier 3 does not fully enforce (such as `num.div`/`num.rem` with `onZero: 'refuse'`, `arr.at`, `time.addMonths`, etc.), either enforce the refusal-free precondition (e.g., `divisor !== 0`) or call `this.drop('unsupported', ...)` so `unlessDropped` converts any refutation to `Unknown`.

---

## Medium-Severity Findings (Completeness / Replay)

### M1 — `Prove.fn` does not prefix `options.facts` with `['params']`

- **Reader:** `Prove.fn`
- **Location:** `packages/metakit/src/prove/fn.ts:81-84, 217` (`prefixFact` in `prove/facts.ts:115` is not called)
- **Cause:** `Prove.fn` declares `slices = [[['params'], fn.paramsSchema]]` and prefixes `body` and `whereClauses` with `['params']`, but forwards `options` unchanged to `refute`. Passing `Prove.assume(Ord.gte(params.x, 0), 'declared')` built from `Path.of(fn.paramsSchema)` reads `x` at the root (unbound `other` sort) rather than `params.x`, causing Z3 lowering to return `Unknown: z3 lowering unsupported: expected a number, got other`.
- **Soundness impact:** None (fails closed to `Unknown`), but `Prove.assume` and `Prove.whole` are unusable on `Prove.fn`.

### M2 — `Prove.fn` witness replay uses `Schema.decodeUnknownResult` on Type-form `readModel` values

- **Reader:** `Prove.fn`
- **Location:** `packages/metakit/src/prove/fn.ts:215, 219`
- **Cause:** `readModel` builds `env` in Type form (e.g., `Option.none()` / `Option.some(n)` for `Schema.OptionFromNullOr`), which `solve.ts`'s `valid(slices, env)` validates via `Schema.is`. `Prove.fn`'s `reproduces` callback then runs `Schema.decodeUnknownResult(fn.paramsSchema)(paramsVal)`, which expects Encoded form (`number | null`) and rejects `Option` instances. Live test on `Fn.make({ x: Schema.OptionFromNullOr(Schema.Int) }, ({ x }) => x).ensures(({ result }) => Ord.gt(result, 0))` returned `Unknown(unreplayed)` instead of `Verdict.False`.
- **Soundness impact:** None (fails closed to `Unknown`), but prevents counterexample witnesses on `Fn`s with transformation parameter Schemas like `OptionFromNullOr`.

---

## Areas Checked Without Soundness Issues

- **`Schema.Number` `NaN` / `±Infinity` / `±(2^53−1)` / `Int` overflow:** `nanUpperBoundsOf` (`abstract/fields.ts:180`) + `nanReads` (`prove/solve.ts:180`) reliably block `Verdict.True` on `NaN`-admitting fields (including `isLessThanOrEqualTo` without a lower bound). `Prove.fn` catches `Schema.Int` `MAX_SAFE_INTEGER + 1` overflow with a concrete witness; `Transition` arithmetic refusals correctly abort with `Why.Evaluation`.
- **`Option` / `OptionFromNullOr` / `optionalKey` / nullable structs / `NullOr`:** `optionalKey` null writes (`whereAbsent`), `OptionFromNullOr` writes, and writes inside `Option` structs (which `Transition.step` refuses with `Why.Unwritable` even on `Option.some`) match runtime semantics.
- **`Redacted` fields:** `Abstract.checkTransition` and `Prove.transition` safely return `Unknown(unsupported)`.
- **`Machine.each` / `Machine.attach` / `Machine.internal` / `AnswerArm` / `start`:** `Prove.machine` verifies every arm in `m.transitions` (including `internal`, `AnswerArm`, `attach`, and `each` arms), `Machine.make` checks `start` via `checkedState`, and unbounded `Machine.each` lists safely decline as `Unknown`.
- **`Opaque` / dropped assumptions in `Abstract`:** `unlessDropped` reliably prevents false refutations from `Opaque` rules and unread Schema checks (apart from H5's write-evaluation refusal gap).
