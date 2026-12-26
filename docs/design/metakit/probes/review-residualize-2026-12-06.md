# Reader review: `Expr.residualize` and `Interpreter.residualize`

- **Date:** 2026-12-06
- **Commit reviewed:** `fa1efc6ad`
- **Reviewer:** Gemini 4 Neon (independent reader review)
- **Reader under review:** `Expr.residualize` (`packages/metakit/src/exprRead.ts`, `packages/metakit/src/ops/residualize.ts`, plus `ops/partial.ts`, `ops/partialRows.ts`, `ops/laws.ts`, `ops/kind.ts`, `ops/lawsForeign.ts`, `ops/lawsSchema.ts`, `ops/optOps.ts`, `ops/eq.ts`, `nodeKey.ts`) and `Interpreter.residualize` (`packages/metakit/src/interpreterRun.ts`, `packages/metakit/src/interpreterBackend.ts`, `packages/metakit/src/interpreterLayers.ts`)
- **Reference semantics:** `packages/metakit/docs/semantics.md` and `Expr.evalResult` / `evalNode` (`packages/metakit/src/ops/eval.ts`)
- **Probe folder (untracked):** `packages/metakit/.rreview-residualize/` (fresh independent suite `harness.ts`, `r01`–`r10`, logged to `results.log`)
- **Cases run:** 13,375 across 10 probe files
- **Summary:** **13 High**, **2 Medium**, **3 Low** findings. Every High finding is a wrong answer (or uncaught throw where the reference returns a value) reproduced against `Expr.evalResult` on a concrete probe.

---

## High findings

### H1. `partialRows` ignores `HeldList` (`Keyed`) on `keep` and `patch` folds (wrong return type and missing `duplicate-key` refusals)

- **Source:** `packages/metakit/src/ops/partialRows.ts` (`partialRows`, lines 101–116) vs `packages/metakit/src/ops/folds.ts` (`fold`, lines 106–108)
- **Probe file:** `packages/metakit/.rreview-residualize/r05-keyed-and-sets.ts`
- **Exact inputs & answers:**
  1. **Duplicate key on scalar `Arr.keyed` (`patch`):**
     - `Lines = Arr.keyed(Line, each => each.id)`, `lines = Keyed.make(Lines, [{ id: 'a', qty: 1, note: 'ok', price: 10 }, { id: 'b', qty: 5, note: 'hi', price: 20 }, { id: 'c', qty: 0, note: '', price: 30 }])`
     - Expression: `patch(lines where (element.id == "b") set { id: "a" })`
     - `partial = { lines }`, `env = { ...base, lines }`
     - **Reference (`Expr.evalResult`):** `Refusal { reason: 'duplicate-key', at: 'keyed', detail: 'two rows would hold the key "a" on field "id"' }`
     - **Residual (`Expr.residualize` + `evalResult`):** plain array `[{ id: 'a', qty: 1, ... }, { id: 'a', qty: 5, ... }, { id: 'c', qty: 0, ... }]` (no refusal)
  2. **Duplicate key on structured `Key.by` (`patch`):**
     - `Grid = Arr.keyed(Cell, Key.by(each => [each.row, each.col] as const))`, `grid = Keyed.make(Grid, [{ row: 0, col: 0, val: 1 }, { row: 0, col: 1, val: 2 }, { row: 1, col: 0, val: 3 }])`
     - Expression: `patch(grid where ((element.row == 0) && (element.col == 1)) set { col: 0 })`
     - `partial = { grid }`, `env = { ...base, grid }`
     - **Reference:** `Refusal { reason: 'duplicate-key', at: 'keyed', detail: 'two rows would hold the key "[0,0]" on field "{"tuple":["row","col"]}"' }`
     - **Residual:** plain array `[{ row: 0, col: 0, val: 1 }, { row: 0, col: 0, val: 2 }, { row: 1, col: 0, val: 3 }]`
  3. **Return representation (`keep` and non-conflicting `patch` on scalar `Arr.keyed` and `Key.by`):**
     - Expressions: `Arr.keep($.lines, each => Ord.gt(each.qty, $.minQty))`, `Arr.keep($.lines, each => Ord.gte(each.qty, 0))`, `Arr.keep($.grid, each => Ord.gt(each.val, 1))`, `patch(lines where (element.id == "b") set { qty: 99 })`
     - `partial = { lines, minQty: 2 }` / `{ grid }`, `env = base`
     - **Reference:** `Keyed` instance (`Keyed.isKeyed(ref) === true`)
     - **Residual:** plain `Array` (`Keyed.isKeyed(res) === false`; `sameAnswer(ref, res)` is `false` because `Equal.equals(Keyed, Array)` is `false`)
- **Recommended fix:** Pass `writes` from `fold(...)` in `ops/folds.ts` into `partialRows` (or wrap the return in `fold.judge`). When `writes && Option.isSome(sourceValue) && isHeldList(sourceValue.value) && Array.isArray(result)`, return `result === elements ? sourceValue.value : sourceValue.value.rebuild(result)` so `Keyed` identity and `duplicate-key` refusals match `fold.evaluate`.

---

### H2. `holdsNoNulText` (in `isPortableRead`) treats every `Schema.Struct` as portable without checking its fields

- **Source:** `packages/metakit/src/ops/kind.ts` (`holdsNoNulText`, line 17: `SchemaAST.isObjects(member) ||`)
- **Probe file:** `packages/metakit/.rreview-residualize/r02-laws-and-same-path.ts`
- **Exact inputs & answers:**
  - `obj: Schema.Struct({ s: Schema.String, x: Schema.Number })`, `optObj: Schema.NullOr(Struct)`, `arrObj: Schema.Array(Struct)`, `wrap: Schema.Struct({ inner: Schema.Option(Schema.String) })`
  - `partial = {}`
  - **Input 1:** `Eq.is($.obj, $.obj)` on `env = { ..., obj: { s: 'a\u0000b', x: 1 } }` (and `{ s: 'ok', x: NaN }`)
    - **Reference:** `Refusal { reason: 'unportable', at: 'eq.is' }` (and `Refusal { reason: 'non-finite', at: 'eq.is' }`)
    - **Residual:** `Lit(true)` → `true`
  - **Input 2:** `Eq.in($.obj, [])` on the same environments (also `$.optObj`, `$.arrObj`, `$n.wrap` with `{ inner: Option.some('\u0000') }`)
    - **Reference:** `Refusal { reason: 'unportable', at: 'eq.in' }` (and `Refusal { reason: 'non-finite', at: 'eq.in' }`)
    - **Residual:** `Lit(false)` → `false`
- **Recommended fix:** In `holdsNoNulText`, replace bare `SchemaAST.isObjects(member)` with a recursive check over the struct's fields (and refuse index signatures whose value AST does not pass `holdsNoNulText`): `SchemaAST.isObjects(member) && member.indexSignatures.every(sig => holdsNoNulText(sig.type)) && member.propertySignatures.every(prop => holdsNoNulText(prop.type))` (guarded with a `seen` set for recursive Schemas).

---

### H3. `admitted` (in `cannotRefuse`) does not inspect plain objects or `Option.some` for non-finite numbers (`NaN`)

- **Source:** `packages/metakit/src/ops/kind.ts` (`admitted`, lines 54–58)
- **Probe file:** `packages/metakit/.rreview-residualize/r01-edge-values-and-ops.ts`
- **Exact inputs & answers:**
  - `obj: Schema.Struct({ x: Schema.Number, s: Schema.String })`, `i: Schema.NullOr(Schema.Int)`, `iReq: Schema.Int`, `box: Schema.Struct({ v: Schema.Option(Schema.Number) })`
  - **Input 1 (`nullBesideUnrefused`):** `Eq.equals(null, Opt.getOrElse($.i, $.obj))`, `partial = { obj: { x: NaN, s: 'ok' } }`, `env = { ..., i: null, obj: { x: NaN, s: 'ok' } }`
    - **Reference:** `Refusal { reason: 'non-finite', at: 'eq.equals' }`
    - **Residual:** `Lit(null)` → `null`
  - **Input 2 (`absorbing` on `bool.and` / `bool.or`):** `Bool.and(false, Eq.is($.obj, $.iReq))` and `Bool.or(true, Eq.equals($.obj, $.iReq))` with `partial = { obj: { x: NaN, s: 'ok' } }`, `env = { ..., obj: { x: NaN, s: 'ok' }, iReq: 1 }`
    - **Reference:** `Refusal { reason: 'non-finite', at: 'eq.is' }` / `Refusal { reason: 'non-finite', at: 'eq.equals' }`
    - **Residual:** `false` / `true`
  - **Input 3 (array of objects in `Eq.in` / `Eq.among`):** `Bool.and(false, Eq.in($.iReq, [{ x: NaN }]))` and `Bool.and(false, Eq.among($.iReq, [{ x: NaN }]))`, `partial = {}`, `env = { ..., iReq: 1 }`
    - **Reference:** `Refusal { reason: 'non-finite', at: 'eq.in' }` / `eq.among`
    - **Residual:** `false`
  - **Input 4 (`Option.some(NaN)` inside a struct):** `Bool.and(false, Eq.is($o.box, $o.iReq))` with `partial = { box: { v: Option.some(NaN) } }`, `env = { box: { v: Option.some(NaN) }, iReq: 1 }`
    - **Reference:** `Refusal { reason: 'non-finite', at: 'eq.is' }`
    - **Residual:** `false`
- **Recommended fix:** Make `admitted` recurse into `Option.isOption(value)` (`Option.isNone(value) || admitted(value.value)`) and `isPlainObject(value)` (`Object.keys(value).every(k => admitted(value[k]))`, with a `seen: Set<object>` cycle guard), matching `Node.refusedForEquality` plus finite-number checking.

---

### H4. `isWhole` does not inspect inside `Option.some`, `Keyed` (`HeldList`), or `Set` (`Sets.of`), folding partial nested structs to `Lit`

- **Source:** `packages/metakit/src/ops/partial.ts` (`isWhole`, lines 92–106)
- **Probe files:** `packages/metakit/.rreview-residualize/r06-unions-options-partial.ts`, `packages/metakit/.rreview-residualize/r05-keyed-and-sets.ts`
- **Exact inputs & answers:**
  1. **`Option.some(partialStruct)` inside a struct:**
     - `Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })`, `OuterWithOpt = Schema.Struct({ child: Schema.Option(Inner) })`
     - `partial = { outer: { child: Option.some({ a: 1 }) } }`, `env = { ..., outer: { child: Option.some({ a: 1, b: 2 }) } }`
     - `$.outer`: **Reference:** `{ child: Option.some({ a: 1, b: 2 }) }`; **Residual:** `{ child: Option.some({ a: 1 }) }`
     - `Eq.is($.outer, Rec.make(OuterWithOpt, { child: Rec.make(Inner, { a: 1, b: 2 }) }))`: **Reference:** `true`; **Residual:** `false`
     - `Rec.get($.outer, o => o.child)`: **Reference:** `{ a: 1, b: 2 }`; **Residual:** `{ a: 1 }`
  2. **`Option.some(partialStruct)` inside an array:**
     - `optList: Schema.Array(Schema.Option(Inner))`, `partial = { optList: [Option.some({ a: 1 })] }`, `env = { ..., optList: [Option.some({ a: 1, b: 2 })] }`
     - `Arr.at($.optList, 0)`: **Reference:** `{ a: 1, b: 2 }`; **Residual:** `{ a: 1 }`
     - `Arr.sum($.optList, each => each.b)`: **Reference:** `2`; **Residual:** `0`
  3. **Partial row inside a `Keyed` (`HeldList`):**
     - `partial = { lines: Keyed.make(Lines, [{ id: 'a' }]) }`, `env = { ..., lines: Keyed.make(Lines, [{ id: 'a', qty: 5, note: 'hi', price: 20 }]) }`
     - `Arr.byKey($.lines, 'a')`: **Reference:** `{ id: 'a', qty: 5, note: 'hi', price: 20 }`; **Residual:** `{ id: 'a' }`
     - `Arr.sum($.lines, each => each.qty)`: **Reference:** `5`; **Residual:** `0`
  4. **Partial struct inside a `Sets.of(Struct)`:**
     - `structSet: Sets.of(Schema.Struct({ a: Schema.Int, b: Schema.Int }))`, `partial = { structSet: new Set([{ a: 1 }]) }`, `env = { ..., structSet: new Set([{ a: 1, b: 99 }]) }`
     - `$.structSet`: **Reference:** `[{ a: 1, b: 99 }]`; **Residual:** `[{ a: 1 }]`
- **Recommended fix:** In `isWhole(value, ast)`:
  - If `Option.isOption(value)`: return `Option.isNone(value) || isWhole(value.value, ast)`.
  - If `isHeldList(value)`: check each row in `value.toArray()` against `elementAsts(ast)`.
  - If `value instanceof Set`: check each element in `value` against `elementAsts(ast)`.

---

### H5. `relatedWhole` accepts `whole: false`, baking an incomplete related-rows snapshot into `Lit`

- **Source:** `packages/metakit/src/ops/partial.ts` (`relatedWhole`, lines 72–82, specifically line 79: `typeof slot['whole'] === 'boolean'`)
- **Probe file:** `packages/metakit/.rreview-residualize/r04-folds-and-related.ts`
- **Exact inputs & answers:**
  - `Owner = Schema.Struct({ id: Schema.Int })`, `ownerReq: Owner`
  - `partial = { ownerReq: { id: 1, '<items': { rows: [], whole: false } } }`
  - `env = { ..., ownerReq: { id: 1, '<items': { rows: [{ n: 10 }], whole: true } } }`
  - Because `isWhole([], Option.none())` is `true` and `relatedWhole` only checks `typeof slot['whole'] === 'boolean'`, `ownerReq` is folded to `Lit({ id: 1, '<items': { rows: [], whole: false } })`.
  - `any(ownerReq.<items where (element.n > 5))`: **Reference:** `true`; **Residual:** `Refusal { reason: 'unsupported', at: 'rows.any', detail: 'the environment holds some of the related rows, and evaluation needs all' }`
  - `count(ownerReq.<items)`: **Reference:** `1`; **Residual:** `Refusal { reason: 'unsupported', at: 'rows.count' }`
  - `sum(ownerReq.<items of element.n)`: **Reference:** `10`; **Residual:** `Refusal { reason: 'unsupported', at: 'rows.sum' }`
- **Recommended fix:** Change `typeof slot['whole'] === 'boolean'` to `slot['whole'] === true` in `relatedWhole`.

---

### H6. `partialRows` folds `find` (without `value`), `keep`, and `patch` over partial `Related` rows and returns incomplete row objects

- **Source:** `packages/metakit/src/ops/partialRows.ts` (`partialRows`, lines 66–116)
- **Probe file:** `packages/metakit/.rreview-residualize/r04-folds-and-related.ts`
- **Exact inputs & answers:**
  - `partial = { flag: true, ownerReq: { id: 1, '<items': { rows: [{ a: 1 }], whole: true } } }`
  - `env = { ..., flag: true, ownerReq: { id: 1, '<items': { rows: [{ a: 1, b: 99 }], whole: true } } }`
  - `find(ownerReq.<items where (element.a == 1))`: **Reference:** `{ a: 1, b: 99 }`; **Residual:** `{ a: 1 }`
  - `keep(ownerReq.<items where (element.a == 1))`: **Reference:** `[{ a: 1, b: 99 }]`; **Residual:** `[{ a: 1 }]`
  - `patch(ownerReq.<items where (element.a == 1) set { a: 2 })`: **Reference:** `[{ a: 2, b: 99 }]`; **Residual:** `[{ a: 2 }]`
- **Recommended fix:** Track whether `elements` came from the raw `Related` fallback (where individual row objects are not known whole). For folds that emit raw element objects (`keep`, `patch`, and `find` when `Option.isNone(rows.value)`), do not fold to `Lit` unless every emitted element is known whole.

---

### H7. `holdsRead` unconditionally returns `true` for `RowsOver.Related`, letting `foldCannotRefuse` drop refusing `Related` `any`/`every` folds

- **Source:** `packages/metakit/src/ops/kind.ts` (`holdsRead`, line 244: `Related: () => true`, and `holdsValue`, line 233)
- **Probe file:** `packages/metakit/.rreview-residualize/r04-folds-and-related.ts`
- **Exact inputs & answers:**
  - `anyRel = any(ownerReq.<items where true)`, `everyRel = every(ownerReq.<items where true)`
  - `envIncomplete = { ..., otherN: null, ownerReq: { id: 1, '<items': { rows: [], whole: false } } }`
  - `envBadSlot = { ..., otherN: null, ownerReq: { id: 1, '<items': 'not-a-slot' } }`
  - `Bool.and(false, anyRel)` (`partial = {}`, `envIncomplete`): **Reference:** `Refusal { reason: 'unsupported', at: 'rows.any' }`; **Residual:** `false`
  - `Bool.or(true, everyRel)` (`partial = {}`, `envIncomplete`): **Reference:** `Refusal { reason: 'unsupported', at: 'rows.every' }`; **Residual:** `true`
  - `Eq.equals($.otherN, anyRel)` (`partial = { otherN: null }`, `envIncomplete`): **Reference:** `Refusal { reason: 'unsupported', at: 'rows.any' }`; **Residual:** `null`
  - `Bool.and(false, anyRel)` (`partial = {}`, `envBadSlot`): **Reference:** `Refusal { reason: 'ill-typed', at: 'rows.any' }`; **Residual:** `false`
- **Recommended fix:** Return `false` from `holdsRead` for `Related` (a Schema never guarantees that `<relation>` is loaded with `whole: true`). In `holdsValue` for `Related`, also check that if the `<relation>` key is present, its value is `{ rows: Array, whole: true }` with `admitted(rows)`.

---

### H8. `Opaque` residualization leaves `undefined` unnormalized (breaking `Opt.getOrElse`) and eagerly executes `Opaque` inside untaken `If`/`Match` branches

- **Source:** `packages/metakit/src/ops/residualize.ts` (`Opaque`, lines 170–182; `If`/`Match`, lines 152–168) and `packages/metakit/src/ops/optOps.ts` (`coalesceOp.partial`, line 32)
- **Probe file:** `packages/metakit/.rreview-residualize/r03-if-match-refusals-opaque.ts`
- **Exact inputs & answers:**
  1. **`Opaque` returning `undefined` inside `Opt.getOrElse`:**
     - `opUndef = Expr.opaque({ name: 'returnsUndefined', reads: [$.x] }, () => undefined)`
     - Expression: `Opt.getOrElse(opUndef, $.iReq)`
     - `partial = { x: 10 }`, `env = { ..., x: 10, iReq: 42 }`
     - **Reference:** `42` (`evalNode` normalizes `opaque.run(...) === undefined` to `null`, then `coalesce(null, 42) === 42`)
     - **Residual:** `null` (`residualize` wraps `Lit({ value: undefined })`; `coalesceOp.partial` tests `first !== null` which is `true` for `undefined`, discarding `$.iReq`, and `evalNode(Lit(undefined))` returns `null`)
  2. **Eager execution in untaken `If` / `Match` branch:**
     - `guardedOpaque = Expr.opaque({ name: 'needsFlagTrue', reads: [$.i] }, env => { if (env.i === null) throw new Error('expected non-null i when flag is true'); return env.i * 2 })`
     - `Expr.when($.flagReq, { then: guardedOpaque, else: 0 })` with `partial = { i: null }`, `env = { ..., flagReq: false, i: null }`
     - `Expr.matchOrElse($.tagReq, { open: guardedOpaque }, 0)` with `partial = { i: null }`, `env = { ..., tagReq: 'closed', i: null }`
     - **Reference:** `0` (untaken branch never runs)
     - **Residual (`Expr.residualize`):** throws `Error: expected non-null i when flag is true`
- **Recommended fix:**
  1. In `residualize.ts` `Opaque`, normalize `const value = opaque.run(...); return Node.Lit({ value: value === undefined ? null : value })`, and in `coalesceOp.partial` guard `first !== null && first !== undefined`.
  2. Pass an `inBranch: boolean` flag into `visit` (set to `true` when descending into the arms of an unresolved `If` or `Match`), and skip running `Opaque` nodes while `inBranch` is `true`.

---

### H9. `admitsNull` in `lawsSchema.ts` ignores `SchemaAST.isOptional` (`Schema.optionalKey`), firing foreign `absorbing` / `nulls: 'own'` rewrites on absent keys

- **Source:** `packages/metakit/src/ops/lawsSchema.ts` (`admitsNull`, lines 32–36)
- **Probe file:** `packages/metakit/.rreview-residualize/r07-foreign-and-interpreter.ts`
- **Exact inputs & answers (all reproduced under `Expr.RewritePolicy.verified(evidence)`):**
  - `Env = Schema.Struct({ optKeyI: Schema.optionalKey(Schema.Int), ... })`, `partial = {}`, `env = { nullI: 1, i: 5, n: 5, s: 'ok' }` (`optKeyI` omitted)
  1. Strict foreign op `r07.mul@1` (`args: [Int, Int]`, `returns: Int`, verified `absorbing: { value: 0, result: 0, side: 'both' }`):
     - `mulOp(0, $.optKeyI)`
     - **Reference:** `null`
     - **Residual (both `trusted` and `verified`):** `0`
  2. Own-null foreign op `r07.ownId@1` (`nulls: 'own'`, `args: [Int, Int]`, `returns: Int`, `run` returns `99` on `null` and `Math.max(a, b)` otherwise, verified `identity: { value: 0, side: 'both' }` and `idempotent: true`):
     - `ownOp(0, $.optKeyI)` and `ownOp($.optKeyI, $.optKeyI)`
     - **Reference:** `99`
     - **Residual (`verified`):** `null` (folded to `$.optKeyI`)
- **Recommended fix:** Add `SchemaAST.isOptional(ast) ||` to `admitsNull` in `packages/metakit/src/ops/lawsSchema.ts` (matching `rec.ts`'s `mayBeAbsent`).

---

### H10. Foreign `identity` and binary `idempotent` rewrites omit `applyForeign`'s result screens (non-finite, NUL, `checkResult`)

- **Source:** `packages/metakit/src/ops/lawsForeign.ts` (`rewriteForeign`, lines 289–315) vs `packages/metakit/src/ops/foreignCall.ts` (`applyForeign`, lines 88–104)
- **Probe files:** `packages/metakit/.rreview-residualize/r07-foreign-and-interpreter.ts`, `packages/metakit/.rreview-residualize/r09-deep-followups.ts`
- **Exact inputs & answers (all reproduced under `Expr.RewritePolicy.verified(evidence)` on Schema-valid environments):**
  1. `r07.addNum@1` (`args: [Number, Number]`, `returns: Number`, `a + b`, verified `identity: 0`):
     - `addNumOp(0, $.n)` with `partial = {}`, `env = { ..., n: NaN }` (and `n: Infinity`)
     - **Reference:** `Refusal { reason: 'non-finite', at: 'r07.addNum', detail: 'gave NaN' }` (and `'gave Infinity'`)
     - **Residual (`verified`):** `NaN` / `Infinity` (folded to `$.n`)
  2. `r07.maxNum@1` (`args: [Number, Number]`, `returns: Number`, `Math.max`, verified `idempotent: true`):
     - `maxNumOp($.n, $.n)` with `partial = {}`, `env = { ..., n: NaN }`
     - **Reference:** `Refusal { reason: 'non-finite', at: 'r07.maxNum', detail: 'gave NaN' }`
     - **Residual (`verified`):** `NaN` (folded to `$.n`)
  3. `r07.concatStr@1` (`args: [String, String]`, `returns: String`, `a + b`, verified `identity: ''`):
     - `concatStrOp('', $.s)` with `partial = {}`, `env = { ..., s: 'a\u0000b' }`
     - **Reference:** `Refusal { reason: 'unportable', at: 'r07.concatStr' }`
     - **Residual (`verified`):** `'a\u0000b'` (folded to `$.s`)
  4. `r07.addNonNeg@1` (`args: [Int, Int]`, `returns: Int >= 0`, `a + b`, verified `identity: 0`):
     - `addNonNegOp(0, $.i)` with `partial = {}`, `env = { ..., i: -5 }`
     - **Reference:** `Refusal { reason: 'ill-typed', at: 'r07.addNonNeg', detail: '... outside its result Schema (Expected a value greater than or equal to 0)' }`
     - **Residual (`verified`):** `-5` (folded to `$.i`)
  5. `r09.boxId@1` (`args: [Int, Struct({ x: Number })]`, `returns: Struct({ x: Number })`, `([_, b]) => b`, verified `identity: 0` on left):
     - `boxIdOp(0, $.box)` with `partial = {}`, `env = { box: { x: NaN } }`
     - **Reference:** `Refusal { reason: 'non-finite', at: 'r09.boxId', detail: 'gave NaN' }`
     - **Residual (`verified`):** `{ x: NaN }` (folded to `$.box`)
- **Recommended fix:** In `rewriteForeign`, before returning `operand` for `identity` or binary `idempotent`, also require:
  1. `view.cannotRefuse(operand)` (or an explicit `admitsNoRefusable` check for non-finite numbers and NUL strings, recursively through structs/arrays/Options once H2/H3 are fixed), and
  2. `op.result !== undefined && op.checkResult !== undefined` with `operand` verified within `op.result` (`astWithin(source, op.result.ast, op.checkResult.is, strict)`).

---

### H11. `argsWithinSchemas` passes `allowNull = true` even when `op.nulls === 'own'`, letting `total: true` drop calls that fail on `null`

- **Source:** `packages/metakit/src/ops/lawsForeign.ts` (`argsWithinSchemas`, line 222)
- **Probe file:** `packages/metakit/.rreview-residualize/r07-foreign-and-interpreter.ts`
- **Exact inputs & answers:**
  - `r07.ownTotal@1` (`nulls: 'own'`, `args: [Schema.Int]`, `returns: Schema.Int`, `run: ([x]) => { if (x === null) throw new Error('null is not allowed'); return x + 1 }`, verified `total: true`)
  - Expression: `Bool.and(false, Eq.is(ownTotalOp($.nullI), 1))` where `nullI: Schema.NullOr(Schema.Int)`
  - `partial = {}`, `env = { ..., nullI: null }`
  - **Reference:** `Refusal { reason: 'failed', at: 'r07.ownTotal', detail: 'r07.ownTotal@1: null is not allowed' }`
  - **Residual (`verified`):** `Lit(false)` → `false`
- **Recommended fix:** Pass `op.nulls === 'strict'` instead of `true` as `allowNull` in `argsWithinSchemas` (`operandWithinSchema(view, op, arg, i, op.nulls === 'strict')`).

---

### H12. `Node.key` omits `PathNode.set`, so `view.same` equates a `Sets.of` path and a raw path over the same segments

- **Source:** `packages/metakit/src/nodeKey.ts` (`keyWithin`, lines 74–79) via `packages/metakit/src/ops/residualize.ts` (`nodeView.same`, line 50)
- **Probe file:** `packages/metakit/.rreview-residualize/r02-laws-and-same-path.ts`
- **Exact inputs & answers:**
  - `tags: Sets.of(Text.schema)` (path `$.tags` has `set: HeldSetAccess`, reading `Set` as sorted `Array`) vs `rawTags = Path.of<E>().tags` (`set: undefined`, reading raw `Set`)
  - Expression: `Eq.is($.tags, rawTags)`
  - `partial = {}`, `env = { ..., tags: new Set(['a', 'b']) }`
  - **Reference:** `false` (`['a', 'b']` vs `Set { 'a', 'b' }`)
  - **Residual:** `Lit(true)` → `true` (both paths produce key `$["tags"]`, `view.isPortableRead($.tags)` is `true`, and `eq.is` rewrites by `reflexive`)
- **Recommended fix:** Distinguish `PathNode.set !== undefined` in `Node.key`'s `Path` key (e.g., `$set${read}` / `^...set${read}`) or in `nodeView.same`.

---

### H13. `lookupPartial` does not handle `HeldList` (`Keyed`) segments, reading internal class properties (`keyField`) instead of `null`

- **Source:** `packages/metakit/src/ops/partial.ts` (`lookupPartial`, lines 120–130) vs `packages/metakit/src/ops/eval.ts` (`readSegments`, lines 25–28)
- **Probe file:** `packages/metakit/.rreview-residualize/r05-keyed-and-sets.ts`
- **Exact inputs & answers:**
  - Expression: `Path.make(['lines', 'keyField'])`
  - `partial = { lines }`, `env = { ..., lines }` where `lines` is a `Keyed` (`HeldList`) keyed by `'id'`
  - **Reference (`evalNode` / `readSegments`):** `null` (`isHeldList(current)` routes through `rowAtSegment(current, 'keyField')` → `Option.none()` → `null`)
  - **Residual (`Expr.residualize`):** `Lit('id')` → `'id'` (`lookupPartial` skips `isHeldList` and reads `Object.hasOwn(keyed, 'keyField')`)
- **Recommended fix:** Add an `if (isHeldList(current))` branch to `lookupPartial` matching `readSegments` (returning `Option.some(null)` for non-index segments, and resolving numeric index segments via `rowAtSegment` only when `isWhole` / row is present).

---

## Medium findings

### M1. `isWhole` uses `Array.prototype.every`, which skips holes in sparse arrays

- **Source:** `packages/metakit/src/ops/partial.ts` (`isWhole`, line 95)
- **Probe file:** `packages/metakit/.rreview-residualize/r06-unions-options-partial.ts`
- **Exact inputs & answers:**
  - `sparse = new Array(2); sparse[1] = 2` in `partial = { nums: sparse }`, `env = { ..., nums: [1, 2] }`
  - `Arr.at($.nums, 0)`: **Reference:** `1`; **Residual:** `null`
  - `Arr.sum($.nums, x => x)`: **Reference:** `3`; **Residual:** `2`
- **Recommended fix:** Replace `value.every(...)` with an indexed loop checking `Object.hasOwn(value, i) && isWhole(value[i], elementAt(i))`.

### M2. `inventory.md` inaccurately states `Expr.residualize` "reads no Schema", and `reader-agreement.test.ts` omits the shapes that trigger H1–H13

- **Source:** `packages/metakit/docs/inventory.md` (line 947, "Shapes drawn" column) and `packages/metakit/test/reader-agreement.test.ts`
- **Observation:** `inventory.md` lists `schemaRule` and `optionField` as left out because `Expr.residualize` "reads no Schema". In fact, `residualize` reads Schema ASTs heavily across `ops/kind.ts`, `ops/laws.ts`, `ops/partial.ts`, and `ops/lawsSchema.ts`. Because the generated suite does not draw `Option`-wrapped structs, `Schema.optionalKey`, `Keyed` (`keep`/`patch`), `Sets.of`, struct reflexivity (`Eq.is(obj, obj)`), `Related` with `whole: false` / `find`/`keep`/`patch`, or `ForeignRewritePolicy`, all 13 High findings escaped `reader-agreement.test.ts` and `conformance.test.ts`.
- **Recommended fix:** Once H1–H13 are fixed, add those shapes to `reader-agreement.test.ts` and correct the "Shapes drawn" rationale in `inventory.md`.

---

## Low findings

### L1. `Interpreter.residualize` does not accept or forward a `ForeignRewritePolicy`

- **Source:** `packages/metakit/src/interpreterBackend.ts` (line 164: `const readerOptions: Expr.ReaderOptions = { foreign }`)
- **Observation:** Unlike `Expr.residualize`, `Interpreter.residualize` has no `rewritePolicy` parameter or layer option. This is sound (omitting a policy conservatively disables foreign claim rewrites), and `Interpreter.residualize` agreed with `Interpreter.evalExpr` across all tested layers (`layer`, `withForeign`, `withAllowlist`, `withTracing`, `withObserver`), including preserving `withAllowlist` across `withForeign` rebinding.

### L2. `Expr.show` returns `undefined` for `Node.Lit({ value: undefined })`

- **Source:** `packages/metakit/src/exprShow.ts` (surfaced by H8 in `r03-if-match-refusals-opaque.ts`)
- **Observation:** `JSON.stringify(undefined)` returns `undefined`, so `Expr.show` violates its `string` return type if given `Lit(undefined)`. Fixing H8 prevents `residualize` from producing `Lit(undefined)`; `exprShow.ts` should also map `undefined` to `'null'` to match `evalNode`.

### L3. `Expr.residualize`'s JSDoc does not state its Schema-validity precondition

- **Source:** `packages/metakit/src/exprRead.ts` (lines 75–85)
- **Probe file:** `packages/metakit/.rreview-residualize/r01-edge-values-and-ops.ts` (21 Schema-violating cases: `NaN`/`Infinity` placed in `Schema.Finite` fields, `'\u0000'` placed in `Text.schema` fields beside `null`)
- **Observation:** Like `Expr.evaluate`, `Expr.residualize` trusts field Schemas (`Schema.Finite`, `Schema.Int`, `Text.schema`, `CalendarDay`) when folding `nullBesideUnrefused`, identities, and `cannotRefuse`. If an unvalidated environment puts `NaN` in a `Schema.Finite` field or `'\u0000'` in a `Text.schema` field, `residualize` folds `null + f` or `null || s` differently from `evalNode`. `Expr.evaluate` documents that it is for Schema-decoded environments; `Expr.residualize`'s doc comment should state the same contract explicitly.

---

## What agrees

Across all 13,375 probe cases (including 3,000 randomized compound expressions in `r08-randomized-differential.ts` with 0 failures), `Expr.residualize` and `Interpreter.residualize` agreed with `Expr.evalResult` / `Interpreter.evalExpr` on:

- **Core scalar operators over valid Schemas:** all arithmetic (`num.add`, `num.sub`, `num.mul`, `num.neg`, `num.div`, `num.rem`, `num.mulScaled`, `min`, `max`, `abs`, `clamp`), ordering (`ord.lt`/`lte`/`gt`/`gte`, `between`), boolean (`bool.and`/`or`/`not`, `implies`), optional (`null.isNull`, `null.coalesce`, `Opt.map`/`filter`/`match`), string (`str.len`/`startsWith`/`endsWith`/`contains`/`lowerAscii`/`upperAscii`/`concat`/`trim`/`lt`/`lte`/`gt`/`gte`/`isEmpty`), and calendar time (`time.addDays`/`addMonths`/`daysBetween`/`startOfMonth`/`overlaps`) across `null`, `-0`, safe-integer ends (`±(2^53−1)` and `±2^53`), `NaN`/`±Infinity` (on `Schema.Number`), NUL (on `Schema.String`), lone surrogates (`\uD800`, `\uDC00`, `\uDC00\uD800` vs `\uFFFD`), and empty strings.
- **Core algebraic rewrites on scalars:** numeric identity (`+ 0`, `- 0`, `* 1`), double negation `--x`, boolean identity/idempotence/involution/absorption (when operands do not hit H3/H7), `str.concat` `portableText` identity (`Str.trim`/`lowerAscii`/`upperAscii` + `''`, while rightly declining raw `Text.schema` paths that may hold lone surrogates), `time.addDays`/`addMonths` identity (`integers`/`calendarDays`), `time.startOfMonth` idempotence, and `eq.in`/`eq.among` 0- and 1-candidate rewrites on scalars.
- **`If` and `Match` (without `Opaque`):** null conditions, refusals in conditions/subjects/arms, non-boolean `If` conditions (`ill-typed`), `Match` NUL refusal before fallback, lone-surrogate normalization in `Match` subjects/labels, exhaustive vs fallback matches, and wrong runtime tags on literal unions.
- **List folds over plain arrays:** all 10 folds (`any`, `every`, `count`, `sum`, `min`, `max`, `reduce` bound & unbound, `find`, `keep`, `patch`) over `null` lists, empty lists `[]`, lists with `null`s, lists with refusals (including `any`/`every` settling past refusals), and nested folds.
- **Tagged unions, `Schema.Record`, tuples, `Rec.*`, and `Arr.byKey` (complete rows):** partial union variants (missing fields or wrong/missing tag stay open), multi-literal union discriminants, `Schema.Record` stays open, `Rec.make`/`get`/`with`/`pick`/`omit`/`merge`, `Arr.byKey` on scalar and structured `Key.by` lists, `Arr.move`, `Arr.append` (including `duplicate-key` on `Keyed`), and `Sets.of` over scalar sets (empty, `-0`, `NaN`, NUL, lone surrogates, `Option(Sets.of)`).
- **Two-step staging:** `residualize(residualize(expr, p1), p2)` agreed across all tested cases (`r09`).
- **`Interpreter.residualize`:** agreed with `Interpreter.evalExpr` across `Interpreter.layer`, `withForeign`, `withAllowlist` (including `withForeign` composed after `withAllowlist`), `withTracing`, and `withObserver`.

---

## Probes run

All probes were written to `packages/metakit/.rreview-residualize/` before execution and run one at a time via `npx tsx` from `packages/metakit`, logging results to `packages/metakit/.rreview-residualize/results.log`.

| Probe file | Focus | Cases | Failures | Findings covered |
| --- | --- | ---: | ---: | --- |
| `r01-edge-values-and-ops.ts` | Edge values (`null`, missing, `Option.none()`, `NaN`, `-0`, `±(2^53−1)`, `±2^53`, `±Infinity`, NUL, lone surrogates, `""`, `[]`), all core scalar/list/set ops, `nullBesideUnrefused` & `absorbing` over `{ x: NaN }` / `Option.some(NaN)` | 8,241 | 27 *(6 Schema-valid, 21 Schema-violating)* | H3, L3 |
| `r02-laws-and-same-path.ts` | Core rewrite laws (`identity`, `absorbing`, `idempotent`, `involution`, `reflexive`, `eq.in`/`eq.among` partial, `portableText`, `calendarDays`), same-path reads, struct portability, `Sets.of` vs raw `Path.of` key collision | 472 | 15 | H2, H12 |
| `r03-if-match-refusals-opaque.ts` | Refusals inside `and`/`or`/`not`/`coalesce`/`if`/`match`, non-boolean `If`, `Match` NUL/lone-surrogate/wrong-tag, `Opaque` returning `undefined`, `Opaque` in untaken `If`/`Match` branches | 611 | 3 | H8, L2 |
| `r04-folds-and-related.ts` | All 10 folds over empty/null/refusing lists, `reduce` bound & unbound, nested folds, `Related` rows (`whole: false`, empty `rows: []`, partial rows, `foldCannotRefuse`) | 498 | 10 | H5, H6, H7 |
| `r05-keyed-and-sets.ts` | Scalar `Arr.keyed` and structured `Key.by` (`keep`, `patch`, duplicate keys, `byKey`, partial rows, path traversal `'keyField'`/`'size'`/`'0'`), `Sets.of` (scalars, `Option(Sets.of)`, partial struct in `Set`) | 292 | 14 | H1, H4, H13 |
| `r06-unions-options-partial.ts` | `Option.some(partialStruct)` nested in structs/arrays, tagged unions (complete, partial, wrong tag, multi-literal), `optionalKey`/`optional`/`NullOr`/`Option`, `Record`, tuples, `Rec.*`, sparse arrays | 182 | 7 | H4, M1 |
| `r07-foreign-and-interpreter.ts` | `Operation.define` under `trusted` and `verified` policies (`optionalKey`, `NaN`/`Infinity`, NUL, narrower `result` Schema, `nulls: 'own'` + `total`), `Interpreter.residualize` across all middleware layers | 19 | 10 *(all 8 `Interpreter` cases passed)* | H9, H10, H11, L1 |
| `r08-randomized-differential.ts` | Seeded (`20261206`) randomized differential sweep of compound boolean/numeric/string/fold/set/record/union/optional expressions over partial environments | 3,000 | 0 | — |
| `r09-deep-followups.ts` | `Keyed` probe vs `partialRows`, `Option`-keyed and struct-keyed `Key.by` lists, `arr.append`/`arr.move`, 2-stage residualization, `safeBoundedSum` IEEE-754 edge, foreign object-returning identity with `NaN` | 58 | 1 | H10 |
| `r10-derived-and-extra.ts` | `Operation.derived` and unary foreign `idempotent` on `NaN` | 2 | 0 | — |
| **Total** | | **13,375** | **87** | **13 High, 2 Medium, 3 Low** |
