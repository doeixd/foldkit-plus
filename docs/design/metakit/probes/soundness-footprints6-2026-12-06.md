# Soundness review: footprints, sixth (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `17ac4b936` (fresh pass after the fifth footprint soundness fixes `f2d95b1ef`, `b90c492d4`, `7c28d1e2b` and third machine soundness fixes `fb9346e12` to `73f04218e`)
- **Reviewer:** Gemini 4 Neon (fresh soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-footprints6/probe-01-targeted.ts` through `probe-06-verify-all-highs-and-extra.ts`
- **Verdict:** **6 Highs** across **493,813** checks (**240,735** generated `Graph.disjoint` checks; **239,988** generated `Expr.reads` / `Graph.writesOverlapReads` checks; **2,000** partial-environment `Expr.residualize` + `Graph.readsOf(residual)` + `Graph.access(Untouched)` completion checks; **2,000** strict Proxy-instrumented expression read-coverage & `must`-read accuracy checks; **1,600** Proxy-instrumented `Transition.step` `must`-read accuracy checks; **2,200** generated `Machine.stepObserved` / `Machine.applyObserved` / `LoweredObserved.applyObserved` checks; **2,000** generated `Compile.transition` vs `Machine.stepObserved` state, refusal, and `writes` agreement checks; **3,225** generated `Pairs.idempotent` & `Pairs.commutes` checks; and **65** targeted & verification checks). **W12 item 3 gate: BLOCKED** (may start only after Highs reach 0 on a fresh pass).

---

## High findings

### H1 — `observedPlanOf` / `fromHoldPlan` drops `onlyIfOption: true`, so `Machine.applyObserved(..., { schema })` corrupts plain `{ _tag: 'Some', value }` and `{ _tag: 'None' }` structs unioned with `Schema.Option` into live Effect `Option`s

- **Claim:** Replaying `Machine.stepObserved`'s writes via `Machine.applyObserved(before, writes, { schema })` reproduces `Transition.step`'s post-step state (`packages/metakit/src/transitionObserve.ts:283-293`).
- **Minimal counterexample:**
  - `PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })`
  - `PlainNone = Schema.Struct({ _tag: Schema.Literal('None') })`
  - `State = Schema.Struct({ x: Schema.Union([PlainSome, Schema.Option(Schema.String)]), z: Schema.Union([PlainNone, Schema.Option(Schema.Int)]), y: Schema.Int })`
  - `T = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.y, Num.add(state.y, 1))] })`
  - On Schema-valid `s0 = { x: { _tag: 'Some', value: 42 }, z: { _tag: 'None' }, y: 0 }` (`Schema.is(State)(s0) === true`):
    - `Transition.step(T, s0, {})` leaves `x: { _tag: 'Some', value: 42 }` (`Option.isOption(stepState.x) === false`), `z: { _tag: 'None' }` (`Option.isOption(stepState.z) === false`), and `Expr.evaluate(Path.make(['x', 'value']), stepState) === 42`.
    - `Machine.applyObserved(s0, obs.writes, { schema: State })` turns both untouched fields into live Effect `Option`s (`Option.isOption(rep.x) === true`, `Option.isOption(rep.z) === true`), and `Expr.evaluate(Path.make(['x', 'value']), rep)` returns **`null`** instead of `42`.
    - The same corruption occurs when `T` explicitly writes `state.x` to `{ _tag: 'Some', value: 99 }`: `Transition.step` keeps it as a plain struct (`onlyIfOption: true` in `applyOptionPlan`), whereas `Machine.applyObserved(..., { schema: State })` converts it to `Option.some(99)`.
- **Cause:**
  - `packages/metakit/src/transitionObservePlan.ts:47-50` (`fromHoldPlan`) discards `onlyIfOption: true` when projecting `HoldPlan.Option` into `ObservedPlan`:
    ```ts
    Option: ({ inner }): ObservedPlan => {
      const sub = Option.isSome(inner) ? fromHoldPlan(inner.value) : undefined
      return sub === undefined ? { _tag: 'Option' } : { _tag: 'Option', inner: sub }
    },
    ```
  - `holdInterp` (`packages/metakit/src/transitionObservePlan.ts:269-292`) then matches `isPlainSome(value)` / `isPlainNone(value)` unconditionally (both when hydrating `start` at `transitionObserve.ts:303` and on every write), converting plain user structs whose `_tag` is `'Some'` or `'None'` into Effect `Option`s.
- **Recommended fix:**
  - Preserve `onlyIfOption?: true` on `ObservedPlan`'s `Option` variant (`packages/metakit/src/loweredObservedTable.ts:46` and `packages/metakit/src/transitionObservePlan.ts:47-50`). In `holdInterp` (`transitionObservePlan.ts:269-292`), when `plan.onlyIfOption === true`, only hydrate explicit Effect `Option` containers (`Option.isOption(value)` or `isJsonEffectSome`/`isJsonEffectNone` with `_id: 'Option'`), never plain `{ _tag: 'Some' | 'None' }` structs.

---

### H2 — `observedPlanOf` / `fromHoldPlan` drops `Set.element`, leaving unhydrated plain objects inside `Sets.of(Schema.Option(...))` on JSON replay in both `Machine.applyObserved` and `LoweredObserved.applyObserved`

- **Claim:** Replaying JSON-roundtripped `Machine.stepObserved` writes via `Machine.applyObserved(before, jsonWrites, { schema })` and `LoweredObserved.applyObserved(before, jsonWrites, { plan })` hydrates held values according to the state Schema (`packages/metakit/src/transitionObservePlan.ts:1-6, 120-123`).
- **Minimal counterexample:**
  - `State = Schema.Struct({ s: Sets.of(Schema.Option(Schema.Int)) })`
  - `T = Transition.make({ state: State, input: Schema.Struct({ s: Sets.of(Schema.Option(Schema.Int)) }), apply: ({ state, input }) => [Transition.set(state.s, input.s)] })`
  - On `s0 = { s: new Set([Option.some(1)]) }` and `input = { s: new Set([Option.some(2), Option.none()]) }`:
    - `Transition.step(T, s0, input)` yields `s: Set { Option.none(), Option.some(2) }` (`Schema.is(State)(stepState) === true`).
    - On `jsonWrites = JSON.parse(JSON.stringify(obs.writes))`:
      - `Machine.applyObserved(s0, jsonWrites, { schema: State })` yields `s: Set { { _id: 'Option', _tag: 'None' }, { _id: 'Option', _tag: 'Some', value: 2 } }` — plain JSON objects instead of Effect `Option`s, **`Schema.is(State)(repInterp) === false`**.
      - `LoweredObserved.applyObserved(sPage, jsonWrites, { plan: observedPlanOf(State) })` likewise leaves `{ _id: 'Option', _tag: 'None' }` and `{ _id: 'Option', _tag: 'Some', value: 2 }` instead of cold-page plain `Option`s `{ _tag: 'None' }` / `{ _tag: 'Some', value: 2 }`.
- **Cause:**
  - `HoldPlan.Set` (`packages/metakit/src/writeHolds.ts:39-42`, compiled in `writeHoldsOf.ts:242-245`) carries `element: Option.Option<HoldPlan>`, but `fromHoldPlan` (`packages/metakit/src/transitionObservePlan.ts:51`) drops it:
    ```ts
    Set: (): ObservedPlan => ({ _tag: 'Set' }),
    ```
  - Neither `holdInterp` (`transitionObservePlan.ts:257-258`) nor `LoweredObserved`'s `hold` (`loweredObservedTable.ts:45, 490-491`) hydrates set elements through an `element` sub-plan.
- **Recommended fix:**
  - Add `readonly element?: ObservedPlan | undefined` to `ObservedPlan`'s `Set` variant (`packages/metakit/src/loweredObservedTable.ts:45`), project `Set.element` in `fromHoldPlan` (`packages/metakit/src/transitionObservePlan.ts:51`), and hydrate elements through `plan.element` in both `holdInterp` (`transitionObservePlan.ts:257-258`) and `hold` (`loweredObservedTable.ts:490-491`), matching `applySetPlan` (`packages/metakit/src/writeHolds.ts:263-295`).

---

### H3 — `Compile.expr` ignores the root Schema carried by `Path` nodes, silently returning `null` for reads through `Option` ancestors and refusing `KeyedTable` folds inside `Schema.Record` and `Schema.Array`

- **Claim:** `Compile.expr(expression)` returns a function `(env: Held<Env>) => Lowered.Answer<Held<A>>` that agrees with `Expr.evaluate` on `Held<Env>` (where `Option`s are plain `{ _tag: 'None' | 'Some' }` and keyed lists are `KeyedTable`s) (`packages/metakit/src/compileStep.ts:2-8, 39, 98-104`).
- **Minimal counterexamples:**
  - **Witness 1 (`Option` ancestor never unwrapped):**
    - `State = Schema.Struct({ box: Schema.Option(Schema.Struct({ x: Schema.Int })) })`, `p = Path.from(State)`
    - `expr = Num.add(p.box.x, 1)`
    - `Expr.evaluate(expr, { box: Option.some({ x: 10 }) })` returns **`11`**.
    - `Compile.expr(expr)({ box: { _tag: 'Some', value: { x: 10 } } })` returns **`{ ok: true, value: null }`** (lowered JS emits `add(read(at(at(env, "box"), "x")), 1)` without unwrapping `env.box`).
    - Same failure for `Arr.any(p.box.items, r => Eq.is(r.id, '1'))` on `box: Schema.Option(Schema.Struct({ items: Items }))`: `Expr.evaluate` returns `true`, `Compile.expr` returns `{ ok: true, value: null }`.
  - **Witness 2 (`KeyedTable` inside `Schema.Record`):**
    - `Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.id)`
    - `StateRec = Schema.Struct({ dict: Schema.Record(Schema.String, Items) })`, `pRec = Path.from(StateRec)`
    - `exprRec = Arr.any(pRec.dict.a, r => Eq.is(r.id, '1'))`
    - `Expr.evaluate(exprRec, { dict: { a: Keyed.make(Items, [{ id: '1', v: 5 }]) } })` returns **`true`**.
    - `Compile.expr(exprRec)({ dict: { a: Lowered.keyed('id', [{ id: '1', v: 5 }]) } })` refuses with **`{ ok: false, refusal: Refusal('ill-typed', 'rows.any', 'expected a list, got object') }`** (lowered JS emits `rows("any", t0)` instead of `keyedRows`).
  - **Witness 3 (`KeyedTable` inside `Schema.Array`):**
    - `StateArr = Schema.Struct({ groups: Schema.Array(Schema.Struct({ items: Items })) })`, `pArr = Path.from(StateArr)`
    - `exprArr = Arr.any(pArr.groups[0].items, r => Eq.is(r.id, '1'))`
    - `Expr.evaluate` returns **`true`**; `Compile.expr` refuses with **`Refusal('ill-typed', 'rows.any', 'expected a list, got object')`**.
- **Cause:**
  - `packages/metakit/src/compileLower.ts:443-456` (`lowerExpression`) constructs a `Scope` with stubbed Schema callbacks:
    ```ts
    optionSteps: segments => Array<boolean>(segments.length + 1).fill(false),
    rootAst: () => [],
    mayBeKeyed: () => false,
    ```
  - Because `lowerExpression` never recovers the root Schema AST from the expression's `Path` nodes (or `Path.rootOf` / `Path.underOption` metadata), `lowerPath` (`compileNode.ts:509-532`) never unwraps intermediate `Option` segments, and `keyedSourceOf` / `sourceAsts` (`compileRows.ts:103-106, 153-156`) receive `[]` whenever a `Path` through an index signature or array element has `path.ast = Option.none()`.
- **Recommended fix:**
  - Carry the root Schema AST on unbound `PathNode`s (or accept/extract it from `Path` roots in `lowerExpression`, `packages/metakit/src/compileLower.ts:443-456`) and wire `optionSteps`, `rootAst`, and `mayBeKeyed` in `lowerExpression` through `walkAstOptions` and `astMayBeKeyed`, matching `lowerStep` (`compileLower.ts:167-193`). Where an expression was built without a root Schema and traverses an unknown `Option` or `Keyed` container, refuse with `Unlowerable` rather than emitting code that silently returns `null` or `ill-typed`.

---

### H4 — `Pairs.commutes` returns `Verdict.True` (`disjoint-fields`) for two `Transition.patchWhere` writes touching disjoint fields of a composite structured `Key.by` key, where one order refuses `duplicate-key` and leaves a different state than the other

- **Claim:** `Pairs.commutes(a, b)` returning `Verdict.True` implies running `a` and `b` in either order produces the same final state, emitted records, and set of refused steps (`packages/metakit/src/transitionCommutes.ts:50-56`, `packages/metakit/src/pairs.ts:4-11, 274-289`).
- **Minimal counterexample:**
  - `Row = Schema.Struct({ org: Text.wellFormed, seq: Text.wellFormed, a: Schema.Int, b: Schema.Int })`
  - `Rows = Arr.keyed(Row, Key.by(r => [r.org, r.seq]))`, `State = Schema.Struct({ rows: Rows })`
  - `TA = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.patchWhere(state.rows, r => Eq.is(r.a, 1), () => ({ org: 'x' }))] })`
  - `TB = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.patchWhere(state.rows, r => Eq.is(r.b, 1), () => ({ seq: 'y' }))] })`
  - `Pairs.commutes(TA, TB)` returns **`Verdict.True`**.
  - On Schema-valid `s0 = { rows: Keyed.make(Rows, [{ org: 'x', seq: 'q', a: 0, b: 0 }, { org: 'p', seq: 'q', a: 1, b: 1 }]) }`:
    - **Order `TA` then `TB`:** `TA` **refuses** (`Evaluation`: `Refusal('duplicate-key', 'keyed', 'two rows would hold the key "[\"x\",\"q\"]" on field "{\"tuple\":[\"org\",\"seq\"]}"')`); `TB` then succeeds on `s0`, leaving Row 1 as **`{ org: 'p', seq: 'y', a: 1, b: 1 }`** with refused set **`{TA}`**.
    - **Order `TB` then `TA`:** `TB` **succeeds** (Row 1 becomes `{ org: 'p', seq: 'y', a: 1, b: 1 }`); `TA` then **succeeds** (Row 1 becomes **`{ org: 'x', seq: 'y', a: 1, b: 1 }`**) with refused set **`{}`**.
- **Cause:**
  - `packages/metakit/src/transitionWrites.ts:454-461` (`holds` case `'disjoint-fields'`) checks only syntactic disjointness of `fieldsSet` and `elementFieldsRead`:
    ```ts
    case 'disjoint-fields': {
      const [setA, setB] = [fieldsSet(wa), fieldsSet(wb)]
      return (
        !touches(setA, setB) &&
        !touches(elementFieldsRead(wa), setB) &&
        !touches(elementFieldsRead(wb), setA)
      )
    }
    ```
  - Neither `TA` nor `TB` reads the key field written by the other, and `disjoint-fields` never checks whether either write modifies a declared key field of the list (`changesKey` / `changesAnyKey`), even though both writes share the list's composite key uniqueness invariant (`[org, seq]`).
- **Recommended fix:**
  - In `packages/metakit/src/transitionWrites.ts:454-461` (`case 'disjoint-fields'`), return `false` if either `wa` or `wb` modifies a declared key field of the list (using the same `changesKey` / `changesAnyKey` check as `patchSteady` at lines `368-370`), or include all declared key fields of the list in `elementFieldsRead` whenever a write changes any key field.

---

### H5 — `Machine.each` drops `omitNull` when lifting a child's `Transition.replace` over a `Schema.optionalKey` field, writing `null` onto the row (failing its Schema) where the child's own step omits the key

- **Claim:** A placed step of `Machine.each` produces the exact same row state as running the child transition directly on that row (`packages/metakit/src/machineEach.ts:1-4`, `docs/design/metakit/reviews.md`).
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, v: Schema.Int, opt: Schema.optionalKey(Schema.Int) })`
  - `Rows = Arr.keyed(Row, r => r.id)`, `State = Schema.Struct({ rows: Rows })`
  - `childT = Transition.make({ state: Row, input: Schema.Struct({ opt: Schema.NullOr(Schema.Int) }), apply: ({ state, input }) => [Transition.replace(state, Row, { id: state.id, v: Num.add(state.v, 1), opt: input.opt as any })] })`
  - `lifted = Machine.each(Path.from(State).rows, Machine.make({ state: Row, transitions: { rep: childT } })).transitions.rep`
  - On `row0 = { id: '1', v: 10, opt: 5 }`, `s0 = { rows: Keyed.make(Rows, [row0]) }`, and `opt: null`:
    - `Transition.step(childT, row0, { opt: null })` yields **`{ id: '1', v: 11 }`** (`Object.hasOwn(row, 'opt') === false`, **`Schema.is(Row) === true`**).
    - `Transition.step(lifted, s0, { id: '1', opt: null })` yields **`{ id: '1', v: 11, opt: null }`** (`Object.hasOwn(row, 'opt') === true`, **`Schema.is(Row) === false`**).
- **Cause:**
  - `Transition.replace` encodes `optionalKey` omission on `null` by setting `omitNull = true` (`[name, option, true]`) in `rec.make`'s field spec (`packages/metakit/src/ops/rec.ts:99-101`).
  - When `Machine.each` lifts a whole-row write (`packages/metakit/src/machineEachSubstitute.ts:152-167`), it unpacks `rec.make` via `recordFields(wholeWrite.value.node)` (`packages/metakit/src/ops/rec.ts:145-166`), which returns only `[name, valueNode]` pairs and drops `omitNull`.
  - `writeFields` (`packages/metakit/src/ops/folds.ts:246-282`) then sees `owned === true` and `value === null` on `opt`, so it writes `opt: null` instead of deleting the key.
- **Recommended fix:**
  - In `packages/metakit/src/machineEachSubstitute.ts:152-167`, preserve each field's `omitNull` flag from `rec.make`'s spec tuple (or check `absenceOf(property.type).forms.omitted && !absenceOf(property.type).forms.null`): wrap the lifted field value in `If(isNull(val), Lit(Absent), val)` (or route through `stepped(property.name)`) so a `null` written to an `optionalKey` deletes the key identically to `Transition.replace`.

---

### H6 — `Compile.transition` on `Machine.each` lifting a child `Transition.replace` that omits an `optionalKey` writes `Symbol(metakit/Absent)` into the row instead of deleting the key, and `Compile.source` crashes with an uncaught `Error`

- **Claim:** `Compile.transition` either refuses with `Unlowerable` or produces in-process and `Compile.source` lowered steps that agree with `Transition.step` (`packages/metakit/src/compileStep.ts:62-70`, `packages/metakit/src/compileLower.ts:11-12`).
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, v: Schema.Int, opt: Schema.optionalKey(Schema.Int) })`
  - `Rows = Arr.keyed(Row, r => r.id)`, `State = Schema.Struct({ rows: Rows })`
  - `childT = Transition.make({ state: Row, input: Schema.Struct({}), apply: ({ state }) => [Transition.replace(state, Row, { id: state.id, v: Num.add(state.v, 1) })] })`
  - `lifted = Machine.each(Path.from(State).rows, Machine.make({ state: Row, transitions: { repOmit: childT } })).transitions.repOmit`
  - `comp = Compile.transition(lifted)` **succeeds** without throwing `Unlowerable`.
  - On `sInterp = { rows: Keyed.make(Rows, [{ id: '1', v: 10, opt: 5 }]) }` and `sPage = { rows: Lowered.keyed('id', [{ id: '1', v: 10, opt: 5 }]) }`:
    - `Transition.step(lifted, sInterp, { id: '1' })` yields row `{ id: '1', v: 11 }` (`Object.hasOwn(row, 'opt') === false`).
    - In-process `comp(sPage, { id: '1' })` yields row **`{ id: '1', v: 11, opt: Symbol(metakit/Absent) }`** (`Object.hasOwn(row, 'opt') === true`, `typeof row.opt === 'symbol'`).
    - `Compile.source(comp)` crashes with uncaught **`Error: no literal writes the value at $ (symbol)`**.
- **Cause:**
  1. `packages/metakit/src/machineEachSubstitute.ts:160` emits `Node.Lit({ value: Absent })` where `Absent = Symbol.for('metakit/Absent')` (`packages/metakit/src/absent.ts:7`).
  2. `packages/metakit/src/compileNode.ts:538-543` lowers `Node.Lit` as `J.value(plain)` without recognizing `Absent` as `use(scope.unit, 'ABSENT')`.
  3. In-process `executeModule` evaluates `J.value(Absent)` to `Symbol.for('metakit/Absent')`, which does not equal `loweredBase.ts:56`'s local `ABSENT = Symbol('absent')`, so `loweredRows.ts:110-118` stores the symbol as the property value instead of deleting `opt`.
  4. `Compile.source` (`compileJs.ts:117`) calls `literal(Absent)`, which throws a plain `Error` because symbols have no JS literal syntax.
- **Recommended fix:**
  - In `packages/metakit/src/compileNode.ts:538-543`, recognize `value === Absent` and lower it to `use(scope.unit, 'ABSENT')` (and export `ABSENT` from `@doeixd/metakit/lowered` if not already exported, or share `Symbol.for('metakit/Absent')` in `loweredBase.ts:56` as well), so both in-process execution and `Compile.source` delete the omitted optional key cleanly.

---

## What held, and over how many cases

1. **Seeded generated `Graph.disjoint`, `Expr.reads` / `Graph.writesOverlapReads`, and partial-environment `Expr.residualize` + `Graph.access` search (`probe-04-fuzz-footprints-and-reads.ts`, seed `2026120761`):**
   - **240,735** admitted `Graph.disjoint` checks and **239,988** admitted `Expr.reads` / `Graph.writesOverlapReads` checks across **35** transitions (`patch` scalar/dynamic/opt/rename, `patchWhere`, `remove`, `insert`, `append`, `move`, `setAt` on scalar keyed, composite tuple & struct `Key.by`, `Option`-keyed, `Option(Keyed)`, `NullOr(Keyed)`, plain arrays, `Sets.of` `include`/`exclude`, `Tuple` `setAt`, `Transition.lift`, `Machine.each` including nested `Keyed` patch and key rename, `Expr.opaque` with declared reads, `Transition.replace`) × **280** randomly generated derived expressions up to depth 4 (`byKey`, `find`, `keep` positive/negated/conjunctive/`If`-pin, `Arr.with`, `Arr.at`, `sum`, `min`, `max`, `count`, `any`, `every`, `reduce` with custom commutative monoid, nested `items -> nested` folds, `Expr.when`/`Expr.match`/`Opt.getOrElse` choosing between lists, `Sets.*`, `Rec.get`/`pick`/`omit` over `byKey`, `For.sum`/`count`/`fields`/`range`) × **30** random Schema-valid states with edge values (`[]`, `null`, `Option.none()`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, missing `optionalKey`): **0 failures**.
   - **2,000** partial-environment `Expr.residualize` + `Graph.readsOf(residual)` + `Graph.access(Untouched)` completion checks: **0 failures**.
2. **Proxy-instrumented read-coverage and `must`-read accuracy checks (`probe-05-fuzz-observe-compile-pairs.ts`, seed `2026120762`, and `probe-06`):**
   - **2,000** Proxy-instrumented expression evaluations over `{ state }` (10 expression shapes × 200 random states): **0 uncovered physical reads** and **0 false `must` reads**.
   - **1,600** Proxy-instrumented `Transition.step` executions across guards with `bool.and`, conditional `emits`, `input` with `optionalKey`, `supplied`, nullable ancestors, `patch`, and `patchWhere`: **0 false `must` reads** (and 12 evaluation-hooked `stepWith` checks in `probe-06`: **0 uncovered evaluation reads**).
3. **Generated observed writes, replay, and `LoweredObserved` agreement (`probe-05-fuzz-observe-compile-pairs.ts`, seed `2026120762`, and `probe-06`):**
   - **2,200** generated `Machine.stepObserved` + `Machine.applyObserved` (in-memory & JSON with `{ schema }`) + `LoweredObserved.applyObserved` (with `{ plan }`) checks across 11 transitions (scalar & composite tuple `Key.by` patches/renames/`setAt`, `Option(Keyed)`, `Sets.of`, plain array `append`, `Transition.opaque` `optionalKey` deletion, `-0`, `NaN`, `Infinity`, `-Infinity`, wire-sentinel `_id` collisions): **0 failures** outside H1 and H2.
   - Targeted checks on `Option(TupleRows)` patch & key rename, boolean keys, and `-0`/`0` keys across `Graph.disjoint`, `stepObserved`, `applyObserved`, `LoweredObserved`, and `Compile.transition` (`probe-06`): **0 failures**.
4. **Generated `Compile.transition` vs `Machine.stepObserved` state, refusal, and `writes` agreement (`probe-05-fuzz-observe-compile-pairs.ts`, seed `2026120762`):**
   - **2,000** generated checks across 10 transitions (scalar & structured `Key.by` `patch`/`setAt`/`append`/`move` with nested `Option`, `optionalKey(Option)`, and nested `KeyedTable`, `Record` and `Tuple` holding `KeyedTable`, `optionalKey(Option)` field writes, nullable ancestor writes, `Option(Keyed)` plain-array input with duplicate keys): **0 failures** outside H3 and H6.
5. **Generated `Pairs.idempotent` & `Pairs.commutes` search (`probe-05-fuzz-observe-compile-pairs.ts`, seed `2026120762`):**
   - **3,225** generated `Pairs.idempotent` and `Pairs.commutes` step checks across 12 transitions (bounded `add`/`sub`, `include`/`exclude`, `patch`/`patchWhere` with unscreened `Schema.String` NUL inputs, `removeWhere`, `set`, `insert`): **0 failures** outside H4.
6. **Targeted `Machine.states` + `Machine.each` + `Transition.lift` + `Graph.pruneStatic` checks (`probe-01`, `probe-02`, `probe-03`):**
   - `Machine.states` with `Machine.each` inside a state (`Graph.disjoint`, `stepObserved`, `applyObserved`, `LoweredObserved`, `Compile.machine`), `Transition.lift` over a `Machine.states` child (`stepObserved`, `applyObserved`, `LoweredObserved`, `Compile.transition`), `ByVariant` `Compile.transition`, `Option`-keyed `Arr.byKey` vs `patch(null)`/`patch('a')`, `Machine.each` nested `Sets.of` + `Option` sub-struct replay, and `Graph.pruneStatic`: **0 failures** outside H1–H6.
