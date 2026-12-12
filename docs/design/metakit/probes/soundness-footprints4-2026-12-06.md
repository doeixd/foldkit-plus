# Soundness review: footprints, fourth (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `e24e62874` (after first footprint soundness fixes `cc54587a7`, `39b32696d`, `1c95d02c1`, `a87224d48`, `b4ce24910`, `510e7b763`, machine core fix `20a4cce95`, second footprint soundness fix `9e41751c8`, and third footprint soundness fixes `5e8378086`, `208f288d6`, `e6047ff5a`, `ad3d57bd0`, `83bbc04a3`; re-verified against live working tree)
- **Reviewer:** Gemini 4 Neon (fresh soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-footprints4/probe-01-targeted-candidates.ts` through `probe-07-verify-highs.ts`
- **Verdict:** **4 Highs** across **48,559** checks (35,475 generated `(transition, term, state, input)` pairs yielding 29,589 admitted `Graph.disjoint` steps and 28,921 admitted `Expr.reads`/`Graph.writesOverlapReads` steps; 1,098 partial-environment `residualSettled`/`Expr.residualize` checks; 2,427 transition-to-transition disjointness checks; 4,000 strict Proxy-instrumented `must`-read and full read-coverage evaluations; 1,200 `stepObserved`/`applyObserved`/`lowered/observed` replay & `footprint.writes` checks; 1,200 `Compile` in-process vs `Compile.source` lowered JS agreement checks; 2,920 `Pairs.commutes` & `Pairs.idempotent` checks; and 239 targeted checks). **W12 item 3 gate: BLOCKED** (may start only after Highs reach 0 on a fresh pass).

---

## High findings

### H1 — `Graph.readsOf` omits key-field reads for `Arr.with` over a keyed list inside an unpinned fold, yielding false `Graph.disjoint` and `Access.Untouched`

- **Claim:** `Graph.readsOf(term)` covers every place evaluation reads or depends on; `Graph.disjoint(writes, reads) === true` implies changing the written place never changes the outcome (value, null, or refusal) of `term`; `Graph.access(reads, path)` returning `Access.Untouched` implies `path` cannot affect `term` (`docs/design/metakit/workstreams/W12/item-02.md`, `item-03.md`, `item-21.md`).
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int, flag: Schema.Boolean })`
  - `Rows = Arr.keyed(Row, r => r.id)`
  - `State = Schema.Struct({ rows: Rows, rep: Row })`, `p = Path.from(State)`
  - `term = Arr.count(Arr.with(p.rows, 0, p.rep), r => r.flag)` *(also reproduces for `Arr.sum`, `Arr.min`, `Arr.max`, `Arr.any`, `Arr.every`, unpinned `Arr.find`, and structured `Key.by` keys such as `Key.by(r => [r.org, r.seq])`)*.
  - `Graph.readsOf(term)` returns `{ must: [['rep']], may: Some([['rows', '*', 'flag']]) }` — neither `['rows', '*', 'id']` nor `['rows']` is present.
  - `Graph.access(Graph.readsOf(term), Path.make(['rows', '1', 'id']))` returns **`Access.Untouched()`**.
  - `Graph.disjoint({ must: [['rows', '1', 'id']], may: [] }, Graph.readsOf(term))` returns **`true`**.
  - Yet on `s0 = { rows: Keyed.make(Rows, [{ id: 'a', qty: 1, flag: false }, { id: 'b', qty: 2, flag: true }]), rep: { id: 'b', qty: 9, flag: true } }` vs `s1 = { rows: Keyed.make(Rows, [{ id: 'a', qty: 1, flag: false }, { id: 'c', qty: 2, flag: true }]), rep: { id: 'b', qty: 9, flag: true } }` (differing only at `rows[1].id`):
    - `evalNode(term.node, s0)` returns **`Refusal('duplicate-key', 'keyed', 'two rows would hold the key "b" on field "id"')`**.
    - `evalNode(term.node, s1)` returns **`2`**.
- **Cause:**
  - `packages/metakit/src/footprintWalk.ts:162-167` (`listProvenance`) special-cases `Call('arr.with')` by passing `args[0]` through `listProvenance` and returning its list places without emitting the key-field reads that `arr.with` (`Keyed.setAt`) checks on a declared keyed list to enforce key uniqueness. When the enclosing fold has no key pin (`walkRows`, lines 199-221), `key` is `Option.none()`, so `['rows', '*', ...keyFields]` is never emitted.
- **Recommended fix:**
  - In `packages/metakit/src/footprintWalk.ts:162-167` (`listProvenance` for `arr.with`), check `declaredKeyOfList(args[0]!)`: when `declared !== undefined`, emit `{ place: [...place, EVERY, field], must: false }` for every `place` in `lists` and every `field` in `declared.structured?.fields ?? [declared.field]` (matching `walkRows` lines 218-220).

---

### H2 — `Compile.transition` and `Compile.source` accept `Rec.make` with an `Arr.keyed` field keyed by `Schema.Option` when its argument is a non-`Path` expression (e.g. `Expr.when`), causing in-process `Compile` to throw an uncaught `Refusal` and lowered JS to refuse where `Transition.step` succeeds

- **Claim:** `Compile.transition` either refuses with `Unlowerable` or produces in-process and `Compile.source` lowered steps that agree with `Transition.step` on admission, refusal, post-step state, emitted records, and `writes`.
- **Minimal counterexample:**
  - `RowOpt = Schema.Struct({ id: Schema.Option(Text.wellFormed), v: Schema.Int })`
  - `ItemsOpt = Arr.keyed(RowOpt, r => r.id)`
  - `Box = Schema.Struct({ items: ItemsOpt })`
  - `State = Schema.Struct({ flag: Schema.Boolean, x: Schema.Int, raw: Schema.Array(RowOpt) })`
  - `T = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.x, 1)], emits: ({ state }) => [Transition.emit('Built', { box: Rec.make(Box, { items: Expr.when(state.flag, { then: state.raw, else: [] }) }) })] })`
  - `Compile.transition(T)` succeeds without throwing `Unlowerable`.
  - On `s0Interp = { flag: true, x: 0, raw: [{ id: Option.some('a'), v: 1 }] }` / page-held `s0 = { flag: true, x: 0, raw: [{ id: { _tag: 'Some', value: 'a' }, v: 1 }] }`:
    - `Transition.step(T, s0Interp, {})`: **succeeds** (`ok: true`, `state.x === 1`, emits `Built`).
    - In-process `Compile.transition(T)(s0, {})`: **throws an uncaught `Refusal`** (`reason: 'ill-typed', at: 'keyed', detail: 'expected a scalar key, got object'`) while converting emitted records in `toPageValue`.
    - Evaluated `Compile.source(Compile.transition(T))(s0, {})`: **refuses** (`ok: false`, `why: { _tag: 'Evaluation', refusal: { reason: 'ill-typed', at: 'keyed', detail: 'expected a scalar key, got object' } }`, **zero writes**, `state.x` stays `0`).
- **Cause:**
  1. `packages/metakit/src/compileNode.ts:203-209` (`lowerRecordValues`) checks `keyedByOptionField(argAsts, keyed.field)` and `astHoldsSet(listElementAsts(argAsts))` using `sourceAsts(scope, arg)` (`packages/metakit/src/compileRows.ts:48-49`), which returns `[]` for any node that is not a `Node.Path` (such as `Node.If`, `Node.Match`, `null.coalesce`, or `Arr.keep`).
  2. `packages/metakit/src/ops/recSchema.ts:237-272, 300-308` (`KeyedFieldHold`, `keyedHoldOf`, `fieldSpec`) does not record on `KeyedFieldHold` whether the target keyed list's key field is an `Option` or whether its row AST holds a declared `Set`, even though `fieldSpec` has the target field's `SchemaAST.AST` in hand.
- **Recommended fix:**
  - Record `optionKey: boolean` and `holdsSet: boolean` from the target keyed list's row AST on `KeyedFieldHold` in `packages/metakit/src/ops/recSchema.ts:237-272` (and/or walk `If`/`Match`/`Rows`/`Call` branches in `sourceAsts`), and refuse in `packages/metakit/src/compileNode.ts:199-209` whenever `keyed.optionKey` or `keyed.holdsSet` is true.

---

### H3 — `Pairs.commutes` returns `Verdict.True` when a `Transition.patch` assigns a `Path` to a `Schema.Record(Schema.String, Arr.keyed(...))` row field alongside `Transition.remove`, yet `T1;T2` refuses (`duplicate-key`) while `T2;T1` succeeds

- **Claim:** `Pairs.commutes(T1, T2)` returning `Verdict.True` implies `T1;T2` and `T2;T1` yield the same state, emitted records, and refusal (`packages/metakit/src/transitionCommutes.ts:2-4`, `transitionWrites.ts:291-316`).
- **Minimal counterexample:**
  - `Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })`, `Items = Arr.keyed(Item, i => i.iid)`
  - `Row = Schema.Struct({ id: Text.wellFormed, dict: Schema.Record(Schema.String, Items) })`
  - `Rows = Arr.keyed(Row, r => r.id)`, `State = Schema.Struct({ rows: Rows })`
  - `T1 = Transition.make({ state: State, input: Schema.Struct({ badDict: Schema.Record(Schema.String, Schema.Array(Item)) }), apply: ({ state, input }) => [Transition.patch(state.rows, 'x', () => ({ dict: input.badDict }))] })`
  - `T2 = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.remove(state.rows, 'x')] })`
  - `Pairs.commutes(T1, T2)` returns **`Verdict.True`**.
  - On `s0 = { rows: Keyed.make(Rows, [{ id: 'x', dict: {} }]) }` with `input1 = { badDict: { k: [{ iid: '1', v: 1 }, { iid: '1', v: 2 }] } }`, `input2 = {}`:
    - `T1; T2`: **refused** (`evaluation refused: keyed: two rows would hold the key "1" on field "iid"`).
    - `T2; T1`: **succeeds** (`{ rows: Keyed([]) }`).
- **Cause:**
  - `packages/metakit/src/transitionWrites.ts:247-258` (`containsKeyed`) inspects only `Fields.fields`, ignoring `Fields.rest` (added to `HoldPlan.Fields` for `Schema.Record` index signatures in `36d973d69`):
    ```ts
    Fields: ({ fields }) => fields.some(([, inner]) => containsKeyed(inner)),
    ```
    Because `Schema.Record(Schema.String, Items)` compiles to `HoldPlan.Fields({ fields: [], rest: Option.some(HoldPlan.Keyed(...)), known })`, `containsKeyed` returns `false`, `fieldWriteSteady` returns `true`, and `steady(T1)` returns `true`.
- **Recommended fix:**
  - In `packages/metakit/src/transitionWrites.ts:254`, check `rest` as well:
    ```ts
    Fields: ({ fields, rest }) =>
      fields.some(([, inner]) => containsKeyed(inner)) || Option.exists(rest, containsKeyed),
    ```

---

### H4 — `Machine.applyObserved` and `@doeixd/metakit/lowered/observed` (without `{ schema }` / `{ plan }`) drop `Set` held form on every element of a plain `Schema.Array` — including untouched prior elements — whenever its length changes (`append`, `remove`), even in-memory

- **Claim:** Replaying `Machine.stepObserved`'s writes on the pre-step state via `Machine.applyObserved(before, obs.writes)` (and `LoweredObserved.applyObserved`) reproduces `Transition.step`'s state where the prior state already holds the held forms (`packages/metakit/src/transitionObserve.ts:348-356`); held values (`Sets.of`) survive every write and replay.
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })`
  - `State = Schema.Struct({ list: Schema.Array(Row) })`
  - **Witness 1 (`Transition.append`):**
    - `Tappend = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.append(state.list, { id: 'b', tags: [2, 3] })] })`
    - On `s0 = { list: [{ id: 'a', tags: new Set([1]) }] }`:
      - `Transition.step(Tappend, s0, {})` yields `list: [{ id: 'a', tags: Set(1) { 1 } }, { id: 'b', tags: Set(2) { 2, 3 } }]` (`tags instanceof Set` is `[true, true]`, `Schema.is(State) === true`).
      - `Machine.stepObserved(Tappend, s0, {})` emits `{ kind: 'membership', path: ['list'], value: [{ id: 'a', tags: [1] }, { id: 'b', tags: [2, 3] }] }`.
      - `Machine.applyObserved(s0, obs.writes)` (**in-memory AND after JSON round-trip**) and `LoweredObserved.applyObserved(s0, jsonWrites)` both leave `tags` as plain arrays on **both** elements (`tags instanceof Set` is `[false, false]`, `Schema.is(State) === false`).
  - **Witness 2 (`Transition.remove`):**
    - `Trem = Transition.remove(state.list, 'b')` on `{ list: [{ id: 'a', tags: new Set([1]) }, { id: 'b', tags: new Set([2]) }] }`:
    - `Machine.applyObserved(s1, obs.writes)` (in-memory) and `LoweredObserved.applyObserved(s1, jsonWrites)` both drop `Set` on the untouched remaining element `'a'` (`tags instanceof Set` is `[false]`).
  - *(Passing `{ schema: State }` / `{ plan }` succeeds on both witnesses.)*
- **Cause:**
  1. `packages/metakit/src/transitionObserveSchema.ts:449-459` (`rebuildHeld`) gates array element rebuilding strictly on `prior.length === next.length`:
     ```ts
     if (Array.isArray(prior) && Array.isArray(next) && prior.length === next.length) {
     ```
  2. `packages/metakit/src/loweredObserved.ts:444-454` (`rebuildExisting`) has the identical `prior.length === next.length` guard.
  3. Because `stepObserved` wires every `Set` inside `membership` writes to a plain array (`prepareObserved(..., wireSets = true)`), any length-changing list write on a plain `Schema.Array` wipes `Set` held form from all elements even in-memory when `s0` already holds `Set`s.
- **Recommended fix:**
  - In `packages/metakit/src/transitionObserveSchema.ts:449-459` (`rebuildHeld`) and `packages/metakit/src/loweredObserved.ts:444-454` (`rebuildExisting`), keep positional `rebuildHeld(prior[i], next[i])` when `prior.length === next.length` (preserving tuple per-position shapes), and when `prior.length > 0 && prior.length !== next.length`, collect distinct held-shape templates from `prior` (mirroring `heldTemplatesOf` / `tableTemplatesOf` for keyed lists) and rebuild each element of `next` against those templates.

---

## What held, and over how many cases

1. **Seeded generated disjointness, `Expr.reads`, partial-environment `residualSettled`/`Expr.residualize`, and transition-to-transition disjointness search (`probe-05-generated-fuzz-disjoint.ts`, seed `2026120641`):**
   - **35,475** `(transition, term, state, input)` pairs evaluated (**29,589** admitted `Graph.disjoint` steps; **28,921** admitted `Expr.reads`/`Graph.writesOverlapReads` steps) across **39** transitions (`patch` scalar/dynamic/null-key/Option-key/Option-list/NullOr-list/plain/structured-tuple/structured-struct/cross-key-`byCode`, key renames, `patchWhere`, `remove`, `insert`, `append`, `move`, `setAt`, `include`/`exclude`, `set`, `replace`, `opaque` optionalKey delete, `Machine.each` single & 2-level nested including nullable sub-struct & key rename, `Transition.lift(Path.make([]), Machine.each)`) × **280** randomly generated derived terms up to depth 3 (`byKey`, `find`, `keep` positive/negated/conjunctive/unsafe-conjunct/`If`-pin, `Rows(patch)` non-key & key rename, `Arr.with`, `Arr.at`, `Arr.has(Sets.union)`, `Arr.reduce` with custom commutative monoid, `sum`, `min`, `max`, `count`, `any`, `every`, `Expr.when`, `Expr.match`, `Opt.getOrElse`/`filter`, `Rec.get`/`with`/`pick`/`omit` over `byKey`, `For.sum`/`count`/`first` over `For.fields`/`For.range`/`Tuple`/`NullOr(Tuple)`, `Sets.*`, nested `groups -> items`/`plainItems`, `Key.by` tuple & struct reversed field order) × **40** random Schema-valid states (`[]`, `null`, `Option.none()`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, NUL strings, lone surrogates): **0 failures**.
   - **1,098** partial-environment `residualSettled` + `Expr.residualize` + `Graph.readsOf(residual)` disjointness checks: **0 failures**.
   - **2,427** transition-to-transition `Graph.disjoint(T1.writes, T2.reads)` checks: **0 failures**.
2. **Strict Proxy-instrumented `must`-read accuracy & full physical read coverage (`probe-06-generated-fuzz-must-observed-compile-pairs.ts`, seed `2026120642`):**
   - **4,000** strict Proxy-instrumented evaluations across **160** random expressions × **25** random states (`Num.add`, `Expr.when` dynamic & literal conds, `Expr.match`, `sum`/`min`/`max`/`count`/`any`/`every`/`find`, `For.sum(For.fields)`, `For.first(NullOr(Tuple))`, `Opt.getOrElse` with absent `optionalKey`): **0 false `must` reads** and **0 uncovered physical reads**.
3. **Observed writes, replay (`Machine.applyObserved` & `@doeixd/metakit/lowered/observed`), `footprint.writes` coverage, and `Compile` agreement (`probe-06`, `probe-04`, `probe-07`):**
   - **1,200** generated `stepObserved` + `applyObserved` (in-memory, JSON with & without `{ schema }`) + `LoweredObserved.applyObserved` + `Transition.footprint.writes` checks across **16** transitions (`set` with `-0`, `Option`, `patch` qty/tags/rename, `remove`, `insert`, `move`, `setAt`, structured `patch`/rename/`setAt`, `Sets.include`, `Machine.each` bump/Option/rename): **0 failures** (outside H4's length-changing plain `Schema.Array` without `{ schema }`/`{ plan }`).
   - **1,200** generated `Compile.transition` in-process vs evaluated `Compile.source` lowered JS agreement checks across **10** transitions (including `-0`, `NaN`, `Option`, `NullOr` ancestor, scalar & structured `patch`/rename/`remove`/`insert`/`move`/`setAt`, NUL/surrogate/unsafe-integer edge cases): **0 failures** (outside H2's `Rec.make` non-`Path` `Option`-keyed list).
   - Targeted checks on `Option(Arr.keyed)` patch replay, `Option` scalar key renames (`Some -> None`, `None -> Some`), `optionalKey(Option)` & `NullOr(Option)` compiled writes, structured `optionalKey` deletion, cross-key `Compile.source` copies, and `observedPlanOf` over `Schema.Record` and mixed unions: **0 failures** on the live tree.
4. **Generated `Pairs.commutes` & `Pairs.idempotent` soundness search (`probe-06`, `probe-03`):**
   - **2,920** generated `Pairs.commutes` and `Pairs.idempotent` step checks across **13** transitions (`add`, `set`, `include`, `exclude`, `patch`, `patchWhere`, `remove`, `removeWhere`, `insert`, `move`) × **20** states, plus **19** targeted `Pairs` checks (`Machine.each`, `add` bounds/`Option`/`NullOr`/`Lit(null)`, `include`/`exclude` `-0`/surrogates/`NaN`, `set` `-0`/surrogates, `NullOr`/`Option`/`Tuple` nested keyed lists): **0 failures** (outside H3's `Schema.Record` nested keyed list).
5. **Targeted `Machine.states`, 3-level nested `Machine.each`, `Transition.lift`, `Transition.opaque`, `Graph.analyze`, `Graph.pruneStatic`, and W12 item 3/21 substitution probes (`probe-02`, `probe-07`):**
   - **185** checks covering `Machine.states` (staying, switching, `when` + `choose`, child machine, `Machine.each` inside states with nullable sub-struct & key rename, `Graph.analyze` `affectedBy`), 3-level nested `Machine.each` (`depts -> teams -> members`) with `Arr.reduce`, `For.*`, `Rec.merge`, `Arr.has(Sets.union)`, `Graph.pruneStatic`, `Transition.lift` (empty & nested path over `Machine.each`), `Transition.opaque` nullable ancestors, and substituted `Transition.setAt` write values: **0 failures** outside H1.
