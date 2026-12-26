# Reader review: `Sql.toWhere`, `Sql.toValue`, and `Sql.toCheck`

- **Date:** 2026-12-15
- **Commit reviewed:** `b466f4647`
- **Lane:** Lane 3 of `docs/design/metakit-PLAN.md` (`packages/metakit/docs/inventory.md`, "Answering readers")
- **Readers under review:** `Sql.toWhere`, `Sql.toValue`, `Sql.toCheck`, and `Sql.toCheckPartial` (`packages/metakit/src/sql.ts`, `sqlStatements.ts`, `sqlLowering.ts`, `sqlRefusal.ts`, `sqlCheckExact.ts`, `sqlText.ts`, `sqlRender.ts`, `sqlPipeline.ts`, and supporting modules `sqlOperators.ts`, `sqlBuilders.ts`, `sqlPieces.ts`, `sqlOperandKinds.ts`, `sqlRelatedRows.ts`, `sqlElementAt.ts`, `sqlHas.ts`, `sqlIntegerDivision.ts`, `sqlMulScaled.ts`, `sqlPresence.ts`, `sqlShapes.ts`, `passes/shape.ts`, `exprRules.ts`).
- **References:** `Expr.evalResult`, `Schema.is`, and `packages/metakit/docs/semantics.md` (Plan Rules 1, 2, 3, 24).
- **Databases probed:** Postgres (PGlite) and SQLite (`node:sqlite`).
- **Verdict:** **4 High, 0 Medium, 0 Low.**

---

## Findings

### H1. `Arr.at` bypasses `NaN` (Postgres) and NUL (SQLite) refusal screening in `Sql.toWhere`, `Sql.toValue`, and `Sql.toCheck`

- **Severity:** High (wrong rows included in `WHERE`, concrete values returned instead of `NULL`/refusal in `toValue`, and invalid rows admitted by `toCheck`).
- **Location:**
  - `packages/metakit/src/passes/shape.ts:315-361` (`mayHoldNul`, `mayBeNaN`)
  - Consumed by `packages/metakit/src/sqlBuilders.ts:144-166` (`operandScreens`, `guardOperands`), `packages/metakit/src/sqlOperators.ts:187-205, 234-278, 358-398` (`eq.among`, `str.*`, `ord.*`, `eq.equals`), and `packages/metakit/src/sqlRefusal.ts:356-368`.
- **Cause:**
  `atOp` (`arr.at`) declares `returns: 'operand'` (`packages/metakit/src/ops/arrAt.ts:40`). In `passes/shape.ts`, both `mayHoldNul` (`:319-322`) and `mayBeNaN` (`:343-346`) handle core calls with `op.returns === 'operand'` via `args.some(mayHoldNul)` / `args.some(mayBeNaN)`. For `Arr.at(row.nums, 0)` where `row.nums` is `Schema.Array(Schema.Number)`, `mayBeNaN(row.nums)` calls `astMayBeNaN(Array(Number))`, which only matches scalar ASTs (`isNumber`, `isLiteral`, `isEnum`) and returns `false` for `SchemaAST.isArrays`. Likewise `astMayHoldNul(Array(String))` returns `false`.
  By contrast, `Arr.at` on a `Schema.Tuple` builds a `Path` node carrying the element's scalar AST, so tuple indexing *is* screened while array indexing is not.
- **Concrete minimal inputs (reproduced on PGlite and `node:sqlite`):**
  1. **Postgres `toWhere` / `toValue` (`NaN`):**
     ```ts
     const Row = Schema.Struct({ nums: Schema.Array(Schema.Number) })
     const p = Path.from(Schema.Struct({ row: Row })).row
     // Row in DB: { id: 1, nums: ARRAY['NaN'::float8] }, { id: 3, nums: ARRAY[5.0::float8] }
     ```
     - `Ord.gt(Arr.at(p.nums, 0), 0)` lowers to `(("nums")[1] > $1::bigint)`.
       - `Sql.toWhere` on PGlite returns ids `[1, 3]` vs `Expr.evalResult` `[3]` (row `1` with `[NaN]` is **included** where `evalResult` returns `Refusal(non-finite)`).
       - `Sql.toValue` on PGlite returns `true` for row `1` vs `Refusal(non-finite)`.
     - `Eq.equals(Arr.at(p.nums, 0), Arr.at(p.nums, 0))` lowers to `(("nums")[1] = ("nums")[1])`.
       - `Sql.toWhere` on PGlite includes `[NaN]`; `Sql.toValue` returns `true` vs `Refusal(non-finite)`.
     - `Eq.among(Arr.at(p.nums, 0), [1, 2])` lowers to `(("nums")[1] IN ($1::bigint, $2::bigint))`.
       - `Sql.toValue` on PGlite returns `false` for `[NaN]` vs `Refusal(non-finite)`.
  2. **Postgres `toCheck` (`NaN`):**
     ```ts
     const S = Row.pipe(Expr.refine(p => Ord.gt(Arr.at(p.nums, 0), 0)))
     ```
     - `Sql.toCheck(S, { dialect: 'postgres' })` emits `CHECK (((("nums")[1] > 0)) IS TRUE)`.
     - PGlite **stores** `ARRAY['NaN'::float8]` while `Schema.is(S)({ nums: [NaN] })` is **`false`**.
  3. **SQLite `toWhere` / `toCheck` (`\u0000` NUL):**
     ```ts
     const Row = Schema.Struct({ strs: Schema.Array(Schema.String) })
     const p = Path.from(Schema.Struct({ row: Row })).row
     // Row in DB: { id: 1, strs: '["a\\u0000b"]' }, { id: 2, strs: '["a"]' }
     ```
     - `Str.startsWith(Arr.at(p.strs, 0), 'a')` lowers to `(substr(json_extract("strs", '$[0]'), 1, length(?)) COLLATE BINARY = ?)` (no `instr(..., char(0)) > 0` guard).
       - `Sql.toWhere` on `node:sqlite` returns ids `[1, 2]` vs `Expr.evalResult` `[2]` (`['a\u0000b']` is **included** where `evalResult` returns `Refusal(unportable)`).
     - `Eq.equals(Arr.at(p.strs, 0), Arr.at(p.strs, 0))` likewise includes `['a\u0000b']`.
     - `Sql.toCheck(Row.pipe(Expr.refine(p => Str.startsWith(Arr.at(p.strs, 0), 'a'))), { dialect: 'sqlite' })` **stores** `'["a\u0000b"]'` while `Schema.is` is **`false`**.
- **Recommended fix:**
  In `packages/metakit/src/passes/shape.ts`, handle `!Node.isForeign(op) && op.id === 'arr.at'` explicitly in both `mayHoldNul` and `mayBeNaN`:
  - If `args[0]` is a literal array, check its element(s) for NUL / non-finite.
  - Otherwise call `elementAstsAt(args[0], args[1])` (`passes/shapeKind.ts:238`): return `true` when `Option.isNone(asts)`, else `asts.value.some(astMayHoldNul)` / `asts.value.some(astMayBeNaN)`.

---

### H2. `rows.reduce` lowers without gating on `rewritePolicy` (Rule 24 violation)

- **Severity:** High (unverified/false `commutative`/`associative`/`identity` claims are trusted when no `rewritePolicy` is supplied, producing wrong SQL answers instead of `LowerUnsupportedError`).
- **Location:**
  - `packages/metakit/src/sqlLowering.ts:602-615` (`lowerRows`)
  - `packages/metakit/src/sqlPipeline.ts:173-174` (`lowerExprPass` only passes `total`, not a general claim gate)
  - Contrast with `packages/metakit/src/ops/rewritePolicy.ts:27-35` ("what reorders or inverts a `reduce` fold ... Absent (`undefined`): applies no claim").
- **Cause:**
  SQL subqueries do not preserve row order, so lowering `rows.reduce` to a SQL aggregate relies on the operation's `commutative`, `associative`, and two-sided `identity` claims. `lowerRows` reads `related.op.claims` directly (`claims?.commutative !== true || claims.associative !== true || claims.identity === undefined || claims.identity.side !== 'both'`) without calling `RewritePolicy.applies`.
- **Concrete minimal input (reproduced on `node:sqlite` and PGlite):**
  ```ts
  const fakeOp = Op.define({
    id: 'test.fakeReduce',
    version: 1,
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  // Implementation: (a, b) => a - b; SQL aggregate: SUM(v)
  // Related rows: [1, 2]
  Sql.toValue(Relation.reduce(p, itemsRel, fakeOp, each => each.v), {
    dialect: 'sqlite', // same on 'postgres'
    table: 'parents',
    relations: [[itemsRel, { table: 'items', foreignKey: 'parent_id', key: 'id' }]],
    foreign: fakeSql,
    // NO rewritePolicy passed
  })
  ```
  - `Sql.toValue` **succeeds** instead of returning `Failure(LowerUnsupportedError)`.
  - SQLite evaluates to **`3`**, while `Expr.evalResult` evaluates to **`-3`** (`(0 - 1) - 2`).
- **Recommended fix:**
  Pass a general claim predicate `claim?: (op: Node.ForeignOp, kind: ForeignClaimKind) => boolean` (backed by `RewritePolicy.applies(options?.rewritePolicy, op, kind, options?.implementations)`) into `LoweringOptions` / `LoweringContext` (replacing or generalizing `total`), and gate `sqlLowering.ts:602-615` on `claim(op, 'commutative') && claim(op, 'associative') && claim(op, 'identity')`.

---

### H3. `rows.reduce` skips per-row `NaN`/`±Infinity` (Postgres) and NUL (SQLite) refusal checks

- **Severity:** High (returns a concrete non-null value in SQL where `Expr.evalResult` refuses).
- **Location:**
  - `packages/metakit/src/sqlLowering.ts:651-661` (`lowerRows`, `valueCheck`)
  - `packages/metakit/src/sqlRelatedRows.ts:130-131` (`numericFold`)
- **Cause:**
  `lowerRows` passes `numeric = numericFold(rows.fold.id) || (related.fold === 'countDistinct' && ...)` and `checkNul = related.fold === 'countDistinct' && ...` to `eachRefusal`. Because `numericFold` only covers `'sum' | 'min' | 'max'`, `rows.reduce` passes `numeric = false` and `checkNul = false`. `screenForeignResult` (`sqlLowering.ts:723`) only screens the aggregate's *final output*, so an aggregate whose output drops or ignores a bad input element (such as `MIN`) returns a concrete value where `reduceFold` (`ops/folds.ts:347-353`) calls `applyForeign` per element and refuses as soon as any intermediate result is non-finite or contains NUL.
- **Concrete minimal inputs (reproduced on PGlite and `node:sqlite`):**
  1. **Postgres (`NaN`):**
     - `minNumOp`: `(Schema.Number, Schema.Number) -> Schema.Number`, implementation `(a, b) => (Number.isNaN(a) || Number.isNaN(b) ? NaN : Math.min(a, b))`, SQL aggregate `MIN(v)`, identity `999`.
     - Related rows: `[{ v: NaN }, { v: 5 }]`.
     - `Sql.toValue` on PGlite returns **`5`** (`MIN('NaN'::float8, 5.0) = 5` in Postgres), while `Expr.evalResult` returns **`Refusal(non-finite)`**.
  2. **SQLite (`\u0000` NUL):**
     - `minStrOp`: `(Schema.String, Schema.String) -> Schema.String`, implementation `(a, b) => (a < b ? a : b)`, SQL aggregate `MIN(v COLLATE BINARY)`, identity `'zzz'`.
     - Related rows: `[{ s: 'a\u0000b' }, { s: '0' }]`.
     - `Sql.toValue` on `node:sqlite` returns **`"0"`**, while `Expr.evalResult` returns **`Refusal(unportable)`**.
- **Recommended fix:**
  In `packages/metakit/src/sqlLowering.ts:655-660`, include `related.fold === 'reduce'` in the `numeric` (`valKind === 'number' || valKind === 'unknown'`) and `checkNul` (`valKind === 'text' || valKind === 'unknown'`) flags passed to `bodyCheck`, so `anyBodyRefusal` screens non-finite numbers and SQLite NUL strings across all passing related rows (yielding `NULL` on refusal) — or require `rows.value` to be proven finite / NUL-free when lowering `rows.reduce`.

---

### H4. `Sql.toCheck` silently drops all element checks inside `Schema.Array`, `Schema.Tuple`, and `Sets.of`

- **Severity:** High (`Sql.toCheck` returns `Success("CHECK (TRUE)")` with empty `omitted`, admitting rows that `Schema.is` refuses, in violation of `Sql.toCheck`'s documented exactness contract).
- **Location:**
  - `packages/metakit/src/exprRules.ts:311-366` (`collectAstRefinements`)
  - Called by `packages/metakit/src/sqlStatements.ts:93` (`lowerCheckPartial`) and `exactCheck` (`sqlStatements.ts:165-183`).
- **Cause:**
  `collectAstRefinements` recurses into `SchemaAST.isObjects`, `SchemaAST.isUnion`, and `Path.optionInner`, and collects checks attached directly to the container (`ast.checks`), but never inspects element Schemas of `SchemaAST.isArrays` (`Schema.Array`, `Schema.Tuple`) or `Sets.of` (`Path.setListOf` / `Schema.ReadonlySet`). While `literalRules` (`sqlCheckExact.ts:476-477`) explicitly checks `containsLiteral` inside `SchemaAST.isArrays` and records an `omitted` entry, `Expr.rulesOfExact` produces `{ rules: [], unread: [] }` for any collection field whose elements carry checks (`Schema.Int`, `Schema.isGreaterThan`, `Schema.isPattern`, `Expr.refine`, etc.). `Sql.toCheck` therefore succeeds with `CHECK (TRUE)` and `Sql.toCheckPartial` reports `omitted: []`.
- **Concrete minimal inputs (verified on both Postgres and SQLite):**
  - `Schema.Struct({ a: Schema.Array(Schema.Number.check(Schema.isGreaterThan(0))) })`: `Schema.is` refuses `{ a: [-5] }`, `Sql.toCheck` returns `Success("CHECK (TRUE)")`.
  - `Schema.Struct({ t: Schema.Tuple([Schema.Int, Schema.Number.check(Schema.isGreaterThan(0))]) })`: `Schema.is` refuses `{ t: [1.5, -5] }`, `Sql.toCheck` returns `Success("CHECK (TRUE)")`.
  - `Schema.Struct({ s: Sets.of(Schema.Int) })` and `Schema.Struct({ s: Sets.of(Schema.Number.check(Schema.isGreaterThan(0))) })`: `Schema.is` refuses `{ s: new Set([1.5]) }` / `{ s: new Set([-5]) }`, `Sql.toCheck` returns `Success("CHECK (TRUE)")`.
  - `Schema.Struct({ a: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z]+$/))) })`: `Schema.is` refuses `{ a: ['123'] }`, `Sql.toCheck` returns `Success("CHECK (TRUE)")`.
- **Recommended fix:**
  In `packages/metakit/src/exprRules.ts:collectAstRefinements`, handle `SchemaAST.isArrays(ast)` and `Path.setListOf(ast)` (unwrapping `ReadonlySet` declarations): run `collectAstRefinements` on each element/rest AST, and whenever any element yields non-empty `rules` or `unread`, push an `UnreadCheck` at `at` (e.g. `element checks inside a list, tuple, or set`) so `Sql.toCheck` fails with `LowerUnsupportedError` and `Sql.toCheckPartial` lists it in `omitted`.

---

## Areas verified with zero divergences

The following were probed against `Expr.evalResult` and `Schema.is` on both PGlite and `node:sqlite` with exact agreement (or clean `LowerUnsupportedError` refusals):

- **Numeric edge cases:** `NaN`, `±Infinity`, `-0` normalization (`toValue` on Postgres including `Arr.at` on `-0.0` and `Relation.min`/`max`/`the`), `±(2^53 - 1)` overflow clamping, `INT32_MIN` (`-2147483648`) on Postgres `INT4` columns across `neg`, `add`, `sub`, `mul`, `rem`, and `div` (all 5 rounding modes), and Postgres `num.mul` subnormal underflow (`5e-324 * 0.5`, `2^-537 * 2^-538`, `2^-537 * (2^-538 + 2^-590)`).
- **Boolean / null / refusal semantics:** Kleene `Bool.and`/`Bool.or` with refusing operands, `Bool.not(Opt.isNone(refusing))`, `Eq.in` / `Eq.among` with empty and `[null]` candidate lists, `Expr.when` with null/refusing condition and refusing untaken branch, `Expr.match` with empty cases + `otherwise`, unmatched values, `null`, NUL text, and inside `Opt.isNone` / `Opt.getOrElse`.
- **Text / collation / Unicode:** `Str.len` (code-point length on astral emoji `'😀a'`), `startsWith` / `endsWith` / `contains` with `%`, `_`, `\`, `'`, `Str.lt` on SQLite `COLLATE NOCASE` columns, NUL screening on direct `Path` operands, and `Arr.at` on `Schema.Tuple` (both Postgres `NaN` and SQLite NUL).
- **`Time` / `CalendarDay`:** `Time.startOfMonth`, `Time.addMonths`, and `Time.overlaps` at calendar endpoints (`0001-01-01`, `9999-12-31`, out-of-range days, leap-day clamping, `±MAX_SAFE_INTEGER` and `INT32_MIN` month offsets, `null`, and inside `Opt.isNone` / `Opt.getOrElse`).
- **Correlated subqueries & sets:** `Relation.any`, `every`, `count`, `countDistinct` (with `-0`/`0`, `NaN`, NUL, `COLLATE NOCASE`), `sum`, `min`, `max`, `the` (0, 1, 2 rows, and inside `Opt.isNone` / `Opt.getOrElse`), 2-level nested `Relation.any` (and `Relation.sum` safely refusing nested refusing `sum`), and `Sets.has` on `Sets.of(Schema.String)` (NUL) and `Sets.of(Schema.Number)` (`NaN`, `-0`).
- **`For`, `Rec`, `ReaderOptions`:** `For.sum` over nullable tuples, `Rec.get(Rec.make(...))` safely refusing rather than dropping an unused refusing field, and foreign `total` claims properly gated by `rewritePolicy` in absorbing positions (`Opt.isNone(op(x))`).
- **`Sql.toCheck`:** `Schema.Int` and `Schema.Finite` on Postgres `DOUBLE PRECISION` across `NaN`, `±Infinity`, `±2^53`, `±(2^53 - 1)`, `INT32_MIN`, `0.5`, `-0`; `Schema.Number` with `isBetween` and `isLessThan` on Postgres `NaN`; `Option`, `optionalKey`, `NullOr` over `Int` and `Literals`; `Int.isMultipleOf(2)` vs `Number.isMultipleOf(2)` (refused); `Text.schema` on SQLite (`instr(t, char(0)) = 0`); `isTrimmed` (refused); `Schema.Union` of literals and checked primitives (refused); inlined `Num.div(a, 0, { onZero: 'null' })` in `CHECK` on Postgres.
