# Answering-Reader Soundness Review: `@doeixd/metakit/aggregates/sql` and `@doeixd/metakit/graph/readiness`

**Date:** 2026-12-15
**Scope:** Independent soundness review (Rule 20 / Row 79) of:
1. `@doeixd/metakit/aggregates/sql` (`packages/metakit/src/aggregatesSql.ts`, `aggregates.ts`, `aggregatesMake.ts`, `aggregatesRun.ts`)
2. `@doeixd/metakit/graph/readiness` (`packages/metakit/src/graph/readiness.ts`)

Every finding below was empirically reproduced against PGlite, `node:sqlite`, `Expr.evalResult`, `Rows.evaluate`, and `Sql.toWhere` (no `src/` or `test/` files were modified).

---

## Summary of Findings

| # | Target | Severity | Summary |
|---|---|---|---|
| 1 | `aggregatesRun.ts` (`@doeixd/metakit/aggregates`) | **High** | `exactTotal` / `contributionOf` (`apply`, `insertDelta`, `deleteDelta`, `updateDelta`, `replaceTotal`) accept unsafe integers (`±2^53`) and non-finite values (`NaN`, `±Infinity`) where `Rows.evaluate` / `ops/folds.ts` refuses them |
| 2 | `aggregatesSql.ts` | **Medium** | SQLite post-render parameter duplication (up to 12× for `Sum`, 3× for `Every`/`Any`) bypasses `PARAMETER_LIMIT.sqlite` (`32_766`), returning `Result.succeed` for SQL that fails at prepare time |
| 3 | `aggregatesSql.ts` | **Low** | `Rows.count` on Postgres casts to `::INTEGER` (`int4`, max `2^31 - 1`) instead of `::DOUBLE PRECISION` (safe integer range `2^53 - 1`) |
| 4 | `graph/readiness.ts` | **High** | `checkStructural` ignores `Each.depth` in nested `Rows`, causing both false `ready: true` (when `Sql.toWhere` refuses) and false `unsupported` (when `Sql.toWhere` succeeds) |
| 5 | `graph/readiness.ts` | **High** | `isBoundInPartial` treats wildcard `'*'` segments on a whole `HeldList` as bound (`!ARRAY_INDEX.test('*')`), misclassifying missing element fields as permanently `unsupported` |
| 6 | `graph/readiness.ts` | **High** | `isWholePartial` disagrees with `ops/partial.ts` `isWhole` on `Redacted`, `Map`, `Schema.Class`, and whole plain structs — misclassifying `missing` vs `unsupported` in both directions |
| 7 | `graph/readiness.ts` | **Medium** | `partialEnv` containing a `symbol` throws an uncaught error during `Front.run` instead of returning `unsupported` (unlike `Sql.toWhere`'s `holdsSymbol` guard) |
| 8 | `graph/readiness.ts` | **Medium** | `checkStructural` omits `Rows` `reduce` structural checks (missing `value` / `op.claims.identity` and identity parameter count), and accepts `Foreign` / `Rows` without renderer config (documented, but diverges from bare `Sql.toWhere`) |

---

## Part 1: `@doeixd/metakit/aggregates/sql` and `@doeixd/metakit/aggregates`

### Finding 1 [High]: Incremental delta/total operations in `aggregatesRun.ts` disagree with `Rows.evaluate` (`ops/folds.ts`) on unsafe integers and non-finite contributions

- **Location:** `packages/metakit/src/aggregatesRun.ts` lines 129–150 (`exactTotal`), lines 153–158 (`contributionOf`), lines 165–223 (`apply`, `insertDelta`, `deleteDelta`, `updateDelta`, `replaceTotal`).
- **Reference:** `packages/metakit/src/ops/folds.ts` lines 143–149 (`numberOf`) and lines 190–229 (`total`).
- **Cause:**
  1. `exactTotal` branches on `if (values.every(Number.isSafeInteger))`. When any input is an unsafe integer (e.g. `2 ** 53`) or a fraction whose sum crosses into an unsafe integer (`0.5 + Number.MAX_SAFE_INTEGER === 2 ** 53`), it falls into the floating-point `values.reduce((acc, value) => acc + value, 0)` branch and only checks `!Number.isFinite(total)`. Unlike `ops/folds.ts` lines 191 (`Math.abs(value) > Number.MAX_SAFE_INTEGER`) and 219 (`Number.isInteger(sum) && !Number.isSafeInteger(sum)`), it never refuses `unsafe-integer`.
  2. `contributionOf` returns `evalNode(...)` directly without checking `Number.isFinite(value)` or `Math.abs(value) <= Number.MAX_SAFE_INTEGER`, so `insertDelta` and `deleteDelta` return `NaN`, `±Infinity`, or `±2^53` without throwing a `Refusal`.
- **Counterexamples (reproduced):**
  ```ts
  const Row = Schema.Struct({ a: Schema.NullOr(Schema.Int) })
  const sumA = Rows.sum(Row, r => r.a)

  Rows.evaluate(sumA, [{ a: 2 ** 53 }])                  // throws Refusal('unsafe-integer')
  Rows.apply(sumA, 0, 2 ** 53)                           // returns 9007199254740992 (WRONG)
  Rows.apply(sumA, 0.5, Number.MAX_SAFE_INTEGER)         // returns 9007199254740992 (WRONG; evaluate throws unsafe-integer)
  Rows.insertDelta(sumA, { a: 2 ** 53 })                 // returns 9007199254740992 (WRONG)
  Rows.deleteDelta(sumA, { a: 2 ** 53 })                 // returns -9007199254740992 (WRONG)
  Rows.updateDelta(sumA, { a: 0 }, { a: 2 ** 53 })       // returns 9007199254740992 (WRONG)
  Rows.replaceTotal(sumA, 0, { a: 0 }, { a: 2 ** 53 })   // returns 9007199254740992 (WRONG)
  Rows.insertDelta(sumA, { a: Number.NaN })              // returns NaN (WRONG; evaluate throws non-finite)
  ```

### Finding 2 [Medium]: SQLite post-render parameter duplication bypasses `PARAMETER_LIMIT`

- **Location:** `packages/metakit/src/aggregatesSql.ts` lines 147, 152, 157, 214–224.
- **Cause:** `renderer` checks `params.length > PARAMETER_LIMIT.sqlite` (`32_766`) while rendering `lowered.success` once and `refusal` once. Afterwards, `aggregatesSql.ts` duplicates SQLite `?` parameters without re-checking the limit:
  - `Sum` duplicates `params` 7× in `value.params` and 5× in `outside.params` (12× combined when selecting both `value` and `refused`, as required by `AggregateSql`'s contract).
  - `Every` / `Any` with a refusal check duplicate `r.params` 2× and `x.success.params` 3× across `value` and `refused`.
- **Impact:** A SQLite `Sum` expression with 2,731–32,766 bound parameters succeeds in `RowsSql.toSql` (`Result.succeed`) but fails at SQLite execution time with `SQLITE_ERROR: too many SQL variables` instead of returning `LowerUnsupportedError`.

### Finding 3 [Low]: `Rows.count` on Postgres casts to `::INTEGER` (`int4`)

- **Location:** `packages/metakit/src/aggregatesSql.ts` lines 174–177 and line 234.
- **Cause:** `COUNT(*)::INTEGER` and `COALESCE(SUM(CASE WHEN ... THEN 1 ELSE 0 END), 0)::INTEGER` cast to 32-bit `int4` (max `2,147,483,647`), whereas `Rows.sum` casts to `::DOUBLE PRECISION` (exact up to `±(2^53 - 1)`) and `Rows.evaluate` counts safely up to `2^53 - 1`. On tables with `>= 2^31` rows, Postgres raises `integer out of range`.

### Verified Sound in `aggregatesSql.ts`

The following areas were explicitly probed on both PGlite and `node:sqlite` and agreed with `Rows.evaluate` / `Expr.evalResult`:
- Empty row sets and all-NULL groups for all six aggregates (`Sum`, `Count`, `Min`, `Max`, `Every`, `Any`).
- Literal-only bodies (`min(() => 5)`, `min(() => null)`, `sum(() => 1)`, `sum(() => null)`, `count/every/any` over `true`/`null`).
- `Every` / `Any` settling semantics with parameters and refusing rows (including settling past a refusal, null-as-failing in `Every`, and `Bool.and(false, f > 0)` with `f = NaN` on Postgres).
- `Sum` with `Num.add` refusal and total overflow past `±(2^53 - 1)`, `Num.mulScaled`, `Str.len` (including NUL refusal on SQLite), `Arr.count`, `Expr.when`, and Postgres `float8` columns holding `NaN` / `+Infinity` / `-Infinity`.
- `Min` / `Max` with `Num.mul(1e200, 1e200)` overflow, `Num.mul(1e-300, 1e-300)` Postgres underflow-to-0, `Num.neg` over `Schema.Number`, and `-0.0` normalization on both dialects.

---

## Part 2: `@doeixd/metakit/graph/readiness`

### Finding 4 [High]: `checkStructural` ignores `Each.depth` in nested `Rows`, causing both false `ready: true` and false `unsupported`

- **Location:** `packages/metakit/src/graph/readiness.ts` lines 83–87, 109–133 (`walk`, `Each`, `Rows`).
- **Reference:** `packages/metakit/src/sqlText.ts` lines 159–164 and 225–231 (`aliasStack[aliasStack.length - 1 - depth]`).
- **Cause:** `checkStructural` passes a single `related` `columnNames` tracker into `walk` instead of maintaining a stack indexed by `Each.depth`. Inside a nested `Rows` subquery, an `Each` piece referring to an outer relation (`depth >= 1`) is checked against the *innermost* relation's `columnNames` map instead of its own relation's map.
- **Counterexamples (reproduced):**
  1. **False `ready: true` (unsound acceptance):** `Parent` has colliding columns `a_b: Int` and `a: { b: Int }`.
     ```ts
     const expr = Expr.in({ row: Root }, ({ row }) =>
       Rel.any(row, parents, p =>
         Bool.and(Ord.gt(p.a_b, 0), Rel.any(p, children, c => Eq.equals(p.a.b, c.c))),
       ),
     )
     queryReadiness(expr, {})
     // -> { ready: true }  (WRONG)
     Sql.toWhere(expr, { table: 'roots', relations: [[parents, ...], [children, ...]] })
     // -> Failure: paths "a_b" and "a.b" both name the column "a_b"
     ```
  2. **False `unsupported` (spurious rejection):** `Parent2` has `a: { b: Int }` and `Child2` has `a_b: Int` (distinct tables, no collision).
     ```ts
     const expr2 = Expr.in({ row: Root }, ({ row }) =>
       Rel.any(row, parents2, p => Rel.any(p, children2, c => Eq.equals(p.a.b, c.a_b))),
     )
     queryReadiness(expr2, {})
     // -> { ready: false, unsupported: Some('paths "a.b" and "a_b" both name the column "a_b"') }  (WRONG)
     Sql.toWhere(expr2, { table: 'roots', relations: [[parents2, ...], [children2, ...]] })
     // -> Success
     ```

### Finding 5 [High]: `isBoundInPartial` treats wildcard `'*'` segments on a whole `HeldList` as bound, misclassifying missing element fields as `unsupported`

- **Location:** `packages/metakit/src/graph/readiness.ts` lines 53–60 (`isBoundInPartial`).
- **Cause:** When `params.items` is a whole `Keyed` list (`HeldList`) containing a partial element (e.g. missing field `active`), `Expr.residualize` cannot fold `Arr.any(params.items, ...)` and leaves the `Rows` node in `residual`. `Expr.reads(residual)` emits `['params', 'items', '*', 'active']`. In `isBoundInPartial`, line 55 executes `if (!ARRAY_INDEX.test(segment)) return true` on `segment === '*'`, treating the wildcard read as bound. `missing` becomes `[]`, and `queryReadiness` falls through to `lowerPredicate`, reporting `unsupported` instead of `missing`.
- **Counterexample (reproduced):**
  ```ts
  const Item = Schema.Struct({ id: Schema.String, active: Schema.Boolean })
  const Items = Arr.keyed(Item, i => i.id)
  const expr = Expr.in(
    { row: Schema.Struct({ id: Schema.String }), params: Schema.Struct({ items: Items }) },
    ({ row, params }) => Arr.any(params.items, item => Bool.and(Eq.equals(item.id, row.id), item.active)),
  )
  const held = Keyed.make(Items, [{ id: '1' } as any]) // partial element missing `active`

  queryReadiness(expr, { params: { items: held } })
  // -> {
  //      ready: false,
  //      missing: Option.some([]),
  //      unsupported: Option.some('[sql/metakit.sql.lower@1] rows.any over a list: a list held in a column is not lowered to SQL'),
  //      residual: 'any(params.items where (eq.equals(element.id, row.id) && element.active))'
  //    }
  // Expected: missing: Option.some([['params', 'items', '*', 'active']]), unsupported: Option.none()
  // (Once `active` is supplied, the query unrolls and IS ready for SQL.)
  ```

### Finding 6 [High]: `isWholePartial` disagrees with `ops/partial.ts` `isWhole` on `Redacted`, `Map`, `Schema.Class`, and whole plain structs

- **Location:** `packages/metakit/src/graph/readiness.ts` lines 21–46 (`isWholePartial`) vs `packages/metakit/src/ops/partial.ts` lines 193–243 (`isWhole`, `classInstanceWhole`).
- **Cause:** `isWholePartial` operates without a Schema AST and ends with `return !isPlainObject(value)`. This disagrees with `ops/partial.ts` in both directions:
  1. **Returns `true` where `ops/partial.ts` returns `false`:** `Redacted` wrapping a partial struct, `Map` containing a partial struct key/value, and `Schema.Class` instances with missing fields all satisfy `!isPlainObject(value) === true`. `Expr.residualize` leaves the parameter path unsubstituted, `isBoundInPartial` filters it out of `missing`, and `queryReadiness` reports `missing: []` + `unsupported: 'unbound path "params.…" outside row prefix "row"'` instead of reporting the missing parameter.
  2. **Returns `false` where a whole plain struct was supplied:** When an `Opaque` with declared `reads: [params.filter]` sits inside an `If`/`Match`/`Rows` branch (`inBranch = true`), `ops/residualize.ts` line 426 intentionally skips evaluating it. If `params.filter` is a complete plain struct `{ min: 1, max: 10 }`, `isWholePartial` returns `false`, so `queryReadiness` reports `missing: [['params', 'filter']]` and `unsupported: None` even though `params.filter` is already completely bound.
- **Counterexamples (reproduced):**
  - **Redacted partial:** `params: { secret: Redacted.make({ a: 1 }) }` for `Schema.Redacted(Schema.Struct({ a: Int, b: Int }))` on `Opt.isNone(params.secret)` → `missing: Some([])`, `unsupported: Some('unbound path "params.secret" outside row prefix "row"')`.
  - **Map partial:** `params: { m: new Map([['k', { a: 1 }]]) }` for `Schema.ReadonlyMap(Schema.String, Schema.Struct({ a: Int, b: Int }))` on `Opt.isNone(params.m)` → `missing: Some([])`, `unsupported: Some('unbound path "params.m" outside row prefix "row"')`.
  - **Class partial:** `Object.assign(Object.create(MyParam.prototype), { a: 1 })` for `class MyParam extends Schema.Class('MyParam')({ a: Int, b: Int }) {}` on `Opt.isNone(params.p)` → `missing: Some([])`, `unsupported: Some('unbound path "params.p" outside row prefix "row"')`.
  - **Whole struct in branch `Opaque`:** `Expr.when(Ord.gt(row.x, 0), { then: Expr.opaque({ name: 'f', reads: [params.filter] }, ...), else: false })` with `params: { filter: { min: 1, max: 10 } }` → `missing: Some([['params', 'filter']])`, `unsupported: None`.

### Finding 7 [Medium]: `partialEnv` holding a `symbol` throws an uncaught error instead of returning `unsupported`

- **Location:** `packages/metakit/src/graph/readiness.ts` lines 173, 189 vs `packages/metakit/src/sqlPipeline.ts` lines 138–156 (`specializeExprPass`).
- **Cause:** `Sql.toWhere` guards against symbols in `env` via `holdsSymbol` before specializing and returns `Result.fail(LowerUnsupportedError)`. `queryReadiness` calls `Expr.residualize(expr, partialEnv)` directly, placing the symbol into `Lit({ value: Symbol(...) })`; `lowerPredicate` then runs `Front.run`, which calls `Node.key` and throws synchronously.
- **Counterexample (reproduced):**
  ```ts
  const expr = Expr.in(
    { row: Schema.Struct({ x: Schema.Int }), params: Schema.Struct({ v: Schema.Unknown }) },
    ({ row, params }) => Eq.equals(row.x, params.v),
  )
  queryReadiness(expr, { params: { v: Symbol('s') } })
  // throws Error: [metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key
  ```

### Finding 8 [Medium]: `checkStructural` omits `Rows` `reduce` structural invariants (and diverges from bare `Sql.toWhere` on `Foreign`/`Rows`)

- **Location:** `packages/metakit/src/graph/readiness.ts` lines 92–134 vs `packages/metakit/src/sqlText.ts` lines 151–158, 182–186, 240–265.
- **Cause:**
  1. In `Rows` handling, `checkStructural` does not check `piece.fold === 'reduce'` for missing `piece.value` or missing `piece.op?.claims?.identity` (both unconditionally rejected by `sqlText.ts` lines 244–250 regardless of renderer configuration), nor does it count the bound `identity.value` parameter against `POSTGRES_PARAMETER_LIMIT`.
  2. By design (noted in the JSDoc, lines 157–159), `checkStructural` accepts `Foreign` calls and `Rows` pieces without checking `foreign` lowerings or `table`/`relations` mappings. As a result, `queryReadiness(myOp(row.x), {})` returns `{ ready: true }` while `Sql.toWhere(residual)` fails with `no postgres lowering of "test.flag@1"`. Callers must pass `prepare` to keep `queryReadiness` aligned with `Sql.toWhere` whenever foreign operations or relations are used.

### Verified Sound in `graph/readiness.ts`

- Prototype keys (`__proto__`, `constructor`, `toString`) are guarded by `Object.hasOwn` in both `isBoundInPartial` and `ops/partial.ts` `lookupPartial` (reproduced: missing `toString` is reported in `missing`, not falsely treated as bound).
- `undefined` values in `partialEnv` are treated as unbound in both `isBoundInPartial` and `lookupPartial`.
- `null` and `Option.none()` at intermediate path segments are treated as bound (`null` propagation) consistently with `lookupPartial`.
