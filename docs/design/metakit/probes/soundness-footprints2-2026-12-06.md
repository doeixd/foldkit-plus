# Soundness review: footprints, second (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `b2d7afcc1` (after footprint soundness fixes `cc54587a7`, `39b32696d`, `1c95d02c1`, `a87224d48`, `b4ce24910`, `510e7b763`, `20a4cce95`, and machine soundness fixes through `78f42ad5f`; verified against current tree including concurrent `transitionObserve*` edits)
- **Reviewer:** Gemini 4 Neon (fresh soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-footprints2/probe-01-machine-each-and-states.ts` through `probe-08-verify-current-tree.ts`
- **Verdict:** **4 Highs** across 23,871 checks (18,380 admitted `Graph.disjoint` steps, 18,052 `Expr.reads`/`writesOverlapReads` steps, 879 partial-environment `residualSettled` steps, 2,400 getter-instrumented `must`-read & read-coverage checks, 1,050 `stepObserved`/`applyObserved`/`loweredObserved` replay checks, 1,050 `Compile` in-process vs `Compile.source` lowered JS agreement checks, plus targeted probes). **W12 item 3 gate: BLOCKED** (may start only after Highs reach 0 on a fresh pass).

---

## High findings

### H1 — `Machine.each` omits nullable ancestor reads from `Transition.footprint.reads`, causing false `Graph.disjoint` when a child writes all fields of a nullable nested struct

- **Claim:** A transition's footprint covers every state place a step reads (including absent-capable ancestors), and `Graph.disjoint(T1.writes, T2.reads) === true` implies stepping `T1` never changes whether `T2` is admitted or what `T2` produces (`docs/design/metakit/workstreams/W12/item-02.md`, `item-03.md`, `item-21.md`).
- **Minimal counterexample:**
  - `Sub = Schema.Struct({ x: Schema.Int })`
  - `Row = Schema.Struct({ id: Text.wellFormed, sub: Schema.NullOr(Sub) })`
  - `Rows = Arr.keyed(Row, r => r.id)`
  - `ParentState = Schema.Struct({ rows: Rows })`
  - Child machine `Child` over `Row` with:
    - `SetX`: `apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)]`
    - `ClearSub`: `apply: ({ state }) => [Transition.set(state.sub, null)]`
  - `Parent` lifts `Child` via `Machine.each(Path.from(ParentState).rows, Child)`. (Also reproduces when `sub` has 2+ fields and all of them are written, for deeper nullable ancestors such as `a.b.x` where `a` holds only `b`, and for `Machine.each` placed inside `Machine.states`.)
  - `Transition.footprint(Parent.transitions.ClearSub).writes` = `may: [['state', 'rows', Key('id', input.id), 'sub']]`.
  - `Transition.footprint(Parent.transitions.SetX).reads` = `must: [['input', 'id'], ['input', 'n']]`, `may: Some([['state', 'rows', '*', 'id'], ['state', 'rows', Key('id', input.id), 'id']])` — `['state', 'rows', Key('id', input.id), 'sub']` is completely absent.
  - `Graph.disjoint(ClearSub.writes, SetX.reads)` returns **`true`** (as does `Graph.disjoint(standaloneClear.writes, SetX.reads)` for a literal-key `'a'` patch).
  - On `s0 = { rows: Keyed.make(Rows, [{ id: 'a', sub: { x: 1 } }]) }`:
    - `SetX({ id: 'a', n: 5 })` succeeds (`sub: { x: 5 }`).
    - After stepping `ClearSub({ id: 'a' })` (`sub: null`), `SetX({ id: 'a', n: 5 })` fails with `Refused(Why.Unwritable: "sub.x" is under "sub", which holds no value: write the whole value)`.
- **Cause:**
  1. `packages/metakit/src/machineEachSubstitute.ts:232-260` (`record` / `build`): rebuilds a nested struct via `Rec.make` reading only untouched sibling fields; when every field of a nullable nested struct is written, no `Path` node in `fields` or `orderedWrites` reads `each.sub`.
  2. `packages/metakit/src/machineEachFold.ts:354-385, 422-438` (`packEachPatch`, `eachPatchFold`): stores `writeChecks` (which runs `unwritableAt` and `variantRefusal` at step time) in the fold's JS closure `plan`, where neither `packages/metakit/src/footprintWalk.ts` (`walkRows`) nor `packages/metakit/src/footprint.ts` (`ancestorReads` / `variantReads`) can see the ancestor paths it inspects.
- **Recommended fix:**
  - Include every absent-capable ancestor prefix (and any variant-check tag path) from `writeChecks` as bound `Path` reads in the lifted node's `rows.value` / `packedValue` (in `packages/metakit/src/machineEachFold.ts:354-385`) or expose them on the fold for `footprintWalk.ts` and `ops/reads.ts` to emit as `may` reads under `['state', ...listSegments, Key(key, inputKey), ...ancestor]`.

---

### H2 — `ops/reads.ts` (`Expr.reads`, `readsOfNode`) routes all reads of `RowsOver.Related`'s source into `bases`, breaking `Graph.writesOverlapReads`, `residualSettled`, and `Pairs.commutes`

- **Claim:** `Expr.reads` / `readsOfNode` covers every place evaluation reads; `Graph.writesOverlapReads(writes, Expr.reads(term)) === false` implies stepping the write never changes `term`; `residualSettled`'s `Settled.Open.reads` covers every read the residual depends on; `Pairs.commutes(T1, T2) === Verdict.True` implies `T1;T2` and `T2;T1` agree.
- **Minimal counterexample:**
  - `Order = Schema.Struct({ id: Text.wellFormed })`, `State = Schema.Struct({ orders: Schema.Array(Order), out: Schema.NullOr(Schema.Int) })`.
  - Term `P = Node.Rows({ fold: sumFold, over: Related({ of: Arr.at(state.orders, 0), relation: 'lines' }), value: line.qty })`.
  - `Expr.reads(P)` (`readsOfNode(P.node)`) returns `Some([['state', 'orders', '<lines', '*', 'qty']])` — segment `[2]` is `'<lines'` rather than a prefix `['state', 'orders']` (contrast `Graph.readsOf(P)`, which returns `must: [['state', 'orders']]`).
  - Similarly, for `Related({ of: Expr.when(state.flag, { then: state.o1, else: state.o2 }), relation: 'lines' })`, `Expr.reads` emits `['state', 'flag', '<lines', '*', 'qty']` instead of `['state', 'flag']`.
  - Transition `T1` writes `state.orders[0]` (`writePaths = [['state', 'orders', '0']]`); `T2` sets `state.out` to `P`.
  - `Graph.writesOverlapReads([['state', 'orders', '0']], Expr.reads(P))` returns **`false`**.
  - `residualSettled(P.node, {})` returns `Settled.Open({ reads: Some([['state', 'orders', '<lines', '*', 'qty']]) })`, which does not overlap `['state', 'orders', '0']`.
  - `Pairs.commutes(T1, T2)` returns **`Verdict.True`**.
  - Yet on `s0 = { orders: [{ id: 'o1', '<lines': { rows: [{ qty: 10 }], whole: true } }], out: null }` with `input = { order: { id: 'o2', '<lines': { rows: [{ qty: 99 }], whole: true } } }`:
    - Stepping `T1` changes `evalNode(P, { state })` from **`10`** to **`99`**.
    - `T1;T2` yields `out: 99`, while `T2;T1` yields `out: 10`.
- **Cause:** `packages/metakit/src/ops/reads.ts:37-40`:
  ```ts
  Node.RowsOver.$match(rows.over, {
    List: ({ list }) => visitListSource(list, each => source.push(each), read),
    Related: ({ of: row }) => visit(row, each => source.push(each)),
  })
  ```
  Unlike `List` (and `footprintWalk.ts:191-198`), `Related` sends *every* read inside `of` into `source`, which `readsOfRows` (`ops/reads.ts:151-159`) unconditionally suffixes with `Node.relatedSegment(relation)`, corrupting non-provenance reads (`Call` operands like `Arr.at(state.orders, 0)` and `If`/`Match` conditions like `state.flag`).
- **Recommended fix:** In `packages/metakit/src/ops/reads.ts:39`, walk `Related`'s `of` through `visitListSource(row, each => source.push(each), read)` so `Call` operands and `If`/`Match` conditions emit directly to `read` while row-producing `Path`/`If`/`Match` arms feed `source`.

---

### H3 — `Compile.source` lowered JS (`loweredStructured.move`) disagrees with `Transition.step`, in-process `Compile`, and `stepObserved` on outcomes and `writes`

- **Claim:** The compiled lowered step (`Compile.source`), in-process `Compile`, `Transition.step`, and `stepObserved` agree on admission, refusal reasons, post-step state, and reported `writes`.
- **Minimal counterexample:**
  - `Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, qty: Schema.Int })`, `Rows = Arr.keyed(Row, Key.by(r => [r.org, r.seq]))`, `State = Schema.Struct({ rows: Rows })`.
  - `T = Transition.make({ state: State, input: Schema.Struct({ key: Schema.NullOr(Schema.Tuple([Schema.String, Schema.Number])), to: Schema.Number }), apply: ({ state, input }) => [Transition.move(state.rows, input.key, input.to)] })`.
  - On `rows = Keyed.make(Rows, [{ org: 'a', seq: 1, qty: 10 }, { org: 'a', seq: 2, qty: 20 }])` and `empty = Keyed.empty(Rows)`:
    1. `rows`, `input = { key: ['a', 1], to: 1e20 }` (unsafe integer): `Transition.step` and in-process `Compile` refuse with **`unsafe-integer`** (no write); evaluated `Compile.source` **succeeds**, reorders state, and reports **`writes: [['rows']]`**.
    2. `rows`, `input = { key: null, to: Number.NaN }` (also `to: 1.5` and `to: 1e20`): `Transition.step` and in-process `Compile` refuse (`non-finite` / `ill-typed` / `unsafe-integer`); evaluated `Compile.source` **succeeds** (`ok: true, writes: []`).
    3. `rows`, `input = { key: ['a', 1], to: Number.NaN }`: `Transition.step` and in-process `Compile` refuse **`non-finite`**; evaluated `Compile.source` refuses **`ill-typed`**.
    4. `empty`, `input = { key: ['a\0', 1], to: 0 }` or `{ key: ['a', Number.NaN], to: 0 }`: `Transition.step` and in-process `Compile` refuse (`unportable` / `non-finite`); evaluated `Compile.source` **succeeds** (`ok: true, writes: []`).
- **Cause:** `packages/metakit/src/loweredStructured.ts:47-64` (`move`):
  1. Line 48 short-circuits `if (source === null || raw === null) return source` *before* validating `raw` or `index`, unlike `packages/metakit/src/ops/arrOps.ts:263-285` (and `setAt` in `loweredStructured.ts:67-75`).
  2. Line 50 checks only `typeof index !== 'number' || !Number.isInteger(index)` — missing both `Number.isFinite(index)` (`non-finite`) and `Number.isSafeInteger(index)` (`unsafe-integer`; `Number.isInteger(1e20)` is `true`).
  3. Lines 54-62 only screen `raw` by calling `is(candidate, raw)` inside `for (const row of list)`, skipping validation entirely when `list` is empty.
- **Recommended fix:** In `packages/metakit/src/loweredStructured.ts:47-64`, validate `raw` (when `raw !== null`) with `equalityRefusal('arr.move', raw)` and validate `index` (`non-finite` -> `unsafe-integer` -> `ill-typed`) before returning on `source === null` or `raw === null`, matching `packages/metakit/src/ops/arrOps.ts:263-295`.

---

### H4 — `Machine.applyObserved(before, obs.writes)` loses `Set` held form on keyed-list key renames (both scalar and structured) even when `before` already holds `Set` on the row

- **Claim:** Replaying `Machine.stepObserved`'s writes on the pre-step state with `Machine.applyObserved(before, obs.writes)` reproduces `Transition.step`'s state (`packages/metakit/src/transitionObserve.ts:388-396`, which states `{ schema }` / `{ plan }` is only needed "where the prior state does not already hold them").
- **Minimal counterexample:**
  - **Structured key rename:** `Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, tags: Sets.of(Schema.Int) })`, `Rows = Arr.keyed(Row, Key.by(r => [r.org, r.seq]))`, `State = Schema.Struct({ rows: Rows })`.
    - `T = Transition.patch(state.rows, ['a', 1], () => ({ seq: 2 }))`.
    - `s0 = { rows: Keyed.make(Rows, [{ org: 'a', seq: 1, tags: new Set([1, 2]) }]) }`.
    - `Transition.step` leaves row `['a', 2].tags` as `Set(2) { 1, 2 }` (`Schema.is(State) === true`).
    - `stepObserved` emits `keyed-remove ['a', 1]` and `keyed-insert ['a', 2]` with `value: { org: 'a', seq: 2, tags: [1, 2] }`.
    - `Machine.applyObserved(s0, obs.writes)` — **both in-memory and after JSON round-trip** — leaves row `['a', 2].tags` as plain array `[1, 2]` (`tags instanceof Set === false`, `Schema.is(State) === false`).
  - **Scalar key rename:** `Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })`, `Rows = Arr.keyed(Row, r => r.id)`, `T = Transition.patch(state.rows, 'a', () => ({ id: 'b' }))`, `s0 = { rows: Keyed.make(Rows, [{ id: 'a', tags: new Set([1, 2]) }]) }`.
    - `stepObserved` emits `{ kind: 'path', path: ['rows'], value: Keyed([{ id: 'b', tags: [1, 2] }]) }`.
    - `Machine.applyObserved(s0, obs.writes)` — **both in-memory and after JSON round-trip** — leaves row `'b'.tags` as plain array `[1, 2]` (`tags instanceof Set === false`, `Schema.is(State) === false`).
  - *(Note: passing `{ schema: State }` to `Machine.applyObserved` succeeds on both cases above, as well as on `null -> Set` and `Machine.states` variant switches.)*
- **Cause:**
  1. `packages/metakit/src/transitionObserveSchema.ts:252-275` (`rebuildHeldListRows`): looks up each post-step row in `prior` exclusively by its post-step key (`prior.keyOf(rawKey)` -> `prior.get(k)`). When a row's key was renamed (or a new row was inserted), `priorRow` is `Option.none()` and `rebuildHeld` is skipped, leaving wired `Set` arrays as plain arrays.
  2. `packages/metakit/src/transitionObserve.ts:328-355` (`replayMembership`): for `keyed-insert` without `rowPlan`, never rebuilds `Set` fields on `inserted.value` from the removed row or from an existing row of `list`.
- **Recommended fix:**
  - In `packages/metakit/src/transitionObserveSchema.ts:252-275`, when `priorRow` is `Option.none()` and `prior.size > 0`, fall back to a row template from `prior` (e.g. `prior.at(0)`) for `rebuildHeld`.
  - In `packages/metakit/src/transitionObserve.ts:328-355, 436-446`, when `rowPlan === undefined` on `keyed-insert`, rebuild `inserted.value` against a prior row captured from `list` before `keyed-remove` (or from `list.at(0)`).

---

## What held, and over how many cases

1. **Seeded generated disjointness & read-coverage search (`probe-05-generated-fuzz-disjoint.ts`, seed `202612062`):**
   - **19,269** checks (**18,780** `(transition, term, state, input)` pairs evaluated; **18,380** admitted `Graph.disjoint` steps; **18,052** admitted `Expr.reads`/`Graph.writesOverlapReads` steps; **879** partial-environment `residualSettled` steps) across 28 transitions (`patch` scalar/dynamic/null-key/Option-list/NullOr-list/plain/structured-tuple/structured-struct/structured-field/nested-group, scalar/plain/structured key renames, `remove`, `insert`, `move`, `setAt` scalar & structured, `Sets.include`, `set`, `Rec.make`) × 180 randomly generated derived terms up to depth 3 (`keep` positive/negated/conjunction/non-pin, `Rows(patch)` non-key & key rename, `Arr.with`, `Expr.when` including mixed keyed/plain/null branches, `Expr.match`, `Opt.getOrElse`, `Opt.filter`, `Opt.map`, `find` whole-row & valued, `byKey`, `Rec.get(Arr.byKey)`, `sum`, `min`, `max`, `count` 1-arg & 2-arg, `any`, `every`, `at`, `isEmpty`, nested folds over `groups -> g.items`, `Sets.union`/`difference`/`has`/`count`/`subset`) × 60 Schema-valid states (empty/1/2/3 rows, `null`, `Option.none()`, `MAX_SAFE_INTEGER`): **0 failures** on `Graph.disjoint`, `Expr.reads`, and `residualSettled` (the 2 failures in Probe 05 were H3's empty-list `loweredStructured.move` NUL/NaN cases).
2. **Getter-instrumented `must`-read accuracy & full read coverage (`probe-06-generated-fuzz-must-observed-compile.ts`, seed `202612063`, plus `probe-04-footprints-reads-and-folds.ts`):**
   - **2,400** `evalNode` getter-instrumented evaluations across 120 random expressions × 20 random states (`sum`, `min`, `max`, `count`, `any`, `every`, `find`, nested `groups -> items` folds, `Expr.when`, `Expr.match`, `Opt.getOrElse`, nullable sub-structs and lists): **0 uncovered physical reads** and **0 false `must` reads**.
   - Complex `Input` & `Supplied` `checked()` probes (`Schema.optionalKey`, `Schema.optional`, required/optional `Schema.Unknown`, nested structs, `.check()` filtered structs): **0 false `must` reads**, **0 uncovered reads**.
3. **Observed writes, replay (`applyObserved` + `@doeixd/metakit/lowered/observed`), and `Compile` agreement (`probe-06-generated-fuzz-must-observed-compile.ts`, `probe-03-compile-and-lowered-writes.ts`):**
   - **1,050** `stepObserved` + `applyObserved` (in-memory & JSON) + `lowered/observed` `applyObserved` + `Transition.footprint.writes` coverage checks across 15 transitions (`set`, `add`, `Option`, `optionalKey`, nullable sub-struct, scalar & structured `patch`, key renames without `Set`, `remove`, `insert`, `move`, `setAt`) and `Machine.each`: **0 failures** (outside H4's `Set`-bearing renamed rows without `{ schema }`).
   - **1,050** `Compile.transition` / `Compile.machine` in-process vs evaluated `Compile.source` lowered JS agreement checks (plus 29 passing targeted checks in Probe 03 covering `Lit(-0)` top-level/object/array/`Option`, `Num.neg(0)`, `Option` and `optionalKey` no-ops, `Machine.each` options/renames/duplicate-key/missing-key, and `Array`/`Tuple` holding `Sets.of`): **0 failures** (outside H3's `loweredStructured.move`).
4. **Targeted footprints, `ancestorReads`, `Key.by`, `safeConjunct`, `Graph.analyze`, `Pairs.commutes`/`idempotent`, `Machine.states` (`probe-01`, `probe-04`, `probe-05` Part A, `probe-08`):**
   - **67** targeted checks covering `ancestorReads` (`optionalKey`, `Option`, tagged union with `NullOr`, `Tuple` with `NullOr`, `Record`), `Key.by` tuple/struct/single-structured-field with reversed key order, nullable & `Option` scalar keys (`null` vs `'a'` & key renames), `safeConjunct` with `Arr.any` and raw `Schema.String` (NUL-capable), `Graph.analyze` over whole-row `byKey`/`keep`/`Rec.get(byKey)`, `Transition.opaque` writing `Option` fields, `Pairs.commutes` & `Pairs.idempotent` on nullable ancestors and key renames, and `Machine.states` staying/switching/`choose`/child/`Machine.each` footprints: **0 failures** outside H1–H4.
