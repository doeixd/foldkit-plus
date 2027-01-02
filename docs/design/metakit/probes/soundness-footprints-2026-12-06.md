# Soundness review: footprints (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit:** `7560cca7b` (covering `20a4cce95` and `packages/metakit/src/footprintWalk.ts`)
- **Reviewer:** Gemini 4 Neon (soundness pass; no source or test files modified)
- **Probes:** `packages/metakit/.rsound-fp/probe-01-folds-provenance.ts` through `probe-09-compile-and-must-fuzz.ts`
- **Verdict:** **7 Highs** across 51,039 checks (41,600+ admitted disjoint steps, 2,425 getter-instrumented read/`must` checks, 1,871 observed-write/replay checks, 1,227 compiled-path agreement checks, plus targeted `Graph.analyze`, `Pairs.commutes`, and `residualSettled` probes). Item 3 may start only when Highs are 0 after a fresh pass.

---

## High findings

### H1 — `Graph.disjoint(writes, reads)` returns `true` while stepping the write changes the derived term's value (`If` key-declaration inheritance + unkeyed `patch` key rename)

- **Claim:** `Graph.disjoint(Transition.footprint(t).writes, Graph.readsOf(term)) === true` implies that stepping `t` on any Schema-admitted state and input never changes the outcome of `term` (`docs/design/metakit/workstreams/W12/item-02.md`, `item-21.md`). Also `Graph.readsOf(term)` covers every place evaluation reads.
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int })`, `Rows = Arr.keyed(Row, e => e.id)`.
  - `State = Schema.Struct({ flag: Schema.Boolean, rows: Rows, plain: Schema.Array(Row) })`, `Input = Schema.Struct({ n: Schema.Int })`.
  - `innerPatch` = `Rows(patch, over: List(state.plain), where: Eq.is(each.id, 'a'), set: [['id', 'b']])`.
  - Derived term `P` = `Rows(find, over: List(If(state.flag, state.rows, innerPatch)), where: Eq.is(each.id, 'b'), value: each.qty)`.
  - Transition `T` = `Transition.patch(state.plain, 'a', () => ({ qty: input.n }))`.
  - State `s0 = { flag: false, rows: Keyed.empty(Rows), plain: [{ id: 'a', qty: 1 }] }`, input `{ n: 99 }`.
  - `Transition.footprint(T).writes` = `may: [['state', 'plain', Key('id', Lit('a')), 'qty']]`.
  - `Graph.readsOf(P)` = `must: [['state', 'flag']]`, `may: [['state', 'plain', '*', 'id'], ['state', 'rows', '*', 'id'], ['state', 'rows', Key('id', 'b'), 'id'], ['state', 'plain', Key('id', 'b'), 'id'], ['state', 'rows', Key('id', 'b'), 'qty'], ['state', 'plain', Key('id', 'b'), 'qty']]`.
  - `Graph.disjoint(Transition.footprint(T).writes, Graph.readsOf(P))` returns **`true`**.
  - Stepping `T` changes `evalNode(P, { state })` from **`1`** to **`99`**.
  - *(Related read-coverage witness from the same `If` bug)*: for `Arr.find(Expr.when(state.flag, { then: state.rows, else: state.plain }), r => Bool.and(Eq.is(r.id, 'a'), r.flag), r => r.qty)` on `{ flag: false, plain: [{ id: 'b', qty: 2, flag: false }, { id: 'a', qty: 1, flag: true }] }`, evaluation reads `state.plain[0].flag` (row `'b'`), which is not covered by `Graph.readsOf` (which only emits `state.plain[Key('id', 'a')].flag`).
- **Cause:**
  1. `packages/metakit/src/ops/arrKeyed.ts:152-159` (`keyDeclarationOfNode`): for `Node.If`, `return left ?? right` inherits the keyed branch's key declaration even when the other branch is a non-null unkeyed list (`state.plain` or a `patch` over it).
  2. `packages/metakit/src/footprintWalk.ts:61-68` (`changesKey`) and `186-187` (`walkRows`), and `packages/metakit/src/footprint.ts:72`: `changesKey(rows, declared)` immediately returns `false` when `declared === undefined`, so a `patch` on an unkeyed list that mutates its pinned key field emits neither whole-row reads in `walkRows` nor a whole-list write in `written`.
- **Recommended fix:**
  1. In `packages/metakit/src/ops/arrKeyed.ts:152-159`, only fall back to `left` (resp. `right`) when the opposite arm is a null literal (`Node.$is('Lit')(arm) && (arm.value === null || arm.value === undefined)`); otherwise require both branches to carry the same key declaration.
  2. In `packages/metakit/src/footprintWalk.ts:61-68`, when `declared === undefined`, check whether `pinOf(rows)` names a field written by `rows.set` (or conservatively emit `base` / `[target]` whenever `rows.set` writes any field referenced in `rows.where`).

---

### H2 — `ops/reads.ts` (`Expr.reads`, `readsOfNode`, `readsOfTerm`, `readsOfRows`) omits whole-row reads, breaking `Graph.writesOverlapReads`, `residualSettled`, and `Pairs.commutes`

- **Claim:** `Expr.reads` / `readsOfNode` covers every place evaluation reads; `Graph.writesOverlapReads(writes, Expr.reads(term))` false implies the write does not affect `term`; `residualSettled`'s `Settled.Open.reads` covers every read the residual depends on; `Pairs.commutes(T1, T2)` returning `Verdict.True` implies `T1;T2` and `T2;T1` produce the same outcome.
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int, stock: Schema.Int })`, `Rows = Arr.keyed(Row, e => e.id)`.
  - `State = Schema.Struct({ rows: Rows, out: Schema.NullOr(Schema.Int), flag: Schema.Boolean })`.
  - `s0 = { rows: Keyed.make(Rows, [{ id: 'a', qty: 1, stock: 10 }]), out: null, flag: false }`.
  - `T1 = Transition.patch(state.rows, 'a', () => ({ qty: input.n }))` (`Graph.writePaths` = `[['state', 'rows', '*', 'qty']]`).
  - `Expr.reads(Arr.byKey(state.rows, 'a'))` returns `Some([['state', 'rows', '*', 'id']])` (missing `['state', 'rows', '*']`); `Graph.writesOverlapReads` returns **`false`**, yet stepping `T1({ n: 99 })` changes the value from `{ id: 'a', qty: 1, stock: 10 }` to `{ id: 'a', qty: 99, stock: 10 }`.
  - `Expr.reads(Arr.keep(state.rows, r => Ord.gt(r.stock, 0)))` returns `Some([['state', 'rows', '*', 'stock']])` (missing `['state', 'rows', '*']`); `Graph.writesOverlapReads` returns **`false`**, yet stepping `T1({ n: 99 })` changes the returned array's row `qty` from `1` to `99`.
  - `Expr.reads(Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty))` returns `Some([['state', 'rows', '*', 'id']])`; `Graph.writesOverlapReads` returns **`false`**, yet stepping `T1({ n: 99 })` changes the value from `1` to `99`.
  - `residualSettled(Eq.is(Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty), 99), {})` returns `Settled.Open({ reads: Some([['state', 'rows', '*', 'id']]) })`; `Graph.writesOverlapReads` returns **`false`**, yet stepping `T1({ n: 99 })` flips the expression from `false` to `true`.
  - `T2 = Transition.set(state.out, Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty))`: `Pairs.commutes(T1, T2)` returns **`Verdict.True`**, yet `T1({ n: 99 }); T2({})` yields `out: 99` while `T2({}); T1({ n: 99 })` yields `out: 1`.
  - `T3 = { when: Ord.gt(Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty), 50), apply: [Transition.set(state.flag, true)] }`: `Pairs.commutes(T1, T3)` returns **`Verdict.True`**, yet `T1({ n: 99 }); T3({})` succeeds (`flag: true`) while `T3({}); T1({ n: 99 })` fails (`Why.Guard`).
- **Cause:** Commit `20a4cce95` added whole-row read emission to `packages/metakit/src/footprintWalk.ts`, but `packages/metakit/src/ops/reads.ts:31-41` (`visitRows`) and `140-163` (`readsOfRows`) were left without it. `Expr.reads` (`exprTerms.ts`), `residualSettled` (`residualJudge.ts:15,87`), `judgeNode` (`ops/judge.ts`), and `Pairs.commutes` (`transitionWrites.ts:6`, `transitionCommutes.ts:20`) all still read from `ops/reads.ts`.
- **Recommended fix:** Add `returnsRows` tracking and whole-row read emission (`[...base.segments, '*']` for `keep`, `patch`, and `find` with `Option.isNone(rows.value)`) to `packages/metakit/src/ops/reads.ts` (or have `ops/reads.ts` delegate to `footprintWalk.ts`).

---

### H3 — `Transition.footprint` omits nullable / `optionalKey` ancestor reads on nested writes, causing false `Graph.disjoint(T1.writes, T2.reads)` and incomplete state slices

- **Claim:** `Transition.footprint(T).reads` covers every state place evaluation reads to decide admission and outcome; `Graph.disjoint(T1.writes, T2.reads)` implies `T1` writes nothing `T2` reads; `Graph.ofState(fp).reads` covers the state slice required to run `T` (`item-02.md`).
- **Minimal counterexample:**
  - `State = Schema.Struct({ sub: Schema.NullOr(Schema.Struct({ x: Schema.Int })) })` (also reproduces with `Schema.optionalKey(Schema.Struct({ x: Schema.Int }))`).
  - `T1`: `Transition.set(state.sub, null)` (`writes: must: [['state', 'sub']]`).
  - `T2`: `Transition.set(state.sub.x, input.n)`.
  - `Transition.footprint(T2).reads` is `must: [['input', 'n']], may: Some([])` (zero state reads).
  - `Graph.disjoint(Transition.footprint(T1).writes, Transition.footprint(T2).reads)` returns **`true`**.
  - On `s0 = { sub: { x: 1 } }`: `Transition.step(T2, s0, { n: 5 })` succeeds (`{ sub: { x: 5 } }`), and physically reads `state.sub`. After stepping `T1` (`s1 = { sub: null }`), `Transition.step(T2, s1, { n: 5 })` fails with `Refused(Why.Unwritable: "sub.x" is under "sub", which holds no value: write the whole value)`.
- **Cause:** `packages/metakit/src/footprint.ts:151` records union-tag checks via `variantReads(transition)`, but never emits the ancestor path reads (`['state', ...write.target.slice(0, k)]`, `1 <= k < write.target.length`) that `writeAt` (`packages/metakit/src/transitionStep.ts:219-249`) inspects on every step to refuse writes under `Option`, `null`, or missing parents.
- **Recommended fix:** In `packages/metakit/src/footprint.ts` (`of`), for each write with `write.target.length > 1`, emit each ancestor prefix `['state', ...write.target.slice(0, k)]` that may hold `null`, `undefined`, or `Option` (or all ancestor prefixes when no state Schema proves presence) as a `must` read, analogous to `variantReads`.

---

### H4 — `Transition.footprint`'s `checked()` marks `Schema.optionalKey` input/supplied fields as `must` and omits required `Schema.Unknown` / `Schema.Any` fields

- **Claim:** `item-02.md`: "`must` (read on every step the transition takes) ... `exact` (`may` is empty: what every step reads is exactly `must`) ... on every step taken, each `must` place was read ... Input and supplied values: Their check reads each field it checks (`checkOf`'s `Struct`), `must`, on every step it admits."
- **Minimal counterexample:**
  - `State = Schema.Struct({ x: Schema.Int })`.
  - `Input = Schema.Struct({ req: Schema.Int, opt: Schema.optionalKey(Schema.Int), anyField: Schema.Unknown })`.
  - `T = Transition.make({ state: State, input: Input, apply: ({ state, input }) => [Transition.set(state.x, input.req)] })`.
  - `Transition.footprint(T).reads` is `must: [['input', 'req'], ['input', 'opt']], may: Some([])` (`Graph.exact = true`).
  - Stepping `T` on `{ x: 0 }` with admitted input `{ req: 5, anyField: 1 }` (`opt` omitted):
    1. `input.opt` is never present and never read, falsifying `reads.must` and `Graph.exact`.
    2. `input.anyField` is physically read by `admits` (`valueCheck.ts:238`) and its presence is required for admission (`{ req: 5 }` without `anyField` is refused with `Why.Input`), yet `['input', 'anyField']` is absent from both `reads.must` and `reads.may`.
- **Cause:** `packages/metakit/src/footprint.ts:95-96` (`checked`):
  ```ts
  Struct: ({ fields }) =>
    fields.flatMap(field => (Check.$is('Anything')(field.check) ? [] : [[slice, field.name]])),
  ```
  emits every non-`Anything` field as `must` without checking `field.optional`, and drops `Check.Anything` fields even though `packages/metakit/src/valueCheck.ts:236-240` checks `holds(value, field.name)` for required fields and reads `value[field.name]` whenever present.
- **Recommended fix:** Return `Found` (`{ place, must }`) from `checked()`: for `Struct` fields, emit `must: !field.optional` (optional fields belong in `may`; required fields — including required `Check.Anything` fields checked by `holds()` — belong in `must`). In `valueCheck.ts:238`, avoid reading `value[field.name]` when `Check.$is('Anything')(field.check)` so an optional `Schema.Unknown` field is not physically read.

---

### H5 — `observeStructured` skips target matching for `arr.with` and `Rows(patch)`, producing incomplete `stepObserved` writes and wrong `applyObserved` replays

- **Claim:** `Machine.stepObserved` reports every write a step made, and `Machine.applyObserved(before, obs.writes)` equals the state produced by `Transition.step` (agreement across interpreted step, observed writes, and replay).
- **Minimal counterexample:**
  - `Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, qty: Schema.Int })`, `Rows = Arr.keyed(Row, Key.by(e => [e.org, e.seq]))`.
  - `State = Schema.Struct({ a: Rows, b: Rows, rep: Row })`.
  - `T = Transition.make({ state: State, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.a, Arr.with(state.b, 0, state.rep))] })` (also reproduces when `state.a` is assigned a `Rows(patch)` over `state.b` of the same length).
  - `s0 = { a: [{ org: 'a', seq: 0, qty: 1 }, { org: 'a', seq: 1, qty: 2 }], b: [{ org: 'b', seq: 0, qty: 10 }, { org: 'b', seq: 1, qty: 20 }], rep: { org: 'r', seq: 9, qty: 99 } }`.
  - `Transition.step` yields `a = [{ org: 'r', seq: 9, qty: 99 }, { org: 'b', seq: 1, qty: 20 }]`.
  - `stepObserved` emits only `keyed-remove ['a', 0]` and `keyed-insert ['r', 9]` at index `0`, omitting the replacement at index `1`.
  - `applyObserved(s0, obs.writes)` yields `a = [{ org: 'r', seq: 9, qty: 99 }, { org: 'a', seq: 1, qty: 2 }]` != `step.state.a`.
- **Cause:** `packages/metakit/src/keyedTerms.ts:192-205` (`observeStructured`) checks `Node.$is('Rows')(node) && node.fold.id === 'patch'` and `Node.$is('Call')(node) && node.op.id === 'arr.with'` without checking `readsTargetOf(path)(node.over.list)` / `readsTargetOf(path)(node.args[0]!)`.
- **Recommended fix:** In `packages/metakit/src/keyedTerms.ts:192-205`, require `Node.RowsOver.$is('List')(node.over) && readsTargetOf(path)(node.over.list)` for `patch` and `node.args.length === 3 && readsTargetOf(path)(node.args[0]!)` for `arr.with`, returning `undefined` otherwise so `stepObserved` falls back to `{ kind: 'path', path, value: latest }`.

---

### H6 — `Transition.patch` on a `Sets.of` field inside a keyed list produces an Array in `Transition.step` while `applyObserved` produces a `Set`, breaking step/replay agreement

- **Claim:** Interpreted step (`Transition.step`), observed writes (`stepObserved`), and replay (`applyObserved`) agree on the post-step state, and held values (`Sets.of`) survive every write.
- **Minimal counterexample:**
  - `Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })`, `Rows = Arr.keyed(Row, e => e.id)`, `State = Schema.Struct({ rows: Rows })`.
  - `T = Transition.make({ state: State, input: Schema.Struct({ v: Schema.Int }), apply: ({ state, input }) => [Transition.patch(state.rows, 'a', r => ({ tags: Sets.include(r.tags, input.v) }))] })` (reproduces for both scalar-keyed and `Key.by` structured-keyed lists).
  - `s0 = { rows: Keyed.make(Rows, [{ id: 'a', tags: new Set([1]) }]) }`, input `{ v: 2 }`.
  - `Transition.step` leaves row `'a'.tags` as the plain array `[1, 2]` (`tags instanceof Set === false`, `Schema.is(State)(stepped.state) === false`).
  - `stepObserved` emits `{ kind: 'keyed-field', path: ['rows'], key: { field: 'id', value: 'a' }, field: 'tags', value: [1, 2] }`, and `applyObserved` rebuilds `new Set([1, 2])` (`tags instanceof Set === true`, `Schema.is(State)(replayed) === true`).
  - `Equal.equals(stepped.state, replayed)` is **`false`**.
- **Cause:** `packages/metakit/src/ops/folds.ts:249-252` (`writeFields`, called by `patchFold`) rebuilds `HeldList` (`isHeldList(held)`) and `Option` (`Option.isOption(held)`), but never rebuilds `Set` when `held instanceof Set && Array.isArray(value)`, whereas `applyObserved`'s `rebuildHeld` (`transitionObserveSchema.ts`) does.
- **Recommended fix:** In `packages/metakit/src/ops/folds.ts:248-253` (`writeFields`), rebuild a `Set` when `held instanceof Set && Array.isArray(value)` (preserving row identity when the set elements are unchanged).

---

### H7 — `Compile.source` lowered JS disagrees with interpreted `Transition.step`, in-process `Compile`, and `stepObserved` on `writes` and state for `Lit(-0)`

- **Claim:** Reported `writes` (and resulting state) agree across the interpreted step, the in-process `Compile` step, the lowered JS emitted by `Compile.source`, and `stepObserved`.
- **Minimal counterexample:**
  - `State = Schema.Struct({ x: Schema.Number })`, `Input = Schema.Struct({})`.
  - `T = Transition.make({ state: State, input: Input, apply: ({ state }) => [Transition.set(state.x, -0)] })`.
  - Initial state: `{ x: 0 }`.
  - Interpreted `Transition.step` / `stepObserved`: `writes: []`, `state.x` is `+0` (`Object.is(state.x, -0) === false`).
  - In-process `Compile.transition(T)({ x: 0 }, {})`: `writes: []`, `state.x` is `+0`.
  - Evaluated `Compile.source(Compile.transition(T))` lowered JS on `({ x: 0 }, {})`: **`writes: [['x']]`**, **`state.x` is `-0`** (`Object.is(state.x, -0) === true`).
- **Cause:** `packages/metakit/src/compileNode.ts:270-275` lowers `Lit` via `plainLiteral(value)` without normalizing `-0` to `0`, whereas `packages/metakit/src/ops/eval.ts:18,111` applies `normalizeRead(value)` (`Object.is(value, -0) ? 0 : value`). `packages/metakit/src/loweredStep.ts:68` then sees `Object.is(0, -0) === false`, writes `-0`, and records `['x']` in `writes`.
- **Recommended fix:** Normalize `-0` to `0` in `packages/metakit/src/compileNode.ts:270-275` (or in `compileHeld.ts`'s `plainLiteral`), matching `ops/eval.ts:18,111`.

---

## What held, and over how many cases

1. **Seeded generated disjointness search (`probe-05-fuzz-search.ts`, seed `20261206`):**
   - **43,440** `(transition, term, state, input)` pairs evaluated; **37,788** admitted disjoint steps across 27 transitions (`patch` scalar/dynamic/rename/Option/plain/Option-list/NullOr-list/Key.by-tuple, `patchWhere`, `remove`, `insert`, `append`, `move`, `setAt`, `include`/`exclude` on `Sets.of`, `set`, `Machine.each` single and nested including key rename) × 250 randomly generated derived terms (`find`, `byKey`, `keep` positive/negated/predicated, `sum`, `min`, `max`, `count` 1-arg and 2-arg, `any`, `every`, `at`, `Arr.with`, `Opt.getOrElse`, `Opt.filter`, `Expr.when`, `Expr.match`, nested keyed-list folds, `Key.by` tuple folds, `Sets.union`/`intersect`/`difference`/`count`/`has`/`subset`) × 120 random states (empty/1/2/3 rows, `null`, `Option.none()`, `MAX_SAFE_INTEGER`, NUL strings, lone surrogates): **0 failures**.
   - **598** `stepObserved` + `applyObserved` replay checks in the same search: **0 failures**.
2. **Targeted fold & provenance matrix (`probe-01-folds-provenance.ts`):**
   - **3,462** pairs checked (**3,413** admitted disjoint steps) across `byKey`, `find` (whole row & valued, `Bool.and`, `Expr.when`), `keep` (positive & negated pins), nested folds over `keep`/`patch`/`Arr.with`, `reduce` (custom commutative monoid), `Arr.at`, `Rec.get(Arr.byKey)`, `Expr.when`/`Expr.match` over lists, `Option`/`NullOr` lists with `Opt.getOrElse`/`Opt.filter`, `Sets.of`, and scalar key renames: **0 failures**.
3. **Structured keys, nullable/Option scalar keys, lone surrogates (`probe-02-keys-sets-reads.ts`, `probe-07-corners-and-verify.ts`):**
   - **304** checks across `Key.by` tuple, struct (including reversed field order), and single structured field selectors; nullable and `Option` scalar keys (`null` vs `'a'`, key renames `null -> 'a'`); `-0` vs `0` in structured keys; lone surrogate `'\uD800'` vs `'\uFFFD'` scalar keys: **0 `Graph.disjoint` failures** (the 6 failures in Probe 02 were H4, H5, and H6 above).
4. **Composition: `Machine.each`, nested `Machine.each`, `Machine.states`, `Graph.analyze` (`probe-03-composition.ts`, `probe-07-corners-and-verify.ts`):**
   - **130** checks covering `Machine.each` (single, nested two levels deep, key renames at outer and inner levels, nested struct writes, opaque child, `Sets.of` child, nested union `writeChecks`, opaque optional-key deletion), `Machine.states` (child machines, `Machine.each` inside states, staying vs switching transitions, `choose` transitions), `Graph.analyze` (`affectedBy`), and `stepObserved`/`applyObserved`: **0 failures**.
5. **Getter-instrumented `must`-read accuracy (`probe-09-compile-and-must-fuzz.ts`, seed `99887766`, plus `probe-06-deep-audit.ts`):**
   - **2,383** `must`-read evaluations across 120 random expressions × 20 random states (`sum`, `min`, `max`, `count`, `any`, `every`, `find`, `keep`, `Arr.with`, `If`, `Match`, `Opt.getOrElse`, `Option`/`NullOr` lists): **0 false `must` failures** on expression walks. *(Note: `probe-06-deep-audit.ts` observed an internal `Keyed.rebuild` getter read of `row.id` during `Arr.keep` on a held `Keyed` list; this is an internal index rebuild on valid unique keys that cannot affect semantic output, per `item-02.md` §"Rejected: Physical reads as the definition".)*
6. **Compiled-path agreement (`probe-09-compile-and-must-fuzz.ts`, `probe-04-agreement-and-attacks.ts`, `probe-06-deep-audit.ts`):**
   - **1,226** checks (outside H7's `Lit(-0)`) comparing `Compile.machine` in-process, evaluated `Compile.source` lowered JS, `stepObserved`, `applyObserved`, and `Transition.footprint.writes` across `set`, `add`, `Option` writes, nullable sub-struct writes, `patch`, `remove`, `insert`, key renames, `Machine.each` (including `Option` fields), and `Machine.states`: **0 failures**.
