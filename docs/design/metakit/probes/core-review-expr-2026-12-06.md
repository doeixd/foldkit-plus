# Independent core review: MetaKit expression core, 2026-12-06

- **Date:** 2026-12-06
- **Commit reviewed:** `3552aa87c` (head `22927f019` at close; no source or test file was changed by this review)
- **Reviewer:** Gemini 4 Neon (independent reviewer, read-only on source and tests)
- **Scope:** Reference evaluator (`packages/metakit/src/ops/eval.ts`, `evalNode`, `Expr.evaluate`/`evalResult`/`holds`/`reads`/`lift`/`match`/`refine`/`rulesOf`), `Node`/`Expr` construction and operator tables (`node*.ts`, `expr*.ts`, `build.ts`, `ops/{arith,arity,arr,arrIndex,arrKeyed,arrOps,bool,calendarRange,core,divRem,eq,foldLaws,folds,for,foreignCall,format,integerTerm,laws,lawEquations,mulScaled,nonFinite,num,opt,optOps,ord,reads,rec,recGet,recSchema,reduceProperties,rewritePolicy,rows,sameAnswer,set,str,table,textChecks,time,traits,ways}.ts`, `opProperties.ts`, `properties.ts`), and value primitives (`path*.ts`, `absence*.ts`, `heldForms.ts`, `plain.ts`, `valueCheck.ts`, `key*.ts`, `keyed*.ts`, `setHeld.ts`, `address.ts`, `domain/{id,text,wellFormed}.ts`).
- **Reference:** `packages/metakit/docs/semantics.md`, `packages/metakit/docs/inventory.md`, `docs/design/metakit-PLAN.md` §4 (rules 12, 22, 25–29), `docs/design/metakit-identity-DESIGN.md` (Key's 12 laws).
- **Deduplication:** Checked against `review-machine-each-2026-12-06.md`, `review-residualize-2026-12-06.md`, `review-judge-2026-12-06.md`, and `design-review-metakit-ui-2026-12-06.md` (H3, H5, H6); none of the findings below duplicates those reports.
- **Probes (untracked):** `packages/metakit/.rcore-expr/` (`p01`–`p06`, run individually via `npx tsx` from `packages/metakit`), **7,927 cases** total.
- **Summary:** **13 High**, **10 Medium**, **5 Low** findings.

---

## High findings

### H1. `Eq.is` and `Eq.equals` skip `refusedForEquality` and `textIdentity` on `Keyed` (`HeldList`) and return `false` against plain arrays

- **Location:** `packages/metakit/src/nodeText.ts:88-92, 125-168`; `packages/metakit/src/ops/eq.ts:19-23`; `packages/metakit/src/keyedList.ts:177-184`
- **Probe:** `packages/metakit/.rcore-expr/p03-keyed-lists-and-sets.ts`
- **Exact inputs & outcomes:**
  1. `Line = Schema.Struct({ id: Schema.String, note: Schema.String, score: Schema.Number })`, `Lines = Arr.keyed(Line, e => e.id)`.
     - `Eq.is($k.a, [])` on `{ a: Keyed.empty(Lines), b: Keyed.empty(Lines) }` (compiles cleanly because `KeyedArray` extends `ReadonlyArray`):
       - **Actual:** `false` (`Keyed[Equal.symbol]` requires `that instanceof Keyed`).
       - **Expected:** `true` (`keyedList.ts:9`: "Every reader still reads it as the list of its rows in order", and `Path.Read<Keyed<Row>>` is `KeyedArray<Row>`).
  2. `nulRows = [{ id: '1', note: 'a\u0000b', score: 1 }]`; `Eq.is($k.a, $k.b)` and `Eq.equals($k.a, $k.b)` on `{ a: Keyed.make(Lines, nulRows), b: Keyed.make(Lines, nulRows) }`:
     - **Actual:** `true` (`refusedForEqualityInner` only recurses into `Array` and `isPlainObject`, skipping `Keyed`).
     - **Expected:** `Refusal(unportable @ eq.is / eq.equals)` (what plain `Array` returns, and required by `semantics.md` §1 and Key Law 9).
  3. `nanRows = [{ id: '1', note: 'ok', score: NaN }]`; `Eq.is($k.a, $k.b)` on `Keyed.make(Lines, nanRows)`:
     - **Actual:** `true` (via `Equal.equals(NaN, NaN)`).
     - **Expected:** `Refusal(non-finite @ eq.is)` (what plain `Array` returns).
  4. `sur1 = [{ id: '1', note: '\uD800', score: 1 }]`, `sur2 = [{ id: '1', note: '\uFFFD', score: 1 }]`; `Eq.is($k.a, $k.b)` on `Keyed.make`:
     - **Actual:** `false` (`textIdentityInner` skips `Keyed`).
     - **Expected:** `true` (what plain `Array` returns, and required by `semantics.md` §1 "Text normalization").
- **Recommended fix:** Handle `isHeldList(value)` in `nodeText.ts` (`textIdentityInner`, `valueHoldsNul`, `refusedForEqualityInner`) by recursing into `value.toArray()` (and returning the normalized array in `textIdentityInner` so `Eq.is(Keyed, Array)` and `Eq.is(Keyed, Keyed)` compare as lists of rows identically).

---

### H2. `Node.prefix` drops `PathNode.set` (breaking `Expr.lift` and nested `Expr.rulesOf` on `Sets.of`) and fails to unwrap `Option.some` for `Opaque`

- **Location:** `packages/metakit/src/nodePaths.ts:69, 74-88`
- **Probes:** `packages/metakit/.rcore-expr/p03-keyed-lists-and-sets.ts` (4d, 4e), `p04-path-rec-match-for-reads.ts` (7)
- **Exact inputs & outcomes:**
  1. `InnerWithSet = Schema.Struct({ n: Schema.Int, tags: Sets.of(Schema.String) })`, `SetEnv = Schema.Struct({ inner: InnerWithSet, ... })`.
     - `Expr.lift($s.inner, Sets.has(Path.from(InnerWithSet).tags, 'a'))` on `{ inner: { n: 1, tags: new Set(['b', 'a']) } }`:
       - **Actual:** `Refusal(ill-typed @ arr.has: expected an array, got object)` (`Node.prefix` builds `Path({ segments: [...segments, ...path.segments], ast: path.ast })`, omitting `path.set`).
       - **Expected:** `true` (matching direct evaluation of `Sets.has($inner.tags, 'a')`).
  2. `RefinedInner = InnerWithSet.pipe(Expr.refine(r => Sets.has(r.tags, 'a')))`, `OuterRefined = Schema.Struct({ inner: RefinedInner })`:
     - `Expr.holds(Expr.rulesOf(OuterRefined)[0].expr, { inner: { n: 1, tags: new Set(['a', 'b']) } })`:
       - **Actual:** `false` (`Expr.evalResult` returns `Refusal(ill-typed @ arr.has: expected an array, got object)` because `exprRules.ts:195` calls `Node.prefix`). Meanwhile `Schema.is(RefinedInner)` returns `true`.
       - **Expected:** `true`.
  3. `WrapOptS = Schema.Struct({ sub: Schema.Option(Schema.Struct({ x: Schema.Int })) })`, `opSub = Expr.opaque({ name: 'readX', reads: [Path.from(SubS).x] }, env => env.x + 1)`, `Expr.lift($wo.sub, opSub)` on `{ sub: Option.some({ x: 10 }) }`:
     - **Actual:** `NaN` (`undefined + 1`: `nodePaths.ts:74-87` walks `sub` without calling `readable(sub)`, so `opSub` receives the `Option.some` wrapper instead of `{ x: 10 }`).
     - **Expected:** `11`.
- **Recommended fix:** In `nodePaths.ts:69`, preserve `set`: `Path({ segments: [...segments, ...path.segments], ast: path.ast, ...(path.set === undefined ? {} : { set: path.set }) })`. In `nodePaths.ts:74-88`, unwrap each step with `readable(sub)` (matching `readSegments`).

---

### H3. `Sets.of`, `Option`, and `Arr.keyed` lose their held-value hooks across `Rec.get`, `Arr.at`, `Arr.find`, and `Arr.*` folds over `Option(Array)` or derived lists

- **Location:** `packages/metakit/src/ops/recGet.ts:38-41`; `packages/metakit/src/ops/arrIndex.ts:62-63`; `packages/metakit/src/ops/folds.ts:306-307`; `packages/metakit/src/ops/arr.ts:77-87`; `packages/metakit/src/ops/arrKeyed.ts:129-132`
- **Probe:** `packages/metakit/.rcore-expr/p03-keyed-lists-and-sets.ts` (2f, 4f, 4h, 4i, 4j)
- **Exact inputs & outcomes:**
  1. `Rec.get($s.inner, r => r.tags)` on `{ inner: { n: 1, tags: new Set(['b', 'a']) } }`:
     - **Actual:** raw `Set(['b', 'a'])`.
     - **Expected:** `['a', 'b']` (matching `$s.inner.tags`; passing the result to `Sets.has` refuses `ill-typed`).
  2. `Arr.at($s.arrSets, 0)` and `Arr.find($s.arrSets, () => true)` on `{ arrSets: [new Set(['b', 'a'])] }`:
     - **Actual:** raw `Set(['b', 'a'])`.
     - **Expected:** `['a', 'b']`.
  3. `Arr.find($s.arrOpts, () => true)` and `Arr.find($s.arrOpts, e => Opt.isNone(e))` on `{ arrOpts: [Option.some(5), Option.none()] }`:
     - **Actual:** `Option.some(5)` and `Option.none()`.
     - **Expected:** `5` and `null` (matching `Arr.at($s.arrOpts, 0)` and `Arr.find($s.arrOpts, ..., e => e)`).
  4. `Arr.any($s.optList, each => Sets.has(each.tags, 'a'))` where `optList: Schema.Option(Schema.Array(InnerWithSet))`:
     - **Actual:** `Refusal(ill-typed @ arr.has: expected an array, got object)` (`ops/arr.ts:77-87` `elementAst` omits `Path.optionInner`, leaving `each` with `ast: Option.none()` and no `set` hook).
     - **Expected:** `true`.
  5. `Arr.any(Arr.keep($pa.rows, e => Ord.gt(e.n, 0)), each => Sets.has(each.tags, 'a'))` on `{ rows: [{ n: 1, tags: new Set(['a', 'b']) }] }`:
     - **Actual:** `Refusal(ill-typed @ arr.has: expected an array, got object)` (`elementAst` returns `Option.none()` for non-`Path` nodes such as `Rows(keep)`).
     - **Expected:** `true`.
  6. `Arr.byKey(Arr.keep($k.a, e => Ord.gt(e.score, 0)), 'b')`:
     - **Actual:** throws `[metakit] Arr.byKey: the list has no key declared with Arr.keyed` even though `Arr.keep` preserves `Keyed` at runtime (`keyDeclarationOfNode` only inspects `Node.Path`).
     - **Expected:** builds the `find` lookup over the filtered keyed list.
- **Recommended fix:**
  - Unwrap `Option` via `readable` in `findFold` (`ops/folds.ts:306`).
  - Handle `Set` (via `set.read` or canonical `readable`) in `rec.get`, `arr.at`, and `findFold` (or unify `Set` reading at the value-domain boundary — see Design observation 1).
  - In `ops/arr.ts` `elementAst` and `ops/arrKeyed.ts` `keyDeclarationOfNode`, unwrap `Path.optionInner(ast)` and recurse through list-preserving `Rows` (`keep`, `patch`) and `Call` (`arr.append`, `arr.move`, `arr.with`) sources.

---

### H4. `ops/reads.ts` (`readsOfRows`) corrupts read footprints of folds over conditional or derived lists, breaking `Path.meets` overlap

- **Location:** `packages/metakit/src/ops/reads.ts:87-110`
- **Probes:** `packages/metakit/.rcore-expr/p04-path-rec-match-for-reads.ts` (5), `p05-laws-and-randomized.ts` (0)
- **Exact inputs & outcomes:**
  1. `Arr.any(Expr.when($fr.flag, { then: $fr.xs, else: $fr.ys }), e => Ord.gt(e.b, 0))`:
     - **Actual (`Expr.reads`):** `["flag.*.b", "xs.*.b", "ys.*.b"]` — omits `["flag"]` and fabricates `["flag", "*", "b"]`.
     - **Expected:** `["flag", "xs.*.b", "ys.*.b"]`.
  2. `Arr.any(Arr.keep($fr.xs, x => Ord.gt(x.a, $fr.limit)), e => Ord.gt(e.b, 0))`:
     - **Actual (`Expr.reads`):** `["xs.*.a.*.b", "limit.*.b"]` — drops `["xs", "*", "b"]`, `["xs", "*", "a"]`, and `["limit"]`.
     - **Soundness impact:** `Path.meets(['xs', '*', 'b'], ['xs', '*', 'a', '*', 'b'])` is **`false`**! A write to `xs.*.b` is falsely reported disjoint from the outer fold.
     - **Expected:** `["xs.*.a", "limit", "xs.*.b"]`.
- **Recommended fix:** In `ops/reads.ts`, distinguish *list-producing bases* of `rows.over` from *auxiliary condition reads* (`If.cond`, `Match.on`, `Rows(keep).where`, `arr.move` key/index): only attach `['*', ...read.segments]` to the paths that produce list elements, and emit auxiliary reads directly as top-level reads.

---

### H5. Refusal-before-`null` violated across `time.*`, `set.*`, `arr.has`, `arr.include`, `arr.exclude`, and `arr.move` (plus wrong refusal reason on `time.*` unsafe integers)

- **Location:** `packages/metakit/src/ops/time.ts:55-57, 112-204`; `packages/metakit/src/ops/set.ts:106-153`; `packages/metakit/src/ops/arrOps.ts:61, 166-174, 261-280`
- **Probe:** `packages/metakit/.rcore-expr/p01-eval-core-ops.ts` (1a–1e)
- **Exact inputs & outcomes:**
  1. **`time.*` missing `refuses: notFinite(...)`:** `Time.addDays(null, NaN)`, `Time.addDays(NaN, null)`, `Time.addDays(null, Infinity)`, `Time.addMonths(null, NaN)`, `Time.addMonths(NaN, null)`, `Time.daysBetween(null, NaN)`, `Time.daysBetween(NaN, null)`, `Time.overlaps(null, 1, 2, NaN)`, `Time.overlaps(NaN, null, 2, 3)`:
     - **Actual:** `null` (because `nulls: 'strict'` returns `null` before `evaluate` runs).
     - **Expected:** `Refusal(non-finite)` (`semantics.md` §1: "Refusal decides before `null`", matching `num.*` and `ord.*`).
  2. **`time.*` wrong refusal reason on unsafe integers:** `Time.addDays(2^53, 0)`, `Time.addMonths(0, 2^53)`, `Time.daysBetween(2^53, 0)`, `Time.startOfMonth(2^53)`, `Time.overlaps(2^53, 0, 0, 1)`:
     - **Actual:** `Refusal(ill-typed: expected a safe integer, got number)`.
     - **Expected:** `Refusal(unsafe-integer)` (matching `num.add`/`num.div`/`num.rem`/`num.mulScaled`/`arr.at` and `time.addDays(2^53-1, 1)`).
  3. **`set.*` and `arr.has` missing `non-finite` in `refuses`:** `Sets.union(null, [NaN])`, `Sets.union([NaN], null)`, `Sets.union(null, [Infinity])`, `Sets.intersect(null, [NaN])`, `Sets.difference(null, [NaN])`, `Arr.has(null, NaN)`, `Arr.has([NaN], null)`, `Arr.has(null, Infinity)`:
     - **Actual:** `null` (whereas `null` beside `'a\u0000'` refuses `unportable`).
     - **Expected:** `Refusal(non-finite)`.
  4. **`arr.include`, `arr.exclude`, `arr.move` return `null`/input before screening `NaN`/NUL:**
     - `Sets.include(null, NaN)` -> `null`; `Sets.include(null, 'a\u0000')` -> `null`; `Sets.include([NaN], null)` -> `[NaN]`; `Sets.include(['a\u0000'], null)` -> `['a\u0000']`; same for `Sets.exclude`.
     - `arr.move(null, 'id', NaN, 0)` -> `null`; `arr.move(null, 'id', 'a\u0000', 0)` -> `null`.
     - **Expected:** `Refusal(non-finite)` / `Refusal(unportable)` before `null` decides.
- **Recommended fix:** Add `refuses: notFinite(id)` to all 5 `time.*` ops and return `unsafe-integer` when `Number.isInteger(value) && !Number.isSafeInteger(value)` in `time.ts:checkSafeInt`. Screen both NUL and non-finite numbers in `refuses` for `set.union`, `set.intersect`, `set.difference`, and `arr.has`, and screen operands for NUL and non-finite numbers before `null` checks in `arr.include`, `arr.exclude`, and `arr.move`.

---

### H6. `Path.set` silently corrupts an `Option` when writing a path under an `Option` whose own leaf is also an `Option`

- **Location:** `packages/metakit/src/path.ts:229-243`
- **Probe:** `packages/metakit/.rcore-expr/p04-path-rec-match-for-reads.ts` (1b)
- **Exact input & outcome:**
  - `OuterOpt = Schema.Struct({ outer: Schema.Option(Schema.Struct({ inner: Schema.Option(Schema.Int), plain: Schema.Int })) })`
  - `Path.set(Path.from(OuterOpt).outer.inner, { outer: Option.some({ inner: Option.none(), plain: 1 }) }, 5)`:
  - **Actual:** does not throw (`if (logical && !option)` skips the ancestor `Option` check because the leaf `inner` has `option === true`). Calls `storeAt(['outer', 'inner'], env, Option.some(5))`, spreading `Option.some(...)` into `{ outer: { value: { inner: Option.none(), plain: 1 }, inner: Option.some(5) } }` — `Option.isOption(res.outer)` is **`false`**!
  - **Expected:** throws `[metakit] Path: "outer.inner" is inside the Option at "outer": write the whole value` (just as `Path.set($o.outer.plain, ...)` does).
- **Recommended fix:** Change `if (logical && !option)` on `path.ts:229` to `if (logical)` — the loop only checks ancestor segments `0 .. segments.length - 2`, so the leaf's own `option` flag is irrelevant.

---

### H7. `Rec.with`, `Rec.pick`, and `Rec.merge` materialize absent `Schema.optionalKey` fields as `field: null`, failing `Schema.is`

- **Location:** `packages/metakit/src/ops/rec.ts:190-196, 235-244`
- **Probe:** `packages/metakit/.rcore-expr/p04-path-rec-match-for-reads.ts` (2)
- **Exact inputs & outcomes:**
  - `WithOptKey = Schema.Struct({ a: Schema.Int, b: Schema.optionalKey(Schema.Int) })`, `env = { row: { a: 1 }, other: { c: 10 } }` (`b` is absent).
  - `Expr.evaluate(Rec.with($r.row, { a: 2 }), env)` -> **`{ a: 2, b: null }`** (`Schema.is(WithOptKey)` is `false`).
  - `Expr.evaluate(Rec.pick($r.row, r => [r.a, r.b]), env)` -> **`{ a: 1, b: null }`** (`Schema.is(WithOptKey)` is `false`).
  - `Expr.evaluate(Rec.merge($r.row, $r.other), env)` -> **`{ a: 1, b: null, c: 10 }`**.
  - **Expected:** `{ a: 2 }`, `{ a: 1 }`, `{ a: 1, c: 10 }` (preserving key omission for absent `Schema.optionalKey` fields, matching `Rec.make(WithOptKey, { a: 2 })` and `semantics.md` §1 "Writing absence").
- **Recommended fix:** Extend `rec.make`'s field descriptor `[name, option]` to carry optional-key absence (e.g. `'optionalKey'`, or omit the property in `rec.make` when `optionalKey && value === null`), or guard omitted `optionalKey` fields in `buildRecNode`.

---

### H8. `Arr.sum` silently accepts unsafe integers (`[2^53, 1] -> 2^53`) and mixed integer+float overflow (`[MAX_SAFE, 0.5, 0.5] -> 2^53`), disagreeing with `Num.add`

- **Location:** `packages/metakit/src/ops/folds.ts:177-198`
- **Probe:** `packages/metakit/.rcore-expr/p01-eval-core-ops.ts` (4)
- **Exact inputs & outcomes:**
  1. `Arr.sum($.arrN1, x => x)` on `{ arrN1: [9007199254740992, 1] }` (`[2^53, 1]`):
     - **Actual:** `9007199254740992` (silently drops `+ 1`, because `values.every(Number.isSafeInteger)` is `false` so it takes the unchecked float fallback).
     - **Expected:** `Refusal(unsafe-integer @ rows.sum)`.
  2. `Arr.sum($.arrN1, x => x)` on `{ arrN1: [9007199254740991, 0.5, 0.5] }`:
     - **Actual:** `9007199254740992`.
     - **Expected:** `Refusal(unsafe-integer @ rows.sum)` (matching `Num.add(Num.add(9007199254740991, 0.5), 0.5)` -> `Refusal(unsafe-integer @ num.add)` and `ops/num.ts:6-7`: "Operands and integer results past ±(2^53−1) are refused, including integer results computed from fractional operands").
- **Recommended fix:** In `ops/folds.ts:total`, check `Math.abs(v) > Number.MAX_SAFE_INTEGER` on every element first (refusing `unsafe-integer`), and on the float branch check `if (Number.isInteger(sum) && !Number.isSafeInteger(sum))` (refusing `unsafe-integer`), matching `ops/arith.ts:17-33`.

---

### H9. `setHeld.ts` (`Sets.of` `readSet`) disagrees with `Sets.*` on lone surrogates, preserves insertion order for `Sets.of(Struct)`, and `setHoldsOf` drops nested `Option(StructWithSet)` and `Array(StructWithSet)`

- **Location:** `packages/metakit/src/setHeld.ts:15-45, 96-100, 135-142`
- **Probes:** `packages/metakit/.rcore-expr/p03-keyed-lists-and-sets.ts` (4a, 4b, 4c, 4k), `p04-path-rec-match-for-reads.ts` (8)
- **Exact inputs & outcomes:**
  1. `tags = new Set(['\uD800', '\uE000'])`:
     - `$s.tags` reads `['\uD800', '\uE000']` (`0xD800 < 0xE000`, no `wellFormed`).
     - `Sets.union($s.tags, [])` produces `['\uE000', '\uFFFD']` (`0xE000 < 0xFFFD`, after `wellFormed`).
     - `Eq.is($s.tags, Sets.union($s.tags, []))` returns **`false`**!
  2. `tags = new Set(['\uD800', '\uFFFD'])`:
     - `Sets.count($s.tags)` returns **`2`** (`['\uD800', '\uFFFD']`), while `Sets.union($s.tags, [])` has length **`1`** (`['\uFFFD']`).
  3. `Sets.of(Schema.Struct({ a: Schema.Int, b: Schema.Int }))` with `s1 = new Set([{ a: 1, b: 1 }, { a: 2, b: 2 }])` and `s2 = new Set([{ a: 2, b: 2 }, { a: 1, b: 1 }])`:
     - `Eq.is($s.s1, $s.s2)` returns **`false`** (`compareCanonical` returns `0` for all objects, leaking JS `Set` insertion order).
  4. `setHoldsOf` returns `Option.none()` for `Schema.Struct({ box: Schema.Struct({ opt: Schema.Option(InnerSetStruct) }) })` at `['box']` (line 141 rejects `inner.value !== holdSet` when `atRoot === false`) and for `Schema.Struct({ rows: Schema.Array(InnerSetStruct) })` at `['rows']` (line 99 `members` ignores `SchemaAST.isArrays`).
- **Recommended fix:** Normalize string elements with `wellFormed` and deduplicate after sorting in `setHeld.ts:setToArray` (matching `ops/set.ts` and `heldForms.ts`), either refuse non-scalar `Sets.of` element Schemas at definition time or sort objects canonically, and support arbitrary `inner` holds under `Option` and `Arrays` in `setHeld.ts:holdsAt`.

---

### H10. `Key.decodeSegments` fails Key Law 5 on struct keys declaring a `"__proto__"` field

- **Location:** `packages/metakit/src/keyCodec.ts:150-156`
- **Probe:** `packages/metakit/.rcore-expr/p04-path-rec-match-for-reads.ts` (11)
- **Exact input & outcome:**
  - `ProtoOnly = Schema.Struct(Object.fromEntries([['__proto__', Text.wellFormed]]))` (admitted by `Key.admit`).
  - `protoVal = Object.defineProperty({}, '__proto__', { value: 'hello', enumerable: true, writable: true, configurable: true })`.
  - `Key.encodeJson` -> `{"__proto__":"hello"}`, `Key.encode` -> `'{"__proto__":"hello"}'`, `Key.encodeSegments` -> `["hello"]`, `Key.decode` -> `Success({"__proto__":"hello"})`.
  - **`Key.decodeSegments(ProtoOnly)(['hello'])`:** **FAILS** (`Result.isFailure`, missing `__proto__` property because `unflatten` creates `const tree = {}` and runs `tree['__proto__'] = 'hello'`, invoking `Object.prototype.__proto__`'s setter instead of defining an own property).
  - **Expected:** `Result.succeed` with own property `__proto__: 'hello'`, satisfying Key Law 5 (`decodeSegments(encodeSegments(k)) == k`).
- **Recommended fix:** In `keyCodec.ts:154`, use `Object.defineProperty(tree, prop.name, { value: part, enumerable: true, writable: true, configurable: true })` (matching `nodeText.ts:57-62`).

---

### H11. `For.any`, `For.every`, and `For.count` over a nullable tuple (`Schema.NullOr(Schema.Tuple(...))`) disagree with `Arr.*` when the tuple is `null`

- **Location:** `packages/metakit/src/ops/for.ts:326-332`
- **Probe:** `packages/metakit/.rcore-expr/p04-path-rec-match-for-reads.ts` (4a)
- **Exact inputs & outcomes:**
  - `TupleEnv = Schema.Struct({ t: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.Int])) })`, `env = { t: null }`.
  - `For.any($t.t, ({ each }) => Opt.isNone(each))` -> **`true`** (`Arr.any($t.t, each => Opt.isNone(each))` -> **`null`**).
  - `For.count($t.t, ({ each }) => Eq.is(each, 1))` -> **`0`** (`Arr.count($t.t, each => Eq.is(each, 1))` -> **`null`**).
  - **Expected:** `null` whenever the tuple path itself evaluates to `null`.
- **Recommended fix:** When `resolveSource` detects a nullable tuple path (`absenceOf(node.ast.value).mayBeAbsent`), wrap the expanded combination in `Node.If({ cond: Opt.isSome(source).node, then: combined, otherwise: Node.Lit({ value: null }) })` (and add `| NullOf<S>` to `For.*`'s return types).

---

### H12. `Num.toInt(..., { scale: 0 })`, `Num.toDecimal(..., 0)`, `Num.round(..., fromScale === toScale)` bypass refusals, and `Num.abs` is asymmetric on `±Infinity` and `±2^53`

- **Location:** `packages/metakit/src/ops/divRem.ts:216, 226, 242`; `packages/metakit/src/ops/num.ts:80-90`
- **Probe:** `packages/metakit/.rcore-expr/p01-eval-core-ops.ts` (2)
- **Exact inputs & outcomes:**
  1. `Num.toInt($.n1, { scale: 0, rounding: 'floor' })` on `{ n1: 1.5 }` -> **`1.5`** (whereas `{ scale: 1 }` refuses `ill-typed: expected an integer`); on `{ n1: NaN }` -> **`NaN`** (expected `Refusal(non-finite)`).
  2. `Num.toDecimal($.n1, 0)` and `Num.round($.n1, { fromScale: 2, toScale: 2, rounding: 'floor' })` on `{ n1: NaN }` -> **`NaN`** (expected `Refusal(non-finite)`).
  3. `Num.abs($.n1)` on `{ n1: Infinity }` -> **`Infinity`**, on `{ n1: -Infinity }` -> **`Refusal(non-finite @ num.neg)`**; on `{ n1: 2^53 }` -> **`2^53`**, on `{ n1: -2^53 }` -> **`Refusal(unsafe-integer @ num.neg)`**; on `Expr.lit(-0)` -> **`-0`**.
- **Recommended fix:** For `toInt(scale: 0)`, `toDecimal(0)`, `round(diff === 0)`, emit `divOp(x, 1, rounding, 'refuse')` / `mulOp(x, 1)` (which enforce integer/finite/safe-range checks and normalize `-0`) instead of returning `wrap(toNode(value))`. For `Num.abs(x)`, use `If(Ord.lt(x, 0), neg(x), add(x, 0))` (or `mul(x, 1)` on the `otherwise` branch) so `±Infinity`, `±2^53`, and `-0` behave symmetrically on both signs.

---

### H13. `Build.call(Rec.makeOp, ...)` always throws on any non-empty record because `coreArity['rec.make']` is fixed at `1` (and `coreArity['arr.append'] = 2` rejects `arr.append`'s record form)

- **Location:** `packages/metakit/src/ops/arity.ts:15-20, 66, 73`
- **Probe:** `packages/metakit/.rcore-expr/p01-eval-core-ops.ts` (7)
- **Exact input & outcome:**
  - `Build.call(Rec.makeOp, [[['a', false]], 1])`:
  - **Actual:** throws `Error: [metakit] rec.make expects 1 arguments, got 2`.
  - **Expected:** constructs `Node.Call({ op: Rec.makeOp, args: [...] })` (since `rec.make(fields, ...values)` takes `1 + fields.length` arguments, and `arr.append(list, fields, ...values)` takes `>= 2` arguments).
- **Recommended fix:** Allow variadic minimum arity (`args.length < expected`) for `'rec.make'` (and `'arr.append'`), or validate `args.length === 1 + spec.length` when the field-list literal is statically known.

---

## Medium findings

- **M1. `Bool.and(false, nonBool)` and `Bool.or(true, nonBool)` return `false` / `true` instead of `Refusal(ill-typed)`.** `packages/metakit/src/ops/bool.ts:17-19` (`p01-eval-core-ops.ts`): `kleene` checks `args.includes(decided)` before checking `typeof arg !== 'boolean'`, so `Bool.and(false, 42)` returns `false` and `Bool.or(true, 42)` returns `true` instead of refusing `ill-typed`. Fix: run the type check (`arg !== null && typeof arg !== 'boolean'`) before `args.includes(decided)`.
- **M2. `Key.admit` falsely refuses nested same-kind unions and `Suspend` inside unions; `Key.by` allows duplicate fields and reports `ill-typed` for NUL/`NaN` keys.** `packages/metakit/src/keyAdmission.ts:54-65, 147`, `packages/metakit/src/key.ts:106, 132-140` (`p02-key-twelve-laws.ts`): `Key.admit(Schema.Union([Schema.Literals(['a', 'b']), Schema.Literals(['c', 'd'])]))` and `Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('x')])` fail with `'mixed-union'` because `scalarKind` does not flatten nested unions or unwrap `Suspend`. `Key.by(e => [e.a, e.a])` does not throw on duplicate fields, and `Key.by`'s `rowKey` returns `ill-typed` instead of `unportable` / `non-finite` when a row holds a NUL string or `NaN`. Fix: flatten unions / unwrap `Suspend` in `scalarKind`, reject duplicate selected fields in `Key.by`, and check `refusedForEquality` before `ill-typed` in `rowKey`.
- **M3. `Expr.matchOrElse` / `Expr.match` accept colliding lone-surrogate case labels (`'\uD800'` vs `'\uFFFD'`), leaving the second arm unreachable.** `packages/metakit/src/exprMatch.ts:61-65` (`p04-path-rec-match-for-reads.ts`): `caseProblem` checks `new Set(keys).size !== keys.length` on raw strings rather than `Node.wellFormed(key)`, so `{ '\uD800': 1, '\uFFFD': 2 }` compiles and builds cleanly, but `matchArm` normalizes both to `'\uFFFD'` and always takes arm 1. Fix: deduplicate on `keys.map(Node.wellFormed)` in `caseProblem`.
- **M4. `Expr.lit` accepts sparse arrays with holes (`undefined` slots).** `packages/metakit/src/ops/core.ts:95-100` (`p04-path-rec-match-for-reads.ts`): `outsideDomain` iterates `Reflect.ownKeys(value)`, which skips holes in sparse arrays (`const a = []; a.length = 2; a[1] = 5`), accepting a literal whose slot 0 is `undefined` despite `semantics.md` §4 forbidding `undefined`. Fix: for arrays, check `for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) return true`.
- **M5. Unnormalized `-0` and lone surrogates leak from `Sets.include`, `Arr.at`, `Arr.find`, `Arr.min`/`Arr.max` (on `Lit(-0)`), `Expr.lit(-0)`, and `applyForeign`.** `packages/metakit/src/ops/arrOps.ts:199-203`, `ops/arrIndex.ts:63`, `ops/folds.ts:200-209, 307`, `ops/eval.ts:115`, `ops/foreignCall.ts:104` (`p01`, `p04`): `Sets.include([-0, 1], 2)` returns `[-0, 1, 2]` and `Sets.include(['\uD800'], 'a')` returns `['a', '\uD800']` because the `sorted` fast path slices raw `list` instead of normalized `seen`; `Expr.lit(-0)` evaluates to `-0` even though `Node.key(Lit(-0)) === Node.key(Lit(0))`; `arr.at`, `arr.find`, `arr.min`/`max`, and `applyForeign` skip `-0 -> 0` normalization. Fix: slice `seen` in `arrOps.ts:201` (and only return `list` unchanged when every element is already normalized), and normalize `-0 -> 0` in `arr.at`, `findFold`, `extreme`, `evalNode(Lit)`, and `applyForeign`.
- **M6. `arr.at` / `arr.with` run `badIndex` on the `list` argument; `arr.move` accepts unsafe integer `toIndex` (`2^53`) and skips structured-key NUL/`NaN` screening on empty lists.** `packages/metakit/src/ops/arrIndex.ts:56, 84`, `packages/metakit/src/ops/arrOps.ts:268-290` (`p01-eval-core-ops.ts`): `arr.at(1.5, 0)` refuses `"expected an integer index"` and `arr.at(NaN, null)` / `arr.with(NaN, null, 1)` refuse `"index is NaN"` when the bad value is the list; `arr.move(list, 'id', 'a', 2^53)` succeeds instead of refusing `unsafe-integer`; `arr.move([], { tuple: ['a', 'b'] }, ['x\u0000', 1], 0)` returns `[]` instead of `Refusal(unportable)`. Fix: screen `index` (arg 1) specifically rather than all args in `arr.at`/`arr.with`; require `Number.isSafeInteger(toIndex)` and run `Node.refusedForEquality('arr.move', keyValue)` before the `list.length === 0` fast return in `arr.move`.
- **M7. `applyForeign` returns `unsupported` before checking whether an argument already refused.** `packages/metakit/src/ops/foreignCall.ts:58-62` (`p01-eval-core-ops.ts`): `fOp(Num.add(MAX_SAFE, 1))` with no implementation returns `Refusal(unsupported)` instead of `Refusal(unsafe-integer)`, conflicting with `semantics.md` §4 ("the first refused argument decides the result... a refused argument decides before it runs"). Fix: check `args.find(Node.isRefusal)` before looking up the implementation (or document `unsupported`-first explicitly in `semantics.md`).
- **M8. `Path.get` disagrees on `Option.none()` vs `null` along multi-segment paths, and `Rec.with` rejects record expressions from `Arr.at` / `Expr.when`.** `packages/metakit/src/pathStore.ts:91-103`, `packages/metakit/src/ops/rec.ts:212-219` (`p04-path-rec-match-for-reads.ts`): `Path.get($o.outer.plain, { outer: Option.none() })` returns `Option.some(null)`, whereas `Path.get($o.nullable.plain, { nullable: null })` returns `Option.none()`; `Rec.with(Arr.at($r.rows, 0), { a: 9 })` throws `expected a struct path or record expression`. Fix: harmonize `readAt` so traversing through `Option.none()` and `null` return the same `Option`, and carry `RecordSchemaKey` on `Arr.at` / `Expr.when` (or let `Rec.with` read fields via `rec.get`).
- **M9. `Facts.isIntegerTerm` and `Facts.isAlwaysInteger` do not unwrap `Schema.Option`.** `packages/metakit/src/ops/integerTerm.ts:11-15` (`p04-path-rec-match-for-reads.ts`): `isIntAst` checks `SchemaAST.isUnion` and `isInteger` but omits `optionInner`, returning `false` for `Schema.Option(Schema.Int)` (unlike `Schema.NullOr(Schema.Int)`). Fix: unwrap `optionInner(ast)` in `isIntAst`.
- **M10. `str.endsWithOp`, `str.upperAsciiOp`, and `str.concatOp` omit `total: { over: 'text' }`.** `packages/metakit/src/ops/str.ts:71-120` (`p01-eval-core-ops.ts`): every other `str.*` op declares `total: { over: 'text' }`, so `endsWith`/`upperAscii`/`concat` needlessly prevent `cannotRefuse` from settling absorbing booleans (`Bool.and(false, Str.endsWith($.t, 'x'))`). Fix: add `total: { over: 'text' }` to all three.

---

## Low findings

- **L1. `Num.div(x, Expr.lit(0), { rounding: 'floor' })` and `Num.rem(x, Expr.lit(0))` bypass the definition-time zero-divisor throw.** `packages/metakit/src/ops/divRem.ts:170, 196` (`p01`): checks `typeof right === 'number' && right === 0` rather than inspecting `toNode(right)` for `Node.Lit(0)`. Fix: check the converted `Node.Lit` too.
- **L2. `Address.make(IntAddr, -0)` stores unnormalized `-0` in `address.keys[0]`.** `packages/metakit/src/address.ts:166` (`p02`): `Address.text` writes `0` and `Address.decode` returns `keys: [0]`, while `Address.make` keeps `-0`. Fix: normalize `keys` on `Address.make`.
- **L3. Stale operator count in `nodeOps.ts:6` ("50 primitive operators" vs 51 in `CoreOpId`) and omitted ops in `ops/str.ts:1-4`.** (`p01`): `Object.keys(Build.coreOps).length` is `51`, matching `semantics.md` and `node.ts:3`.
- **L4. Rule 12 (`Option` vs `undefined`) leaks in exported/build helpers.** `packages/metakit/src/exprMatch.ts:54` (`caseProblem` exported from `/build` returns `string | undefined`) and `packages/metakit/src/ops/arrKeyed.ts:101, 129` (`Arr.keyDeclarationOfAst` / `Arr.keyDeclarationOfNode` return `KeyDeclaration | undefined` right beside `declaredKeyOfAst` / `declaredKeyOfNode` returning `Option.Option<string>`).
- **L5. `Arr.reduce`'s `assertCommutativeMonoid` (`ops/arr.ts:323`) rejects `associative: { unlessRefused: true }`.** `packages/metakit/src/ops/reduceProperties.ts:35` already supports `unlessRefused: claims.associative !== true`, while `Arr.reduce` demands `claims.associative === true`.

---

## Design and types observations

Judged by `AGENTS.md` ("What a delegated judgement aims for": powerful, elegant, synergistic, flexible, functional, great types/inference/DX, at home in Effect):

1. **One held-value boundary instead of four competing ones.** Today `Set` canonicalization is implemented four separate ways (`setHeld.ts`, `heldForms.ts`, `ops/set.ts`, `ops/arrOps.ts`), `PathNode.set` must be manually preserved through every AST rewrite (breaking `Node.prefix`, `Rec.get`, `Arr.at`, `Arr.find`, `Arr.keep`), `Keyed` is invisible to `nodeText.ts` and `Eq.is` against plain arrays, and `heldForms.ts` is a parallel table (`Timestamp`, `Duration`, `BigDecimal`, `HashSet`) not even invoked by `evalNode`. One shared storage-to-value boundary for `Option`, `Keyed`, and `Set` would delete duplicate code and fix H1, H2, H3, and H9 together.
2. **Unify `Arr.keyed` scalar keys and `Key.by` structured keys, and keep `Key.by` out of reader/SHA-256 closures (Rule 26/27).** Scalar `Arr.keyed(Row, e => e.id)` accepts `Schema.String`, `Schema.Number`, and nullable/optional keys (`arrKeyed.ts:170-184`), whereas `Key.admit` and `Arr.keyed(Row, Key.by(...))` refuse all of them (`keyAdmission.ts`), and `Key.by(e => e.id)` throws. Meanwhile `Key.by` lives in `key.ts` (role `'reader'` in `valuesAndReaders.ts`), which imports `keyCodec.ts` -> `hash.ts` -> `hashSha256.ts` and `keyedTerms.ts` -> `ops/rec.ts`. Splitting `canonical` out of `hash.ts` and moving `Key.by` into a value module shrinks page closures and unifies key admission into one concept.
3. **Fix `Expr.PartialEnv<Env>` for Effect/MetaKit container types (`exprRead.ts:68-73`).** Because `Option<T>`, `ReadonlySet<T>`, and `Keyed<Row, K>` extend `object` and not `ReadonlyArray`, `PartialEnv` recursively turns them into `{ readonly _id?: ...; readonly _tag?: ... }` / `{ readonly size?: ... }` / `{ readonly keyField?: ... }`. Guarding `Env extends Option.Option<unknown> | ReadonlySet<unknown> | Keyed<unknown> ? Env : ...` restores clean inference and stops malformed partial objects from compiling.
4. **Trim duplicate surfaces and ergonomic friction.**
   - `Eq` exports three names for one operator (`Eq.in`, `Eq.oneOf`, `Eq.inSet` at `ops/eq.ts:182`), and `Num` re-exports `Ord`'s `lt`/`lte`/`gt`/`gte` (`ops/num.ts:19`), creating two ways to write the same call.
   - `Opt.getOrElse(Expr.lit(null), 5)` fails to type-check (`ops/opt.ts:35` constrains `B` to `NonNullable<ValueOfInput<I>> | null`, which is `null` when `I` is `null`).
   - `Eq.among` (`ops/eq.ts:169`) only accepts a literal array for `candidates`, even though `amongOp.evaluate` explicitly handles a `null` list for optional filter inputs.
   - `Address.define('inventory', StockKey, 'qty')` (`address.ts:97`) takes raw strings for field steps (`'qty'`) rather than typed `Path.Field` references (Rule 22).

---

## What agrees

Across all **7,927 cases** outside the findings above (including 5,982 randomized/property cases in `p05` and 62 adversarial exactness cases in `p06`, both 0 failures):

- **Core `opProperties` vs `evalNode`:** Every declared `identity`, `absorbing`, `idempotent`, `involution`, `commutative`, and `reflexive` property in `coreOps` held across all safe-integer, float, calendar-day, portable-text, boolean, `null`, and `Refusal` inputs tested (`p05`).
- **`Key` laws (Laws 1–7, 12) on non-`__proto__` admitted Schemas:** `Key.admit`, `Key.equivalence`, `Key.order`, `Key.hash`, `Equal.equals`, `Hash.hash`, `Key.encode`/`decode`, `Key.encodeJson`/`decodeJson`, `Key.encodeSegments`/`decodeSegments`, `Key.segmentCount`, and `Address` agreed across `Schema.Int`, `Schema.Boolean`, `Text.wellFormed`, `Id.make` (text and structured), branded scalars/structs/tuples, literal unions, `EmptyStruct`/`EmptyTuple`, nested structs/tuples with reversed property insertion order, `-0`, `±MAX_SAFE_INTEGER`, separator characters (`:`, `/`, `,`, `"`, `\`, `\n`, `\t`, `\u0001`, `😀`, `\uFFFD`), and canonical-only near-miss rejections (`-0`, `1.0`, `01`, `+1`, `1e2`, whitespace, `\u0061`, out-of-order keys, extra keys, `extra: undefined`) (`p02`, `p05`, `p06`).
- **`Keyed` vs plain `Array` on scalar and `Key.by` (tuple, struct, single-structured-field) lists:** 100% agreement across `any`, `every`, `count`, `sum`, `min`, `max`, `find`, `byKey`, `keep` (pinned, negated-pin, unpinned), `patch`, `at`, `with`, `append`, `move`, `isEmpty`, including `pinOf` with `NaN`/NUL in other rows, `KeyedTable` hash collisions (`1` vs `'1'`, `0` vs `'0'`), and 80 consecutive halving moves at index 1 exercising order-key relabelling and persistence (`p03`, `p05`, `p06`). `Keyed` survives `keep`, `patch`, `with`, `append`, and `move`.
- **Exact numeric, calendar, text, and `Opt` semantics:** `Num.div` across all 5 rounding modes (`half-even`, `half-away-from-zero`, `floor`, `ceiling`, `toward-zero`), `Num.rem`, `Num.mulScaled`; Hinnant calendar math (`daysToCivil`/`civilToDays`, leap years 1900/2000/2023/2024, month-end clamping, `EARLIEST_DAY`/`LATEST_DAY` bounds); `Str` code-point length, code-point ordering (`U+FFFF < U+1F600`), no surrogate fusion in `concat`, ASCII-only `lowerAscii`/`trim`; `Opt.map`/`match`/`filter`/`getOrElse` short-circuiting and refusal propagation; and `Sets` algebraic laws (commutativity, associativity, `symDiff`, `include`/`exclude`, `disjoint`/`overlaps`, `properSubset`) over integer sets (`p05`, `p06`).

---

## Probes run

All probes were written to `packages/metakit/.rcore-expr/` before execution and run individually via `npx tsx` from `packages/metakit`:

| Probe file | Focus | Cases | Failures | Findings |
| --- | --- | ---: | ---: | --- |
| `.rcore-expr/p01-eval-core-ops.ts` | Refusal-before-null across `time.*`, `set.*`, `arr.*`; `Num.abs`/`toInt`/`toDecimal`/`round`/`div`; `Bool` ill-typed; `Arr.sum` overflow; `-0` leaks; `arr.at`/`with` `badIndex`; `Build.call(Rec.makeOp)`; `applyForeign`; `str.*` `total` | 71 | 60 | H5, H8, H12, H13, M1, M5, M6, M7, M10, L1, L3 |
| `.rcore-expr/p02-key-twelve-laws.ts` | Key Laws 1–7 & 12 across 25 admitted + 21 refused Schemas, near-miss decoders, `Address`, `Id.make`, `Key.by` | 1,758 | 6 | H10, M2, L2 |
| `.rcore-expr/p03-keyed-lists-and-sets.ts` | `Keyed` in `Eq.is`/`Eq.equals` (NUL, `NaN`, lone surrogates, `[]`), `Keyed` survival, `KeyedTable` hash collisions & relabelling, `Sets.of` lone surrogates / `Expr.lift` / `Expr.rulesOf` / `Rec.get` / `Arr.at` / `Arr.find` / `Option(Array)` / `Arr.keep` / `setHoldsOf` | 32 | 19 | H1, H2, H3, H9 |
| `.rcore-expr/p04-path-rec-match-for-reads.ts` | `Path.set` under `Option` to `Option`, `Path.get`, `Rec.with`/`pick`/`merge` on `optionalKey`, `Expr.match` colliding surrogates, `For` over nullable tuple, `Expr.reads` on derived/conditional folds, sparse `Expr.lit`, `Opaque` lift, `Facts.isIntegerTerm`, `ProtoOnly` `Key.decodeSegments` | 22 | 19 | H2, H4, H6, H7, H9, H10, H11, M3, M4, M5, M8, M9 |
| `.rcore-expr/p05-laws-and-randomized.ts` | All `opProperties` vs `evalNode`, 600-triple randomized `Key` laws sweep, 130-trial `Keyed` vs plain `Array` differential sweep (scalar + `Key.by`), 100-trial `Sets` algebraic laws, `Path.meets` overlap verification | 5,982 | 0 | H4 (impact confirmed) |
| `.rcore-expr/p06-deep-adversarial.ts` | `keyedPin` with `NaN`/NUL in other rows, `Key.by(e => e.pk)`, checked `Key` schemas, `Time` leap years & bounds, `Num.div`/`rem`/`mulScaled` exactness, `Str` Unicode/code points, `Opt.*` clauses, `Eq.equivalence`/`Ord.order` | 62 | 0 | — |
| **Total** | | **7,927** | **104** | **13 High, 10 Medium, 5 Low** |

Since this review found Highs, a fresh review is owed after the fixes (not a replay of these probes).
