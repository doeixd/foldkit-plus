# Reader review: `Sql.toUpdate`

- **Date:** 2026-12-14
- **Commit reviewed:** `606407a07`
- **Reviewer:** Antigravity (independent adversarial answering-reader review, Lane 3)
- **Reader under review:** `Sql.toUpdate` (`packages/metakit/src/sql.ts`, `sqlStatements.ts`, `sqlPipeline.ts`, `sqlLowering.ts`, `sqlRefusal.ts`, `sqlBuilders.ts`, `sqlPieces.ts`, `sqlPresence.ts`, `sqlText.ts`, `sqlRender.ts`, `sqlCheckExact.ts`, `variantWrite.ts`, `sqlKeyed.ts`).
- **Reference:** `Transition.step` / `evaluateStep` (`packages/metakit/src/transitionStep.ts`, `transitionRun.ts`, `writeStepChecks.ts`), Rule 1 & Rule 24 (`packages/metakit/docs/semantics.md`).
- **Probes (in scratch, outside repo):** `probe1.mts`, `probe2.mts`, `probe3.mts` executed via `tsx` against `Transition.step`, PGlite (Postgres), and `node:sqlite` (SQLite).
- **Verdict:** **5 High, 2 Medium, 2 Low.** Five concrete soundness divergences were reproduced against `Transition.step` on PGlite and/or `node:sqlite`.

---

## Summary of findings

| ID | Severity | Dialect(s) | Summary |
|---|---|---|---|
| **H1** | High | Postgres & SQLite | `writtenScreen` (`neverNull` & `fitsByOwn`) allows `Schema.Any`/`Schema.Unknown` columns to overwrite typed non-null columns with `NULL` or wrong-kind values |
| **H2** | High | Postgres | `writtenScreen` (`fitOf`) rejects `NaN` for built-in upper bounds (`isLessThan` / `isLessThanOrEqualTo`) where Effect's `Order.Number` accepts `NaN` |
| **H3** | High | Postgres | `writtenScreen` integer check uses `ABS(value) <= MAX_SAFE_INTEGER`, crashing Postgres with `integer out of range` on valid `INT32_MIN` (`-2147483648`) |
| **H4** | High | Postgres & SQLite | `stepAdmits` uses `Schema.is` instead of `transition.keeps.input` (`admission`), enabling TOCTOU input-check bypass, unreadable-input acceptance, and uncaught throws |
| **H5** | High | SQLite (and both for structs) | `whereId` skips kind and struct checks: SQLite `TEXT` affinity coerces numeric `whereId` to match string rows (updating the wrong row), and struct `whereId` emits nonexistent columns |
| **M1** | Medium | Postgres & SQLite | `Symbol` in `input` referenced by `when`/`apply`/`emits` throws an uncaught `Error` in `Node.key` |
| **M2** | Medium | Postgres & SQLite | `writtenScreen` embeds `covered = true` `column.sql` in `OR` alongside `kept.success.refused` instead of gating inside `CASE` |
| **L1** | Low | Postgres & SQLite | `lowerUpdate` does not forward `implementations` and `rewritePolicy` to `specializingFront` (inconsistent with `Sql.toWhere` / `Sql.toValue`) |
| **L2** | Low | Postgres & SQLite | `updateGuard` and `whereId` do not parenthesize `when` |

---

## High findings

### H1. `writtenScreen` allows `Schema.Any` / `Schema.Unknown` columns to overwrite typed non-null columns without null or type checks

- **Location:**
  - `packages/metakit/src/sqlStatements.ts:936-948` (`neverNull`)
  - `packages/metakit/src/sqlStatements.ts:955-974` (`fitsByOwn`)
  - `packages/metakit/src/sqlStatements.ts:1008-1022` (`owedAt`)
- **Cause:**
  1. `neverNull` checks `!absenceOf(ast).mayBeAbsent`. As `sqlPresence.ts:32-34` already documents, `absenceOf` only reads explicit absence forms (`null`, `undefined`, optional, `Option`), so `Schema.Any`, `Schema.Unknown`, and `Schema.Void` report `mayBeAbsent: false` even though they admit `null` and `undefined`. Consequently `held` is `true`, and `fitOf` omits `NOT (term IS NULL)`.
  2. `fitsByOwn` checks `fit.conditions.every(each => asked.has(Node.key(each)))` without checking that the source column's kind matches the target `check`'s kind. For `Schema.Any`/`Schema.Unknown` (`Check.Anything()`), `fitOf` returns `fitsWhole` (`conditions: []`), which vacuously satisfies `fit.conditions` for any unrefined target (`Schema.Number`, `Schema.String`, etc.) once `held` is `true`.
- **Minimal reproduction:**
  - **Schema:** `State = Schema.Struct({ id: Schema.String, a: Schema.Any, b: Schema.Number })`
  - **Transition:** `apply: ({ state }) => [Transition.set(state.b, state.a)]`, `input: {}`
  - **States:** `r1 = { id: 'r1', a: null, b: 5 }`, `r2 = { id: 'r2', a: 'hello', b: 5 }`
  - **Reference (`Transition.step`):** Refuses both rows with `Refused({ why: Why.Invalid({ origin: Write(['b']), at: [Field('b')] }) })`.
  - **`Sql.toUpdate`:**
    - Postgres: `UPDATE "t" SET "b" = ("a" + 0) WHERE $1::boolean` — updates `r1.b` from `5` to `null`.
    - SQLite: `UPDATE "t" SET "b" = "a" WHERE ?` — updates `r1.b` to `null` and `r2.b` to `'hello'`.
- **Recommended fix:**
  1. In `neverNull`, require a positive non-absent kind (the same `witnesses` predicate used in `sqlPresence.ts:36-39`, rejecting `Any`, `Unknown`, and `Void`).
  2. In `owedAt` / `fitsByOwn`, require that `operandKind(term)` is known and matches the target `PortableCheck`'s kind; decline with `LowerUnsupportedError` when writing an `'unknown'`-kind or mismatched-kind column to a typed column.

---

### H2. `writtenScreen` rejects `NaN` on Postgres for built-in upper bounds (`isLessThan` / `isLessThanOrEqualTo`)

- **Location:**
  - `packages/metakit/src/sqlStatements.ts:806-808` (`fitOf`, `Rule.Max`)
  - `packages/metakit/src/sqlStatements.ts:1228-1231` (`stated`)
- **Cause:** Effect's `Order.Number` orders `NaN` below every number, so `Schema.is(Schema.Number.check(Schema.isLessThanOrEqualTo(10)))(NaN)` is `true` and `Transition.step` accepts `NaN`. `lowerCheckPartial` (`sqlStatements.ts:121-130`, `sqlCheckExact.ts:332-363`) already handles this on Postgres via `lowerPgNanUpperBound`, emitting `((x = 'NaN'::float8) OR (x <= bound))`. However, `writtenScreen`'s `fitOf` lowers `Rule.Max` to `ord.lt` / `ord.lte`, which screens `'NaN'::float8` to `NULL` on Postgres (`sqlBuilders.ts:427-435`), causing `NOT ((...) IS TRUE)` to refuse the row.
- **Minimal reproduction:**
  - **Schema:** `UpperOnly = Schema.Number.check(Schema.isLessThanOrEqualTo(10))`, `State = Schema.Struct({ id: Schema.String, x: Schema.Number, y: UpperOnly })`
  - **Transition:** `apply: ({ state }) => [Transition.set(state.y, state.x)]`, `input: {}`
  - **State:** `{ id: 'r1', x: NaN, y: 0 }` (Postgres `DOUBLE PRECISION` columns)
  - **Reference (`Transition.step`):** Succeeds with `{ id: 'r1', x: NaN, y: NaN }`.
  - **`Sql.toUpdate` (Postgres):** Emits `UPDATE "t" SET "y" = ("x" + 0) WHERE $1::boolean AND NOT COALESCE((NOT (((CASE WHEN ("x" = 'NaN'::float8) THEN NULL ELSE ("x" <= $2::bigint) END)) IS TRUE)), FALSE)` (`params: [true, 10]`) — leaves `r1.y = 0`.
- **Recommended fix:** In `writtenScreen` (`owes` / `fitOf`), when `dialect === 'postgres'`, `mayBeNaN(term)` is true, and the `Number` check has `Rule.Max` without `Int`/`Finite`/`Min`, emit `((term = 'NaN'::float8) OR (term <= bound))` (matching `lowerPgNanUpperBound`), or decline with `LowerUnsupportedError`.

---

### H3. `writtenScreen` integer check uses `ABS(value)`, crashing Postgres on valid `INT32_MIN` (`-2147483648`)

- **Location:** `packages/metakit/src/sqlStatements.ts:1213-1217`
- **Cause:** `writtenScreen` emits `((${value}) IS NULL OR ((${value}) = ROUND(${value}) AND ABS(${value}) <= 9007199254740991))`. As `sqlCheckExact.ts:370-374` (`safeInteger`) explicitly notes, `ABS` overflows on the minimum Postgres `INTEGER` (`int4`, `-2147483648`) and `BIGINT` (`int8`, `-9223372036854775808`).
- **Minimal reproduction:**
  - **Schema:** `State = Schema.Struct({ id: Schema.String, x: Schema.Number, n: Schema.Int })`, Postgres DDL `CREATE TABLE t (id TEXT, x INTEGER, n BIGINT)`
  - **Transition:** `apply: ({ state }) => [Transition.set(state.n, state.x)]`, `input: {}`
  - **State:** `{ id: 'r1', x: -2147483648, n: 0 }`
  - **Reference (`Transition.step`):** Succeeds with `{ id: 'r1', x: -2147483648, n: -2147483648 }`.
  - **`Sql.toUpdate` (Postgres):** Emits `... ABS(("x" + 0)) <= 9007199254740991 ...` — PGlite aborts the `UPDATE` with `error: integer out of range`.
- **Recommended fix:** Replace `ABS(${value}) <= ...` with `safeInteger(value)` from `sqlCheckExact.ts:373-374`: `(${value} = ROUND(${value}) AND ${value} BETWEEN -9007199254740991 AND 9007199254740991)`.

---

### H4. `stepAdmits` uses `Schema.is` instead of `transition.keeps.input` (`admission`), causing TOCTOU bypass, unreadable-input acceptance, and uncaught throws

- **Location:**
  - `packages/metakit/src/sqlStatements.ts:630-643` (`lowerUpdate`)
  - `packages/metakit/src/sqlStatements.ts:650-686` (`stepAdmits`)
  - `packages/metakit/src/sqlKeyed.ts:276-284` (`toKeyedUpdate`, same pattern)
- **Cause:** `Transition.step` (`transitionStep.ts:185-210, 302-324`) validates and snapshots `input` once via `admission(transition.keeps.input, transition.accepts.input, ...)` — rejecting accessor properties (`get`), functions, unreadable class instances, and throwing getters, and reading only the copied snapshot afterward. `stepAdmits` instead calls `Schema.is(transition.inputSchema.value)(input)` and then hands the live `input` object to `specializingFront`, which reads properties a second time (and skips `transition.accepts.input` when `inputSchema` is `Option.none()`).
- **Minimal reproductions:**
  1. **TOCTOU / getter bypass:**
     - `State = Schema.Struct({ id: Schema.String, n: Schema.Int })`, `Input = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)) })`, `apply: [Transition.set(state.n, input.x)]`
     - `let calls = 0; const input = { get x() { return ++calls === 1 ? 5 : -999 } }`
     - **Reference (`Transition.step`):** `Result.fail(Refused({ why: Why.Input() }))` (`calls === 0`; getter rejected).
     - **`Sql.toUpdate`:** `Result.succeed({ text: 'UPDATE "t" SET "n" = $1::bigint WHERE $2::boolean', params: [-999, true] })` (writes `-999`, violating `input.x > 0`).
  2. **Unreadable input accepted:**
     - `Input = Schema.Struct({ x: Schema.Any })`, `apply: [Transition.set(state.n, 1)]`, `input = { x: () => 42 }`
     - **Reference (`Transition.step`):** `Result.fail(Refused({ why: Why.Unreadable({ stage: 'Input', at: [Field('x')], kind: 'a function' }) }))`.
     - **`Sql.toUpdate`:** `Result.succeed({ text: 'UPDATE "t" SET "n" = $1::bigint WHERE $2::boolean', params: [1, true] })` (updates every row).
  3. **Throwing getter crashes:**
     - `input = { get x() { throw new Error('getter boom') } }`
     - **Reference (`Transition.step`):** `Result.fail(Refused({ why: Why.Input() }))`.
     - **`Sql.toUpdate`:** Throws uncaught `Error: Type guard adapter can only return false for schema issues`.
- **Recommended fix:** Run `admission(transition.keeps.input, transition.accepts.input, input, 'Input', Why.Input())` and `admission(transition.keeps.supplied, transition.accepts.supplied, {}, 'Supplied', Why.Supplied())` inside `stepAdmits`, return the copied `input` snapshot, and pass that snapshot to `specializingFront` (and apply the same fix in `toKeyedUpdate`).

---

### H5. `whereId` skips kind and struct checks, updating the wrong row on SQLite and emitting nonexistent columns for structs

- **Location:**
  - `packages/metakit/src/sqlPipeline.ts:225-238`
  - `packages/metakit/src/sql.ts:193-200`
- **Cause:** `whereId` binds `literal(value)` directly against `columnPiece([field])` without checking `sameKind` against the field's declared Schema AST or rejecting struct fields.
- **Minimal reproductions:**
  1. **SQLite affinity coercion updates wrong row:**
     - `State = Schema.Struct({ id: Schema.Union([Schema.String, Schema.Number]), n: Schema.Int })`, SQLite DDL `CREATE TABLE t (id TEXT, n INTEGER)`
     - Row: `{ id: '1', n: 0 }`
     - `Sql.toUpdate('t', tr, {}, { dialect: 'sqlite', whereId: { field: s => s.id, value: 1 } })`
     - Emits `UPDATE "t" SET "n" = CAST(? AS INTEGER) WHERE "id" = CAST(? AS INTEGER) AND ?` (`params: [99, 1, 1]`).
     - SQLite applies `"id"`'s `TEXT` affinity to the RHS `1`, evaluates `'1' = '1'` as `TRUE`, and updates row `id = '1'` to `n = 99` (even though `'1' !== 1`).
  2. **Struct `whereId` emits nonexistent column:**
     - `State = Schema.Struct({ box: Schema.NullOr(Schema.Struct({ a: Schema.Int })), n: Schema.Int })`
     - `Sql.toUpdate('t', tr, {}, { dialect: 'postgres', whereId: { field: s => s.box, value: null } })`
     - Emits `UPDATE "t" SET "n" = $1::bigint WHERE "box" IS NULL AND $2::boolean` (no column `"box"` exists in a flattened table; its column is `"box_a"`).
- **Recommended fix:** Resolve `singleAstAt(stateAst, [field])` for `whereId`: reject struct/list/unknown-kind fields with `LowerUnsupportedError`, and enforce `sameKind('whereId', ...)` between the column's declared kind and `value`'s kind (matching `eq.is`).

---

## Medium findings

### M1. `Symbol` in `input` referenced by `when`/`apply`/`emits` throws an uncaught `Error` in `Node.key`

- **Location:** `packages/metakit/src/sqlStatements.ts:638` (`lowerUpdate`).
- **Cause:** `specializeExprPass` (`sqlPipeline.ts:139`) guards against symbols with `holdsSymbol` before calling `under(...)`, because `Node.key` throws on a `Lit` holding a `symbol`. `lowerUpdate` has no such guard.
- **Minimal reproduction:**
  - `State = Schema.Struct({ id: Schema.String, n: Schema.Int })`, `Input = Schema.Struct({ x: Schema.Any })`
  - `when: ({ state, input }) => Eq.is(state.n, input.x)`, `apply: [Transition.set(state.n, 1)]`
  - `Sql.toUpdate('t', tr, { x: Symbol('boom') })` throws uncaught `Error: [metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key`.
- **Recommended fix:** Fixed automatically for Schema-bound transitions by H4 (`admission` rejects symbols as `Why.Unreadable`); also guard with `holdsSymbol(input)` before `specializingFront` for transitions without `keeps.input`.

---

### M2. `writtenScreen` embeds `covered = true` `column.sql` in `OR` alongside `kept.success.refused`

- **Location:** `packages/metakit/src/sqlStatements.ts:1208, 1215, 1220, 1465, 1499, 1503-1505`.
- **Cause:** `lowerKept` lowers `kept.success.value` with `covered = true`, omitting overflow/refusal clamps. Lines 1486-1491 already gate `variant.success` inside `CASE WHEN kept.refused THEN TRUE ELSE variant.success END` because SQL `OR` does not guarantee left-to-right short-circuiting. However, `writtenScreen` embeds `column.sql` (which is `kept.success.value` after `normalizeNegativeZero`) into `Fit.integer` and `Fit.noNul` checks and appends `screen.success` to `refusals` via `OR`. On a query plan that evaluates `screen.success` before `kept.success.refused`, evaluating an unclamped expression like `(1e308 + 1e308)` on Postgres raises `value out of range: overflow` instead of leaving the refused row unchanged.
- **Recommended fix:** Gate `screen.success` inside `CASE WHEN ${keptRefusals} THEN TRUE ELSE ${screen.success} END`, or lower `writtenScreen`'s `Fit.integer` / `Fit.noNul` expressions without `covered = true`.

---

## Low findings

### L1. `lowerUpdate` does not forward `implementations` and `rewritePolicy` to `specializingFront`

- **Location:** `packages/metakit/src/sqlPipeline.ts:211-213`, `packages/metakit/src/sqlStatements.ts:638`.
- **Detail:** `specializeExprPass` (`sqlPipeline.ts:145-150`) passes `foreign: options?.implementations` and `rewritePolicy: options?.rewritePolicy` to `under(...)`, so `Sql.toWhere` and `Sql.toValue` fold input-only foreign calls without needing a SQL lowering. `lowerUpdate` passes only `{ partial: { input, supplied: {} } }`, so `Sql.toUpdate` declines `dbl(input.k)` with `no postgres lowering of "test.dbl@1"` even when `implementations` and `rewritePolicy: RewritePolicy.trusted` are provided. Sound (declines), but inconsistent.
- **Recommended fix:** Forward `foreign: options?.implementations` and `rewritePolicy: options?.rewritePolicy` into `specializingFront` in `lowerUpdate`.

### L2. `updateGuard` and `whereId` do not parenthesize `when`

- **Location:** `packages/metakit/src/sqlStatements.ts:620-621`, `packages/metakit/src/sqlPipeline.ts:236`.
- **Detail:** `updateGuard` writes `` q`${when} AND NOT COALESCE((${refused}), FALSE)` `` and `whereId` writes `` q`${columnPiece([field])}${test} AND ${when}` `` without wrapping `when` in parentheses (unlike `sqlKeyed.ts:391`, which writes `(${guard.success})`). All current built-in lowerers and `OpSql.lowering` parenthesize compound expressions, so no bug triggers today, but parenthesizing `(${when})` removes the latent precedence hazard.

---

## What agreed in probes

- **Guard lowering (Rule 2 & 3):** `null`, `false`, arithmetic overflow refusals, `Opt.isNone(refusal)`, `Bool.not(Opt.isNone(refusal))`, `Bool.or(false, refusal)`, and `Bool.and(true, refusal)` all matched `Transition.step` on both PGlite and `node:sqlite`.
- **Multi-write simultaneous update & cross-field invariants:** Simultaneous swap (`a = b, b = a`) with `Expr.refine(s => Ord.lte(s.a, s.b))` matched `Transition.step` on both dialects; `Transition.make` forbids duplicate/overlapping write targets at definition time (`writeTargetsProblem`).
- **`Transition.add` & `-0` normalization:** Safe-integer overflow at `MAX_SAFE_INTEGER` leaves the row unchanged on both dialects; `Num.neg(0.0)` stores `0` (not `-0`) on Postgres `DOUBLE PRECISION`.
- **`Option` / `Schema.optional` / conditional whole-struct union writes:** `Schema.Option(Schema.Int)` -> `Schema.Int` refuses `NULL` rows; `Schema.optional(Schema.Int)` written `null` cleanly declines; `Expr.when(flag, Rec.make(A, ...), Rec.make(B, ...))` with `Schema.NullOr(A | B)` matched `Transition.step` across `true` (valid and invalid), `false`, and `null`.
- **`Date`, `CalendarDay`, keyed lists, and SQL injection:** `Schema.Date` and keyed list writes (`write.holds !== undefined`) cleanly decline with `LowerUnsupportedError`; `CalendarDay` with `Time.addDays` matched `Transition.step`; hostile table names (`t"; DROP TABLE t; --`) are double-quoted via `quoteIdent` and hostile `whereId` strings (`'; DROP TABLE t; --`) are bound as parameters.
