# Reader review: `Drizzle.toWhere`, `Drizzle.toUpdate`, and `Drizzle.toCheck`

- **Date:** 2026-12-14
- **Commit reviewed:** `f16a8109c`
- **Reviewer:** Antigravity (independent adversarial answering-reader review, Lane 3)
- **Readers under review:** `Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`, and `Drizzle.toCheckPartial` (`packages/metakit/src/drizzle.ts`, sharing lowering and rendering helpers with `sqlRender.ts`, `sqlStatements.ts`, `sqlLowering.ts`, `sqlPieces.ts`, `sqlCheckExact.ts`).
- **Reference:** `Expr.evalResult`, `Transition.step`, and `Schema.is` (Rule 1 & Rule 24, `packages/metakit/docs/semantics.md`).
- **Probes (in scratch, outside repo):** `probe1.mts` through `probe6.mts` executed via `tsx` against `drizzle-orm` (v1.0.0-rc.5) with PGlite (Postgres) and `node:sqlite` (SQLite).
- **Verdict:** **1 High, 3 Medium, 2 Low.** One silent data-corruption soundness divergence was reproduced against `Transition.step` on Postgres (PGlite), alongside three crash/invalid-SQL bugs and two low-severity parity/DX gaps.

---

## Summary of findings

| ID | Severity | Dialect(s) | Reader(s) | Summary |
|---|---|---|---|---|
| **H1** | High | Postgres & SQLite | `Drizzle.toUpdate` | `set` is initialized as `{}` instead of `Object.create(null)`; writing a column keyed `'__proto__'` mutates `set`'s prototype, silently corrupting Postgres `TEXT` columns to `"[object Object]"` and crashing Postgres `INTEGER` / SQLite updates |
| **M1** | Medium | Postgres & SQLite | `Drizzle.toWhere` | `Symbol` in `options.env` throws an uncaught `Error` in `Node.key` instead of returning `Result.fail(LowerUnsupportedError)` (`frontFor` lacks `specializeExprPass`'s `holdsSymbol` guard) |
| **M2** | Medium | Postgres & SQLite | `Drizzle.toWhere` | Empty `foreignKey: []` and `key: []` in `DrizzleRelation` pass the length-equality check and emit syntactically invalid SQL (`WHERE  AND ...`) |
| **M3** | Medium | Postgres & SQLite | `Drizzle.toWhere` | Passing a Drizzle `alias(table, 'c_alias')` as `related.table` emits `FROM "c_alias" AS "__rel_0"`, failing with `relation "c_alias" does not exist` |
| **L1** | Low | Postgres & SQLite | `Drizzle.toWhere`, `Drizzle.toUpdate` | Does not enforce dialect parameter limits (`32,766` SQLite / `65,535` Postgres) as `sqlText.ts` does |
| **L2** | Low | Postgres & SQLite | `Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck` | Does not check whether the Drizzle `Table` dialect (`PgTable` vs `SQLiteTable`) agrees with `options.dialect` (default `'postgres'`) |

---

## High findings

### H1. `Drizzle.toUpdate` uses a plain `{}` for `set`, silently corrupting `'__proto__'` writes on Postgres

- **Location:** `packages/metakit/src/drizzle.ts:406-413`
- **Cause:** `toUpdate` builds `const set: Record<string, SQL> = {}` and assigns `set[name.success] = rhs.success`. When a table column is keyed `'__proto__'` (valid via computed property in both Effect `Schema.Struct` and Drizzle `pgTable`/`sqliteTable`), assigning `set['__proto__'] = rhs.success` invokes `Object.prototype.__proto__`'s setter instead of defining an own enumerable property. When `db.update(table).set(set)` runs, Drizzle binds an empty object `[Object: null prototype] {}` as the parameter instead of interpolating the `SQL` chunk.
- **Minimal reproduction:**
  - **Schema:** `Schema.Struct({ id: Schema.String, a: Schema.Int, ['__proto__']: Schema.String })`
  - **Table:** `pgTable('proto_str', { id: pgText('id').primaryKey(), a: pgInt('a'), ['__proto__']: pgText('proto_col') })`
  - **Transition:** `apply: ({ state }) => [Transition.set(state.a, 99), Transition.set(state['__proto__'], 'hello')]`
  - **Initial row:** `{ id: 'r1', a: 1, ['__proto__']: 'old' }`
  - **Reference (`Transition.step`):** Succeeds with `a = 99`, `['__proto__'] = 'hello'`.
  - **`Drizzle.toUpdate` + `pgOrm.update(pgProtoStr).set(set).where(where)` (Postgres / PGlite):** Succeeds and executes `update "proto_str" set "a" = $1::bigint, "proto_col" = $2 where $3::boolean` with params `[99, {}, true]`, **silently writing `proto_col = '[object Object]'`** instead of `'hello'`.
  - **On Postgres `INTEGER` column:** Fails at execution with `invalid input syntax for type integer: "[object Object]"`.
  - **On SQLite (`node:sqlite`):** Fails at execution (`Provided value cannot be bound to SQLite parameter`).
- **Recommended fix:** Initialize `const set: Record<string, SQL> = Object.create(null)` at `packages/metakit/src/drizzle.ts:406`. Verified in `probe4.mts`: with `Object.create(null)`, `pgOrm.update(pgProtoStr).set(set)` writes `proto_col = 'hello'` and matches `Transition.step`.

---

## Medium findings

### M1. `Drizzle.toWhere` throws an uncaught `Error` when `options.env` holds a `Symbol`

- **Location:**
  - `packages/metakit/src/drizzle.ts:366`
  - `packages/metakit/src/sqlStatements.ts:187-201` (`frontFor`)
- **Cause:** `Sql.toWhere` (`packages/metakit/src/sqlPipeline.ts:130-156`, `specializeExprPass`) checks `holdsSymbol(value)` on `options.env` entries and returns `Result.fail(LowerUnsupportedError)` before specializing. `Drizzle.toWhere` calls `runFront(frontFor(options?.env, options?.front, options), expr.node)` directly without that guard, so specializing a `Symbol` produces a `Lit(Symbol)` that throws in `Node.key`.
- **Minimal reproduction:**
  - `Env = Schema.Struct({ row: Schema.Struct({ id: Schema.String, n: Schema.Int }), p: Schema.Any })`
  - `Drizzle.toWhere(Eq.is(ep.row.n, ep.p), pgT1, { dialect: 'postgres', env: { p: Symbol('boom') } })`
  - **Result:** Throws uncaught `Error: [metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key`.
- **Recommended fix:** Check `Object.entries(options.env).find(([, value]) => holdsSymbol(value))` in `Drizzle.toWhere` before calling `runFront(frontFor(...))` and return `Result.fail(unsupportedError(...))` (matching `sqlPipeline.ts:136-154`).

### M2. Empty `foreignKey: []` and `key: []` in `DrizzleRelation` emit syntactically invalid SQL

- **Location:** `packages/metakit/src/drizzle.ts:222-240` (note: `packages/metakit/src/sqlText.ts:187-200` has the same `0 === 0` gap)
- **Cause:** `renderRows` checks `pkColumns !== undefined && fkColumns.length !== pkColumns.length` and `pkColumns === undefined && fkColumns.length !== 1`, both of which pass when `foreignKey: []` and `key: []`. `matches` then renders as empty SQL, producing invalid SQL syntax.
- **Minimal reproduction:**
  - `Drizzle.toWhere(Relation.any(op, Children, each => Ord.gt(each.n, 0)), pgOwners, { dialect: 'postgres', relations: [[Children, { table: pgChildren, foreignKey: [], key: [] }]] })`
  - **Emitted SQL:** `(EXISTS (SELECT 1 FROM "children" AS "__rel_0" WHERE  AND (("__rel_0"."n" > $1::bigint)) IS TRUE))` (syntax error at `AND`).
- **Recommended fix:** Add `if (fkColumns.length === 0) return Result.fail(unsupportedError(\`relation ${piece.relation} foreignKey must name at least one column\`))` right after normalizing `fkColumns` (and mirror in `sqlText.ts`).

### M3. Drizzle-aliased related table (`alias(table, 'c_alias')`) emits invalid `FROM "c_alias" AS "__rel_0"`

- **Location:** `packages/metakit/src/drizzle.ts:297`
- **Cause:** `from: sql\`${related.table} AS ${sql.raw(quoteIdent(alias))}\`` interpolates `related.table` directly. When a caller passes a Drizzle `alias(pgChildren, 'c_alias')` as `related.table`, Drizzle renders it as `"c_alias"` (the alias name, not the underlying table `"children"`), so the subquery becomes `FROM "c_alias" AS "__rel_0"` and Postgres fails with `relation "c_alias" does not exist`. (Aliasing the *outer* table with `pgAlias`/`sqAlias` works on both dialects.)
- **Minimal reproduction:**
  - `const aliasedChildren = pgAlias(pgChildren, 'c_alias')`
  - `Drizzle.toWhere(Relation.any(op, Children, each => Ord.gt(each.n, 5)), pgOwners, { dialect: 'postgres', relations: [[Children, { table: aliasedChildren, foreignKey: aliasedChildren.ownerId }]] })`
  - **Emitted SQL:** `(EXISTS (SELECT 1 FROM "c_alias" AS "__rel_0" WHERE "__rel_0"."owner_id" = "owners"."id" AND (("__rel_0"."n" > $1::bigint)) IS TRUE))` -> fails at execution.
- **Recommended fix:** Reject aliased related tables with `LowerUnsupportedError` (or extract the unaliased base table name) in `renderRows`, since `renderRows` always assigns its own alias `__rel_N`.

---

## Low findings

### L1. `Drizzle.toWhere` and `Drizzle.toUpdate` do not enforce dialect parameter limits

- **Location:** `packages/metakit/src/drizzle.ts:160-170` (compare `packages/metakit/src/sqlText.ts:80-83, 125-132`).
- **Detail:** `Sql.toWhere` fails cleanly with `LowerUnsupportedError` when a statement exceeds `32,766` parameters on SQLite or `65,535` on Postgres. `Drizzle.toWhere(Eq.in(bp.n, Array.from({ length: 40000 }, (_, i) => i)), sqBigT, { dialect: 'sqlite' })` returns `Result.succeed` with 40,000 parameters, which SQLite rejects at runtime with `too many SQL variables`.
- **Recommended fix:** Share `PARAMETER_LIMIT` in `sqlRender.ts` and track bound parameter count in `drizzle.ts`'s `renderer`.

### L2. No dialect check between `table` (`PgTable` vs `SQLiteTable`) and `options.dialect`

- **Location:** `packages/metakit/src/drizzle.ts:346, 359, 396`.
- **Detail:** `options.dialect` defaults to `'postgres'` without checking whether `table` is a `PgTable` or `SQLiteTable`. Passing a `sqliteTable` without `{ dialect: 'sqlite' }` silently emits Postgres SQL (missing SQLite `COLLATE BINARY` and NUL screening, or emitting `::bigint` casts that fail at runtime).
- **Recommended fix:** Either infer the default dialect from `table` when `options?.dialect` is omitted, or return `LowerUnsupportedError` when a `SQLiteTable` is paired with `'postgres'` (and vice versa).

---

## What agreed in probes

Executed against PGlite (Postgres) and `node:sqlite` (SQLite) through `drizzle-orm`, compared against `Expr.evalResult`, `Transition.step`, and `Schema.is`:

- **`Drizzle.toCheck` & `Drizzle.toCheckPartial`:** `toCheck` refuses schemas with omitted checks (`exactCheck`, fixing the prior H1); renamed columns (`userAge: pgInt('user_age')`), `pgSchema('app').table(...)`, `Text.schema` (including NUL rejection on SQLite), `Schema.Literals`, `Schema.Boolean` (Postgres `BOOLEAN` and SQLite `integer(..., { mode: 'boolean' })`), `Schema.Int` bounds, and `Expr.refine` all matched `Schema.is` on both Postgres and SQLite.
- **Hostile identifiers:** Table and column names containing `"; DROP TABLE safe; --` are safely double-quoted in `toCheck`, `toWhere` (including `Relation` subqueries), and `toUpdate` on both dialects.
- **Array `Value` binding:** `Ord.gt(Arr.count(Expr.when(p.flag, { then: ['x', 'y'], else: ['z'] })), 1)` binds Postgres arrays via `sql.param(...)` + `CAST($n AS text[])` and SQLite JSON via `json(?)`, matching `Expr.evalResult` on both dialects.
- **`NaN`, `Infinity`, `-0`, and `INT32_MIN`:** `Drizzle.toWhere` over Postgres `DOUBLE PRECISION` (`NaN`, `±Infinity`, `-0.0`, `0.0`, `1.0`) and SQLite `REAL` (`±9e999`, `-0.0`, `0.0`, `1.0`) matched `Expr.evalResult`; `Drizzle.toUpdate` normalizes `Num.neg(0.0)` to `0` on Postgres `DOUBLE PRECISION` and handles `INT32_MIN` (`-2147483648`) without overflow.
- **`Drizzle.toUpdate` parity:** Renamed columns, `pgSchema('app')` tables, `CalendarDay` with `Time.addDays`, `Schema.Option`, setting `null` on `Schema.NullOr`, cross-field `Expr.refine` invariants, safe-integer overflow guards, and TOCTOU / throwing-getter / `Symbol` input refusals (`stepAdmits`) all matched `Transition.step` on both dialects. (Note: `Drizzle.toUpdate` intentionally has no `whereId` option; callers compose `and(eq(table.id, id), update.where)` in Drizzle.)
- **`Policy`, `Relation`, and `ReaderOptions`:** `Policy.make` rules with `env: { principal }`, self-relations referencing outer columns, 2-level nested relations (`Grandparent -> Parent -> Child`), `pgSchema` relations, Drizzle-aliased *outer* tables (`pgAlias`/`sqAlias`), and `ReaderOptions` (`implementations` + `rewritePolicy: RewritePolicy.trusted`) for both env-only folding in `toWhere` and `total` foreign ops in `toUpdate` all matched the reference.
