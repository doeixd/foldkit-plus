# Soundness review: the expression core, third pass (fresh, after fixes)

- **Date:** 2026-12-06
- **Commit:** `a4426b3e1` (fresh pass after `c9cb4a33b..174183e63`, H1–H4 + W12 item 20 in `50f1ded1a`, and item 20 fact-backed specialization)
- **Reviewer:** Gemini 4 Neon
- **Scope:** One question only — *"is there an input on which a claim the code makes is false?"* — over:
  1. the reference evaluator (`ops/eval.ts`, `Expr.evaluate` and `evalResult`) against `packages/metakit/docs/semantics.md`, clause by clause, refusal reasons included;
  2. `Expr.residualize`, `Expr.specialize`, and `Expr.judge` (with and without `Abstract.facts`), including receipt assumption completeness and one-point intervals (row 186);
  3. held forms (`Arr.keyed`, `Key.by`, `Sets.of`, `Option`) through every operation and the single held-value boundary (`nodeText.ts` `readHeld`, `readHeldPath`, `canonicalizeSet`), regardless of module load order;
  4. `Key`'s twelve laws (`docs/design/metakit-identity-DESIGN.md`);
  5. refusal precedence and order before `null`, and `Arr.sum`/folds agreeing with `Num.add` on unsafe integers and overflow.
- **Method:** 13 targeted and seeded-generated probes (`packages/metakit/.rsound-expr3/p01`–`p13`), run one at a time with `npx tsx`, totalling **29,030 checks/cases** (without replaying earlier reports' probes).
- **Result:** **15 Highs**.

---

## Highs

### H1. `compareCanonical` / `canonicalizeSet` treats `Option` as incomparable rank 7 (`0`), collapsing distinct `Option`-bearing elements in `Sets.of` and dropping writes in `Path.set`

- **Claim:** A declared set (`Sets.of`) and an `Option` keep their held form through every operation and come back equal through the one held-value boundary (`nodeText.ts` `readHeld`, `canonicalizeSet`, `textIdentity`), and `Path.set` stores every change to a `Sets.of` field.
- **Minimal counterexample:**
  ```ts
  const S = Sets.of(Schema.Struct({ a: Schema.Option(Schema.Int) }))
  readHeld(new Set([{ a: Option.some(1) }, { a: Option.some(2) }, { a: Option.none() }]))
  // Returns: [{ a: Option.some(1) }] (length 1 instead of 3 — 2 distinct elements silently dropped)

  readHeld(new Set([[Option.some(1)], [Option.some(2)]]))
  // Returns: [[Option.some(1)]] (length 1 instead of 2)

  // Top-level Option elements in a Set also fail order-independence and dedup:
  readHeld(new Set([Option.some(2), Option.some(1)])) // [Option.some(2), Option.some(1)]
  readHeld(new Set([Option.some(1), Option.some(2)])) // [Option.some(1), Option.some(2)] (not equal)
  readHeld(new Set([Option.some(1), Option.some(1)])) // length 2 (not deduplicated)

  // And Path.set silently drops writes that add distinct Option-bearing struct members:
  const Env = Schema.Struct({ s: S })
  const E = Path.from(Env)
  const env = { s: new Set([{ a: Option.some(1) }]) }
  const next = Path.set(E.s, env, [{ a: Option.some(1) }, { a: Option.some(2) }] as never)
  // Returns `env` unchanged (`next === env`, `next.s.size === 1`)!
  ```
- **Cause:** `packages/metakit/src/nodeText.ts:42-52` (`canonicalRank`) and `packages/metakit/src/nodeText.ts:69-111` (`compareValues`, `sameCanonical`). `canonicalRank` has no `Option.isOption` case and falls through to rank `7`; `compareValues` returns `0` for rank `7` (so `compareCanonical(Option.none(), Option.some(1)) === 0` and `compareCanonical(Option.some(1), Option.some(2)) === 0`). `sameCanonical` checks `Object.is` only when the *top-level* value has rank `7`, so when `Option` sits inside a rank-4 array or rank-5 plain object, `compareValues` returns `0` and `canonicalizeSet` deduplicates distinct elements as identical. `packages/metakit/src/setHeld.ts:20-26, 38` (`sameSet`) then compares `textIdentity(held)` with `textIdentity(next)`, sees both collapsed to `[{ a: Option.some(1) }]`, and skips the write.
- **Recommended fix:** Handle `Option.isOption` in `canonicalRank` (distinct rank, or `Option.none()` ordered before `Option.some(v)`) and recurse into `Option.some`'s payload in `compareValues` (`Option.none()` < `Option.some(x)`, and `Option.some(x)` vs `Option.some(y)` compares `x` vs `y`), and make `sameCanonical` check equality recursively for any rank-7 leaf rather than only at top level.

---

### H2. `Rec.make`, `Rec.with`, `Rec.pick`, `Rec.omit`, and `Rec.merge` destroy `Option` held form on `Schema.optional(Schema.Option(T))` fields

- **Claim:** An `Option` keeps its held form through every operation, `Rec.*` preserves the record's Schema (`Schema.is(Row)`), and `absenceOf(ast)` is the single Schema test for absence (`semantics.md` §1, "No value").
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({
    a: Schema.Int,
    opt: Schema.optional(Schema.Option(Schema.Int)),
  })
  const Env = Schema.Struct({ row: Row })
  const E = Path.from(Env)
  const out = Expr.evaluate(Rec.with(E.row, { a: 2 }), {
    row: { a: 1, opt: Option.some(42) },
  })
  // Returns: { a: 2, opt: 42 } — bare 42 instead of Option.some(42); Schema.is(Row)(out) === false!
  ```
  The same destruction occurs in `Rec.make(Row, { a: 2, opt: 42 })`, `Rec.pick`, `Rec.omit`, `Rec.merge`, and when `T` is `Sets.of(...)` or `Arr.keyed(...)`.
- **Cause:** `packages/metakit/src/ops/recSchema.ts:291` sets `const option = Option.isSome(Path.optionInner(type))`. For `Schema.optional(Schema.Option(T))`, `type` is `Union([Declaration(Option(T)), Undefined])`, so `Path.optionInner(type)` returns `Option.none()` (`option = false`) even though `absenceOf(type).isOption` is `true`.
- **Recommended fix:** Compute `const option = absenceOf(type).isOption` (from `absenceOf(type)` already called on line 292) instead of `Option.isSome(Path.optionInner(type))` in `fieldSpec`.

---

### H3. `Rec.make`, `Rec.with`, `Rec.pick`, `Rec.omit`, and `Rec.merge` destroy `Sets.of` and `Arr.keyed` held forms inside multi-member unions

- **Claim:** A declared set (`Sets.of`) and a keyed list (`Arr.keyed`) keep their held form through every operation and preserve the record's Schema.
- **Minimal counterexample:**
  ```ts
  const RowSet = Schema.Struct({
    a: Schema.Int,
    u: Schema.Union([Sets.of(Schema.Int), Schema.String]),
  })
  const ESet = Path.from(Schema.Struct({ row: RowSet }))
  const outSet = Expr.evaluate(Rec.with(ESet.row, { a: 2 }), {
    row: { a: 1, u: new Set([3, 1]) },
  })
  // Returns: { a: 2, u: [1, 3] } — plain Array, outSet.u instanceof Set === false, Schema.is(RowSet)(outSet) === false!

  const Item = Schema.Struct({ id: Text.wellFormed })
  const RowKeyed = Schema.Struct({
    u: Schema.Union([Arr.keyed(Item, e => e.id), Schema.String]),
  })
  const outKeyed = Expr.evaluate(Rec.make(RowKeyed, { u: [{ id: 'a' }] }), {})
  // Returns: { u: [{ id: 'a' }] } — plain Array, Keyed.isKeyed(outKeyed.u) === false, Schema.is(RowKeyed)(outKeyed) === false!
  ```
- **Cause:** `packages/metakit/src/ops/recSchema.ts:294-310` (`fieldSpec`) only attaches `'set'` or `KeyedHoldKey` when `members.length === 1`, dropping both for any union containing another non-null member (e.g. `Schema.Union([Sets.of(T), Schema.String])` or `Schema.Union([Arr.keyed(...), Schema.String])`).
- **Recommended fix:** In `fieldSpec`, detect a unique `Sets.of` or `Arr.keyed` array-holding branch among `members` (when no other member accepts arrays, or via a Schema-driven hold plan) so array values rebuild into `Set` / `Keyed` while non-array union values pass through unchanged.

---

### H4. `Arr.with`, `arr.append`, and `patchFold` (`writeFields`) drop `Sets.of` and `Keyed` held forms in container elements and on `Option.none()` fields

- **Claim:** A keyed list (`Arr.keyed`), a declared set (`Sets.of`), and an `Option` keep their held form through every operation.
- **Minimal counterexample:**
  ```ts
  // 1) Arr.with / arr.append on Schema.Array(Sets.of(Schema.Int)):
  const Env = Schema.Struct({
    list: Schema.Array(Sets.of(Schema.Int)),
    s: Sets.of(Schema.Int),
  })
  const E = Path.from(Env)
  const outWith = Expr.evaluate(Arr.with(E.list, 0, E.s), {
    list: [new Set([1])],
    s: new Set([4, 5]),
  })
  // Returns: [[4, 5]] — element 0 is a plain Array (outWith[0] instanceof Set === false, fails Schema.is)
  // Same for Node.Call({ op: Arr.appendOp, args: [E.list.node, E.s.node] }) -> [Set(1), [4, 5]]

  // 2) patchFold (writeFields) when the target field currently holds Option.none():
  const Sub = Schema.Struct({ id: Text.wellFormed })
  const Row = Schema.Struct({
    id: Text.wellFormed,
    optTags: Schema.Option(Sets.of(Text.wellFormed)),
    optSub: Schema.Option(Arr.keyed(Sub, s => s.id)),
  })
  // Patching { id: 'r1', optTags: Option.none(), optSub: Option.none() } with
  // optTags = ['a', 'b'] and optSub = [{ id: 's1' }] produces:
  //   optTags: Option.some(['a', 'b'])   (Array, not Set — fails Schema.is(Row))
  //   optSub:  Option.some([{ id: 's1' }]) (Array, not Keyed — fails Schema.is(Row))
  ```
- **Cause:**
  - `packages/metakit/src/ops/arrIndex.ts:103-106` (`withOp`) and `packages/metakit/src/ops/arrOps.ts:129-135` (`appendOp`) write the evaluated operand (already converted to a plain `Array` by `readHeld`) directly into the list without rebuilding held forms from the element Schema.
  - `packages/metakit/src/ops/folds.ts:247-263` (`writeFields`) infers whether to rebuild as `Set` or `Keyed` by inspecting the *previously held* value (`isHeldList(inner)` / `inner instanceof Set`). When the field currently holds `Option.none()`, `readable(held)` is `null`, so both checks are `false` and plain `Array`s are wrapped into `Option.some(...)`.
- **Recommended fix:** Carry or look up the target element/field Schema's hold plan (`holdPlanOf` in `writeHoldsOf.ts`) for `arr.with`, `arr.append`, and `patchFold`/`writeFields`, rather than inferring held containers from the previous runtime value.

---

### H5. `Node.key`, `Equal.equals`, `Artifact.fingerprint`, and `Artifact.encodeExpr`/`decodeForSchema` ignore `KeyedHoldKey` symbol metadata on `rec.make`, colliding distinct terms and dropping keyed enforcement on round-trip

- **Claim:** `Node.key` is equal for two nodes *exactly* when they are the same term (`nodeKey.ts:1, 47`); `Artifact` round-trips all non-`Opaque` nodes with identical post-decode semantics (`semantics.md` §2).
- **Minimal counterexample:**
  ```ts
  const Item = Schema.Struct({ id: Text.wellFormed })
  const RKeyed = Schema.Struct({ items: Arr.keyed(Item, e => e.id) })
  const RPlain = Schema.Struct({ items: Schema.Array(Item) })
  const Env = Schema.Struct({ raw: Schema.Array(Item) })
  const E = Path.from(Env)

  const r1 = Rec.make(RKeyed, { items: E.raw as never })
  const r2 = Rec.make(RPlain, { items: E.raw })

  Node.key(r1.node) === Node.key(r2.node)                                       // true!
  Equal.equals(r1, r2)                                                          // true!
  Effect.runSync(Artifact.fingerprint(r1)) === Effect.runSync(Artifact.fingerprint(r2)) // true!
  // Yet on { raw: [{ id: 'a' }, { id: 'a' }] }:
  //   Expr.evalResult(r1, ...) -> Failure(Refusal('duplicate-key'))
  //   Expr.evalResult(r2, ...) -> Success({ items: [{ id: 'a' }, { id: 'a' }] })

  const encoded = Effect.runSync(Artifact.encodeExpr(r1))
  const decoded = Effect.runSync(Artifact.decodeForSchema(encoded, { schema: Env, result: RKeyed }))
  Expr.evalResult(decoded, { raw: [{ id: 'a' }, { id: 'a' }] })
  // Returns Success({ items: [{ id: 'a' }, { id: 'a' }] }) — duplicate-key refusal vanished!
  Keyed.isKeyed(Expr.evaluate(decoded, { raw: [{ id: 'a' }] }).items)
  // Returns false (original r1 returns true)!
  ```
- **Cause:** `packages/metakit/src/ops/recSchema.ts:302-308` attaches the keyed row builder to the `rec.make` field descriptor via a non-enumerable symbol property (`Object.defineProperty(entry, KeyedHoldKey, { value: keyed })`). `packages/metakit/src/nodeKey.ts:33` (`litKey`), `packages/metakit/src/artifactTable.ts:194-198` (`copyLiteral`), and `artifactDecode.ts` only read array elements, so the symbol is invisible to term keys, structural equality, content fingerprints, and artifact round-trips.
- **Recommended fix:** Encode the keyed-list hold specification (e.g., `['keyed', keyFieldShape]`) as serializable data in the `rec.make` `FieldSpec` tuple rather than a hidden symbol property, so `Node.key`, `Artifact.fingerprint`, `encodeExpr`, and `decodeForSchema` distinguish and restore keyed-list construction (or re-derive the hold from the target result Schema during decode while keeping the key shape in `FieldSpec` for `Node.key` and `fingerprint`).

---

### H6. `isWhole` and `elementAsts` ignore non-`Objects` / non-`Arrays` union members (`Schema.Unknown`, `Schema.Any`, `Schema.Object`), causing `Expr.residualize` and `Expr.judge` to fold incomplete objects and lists to `Lit`

- **Claim:** `Expr.residualize` evaluated on any completion the assumed Schema accepts equals evaluation of the original term; `Expr.judge` returns `Verdict.True` only where every such completion evaluates to `true`.
- **Minimal counterexample:**
  ```ts
  const Env = Schema.Struct({
    u: Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('a'), x: Schema.Int }),
      Schema.Unknown,
    ]),
  })
  const E = Path.from(Env)
  const partial = { u: { _tag: 'a', x: 1 } }
  const full = { u: { _tag: 'a', x: 1, extra: 99 } } // Schema.is(Env)(full) === true

  Expr.residualize(E.u, partial)
  // Folds to Lit({ _tag: 'a', x: 1 }); evaluated on `full` gives { _tag: 'a', x: 1 }, losing `extra: 99`!
  Expr.judge(Eq.is(E.u, { _tag: 'a', x: 1 }), partial)
  // Returns Verdict.True, while Expr.evaluate(Eq.is(E.u, { _tag: 'a', x: 1 }), full) === false!
  ```
  The same bug affects `Schema.Union([Schema.Array(Schema.Struct({ a: Schema.Int })), Schema.Unknown])` via `elementAsts`.
- **Cause:** `packages/metakit/src/ops/partial.ts:120-125` (`isWhole`) computes `const structs = present(ast.value).filter(SchemaAST.isObjects)` and treats `structs.length === 1` as exhaustive, silently discarding open union members (`Unknown`, `Any`, `ObjectKeyword`) that also accept plain objects with arbitrary extra keys. `packages/metakit/src/ops/partial.ts:56-60` (`elementAsts`) has the identical `.filter(SchemaAST.isArrays)` filter.
- **Recommended fix:** In `isWhole` and `elementAsts`, return `false` / `() => Option.none()` whenever `present(ast.value)` contains any open member (`SchemaAST.isUnknown`, `SchemaAST.isAny`, `SchemaAST.isObjectKeyword`) alongside `Objects` or `Arrays` members.

---

### H7. `AbstractState.hasValue` returns `true` for `Rows(count, Related(...))`, causing `Expr.specialize` and `Expr.judge` with `Abstract.facts` to fold `Opt.isNone` to `false` on missing or partial relation slots

- **Claim:** `Expr.specialize` with `Abstract.facts` equals `evalNode` on every Schema-valid environment; `Expr.judge` answers `Verdict.False` only when the predicate does not hold on any completion.
- **Minimal counterexample:**
  ```ts
  const Env = Schema.Struct({ row: Schema.Struct({ id: Schema.Int }) })
  const E = Path.from(Env)
  const facts = Abstract.facts(Env)
  const countRel = Node.Rows({
    fold: countFold,
    over: Node.RowsOver.Related({ of: E.row.node, relation: 'items' }),
    where: Option.none(),
    value: Option.none(),
    set: [],
    binder: { row: 'item' },
  })
  const expr = Node.Call({ op: Opt.isNullOp, args: [countRel] })

  specializeNode(expr, {}, {}, undefined, facts).node // Lit(false)
  judgeNode(expr, {}, {}, undefined, facts)           // Verdict.False(None)
  evalNode(expr, { row: { id: 1 } })                  // true (missing relation slot -> count is null -> isNone is true!)
  evalNode(expr, { row: { id: 1, '<items>': { rows: [], whole: false } } }) // Refusal('unsupported')!
  ```
- **Cause:** `packages/metakit/src/abstract/values.ts:140-143` defines `Rows` in `hasValue` as `rows.fold.id === 'count' && this.hasValue(Node.rowsSource(rows.over)) && ...` without checking `Node.RowsOver.$is('List')(rows.over)`. A `Related` slot is not guaranteed to be present or `whole: true` by the parent row's Schema.
- **Recommended fix:** Require `Node.RowsOver.$is('List')(rows.over)` (and that `rows.over.list` is known to be a list) in `AbstractState.hasValue` for `Rows`.

---

### H8. `AbstractState` omits operand-kind checks in `hasValue` and `unabsorbed`, causing `Expr.specialize` and `Expr.judge` with `Abstract.facts` to fold `ill-typed` terms to concrete booleans

- **Claim:** `Expr.specialize` and `Expr.judge` with `Abstract.facts` agree with `evalResult` on every Schema-valid environment, never folding a term that refuses `ill-typed` to `true` or `false`.
- **Minimal counterexamples (all Schema-valid):**
  ```ts
  // 1) Sets.union / intersect / difference over conditional mixed-scalar lists:
  const Env1 = Schema.Struct({ b: Schema.Boolean })
  const E1 = Path.from(Env1)
  const mixed = Expr.when(E1.b, { then: [1], else: ['a'] })
  const q1 = Opt.isNone(Sets.union(mixed as never, [1] as never))
  Expr.specialize(q1, {}, { facts: Abstract.facts(Env1) }).expr.node // Lit(false)
  Expr.judge(q1, {}, { facts: Abstract.facts(Env1) })                // Verdict.False(None)
  Expr.evalResult(q1, { b: false }) // Failure(Refusal('ill-typed', 'expected a string in a set of strings, got number'))

  // 2) Arr.count / Arr.isEmpty over a union containing a non-array:
  const Env2 = Schema.Struct({ xs: Schema.Union([Schema.Array(Schema.Int), Schema.String]) })
  const E2 = Path.from(Env2)
  const f2 = Abstract.facts(Env2)
  Expr.specialize(Ord.gte(Arr.count(E2.xs as never), 0), {}, { facts: f2 }).expr.node // Lit(true)
  Expr.specialize(Opt.isNone(Arr.count(E2.xs as never)), {}, { facts: f2 }).expr.node // Lit(false)
  Expr.specialize(Opt.isNone(Arr.isEmpty(E2.xs as never)), {}, { facts: f2 }).expr.node // Lit(false)
  Expr.evalResult(Ord.gte(Arr.count(E2.xs as never), 0), { xs: 'hello' }) // Failure(Refusal('ill-typed'))

  // 3) Bool.or / Bool.and and Str.* over non-boolean / non-string operands (also inside Rows bound paths):
  const Env3 = Schema.Struct({ n: Schema.Int })
  const E3 = Path.from(Env3)
  const f3 = Abstract.facts(Env3)
  Expr.specialize(Bool.or(E3.n as never, true), {}, { facts: f3 }).expr.node         // Lit(true)
  Expr.judge(Bool.or(E3.n as never, true), {}, { facts: f3 })                        // Verdict.True
  Expr.specialize(Opt.isNone(Str.lowerAscii(E3.n as never)), {}, { facts: f3 }).expr.node // Lit(false)
  Expr.evalResult(Bool.or(E3.n as never, true), { n: 1 })                            // Failure(Refusal('ill-typed'))
  ```
- **Cause:**
  - `packages/metakit/src/abstract/values.ts:112-114` returns `true` for any strict call (`arr.count`, `arr.isEmpty`, `str.len`, `str.lowerAscii`, `str.concat`, `set.union`, `set.intersect`, `set.difference`) when `call.args.every(arg => this.hasValue(arg)) && this.inRange(call)` without verifying that each operand has the operator's required runtime kind (array, string, homogeneous scalar list of matching element kind).
  - `packages/metakit/src/abstract/ops.ts:493-515, 549-551` and `packages/metakit/src/abstract/opsRows.ts:9-10, 61-72` provide no `valued` kind-check for `measure`, `length`, `text`, `arr.isEmpty`, or `set.*`.
  - `packages/metakit/src/abstract/opsDecide.ts:247` (`unabsorbed`) checks `state.notRefused(args[1 - index]!)` without requiring `isBooleanNode(state, args[1 - index]!)`.
- **Recommended fix:** Add explicit kind guards in `valued` / `hasValue` for list ops (`arr.count`, `arr.isEmpty`), text ops (`str.len`, `str.lowerAscii`, `str.concat`, etc.), and set ops (`set.union`, `set.intersect`, `set.difference`: require proven identical scalar element kind, or return `false`), and require `isBooleanNode(state, args[1 - index]!)` in `unabsorbed` (`opsDecide.ts:247`).

---

### H9. `Arr.sum` disagrees with `Num.add` on mixed float+integer intermediate overflow past `±(2^53−1)`

- **Claim:** `Arr.sum` and every fold agree with `Num.add` on unsafe integers and overflow.
- **Minimal counterexample:**
  ```ts
  const Env = Schema.Struct({ xs: Schema.Array(Schema.Finite) })
  const E = Path.from(Env)
  Expr.evalResult(Arr.sum(E.xs, x => x), { xs: [Number.MAX_SAFE_INTEGER, 0.5, -1] })
  // Returns: Success(9007199254740991) (true sum is 9007199254740990.5)
  Expr.evalResult(Arr.sum(E.xs, x => x), { xs: [Number.MAX_SAFE_INTEGER, 0.5, -Number.MAX_SAFE_INTEGER] })
  // Returns: Success(1), whereas reordered [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0.5] returns Success(0.5)!
  // Meanwhile Num.add(Number.MAX_SAFE_INTEGER, 0.5) refuses:
  Expr.evalResult(Num.add(Number.MAX_SAFE_INTEGER, 0.5), {})
  // Returns: Failure(Refusal('unsafe-integer')) because MAX_SAFE_INTEGER + 0.5 rounds to 2^53!
  ```
- **Cause:** `packages/metakit/src/ops/folds.ts:196-210` runs `values.reduce((acc, value) => acc + value, 0)` in plain doubles and checks `Number.isInteger(sum) && !Number.isSafeInteger(sum)` only on the final `sum` (line 204), missing intermediate sums that round to unsafe integers (`>= 2^53`).
- **Recommended fix:** In the non-all-integer branch of `sumFold` (`ops/folds.ts:196-210`), check every intermediate partial sum with the same finite and safe-integer guards as `Num.add` (`!Number.isFinite(acc)` -> `non-finite`, `Number.isInteger(acc) && !Number.isSafeInteger(acc)` -> `unsafe-integer`).

---

### H10. `Arr.min`, `Arr.max`, and `Opaque` fail to normalize `-0` to `0`

- **Claim:** `semantics.md` §1: *"A `-0` read from the environment reads as `0`, as arithmetic results do"*; every evaluation boundary normalizes `-0` to `0`.
- **Minimal counterexample:**
  ```ts
  const opq = Node.Opaque({ name: 'negZero', reads: Option.none(), run: () => -0 })
  Object.is(evalNode(opq, {}), -0) // true! (expected 0)

  const minNode = Node.Rows({
    fold: minFold,
    over: Node.RowsOver.List({ list: Node.Lit({ value: [1] }) }),
    where: Option.none(),
    value: Option.some(opq),
    set: [],
    binder: { row: 'x' },
  })
  Object.is(evalNode(minNode, {}), -0) // true! (same for maxFold; sumFold normalizes `sum === 0 ? 0 : sum`)
  ```
- **Cause:** `packages/metakit/src/ops/eval.ts:126-129` (`Opaque`) returns `value === undefined ? null : value` without `normalizeRead` (same at `ops/residualize.ts:393`); `packages/metakit/src/ops/folds.ts:215-224` (`extreme`, backing `minFold` and `maxFold`) returns the reduced number directly without normalizing `-0` to `0`.
- **Recommended fix:** Apply `normalizeRead` to the `Opaque` result in `ops/eval.ts:128` and `ops/residualize.ts:393`, and return `best === 0 ? 0 : best` in `extreme` (`ops/folds.ts:220-223`).

---

### H11. `elementsOf` for `RowsOver.Related` refuses `ill-typed` instead of returning `null` when its source evaluates to `Option.none()`

- **Claim:** `Option.none()` reads as `null` everywhere through the held-value boundary, and any `Rows` fold over a `null` source returns `null` (`semantics.md` §1 & §4).
- **Minimal counterexample:**
  ```ts
  const noneSource = Node.Opaque({ name: 'noneRow', reads: Option.none(), run: () => Option.none() })
  const countRel = Node.Rows({
    fold: countFold,
    over: Node.RowsOver.Related({ of: noneSource, relation: 'items' }),
    where: Option.none(),
    value: Option.none(),
    set: [],
    binder: { row: 'item' },
  })
  evalNode(countRel, {})
  // Returns: Refusal('ill-typed', detail: 'expected a row, got null') instead of null!
  ```
- **Cause:** `packages/metakit/src/ops/rows.ts:47` checks `if (source === null || source === undefined)` *before* unwrapping `Option` via `readable(source)` on line 56, so `Option.none()` bypasses line 47, unwraps to `null` at line 56, and hits `if (!isRecord(row)) return Elements.Value({ value: Node.illTyped(...) })` at line 58.
- **Recommended fix:** Unwrap `source = readable(source)` before line 47 in `elementsOf` (or check `if (row === null) return Elements.Value({ value: null })` immediately after line 56).

---

### H12. `arr.move` ignores `Option`-wrapped key fields for `SelectorShape` keys (`{ field: 'id' }`) and screens only numeric bad `toIndex` before `null`

- **Claim:** An `Option` reads uniformly through the held-value boundary across all operations; `arr.move` behaves consistently between string and selector key shapes and enforces refusal-before-null uniformly.
- **Minimal counterexample:**
  ```ts
  const rows = [{ id: Option.some('a') }, { id: Option.some('b') }]
  // 1) SelectorShape vs string keyField disagreement on Option-wrapped key:
  Node.apply(Arr.moveOp, [rows, 'id', 'a', 1])            // [{ id: Some('b') }, { id: Some('a') }] (moved)
  Node.apply(Arr.moveOp, [rows, { field: 'id' }, 'a', 1]) // [{ id: Some('a') }, { id: Some('b') }] (not found, unchanged!)

  // 2) Asymmetric refusal-before-null on toIndex:
  Node.apply(Arr.moveOp, [null, 'id', 'a', 1.5])          // Refusal('ill-typed', 'expected an integer index, got 1.5')
  Node.apply(Arr.moveOp, [null, 'id', 'a', 'bad'])        // null (not refused!)
  ```
- **Cause:** `packages/metakit/src/ops/arrOps.ts:248-253` (`readShape`) calls `Reflect.get(item, k)` without passing through `readHeld` / `readable`, whereas the scalar string path unwraps through `readHeld`. On lines 267-285, `moveOp` screens `toIndex` before `if (held === null) return null` (line 286) only inside `if (typeof toIndex === 'number')`, leaving non-number `toIndex` (e.g. `'bad'`) unscreened until line 293.
- **Recommended fix:** Normalize `get(k)` through `readHeld` in `readShape` (`arrOps.ts:249`), and screen non-null, non-number `toIndex` (as well as invalid `keyField`) consistently before line 286.

---

### H13. `applyForeign` fails to traverse `Set` and `HeldList` (`Keyed`) in `firstNonFinite`, letting foreign ops return nested `NaN`/`Infinity`

- **Claim:** `applyForeign` refuses any foreign return value holding a non-finite number (`ops/foreignCall.ts:49-50`, `semantics.md` §1).
- **Minimal counterexample:**
  ```ts
  const RetSchema = Schema.Struct({ s: Sets.of(Schema.Number) })
  const op = Operation.define({
    id: 'test.badSet',
    version: 1,
    args: [],
    result: RetSchema,
  })
  const foreign = Operation.implementations(
    'test',
    Operation.implement(op, () => ({ s: new Set([NaN]) })),
  )
  Expr.evalResult(op(), {}, { foreign })
  // Returns: Success({ s: Set(1) { NaN } }) instead of Failure(Refusal('non-finite'))!
  ```
- **Cause:** `packages/metakit/src/ops/foreignCall.ts:23-44` (`firstNonFinite`) recurses into `Option`, `Array`, and plain objects, but skips `value instanceof Set` and `isHeldList(value)`.
- **Recommended fix:** Add `Set` (`for (const item of value)`) and `isHeldList(value)` (`for (const item of value.toArray())`) branches to `firstNonFinite`.

---

### H14. `eq.in` checks `!Array.isArray(haystack)` before screening `needle` for `NaN`/`\u0000`, violating refusal-before-null and left-to-right refusal order

- **Claim:** `semantics.md` §1: *"Ordering and every equality (`eq.is`, `eq.in`, `eq.equals`, `eq.among`, and so `Eq.isNot`) refuse `NaN` in any operand or candidate (`non-finite`), before null decides"* and *"Text holding `\u0000` is refused (`unportable`) by every equality (`eq.is`, `eq.in`, `eq.equals`, `eq.among`) in any operand or candidate ... before null decides"*; argument screening is left-to-right.
- **Minimal counterexample:**
  ```ts
  Node.apply(Eq.inOp, [NaN, null])
  // Returns: Refusal('ill-typed', detail: 'expected an array of candidates, got null')
  // Expected: Refusal('non-finite')

  Node.apply(Eq.inOp, ['a\u0000b', null])
  // Returns: Refusal('ill-typed', detail: 'expected an array of candidates, got null')
  // Expected: Refusal('unportable')
  ```
- **Cause:** `packages/metakit/src/ops/eq.ts:52` runs `if (!Array.isArray(haystack)) return Node.illTyped(...)` before line 53 calls `Node.refusedForEquality('eq.in', [needle, haystack])`.
- **Recommended fix:** Screen `needle` with `Node.refusedForEquality('eq.in', needle)` before checking `!Array.isArray(haystack)`, then screen `haystack` before scanning candidates.

---

### H15. `Ord.order` throws `unsupported schema (Suspend)` on `Key.admit`-admitted unions containing `Schema.suspend`

- **Claim:** `Ord.order` accepts finite numbers, NUL-free text, booleans, and tuples/structs/unions of them (`ops/traits.ts:266`), and agrees with `Key.order` on `Key.admit`-admitted schemas (`Key` Law 7, `docs/design/metakit-identity-DESIGN.md`). (The second expression pass H9 fixed `Suspend` inside unions in `key.ts:182-196`, leaving `ops/traits.ts` unfixed.)
- **Minimal counterexample:**
  ```ts
  const S = Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)])
  Key.admit(S) // Result.Success(S)
  Key.order(S) // works
  Ord.order(S) // throws: Error: [metakit] Ord.order: unsupported schema (Suspend)
  ```
  The same failure occurs for `Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('a')])`.
- **Cause:** `packages/metakit/src/ops/traits.ts:207-268` (`orderKindOf`) does not unwrap `SchemaAST.isSuspend(ast)` (with cycle guard) before dispatching on `ast`.
- **Recommended fix:** Unwrap `SchemaAST.Suspend` (with a `seen` cycle guard) in `orderKindOf`, matching `key.ts:182-196`.

---

## What held (and over how many cases)

| Area / Claim | Probes | Cases | What held |
|---|---:|---:|---|
| Reference evaluator vs `semantics.md` (core scalar, text, numeric, calendar, boolean, null, equality, ordering, `If`, `Match`, `Rows`, `Operation.derived`) | `p02`, `p05`, `p06`, `p09`, `p10`, `p12` | 12,870 | All 51 core operators on well-typed inputs; strict left-to-right refusal propagation; Kleene `bool.and`/`bool.or`; `null.coalesce` returning first non-null past refused fallback; `any`/`every` settling past refused elements; lone-surrogate `wellFormed` equivalence; `eq.among` empty-list and null-list exceptions; `Operation.derived` refusal reasons (`unsafe-integer`, `failed` on `where`); `Arr.sum` all-integer BigInt exactness; `nullBesideUnrefused` over `Schema.Finite`/`Int`/`Boolean`/`Text` |
| `Expr.residualize`, `Expr.specialize`, `Expr.judge` without and with `Abstract.facts` (generated & adversarial search, partial envs, one-point intervals, same-path-twice, multi-source receipts) | `p03`, `p05`, `p06`, `p10`, `p11`, `p12` | 12,684 | Base Schema-valid residualization, specialization, and judgement across 12,588 generated cases + 428 deep edge checks; one-point integer intervals (`Int` in `(0, 2)` -> `1`), non-collapse of float open intervals `(0, 2)` and nullable/optional/union one-point intervals, non-collapse of overflowing/div-by-zero one-point arithmetic; same-path-twice terms (`Eq.is(x,x)`, `Ord.lte(x,x)`, `Num.sub(x,x)`, `Bool.and/or(b, not(b))`) over `Number`/`Finite`/`Int`/`NullOr`/`String`/`Text`; `Match` with NUL/surrogates/null under `Abstract.facts`; receipt recording of all contributing `FactSource` assumptions (single, multi-source, narrowed `If` branch); `listWhole` rejecting sparse arrays |
| `Key`'s twelve laws & `Arr.keyed` / `Keyed` operations | `p04`, `p05`, `p06`, `p10`, `p11` | 2,945 | All 12 `Key` laws (admission, soundness, canonical JSON round-trip & non-canonical rejection, segment encoding/decoding, injectivity, `equals`/`hash`/`order` agreement, `Key.order` on suspended unions, composite structs/tuples/tagged unions/optional keys, `constructor`/`toString`/`valueOf`/`hasOwnProperty` keys, duplicate-key refusal, `Keyed.get` on `__proto__`/`constructor`/`valueOf`, `Key.admit` rejecting `Number`/`Finite`/plain `String`) |
| Held forms (`Sets.of`, `Arr.keyed`, `Option`) & `readHeld` / `readHeldPath` / `canonicalizeSet` | `p01`, `p06`, `p07`, `p08`, `p10`, `p13` | 531 | Scalar `Sets.of` canonicalization independent of module load order (`nodeText.ts` standalone without importing `ops/set.ts`); `readHeldPath` through nested `Option`/`Keyed`/`Set` and `Path.from` on `constructor`/`toString`/`valueOf`/`hasOwnProperty`/`__proto__`; `Rec.make`/`Rec.with` on non-optional `Schema.Option(T)` and single-member `Sets.of` / `Arr.keyed`; `Arr.keyed` index preservation through `Arr.keep`/`Arr.with`/`arr.move`/`patchFold` on populated rows |
| **Total** | **`p01`–`p13`** | **29,030** | **15 Highs found; all remaining 29,015 cases held** |
