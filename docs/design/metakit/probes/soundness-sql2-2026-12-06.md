# Soundness Review: SQL and Drizzle Readers — Second Pass (Fresh, After Fixes)

- **Date:** 2026-12-06
- **Commit:** `37dc21c27` (after first-pass fixes `7cbf8b488`, `72d739ea8`, `691d3713b`, `7516ac0e7`)
- **Reviewer:** Gemini 4 Neon (soundness review — fresh pass, no replay of `soundness-sql-2026-12-06.md`)
- **Area:** `@doeixd/metakit/sql` (`Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode`, `Sql.toCheck`, `Sql.toCheckExact`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `relatedSubquery`), `@doeixd/metakit/operation/sql` (`renderAggregate`), and `@doeixd/metakit/drizzle` (`Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`)
- **Result:** **11 Highs** across 14 probe scripts (`packages/metakit/.rsound-sql2/probe-*.ts`, 30,420+ row-level comparisons on SQLite via `node:sqlite`, Postgres via `@electric-sql/pglite`, and `drizzle-orm`)

---

## Highs

### H1. `num.neg` crashes Postgres with `integer out of range` on `int4` (`-2147483648`) inside conditionals under covered positions

- **Claim:** For every lowered term, executing the SQL on Postgres produces the same result as `Expr.evalResult` (and `Sql.toCheck` / `Sql.toUpdate` / `Drizzle.toWhere` agree with `Schema.is` / `Transition.step` / `Expr.evalResult`).
- **Minimal counterexample:** `Row = Schema.Struct({ b: Schema.NullOr(Schema.Boolean), i: Schema.NullOr(Schema.Int) })` stored in a Postgres table with `i INTEGER` (`int4`), row `{ b: true, i: -2147483648 }`.
  - Term: `Opt.getOrElse(Num.neg(Expr.when(row.b, { then: row.i, else: null })), 0)` (also reproduces with `Opt.isNone(...)`, `Eq.is(..., 2147483648)`, `Expr.match(row.st, { a: row.i, b: null })`, and in `Sql.toCheck` / `Drizzle.toWhere` / `Sql.toUpdate`).
  - `Expr.evalResult` returns `2147483648` (or `false` / `true`).
  - `Sql.toValue` / `Sql.toWhere` / `Sql.toCheck` emits `((- (CASE WHEN "b" THEN "i" WHEN NOT "b" THEN NULL END)) + 0)` (no `numeric`/`bigint` widening, and `safeOperand` is omitted because `ctx.covered === true`), which fails on Postgres with `ERROR: integer out of range`.
- **Cause:** `packages/metakit/src/sqlOperators.ts:300` checks `isIntegerTerm(args[0]!)` to decide whether to widen through `numeric`/`bigint`. Because `isIntegerTerm(Lit(null))` is `false` (`packages/metakit/src/ops/integerTerm.ts:38,49-52`), `isIntegerTerm` returns `false` for `If`/`Match` with a `null` branch (unlike `isAlwaysInteger` / `isIntegerOperand` used by `exact`). In covered contexts (`absorb`, `lowerKept`, `toCheck`), `safeOperand` is also skipped, leaving 32-bit `int4` negation.
- **Recommended fix:** Check `isAlwaysInteger(args[0]!)` (or `isIntegerOperand(args[0]!)`) in `packages/metakit/src/sqlOperators.ts:300`.

### H2. `mayHoldNul` omits SQLite NUL screens on untyped paths, foreign ops returning `text`, and `Rows.reduce` returning `text`

- **Claim:** A term `Expr.evalResult` refuses (`unportable` for text containing NUL `\u0000`) must be refused by lowering or yield SQL `NULL`/error, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  1. Untyped path (`const r = Path.of<{ readonly row: { s: string } }>().row`), SQLite row `{ s: 'a\u0000b' }`: `Str.startsWith(r.s, 'a')` — `Expr.evalResult` fails with `Refusal(unportable)`, while `Sql.toWhere` emits `(substr("s", 1, length(?)) COLLATE BINARY = ?)` and **selects the row** (`Sql.toValue(Str.len(r.s))` returns `1`).
  2. Foreign op `MakeChar` (`args: [Schema.Int]`, `returns: Schema.String`, SQLite lowering `char(n)`): `Str.startsWith(MakeChar(0), '')` — `Expr.evalResult` fails with `Refusal(unportable)`, while `Sql.toWhere` selects every row (`1`) and `Sql.toValue(Str.len(MakeChar(0)))` returns `0`.
  3. Related fold `Relation.reduce(row, Parts, JoinText, p => p.s)` (`returns: Schema.String`) with part `{ s: 'a\u0000b' }`: `Str.startsWith(Relation.reduce(...), 'a')` — `Expr.evalResult` fails with `Refusal(unportable)`, while `Sql.toWhere` and `Drizzle.toWhere` on SQLite emit no NUL check and **select the owner row**.
- **Cause:** `packages/metakit/src/sqlShapes.ts:277-290` (`mayHoldNul`):
  - `Path` returns `Option.exists(ast, astMayHoldNul)` → `false` when `ast` is `Option.none()`.
  - `Call` requires `args.some(mayHoldNul)` even for `Node.isForeign(op) && op.returns === 'text'`, returning `false` when inputs are non-text or literals.
  - `Rows` handles only `fold === 'min' || fold === 'max'`, returning `false` for `fold === 'reduce'`.
- **Recommended fix:** In `mayHoldNul` (`sqlShapes.ts:277-290`): return `true` for `Path` when `Option.isNone(ast)` (or refuse untyped paths in `str.*`); for `Node.isForeign(op) && op.returns === 'text'` and for `Rows` with `fold === 'reduce'` and `op?.returns === 'text'`, return `true` unless `op.result` proves NUL-freedom (`!astMayHoldNul(op.result.ast)`).

### H3. `mayBeNaN` omits Postgres `NaN` screens on untyped paths, foreign ops returning `number`, and `Rows.reduce` returning `number`

- **Claim:** A term `Expr.evalResult` refuses (`non-finite` for `NaN`) must be refused by lowering or yield SQL `NULL`/error, never return a concrete boolean or select a row in `WHERE`.
- **Minimal counterexample:**
  1. Untyped path (`const r = Path.of<{ readonly row: { n: number } }>().row`), Postgres row `{ n: 'NaN'::float8 }`: `Bool.not(Ord.lt(r.n, 1))` — `Expr.evalResult` fails with `Refusal(non-finite)`, while `Sql.toWhere` emits `(NOT ("n" < $1::bigint))` and **selects the row** (in Postgres, `'NaN'::float8 < 1` is `false`, so `NOT false` is `true`).
  2. Foreign op `MakeNum` (`args: [Schema.String]`, `returns: Schema.Number`, Postgres lowering `CAST(s AS DOUBLE PRECISION)`): `Eq.equals(MakeNum('NaN'), MakeNum('NaN'))` — `Expr.evalResult` fails with `Refusal(non-finite)`, while `Sql.toWhere` / `Sql.toValue` emits `((CAST($1::text AS DOUBLE PRECISION)) = (CAST($2::text AS DOUBLE PRECISION)))` with no `NaN` screen and returns **`true`** (in Postgres, `NaN = NaN` is `true`), selecting every row.
  3. Related fold `Relation.reduce(row, Parts, SumNum, p => p.n)` (`returns: Schema.Number`) with part `{ n: 'NaN'::float8 }`: `Bool.not(Ord.lt(Relation.reduce(...), 1))` — `Expr.evalResult` fails with `Refusal(non-finite)`, while `Sql.toWhere` and `Drizzle.toWhere` on Postgres emit no `NaN` screen and **select the owner row**.
- **Cause:** `packages/metakit/src/sqlShapes.ts:293-307` (`mayBeNaN`):
  - `Path` returns `false` when `ast` is `Option.none()`.
  - `Call` checks `!Node.isForeign(op)`, always returning `false` for foreign numeric operations.
  - `Rows` handles only `sum`/`min`/`max`, returning `false` for `fold === 'reduce'`.
- **Recommended fix:** In `mayBeNaN` (`sqlShapes.ts:293-307`): return `true` for `Path` when `Option.isNone(ast)` (or refuse untyped paths in `ord.*`); for `Node.isForeign(op) && op.returns === 'number'` and for `Rows` with `fold === 'reduce'` and `op?.returns === 'number'`, return `true` unless `op.result` proves finiteness (`present(op.result.ast).every(isFiniteNumber)`).

### H4. `Relation.sum` on SQLite overflows SQLite's 64-bit integer `SUM()` accumulator on valid safe-integer rows whose true total is in range

- **Claim:** Running lowered `Relation.sum` on SQLite agrees with `Expr.evalResult` on the same rows.
- **Minimal counterexample:** One owner with 1,025 related rows holding `n = 9007199254740991` (`Number.MAX_SAFE_INTEGER`) and 1,025 related rows holding `n = -9007199254740991`.
  - `Expr.evalResult(Relation.sum(owner, Parts, p => p.n), ...)` computes the exact `BigInt` total (`ops/folds.ts:187`) and succeeds with **`0`**.
  - `Sql.toValue` / `Sql.toWhere` / `Drizzle.toWhere` on SQLite lowers to `SUM(CAST("v" AS INTEGER))`, whose running accumulator exceeds `2^63 - 1` (`9223372036854775807`) and throws **`integer overflow`**.
- **Cause:** `packages/metakit/src/sqlRender.ts:157-160` (`sumParts.sqlite`) accumulates related `sum` with SQLite's 64-bit integer `SUM()` without row-count/magnitude bounds (whereas `aggregatesSql.ts:166-183` explicitly requires `sqliteSum` bounds `maxRows * maxAbsContribution <= 2^63 - 1` for the same reason).
- **Recommended fix:** Refuse unbounded `Rows.sum` on SQLite unless caller-supplied row/magnitude bounds (mirroring `aggregatesSql.ts`'s `sqliteSum`) prove `maxRows * maxAbsContribution <= 2^63 - 1`.

### H5. `Rows.reduce` (`renderAggregate`) wraps the custom aggregate in `COALESCE(agg, identity)`, turning aggregate refusals (`NULL`) into the identity value

- **Claim:** A term `Expr.evalResult` refuses must be refused by lowering or yield SQL `NULL`/error, never return a value or match in `WHERE`.
- **Minimal counterexample:** Custom commutative/associative op `SafeTotal` (`identity: { value: 0, side: 'both' }`) that refuses when the total exceeds `100`, with SQL aggregate lowering `CASE WHEN SUM(x) > 100 THEN NULL ELSE SUM(x) END` (representing refusal as `NULL`). Owner `o_big` has parts `[60, 50]`.
  - For `Eq.equals(Relation.reduce(owner, Parts, SafeTotal, p => p.n), 0)` (or `Ord.lte(..., 0)`): `Expr.evalResult` fails with `Refusal`.
  - Both `Sql.toWhere` and `Drizzle.toWhere` on **both SQLite and Postgres** emit `(SELECT COALESCE((CASE WHEN SUM("parts"."n") > 100 THEN NULL ELSE SUM("parts"."n") END), 0) FROM ...)`, turning the refusal `NULL` into `0`, evaluating `0 = 0` → `TRUE`, and **selecting `o_big`**.
- **Cause:** `packages/metakit/src/sqlText.ts:219` and `packages/metakit/src/drizzle.ts:251` unconditionally apply `COALESCE(${agg}, ${idSql})`, conflating "zero non-null values folded" with "`agg` returned `NULL` on refusal".
- **Recommended fix:** Materialize the filtered row values in a derived table `(SELECT ${value} AS "v" FROM ...)` (as `sum`/`min`/`max` already do in `relatedSubquery`) and select `CASE WHEN COUNT("v") = 0 THEN ${idSql} ELSE ${agg_over_v} END`, so `identity` is returned only when the relation is empty or all-null and a `NULL` refusal from `agg` is preserved.

### H6. `Sql.toUpdate` and `Drizzle.toUpdate` permit writes inside `Schema.NullOr(Schema.Option(Struct))` and `Schema.UndefinedOr(Schema.Option(Struct))`, updating rows where `Transition.step` refuses

- **Claim:** `Sql.toUpdate` / `Drizzle.toUpdate` write what `Transition.step` writes, or refuse.
- **Minimal counterexample:** `State = Schema.Struct({ id: Schema.String, box: Schema.NullOr(Schema.Option(Schema.Struct({ a: Schema.Int }))) })` (or `Schema.UndefinedOr(Schema.Option(...))`), transition writing `Transition.set(state.box.a, input.v)`.
  - On state `{ id: '1', box: Option.some({ a: 10 }) }` with `{ v: 99 }`: `Transition.step` fails with `Refused(Unwritable: "box.a" is inside the Option at "box": write the whole value)`.
  - `Sql.toUpdate` (both SQLite and Postgres) and `Drizzle.toUpdate` succeed and emit `UPDATE "t" SET "box_a" = 99 WHERE ... AND NOT COALESCE(("box_a" IS NULL), FALSE)`, mutating `box_a` from `10` to `99`.
- **Cause:** `packages/metakit/src/sqlStatements.ts:163` checks `Option.isSome(Path.optionInner(ast.value))`, which inspects only the outermost AST node and returns `Option.none()` for `Union([Option(Struct), Null])` or `Union([Option(Struct), Undefined])`. Meanwhile `fieldsOf` / `presence` (`packages/metakit/src/sqlPresence.ts:17-50`) unwrap both unions and `Option` via `present()`, allowing `parentRefusal` to succeed.
- **Recommended fix:** Replace `Option.isSome(Path.optionInner(ast.value))` in `packages/metakit/src/sqlStatements.ts:163` with `absenceOf(ast.value).forms.none` (or `absenceOf(ast.value).isOption`).

### H7. `Sql.toUpdate` and `Drizzle.toUpdate` corrupt rows on a refused whole-struct or whole-variant write whose RHS residualizes to `Node.Lit(Refusal)`

- **Claim:** `Sql.toUpdate` / `Drizzle.toUpdate` write what `Transition.step` writes, or refuse; a refused step leaves rows unchanged.
- **Minimal counterexample:**
  1. Tagged union `Phase = Schema.Union([Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Int }), Schema.Struct({ _tag: Schema.Literal('B'), y: Schema.Int })])`, `State = Schema.Struct({ id: Schema.String, phase: Phase })`, transition `Transition.replace(state.phase, A, { x: Num.add(input.n, 1) })` with `input = { n: 9007199254740991 }`.
     - `Transition.step` fails with `Refused(Evaluation: unsafe-integer)`.
     - Both `Sql.toUpdate` and `Drizzle.toUpdate` on **both SQLite and Postgres** succeed and emit `UPDATE "t" SET "phase__tag" = 'Refusal', "phase_x" = NULL, "phase_y" = NULL WHERE TRUE`, overwriting every row's discriminant with the literal string `'Refusal'` and nulling its fields.
  2. Plain struct `Box = Schema.Struct({ a: Schema.Int, b: Text.schema })`, `Transition.replace(state.box, Box, { a: Num.add(input.n, 1), b: input.t })` with `input.n = 9007199254740991`: `Transition.step` refuses, while `Sql.toUpdate` and `Drizzle.toUpdate` emit `UPDATE "t" SET "box_a" = NULL, "box_b" = NULL WHERE TRUE`, wiping every row's struct columns to `NULL`.
- **Cause:** `lowerUpdate` residualizes `write.value.node` against `{ input, supplied: {} }`, folding `rec.make(..., Lit(Refusal))` to `Node.Lit({ value: Refusal })`. `columnOf` (`packages/metakit/src/sqlStatements.ts:327-332`) handles `Lit` by calling `readSegments(held, rest)` on the `Refusal` object without checking `Node.isRefusal(held)` — reading `Refusal._tag` as `'Refusal'` and every other segment as `null`.
- **Recommended fix:** In `columnOf` (`packages/metakit/src/sqlStatements.ts:327`), check `if (Node.isRefusal(held)) return Result.succeed(value)` (or fail immediately) so `lowerKept` refuses the `Lit(Refusal)` instead of projecting properties off the `Refusal` object.

### H8. `wholeColumns` misclassifies a union's shared struct field with variant-specific Schemas as a single scalar column in `Sql.toUpdate` / `Drizzle.toUpdate`

- **Claim:** `Sql.toUpdate` / `Drizzle.toUpdate` write what `Transition.step` writes, or refuse.
- **Minimal counterexample:** `State = Schema.Union([Schema.Struct({ _tag: Schema.Literal('A'), payload: Schema.Struct({ x: Schema.Int }) }), Schema.Struct({ _tag: Schema.Literal('B'), payload: Schema.Struct({ y: Schema.String }) })])`, transition setting `state.payload` to `null`.
  - `Sql.toUpdate` succeeds and emits `UPDATE "t" SET "payload" = NULL WHERE TRUE`, targeting a nonexistent scalar `"payload"` column instead of refusing or targeting `"payload_x"` / `"payload_y"`.
- **Cause:** `packages/metakit/src/sqlStatements.ts:289-309` (`wholeColumns`) returns `Option.none()` both when a field is a scalar column and when `types.size > 1` (distinct struct Schemas across union variants), causing `lowerStep` (`sqlStatements.ts:508-532`) to fall through to the single-column write path.
- **Recommended fix:** Return a `Result` (or explicit failure) from `wholeColumns` when any union member declares the target (or an ancestor) as a struct while `types.size > 1`, refusing the heterogeneous whole-struct write with `SqlUnsupportedError` unless expanded across all members' columns.

### H9. `Sql.toCheck` / `Sql.toCheckExact` / `Drizzle.toCheck` reject rows accepted by `Schema.is` (while reporting `omitted: []`) for `isLessThan` on `NaN` (Postgres) and `str.*` checks on NUL strings (SQLite)

- **Claim:** `Sql.toCheck` / `Drizzle.toCheck` hold on exactly the rows the Schema accepts (and `Sql.toCheckExact` lists every check that cannot be faithfully represented in `omitted`).
- **Minimal counterexample:**
  1. `S = Schema.Struct({ x: Schema.Number.check(Schema.isLessThan(10)) })`: `Schema.is(S)({ x: Number.NaN })` returns **`true`** (Effect 4's `Order.Number` orders `NaN` below all numbers, matching `valueCheck.ts:13-14`). Yet `Sql.toCheckExact(S, { dialect: 'postgres' })` succeeds with `omitted: []` and emits `CHECK (((CASE WHEN ("x" = 'NaN'::float8) THEN NULL ELSE ("x" < 10) END)) IS TRUE)` (same for `Drizzle.toCheck`), which **rejects** `'NaN'::float8` on Postgres.
  2. `S = Schema.Struct({ s: Schema.String.check(Schema.isStartingWith('a')) })`: `Schema.is(S)({ s: 'a\u0000' })` returns **`true`**. Yet `Sql.toCheckExact(S, { dialect: 'sqlite' })` succeeds with `omitted: []` and emits `CHECK (((CASE WHEN instr("s", char(0)) > 0 THEN NULL ELSE (substr("s", 1, length('a')) COLLATE BINARY = 'a') END)) IS TRUE)` (same for `Drizzle.toCheck`), which **rejects** `'a\u0000'` on SQLite.
- **Cause:** `packages/metakit/src/schemaChecks.ts:57-100` lowers `isLessThan`/`isLessThanOrEqualTo` on `Schema.Number` (without requiring `Schema.Finite`) to `ord.lt`/`ord.lte` (which refuse `NaN`), and lowers `isStartingWith`/`isEndingWith`/`isIncluding`/`*CodePoints` on `Schema.String` (without requiring `Text.schema`/`noNul`) to `str.*` (which refuse NUL). `lowerCheckExact` (`packages/metakit/src/sqlStatements.ts:101`) wraps the conjunction in `(...) IS TRUE`, turning those `NULL` refusals into check failures while reporting `omitted: []`.
- **Recommended fix:** Either require `isFiniteNumber` before lowering `isLessThan`/`isLessThanOrEqualTo` (or include `NaN` in the lowered check) and require `isText` (`noNul`) before lowering `str.*` checks, reporting unchecked `Schema.Number`/`Schema.String` checks as `Refused`/`omitted` in `toCheckExact`.

### H10. Nested `num.mul` of `Schema.Finite` terms on Postgres triggers exponential subquery pull-up in `postgresProduct`, crashing Postgres with `out of memory` on a 4-factor product

- **Claim:** For every term `Sql.toValue` / `Sql.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives.
- **Minimal counterexample:** `Row = Schema.Struct({ id: Schema.String, f: Schema.NullOr(Schema.Finite) })`, row `{ id: 'r1', f: 2.0 }`, term `Num.mul(Num.mul(Num.mul(row.f, row.f), row.f), row.f)` (depth 3; also reproduces at depth 2 for `Num.mul(Num.mul(m, m), row.f)` where `m = Relation.min(row, Parts, p => p.x)`).
  - `Expr.evalResult` returns `16` (or `18`).
  - `Sql.toValue` succeeds, but executing the SQL on PGlite crashes Postgres with `out of memory` (and `Program terminated with exit(100)` for `(m * m) * f`).
- **Cause:** `packages/metakit/src/sqlBuilders.ts:176-188` (`postgresProduct`) uses nested derived tables `FROM (SELECT ... FROM (SELECT ...) AS "__m") AS "__m"` with no optimization fence. Postgres pulls up both subqueries, substituting `"__l"` and `"__r"` into `"__a"`/`"__b"` and substituting `"__a"`/`"__b"` ~18 times each into Dekker's `error` expression — multiplying AST size by ~100× per nesting level (`~10^6` expression nodes at depth 3).
- **Recommended fix:** Add `OFFSET 0` to each derived table in `postgresProduct` (`FROM (SELECT ... OFFSET 0) AS "__m"`). Verified on PGlite: `((f * f) * f) * f` returns `16` (for `f = 2`) and `0` (for `f = 1e-300`) instantaneously with `OFFSET 0`.

### H11. `Sql.toValue` on Postgres lowers an all-empty-list conditional (`Expr.when(b, { then: [], else: [] })`) to an untyped `CASE` that returns empty string `""` instead of `[]`

- **Claim:** For every term `Sql.toValue` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives.
- **Minimal counterexample:** `Row = Schema.Struct({ id: Schema.String, b: Schema.NullOr(Schema.Boolean) })`, row `{ id: 'r1', b: true }`, term `Expr.when(row.b, { then: [] as ReadonlyArray<string>, else: [] as ReadonlyArray<string> })`.
  - `Expr.evalResult` returns `[]`.
  - `Sql.toValue(..., { dialect: 'postgres' })` succeeds and emits `(CASE WHEN "b" THEN $1 WHEN NOT "b" THEN $2 END)` with `params: [[], []]`, which Postgres defaults to type `text` and returns **`""`** (an empty string, not an array).
- **Cause:** `packages/metakit/src/sqlLowering.ts:132-153` (`oneKind`) strips `'list:null'` when all non-null arms are lists, leaving `kinds.size === 0` (which passes) even when *every* arm is an untyped empty list `'list:null'`. Then `postgresType([], 'operand')` (`packages/metakit/src/sqlRender.ts:66-74`) returns `Option.none()`, leaving both `CASE` arms untyped.
- **Recommended fix:** In `oneKind` (`packages/metakit/src/sqlLowering.ts:138-147`), when `hasList` is true and `kinds.size === 0` (every non-null arm is `'list:null'`), refuse with `SqlUnsupportedError` because SQL has no element type for an all-empty-list conditional.

---

## What Held and Case Counts

All probes ran from `packages/metakit` via `npx tsx .rsound-sql2/<file>` against `node:sqlite`, `@electric-sql/pglite`, and `drizzle-orm` (without running `tsc`, tests, builds, or mutate):

| Probe | Scope | Cases / Comparisons | Outcome |
|---|---|---:|---|
| `probe-01-numbers.ts` | Arithmetic, `-0`, safe-int ends, float underflow, `NaN`/`Infinity`, `div`/`rem`/`mulScaled` (uncovered) | 384 | Held (0 issues) |
| `probe-01b-covered-numbers.ts` | Covered `num.neg`/`add`/`sub`/`mul`/`div`/`rem`/`mulScaled` on `int4`/`bigint`/`float8` | 330 | Found **H1** (6 PG `int4` errors); all other 25 expressions held |
| `probe-02-time.ts` | `time.startOfMonth`, `addMonths`, `addDays`, `daysBetween`, `overlaps` over 210 calendar-boundary rows (years 0000–10000, leap days, 1582, safe-int offsets, nulls, refusals) on SQLite + Postgres | 10,500 | Held (0 issues) |
| `probe-03-text-has-injection.ts`, `probe-03b-untyped-paths.ts` | Text collation (`COLLATE NOCASE` / `COLLATE RTRIM` on SQLite), lone surrogates, U+FFFD/U+FFFE/U+FFFF, GLOB metacharacters in `arr.has`, NUL, quotes/backslashes/semicolons/comments, untyped paths, foreign ops | 1,560 | Found **H2**, **H3**; all typed collation, lone-surrogate `arr.has` GLOB, and parameter-only injection checks held |
| `probe-04-related-folds.ts`, `probe-04b-drz-pg-and-reduce.ts` | `Relation.any`/`every`/`count`/`sum`/`min`/`max`/`reduce`, self-referential relations, empty & all-null relations, refusals inside `where`/`value`, custom aggregates (`Sql` + `Drizzle`, SQLite + Postgres), 2,050-row SQLite SUM overflow | 800+ | Found **H4**, **H5**; all 21 standard/self-ref/refusal-in-fold predicates held across all 4 engines |
| `probe-05-updates-options-checks.ts` | `Sql.toUpdate` / `Drizzle.toUpdate` / `Sql.toCheck` / `Sql.toWhere` on `NullOr(Option(Struct))`, `UndefinedOr(Option(Struct))`, nested `Option`, union tag writes, `Transition.replace`, `Schema.is` vs `toCheck` | 12 targeted scenarios | Found **H6**, **H7**, **H8**, **H9**; nested `Option` path construction, `optionalKey(Option(Struct))`, nullable-union tag writes, and overlapping/duplicate target rejection held |
| `probe-06-keyed-and-sets.ts`, `probe-06b-keyed-sets-deep.ts` | `Key.by` composite tuple, struct, nested struct, and boolean+int keys (`toKeyedTable`, `orderBy`, `toKeyWhere`, `toKeyedUpdate`), `Sets.of` reads and write refusals on SQLite + Postgres | 45 targeted checks | Held (0 issues; declared column order matched `Key.order`, injection keys parameterized, `Sets.of` direct and nested-in-struct writes refused) |
| `probe-07-samepath-partial-drizzle.ts` | Terms reading the same path twice (with and without `env` residualization), partial `env` (`Option.none()`, `Option.some()`, missing optional keys, `-0`, lone surrogates, injection strings), Drizzle list parameters across all 4 engines | 880 | Held (0 issues) |
| `probe-08-tocheck-inline-and-drizzle-update.ts`, `probe-08b-inline-subnormal.ts` | `Sql.toCheck` inline literals (`div`/`rem` by `0`, `5e-324`, quotes/backslashes/comments, negative literals), `Drizzle.toUpdate` with renamed SQL columns and tagged unions on SQLite + Postgres | 36 | Confirmed **H1** in `Sql.toCheck`; all other inline `toCheck` and `Drizzle.toUpdate` checks held |
| `probe-09a-fuzz-expr.ts` (seed `202612062`) | 450 random grammar expressions (`toWhere` 407 lowered, `toValue` 413 lowered, plus Drizzle) over edge-value rows & partial `env` on SQLite + Postgres | 14,217 | Found **H10**; 0 SQLite mismatches, 0 Drizzle mismatches, 0 refusal leaks, 0 SQL injections |
| `probe-09b-fuzz-updates-checks-and-deep.ts` (seed `202612063`) | 120 random transitions (`Sql.toUpdate` + `Drizzle.toUpdate`, SQLite + Postgres, with `whereId`, emits, `COLLATE NOCASE`, structs, unions) + 6 multi-rule `toCheckExact` Schemas | 1,650 | Confirmed **H7** across all 4 engines; all other update rows and all 70 `toCheck` rows held |
| `probe-10-*.ts`, `probe-11-edge-corners.ts` | `postgresProduct` OOM minimization + `OFFSET 0` verification; empty-list `Expr.when`; `Relation.reduce` NUL/NaN; `Drizzle.toCheck` | 15 | Found **H11**, minimized **H10**, confirmed **H2**/**H3**/**H9** on `reduce` and `Drizzle.toCheck` |
| **Total** | | **~30,420+ comparisons** | **11 Highs** |

### Claims that held cleanly outside the 11 Highs

- **Parameter-only lowering (no value interpolation):** Held across every `toWhere`, `toValue`, `toUpdate`, `toKeyWhere`, `toKeyedUpdate`, and `Drizzle.*` case tested, including values containing `'`, `"`, `\`, `;`, `--`, `/* */`, and `DROP TABLE`. NUL literals were refused before binding.
- **Calendar & time arithmetic (`time.*`):** Held across 10,500 boundary comparisons (years 0000–10000, leap years, 1582 transition, month-end clamping, safe-integer offsets, nulls, and refusals) on both SQLite and Postgres.
- **SQLite collation & `arr.has` lone-surrogate GLOB matching:** Held across `COLLATE NOCASE` and `COLLATE RTRIM` columns, lone surrogates (`\ud800`, `\udc00\ud800`), U+FFFD/U+FFFE/U+FFFF, and GLOB metacharacters (`*`, `?`, `[`, `]`, `[[]`) for typed Schema paths.
- **Three-valued logic, same-path-twice reads, and partial environments:** Held across 14,217 fuzzed expression comparisons and 880 targeted same-path/partial-env comparisons (including `Option.none()`, `Option.some()`, missing optional keys, `-0`, and lone surrogates in `env`).
- **Keyed tables & composite structured keys (`Key.by`):** Held on both SQLite and Postgres for tuple, struct, nested-struct, and boolean+int keys; `orderBy` matched `Key.order` in declared column order; `Sets.of` reads worked and direct/in-struct writes were refused.
- **Standard related-row folds (`any`, `every`, `count`, `min`, `max`) and self-referential relations:** Held across empty, all-null, mixed, and refusing-row relations on all four engines (`Sql`/`Drizzle` × SQLite/Postgres).
