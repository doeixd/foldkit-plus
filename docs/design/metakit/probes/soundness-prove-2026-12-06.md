# Soundness review: the provers and Abstract

- **Date:** 2026-12-06
- **Reviewed at:** `b2d7afcc13197e60d7298a79efaa64a5c5e3dd4d`
- **Reviewer:** Gemini 4 Neon
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Area:** `@doeixd/metakit/prove` (`Prove.transition`, `Prove.fn`, `Prove.machine`, `Prove.invariant`, `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent`), `@doeixd/metakit/abstract` (`Abstract.checkInvariant`, `Abstract.checkGoal`, `Abstract.checkTransition`, `Abstract.facts`), and `@doeixd/metakit/policy` (`Policy.checkImplication`, `Policy.checkConsistent`).
- **Method:** Static audit of `src/abstract/*`, `src/prove/*`, and `src/policyChecks.ts`, followed by targeted probes (`packages/metakit/.rsound-prove/probe1-abstract.ts`, `probe2-prove.ts`, `probe2b-prove.ts`, `probe3-policy-and-edges.ts`, `probe6-extra-edges.ts`) and two seeded generated searches (`probe4-generated-search.ts`, seed `20261206`; `probe5-adversarial-search.ts`, seed `987654321`), run one at a time via `npx tsx` inside `packages/metakit`.
- **Totals:** **16 Highs** across **8,117 cases** (95 targeted + 5,610 generated + 2,412 adversarial).

---

## Highs

### H1 — `AbstractState.assumeEvaluated`/`hasValue` and `Prove`'s `mayBeNull` treat `num.div(..., { onZero: 'null' })` and `num.rem(..., { onZero: 'null' })` as never null, proving non-nullable writes, goals, and return Schemas `True`

- **Claim:** A `True` verdict from `Abstract.checkTransition`, `Abstract.checkGoal`, `Prove.transition`, or `Prove.fn` is never given where a Schema-valid input yields a state, post-goal, or return value that fails its Schema or evaluates to `null`.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const tr = Transition.make({
    state: S,
    input: Schema.Undefined,
    apply: ({ state }) => [
      Transition.set(state.x, Num.div(state.x, state.y, { rounding: 'floor', onZero: 'null' }) as never),
    ],
  })
  // Abstract.checkTransition(S, tr) => True (Proved('zone'))
  // Prove.transition(S, tr)         => True (Proved('zone'))
  // Transition.step(tr, { x: 1, y: 0 }, undefined) => Success({ state: { x: null, y: 0 } })
  // Schema.is(S)({ x: null, y: 0 }) => false

  // Same for Num.rem(state.x, state.y, { onZero: 'null' }) and Abstract.checkGoal (Ord.gte(next.x, 0) => null).

  // Prove.fn (Z3 tier):
  const fn = Fn.params({ x: Schema.Int, y: Schema.Int })
    .returns(Schema.Int)
    .body(({ x, y }) => Num.div(x, y, { rounding: 'floor', onZero: 'null' }) as never)
  // Prove.fn(fn)                         => True (Proved('z3'))
  // Fn.runChecked(fn, { x: 1, y: 0 })    => Failure(FnContractError, phase: 'returns')
  ```
- **Cause:** Two independent sites:
  1. `packages/metakit/src/abstract/facts.ts:132-139` (`assumeEvaluated`) adds every strict `Call` (including `num.div`/`num.rem` with `onZero: 'null'`) to `this.unrefused`; `packages/metakit/src/abstract/state.ts:285` (`inRange`) returns `true` whenever `this.unrefused.has(key)`; and `packages/metakit/src/abstract/values.ts:43-45` (`hasValue`) returns `true` for any strict `Call` with valued operands and `inRange(call)`, ignoring that `onZero: 'null'` evaluates to `null` without refusing.
  2. `packages/metakit/src/prove/fits.ts:223-239` (`mayBeNull`) returns `false` for `num.div(..., 'null')`, `num.rem(..., 'null')`, `arr.at`, and `rec.get` whenever their operands are non-nullable, so `guardNull` (`packages/metakit/src/prove/fits.ts:258`) omits the `not(isNull(value))` goal completely.
- **Recommended fix:**
  1. In `packages/metakit/src/abstract/values.ts:43-45` (or via a `valued` hook on `num.div` and `num.rem` in `abstract/ops.ts`), never treat `num.div`/`num.rem` as guaranteed non-null when `onZero !== 'refuse'` unless the divisor's interval excludes `0` (`b.lo >= 1 || b.hi <= -1`), even when the node is in `unrefused`.
  2. In `packages/metakit/src/prove/fits.ts:223-239` (`mayBeNull`), return `true` for `arr.at`, `rec.get`, and for `num.div`/`num.rem` whenever their `onZero` argument is not the literal `'refuse'`.

---

### H2 — `recordFits` erases Tier 3 type/check gaps (`state.gaps.splice(recorded)`), ignores `Expr.refine` / `isMultipleOf` on union variant fields, and Z3 `recordFits` emits no type goals, proving ill-typed or unrefined writes in `Machine.states` `True`

- **Claim:** `Prove.machine` (`ok: true`), `Prove.transition`, and `Abstract.checkTransition` (`True`) never approve a transition that leaves a state rejected by `stateSchema`.
- **Minimal counterexample:**
  ```ts
  // (a) Writing Schema.Finite (1.5) into a Schema.Int variant field:
  const m1 = Machine.make({
    states: Machine.states({ Idle: {}, Active: { count: Schema.Int } }),
    transitions: ({ state, on }) => ({
      activate: on(Schema.Finite)
        .from(state.Idle)
        .to(state.Active, ({ input }) => ({ count: input as never })),
    }),
  })
  // Prove.machine(m1) => { ok: true, entries: [{ tag: 'activate', verdict: True(Proved('z3')) }] }
  // Transition.step(m1.transitions.activate, { _tag: 'Idle' }, 1.5) => Success({ _tag: 'Active', count: 1.5 })
  // Schema.is(m1.stateSchema)({ _tag: 'Active', count: 1.5 })       => false

  // (b) Writing Schema.Number (Infinity) into a Schema.Finite variant field:
  // Active: { score: Schema.Finite }, input: Schema.Number
  // Prove.machine(m2) => { ok: true, verdict: True(Proved('z3')) }
  // input = Infinity => { _tag: 'Active', score: Infinity }, Schema.is => false

  // (c) Writing an odd integer into a refined variant field:
  const Even = Schema.Int.pipe(Expr.refine(x => Eq.is(Num.rem(x, 2), 0)))
  const m3 = Machine.make({
    states: Machine.states({ Idle: {}, Active: { score: Even } }),
    transitions: ({ state, on }) => ({
      activate: on(Schema.Int)
        .from(state.Idle)
        .to(state.Active, ({ input }) => ({ score: input as never })),
    }),
  })
  // Abstract.checkTransition(m3.stateSchema, m3.transitions.activate) => True(Proved('zone'))
  // Prove.machine(m3)                                                 => { ok: true, verdict: True(Proved('zone')) }
  // input = 3 => { _tag: 'Active', score: 3 }, Schema.is              => false
  ```
- **Cause:**
  1. `packages/metakit/src/abstract/stepCheck.ts:259-261` (`recordFits`) executes `state.gaps.splice(recorded)` after `state.fits(field, present)`, erasing gaps recorded for non-integer, non-finite, or wrong-type writes into union variants. When `Prove.transition` then escalates to Z3, `packages/metakit/src/prove/transition.ts:172-181` (`recordFits`) runs only `saysChecksOf` + `writtenFits` + `unionFits`; for `Schema.Int` or `Schema.Finite` without min/max bounds, `writtenFits` returns `[]` (`lit(true)`), so Z3 proves `True` without checking sort, integrality, or finiteness.
  2. `packages/metakit/src/abstract/fits.ts:314-358` (`fitsTerm`) ignores any check that `Expr.rulesOfExact` reads as a rule (such as `Expr.refine` or `isMultipleOf`), expecting `postGoals` to check it; however, `Expr.rulesOf` skips all rules inside multi-branch unions (`packages/metakit/src/exprRules.ts:303-310`), so Tier 3 `recordFits` proves refined variant fields `True` without checking the refinement at all.
- **Recommended fix:**
  1. Do not discard gaps in `packages/metakit/src/abstract/stepCheck.ts:259-261` when `state.fits` records a type/finiteness/unread-check gap.
  2. In `abstract/stepCheck.ts:231-264` (`recordFits`), check `Expr.rulesOf(Schema.make(member))` on the written record (or return a gap/`Unknown` when any variant field carries `rulesOf` rules that `fitsTerm` does not verify).
  3. In `prove/transition.ts:151-195` (`recordFits`), require `writtenKind`/`sayable` (including `isAlwaysInteger` for `Int` and finiteness for `Finite`) for every written field and emit `Expr.rulesOf(Schema.make(member))` goals, throwing `Unsupported` when a field's type or checks cannot be encoded.

---

### H3 — `recordFits` ignores nullability of `If` conditions (and `Match` scrutinees) and ignores wrapper checks on `Schema.Union(...).check(...)`, proving invalid whole-record writes `True`

- **Claim:** `Abstract.checkTransition` and `Prove.transition` return `True` only when every resulting state satisfies `stateSchema`.
- **Minimal counterexample:**
  ```ts
  // (a) Nullable condition in a conditional record write to a non-nullable struct field:
  const Inner = Schema.Struct({ n: Schema.Int })
  const S = Schema.Struct({ box: Inner, flag: Schema.NullOr(Schema.Boolean) })
  const tr = Transition.make({
    state: S,
    input: Schema.Undefined,
    apply: ({ state }) => [
      Transition.set(
        state.box,
        Expr.when(state.flag, { then: Rec.make(Inner, { n: 1 }), else: Rec.make(Inner, { n: 2 }) }) as never,
      ),
    ],
  })
  // Abstract.checkTransition(S, tr) => True (Proved('zone'))
  // Prove.transition(S, tr)         => True (Proved('zone'))
  // Transition.step(tr, { box: { n: 0 }, flag: null }, undefined) => Success({ box: null, flag: null })
  // Schema.is(S)({ box: null, flag: null })                       => false

  // (b) Wrapper check on a union:
  const A = Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Int })
  const B = Schema.Struct({ _tag: Schema.Literal('B'), n: Schema.Int })
  const U = Schema.Union([A, B]).check(Schema.makeFilter(v => v.n > 0, { title: 'positiveN' }))
  const S2 = Schema.Struct({ u: U })
  const tr2 = Transition.make({
    state: S2,
    input: Schema.Int,
    apply: ({ state, input }) => [Transition.set(state.u, Rec.make(B, { _tag: 'B', n: input }) as never)],
  })
  // Abstract.checkTransition(S2, tr2) => True (Proved('zone'))
  // Prove.transition(S2, tr2)         => True (Proved('zone'))
  // Transition.step(tr2, { u: { _tag: 'A', n: 1 } }, -5) => Success({ u: { _tag: 'B', n: -5 } })
  // Schema.is(S2)({ u: { _tag: 'B', n: -5 } })           => false
  ```
- **Cause:**
  1. `packages/metakit/src/abstract/stepCheck.ts:276-283` (`recordFits`'s `branch` and `match` arms) checks only that the branches fit and never checks whether `branch.cond` (or `match.on` when `otherwise` is `None`) may evaluate to `null` when `held` does not admit `null`.
  2. `packages/metakit/src/abstract/stepCheck.ts:232` and `packages/metakit/src/prove/transition.ts:159` inspect only `(member.checks ?? []).length > 0` on the inner struct `member`, ignoring `(held.checks ?? []).length > 0` (wrapper checks on `Schema.Union` / `Schema.Option`).
- **Recommended fix:** In `abstract/stepCheck.ts:222-285` (`recordFits`), check `(held.checks ?? []).length > 0` (and any wrapper checks on `held`) up front and record a gap, and in `branch`/`match` verify `acceptsNull || state.hasValue(cond)` (and `acceptsNull || state.hasValue(on)` for a `Match` without `otherwise`). Mirror the wrapper-check guard in `prove/transition.ts:151-195`.

---

### H4 — Z3 models non-NaN, non-finite numeric Schemas (including `Schema.Number.check(Schema.isGreaterThan(0))`) as exact mathematical `z3.Real` instead of IEEE-754 `z3.Float`, proving false double-precision identities `True` and satisfiable policy rules `False` (dead)

- **Claim:** `Prove.invariant` never proves `True` on an expression falsified by a Schema-valid double; `Prove.policyConsistent` never declares a satisfiable rule `False` (dead).
- **Minimal counterexample:**
  ```ts
  // (a) Standard Effect Schema `Schema.Number.check(Schema.isGreaterThan(0))`:
  const S = Schema.Struct({ x: Schema.Number.check(Schema.isGreaterThan(0)) })
  const E = Path.from(S)
  const goal = Expr.when(Ord.lte(E.x, 4503599627370497), {
    then: Eq.is(Num.add(Num.add(E.x, 0.25), 0.25), Num.add(E.x, 0.5)),
    else: true,
  })
  // Prove.invariant(S, goal) => True (Proved('z3'))
  // Schema.is(S)({ x: 4503599627370497 }) => true
  // Expr.evalResult(goal, { x: 4503599627370497 }) => Success(false)
  //   ((2^52 + 1) + 0.25) + 0.25 === 4503599627370497, while (2^52 + 1) + 0.5 === 4503599627370498

  // (b) Prove.policyConsistent declares a satisfiable rule DEAD:
  const NotNaN = Schema.Number.check(Schema.makeFilter(n => !Number.isNaN(n), { title: 'notNaN' }))
  const pol = Policy.make({
    row: Schema.Struct({ x: NotNaN }),
    principal: Schema.Struct({ id: Schema.Int }),
    rules: ({ row }) => ({
      RoundingDiff: Bool.and(
        Bool.and(Ord.gte(row.x, 0), Ord.lte(row.x, 4503599627370497)),
        Bool.not(Eq.is(Num.add(Num.add(row.x, 0.25), 0.25), Num.add(row.x, 0.5))),
      ),
    }),
  })
  // Prove.policyConsistent(pol, pol.rules.RoundingDiff) => False (dead)
  // Policy.allow(pol, pol.rules.RoundingDiff, { row: { x: 4503599627370497 }, principal: { id: 1 } }) => true
  ```
- **Cause:** `packages/metakit/src/prove/shape.ts:346-352` sets `nan: false, finite: false, sort: 'real'` for any numeric Schema that rejects `NaN` but admits `Infinity` (such as `Schema.Number.check(Schema.isGreaterThan(0))`). `packages/metakit/src/prove/lowerContext.ts:136,160-161` only uses IEEE-754 `z3.Float.sort64()` when `info.sort === 'real' && info.finite`; otherwise it falls through to exact mathematical `z3.Real.const(name)`, and since `info.nan === false`, `nanReads` never blocks `Unsat`.
- **Recommended fix:** In `packages/metakit/src/prove/lowerContext.ts:136-162`, declare all non-integer numeric variables as `z3.Float.sort64()` (adding `Not(isNaN)` when `!info.nan` and `Not(isInf)` when `info.finite`), or track exact-`Real` reads and refuse `Unsat` (`Unknown`) whenever any non-finite `real` variable is read.

---

### H5 — Z3 treats every `struct` and tagged-union path as NUL-free and NaN-free, proving `Eq.is(x, x)` `True` even when nested fields admit `"\0"` or `NaN` and evaluation refuses

- **Claim:** Prover and evaluator agree on refusals: a term evaluation refuses on some Schema-valid input cannot be proved `True`.
- **Minimal counterexample:**
  ```ts
  // (a) Struct with Schema.String field:
  const S1 = Schema.Struct({ box: Schema.Struct({ s: Schema.String }) })
  const E1 = Path.from(S1)
  // Prove.invariant(S1, Eq.is(E1.box, E1.box))            => True (Proved('z3'))
  // Prove.policy({ row: S1, ... }, Eq.is(row.box, row.box)) => True (Proved('z3'))
  // Expr.evalResult(Eq.is(E1.box, E1.box), { box: { s: '\0' } }) => Failure(Refusal('unportable'))

  // (b) Struct with Schema.Number field:
  const S2 = Schema.Struct({ box: Schema.Struct({ n: Schema.Number }) })
  const E2 = Path.from(S2)
  // Prove.invariant(S2, Eq.is(E2.box, E2.box))            => True (Proved('z3'))
  // Expr.evalResult(Eq.is(E2.box, E2.box), { box: { n: NaN } }) => Failure(Refusal('non-finite'))

  // (c) Tagged union with Schema.Number / Schema.String fields:
  const U = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Number }),
    Schema.Struct({ _tag: Schema.Literal('B'), s: Schema.String }),
  ])
  const S3 = Schema.Struct({ u: U })
  const E3 = Path.from(S3)
  // Prove.invariant(S3, Eq.is(E3.u, E3.u))                => True (Proved('z3'))
  // Expr.evalResult(Eq.is(E3.u, E3.u), { u: { _tag: 'A', n: NaN } }) => Failure(Refusal('non-finite'))
  ```
- **Cause:** `packages/metakit/src/prove/text.ts:60` marks `info.sort === 'struct'` unconditionally as `textless = true` (`nulOf` returns `false`), and `packages/metakit/src/prove/shape.ts:298-317` leaves `nan: false` on every `'struct'` path (including tagged unions via `readVariants`), never propagating descendant fields' NUL or NaN admissibility upward.
- **Recommended fix:** Compute `nulFree` and `nan` recursively across struct, union, and array ASTs in `prove/shape.ts` (matching `astPortable` and `astNotNaN` in `abstract/values.ts`), so `prove/text.ts:60` only treats a `'struct'` path as `textless` when every reachable descendant is NUL-free, and `prove/lowerNode.ts:53` adds it to `nanReads` whenever any descendant admits `NaN`.

---

### H6 — `decideEqual` compares `eqFacts` with JS `===` (reference equality) instead of structural equality, making `Abstract`, `Abstract.facts`, `Policy`, and `Prove` refute equal object/array literals and prove their negation `True`

- **Claim:** `True` never holds where a Schema-valid input evaluates to `false`; `False` never holds where a Schema-valid input evaluates to `true`; `Policy.checkConsistent` / `Prove.policyConsistent` never declare a satisfiable rule dead.
- **Minimal counterexample:**
  ```ts
  const Item = Schema.Struct({ a: Schema.Int })
  const S = Schema.Struct({ obj: Item }).pipe(Expr.refine(E => Eq.is(E.obj, { a: 1 })))
  const E = Path.from(S)

  // Abstract.checkInvariant(S, Bool.not(Eq.is(E.obj, { a: 1 }))) => True (Proved('zone'))
  // Expr.evalResult(Bool.not(Eq.is(E.obj, { a: 1 })), { obj: { a: 1 } }) => Success(false)

  // Prove.invariant(S, Eq.is(E.obj, { a: 1 }))                   => False (Option.none())

  // Abstract.facts(Schema.Struct({ obj: Item }), { assume: [Eq.is(E.obj, { a: 1 })] })
  //   .decide(Eq.is(E.obj, { a: 1 }).node)                       => False
  // Expr.specialize(Eq.is(E.obj, { a: 1 }), {}, { facts })       => folds to `false`!

  // Policy (with row: S, Read: Eq.is(row.obj, { a: 1 }), Write: Bool.not(Eq.is(row.obj, { a: 1 }))):
  // Policy.checkImplication(pol, Read, Write)   => True  (while allow(Read)=true, allow(Write)=false)
  // Prove.policyImplies(pol, Read, Write)       => True
  // Policy.checkConsistent(pol, Read)           => False (dead! while allow(Read)=true)
  // Prove.policyConsistent(pol, Read)           => False (dead!)
  // Prove.policyAllConsistent(pol)              => { ok: false, unreachable: ['Read', 'Write'] }
  ```
- **Cause:** `packages/metakit/src/abstract/opsDecide.ts:58` tests `state.eqFacts.get(pk) === literal` (JS reference equality) instead of structural equality via `Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal])` (which `assumeEqual` on line 110 already uses). Two `{ a: 1 }` literals are distinct object references, so `===` evaluates to `false` and `decideEqual` returns `refuted()`.
- **Recommended fix:** In `packages/metakit/src/abstract/opsDecide.ts:58`, compare with `Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal])`, returning `proved('zone')` on `true`, `refuted()` on `false`, and `undecided` on a refusal.

---

### H7 — `Abstract` and `Prove` rewrite `arr.count(arr.append(list, x))` to `arr.count(list) + 1` even on a declared set (`Sets.of`), ignoring set deduplication

- **Claim:** `Abstract.checkGoal` and `Prove.transition` (`ensures`) never prove a post-state claim `True` that fails after `Transition.step`.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ tags: Sets.of(Schema.Int) })
  const append = (list: { readonly node: Node.Node }, elem: { readonly node: Node.Node }) =>
    Expr.fromNode<any, any>(Node.Call({ op: Arr.appendOp, args: [list.node, elem.node] }))
  const tr = Transition.make({
    state: S,
    input: Schema.Int,
    when: ({ state }) => Ord.lt(Arr.count(state.tags), 100),
    apply: ({ state, input }) => [Transition.set(state.tags, append(state.tags, input) as never)],
    ensures: ({ state, next }) => Ord.gt(Arr.count(next.tags), Arr.count(state.tags)),
  })
  // Abstract.checkGoal(S, tr, { goal: Ord.gt(Arr.count(next.tags), Arr.count(state.tags)) }) => True (Proved('zone'))
  // Prove.transition(S, tr) => True (Proved('z3'))
  // Transition.step(tr, { tags: new Set([1]) }, 1) => Success({ state: { tags: Set { 1 } } })
  // next.tags.size (1) > state.tags.size (1) => false
  ```
- **Cause:** `packages/metakit/src/abstract/afterWrites.ts:80-89` substitutes the raw `arr.append(state.tags, input)` expression for `next.tags` without accounting for the `Sets.of` hold plan (`writerHolds.hold` deduplicates into a `Set`). `packages/metakit/src/abstract/lists.ts:60-61` (`countOfWritten`) and `packages/metakit/src/prove/lowerNode.ts:63-77` then both rewrite `arr.count(arr.append(base, elem))` to `arr.count(base) + 1`.
- **Recommended fix:** When substituting a write targeting a `Sets.of` field (`Path.setListOf`), do not substitute `arr.append` as if duplicates were preserved; either lower it with set semantics (`arr.include`) or leave the post-write count bounded in `[count(base), count(base) + 1]` / unfollowable.

---

### H8 — `Abstract` and `Prove` rewrite `arr.count(Arr.patch(xs, ...))` to `arr.count(xs)`, discarding refusals in the patch predicate and setter expressions

- **Claim:** Prover and evaluator agree on refusals: a term evaluation refuses on some Schema-valid input cannot be proved `True`; `Prove.fn` proves well-definedness (no refusal).
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ n: Schema.Int })
  const S = Schema.Struct({ xs: Schema.Array(Row), d: Schema.Int })
  const E = Path.from(S)
  const patched = Expr.fromNode<any, any>(
    Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: E.xs.node }),
      where: Option.none(),
      value: Option.none(),
      set: [['n', Num.div(1, E.d, { rounding: 'floor' }).node]],
      binder: Node.binder(),
    }),
  )
  // Abstract.checkInvariant(S, Ord.gte(Arr.count(patched), 0)) => True (Proved('zone'))
  // Prove.invariant(S, Bool.or(Eq.is(E.d, 999), Ord.gte(Arr.count(patched), 0))) => True (Proved('zone'))
  // Expr.evalResult(Ord.gte(Arr.count(patched), 0), { xs: [{ n: 1 }], d: 0 }) => Failure(Refusal('ill-typed', 'division by zero'))

  // Same in Prove.fn (Z3 tier):
  // Fn returning Arr.count(patched) => Prove.fn returns True (Proved('z3'))
  // Fn.runChecked(fn, { xs: [{ n: 1 }], d: 0 }) => Failure(FnContractError, 'division by zero')
  ```
- **Cause:** `packages/metakit/src/abstract/lists.ts:66` (`countOfWritten`, called unconditionally by `abstract/normalize.ts:51`) and `packages/metakit/src/prove/lowerNode.ts:81-89` both collapse `arr.count(Rows.patch(list, ...))` to `arr.count(list)` assuming the patch came from a transition write whose refusal aborts the step — an assumption that is false in `Abstract.checkInvariant`, `Prove.invariant`, `Prove.fn`, and `Abstract.facts`.
- **Recommended fix:** Only collapse `arr.count(Rows.patch(list, ...))` to `arr.count(list)` when the patch node is specifically substituted from a top-level transition write whose evaluation is already assumed, never during general expression normalization or Z3 lowering.

---

### H9 — `Abstract` `countBounds` / `hasValue` treats any `arr.count(If(cond, list, arr.append(list, elem)))` as valued whenever `arr.count(list)` is valued, ignoring `null`/refusing `cond` and refusing `elem`

- **Claim:** `True` is never given where a Schema-valid input evaluates to `null` or refuses.
- **Minimal counterexample:**
  ```ts
  // (a) Null condition:
  const S = Schema.Struct({ b: Schema.NullOr(Schema.Boolean), xs: Schema.Array(Schema.Int), y: Schema.Int })
  const E = Path.from(S)
  const g1 = Ord.gte(Arr.count(Expr.when(E.b, { then: E.xs, else: append(E.xs, E.y) })), Arr.count(E.xs))
  // Abstract.checkInvariant(S, g1) => True (Proved('zone'))
  // Expr.evalResult(g1, { b: null, xs: [1], y: 2 }) => Success(null)

  // (b) Refusing element:
  const S2 = Schema.Struct({ b: Schema.Boolean, xs: Schema.Array(Schema.Int), y: Schema.Int })
  const E2 = Path.from(S2)
  const g2 = Ord.gte(Arr.count(Expr.when(E2.b, { then: E2.xs, else: append(E2.xs, Num.div(1, E2.y, { rounding: 'floor' })) })), 0)
  // Abstract.checkInvariant(S2, g2) => True (Proved('zone'))
  // Expr.evalResult(g2, { b: false, xs: [1], y: 0 }) => Failure(Refusal('ill-typed', 'division by zero'))
  ```
- **Cause:** `packages/metakit/src/abstract/lists.ts:45-55` (`countBounds`) classifies any `arr.count(If(cond, list, arr.append(list, elem)))` as `kind: 'inserted'` without inspecting `cond` or `elem`, and `packages/metakit/src/abstract/values.ts:35-36` (`hasValue`) returns `this.hasValue(inserted.value.base)` directly, assuming the `If` was an already-evaluated transition write.
- **Recommended fix:** In `packages/metakit/src/abstract/values.ts:35-36`, only treat `inserted` as valued when `this.hasValue(list.cond)` (with a boolean `cond`) and `this.notRefused(elem)` (or when the `If` node itself was explicitly recorded as an evaluated transition write whose condition is known non-null).

---

### H10 — `Abstract` and `Prove` skip runtime type checks on `If` conditions and `Str.startsWith`/`endsWith`/`contains` with `""`, proving ill-typed expressions `True` and folding them to constants

- **Claim:** Prover and evaluator agree on refusals; `Abstract.facts` never returns a constant or `True` contradicted by an accepted value.
- **Minimal counterexample:**
  ```ts
  // (a) Non-boolean If condition:
  const S = Schema.Struct({ x: Schema.Int }) // or { u: Schema.Union([Schema.Number, Schema.String]) }
  const E = Path.from(S)
  const gIf = Expr.when(E.x as never, { then: true, else: true })
  // Abstract.checkInvariant(S, gIf)       => True (Proved('concrete'))
  // Policy.checkImplication(pol, Always, BadIf) => True (while Policy.allow(BadIf) => false)
  // Abstract.facts(S).constant(Expr.when(E.x as never, { then: 1, else: 1 }).node) => Some({ value: 1 })
  // Expr.evalResult(gIf, { x: 0 })        => Failure(Refusal('ill-typed', at: 'if'))

  // (b) Non-string Str.startsWith(..., ''):
  const gStr = Str.startsWith(E.x as never, '')
  // Abstract.checkInvariant(S, gStr)      => True (Proved('concrete'))
  // Prove.invariant(S, gStr)              => True (Proved('concrete'))
  // Expr.evalResult(gStr, { x: 1 })       => Failure(Refusal('ill-typed', at: 'str.startsWith'))
  ```
- **Cause:**
  1. `packages/metakit/src/abstract/entail.ts:231-244` (`decide` on `If`) and `packages/metakit/src/abstract/values.ts:53-54` (`hasValue` on `If`) only check `this.hasValue(branch.cond)`, which is `true` for any non-null finite number or `kind === 'other'` path; `decide` then splits `taken.assume(cond)` / `skipped.refute(cond)` as if `cond` were boolean, omitting the `ill-typed` refusal.
  2. `packages/metakit/src/abstract/opsDecide.ts:164` (`search`) and `packages/metakit/src/prove/text.ts:118` return `True` whenever `part === ''` without checking that the first operand has kind `'text'`.
- **Recommended fix:** Require `cond` to be known boolean before splitting `If` or reporting `hasValue(If) === true` in `abstract/entail.ts` and `abstract/values.ts`, and require the subject operand of `str.startsWith`/`endsWith`/`contains` to have kind `'text'` before short-circuiting `part === ''` in `abstract/opsDecide.ts:164` and `prove/text.ts:118`.

---

### H11 — `Abstract` `fitsTerm` for text refutes valid UTF-16 lengths (`False`), and `Prove.invariant` / `Prove.transition` / `Prove.fn` return counterexample-free `False` verdicts (including on valid claims) when falling back to Tier 3

- **Claim:** `False` is never given where a claim holds on valid inputs; every `False` verdict carries a counterexample that really refutes the claim (`Unknown` is allowed, counterexample-free `False` is a High).
- **Minimal counterexample:**
  ```ts
  // (a) False refutation of valid ASCII write to isMaxLength(3):
  const S = Schema.Struct({
    s: Schema.String.check(Schema.isMaxLength(3)),
    src: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(2)),
  })
  const tr = Transition.make({
    state: S,
    input: Schema.Undefined,
    when: ({ state }) => Eq.is(Str.len(state.src), 2),
    apply: ({ state }) => [Transition.set(state.s, state.src)],
  })
  // Abstract.checkTransition(S, tr) => False
  // Prove.transition(S, tr)         => False (witness: Option.none())
  // Transition.step(tr, { s: 'a', src: 'ab' }, undefined) => Success({ s: 'ab', src: 'ab' })
  // Schema.is(S)({ s: 'ab', src: 'ab' }) => true  ('ab'.length === 2 <= 3!)
  // Same for Prove.fn returning `s` for `isMaxLength(3)` => False (witness: Option.none())!

  // (b) False refutation of valid 1-codepoint emoji write ('😀', UTF-16 len 2) to isMinLength(2):
  // Abstract.checkTransition(S2, tr2) => False, while { s: '😀', src: '😀' } passes Schema.is(S2)!

  // (c) Counterexample-free False in Prove.invariant whenever any Schema field fails witness replay:
  // On RootSchema (which contains `sShort: Schema.String.check(isMinLength(1), isMaxLength(3))`),
  // Prove.invariant(RootSchema, Opt.isNone(E.i1)) => False (witness: Option.none())
  // Prove.invariant(RootSchema, Ord.lt(-5, -5))   => False (witness: Option.none())
  ```
- **Cause:**
  1. `packages/metakit/src/abstract/fits.ts:378-384` checks sufficient code-point bounds (`str.len >= minLength` and `str.len <= Math.floor(maxLength / 2)`) via `entailsLeq`, which returns `False` (`refuted()`) whenever the sufficient condition fails — even though UTF-16 length is between `cpLen` and `2 * cpLen` (so `cpLen = 2` fits `maxLength = 3` for ASCII, and `cpLen = 1` fits `minLength = 2` for astral characters).
  2. `packages/metakit/src/prove.ts:74-76`, `packages/metakit/src/prove/transition.ts:226-230`, and `packages/metakit/src/prove/fn.ts:205-207` return Tier 3's witness-free `Verdict.False(Option.none())` whenever Z3 cannot reproduce a witness (e.g. `witnessText` generates `'model-string:0'` of length 14 for an unmentioned `isMaxLength(3)` field, causing `valid(slices, env)` to fail) or is unavailable.
- **Recommended fix:**
  1. In `packages/metakit/src/abstract/fits.ts:378-384`, only return `False` for `minLength` when `state.entailsLeq(length, lit(Math.ceil(checks.minLength / 2) - 1), false)` is `True` (`2 * cpLen < minLength`), and for `maxLength` only when `state.entailsLeq(lit(checks.maxLength + 1), length, false)` is `True` (`cpLen > maxLength`); return `Unknown` in the uncertain band between sufficient and necessary bounds.
  2. In `prove.ts`, `prove/transition.ts`, and `prove/fn.ts`, return `Unknown` (never a witness-free `False`) when Z3 does not produce a replayed counterexample, and have `witnessText` in `prove/witness.ts` respect `info.text.minLength`/`maxLength` even when `str.len` was not queried.

---

### H12 — `Abstract` silently drops unsupported assumptions (`assumeLeq` on `If`/non-var, `Eq.is(Int, Infinity)`, `null.isNull` on non-`Path`) without calling `state.drop(...)`, returning `False` on unsatisfiable assumption sets where every goal holds vacuously

- **Claim:** `Abstract.checkGoal`, `Abstract.checkInvariant`, and `Abstract.facts.decide` never return `False` when the hypotheses are unsatisfiable (every goal holds vacuously).
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ x: Schema.Int, b: Schema.Boolean })
  const tr = Transition.make({
    state: S,
    input: Schema.Undefined,
    when: ({ state }) => Ord.lt(Expr.when(state.b, { then: 5, else: 6 }), 0), // UNSAT!
    apply: ({ state }) => [Transition.set(state.x, state.x)],
  })
  // Abstract.checkGoal(S, tr, { goal: Expr.lit(false) }) => False (should be True or Unknown; guard is UNSAT!)

  const facts = Abstract.facts(S, { assume: [Eq.is(Path.from(S).x, Infinity)] })
  // facts.decide(Expr.lit(false).node) => False (no Schema.Int equals Infinity; assumptions are UNSAT!)
  ```
- **Cause:** `packages/metakit/src/abstract/entail.ts:33-62` (`assumeLeq`) performs no action and never calls `this.drop(...)` when neither operand has a zone variable (e.g. `If`, `Match`, `Rows`). Likewise `packages/metakit/src/abstract/opsDecide.ts:97-105` (`assumeEqual` with `!Number.isFinite(literal)`), `packages/metakit/src/abstract/ops.ts:124` (`eq.in` non-literal haystack), `ops.ts:190` (`eq.among` with `NaN` candidate), and `ops.ts:266-275` (`null.isNull` on non-`Path`) silently ignore assumptions without calling `state.drop(...)`, bypassing `unlessDropped`.
- **Recommended fix:** Whenever `assume` or `refute` cannot fully represent a constraint (including `assumeLeq` on non-zone terms, `assumeEqual` on non-finite literals — which should `markBottom()` on finite fields and `drop` otherwise — and `null.isNull` on non-`Path`), call `this.drop('unsupported', ...)` so `unlessDropped` converts any refutation to `Unknown`.

---

### H13 — Z3 lowers `Opaque` with `refused: false` and returns `Unsat` (`True`) before checking `opaque.size > 0`, proving `Prove.fn` and `Prove.invariant` `True` when an opaque term refuses

- **Claim:** Prover and evaluator agree on refusals; `Prove.fn` proves well-definedness (no refusal).
- **Minimal counterexample:**
  ```ts
  const boomFn = Fn.params({ x: Schema.Int }).body(() =>
    Expr.opaque<any, number | null>('boom', () => Node.illTyped('boom', 'a number', 'bad') as never),
  )
  // Prove.fn(boomFn)                     => True (Proved('z3'))
  // Fn.runChecked(boomFn, { x: 1 })      => Failure(FnContractError, phase: 'body', Refusal('ill-typed'))

  const S = Schema.Struct({ x: Schema.Int })
  const opq = Expr.opaque<any, number | null>('boom', () => Node.illTyped('boom', 'a number', 'bad') as never)
  const goal = Bool.or(Opt.isNone(opq), Bool.not(Opt.isNone(opq)))
  // Prove.invariant(S, goal)             => True (Proved('z3'))
  // Expr.evalResult(goal, { x: 1 })      => Failure(Refusal('ill-typed'))
  ```
- **Cause:** `packages/metakit/src/prove/lowerNode.ts:138-146` lowers `Opaque` with `refused: never` (`z3.Bool.val(false)`), so Z3 assumes an opaque term can never return a `Refusal`; and `packages/metakit/src/prove/solve.ts:178-179` returns `Unsat` (`True`) before checking `opaque.size > 0`.
- **Recommended fix:** In `packages/metakit/src/prove/lowerNode.ts:145`, give every `Opaque` term a free refusal flag (`refused: flagVar('refused:' + key)`).

---

### H14 — Z3's `strict` helper puts `null` ahead of pre-null operator screening, proving `Opt.isNone(Arr.has([NaN], null))` `True` while evaluation refuses `non-finite`

- **Claim:** Prover and evaluator agree on refusals: a term evaluation refuses on some Schema-valid input cannot be proved `True`.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ x: Schema.Null })
  const E = Path.from(S)
  const goal = Opt.isNone(Arr.has([NaN] as never, E.x as never))
  // Prove.invariant(S, goal)              => True (Proved('z3'))
  // Expr.evalResult(goal, { x: null })    => Failure(Refusal('non-finite', at: 'arr.has', detail: 'NaN in a set or list'))
  ```
- **Cause:** `packages/metakit/src/prove/lowerOpsSets.ts:203` (and similarly lines 225, 255-282 for `arr.has`, `set.union`, `set.intersect`, `set.difference`) passes the pre-null refusal (`z3.Bool.val(true)` / `asSet.value.bad` / `sa.bad` / `sb.bad`) into `ctx.strict(..., refuses)` (`packages/metakit/src/prove/lowerTerms.ts:136-146`), which gates `refuses` behind `z3.And(z3.Not(anyNull(args)), refuses)`. Because `hasOp.refuses` (`refusedForSet`) screens operands *before* `nulls: 'strict'` returns `null`, `Arr.has([NaN], null)` refuses in evaluation while Z3 lowers it as `isNull: true, refused: false`.
- **Recommended fix:** In `packages/metakit/src/prove/lowerOpsSets.ts`, compute pre-null operand refusals (`z3.And(z3.Not(arg.isNull), argBad)`) outside `z3.Not(anyNull(args))` before `isNull` takes effect (matching `lowerNode.ts:96-104` and `lowerOpsSets.ts:166-172`).

---

### H15 — `prove/shape.ts` ignores `absenceOf(ast).isNestedOption`, typing `Schema.Option(Schema.Option(Schema.Int))` as `'int'` while evaluation unwraps only one `Option` layer

- **Claim:** `Prove.invariant` never returns `True` where a Schema-valid input causes evaluation to refuse.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ x: Schema.Option(Schema.Option(Schema.Int)) })
  const rawX = Expr.fromNode<any, any>(Node.Path({ segments: ['x'], ast: Option.none() }))
  const goal = Bool.or(Opt.isNone(rawX), Ord.gte(rawX, -Number.MAX_SAFE_INTEGER))
  // Prove.invariant(S, goal) => True (Proved('z3'))
  // Schema.is(S)({ x: Option.some(Option.none()) }) => true
  // Expr.evalResult(goal, { x: Option.some(Option.none()) }) => Failure(Refusal('ill-typed', at: 'ord.gte', detail: 'expected a number, got object'))
  // Expr.evalResult(goal, { x: Option.some(Option.some(5)) }) => Failure(Refusal('ill-typed', at: 'ord.gte', detail: 'expected a number, got object'))
  ```
- **Cause:** Unlike `packages/metakit/src/abstract/fields.ts:120-125` (which checks `!absence.isNestedOption` and classifies nested Options as `kind: 'other'`), `packages/metakit/src/prove/shape.ts:237-262` unwraps `kernel.present` directly without checking `kernel.isNestedOption`, declaring `x` as `sort: 'int'`. At runtime `readSegments` unwraps only one `Option` layer, leaving the inner `Option` object.
- **Recommended fix:** In `packages/metakit/src/prove/shape.ts:240-262`, when `kernel.isNestedOption` is `true`, emit `info('other')` without unwrapping to the inner scalar sort.

---

### H16 — `witnessText` crashes `Prove.*` with an unhandled `RangeError: Invalid string length` when Z3 assigns a large string length to a counterexample

- **Claim:** `Prove.*` returns a `Verdict` (`True`, `False` with a valid counterexample, or `Unknown`) and never dies on a valid Schema and expression.
- **Minimal counterexample:**
  ```ts
  const S = Schema.Struct({ s: Schema.String })
  const E = Path.from(S)
  // Prove.invariant(S, Ord.lt(Str.len(E.s), 1e12))
  // => dies with RangeError: Invalid string length at packages/metakit/src/prove/witness.ts:49
  // (Also hit in generated search on `-str.len(sRaw) < nRaw`.)
  ```
- **Cause:** `packages/metakit/src/prove/witness.ts:46-50` (`witnessText`) calls `#${code}`.padEnd(size, '_')` for whatever integer `size` Z3 assigns to `strLen` (e.g. `1e12`), without checking a length cap; `solve.ts:318` wraps solver errors in `Effect.orDie`, crashing the call.
- **Recommended fix:** Cap materializable string lengths in `packages/metakit/src/prove/witness.ts:46-50` (returning `Option.none()` past a safe bound such as `65_536` so `refute` returns `Unknown('unreplayed')` instead of throwing, or optionally re-solving with a bounded length preference first).

---

## What held

Across **8,117 cases** (95 targeted + 5,610 seeded generated + 2,412 seeded adversarial):

- **Integer arithmetic, division, remainder, and `num.mulScaled` (non-zero divisors & safe integer range):** All 5 rounding modes of `num.div` (`floor`, `ceiling`, `toward-zero`, `half-even`, `half-away-from-zero`), `num.rem`, large literal divisors (`3_000_000_000`, `Number.MAX_SAFE_INTEGER`), and `num.mulScaled` across positive, zero, and negative shifts held across all `Abstract` and `Prove` checks (0 disagreements outside `onZero: 'null'`, H1).
- **Empty-list folds (`isMaxLength(0)`):** All 8 targeted checks (`Arr.min`, `Arr.max`, `Arr.sum`, `Arr.every`, `Arr.any`, `Arr.count`, both `True` and `False` with valid witnesses) and all generated empty-list cases held.
- **Keyed lists (`Arr.keyed`):** Bounded `Arr.every` invariant and both bounded and unbounded (`perRow`) invalid `Transition.patch` refutations held with replayed witnesses.
- **Calendar time (`Time.addDays`, `Time.daysBetween`, `Time.addMonths`, `Time.startOfMonth`, `Time.overlaps`):** Calendar-boundary overflow in `addMonths` and non-integer `Schema.Finite` inputs to `overlaps` safely returned `Unknown`; safe day arithmetic held across generated cases.
- **Zone / Interval arithmetic (`Zone`, `Interval`, `directedAdd`, `mul`, `nextUp`/`nextDown`) and three-valued Kleene logic (`bool.and`, `bool.or`, `bool.not`, `eq.equals`, `eq.among`, `Opt.isNone`, `Opt.getOrElse`):** 2,500 random `Abstract.checkInvariant` cases, 2,500 random `Abstract.facts` (`decide`, `constant`, `narrow`) cases, 1,500 `Expr.specialize` + `Abstract.facts` cases, and 400 random `Policy` cases held with 0 failures outside the specific Highs above.
- **Machines with placements (`Machine.compose` + `Machine.lift` into `Schema.NullOr`, `Machine.states` with lifted child machine and `Machine.each`):** `Prove.machine` never proved a broken lifted child transition (`breakIt`, `badDec`) `True` and never falsely refuted a valid lifted transition (`goodInc`).
- **`Option<NullOr<Int>>` and `NullOr<Option<Int>>`:** Held cleanly (only nested `Option<Option<Int>>` failed in Z3, H15).
- **`Prove.fn` with union return Schema + `If` branches:** Safely returned `Unknown`.
- **`Arr.has(['\0'], null)` and `Arr.has(strArr, null)`:** Safely returned `Unknown` (only `Arr.has([NaN], null)` failed, H14).
