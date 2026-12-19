# Reader Review: `RowsSql.toSql` (`@doeixd/metakit/aggregates/sql`)

- **Date:** 2026-12-14
- **HEAD commit:** `0a6b40cfb`
- **Reader reviewed:** `RowsSql.toSql` (`packages/metakit/src/aggregatesSql.ts`)
- **Reference:** `Rows.evaluate` (`packages/metakit/src/aggregatesRun.ts`) and kernel `Rows` folds (`packages/metakit/src/ops/folds.ts`, `packages/metakit/src/ops/rows.ts`)
- **Reviewer:** Gemini 4 Neon (independent cross-family reader review, plan rule 20, rule 24, row 79)

---

## Summary Verdict

**Verdict: FAIL (2 High, 1 Medium, 2 Low findings across 6,812 executed cases on Postgres/PGlite and SQLite/`node:sqlite`).**

| Severity | Count | Summary |
|---|---|---|
| **High** | 2 | (H1) Postgres `MIN`/`MAX` does not normalize `-0.0` to `0`; (H2) `RowsSql.toSql` omits operand domain checks (`boolean` for `Count`/`Every`/`Any`, `number` for `Min`/`Max`), causing silent wrong answers on SQLite and SQL runtime errors on Postgres |
| **Medium** | 1 | (M1) SQLite `Rows.sum` throws `Error: integer overflow` on 2+ `±Infinity` rows instead of refusing cleanly as documented |
| **Low** | 2 | (L1) Postgres `Count` casts to 32-bit `::INTEGER` instead of `DOUBLE PRECISION`/`BIGINT`; (L2) `options.front` is re-run through `Front.standard` inside `lowerNode`/`lowerRefusal` |

---

## Detailed Findings

### H1 (High): Postgres `Rows.min` and `Rows.max` return `-0` instead of `0` on `-0.0`

- **Location:** [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L162-L165)
- **Root cause:** `extremum` emits `${fold}(${x})::DOUBLE PRECISION` on Postgres without clearing negative zero (`+ 0`), unlike `normalizeNegativeZero` in [sqlBuilders.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/sqlBuilders.ts#L54-L84). Postgres `DOUBLE PRECISION` preserves `-0.0`, whereas the kernel reference (`extreme` in [ops/folds.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/ops/folds.ts#L230-L240)) normalizes `best === 0 ? 0 : best`.
- **Repro input:**
  - Schema: `Schema.Struct({ id: Schema.String, f: Schema.NullOr(Schema.Number) })`
  - Table row (Postgres): `INSERT INTO "rows" ("id", "f") VALUES ('1', '-0.0'::double precision)`
  - Aggregate: `Rows.min(Row, r => r.f)` or `Rows.max(Row, r => r.f)` (also reproduces with `Rows.min(Row, r => Expr.when(r.flag, { then: r.f, else: 1 }))` and in mixed sets like `[-0, 1]` for `min` and `[-0, -1]` for `max`)
- **Reference outcome:** `Option.some(0)` (`Object.is(value, 0) === true`), `refused = false`
- **SQL outcome (Postgres/PGlite):** `value = -0` (`Object.is(value, -0) === true`), `refused = false`
  - Generated SQL: `MIN("f")::DOUBLE PRECISION` / `MAX("f")::DOUBLE PRECISION`
- **Fix direction:** Emit `(${fold}(${x})::DOUBLE PRECISION + 0)` on Postgres (when the aggregate is not `NULL`, `NULL + 0` remains `NULL`, and `-0.0 + 0` becomes `0.0`).

### H2 (High): Missing operand domain checks for `Min`, `Max`, `Count(predicate)`, `Every`, and `Any`

- **Location:** [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L111-L115), [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L220-L250)
- **Root cause:** `kept` lowers `expr.node` via `lowerNode(node, at)` without validating that:
  - `Count(predicate)`, `Every`, and `Any` have a `boolean` domain (compare `lowerPredicate` in [sqlLowering.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/sqlLowering.ts#L147-L154) and `rows.where` in [sqlLowering.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/sqlLowering.ts#L628)), and
  - `Min` and `Max` have a `number` (or `null`) domain (compare `lowerRows` in [sqlLowering.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/sqlLowering.ts#L593-L601)).
  - Reachable in type-safe TypeScript with **no cast** via `Schema.Any` (e.g., `Schema.Struct({ id: Schema.String, v: Schema.Any })`), as well as untyped paths or union fields.
- **Repro inputs & outcomes:**
  1. **SQLite silent wrong answer (`Count`/`Every`/`Any`):**
     - Schema: `Schema.Struct({ id: Schema.String, v: Schema.Any })` with row `{ id: '1', v: 1 }`
     - Aggregates: `Rows.count(AnyRow, r => r.v)`, `Rows.every(AnyRow, r => r.v)`, `Rows.any(AnyRow, r => r.v)`
     - Reference (`ops/rows.ts:114`, `test === true`): `count = 0`, `every = false`, `any = false` (`refused = false`)
     - SQLite SQL: `CASE WHEN "v" THEN 1 ELSE 0 END` treats integer `1` as truthy -> **`count = 1`, `every = true`, `any = true`** (`refused = false`).
  2. **SQLite silent wrong answer (`Min`/`Max`):**
     - Row `{ id: '1', s: 'hello' }` (or `flag: true`), `Rows.min(Row, r => r.s)` / `Rows.max(Row, r => r.flag)`
     - Reference (`ops/folds.ts:144`): refuses with `ill-typed`
     - SQLite SQL: `MIN("s")` / `MAX("flag")` returns `'hello'` / `1` with **`refused = false`**.
  3. **Postgres runtime SQL errors (instead of `LowerUnsupportedError`):**
     - `Rows.min(AnyRow, r => r.v)` on text `'hello'` -> `error: invalid input syntax for type double precision: "hello"`
     - `Rows.max(Row, r => r.flag)` -> `error: function max(boolean) does not exist`
     - `Rows.count(AnyRow, r => r.v)` on text -> `error: argument of CASE/WHEN must be type boolean, not type text`
     - `Rows.every(AnyRow, r => r.v)` on text -> `error: COALESCE types text and boolean cannot be matched`
     - `Rows.any(AnyRow, r => r.v)` on text -> `error: function bool_or(text) does not exist`
- **Fix direction:** Gate `Count(predicate)`, `Every`, and `Any` on `checkArgDomain(..., 'boolean')` (or `lowerPredicate`), and gate `Min` and `Max` on `operandKind(node) === 'number' || operandKind(node) === 'null'`, returning `LowerUnsupportedError` when the domain is unknown or mismatched.

### M1 (Medium): SQLite `Rows.sum` throws `integer overflow` on 2+ `±Infinity` rows

- **Location:** [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L197-L201)
- **Root cause:** `total` emits `COALESCE(SUM(CAST(${text} AS INTEGER)), 0)`. In SQLite, `CAST(9e999 AS INTEGER)` evaluates to `9223372036854775807` (`2^63 - 1`). Even though `unsafe` and `nonFiniteScreens` detect `Infinity`, SQLite evaluates `SUM(...)` across all rows before the outer `CASE WHEN`, so 2+ rows of `Infinity` (or `-Infinity`) throw `Error: integer overflow` instead of returning `{ value: null, refused: 1 }`.
  - Classified Medium (rather than High) because `sqliteSum` requires callers to enforce `maxAbsContribution` per group; however, the module header ([aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L17-L18)) promises that `sum` refuses `Infinity`, and 1 row of `Infinity` returns `{ v: null, r: 1 }` while 2 rows crash.
- **Repro input:**
  - SQLite table `real_rows(id TEXT, a REAL)` with `('1', 9e999), ('2', 9e999)`
  - `RowsSql.toSql(Rows.sum(IntRow, r => r.a), { dialect: 'sqlite', sqliteSum: { maxRows: 16, maxAbsContribution: MAX } })`
- **Reference outcome:** refuses `non-finite` (`value = null, refused = true`)
- **SQL outcome (SQLite):** throws `Error: integer overflow`
- **Fix direction:** Filter non-integer / out-of-safe-range contributions to `NULL` inside `SUM(...)` on SQLite (e.g., `SUM(CASE WHEN ${fraction} OR ${x} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN NULL ELSE CAST(${text} AS INTEGER) END)`).

### L1 (Low): Postgres `Count` casts to 32-bit `::INTEGER`

- **Location:** [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L166-L169), [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L224)
- **Detail:** Both unpredicated (`COUNT(*)::INTEGER`) and predicated (`COALESCE(SUM(CASE WHEN ... THEN 1 ELSE 0 END), 0)::INTEGER`) counts cast to Postgres `INTEGER` (`int4`, max `2,147,483,647`), which overflows on tables exceeding `2^31 - 1` rows, whereas `Rows.sum` casts to `::DOUBLE PRECISION` (exact up to `2^53 - 1`).

### L2 (Low): `options.front` is followed by `Front.standard` inside `lowerNode` and `lowerRefusal`

- **Location:** [aggregatesSql.ts](file:///C:/Users/Patrick/ui-sdk-work/packages/metakit/src/aggregatesSql.ts#L112-L119)
- **Detail:** `toSql` runs `Front.run(options?.front ?? Front.standard, expr.node)` and then passes `node` to `lowerNode` and `lowerRefusal`, both of which unconditionally run `Front.run(Front.standard, node)`. Passing `front: Front.none` therefore still applies `Front.standard`. Semantics are preserved because `Front.standard` is semantics-preserving.

---

## Probes Run and Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-aggregates-sql\` before execution and run with `npx tsx` against PGlite (`@electric-sql/pglite` 0.5.11) and SQLite (`node:sqlite`, Node v26.5.0).

1. **`probe2-comprehensive.ts`** — 136 targeted cases across Postgres & SQLite:
   - Covered: `-0` in `min`/`max`/`num.neg`/`num.mul` underflow; empty tables (0 rows) and all-null rows for all 6 aggregates; bare `null` literals and `when -> null/null`; wrong-domain expressions (`min(text)`, `max(bool)`, `count/every/any(int|text)`); `Str.len` on ASCII, emoji (`😀`), NUL (`a\0b`), lone surrogate (`\uD800`); `Str.lt`/`contains`/`startsWith`/`lowerAscii` and `Eq.in` with NUL; reserved/quoted/dotted/nested columns (`select`, `a"b`, `p.q`, `nested.x`); parameterized expressions with refusal checks; boolean combinations with refusals (`Bool.and`, `Bool.or`, `Bool.not`, `Opt.isNone`, `Opt.getOrElse`); `Arr.count`; `Expr.match` (with and without `otherwise`); `Fn.params().where()`; `Time.startOfMonth`/`Time.addMonths` out-of-calendar; `Num.div` (`floor`, `onZero: 'null'` and `'refuse'`), `Num.mulScaled` (valid & overflow); `Sum` intermediate cancellation (`MAX + MAX - MAX`) and overflow (`MAX + 1`).
   - Result: `total=136 ok=113 mismatch=9 sqlError=6 unsupported=2 skip=6` (all 9 mismatches and 6 SQL errors are H1 and H2; 2 unsupported are `Num.div` with column divisor and `onZero: 'refuse'`; 6 skips are Postgres UTF-8 rejecting NUL byte inserts).

2. **`probe3-edge-cases.ts`** — 49 targeted edge cases across Postgres & SQLite:
   - Covered: literal expressions (`1`, `0`, `-0`, `0.5`, `true`, `false`) in all 6 aggregates; `Schema.Unknown` and `Schema.Union` fields; non-BMP `Str.lt('😀', '\uFFFF')`; `Expr.when` yielding `-0`; foreign operations (non-total and `claims: { total: true }` — both cleanly rejected with `LowerUnsupportedError`); `Front.none`; `GROUP BY` across 4 mixed groups (`all-null`, `refused`, `settled-refused`, `normal`) × 6 aggregates × 2 dialects (all 48 group-aggregate checks passed); `sqliteSum` bounds validation (9 cases, all passed); SQLite `Sum` with 2× `Infinity` (triggered M1); Postgres `Sum` on `DOUBLE PRECISION` with `NaN`, `Infinity`, `Infinity + -Infinity`, `0.5` (all 4 refused cleanly).

3. **`probe4-generated-search.ts`** — Seeded generated search (`seed=20261214`, 60 row sets × 2 dialects × 55 aggregates = **6,600 cases**):
   - Covered: 14 `Sum`, 13 `Count`, 12 `Min`/`Max`, 16 `Every`/`Any` aggregates over empty and 1–4 row sets drawn from `null`, `0`, `-0`, `±1`, `±2`, `±7`, `±100`, `±MAX_SAFE`, `±0.5`, `±1e-200`, `1e200`, `2^60`, `NaN`, `±Infinity`, `""`, `"a"`, `"b"`, `"c"`, `"A"`, `"ab"`, `"ba"`, `"😀"`, `"\uFFFF"`, `"a\0b"` (SQLite), `"\0"` (SQLite), `true`, `false`, `[]`, `[1]`, `[1, 2, -3]`.
   - Result: `total=6600 ok=6470 unsupported=120 mismatchGroups=3 sqlErrorGroups=0`.
   - All 10 mismatches across the 3 groups (`postgres | max(f)` ×4, `postgres | min(when flag then f else g)` ×5, `postgres | min(f)` ×1) were H1 (`ref: 0`, `sql: -0`). Zero other divergences across all 6,470 executed cases.

4. **`probe5-deep-corners.ts`** — 27 targeted cases:
   - `Schema.Any` (no cast) × 5 aggregates × 2 dialects: confirmed H2 on both Postgres (5 SQL errors) and SQLite (silent wrong answers on `count`/`every`/`any` with integer `1`).
   - `Schema.OptionFromNullOr` × 5 aggregates × 2 dialects: all 10 passed.
   - `-0.0` in Postgres `Sum` (`v=0`, ok) and SQLite `Min` (`v=0`, ok).
   - Custom `column` option: rendered `"meta__score"` cleanly.
   - SQLite `Sum` with schema-violating values: `1x Infinity` -> `{v: null, r: 1}`, `2x Infinity` -> `Error: integer overflow` (M1), `1x 0.5` -> `{v: null, r: 1}`, `1x MAX+1` -> `{v: null, r: 1}`.
