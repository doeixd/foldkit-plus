# Soundness review: footprints, fifth (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `b93dec13f` (fresh pass after fourth footprint soundness fixes `258ccbb3a`, `3c71b3033`, `3762c1cf2`, `9a57ab6db` and subsequent core/HoldPlan fixes through `58ac64bc6`)
- **Reviewer:** Gemini 4 Neon (fresh soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-footprints5/probe-01-targeted.ts` through `probe-06-verify-all-highs-and-extra.ts`
- **Verdict:** **5 Highs** across **54,898** checks (43,520 generated `Graph.disjoint` / `Expr.reads` / partial-environment `Expr.residualize` / transition-to-transition disjointness / `Machine.states` + `Graph.analyze` checks; 5,500 Proxy-instrumented physical read-coverage and `must`-read checks across expressions and `Transition.step`; 1,320 generated `stepObserved` / `applyObserved` / `LoweredObserved` / `footprint.writes` checks; 2,980 generated `Pairs.commutes` & `Pairs.idempotent` checks; 1,540 generated `Compile.transition` vs `Compile.source` checks; and 38 targeted & verification checks). **W12 item 3 gate: BLOCKED** (may start only after Highs reach 0 on a fresh pass).

---

## High findings

### H1 — `Machine.applyObserved` and `LoweredObserved.applyObserved` corrupt plain `Schema.Array` values into `Set`s — even when `{ schema }` or `{ plan }` is passed — whenever `rebuildHeld` / `rebuildExisting` runs on top of a Schema-hydrated value

- **Claim:** Replaying `Machine.stepObserved`'s writes on the pre-step state via `Machine.applyObserved(before, obs.writes, { schema })` and `LoweredObserved.applyObserved(before, writes, { plan })` reproduces `Transition.step`'s post-step state (`packages/metakit/src/transitionObserve.ts:282-291`, `packages/metakit/src/loweredObserved.ts:523-530`).
- **Minimal counterexamples:**
  - **Witness 1 (union discriminated by a field other than `_tag`, switching `Sets.of` to plain `Schema.Array`):**
    - `SetBox = Schema.Struct({ kind: Schema.Literal('set'), data: Sets.of(Schema.Int) })`
    - `ArrBox = Schema.Struct({ kind: Schema.Literal('arr'), data: Schema.Array(Schema.Int) })`
    - `State = Schema.Struct({ box: Schema.Union([SetBox, ArrBox]) })`
    - `T = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.box, { kind: 'arr', data: [2, 2] })] })`
    - On `s0 = { box: { kind: 'set', data: new Set([1]) } }`:
      - `Transition.step(T, s0, {})` yields `{ box: { kind: 'arr', data: [2, 2] } }` (`Array.isArray(data) === true`, `Schema.is(State) === true`).
      - `Machine.applyObserved(s0, obs.writes, { schema: State })` yields `{ box: { kind: 'arr', data: Set(1) { 2 } } }` (`data instanceof Set === true`, duplicate `2` dropped, **`Schema.is(State) === false`**).
      - `LoweredObserved.applyObserved(s0, jsonWrites, { plan: observedPlanOf(State) })` likewise yields `{ box: { kind: 'arr', data: Set(1) { 2 } } }`.
  - **Witness 2 (`Schema.TupleWithRest` mixing `Sets.of` and `Schema.Array` across a length-changing write):**
    - `StateT = Schema.Struct({ tup: Schema.TupleWithRest(Schema.Tuple([Sets.of(Schema.Int)]), [Schema.Array(Schema.Int)]) })`
    - `TT = Transition.make({ state: StateT, input: Schema.Struct({}), apply: ({ state }) => [Transition.append(state.tup, [4, 4])] })`
    - On `s0T = { tup: [new Set([1]), [2, 2]] }`:
      - `Transition.step(TT, s0T, {})` yields `{ tup: [Set(1) { 1 }, [2, 2], [4, 4]] }`.
      - Both `Machine.applyObserved(s0T, obs.writes, { schema: StateT })` and `LoweredObserved.applyObserved(s0T, jsonWrites, { plan: observedPlanOf(StateT) })` yield **`{ tup: [Set(1) { 1 }, Set(1) { 2 }, Set(1) { 4 }] }`**, corrupting both untouched rest element `[2, 2]` and appended `[4, 4]` into `Set`s.
  - **Witness 3 (`Schema.Array` of a `kind`-discriminated union across `Transition.append`):**
    - `StateU = Schema.Struct({ items: Schema.Array(Schema.Union([SetBox, ArrBox])) })` with `s0U = { items: [{ kind: 'set', data: new Set([1]) }, { kind: 'arr', data: [2, 2] }] }` appending `{ kind: 'arr', data: [3, 3] }`: both `Machine.applyObserved(..., { schema: StateU })` and `LoweredObserved.applyObserved(..., { plan })` convert `items[1].data` and `items[2].data` into `Set`s.
- **Cause:**
  1. In `packages/metakit/src/transitionObserve.ts:348-350` (and `withField` at lines `229-232`), `applyObserved` runs `rebuildHeld(prior, held)` unconditionally *after* `holdInterp(base, subPlan)`, even when a Schema/plan was supplied (`plan !== undefined`).
  2. In `packages/metakit/src/loweredObserved.ts:596-598` (and `withField` at lines `191-194`), `LoweredObserved.applyObserved` identically runs `rebuildExisting(prior, held)` unconditionally *after* `hold(normalized, subPlan)`.
  3. Because `rebuildHeld` (`packages/metakit/src/transitionObserveSchema.ts:176-184, 579-620`) and `rebuildExisting` (`packages/metakit/src/loweredObserved.ts:326-334, 457-500`) treat any two records without differing `_tag` as the same variant (`sameVariant`) and broadcast every element's held template across all elements of a length-changed array, they overwrite plain arrays with `Set`s even when the authoritative Schema plan already hydrated the value.
- **Recommended fix:**
  - When `plan !== undefined` in `packages/metakit/src/transitionObserve.ts:229-232, 348-350` and `packages/metakit/src/loweredObserved.ts:191-194, 596-598`, trust the Schema plan directly (`subPlan === undefined ? base : holdInterp(base, subPlan)` / `subPlan === undefined ? normalized : hold(normalized, subPlan)`) and do **not** run heuristic `rebuildHeld` / `rebuildExisting` over the result. (For the schema-less path where `plan === undefined`, tighten `sameVariant` so differing literal/scalar discriminant fields or differing key sets do not match, and avoid broadcasting `Set`/`Keyed` templates across heterogeneous array elements.)

---

### H2 — `Pairs.idempotent` returns `Verdict.True` on `Transition.patchWhere` writing an unscreened `Path` (e.g. `Schema.String` admitting NUL or `Schema.Number` admitting `NaN`) into a field read by its selection, where run 1 succeeds and run 2 refuses

- **Claim:** `Pairs.idempotent(T)` returning `Verdict.True` implies running `T` twice in a row with the same input and supplied values leaves the same state (and same refusal) as running `T` once (`packages/metakit/src/transitionCommutes.ts:106-119`).
- **Minimal counterexamples:**
  - **Witness 1 (NUL in `Schema.String` written into a `Text.wellFormed` row field):**
    - `Row = Schema.Struct({ id: Text.wellFormed, tag: Text.wellFormed })`
    - `State = Schema.Struct({ rows: Schema.Array(Row) })`
    - `T = Transition.make({ state: State, input: Schema.Struct({ bad: Schema.String }), apply: ({ state, input }) => [Transition.patchWhere(state.rows, r => Eq.is(r.tag, 'a'), () => ({ tag: input.bad }))] })`
    - `Pairs.idempotent(T)` returns **`Verdict.True`**.
    - Yet on Schema-valid `s0 = { rows: [{ id: '1', tag: 'a' }] }` and Schema-valid `input = { bad: 'x\0y' }`:
      - **Run 1 (`Transition.step(T, s0, input)`):** **succeeds** (`{ rows: [{ id: '1', tag: 'x\0y' }] }`).
      - **Run 2 (`Transition.step(T, s1, input)`):** **refused** (`Evaluation`: `Refusal('unportable', 'eq.is', 'text holding a NUL character, which Postgres cannot store')`).
  - **Witness 2 (`NaN` in `Schema.Number` written into a `Schema.Int` row field):**
    - `RowN = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int })`, `StateN = Schema.Struct({ rows: Schema.Array(RowN) })`
    - `TN = Transition.make({ state: StateN, input: Schema.Struct({ bad: Schema.Number }), apply: ({ state, input }) => [Transition.patchWhere(state.rows, r => Eq.is(r.qty, 0), () => ({ qty: input.bad }))] })`
    - `Pairs.idempotent(TN)` returns **`Verdict.True`**.
    - On `s0N = { rows: [{ id: '1', qty: 0 }] }`, `input = { bad: Number.NaN }`: Run 1 **succeeds** (`qty: NaN`), Run 2 **refuses** (`Evaluation`: `Refusal('non-finite', 'eq.is', ...)`).
- **Cause:**
  - `packages/metakit/src/transitionWrites.ts:310-314` (`steady` -> `patchSteady`) exempts every `Node.Path` RHS from `Facts.cannotRefuse(body)`:
    ```ts
    setBodies(set).every(body => Node.$is('Path')(body) || Facts.cannotRefuse(body))
    ```
  - When `Pairs.idempotent` (`packages/metakit/src/transitionCommutes.ts:161`) checks `touches(elementFieldsRead(write), fieldsSet(write)) && !steady(write)`, `test` (`Eq.is(r.tag, 'a')`) passes `Facts.cannotRefuse` based on the pre-state row Schema (`Text.wellFormed`), and `steady` skips checking whether the written `Path` (`input.bad`, typed `Schema.String` or `Schema.Number`) can introduce a value (`NUL`, `NaN`) that refuses `test` on the second run.
- **Recommended fix:**
  - In `packages/metakit/src/transitionWrites.ts:312` (or when `touches(elementFieldsRead(write), fieldsSet(write))` in `packages/metakit/src/transitionCommutes.ts:161`), require `Facts.cannotRefuse(body)` for every written field that `elementFieldsRead(write)` reads (not skipping `Node.$is('Path')(body)`), so an input or state path whose Schema admits NUL text or `NaN` cannot make `steady` return `true` when that field is compared by the selection on a second run.

---

### H3 — `Compile.transition` accepts `Arr.keyed` lists inside `Schema.Tuple`, `Schema.Array`, and `Schema.Record`, yet in-process `Compile` (and for `Array`/`Record`, `Compile.source` lowered JS too) refuses with `ill-typed: expected a list, got object` where `Transition.step` succeeds

- **Claim:** `Compile.transition` either refuses with `Unlowerable` or produces in-process and `Compile.source` lowered steps that agree with `Transition.step` on page-held `Held<State>` inputs (`packages/metakit/src/compileStep.ts:1-8, 136-145`).
- **Minimal counterexamples:**
  - **Witness 1 (`Schema.Tuple([Items])` — in-process `Compile` refuses while `Transition.step` and `Compile.source` succeed):**
    - `Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.id)`
    - `StateTup = Schema.Struct({ tup: Schema.Tuple([Items]) })`
    - `TTup = Transition.make({ state: StateTup, input: Schema.Struct({}), apply: ({ state }) => [Transition.patch(state.tup[0], '1', r => ({ v: Num.add(r.v, 1) }))] })`
    - `Compile.transition(TTup)` succeeds without throwing `Unlowerable`.
    - On `pageState = { tup: [Lowered.keyed('id', [{ id: '1', v: 10 }])] }`:
      - `Transition.step(TTup, interpState, {})`: **succeeds** (`v === 11`).
      - Evaluated `Compile.source(Compile.transition(TTup))(pageState, {})`: **succeeds** (`ok: true`, `v === 11`, `writes: [['tup', '0']]`).
      - In-process `Compile.transition(TTup)(pageState, {})`: **refuses** (`ok: false`, `why: { _tag: 'Evaluation', refusal: Refusal('ill-typed', 'rows.patch', 'expected a list, got object') }`).
  - **Witness 2 (`Schema.Record(Schema.String, Items)` and `Schema.Array(Schema.Struct({ gid: ..., items: Items }))` — BOTH in-process `Compile` AND `Compile.source` refuse where `Transition.step` succeeds):**
    - `StateRec = Schema.Struct({ dict: Schema.Record(Schema.String, Items) })`
    - `TRec = Transition.make({ state: StateRec, input: Schema.Struct({}), apply: ({ state }) => [Transition.patch(state.dict.a, '1', r => ({ v: Num.add(r.v, 1) }))] })`
    - `Compile.transition(TRec)` succeeds without throwing `Unlowerable`, emitting `patch(rows("patch", t0), ...)` instead of `keyedRows`.
    - On `pageState = { dict: { a: Lowered.keyed('id', [{ id: '1', v: 10 }]) } }`:
      - `Transition.step(TRec, interpState, {})`: **succeeds** (`v === 11`).
      - In-process `Compile.transition(TRec)(pageState, {})`: **refuses** (`Evaluation`, `rows.patch: expected a list, got object`).
      - Evaluated `Compile.source(Compile.transition(TRec))(pageState, {})`: **refuses** (`Evaluation`, `rows.patch: expected a list, got object`).
    - Same failure occurs for a guard `Arr.any(state.dict.a, r => Eq.is(r.id, '1'))` (`GuardRefused`, `rows.any: expected a list, got object`) and for `Schema.Array(Group)` patching `state.arr[0].items`.
- **Cause:**
  1. `packages/metakit/src/compileHeld.ts:46-63, 412-435` (`placesIn` / `keyedPlaces` / `holding`): when `stateAst` holds no `Option`, `holding` converts `KeyedTable` -> `Keyed` only at `keyedPlaces(stateAst)`, which uses `holdsOf(ast, [])` (the 3-variant `Keyed | Fields | Variants` subset) and skips `Tuple`, `Array`, and `Record` index signatures. Consequently, in-process `Compile` hands raw `KeyedTable`s (where `isHeldList` is `false`) to `Transition.step`.
  2. `packages/metakit/src/compileRows.ts:30-47, 145-150` (`keyedField`, `eitherList`, `lowerRows`): `keyedField` checks only `declaredKeyOfNode(source)` (the path's own `source.ast`, which is `Option.none()` for indexed `Array`/`Record` paths like `state.dict.a` and `state.arr[0].items`) rather than `sourceAsts(scope, source)`, and `eitherList` falls back to `scope.mayBeKeyed(node.segments)` (`packages/metakit/src/compileLower.ts:72-84, 143, 190`), which likewise walks only the 3-variant `Holds` subset and misses `Array` and `Record` index signatures. Lowered JS therefore emits `rows(...)` instead of `keyedRows(...)`.
- **Recommended fix:**
  - In `packages/metakit/src/compileHeld.ts:412-441` (`holding`), convert `KeyedTable` -> `Keyed` through `toInterpretedByAst(ast, state)` whenever `ast` can hold a `Keyed` list anywhere (including `Tuple`, `Array`, `Record`, and nested `Keyed`), not only `keyedPlaces`.
  - In `packages/metakit/src/compileRows.ts:31-36, 145-150`, derive `declared` and `keyed` from `sourceAsts(scope, source)` (checking `keyDeclarationOfAst` across resolved leaf ASTs) and widen `mayBeKeyed` (`compileLower.ts:72-84`) to walk `HoldPlan` (`Array`, `Fields.rest`, `Option`, `Union`, `Keyed.row`) or refuse with `Unlowerable` where lowered JS cannot read a `KeyedTable`.

---

### H4 — `Compile.expr` in-process refuses every expression over a `KeyedTable` (`Held<Env>`) while `Compile.source` succeeds

- **Claim:** `Compile.expr(expression)` returns a function `(env: Held<Env>) => Lowered.Answer<Held<A>>` whose in-process execution agrees with `Compile.source` on `Held<Env>` (where keyed lists are held as `KeyedTable`s via `Lowered.keyed`) (`packages/metakit/src/compileStep.ts:4-8, 52-53, 189-201`).
- **Minimal counterexample:**
  - `Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.id)`
  - `State = Schema.Struct({ items: Items })`, `p = Path.from(State)`
  - `expr = Arr.any(p.items, r => Eq.is(r.id, '1'))`
  - `compiled = Compile.expr(expr)`
  - On `pageEnv = { items: Lowered.keyed('id', [{ id: '1', v: 10 }]) }` (`Held<typeof State.Type>`):
    - Evaluated `Compile.source(compiled)(pageEnv)`: **`{ ok: true, value: true }`**.
    - In-process `compiled(pageEnv)`: **`{ ok: false, refusal: Refusal('ill-typed', 'rows.any', 'expected a list, got object') }`**.
- **Cause:**
  - `packages/metakit/src/compileStep.ts:190-200` (`Compile.expr`) converts only `optionPaths` (`readExprEnv(optionPaths, env)`, `packages/metakit/src/compileHeld.ts:443-484`) before calling `evalNode(expression.node, ...)`; it never wraps `KeyedTable` values in `env` into `Keyed` via `fromTable`. Because `evalNode` checks `isHeldList` (which is `false` for a plain `KeyedTable`), every fold over a `KeyedTable` refuses with `ill-typed`.
- **Recommended fix:**
  - In `packages/metakit/src/compileHeld.ts:443-484` and `packages/metakit/src/compileStep.ts:190-200`, walk `expression.node` for unbound keyed-list paths (or convert any `isTable(v) && !isKeyed(v)` encountered in `env` at read paths to `fromTable(v)`) before calling `evalNode`, matching `Compile.transition`'s `holding`.

---

### H5 — `Compile.source` lowered JS for structured `Transition.setAt` skips the row's `HoldPlan`, dropping `Option` wrapping and nested `KeyedTable` holding where `Transition.step` and in-process `Compile` hold them

- **Claim:** `Compile.transition` either refuses with `Unlowerable` or produces `Compile.source` lowered JS whose post-step state agrees with `Transition.step` and in-process `Compile.transition` (`packages/metakit/src/compileStep.ts:1-8, 136-145`).
- **Minimal counterexample:**
  - `Sub = Schema.Struct({ sid: Text.wellFormed, n: Schema.Int })`, `Subs = Arr.keyed(Sub, s => s.sid)`
  - `Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, note: Schema.Option(Text.wellFormed), subs: Subs })`
  - `Rows = Arr.keyed(Row, Key.by(r => [r.org, r.seq]))`, `State = Schema.Struct({ rows: Rows })`
  - `T = Transition.make({ state: State, input: Schema.Struct({ row: Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, note: Schema.NullOr(Text.wellFormed), subs: Schema.Array(Sub) }) }), apply: ({ state, input }) => [Transition.setAt(state.rows, 0, input.row)] })`
  - `Compile.transition(T)` succeeds without throwing `Unlowerable`.
  - On `sPage = { rows: Keyed.make(Rows, [{ org: 'a', seq: 1, note: { _tag: 'Some', value: 'hi' }, subs: Lowered.keyed('sid', [{ sid: 's1', n: 1 }]) }]) }` and `inp = { row: { org: 'b', seq: 2, note: 'yo', subs: [{ sid: 's2', n: 2 }] } }`:
    - `Transition.step` / in-process `Compile.transition(T)(sPage, inp)`: row 0 has **`note: { _tag: 'Some', value: 'yo' }`** and **`Lowered.isTable(row.subs) === true`**.
    - Evaluated `Compile.source(Compile.transition(T))(sPage, inp)`: row 0 has **`note: 'yo'`** (bare string, not a `PlainOption`) and **`Lowered.isTable(row.subs) === false`** (plain array, not a `KeyedTable`).
- **Cause:**
  1. `packages/metakit/src/compileLower.ts:255-262` sets `alreadyHeldKeyed = true` because `sameStateList(arr.with(state.rows, ...), ['rows'])` (`packages/metakit/src/compileNode.ts:127-130`) returns `true`, which skips applying the write-level `hold(..., holdPlan)` even when `holdPlan.row` is `Some(...)`.
  2. `packages/metakit/src/compileNode.ts:455-462` lowers structured `arr.with` to `ks_setAt(list, declaration.id, lower(scope, selector), lower(scope, third))` without applying the element `HoldPlan` to `third` (unlike `arr.append` at lines `423-433`, which does apply `compileHoldPlan(rowAst, [])`).
- **Recommended fix:**
  - In `packages/metakit/src/compileNode.ts:455-462`, compile the row element `HoldPlan` (`compileHoldPlan(rowAst, [])` from `listElementAsts(sourceAsts(scope, list))`, matching `arr.append` at lines `423-433`), refuse if unlowerable (e.g. `Sets.of` or `Option`-keyed), and wrap `lower(scope, third)` in `hold(..., printed)` before passing it to `ks_setAt`.

---

## What held, and over how many cases

1. **Seeded generated `Graph.disjoint`, `Expr.reads`, partial-environment `Expr.residualize`, transition-to-transition disjointness, and `Machine.states` + `Graph.analyze` search (`probe-04-fuzz-disjoint-and-reads.ts`, seed `2026120751`):**
   - **19,115** admitted `Graph.disjoint` checks and **18,418** admitted `Expr.reads` / `Graph.writesOverlapReads` checks across **37** transitions (`patch` scalar/dynamic/tags/rename, `patchWhere`, `remove`, `insert`, `append`, `move`, `setAt`, `Option(Arr.keyed)`, `NullOr(Arr.keyed)`, `Option`-keyed `rows` with `Some`/`None`/rename-to-`None`, structured struct `Key.by` & single-field tuple `Key.by` patches/renames/`setAt`, plain array patch/`setAt`, `Sets.of` `include`/`exclude`, `Tuple` `setAt`, `NullOr(Tuple)`, `Transition.lift`, `Transition.replace`, `Machine.each` single/nullable-sub/rename/opaque-optionalKey-delete & 2-level nested, `Transition.lift([], Machine.each)`, `Transition.opaque`) × **300** randomly generated derived terms up to depth 4 (`byKey`, `find`, `keep` positive/negated/conjunctive/`If`-pin, inner `Rows(patch)` non-key & key rename, `Arr.with`, `Arr.at`, `Arr.isEmpty`, `Arr.has`, `Arr.reduce` with custom commutative monoid, `sum`, `min`, `max`, `count`, `any`, `every`, `Rec.get`/`pick`/`omit`/`with`/`merge` over `byKey`, `Sets.*`, `For.sum`/`count`/`first` over `For.fields`/`For.range`/`Tuple`/`NullOr(Tuple)`, `Expr.when`/`Expr.match`/`Opt.getOrElse` choosing between lists and nested values) × **35** random Schema-valid states with edge values (`[]`, `null`, `Option.none()`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`): **0 failures**.
   - **2,000** partial-environment `Expr.residualize` + `Graph.readsOf(residual)` + `Graph.access` (`Untouched`) completion checks: **0 failures**.
   - **2,475** transition-to-transition `Graph.disjoint` commutativity checks: **0 failures**.
   - **1,512** `Machine.states` (stay, switch, `when`, `choose`, child machine, `Machine.each` inside states) + `Graph.analyze` (`affectedBy`) checks: **0 failures**.
2. **Strict Proxy-instrumented physical read-coverage and `must`-read accuracy checks (`probe-05` seed `2026120752`, `probe-06` seed `2026120753`):**
   - **4,000** Proxy-instrumented expression evaluations (20 expression shapes × 200 random states): **0 uncovered physical reads** and **0 false `must` reads**.
   - **1,500** Proxy-instrumented `Transition.step` executions (guards with `bool.and`, conditional `emits`, `input` & `supplied` with required and `optionalKey` fields, nullable ancestors, tagged union variant writes, `Transition.lift` over nullable sub-struct): **0 false `must` reads**.
3. **Observed writes, replay, and `Transition.footprint.writes` coverage (`probe-05` seed `2026120752`, `probe-02`):**
   - **1,320** generated `Machine.stepObserved` + `ObservedWrite` Schema validation + `Transition.footprint.writes` coverage + `Machine.applyObserved` (in-memory & JSON with `{ schema }`) + `LoweredObserved.applyObserved` (with `{ plan }`) checks across 11 transitions (including `-0`, `NaN`, `Infinity`, `-Infinity`, `Option`, `optionalKey`, wire-sentinel `_id` collisions, scalar & structured `Key.by` key renames, `Sets.of`, plain array `append`/`remove`): **0 failures** outside H1.
   - Targeted checks on structured `setAt` with `-0` index and `Machine.each` opaque `optionalKey` deletion replay: **0 failures**.
4. **Generated `Pairs.commutes` & `Pairs.idempotent` search (`probe-05` seed `2026120752`, `probe-02`):**
   - **2,980** generated `Pairs.idempotent` & `Pairs.commutes` step checks across 13 transitions × 20 states, plus targeted checks on structured `Key.by` `patch` vs `patchWhere`/`patch` key renames and `Union(Int, Number)` `add`: **0 failures** outside H2.
5. **Generated `Compile.transition` vs `Compile.source` agreement (`probe-06` seed `2026120753`):**
   - **1,540** generated in-process `Compile.transition` vs evaluated `Compile.source` lowered JS agreement checks across 7 transitions (scalar & structured `Key.by` `patch`/rename/`remove`/`append`/`setAt` with `Rec.make`, `Option`, `NullOr` ancestor) × 220 page states: **0 failures** outside H3, H4, H5.
6. **Targeted `Graph.disjoint` / `Graph.readsOf` checks (`probe-01`, `probe-02`):**
   - Single-field structured `Key.by(r => r.key)` (tuple & struct) and nested tuple `Key.by(r => [r.k1, r.k2])`, `Option(Arr.keyed)` pinned patch vs pinned sum, `Arr.with` inside `Arr.byKey` vs key rename, and union of two differently-keyed lists (`ById | ByCode`): **0 failures**.
