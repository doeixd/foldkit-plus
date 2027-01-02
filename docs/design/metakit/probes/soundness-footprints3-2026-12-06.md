# Soundness review: footprints, third (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `5f5d1e6e3` (after first footprint soundness fixes `cc54587a7`, `39b32696d`, `1c95d02c1`, `a87224d48`, `b4ce24910`, `510e7b763`, machine core fix `20a4cce95`, and second footprint soundness fix `9e41751c8`)
- **Reviewer:** Gemini 4 Neon (fresh soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-footprints3/probe-01-footprints-and-reads.ts` through `probe-09-verify-highs.ts`
- **Verdict:** **4 Highs** across **42,708** checks (32,728 generated `(transition, term, state, input)` pairs yielding 30,433 admitted `Graph.disjoint` steps and 29,903 admitted `Expr.reads`/`Graph.writesOverlapReads` steps; 851 partial-environment `residualSettled` checks; 2,656 transition-to-transition disjointness checks; 3,750 strict getter-instrumented `must`-read and full read-coverage evaluations; 1,200 `stepObserved`/`applyObserved`/`lowered/observed` replay & `footprint.writes` checks; 1,200 `Compile` in-process vs `Compile.source` lowered JS agreement checks; and 323 targeted checks). **W12 item 3 gate: BLOCKED** (may start only after Highs reach 0 on a fresh pass).

---

## High findings

### H1 — `eachPatchFold`'s write-time checks (`writeChecks`) remain invisible to expression/footprint walkers, breaking `Graph.disjoint`, `Graph.readsOf`, `Expr.reads`, and `Transition.lift` over `Machine.each`

- **Claim:** `Graph.disjoint(writes, reads) === true` implies stepping the write never changes the outcome (value, null, or refusal) of any term with those reads; `Graph.readsOf(term)` and `Expr.reads(term)` cover every place evaluation reads; a transition's footprint covers every place a step reads, including absent-capable ancestors and variant checks (`docs/design/metakit/workstreams/W12/item-02.md`, `item-03.md`, `item-21.md`). In particular, W12 item 3/21's substitution `P[target := write.value]` places a transition's write expression inside derived folds and queries its footprint/reads.
- **Minimal counterexample:**
  - `Sub = Schema.Struct({ x: Schema.Int })`
  - `Row = Schema.Struct({ id: Text.wellFormed, sub: Schema.NullOr(Sub), qty: Schema.Int })`
  - `Rows = Arr.keyed(Row, r => r.id)`
  - `State = Schema.Struct({ rows: Rows })`
  - `Child` over `Row` with `SetX`: `apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)]`
  - `Parent` lifts `Child` via `Machine.each(Path.from(State).rows, Child)`.
  - `ClearSubA`: `Transition.patch(state.rows, 'a', () => ({ sub: null }))` (`writes: may: [['state', 'rows', Key('id', Lit('a')), 'sub']]`).
  - `s0 = { rows: Keyed.make(Rows, [{ id: 'a', sub: { x: 1 }, qty: 10 }, { id: 'b', sub: { x: 2 }, qty: 20 }]) }`, `s1 = step(ClearSubA, s0, {}).state`.
  - **Witness 1 (fold over `eachPatchFold` write expression, `returnsRows = false`):**
    - `outerTerm = Arr.find(Parent.transitions.SetX.writes[0].value, r => Eq.is(r.id, 'b'), r => r.qty)`
    - `Graph.readsOf(outerTerm)` = `may: [['input', 'id'], ['state', 'rows', '*', 'id'], ['state', 'rows', Key('id', input.id), 'id'], ['input', 'n'], ['state', 'rows', Key('id', 'b'), 'id'], ['state', 'rows', Key('id', 'b'), 'qty']]` — `sub` is absent.
    - `Expr.reads(outerTerm)` = `Some([['state', 'rows', '*', 'id'], ['input', 'id'], ['input', 'n'], ['state', 'rows', '*', 'qty']])` — `sub` is absent.
    - `Graph.disjoint(ClearSubA.writes, Graph.readsOf(outerTerm))` returns **`true`**; `Graph.writesOverlapReads(Graph.writePaths(ClearSubA.writes), Expr.reads(outerTerm))` returns **`false`**.
    - Yet `evalNode(outerTerm.node, { state: s0, input: { id: 'a', n: 5 }, supplied: {} })` returns **`20`**, while on `s1` it returns **`Refusal('failed', 'Machine.each', '"sub.x" is under "sub", which holds no value: write the whole value')`**.
  - **Witness 2 (`Transition.lift` at empty path drops `.place`):**
    - `Lifted0 = Transition.lift(Path.make([]), Parent.transitions.SetX, { state: State })`
    - `Transition.footprint(Lifted0).reads` = `must: [['input', 'id'], ['input', 'n']], may: Some([['state', 'rows', '*', 'id'], ['state', 'rows', Key('id', input.id), 'id']])` — `sub` is absent.
    - `Graph.disjoint(ClearSubA.writes, Transition.footprint(Lifted0).reads)` returns **`true`**.
    - Yet `Transition.step(Lifted0, s0, { id: 'a', n: 5 })` **succeeds**, while `Transition.step(Lifted0, s1, { id: 'a', n: 5 })` **fails** with `Refused(Why.Unwritable: "sub.x" is under "sub", which holds no value: write the whole value)`.
  - *(The same gap applies to tagged-union `variantChecks` inside `eachPatchFold`.)*
- **Cause:**
  1. Commit `9e41751c8` worked around `eachPatchFold`'s hidden `writeChecks` closure in `packages/metakit/src/footprint.ts:149-189` (`placedWriteReads`), which walks `transition.place` instead of reading the write node.
  2. `packages/metakit/src/machineEachFold.ts:292-323` (`packEachPatch`) still omits the absent-capable ancestor prefixes and variant-tag paths of `writeChecks` from `packedValue` (`rows.value`), so `packages/metakit/src/footprintWalk.ts:182-241` (`walkRows`), `packages/metakit/src/ops/reads.ts:31-45, 145-179` (`readsOfTerm`/`readsOfRows`), and any transition whose `.place` is absent (such as `Transition.lift(Path.make([]), ...)`, `packages/metakit/src/transitionLift.ts:192, 241`) never see those reads.
- **Recommended fix:**
  - Pack every absent-capable ancestor prefix and variant-tag path required by `writeChecks` as bound `Node.Path` nodes inside `packedValue` (in `packages/metakit/src/machineEachFold.ts:292-323`, or expose them on `eachPatchFold` and walk them in both `footprintWalk.ts` and `ops/reads.ts`) so every reader of the `Rows` node sees them directly without relying on `transition.place`.

---

### H2 — `Compile.source` lowered JS drops `[KeyedHoldKey]` from `Rec.make` field specs, causing lowered steps to commit writes and emit duplicate-key or unheld plain arrays where `Transition.step` and in-process `Compile` refuse or hold `KeyedTable`

- **Claim:** Interpreted `Transition.step`, in-process `Compile.transition`, and evaluated `Compile.source` lowered JS agree on admission, refusal reasons, post-step state, emitted records, and reported `writes`; held values (`Arr.keyed`) survive every operation and write.
- **Minimal counterexample:**
  - `Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.id)`
  - `Box = Schema.Struct({ items: Items, label: Text.wellFormed })`
  - `State = Schema.Struct({ x: Schema.Int, box: Box })`
  - **Duplicate-key refusal / `writes` divergence (emits and guards):**
    - `T = Transition.make({ state: State, input: Schema.Struct({ n: Schema.Int }), apply: ({ state, input }) => [Transition.set(state.x, input.n)], emits: () => [Transition.emit('BoxBuilt', { box: Rec.make(Box, { items: [{ id: 'a', v: 1 }, { id: 'a', v: 2 }], label: 'hi' }) })] })` (also reproduces in `when: () => Bool.not(Opt.isNone(Rec.make(Box, ...)))`).
    - On `s0 = { x: 0, box: { items: Lowered.keyed('id', []), label: '' } }`, `input = { n: 5 }`:
      - `Transition.step` and in-process `Compile.transition(T)(s0, { n: 5 })`: **refuse** (`ok: false`, `why: { _tag: 'Evaluation', refusal: { reason: 'duplicate-key', at: 'keyed' } }`, **zero writes**, `state.x` stays `0`).
      - Evaluated `Compile.source(Compile.transition(T))(s0, { n: 5 })`: **succeeds** (`ok: true`, **`writes: [['x']]`**, `state.x` becomes `5`, emits `BoxBuilt` with duplicate-key plain array `[{ id: 'a', v: 1 }, { id: 'a', v: 2 }]`).
  - **Valid rows held-form divergence:**
    - With unique rows `[{ id: 'a', v: 1 }]` in the emit above (or writing `Rec.make(Box, ...)` into a `Schema.Unknown` state field), in-process `Compile.transition` produces a `KeyedTable` for `box.items` (`isTable === true`), while evaluated `Compile.source` produces a plain `Array` (`isTable === false`).
- **Cause:**
  - `packages/metakit/src/ops/recSchema.ts` attaches `[KeyedHoldKey]` as a Symbol property onto the 2-tuple `[name, isOption]` inside `rec.make`'s field spec.
  - `packages/metakit/src/compileNode.ts:100-111` (`fieldSpec`) only checks `each.length === 2 && typeof each[0] === 'string' && typeof each[1] === 'boolean'`, never inspecting `KeyedHoldKey`.
  - `packages/metakit/src/compileNode.ts:139-146` lowers `rec.make` directly to `Lowered.record(spec, ...)` (`packages/metakit/src/loweredOps.ts:219-234`), where `J.value(spec)` omits Symbol properties so neither key uniqueness checking nor `KeyedTable` construction runs in the lowered JS.
- **Recommended fix:**
  - In `packages/metakit/src/compileNode.ts:100-146` (`fieldSpec` / `lowerCall` for `rec.make`), inspect each spec entry for `KeyedHoldKey`: wrap scalar-keyed `rec.make` field values in `Lowered.hold(lowered, { _tag: 'Keyed', field })` (or `Lowered.keyed(field, ...)` when non-null array) and refuse structured-keyed `rec.make` fields with `Unlowerable` (consistent with `compileLower.ts:82-83`), matching `packages/metakit/src/ops/rec.ts:106-125`.

---

### H3 — `Machine.applyObserved` and `@doeixd/metakit/lowered/observed` lose `Set` held form on keyed lists whenever a write introduces a renamed or new row key (`patchWhere`, `setAt`, `append`, `insert`, or nested `Machine.each` rename), even in-memory when `before` already holds `Set`

- **Claim:** Replaying `Machine.stepObserved`'s writes on the pre-step state via `Machine.applyObserved(before, obs.writes)` (and `@doeixd/metakit/lowered/observed`'s `applyObserved`) reproduces `Transition.step`'s state (`packages/metakit/src/transitionObserve.ts:348-356`, stating `{ plan }` / `{ schema }` is only needed "where the prior state does not already hold them"); held values (`Sets.of`) survive every write and replay.
- **Minimal counterexample:**
  - `RowSet = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int), flag: Schema.Boolean })`
  - `RowsSet = Arr.keyed(RowSet, r => r.id)`, `State = Schema.Struct({ rows: RowsSet })`
  - `s0 = { rows: Keyed.make(RowsSet, [{ id: 'a', tags: new Set([1, 2]), flag: true }, { id: 'b', tags: new Set([3]), flag: false }]) }`
  - **Witness 1 (`Transition.patchWhere` scalar key rename):**
    - `T = Transition.patchWhere(state.rows, r => r.flag, () => ({ id: 'c' }))`
    - `Transition.step` leaves row `'c'.tags` as `Set(2) { 1, 2 }` (`tags instanceof Set === true`, `Schema.is(State) === true`).
    - `stepObserved` emits `{ kind: 'path', path: ['rows'], value: Keyed([{ id: 'c', tags: [1, 2], flag: true }, { id: 'b', tags: [3], flag: false }]) }`.
    - `Machine.applyObserved(s0, obs.writes)` (**in-memory AND after JSON round-trip**) and `LoweredObserved.applyObserved(s0, jsonWrites)` both leave row `'c'.tags` as plain array `[1, 2]` (`tags instanceof Set === false`, `Schema.is(State) === false`).
  - **Witness 2 (`Transition.setAt` key change, `Transition.append`, `Transition.insert`):**
    - `Transition.setAt(state.rows, 0, { id: 'c', tags: [9, 10], flag: true })`, `Transition.append(state.rows, { id: 'c', tags: [9, 10], flag: true })`, and `Transition.insert(state.rows, { id: 'c', tags: [9, 10], flag: true })` all produce `Set(2) { 9, 10 }` in `Transition.step`, yet `Machine.applyObserved(s0, obs.writes)` (in-memory & JSON) and `LoweredObserved.applyObserved(s0, jsonWrites)` leave `[9, 10]` as a plain array.
  - **Witness 3 (nested `Machine.each` inner key rename):**
    - `Group = Schema.Struct({ gid: Text.wellFormed, items: RowsSet })`, `Groups = Arr.keyed(Group, g => g.gid)` with nested `Machine.each` renaming inner row `'a'` -> `'b'`: `stepObserved` emits `{ kind: 'keyed-field', path: ['groups'], key: { field: 'gid', value: 'g1' }, field: 'items', value: Keyed([{ id: 'b', tags: [1, 2], flag: true }]) }`, and `Machine.applyObserved(s0, obs.writes)` (in-memory & JSON) leaves `groups[0].items[0].tags` as plain array `[1, 2]`.
  - *(Passing `{ schema: State }` / `{ plan }` succeeds on all three witnesses.)*
- **Cause:**
  1. `packages/metakit/src/transitionObserveSchema.ts:252-275` (`rebuildHeldListRows`) looks up each post-step row in `prior` strictly by its post-step key (`prior.keyOf(rawKey)` -> `prior.get(k)`) and `continue`s when `Option.isNone(priorRow)`.
  2. `packages/metakit/src/loweredObserved.ts:334-357` (`rebuildTableRows`) has the identical lookup (`ordOf(prior, key)`; `if (ord === undefined) continue`).
  3. Because `stepObserved` converts `Set`s to plain arrays (`prepareObserved(..., wireSets = true)`), even in-memory `applyObserved(s0, obs.writes)` drops `Set` on any row whose post-step key was not in `prior`.
- **Recommended fix:**
  - In `packages/metakit/src/transitionObserveSchema.ts:252-275` (`rebuildHeldListRows`) and `packages/metakit/src/loweredObserved.ts:334-357` (`rebuildTableRows`), when the post-step key is absent from `prior` and `prior.size > 0`, fall back to a template row from `prior` (e.g. `prior.at(0)` / `rowAt(prior, 0)`, or the prior row at the same index when lengths match) for `rebuildHeld` / `rebuildExisting`.

---

### H4 — `Pairs.commutes` returns `Verdict.True` when a `Transition.patch` assigns a `Path` to a nested `Arr.keyed` row field alongside `Transition.remove`, yet `T1;T2` refuses (`duplicate-key`) while `T2;T1` succeeds

- **Claim:** `Pairs.commutes(T1, T2)` returning `Verdict.True` implies `T1;T2` and `T2;T1` yield the same state, emitted records, and refusal (`packages/metakit/src/transitionCommutes.ts:2-4`, `transitionWrites.ts:242-272`).
- **Minimal counterexample:**
  - `Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.iid)`
  - `Row = Schema.Struct({ id: Text.wellFormed, items: Items })`, `Rows = Arr.keyed(Row, r => r.id)`
  - `State = Schema.Struct({ rows: Rows })`
  - `T1 = Transition.make({ state: State, input: Schema.Struct({ badItems: Schema.Array(Item) }), apply: ({ state, input }) => [Transition.patch(state.rows, 'x', () => ({ items: input.badItems }))] })`
  - `T2 = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.remove(state.rows, 'x')] })`
  - `Pairs.commutes(T1, T2)` returns **`Verdict.True`**.
  - On `s0 = { rows: Keyed.make(Rows, [{ id: 'x', items: Keyed.empty(Items) }]) }` with `input1 = { badItems: [{ iid: 'k', v: 1 }, { iid: 'k', v: 2 }] }`, `input2 = {}`:
    - `T1; T2`: **refused** (`evaluation refused: keyed: two rows would hold the key "k" on field "iid"`).
    - `T2; T1`: **succeeds** (`{ rows: Keyed([]) }`).
- **Cause:**
  - `packages/metakit/src/transitionWrites.ts:255-256` (`steady`):
    ```ts
    const sets = (set: ReadonlyArray<readonly [string, Node.Node]>) =>
      setBodies(set).every(body => Node.$is('Path')(body) || Facts.cannotRefuse(body))
    ```
    assumes any `Path` RHS in a `patch` is merely copied and can never refuse. In `packages/metakit/src/ops/folds.ts:250-256` (`writeFields`), however, assigning an array to a row field whose Schema holds a nested `HeldList` (`Arr.keyed`) calls `inner.rebuild(value)`, which refuses on duplicate or invalid keys.
- **Recommended fix:**
  - In `packages/metakit/src/transitionWrites.ts:255-256` (`steady`), check the target row field's Schema (`elementField(write, field)`): return `false` when the target field (or any nested field within it) holds a declared keyed list (`declaredKeyOfAst` / `holdsOf`), unless the assigned `Path` is itself guaranteed by its Schema to hold a `Keyed` list of that same key.

---

## What held, and over how many cases

1. **Seeded generated disjointness, `Expr.reads`, partial-environment `residualSettled`, and transition-to-transition disjointness search (`probe-07-fuzz-disjoint-and-reads.ts`, seed `2026120633`):**
   - **32,728** `(transition, term, state, input)` pairs evaluated (**30,433** admitted `Graph.disjoint` steps; **29,903** admitted `Expr.reads`/`Graph.writesOverlapReads` steps) across **34** transitions (`patch` scalar/dynamic/null-key/Option-key/Option-list/NullOr-list/plain/structured-tuple/structured-struct/structured-field/raw-NUL/Set-include, `patchWhere`, `remove`, `insert`, `append`, `move`, `setAt`, `include`, `set`, `replace`, `opaque`, `Machine.each` single & nested including key rename & nullable ancestor) × **260** randomly generated derived terms up to depth 4 (`keep` positive/negated/conjunction/unsafe-conjunct/`If`-pin/non-pin, `Rows(patch)` non-key & key rename, `Arr.with`, `Expr.when` mixed keyed/plain/null/literal-cond, `Expr.match`, `Opt.getOrElse`/`filter`/`map`, `find` whole-row/valued/self, `byKey`, `Rec.get`/`with`/`pick`/`omit` over `byKey`, `sum`, `min`, `max`, `count` 1-arg & 2-arg, `any`, `every`, `at`, nested `groups -> items`/`plainItems`, `For.sum`/`every`/`first` over `For.fields`/`For.range`/`Tuple`/`NullOr(Tuple)`, `Sets.*`, `Key.by` tuple/struct/field, `RowsOver.Related` over Path/`If`/`Match`) × **45** Schema-valid states (empty/partial/full, `null`, `Option.none()`, `MAX_SAFE_INTEGER`, NUL strings, lone surrogates): **0 failures**.
   - **851** partial-environment `residualSettled` disjointness checks: **0 failures**.
   - **2,656** transition-to-transition `Graph.disjoint(T1.writes, T2.reads)` admission checks: **0 failures**.
2. **Strict getter-instrumented `must`-read accuracy & full physical read coverage (`probe-08-fuzz-must-observed-compile.ts`, seed `987654321`, plus `probe-05` & `probe-06`):**
   - **3,750** `evalNode` strict getter-instrumented evaluations across **150** random expressions × **25** random states (`sum`, `min`, `max`, `count`, `any`, `every`, `find`, nested `groups -> items`, `For.fields`/`Tuple`/`NullOr(Tuple)`, `Rec.with(nullBox)`, `Sets.*`, `Expr.when`, `Expr.match`): **0 false `must` reads** and **0 uncovered physical reads**.
   - **54** targeted transition strict `must`-read checks (`Machine.states` `choose` & `when`+`choose` across all branches, `Transition.insert` existing vs new, conditional `emits`, `If`-guarded `when`, `supplied` with `optionalKey`/`Unknown`, `For.sum` on nullable tuple, `Rec.with` on nullable struct): **0 failures**.
3. **Observed writes, replay (`Machine.applyObserved` & `@doeixd/metakit/lowered/observed`), `footprint.writes` coverage, and `Compile` agreement (`probe-08-fuzz-must-observed-compile.ts`, `probe-02`, `probe-04`):**
   - **1,200** generated `stepObserved` + `applyObserved` (in-memory & JSON) + `lowered/observed` + `Transition.footprint.writes` checks across **20** transitions (`set`, `add`, `-0`, `Option`, `optionalKey`, nullable sub-struct, scalar & structured `patch`/rename/`move`/`setAt`, `remove`, `insert`, `replace`, `Machine.each` bump/Option/rename): **0 failures** (outside H3's `Set`-bearing new/renamed row keys without `{ schema }`/`{ plan }`).
   - **1,200** generated `Compile.transition` in-process vs evaluated `Compile.source` lowered JS agreement checks across the same transitions (including `loweredStructured.move` & `setAt` edge cases with `null`, `NaN`, `1e20`, `1.5`, `-0`, NUL, lone surrogates): **0 failures** (outside H2's `Rec.make` with `Arr.keyed`).
4. **Targeted `ancestorReads`, `placedWriteReads`, `RowsOver.Related`, `Key.by`, `For.*`, `Rec.*`, `Graph.pruneStatic`, and `Machine.each` whole-row/opaque probes (`probe-01`, `probe-04`):**
   - **136** targeted checks covering `ancestorReads` (tagged unions, untagged unions, `Tuple` with `optional`/`NullOr`, `OptionFromNullOr`, `Record`, `Suspend` recursive structs), `placedWriteReads` (`Machine.each` inside `Machine.states`, 2-level nested `Machine.each` with colliding key name `'id'`, `Machine.lift` over nested `Machine.each`, `Machine.each` over row containing lifted `Machine.states`), `RowsOver.Related` over `Arr.byKey`/`Match`/`Opt.getOrElse`/nested `keep`, `Key.by` tuple/struct/field reversed key order & `Rec.make` & `-0` & unsafe conjuncts, `For.*`, `Rec.with`/`pick`/`omit`/`merge` over `Arr.byKey`, `Machine.each` whole-row `replace`/`opaque`, and `Graph.pruneStatic`: **0 failures** outside H1–H4.
