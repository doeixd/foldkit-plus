# Reader review: `Expr.judge` (and `Interpreter.judge`)

- **Date:** 2026-12-06
- **Commit:** `fa1efc6ad`
- **Reviewer:** Gemini 4 Neon (independent reviewer, read-only on source)
- **Reader under review:** `Expr.judge` (`packages/metakit/src/exprRead.ts` -> `judgeNode` / `settleNode` in `packages/metakit/src/ops/judge.ts` and its callees `ops/partial.ts`, `ops/partialRows.ts`, `ops/folds.ts`, `ops/rows.ts`, `ops/laws.ts`, `ops/lawsForeign.ts`, `ops/kind.ts`) and `Interpreter.judge` (`packages/metakit/src/interpreterRun.ts`, `interpreterBackend.ts`, `interpreterLayers.ts`).
- **Reference:** `packages/metakit/docs/semantics.md` and `Expr.evalResult` / `evalNode` (`packages/metakit/src/ops/eval.ts`).
- **Existing tests reviewed:** `packages/metakit/test/reader-agreement.test.ts`, `packages/metakit/test/lean-judge.differential.test.ts`.
- **Total cases run:** 11,094 across 8 probe scripts under `packages/metakit/.rreview-judge/` (10,989 `Expr.judge` vs `Expr.evalResult` cases + 100 `Interpreter.judge` cross-checks + 5 `judgeNode` vs `residualVerdict` parity checks).
- **Summary:** **9 High**, **3 Medium**, **3 Low** findings.

---

## High findings (wrong answers vs `Expr.evalResult` / `evalNode`)

### H1. `holdsNoNulText` / `isPortableRead` accepts every `SchemaAST.Objects` without checking its fields or index signatures

- **Location:** `packages/metakit/src/ops/kind.ts:12-24` (`holdsNoNulText`), used by `isPortableRead` -> `view.isPortableRead` (`src/ops/judge.ts:113-116`) -> `Eq.is` reflexive law (`src/ops/laws.ts:167`) and `Eq.in` empty-list law (`src/ops/eq.ts:62`).
- **Probes:** `.rreview-judge/probe-01-equality-and-admitted.ts` (10 disagreements), `.rreview-judge/probe-08-deep-corners.ts` (4 disagreements).
- **Exact inputs (all 100% Schema-valid, passing `Schema.decodeUnknownSync`):**
  1. `Env = Schema.Struct({ row: Schema.Struct({ name: Schema.String, score: Schema.Number }) })`
     - `Eq.is($.row, $.row)` with `partialEnv = {}`, `fullEnv = { row: { name: 'a\u0000b', score: 1 } }` (or `{ row: { name: 'ok', score: NaN } }`).
     - **`Expr.judge`:** `Verdict.True`
     - **`Expr.evalResult`:** `Refusal({ reason: 'unportable', at: 'eq.is' })` (or `Refusal({ reason: 'non-finite', at: 'eq.is' })`).
  2. `Eq.in($.row, [])` with `partialEnv = {}`, `fullEnv = { row: { name: 'a\u0000b', score: 1 } }` (or `{ row: { name: 'ok', score: NaN } }`).
     - **`Expr.judge`:** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Refusal({ reason: 'unportable', at: 'eq.in' })` (or `Refusal({ reason: 'non-finite', at: 'eq.in' })`).
  3. Same failure for `Schema.Array(Item)`, `Schema.Tuple([Schema.Int, Item])`, `Schema.Record(Schema.String, Schema.String)`, `Schema.Option(Item)`, `Schema.Array(Schema.Option(Item))`, and inside folds: `Bool.or(true, Arr.any($.list, e => Eq.is(e, e)))` returns `Verdict.True` while `Expr.evalResult` on `[{ s: 'ok', n: NaN }]` returns `Refusal({ reason: 'non-finite', at: 'eq.is' })`.
- **Root cause:** `holdsNoNulText` returns `true` for any `SchemaAST.isObjects(member)` without checking `member.propertySignatures` or `member.indexSignatures`, whereas `Node.refusedForEquality` recursively inspects plain objects and refuses nested NUL strings and `NaN`.
- **Recommended fix:** In `holdsNoNulText`, replace `SchemaAST.isObjects(member)` with a recursive check requiring every property signature's type and every index signature's value type to satisfy `holdsNoNulText` (guarding against cycles/suspended ASTs).

---

### H2. `admitted(value)` does not inspect plain objects or `Option.some` values for non-finite numbers

- **Location:** `packages/metakit/src/ops/kind.ts:54-58` (`admitted`), used by `view.cannotRefuse` (`src/ops/judge.ts:111`), `nullBesideUnrefused` (`src/ops/laws.ts:40`), `callCannotRefuse` (`src/ops/kind.ts:308-318`), and `keyedPin.ts:61` (`pinOf`).
- **Probes:** `.rreview-judge/probe-01-equality-and-admitted.ts` (7 disagreements), `.rreview-judge/probe-05-folds-and-related.ts` (2 full-env disagreements on `Keyed`), `.rreview-judge/probe-08-deep-corners.ts` (1 disagreement).
- **Exact inputs (all 100% Schema-valid, passing `Schema.decodeUnknownSync`):**
  1. `Env = Schema.Struct({ x: Schema.NullOr(Schema.Int), obj: Schema.Struct({ a: Schema.Number }) })`
     - `Bool.or(true, Eq.is($.x, $.obj))` with `partialEnv = { obj: { a: NaN } }`, `fullEnv = { x: 1, obj: { a: NaN } }`.
     - **`Expr.judge`:** `Verdict.True` (and `Bool.and(false, Eq.is($.x, $.obj))` gives `Verdict.False(witness: None)`).
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite', at: 'eq.is' })`.
  2. `Bool.or(true, Eq.is($.x, Expr.lit({ a: NaN })))`, `Bool.or(true, Eq.is($.x, Expr.lit([{ a: NaN }])))`, `Bool.or(true, Eq.equals($.x, $.obj))`, `Bool.or(true, Eq.among($.x, [{ a: NaN }]))`, and `Bool.or(true, Eq.is($.x, $.optList))` with `optList = [Option.some(NaN)]`:
     - **`Expr.judge`:** `Verdict.True`
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite' })`.
  3. Via `nullBesideUnrefused`: `Eq.equals(Expr.lit(null), Opt.getOrElse($.x, Expr.lit({ a: NaN })))` with `partialEnv = {}`, `fullEnv = { x: null, ... }`.
     - **`Expr.judge`:** `Verdict.False(witness: None)` (folded to `null`)
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite', at: 'eq.equals' })`.
  4. Full-environment disagreement via `Arr.keyed` `probe` vs `partialRows`:
     - `Items = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Int }), e => e.id)`
     - `Arr.any($.items, e => Bool.and(Eq.is(e.id, 'a'), Eq.is(e.qty, Expr.lit({ a: NaN }))))` on `fullEnv = { items: Keyed.make(Items, [{ id: 'b', qty: 5 }]) }`.
     - **`Expr.judge`:** `Verdict.False(witness: Some(Refusal({ reason: 'non-finite', at: 'eq.is' })))`
     - **`Expr.evalResult`:** `Success(false)` (because `keyedPin.ts` checks `cannotRefuse` -> `admitted({ a: NaN }) === true`, causing `eval`'s `probe` to skip row `'b'`, while `judge`'s `partialRows` scans row `'b'`).
- **Root cause:** `admitted` only recurses into `Array.isArray(value)` and checks `Number.isFinite` on top-level numbers; plain objects and `Option.some` containing `NaN` (or `Infinity`) pass `admitted` because `Node.holdsNul` only checks for `\u0000`, while `Node.refusedForEquality` rejects nested `NaN`.
- **Recommended fix:** Make `admitted` recursively traverse arrays, `Option.some`, and plain objects (with a cycle `Set`), returning `false` on any non-finite number, NUL string, or `Refusal`.

---

### H3. `isWhole` treats non-plain-object containers (`Option.some`, `Keyed`, `Set`) as unconditionally whole

- **Location:** `packages/metakit/src/ops/partial.ts:92-106` (`isWhole`).
- **Probes:** `.rreview-judge/probe-02-partial-wholeness-and-containers.ts` (8 disagreements), `.rreview-judge/probe-03-absence-and-edge-values.ts` (1 disagreement).
- **Exact inputs:**
  1. `Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })`, `Outer = Schema.Struct({ inner: Schema.Option(Inner) })`, `Env = Schema.Struct({ outer: Outer, outer2: Outer, list: Schema.Array(Schema.Option(Inner)), list2: Schema.Array(Schema.Option(Inner)) })`.
     - `partialOuter = { outer: { inner: Option.some({ a: 1 }) }, outer2: { inner: Option.some({ a: 1, b: 2 }) } }`, completion `fullEnv` has `b: 2` on `outer.inner`.
     - `Eq.is($.outer, $.outer2)` and `Eq.is(Rec.get($.outer, o => o.inner), { a: 1, b: 2 })`:
       - **`Expr.judge`:** `Verdict.False(witness: None)`
       - **`Expr.evalResult`:** `Success(true)`
     - `Eq.is(Rec.get($.outer, o => o.inner), { a: 1 })`:
       - **`Expr.judge`:** `Verdict.True`
       - **`Expr.evalResult`:** `Success(false)`
     - Same for `Schema.Array(Schema.Option(Inner))` via `Eq.is($.list, $.list2)` and `Eq.is(Arr.at($.list, 0), ...)`, and for `Expr.opaque({ name: 'checkB', reads: [$.list] }, env => ...)` which runs prematurely on `[Option.some({ a: 1 })]` and returns `Verdict.False` while `evalResult` returns `true`.
  2. `Items = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Int }), e => e.id)`:
     - `partialEnv = { items: Keyed.make(Items, [{ id: 'a' }, { id: 'b', qty: 20 }]), items2: fullEnv.items2 }`, completion has `qty: 10` on `'a'`.
     - `Eq.is($.items, $.items2)`:
       - **`Expr.judge`:** `Verdict.False(witness: None)`
       - **`Expr.evalResult`:** `Success(true)`
  3. `SetEnv = Schema.Struct({ s: Sets.of(Schema.Struct({ a: Schema.Int, b: Schema.Int })), s2: ... })`:
     - `partialEnv = { s: new Set([{ a: 1 }]), s2: new Set([{ a: 1, b: 2 }]) }`, completion has `b: 2`.
     - `Eq.is($.s, $.s2)`:
       - **`Expr.judge`:** `Verdict.False(witness: None)`
       - **`Expr.evalResult`:** `Success(true)`
- **Root cause:** Line 97 (`if (!isPlainObject(value)) return true`) treats `Option.some(...)`, `Keyed`, and `Set` instances as atomic scalars without recursing into their payloads or elements.
- **Recommended fix:** In `isWhole`:
  - If `Option.isOption(value)`: return `Option.isNone(value) || isWhole(value.value, Option.flatMap(ast, optionInner))`.
  - If `isHeldList(value)`: check `value.toArray().every((el, idx) => isWhole(el, elementAt(idx)))`.
  - If `value instanceof Set`: check `Array.from(value).every(el => isWhole(el, elementAt(0)))`.

---

### H4. `lookupPartial` does not handle `HeldList` (`Keyed`) segments and reads internal `Keyed` properties

- **Location:** `packages/metakit/src/ops/partial.ts:113-134` (`lookupPartial`) vs `packages/metakit/src/ops/eval.ts:21-41` (`readSegments`).
- **Probe:** `.rreview-judge/probe-02-partial-wholeness-and-containers.ts` (2 wrong verdicts + 1 complete-env `Unknown`).
- **Exact inputs (on a complete environment):**
  - `Items = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Int }), e => e.id)`
  - `fullEnv = { items: Keyed.make(Items, [{ id: 'a', qty: 10 }, { id: 'b', qty: 20 }]) }`
  - `keyFieldPath = Path.make(['items', 'keyField'])`
  1. `Eq.is(keyFieldPath, 'id')` on `partialEnv = fullEnv`:
     - **`Expr.judge`:** `Verdict.True` (reads own property `Keyed.keyField === 'id'`)
     - **`Expr.evalResult`:** `Success(false)` (`readSegments` calls `rowAtSegment(keyed, 'keyField')` -> `null`)
  2. `Opt.isNone(keyFieldPath)` on `partialEnv = fullEnv`:
     - **`Expr.judge`:** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Success(true)`
  3. (Completeness corollary) `Eq.is(Path.make(['items', '0', 'qty']), 10)` on `partialEnv = fullEnv` returns `Verdict.Unknown('missing environment: items.0.qty')` where `evalResult` returns `Success(true)`.
- **Root cause:** `readSegments` intercepts `isHeldList(current)` and delegates to `rowAtSegment(current, segment)`, whereas `lookupPartial` runs `Object.hasOwn(current, segment)` directly against the `Keyed` instance (exposing its own fields `keyField`, `index`, `tree`, `structured` and missing numeric indices `'0'`, `'1'`, ...).
- **Recommended fix:** Add the `if (isHeldList(current))` branch from `readSegments` to `lookupPartial` (returning `Option.some(null)` when `rowAtSegment` is `Option.none()`, or advancing to `row.value`).

---

### H5. `rewriteForeign` applies `identity` and binary `idempotent` rewrites that drop `applyForeign`'s non-finite and NUL output checks

- **Location:** `packages/metakit/src/ops/lawsForeign.ts:289-315` (`rewriteForeign`).
- **Probes:** `.rreview-judge/probe-06-foreign-ops-and-laws.ts` (12 disagreements: 6 under `trusted`, 6 under `verified`), `.rreview-judge/probe-08-deep-corners.ts` (2 disagreements producing wrong `Verdict.True`).
- **Exact inputs (all 100% Schema-valid, passing `Schema.decodeUnknownSync`, under BOTH `Expr.RewritePolicy.trusted` AND `Expr.RewritePolicy.verified(evidence)` with genuine `attestClaims` evidence):**
  1. `fAdd = Operation.define({ id: 'probe.fAdd2', version: 1, args: [Schema.Number, Schema.Number], returns: Schema.Number, nulls: 'strict', claims: { identity: { value: 0, side: 'both' } } })` with `run: ([a, b]) => a + b`.
     - `Bool.not(Eq.among(fAdd($.n, 0), []))` with `partialEnv = {}`, `fullEnv = { n: NaN }` (or `{ n: Infinity }`).
     - **`Expr.judge` (trusted & verified):** `Verdict.True`
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite', at: 'probe.fAdd2', detail: 'gave NaN' })` (or `'gave Infinity'`).
  2. `Eq.among(fAdd($.n, 0), [])` and `Eq.among(fMax($.n, $.n), [])` (`claims: { idempotent: true }`) on `{ n: NaN }` / `{ n: Infinity }`:
     - **`Expr.judge` (trusted & verified):** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite' })`.
  3. `fConcat` (`args: [Schema.String, Schema.String]`, `returns: Schema.String`, `identity: { value: '', side: 'both' }`), `Eq.among(fConcat($.s, ''), [])` on `{ s: 'a\u0000b' }`:
     - **`Expr.judge` (trusted & verified):** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Refusal({ reason: 'unportable', at: 'probe.fConcat' })`.
  4. `fMerge` (`args: [Box, Box]`, `returns: Box` where `Box = Schema.Struct({ a: Schema.Number })`, `idempotent: true`), `Eq.among(fMerge($.box, $.box), [])` on `{ box: { a: NaN } }`:
     - **`Expr.judge` (trusted & verified):** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Refusal({ reason: 'non-finite', at: 'probe.fMerge' })`.
- **Root cause:** `applyForeign` (`src/ops/foreignCall.ts:88-104`) always refuses non-finite numbers (including inside returned objects) and NUL characters in returned text, even when the operation's `Schema.Number` / `Schema.String` / struct Schema admits them. `rewriteForeign` checks `withinSchema` (which accepts `Schema.Number` within `Schema.Number` and `Schema.String` within `Schema.String`) and eliminates the foreign call `op(x, identity) -> x` or `op(x, x) -> x`, losing `applyForeign`'s refusal screen. (Unary `idempotent` `f(f(x)) -> f(x)` is safe because one call to `f` remains.)
- **Recommended fix:** In `rewriteForeign`, guard `identity` and binary `idempotent` with `view.cannotRefuse(operand)` (after fixing H2 so `admitted` checks objects recursively, and with an equivalent check that struct ASTs admit no non-finite/NUL fields) so an operand that can hold `NaN`, `Infinity`, or `\u0000` is never returned bare in place of a foreign call.

---

### H6. `partialRows` disagrees with `evalNode` on sparse arrays

- **Location:** `packages/metakit/src/ops/partialRows.ts:86-96` and `packages/metakit/src/ops/rows.ts:94-95` (`indicesOf`).
- **Probe:** `.rreview-judge/probe-03-absence-and-edge-values.ts` (2 disagreements on a complete environment).
- **Exact inputs:**
  - `const sparse: Array<number | null> = []; sparse.length = 2; sparse[1] = 5`
  - `fullEnv = { xs: sparse, flag: true }`, `partialEnv = fullEnv`.
  1. `Arr.any($.xs, e => Opt.isNone(e))`:
     - **`Expr.judge`:** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Success(true)`
  2. `Eq.is(Arr.count($.xs, e => Opt.isNone(e)), 1)`:
     - **`Expr.judge`:** `Verdict.False(witness: None)`
     - **`Expr.evalResult`:** `Success(true)`
- **Root cause:** `Array.prototype.map` skips holes in sparse arrays. In `partialRows.ts`, `elements.map((_, index) => answer(where, index))` leaves slot 0 empty; spreading `[...tests]` converts the hole to `undefined`, which `reader.known(undefined)` treats as `Option.some(undefined)`, so `valueOf(tests[undefined])` yields `null` (`passing(null) === false`). In `eval`, `indicesOf` (`elements.map((_, i) => i)`) yields `undefined` for slot 0 during `for..of`, evaluating `where` with `elements[undefined] === undefined` (read as `null`, where `Opt.isNone(null)` is `true`).
- **Recommended fix:** Use `Array.from({ length: elements.length }, (_, index) => ...)` in both `indicesOf` (`src/ops/rows.ts:95`) and `partialRows.ts:86-96`, and ensure an array element that is `undefined` (or a hole) is read as `null` consistently in both `eval` and `judge` when the enclosing list is known.

---

### H7. `relatedWhole` treats a related-rows slot with `whole: false` as whole

- **Location:** `packages/metakit/src/ops/partial.ts:72-82` (`relatedWhole`).
- **Probe:** `.rreview-judge/probe-08-deep-corners.ts` (1 disagreement).
- **Exact input:**
  - `Owner = Schema.Struct({ id: Schema.Int })`, `Env = Schema.Struct({ owner: Owner, owner2: Owner })`, `relKey = Node.relatedSegment('items')`.
  - `partialEnv = { owner: { id: 1, [relKey]: { rows: [], whole: false } }, owner2: { id: 1, [relKey]: { rows: [], whole: true } } }`
  - `fullEnv = { owner: { id: 1, [relKey]: { rows: [], whole: true } }, owner2: { id: 1, [relKey]: { rows: [], whole: true } } }`
  - `Eq.is($.owner, $.owner2)`:
    - **`Expr.judge`:** `Verdict.False(witness: None)`
    - **`Expr.evalResult`:** `Success(true)`
- **Root cause:** `relatedWhole` checks `typeof slot['whole'] === 'boolean'` instead of `slot['whole'] === true`, so an owner row whose related-rows slot is explicitly partial (`whole: false`) passes `isWhole` when `rows` is empty (or contains only primitives).
- **Recommended fix:** Change `typeof slot['whole'] === 'boolean'` to `slot['whole'] === true` in `src/ops/partial.ts:79`.

---

### H8. `holdsRead` for `RowsOver.Related` returns `true` unconditionally

- **Location:** `packages/metakit/src/ops/kind.ts:241-245` (`holdsRead`), used by `foldCannotRefuse` (`src/ops/judge.ts:307`).
- **Probe:** `.rreview-judge/probe-05-folds-and-related.ts` (4 disagreements).
- **Exact inputs:**
  - `relatedAny` = `Rows(any, Related(of: $.owner, relation: 'items'), where: Ord.gt(each.v, 0))` over `Env = Schema.Struct({ owner: Schema.Struct({ id: Schema.Int }) })`.
  - `Bool.or(true, relatedAny)` with `partialEnv = {}`:
    - On `fullEnv = { owner: { id: 1, '<items': 'not-a-slot' } }`:
      - **`Expr.judge`:** `Verdict.True`
      - **`Expr.evalResult`:** `Refusal({ reason: 'ill-typed', at: 'rows.any', detail: 'expected { rows, whole } at "<items", got string' })`.
    - On `fullEnv = { owner: 42 }`:
      - **`Expr.judge`:** `Verdict.True`
      - **`Expr.evalResult`:** `Refusal({ reason: 'ill-typed', at: 'rows.any', detail: 'expected a row, got number' })`.
    - On `fullEnv = { owner: { id: 1, '<items': { rows: [{ v: 1 }], whole: false } } }`:
      - **`Expr.judge`:** `Verdict.True` (and `Bool.and(false, relatedAny)` gives `Verdict.False(witness: None)`)
      - **`Expr.evalResult`:** `Refusal({ reason: 'unsupported', at: 'rows.any', detail: 'the environment holds some of the related rows, and evaluation needs all' })`.
- **Root cause:** `holdsRead` returns `true` for any `Related` path without even checking that `path.ast` is a struct, and no Schema declares or validates `<relation` slots.
- **Recommended fix:** Return `false` for `Related` in `holdsRead` unless `path.ast` guarantees a row and the environment contract guarantees well-formed complete `{ rows, whole: true }` slots (at minimum require `Option.exists(path.ast, ast => present(ast).every(SchemaAST.isObjects))`, and return `false` if malformed slots can arrive).

---

### H9. `knownVerdict` invents `Refusal(ill-typed, at: 'transition guard')` for non-boolean values where `Expr.evalResult` succeeds

- **Location:** `packages/metakit/src/ops/judge.ts:396-406` (`knownVerdict`).
- **Probe:** `.rreview-judge/probe-04-control-flow-and-refusals.ts` (4 disagreements).
- **Exact inputs:**
  1. `Expr.opaque({ name: 'returns42', reads: [$.n] }, () => 42 as unknown as boolean)` on `{ n: 1 }`.
  2. `$.b` (`Schema.Boolean`) on `{ b: 42 }`.
  3. `Arr.at($.list, 0)` on `{ list: [42] }`.
  4. `Expr.when(true, { then: 42, else: false })` on `{}`.
  - **`Expr.judge`:** `Verdict.False(witness: Some(Refusal({ reason: 'ill-typed', at: 'transition guard', detail: 'expected a boolean, got number' })))`
  - **`Expr.evalResult`:** `Success(42)` (no refusal; `Expr.holds` returns `false`).
- **Root cause:** `knownVerdict` embeds `Transition.step`'s guard refusal rule (`src/transitionStep.ts:93-96`) directly into `Expr.judge`. As a result, `Expr.judge` reports a refusal witness (`at: 'transition guard'`) when `Expr.evalResult` did not refuse — contradicting both `Expr.evalResult` and the contract checked in `reader-agreement.test.ts:262-264`.
- **Recommended fix:** Keep `Expr.judge`'s witness strictly for refusals produced by expression evaluation (`Node.isRefusal(value)` -> `Option.some(value)`, otherwise `Option.none()`), and apply the `'transition guard'` non-boolean refusal in `Transition.can` (or explicitly document and harmonize `Expr.evalResult` / `Expr.judge` / `semantics.md`).

---

## Medium findings

### M1. `judgeNode` and `residualVerdict` disagree on `Eq.in` / `Eq.among` with 2+ literal candidates (and on `Arr.reduce` without implementation)

- **Location:** `packages/metakit/src/ops/judge.ts:141-150` vs `packages/metakit/src/ops/kind.ts:130-131`, and `packages/metakit/src/residualJudge.ts:43` vs `packages/metakit/src/ops/judge.ts:318`.
- **Probe:** `.rreview-judge/probe-06-foreign-ops-and-laws.ts` (5/5 parity checks disagreed).
- **Exact inputs (`Env = Schema.Struct({ x: Schema.Int })`, `partialEnv = {}`):**
  - `Bool.and(false, Eq.in($.x, [1, 2]))`: `judgeNode` returns `Unknown`, `residualVerdict` returns `False`.
  - `Bool.or(true, Eq.in($.x, [1, 2]))`: `judgeNode` returns `Unknown`, `residualVerdict` returns `True`.
  - `Bool.and(false, Eq.among($.x, [1, 2]))`: `judgeNode` returns `Unknown`, `residualVerdict` returns `False`.
  - `Bool.or(true, Eq.among($.x, [1, 2]))`: `judgeNode` returns `Unknown`, `residualVerdict` returns `True`.
  - `Bool.or(true, Eq.in($.x, [1, { a: NaN }]))`: `judgeNode` returns `Unknown`, `residualVerdict` returns `True` (wrong — `residualizeNode` hits H2 via `cannotRefuseCall`, while `judgeNode` stayed `Unknown` only because it omitted the branch).
- **Root cause:** `ops/judge.ts` claims to answer identically to `residualizeNode` (`src/ops/judge.ts:6-8`, `src/residualJudge.ts:4-6`), but `openCall` omitted `cannotRefuseCall`'s `eq.in` / `eq.among` check. Separately, `residualJudge.ts:43` does not collect `rows.op` in `foreignCalls`, whereas `judge.ts:318` checks `kept.op`.
- **Recommended fix:** Share `cannotRefuseCall`'s `eq.in` / `eq.among` rule in `openCall` (after fixing H2 so `admitted` rejects `{ a: NaN }` inside candidate arrays), and include `rows.op` in `residualJudge.ts:43`.

### M2. Schema-trusting rewrites disagree with `Expr.evalResult` on wrong-tag union variants and out-of-domain literal values

- **Location:** `packages/metakit/src/ops/judge.ts:268`, `packages/metakit/src/ops/kind.ts:201-211` (`casesCoverRead`).
- **Probe:** `.rreview-judge/probe-04-control-flow-and-refusals.ts` (3 disagreements on wrong-tag / out-of-domain inputs).
- **Exact inputs:**
  - `Phase = Schema.Union([Schema.TaggedStruct('Draft', { title: Text.schema }), Schema.TaggedStruct('Published', { views: Schema.Int })])`, `status = Schema.Literals(['open', 'closed'])`.
  - `envWrongTag = { phase: { _tag: 'Archived', title: 'ok' }, status: 'invalid' }`, `partialEnv = {}`.
  - `Bool.or(true, Expr.matchTagsExhaustive($.phase, { Draft: ..., Published: ... }))`: `Expr.judge` returns `Verdict.True`; `Expr.evalResult` returns `Refusal({ reason: 'unmatched', at: 'match', detail: 'no case names "Archived"' })`.
  - `Bool.and(false, Expr.matchTagsExhaustive(...))`: `Expr.judge` returns `Verdict.False(witness: None)`; `Expr.evalResult` returns `Refusal(unmatched)`.
  - `Bool.or(true, Expr.match($.status, { open: true, closed: false }))`: `Expr.judge` returns `Verdict.True`; `Expr.evalResult` returns `Refusal(unmatched)`.
- **Note:** On `partialEnv = { phase: { _tag: 'Archived' } }` (tag present), `Expr.judge` and `Expr.evalResult` agree on `Refusal(unmatched)`. The disagreement occurs only when the unknown field is absent from `partialEnv` and its completion violates its declared Schema. Unlike `Expr.evaluate`, `Expr.judge`'s doc comment (`src/exprRead.ts:88-93`) and `docs/semantics.md` do not warn that `Expr.judge` assumes omitted fields conform to their Schemas.
- **Recommended fix:** Document this precondition explicitly on `Expr.judge` and in `docs/semantics.md` (mirroring `Expr.evaluate`), and ensure callers validate untrusted inputs before judging.

### M3. `Interpreter.judge` has a narrower type signature than `Expr.judge` and cannot pass `rewritePolicy`

- **Location:** `packages/metakit/src/interpreterRun.ts:25-29`, `packages/metakit/src/interpreterBackend.ts:71-74, 114-118`.
- **Probes:** `.rreview-judge/probe-04-control-flow-and-refusals.ts`, `.rreview-judge/probe-07-seeded-fuzz.ts`.
- **Issue:** `Expr.judge` accepts `Expr<Env, boolean | null>`, `NoInfer<PartialEnv<Env>>`, and `ReaderOptions` (including `rewritePolicy`). `Interpreter.judge` accepts only `Expr<Env, boolean>` (rejecting nullable predicates such as `Ord.gt(nullableX, 0)` and `Eq.equals(nullableX, 1)` without a cast), lacks `NoInfer` on `partial`, and offers no `rewritePolicy` option.
- **Recommended fix:** Match `Expr.judge`'s type signature (`Expr<Env, boolean | null>` and `NoInfer<Expr.PartialEnv<Env>>`) on `Interpreter.judge` and `InterpreterBackend['judge']`, and support `rewritePolicy` on `MemoryBackendOptions`.

---

## Low findings

### L1. `Expr.opaque({ reads: [$.structPath] })` never settles on a struct read, even on a complete environment

- **Location:** `packages/metakit/src/ops/judge.ts:276`.
- **Issue:** `lookupPartial(env, segments, Option.none())` passes no Schema AST, so `isWhole(plainObj, Option.none())` always returns `false`. An `Opaque` node listing a struct path in `reads` therefore stays `Unknown` even when given a complete environment.
- **Recommended fix:** Carry each declared read's AST (or `PathNode`) on `Node.Opaque` so `lookupPartial` can verify struct wholeness.

### L2. Known leading refusal / `NaN` beside an open operand returns `Unknown` instead of the guaranteed refusal

- **Location:** `packages/metakit/src/ops/judge.ts:206-234`.
- **Issue:** In `Ord.gt(NaN, $.x)` or `Bool.and(Ord.gt(NaN, 0), $.b)` when `$.x` / `$.b` is missing, `Expr.judge` returns `Verdict.Unknown` even though left-to-right evaluation always returns the first operand's refusal regardless of later arguments. Sound (`Unknown`), only a completeness gap.

### L3. Indexed `Keyed` path returns `Unknown` on a complete environment, and `Arr.any` over a partial `Keyed` list produces an empty `missing environment: ` detail

- **Location:** `packages/metakit/src/ops/partial.ts:124`, `packages/metakit/src/ops/judge.ts:384-393`.
- **Probe:** `.rreview-judge/probe-02-partial-wholeness-and-containers.ts`.
- **Issue:** Side effects of H3 and H4: `Path.make(['items', '0', 'qty'])` on a full `Keyed` env gives `Unknown('missing environment: items.0.qty')`, and `Arr.any($.items, e => Eq.is(e.qty, 10))` over a `Keyed` list containing `{ id: 'a' }` (missing `qty`) gives `Unknown('missing environment: ', { kind: 'missing-env', detail: '' })`. Fixing H3 and H4 fixes both.

---

## What agrees

Across all 11,094 cases (including 7,500 seeded differential cases and 100 `Interpreter.judge` cross-checks in `probe-07`, 2,340 edge-value cases in `probe-03`, 619 fold cases in `probe-05`, and 232 control-flow/refusal cases in `probe-04`), `Expr.judge` and `Interpreter.judge` agreed completely with `Expr.evalResult` on:

- **Absence distinctions (flat & direct nested paths):** `null`, `Option.none()`, `Option.some(-0)` (normalized to `0`), missing `Schema.optionalKey` (`Unknown`), `{ k: undefined }` (`Unknown`), and paths through `null` or `Option.none()` (resolving to `null`).
- **Numeric edges & calendar arithmetic:** `NaN`, `Infinity`, `-Infinity`, `-0`, `0`, `±Number.MAX_SAFE_INTEGER`, `±(MAX_SAFE_INTEGER + 1)`, fractions (`±0.5`), `num.add`/`sub`/`mul`/`neg`/`div`/`rem`/`mulScaled` (including `onZero: 'null'` vs `'refuse'`, safe-integer overflow, `safeBoundedSum` on bounded `Schema.Int`/`Schema.Finite`), and `time.addDays`/`addMonths`/`daysBetween`/`startOfMonth`/`overlaps` at `EARLIEST_DAY`/`LATEST_DAY`.
- **Text edges:** empty strings, ASCII edge whitespace, NUL (`\u0000`), lone surrogates (`\uD800`, `\uDC00`, `\uFFFD`), emoji surrogate pairs (`😀`), `str.concat` identity on `lowerAscii`/`upperAscii`/`trim`, and `Text.schema` vs raw `Schema.String` portability guards.
- **Control flow & refusals:** refusals in `Bool.and`/`or`/`not`, `Expr.implies`, `Expr.all`/`any` (including left-to-right refusal order), `Expr.when` (`If`), `Expr.match`, `Expr.matchOrElse`, `Expr.matchTags`, `Expr.matchTagsExhaustive` (on Schema-valid tags), and `Opt.isNone`/`isSome`/`getOrElse`/`map`/`match`/`filter` (including untaken-branch refusals and `coalesce` answering its known non-null first operand past a refused fallback).
- **All 10 `Rows` folds on dense arrays and well-formed `Related` rows:** `any`, `every`, `count`, `sum`, `min`, `max`, `reduce` (with and without foreign implementation), `find`, `keep`, `patch`, over `null` lists, empty lists `[]`, lists with `null` rows/elements, `any`/`every` settling past refusals, safe-integer sum overflow, `-0`, nested folds, and partial `Related` rows (`whole: false`) deciding `any`/`every` monotonically.
- **`Arr.keyed` & `Sets.of` normal evaluation:** `Arr.byKey` with `Option.none()`/`null`, `-0`, lone surrogates, and structured `Key.by` keys; `Sets.of` with `Schema.Option`, `Schema.NullOr`, `-0`, lone surrogates, NUL, `NaN`, and all `Sets.*` predicates (`has`, `subset`, `superset`, `disjoint`, `equal`, `properSubset`, `overlaps`, `isEmpty`, `nonEmpty`).
- **Same-path-read-twice on scalar/set paths:** `Eq.is`, `Eq.isNot`, `Eq.equals`, `Ord.*`, `Bool.and`/`or`, `Expr.implies`, `Opt.getOrElse`, `Num.sub`, `Str.*`, `Sets.*` over `Int`, `Number`, `Boolean`, `Text.schema`, `String`, `Sets.of(Int)`, `Sets.of(String)`.
- **`Interpreter.judge` middleware:** default backend, `withForeign`, `withAllowlist`, `withObserver`, and `withTracing` all agreed with `Expr.judge` and `Expr.evalResult`.

---

## Probes run

All probe scripts were written to `packages/metakit/.rreview-judge/` before execution and run individually from `packages/metakit` with `npx tsx`.

| Probe file | Focus | Cases | Disagreements | Findings |
| --- | --- | ---: | ---: | --- |
| `.rreview-judge/probe-01-equality-and-admitted.ts` | `holdsNoNulText`/`isPortableRead` on structs/arrays/tuples/records; `admitted` on plain objects & `Option.some` with `NaN`; `nullBesideUnrefused` | 19 | 17 | H1, H2 |
| `.rreview-judge/probe-02-partial-wholeness-and-containers.ts` | `isWhole` on `Option.some`/Keyed/Opaque; `lookupPartial` on `Keyed` segments; `Arr.byKey`, `Key.by`, `Sets.of` | 31 | 10 | H3, H4, L3 |
| `.rreview-judge/probe-03-absence-and-edge-values.ts` | Absence forms (`null`/missing/`undefined`/`Option.none()`); numeric, text, calendar, list, sparse-array, and `Sets.of(Struct)` edges | 2,340 | 3 | H3, H6 |
| `.rreview-judge/probe-04-control-flow-and-refusals.ts` | Refusals in `Bool`/`If`/`Match`/`Opt`; wrong-tag union variants; non-boolean `knownVerdict`; `Interpreter.judge` layers | 232 | 7 | H9, M2, M3 |
| `.rreview-judge/probe-05-folds-and-related.ts` | All 10 `Rows` folds (empty, nulls, refusals, nested, `reduce`); `Related` (`holdsRead`, `whole: false`, malformed slot); `Keyed` `probe` vs `partialRows` | 619 | 6 | H2, H8 |
| `.rreview-judge/probe-06-foreign-ops-and-laws.ts` | Foreign ops (`trusted` & `verified` `identity`/`idempotent`); `judgeNode` vs `residualVerdict` parity; same-path-read-twice | 243 | 17 | H5, M1 |
| `.rreview-judge/probe-07-seeded-fuzz.ts` | Seeded differential sweep (seed `20261206`, 2,500 predicates × 3 partiality levels + 100 `Interpreter.judge` cross-checks) | 7,600 | 0 | — |
| `.rreview-judge/probe-08-deep-corners.ts` | `relatedWhole` with `whole: false`; wrong `Verdict.True` via foreign `identity`; `Option(Struct)` & array-of-object `NaN`/NUL edges | 10 | 8 | H1, H2, H5, H7 |
| **Total** | | **11,094** | **68** | **9 High, 3 Medium, 3 Low** |
