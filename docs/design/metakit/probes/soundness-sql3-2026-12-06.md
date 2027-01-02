# Soundness Review: SQL and Drizzle Readers — Third Pass (Fresh, After Fixes)

- **Date:** 2026-12-06
- **Reviewed at:** `a4426b3e1` (verified unchanged in SQL/Drizzle source at `3c71b3033`, after second-pass fixes up to `44feee797`)
- **Reviewer:** Gemini 4 Neon (soundness review — fresh pass, no replay of `soundness-sql-2026-12-06.md` or `soundness-sql2-2026-12-06.md`)
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Area:** `@doeixd/metakit/sql` (`Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode`, `Sql.toCheck`, `Sql.toCheckExact`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `relatedSubquery`), `@doeixd/metakit/operation/sql` (`renderAggregate`), and `@doeixd/metakit/drizzle` (`Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`).
- **Method:** Full static audit of all SQL and Drizzle lowering/rendering modules followed by 9 probe scripts written to `packages/metakit/.rsound-sql3/` and executed one at a time via `npx tsx` inside `packages/metakit` against SQLite (`node:sqlite`), Postgres (`@electric-sql/pglite`), and `drizzle-orm` (7 targeted probes + 2 seeded generated searches: seed `2026120631` with 700 random grammar terms and seed `2026120632` with 140 random transitions, 5 multi-rule `toCheckExact` schemas, and composite `Key.by` tables).
- **Result:** **10 Highs** across **18,840+ concrete row-level comparisons** (plus **1,950 parameter-isolation / SQL-injection checks**).

---

## Highs

### H1. Postgres arithmetic crashes with `integer out of range` / `bigint out of range` on `Schema.Literals([ints])` and union-variant `Schema.Int` fields (`Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate`, `Drizzle.toWhere`, `Drizzle.toUpdate`)

- **Claim:** For every term a reader lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row (and `Sql.toUpdate` / `Drizzle.toUpdate` write what `Transition.step` writes), including safe-integer boundary values (`-2147483648`, `2147483647`, `±9007199254740991`).
- **Minimal counterexample:**
  ```ts
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), cnt: Schema.Int, big: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), s: Text.schema })
  const Row = Schema.Struct({
    id: Schema.String,
    phase: Schema.Union([VarA, VarB]),
    code: Schema.Literals([-2147483648, 0, 2147483647]),
    bigcode: Schema.Literals([-9007199254740991, 0, 9007199254740991]),
  })
  const P = Path.forEnv({ row: Row }).row
  // Postgres table: phase_cnt INTEGER, phase_big BIGINT, code INTEGER, bigcode BIGINT
  // Rows: r1 = { phase: { _tag: 'A', cnt: -2147483648, big: 9007199254740991 }, code: -2147483648, bigcode: 9007199254740991 }
  //       r2 = { phase: { _tag: 'A', cnt: 2147483647,  big: 2 },                code: 2147483647,  bigcode: 2 }

  // 1) Schema.Literals([ints]) — crashes EVEN UNCOVERED:
  //    Num.neg(P.code)                        => Expr.evalResult: 2147483648 | Sql.toValue / Drizzle.toWhere (PG): ERROR: integer out of range
  //    Num.add(P.code, P.code)                => Expr.evalResult: 4294967294 | Sql.toValue / Ord.gt(..., 0) (PG):  ERROR: integer out of range
  //    Eq.is(Num.mul(P.bigcode, P.bigcode), 4)=> Expr.evalResult: false/true | Sql.toWhere / Drizzle.toWhere (PG): ERROR: bigint out of range
  //    Sql.toUpdate writing Num.neg(state.code) on PG => ERROR: integer out of range
  //
  // 2) Union-variant Schema.Int fields (whose Path carries ast: Option.none()) — crashes in covered/refusal positions:
  //    Opt.getOrElse(Num.neg(P.phase.cnt), 0)       => Expr.evalResult: 2147483648 | Sql.toValue / Drizzle.toWhere (PG): ERROR: integer out of range
  //    Eq.is(Num.neg(P.phase.cnt), 2147483648)      => Expr.evalResult: true       | Sql.toWhere / Drizzle.toWhere (PG): ERROR: integer out of range
  //    Eq.is(Num.mul(P.phase.big, P.phase.big), 4)  => Expr.evalResult: Refusal/true | Sql.toWhere / Drizzle.toWhere (PG): ERROR: bigint out of range
  //    Sql.toUpdate / Drizzle.toUpdate setting state.phase.big = Num.mul(state.phase.big, state.phase.big) => ERROR: bigint out of range
  ```
- **Cause:**
  1. `packages/metakit/src/ops/integerTerm.ts:12-19` (`isIntAst`): checks `isInteger(ast)` (which requires `SchemaAST.isNumber`) and returns `false` for safe-integer `SchemaAST.Literal`s, while `maxAbsOfAst` (`packages/metakit/src/ops/kind.ts:315-322`) marks `Schema.Literals([ints])` as `isBoundedSafe`. As a result, `num.neg`, `exact`, and `wideArithmetic` skip both `numeric` widening and `safeOperand`, executing raw `int4`/`int8` arithmetic in Postgres.
  2. `packages/metakit/src/sqlOperators.ts:300-312` (`num.neg`) and `packages/metakit/src/sqlBuilders.ts:148-157, 250-317` (`wideArithmetic`, `floatArithmetic`, `exact`): when `isAlwaysInteger` / `integerArithmetic` is `false` (including union-variant `Schema.Int` fields where `Path` leaves `ast: Option.none()`), Postgres emits bare `(- "col") + 0`, `("col" + "col")`, and `("col" * "col")` in `covered` positions and `arithmeticRefusal`, which execute in `int4`/`int8` on Postgres integer columns and overflow.
- **Recommended fix:** Accept safe-integer `SchemaAST.Literal` in `isIntAst` (`packages/metakit/src/ops/integerTerm.ts:12-19`), and in Postgres non-integer-proven branches of `num.neg` (`sqlOperators.ts:311`), `wideArithmetic` (`sqlBuilders.ts:157`), and `floatArithmetic` (`sqlBuilders.ts:259`), cast operands to `double precision` (matching `postgresProduct` at `sqlBuilders.ts:187`) so an `int4`/`int8` column without a proven integer AST never overflows 32/64-bit integer arithmetic.

---

### H2. `variantRefusal` embeds `covered = true` RHS expressions unguarded inside `UPDATE ... WHERE`, crashing Postgres with `bigint out of range` (`Sql.toUpdate`, `Drizzle.toUpdate`)

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes (leaving rows whose step refuses unchanged), without aborting the update.
- **Minimal counterexample:**
  ```ts
  const V1 = Schema.Struct({ _tag: Schema.Literal(1), a: Schema.Int })
  const V2 = Schema.Struct({ _tag: Schema.Literal(2), b: Schema.Int })
  const State = Schema.Struct({ id: Schema.String, n: Schema.Int, u: Schema.Union([V1, V2]) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.u._tag as any, Num.mul(state.n, state.n))],
  })
  // Rows: r1 = { n: 9007199254740991, u: { _tag: 1, a: 10 } } (Transition.step => Refused(unsafe-integer))
  //       r2 = { n: 1,                u: { _tag: 1, a: 20 } } (Transition.step => Success)
  //
  // Both Sql.toUpdate('h4', t, {}, { dialect: 'postgres' }) and Drizzle.toUpdate(t, {}, tbl, { dialect: 'postgres' })
  // emit:
  //   UPDATE "h4" SET "u__tag" = CAST((CAST("n" AS numeric) * "n") AS bigint)
  //   WHERE $1::boolean AND NOT COALESCE((
  //     NOT COALESCE("u__tag" = (CAST((CAST("n" AS numeric) * "n") AS bigint)), FALSE)
  //     OR COALESCE((((CAST("n" AS numeric) * "n") NOT BETWEEN -9007199254740991 AND 9007199254740991)), FALSE)
  //   ), FALSE)
  // Postgres EXEC => ERROR: bigint out of range (aborts update even for valid row r2)
  ```
- **Cause:** `packages/metakit/src/sqlStatements.ts:535-541` (`lowerStep`) passes `kept.success.value` (lowered with `covered = true`, so `clampSafe` is omitted) into `variantRefusal`, and pushes `variant.success` into `refusals` before `kept.success.refused` inside a plain `OR`. Because `WHERE` evaluates `variantRefusal` on every row and Postgres does not short-circuit `OR` (and `variant.success` comes first anyway), `CAST((CAST("n" AS numeric) * "n") AS bigint)` evaluates on `r1` and raises `bigint out of range`.
- **Recommended fix:** In `packages/metakit/src/sqlStatements.ts:535-541`, when `kept.success.refused.length > 0` and `variant.success.length > 0`, combine them with `CASE WHEN ${kept.success.refused} THEN TRUE ELSE ${variant.success} END` (or pass the uncovered/clamped RHS to `variantRefusal`), so `variantRefusal` never evaluates an unguarded `covered` expression on a refusing row.

---

### H3. `If` and `Match` whose arms are non-literal expressions lowering to bare `NULL` emit untyped all-`NULL` `CASE` expressions, crashing Postgres (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** For every term `Sql.toWhere`, `Sql.toValue`, or `Drizzle.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.NullOr(Schema.Boolean),
    n: Schema.Int,
    s: Schema.NullOr(Schema.String),
  })
  const P = Path.forEnv({ row: Row }).row
  const allNull = Opt.getOrElse(Expr.lit(null) as any, Expr.lit(null) as any)

  // 1) Eq.is(P.n, Expr.when(P.b, { then: allNull, else: null }))
  //    (Also reproduces with nested Expr.when(P.b, { then: Expr.when(P.b, { then: null, else: null }), else: null }))
  //    Expr.evalResult => false
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) =>
  //      ("n" IS NOT DISTINCT FROM (CASE WHEN "b" THEN NULL WHEN NOT "b" THEN NULL END))
  //      ERROR: operator does not exist: integer = text
  //
  // 2) Num.add(P.n, Expr.when(P.b, { then: allNull, else: null }))
  //    Expr.evalResult => null
  //    Sql.toValue (PG) => ERROR: GREATEST types text and bigint cannot be matched
  //
  // 3) Eq.is(P.n, Expr.match(P.s, { a: allNull }))
  //    Expr.evalResult => false (for s = 'a')
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) =>
  //      ... ("n" IS NOT DISTINCT FROM (CASE "s" WHEN $2 THEN NULL END)) ...
  //      ERROR: operator does not exist: integer = text
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:263` (`If`) and `311-313` (`Match`) check `isNullLit(node)` on the unlowered AST nodes rather than checking whether the lowered arm SQL is bare `NULL` (`isBareNull`, as `null.coalesce` in `packages/metakit/src/sqlOperators.ts:96, 239` does). When an arm is `Opt.getOrElse(null, null)` or a nested all-`null` `If`/`Match`, `isNullLit` is `false` even though the arm lowers to bare `NULL`, producing an all-`NULL` `CASE` that Postgres types as `text`.
- **Recommended fix:** Export `isBareNull` from `sqlPieces.ts` (or `sqlBuilders.ts`) and check `isBareNull(t) && isBareNull(e)` in `If` (`sqlLowering.ts:263`) and `isBareNull` on all lowered arm/fallback SQL in `Match` (`sqlLowering.ts:311-328`) — preserving `Match`'s refusal/NUL guard on `on` when `otherwise` is absent or `on` may refuse.

---

### H4. Mixed integer/float array literals (`[1, 1.5]`) lose their Postgres array cast in `postgresType`, crashing `Arr.has` on `Sql` and `Drizzle` and turning array values into strings

- **Claim:** For every term `Sql.toWhere`, `Sql.toValue`, or `Drizzle.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, b: Schema.Boolean, i: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Postgres table: arr5 (id TEXT, b BOOLEAN, i INTEGER), row ('r1', TRUE, 1)

  // 1) Arr.has(Expr.lit([1, 1.5]), P.i)
  //    Expr.evalResult => true
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) =>
  //      COALESCE("i" = ANY($1), FALSE)   params: [[1, 1.5]]
  //      ERROR: invalid input syntax for type integer: "1.5"
  //
  // 2) Arr.has(Expr.lit([1, 1.5]), 1)
  //    Expr.evalResult => true
  //    Sql.toValue (PG) => (COALESCE($1::bigint = ANY($2), FALSE))   params: [1, [1, 1.5]]
  //      ERROR: invalid input syntax for type bigint: "1.5"
  //
  // 3) Sql.toValue(Expr.lit([1, 1.5]), { dialect: 'postgres' })
  //    Sql.toValue(Expr.when(P.b, { then: Expr.lit([1, 1.5]), else: Expr.lit([2, 2.5]) }), { dialect: 'postgres' })
  //    Expr.evalResult => [1, 1.5]
  //    Postgres returns the string "1,1.5" (typeof === 'string', isArray === false)
  ```
- **Cause:** `packages/metakit/src/sqlRender.ts:67-73` (`postgresType`) collects each non-null element's SQL type into a `Set` and requires `types.size === 1`. A numeric array containing both integers (`'bigint'`/`'integer'`) and floats (`'double precision'`) yields `types.size === 2` and returns `Option.none()`, omitting the `::double precision[]` cast. Postgres then infers the array type from `"i"` (`integer[]`) or `$1::bigint` (`bigint[]`) and rejects `"1.5"`, or defaults it to `text` in `SELECT`/`CASE`.
- **Recommended fix:** In `packages/metakit/src/sqlRender.ts:67-73`, when every element type in `types` is numeric (`'integer'`, `'bigint'`, `'double precision'`) and `'double precision'` is present, return `Option.some('double precision[]')` (and for `{'integer', 'bigint'}`, `Option.some('bigint[]')`).

---

### H5. `Sql.toValue` on Postgres emits untyped parameters for standalone array literals (string, empty, and all-null arrays) and for `If`/`Match` over string-array literals, returning flattened `text` strings instead of arrays

- **Claim:** For every term `Sql.toValue` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, b: Schema.Boolean, s: Schema.String })
  const P = Path.forEnv({ row: Row }).row
  // Row: { id: 'r1', b: true, s: 'a' }

  // 1) Sql.toValue(Expr.lit(['a', 'b']), { dialect: 'postgres' })
  //    Expr.evalResult => ['a', 'b']
  //    PG SQL: $1 (no ::text[]) => returns "a,b" (string!)
  //
  // 2) Sql.toValue(Expr.lit([]), { dialect: 'postgres' })
  //    Sql.toValue(Expr.lit([null]), { dialect: 'postgres' })
  //    Expr.evalResult => [] / [null]
  //    PG SQL: $1 => returns "" (empty string!)
  //
  // 3) Sql.toValue(Expr.when(P.b, { then: Expr.lit(['a', 'b']), else: Expr.lit(['c']) }), { dialect: 'postgres' })
  //    Sql.toValue(Expr.match(P.s, { a: Expr.lit(['a', 'b']), b: Expr.lit(['c']) }), { dialect: 'postgres' })
  //    Expr.evalResult => ['a', 'b']
  //    PG SQL: (CASE WHEN "b" THEN $1 WHEN NOT "b" THEN $2 END) => returns "a,b" (string!)
  ```
- **Cause:**
  1. `packages/metakit/src/sqlPieces.ts:166-169` (`castByValue`) returns `false` for string arrays (`value.every(each => each === null || typeof each !== 'string')`), and `packages/metakit/src/sqlLowering.ts:203` (`Lit`) does not apply `markUntyped`, leaving standalone `Lit(['a', 'b'])` without `::text[]`.
  2. `packages/metakit/src/sqlBuilders.ts:39-47` (`typedArm`) casts scalar `boolean`/`number`/`string` literals in `CASE` arms on Postgres, but omits array literals (`text[]`), so `If`/`Match` over string-array literals default to `text`.
  3. Standalone `Lit([])` and `Lit([null])` have no element type in Postgres (`postgresType` returns `Option.none()`), yet `Sql.toValue` lowers them as bare `$1` instead of refusing (whereas all-empty-list `If`/`Match` was refused in pass 2 H11).
- **Recommended fix:** Cast non-empty string arrays to `text[]` in `typedArm` (`sqlBuilders.ts:39-47`) and when rendering standalone `Lit` values in `Sql.toValue` (or in `castByValue` at `sqlPieces.ts:166-169` for non-empty string arrays, unless constrained by an enum array column); refuse standalone empty or all-null array literals in `Sql.toValue` on Postgres when no element type is known.

---

### H6. `relatedSubquery` foreign-key joins omit `COLLATE BINARY` on SQLite, matching wrong rows on `COLLATE NOCASE` / `COLLATE RTRIM` tables (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** Text comparison and relation joins match exact code-point identity on SQLite, so lowered `Relation.any`, `every`, `count`, `sum`, `min`, `max`, and `reduce` agree with `Expr.evalResult`.
- **Minimal counterexample:**
  ```ts
  // SQLite tables:
  //   CREATE TABLE p_nc (id TEXT COLLATE NOCASE, v INTEGER);
  //   CREATE TABLE c_nc (id TEXT PRIMARY KEY, pid TEXT COLLATE NOCASE, x INTEGER);
  //   INSERT INTO p_nc VALUES ('Alpha', 1);
  //   INSERT INTO c_nc VALUES ('c1', 'alpha', 5);
  // (Also reproduces on composite FKs `comp_c.fk1 = comp_p.k1 AND comp_c.fk2 = comp_p.k2`,
  //  and on self-referential relations `tree_nc` where `parent_id = 'root'` joins `id = 'Root'`.)
  const pred = Relation.any(P, rel, c => Ord.gt(c.x, 0))

  // Expr.evalResult on { id: 'Alpha', v: 1 } (no child with pid === 'Alpha') => false
  // Sql.toWhere(pred, { dialect: 'sqlite', table: 'p_nc', relations: [[rel, { table: 'c_nc', foreignKey: 'pid' }]] })
  //   => (EXISTS (SELECT 1 FROM "c_nc" WHERE "c_nc"."pid" = "p_nc"."id" AND (("c_nc"."x" > CAST(? AS INTEGER))) IS TRUE))
  //   => selects ['Alpha']!
  // Drizzle.toWhere(pred, sqP, { dialect: 'sqlite', relations: [[rel, { table: sqC, foreignKey: sqC.pid }]] })
  //   => selects ['Alpha']!
  // Relation.count => returns 1 instead of 0; Relation.sum on composite FK => returns 150 instead of 50.
  ```
- **Cause:** `packages/metakit/src/sqlText.ts:176-181` and `packages/metakit/src/drizzle.ts:273-279` emit bare `=` for related-table foreign-key join predicates without `COLLATE BINARY` on SQLite.
- **Recommended fix:** On SQLite, emit `COLLATE BINARY =` in the foreign-key join predicates in `packages/metakit/src/sqlText.ts:179` (`${quoteIdent(alias)}.${quoteIdent(fk)} COLLATE BINARY = ${quoteIdent(outer)}.${quoteIdent(pkCols[i]!)}`) and `packages/metakit/src/drizzle.ts:276` (`sql\`${left} COLLATE BINARY = ${ownCols[i]!}\``). In SQLite `COLLATE BINARY` is a no-op on non-text values (`INTEGER`, `REAL`, `NULL`) and pins text joins to exact code-point equality.

---

### H7. `Match` on an untyped `Path` omits `COLLATE BINARY` on SQLite, matching wrong cases on `COLLATE NOCASE` / `COLLATE RTRIM` columns (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** Text comparison in `Match` uses exact code-point identity on SQLite, and a term `Expr.evalResult` refuses (`unmatched`) must not match a case or select a row.
- **Minimal counterexample:**
  ```ts
  // SQLite: CREATE TABLE h6_m (id TEXT PRIMARY KEY, s TEXT COLLATE NOCASE);
  //         INSERT INTO h6_m VALUES ('r1', 'alpha'), ('r2', 'Alpha');
  const P = Path.of<{ readonly row: { readonly id: string; readonly s: string } }>().row
  const expr = Expr.match(P.s, { Alpha: true })

  // Expr.evalResult(expr, { row: { id: 'r1', s: 'alpha' } }) => Failure(Refusal('unmatched'))
  // Sql.toWhere(expr, { dialect: 'sqlite' })
  //   => (CASE WHEN instr("s", char(0)) > 0 THEN NULL ELSE (CASE "s" WHEN ? THEN ? END) END)
  //   => selects BOTH ['r1', 'r2']!
  // Drizzle.toWhere(expr, sqTbl, { dialect: 'sqlite' })
  //   => selects BOTH ['r1', 'r2']!
  ```
- **Cause:** `packages/metakit/src/sqlRefusal.ts:348-349` (`matchTarget`) appends `COLLATE BINARY` only when `needleKind(on) === 'text'`. An untyped `Path` has `needleKind(on) === 'unknown'`, yet `Match` (`packages/metakit/src/sqlLowering.ts:302-339`) lowers it without `COLLATE BINARY` even though all `Node.Match` case labels are strings.
- **Recommended fix:** In `packages/metakit/src/sqlRefusal.ts:348-349`, emit `q\`(${sql} COLLATE BINARY)\`` on SQLite whenever `needleKind(on) === 'text' || needleKind(on) === 'unknown'` (or refuse `Match` when `needleKind(on) === 'unknown'`).

---

### H8. Related-row `Each` paths omit the tuple-position (`POSITION`) refusal check, emitting invalid SQL column names (`"c"."pair_0"`) instead of `SqlUnsupportedError`

- **Claim:** Reading a tuple/list position (`pair.0`) is refused by SQL lowering (`SqlUnsupportedError`) because SQL holds lists and tuples in a single column, matching outer `Column` paths.
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    pair: Schema.Tuple([Schema.Int, Schema.Int]),
  })
  const rel = Relation.define({ name: 'tup_kids', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row
  const pred = Relation.any(P, rel, c => Ord.gt((c.pair as any)[0], 0))

  // Outer path `P.pair[0]` => Failure(SqlUnsupportedError: arr.at: "row.pair.0" reads a position of a list or tuple...)
  // Related path `c.pair[0]`:
  //   Sql.toWhere(pred, { dialect: 'sqlite', table: 'p', relations: [[rel, { table: 'c', foreignKey: 'pid' }]] })
  //   => Success: (EXISTS (SELECT 1 FROM "c" WHERE "c"."pid" = "p"."id" AND (("c"."pair_0" > CAST(? AS INTEGER))) IS TRUE))
  //   Executing against table `c(id, pid, pair)` crashes: no such column: c.pair_0
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:205-215` (the `bound !== undefined` branch of `Path`) checks `segments.length === 0` and `holdsStruct`, but omits the `POSITION.test(segment)` guard that outer `Column` paths enforce at `packages/metakit/src/sqlLowering.ts:231-235`.
- **Recommended fix:** Add the `if (segments.some(segment => POSITION.test(segment))) return unsupported(...)` guard to the `bound !== undefined` branch at `packages/metakit/src/sqlLowering.ts:205-215`.

---

### H9. Core operators (`ord.*`, `str.*`, `arr.count`, `arr.isEmpty`, `bool.not`) do not validate operand kinds against path Schemas, lowering `ill-typed` terms that `Expr.evalResult` refuses into SQL that returns values and selects rows

- **Claim:** A term `Expr.evalResult` refuses (`ill-typed`) must be refused by SQL lowering or make SQL fail / return `NULL`, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, s: Schema.String, n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Row: { id: 'r1', s: '[1,2,3]', n: 12345 }

  // 1) Ord.lt(P.s as any, 'z' as any)
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toWhere / Drizzle.toWhere (BOTH Postgres and SQLite) => selects ['r1']!
  //    Sql.toValue => true (PG) / 1 (SQLite)
  //
  // 2) Eq.equals(Arr.count(P.s as any), 3)  /  Sql.toValue(Arr.count(P.s as any))
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toWhere / Drizzle.toWhere (SQLite) => selects ['r1']!
  //    Sql.toValue (SQLite: json_array_length("s")) => 3 (and Arr.isEmpty(P.s) => 0)
  //
  // 3) Eq.equals(Str.len(P.n as any), 5)  /  Str.startsWith(P.n as any, '1')  /  Bool.not(P.n as any)
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toWhere / Sql.toValue (SQLite) => length("n") = 5 (selects 'r1'), startsWith = 1, not = 0
  ```
- **Cause:** `packages/metakit/src/sqlOperators.ts` checks `sameKind` only for `eq.*`, `null.coalesce`, and `arr.has` (and `isAlwaysInteger` for `time.*`/`num.div`/`num.rem`/`num.mulScaled`), but does not reject mismatched operand kinds in `ord.*` (`sqlBuilders.ts:321-338`), `str.*` (`sqlOperators.ts:248-288, 377-417`), `arr.count`/`arr.isEmpty` (`sqlOperators.ts:418-433`), or `bool.*` (`sqlOperators.ts:101-135`), even though `mayRefuse` (`sqlShapes.ts:132-170`) already identifies those exact mismatches as refusable (`ill-typed`).
- **Recommended fix:** Reject typed operands whose known `operandKind` disagrees with the operator's domain (requiring `'number' | 'null'` for `ord.*`/`num.*`, `'text' | 'null'` for `str.*`, `'boolean' | 'null'` for `bool.*`, and `isArrayRead` for `arr.count`/`arr.isEmpty` when a Schema AST or literal is present) with `SqlUnsupportedError`, matching `lowerRows` at `packages/metakit/src/sqlLowering.ts:366-373`.

---

### H10. Postgres `Relation.min`, `Relation.max`, `Num.min`, `Num.max` (and float column reads) return `-0` instead of `0` when a `DOUBLE PRECISION` column holds `'-0.0'::float8`

- **Claim:** Numbers normalize `-0` to `0`, so running lowered SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  // Postgres:
  //   CREATE TABLE negz_p (id TEXT PRIMARY KEY, f DOUBLE PRECISION);
  //   CREATE TABLE negz_c (id TEXT PRIMARY KEY, pid TEXT, v DOUBLE PRECISION);
  //   INSERT INTO negz_p VALUES ('p1', '-0.0'::float8);
  //   INSERT INTO negz_c VALUES ('c1', 'p1', '-0.0'::float8);
  //
  // Expr.evalResult normalizes `-0` on read (`normalizeRead` in ops/eval.ts:18):
  //   Expr.evalResult(Relation.min(P, rel, c => c.v), ...) => 0  (Object.is(v, -0) === false)
  //   Expr.evalResult(Relation.max(P, rel, c => c.v), ...) => 0  (Object.is(v, -0) === false)
  //   Expr.evalResult(Num.min(P.f, 1), ...)                => 0  (Object.is(v, -0) === false)
  //   Expr.evalResult(Num.max(P.f, -1), ...)               => 0  (Object.is(v, -0) === false)
  //
  // Sql.toValue(..., { dialect: 'postgres' }) returns:
  //   Relation.min(P, rel, c => c.v) => -0 (Object.is(v, -0) === true)   [emits MIN("v")]
  //   Relation.max(P, rel, c => c.v) => -0 (Object.is(v, -0) === true)   [emits MAX("v")]
  //   Num.min(P.f, 1)                => -0 (Object.is(v, -0) === true)   [emits CASE WHEN "f" <= $1 THEN "f" ...]
  //   Num.max(P.f, -1)               => -0 (Object.is(v, -0) === true)   [emits CASE WHEN "f" >= $1 THEN "f" ...]
  ```
- **Cause:** `packages/metakit/src/sqlRender.ts:278` (`relatedSubquery` for `min`/`max`) emits bare `MIN("v")` / `MAX("v")` without `+ 0` on Postgres, and `packages/metakit/src/sqlLowering.ts:238` reads non-integer float columns without normalizing `-0` (`"col" + 0`), unlike `floatArithmetic` (`sqlBuilders.ts:260`) and `num.neg` (`sqlOperators.ts:311`) which add `+ 0` to clear `-0`.
- **Recommended fix:** In `packages/metakit/src/sqlRender.ts:278`, normalize Postgres `min`/`max` results with `(${fold.toUpperCase()}("v") + 0)`, and in `Sql.toValue` on Postgres normalize non-integer numeric results (`operandKind(node) === 'number' && !isAlwaysInteger(node)`) with `(${sql} + 0)` so `-0` never leaks from a `DOUBLE PRECISION` column.

---

## What Held and Case Counts

All probes ran from `packages/metakit` via `npx tsx .rsound-sql3/<file>` against `node:sqlite`, `@electric-sql/pglite`, and `drizzle-orm` (no `tsc`, no test runner, no `mutate`, no build):

| Probe | Scope | Cases / Comparisons | Outcome |
|---|---|---:|---|
| `probe-01-targeted-hypotheses.ts` | PG all-null `CASE`, SQLite `relatedSubquery` `COLLATE NOCASE` (`Sql` + `Drizzle`), SQLite `Arr.has` `COLLATE NOCASE` needle, SQLite untyped `Match` `COLLATE NOCASE`, related tuple `c.pair[0]`, PG `variantRefusal` `covered=true` overflow, duplicate/overlapping writes, `toKeyedUpdate` lone surrogate & empty set, ill-typed operands | 23 scenarios (~80 row checks) | Found **H2**, **H3**, **H6**, **H7**, **H8**, **H9**; SQLite `Arr.has` `COLLATE NOCASE` needle, `Transition.make` duplicate/overlap rejection, and `toKeyedUpdate` key validation held |
| `probe-02-deep-audit.ts` | Combined absence (`NullOr(Option)`), `Option(Box)` whole writes, `toCheckExact` (`Expr.refine` + built-in checks, `isBetween`, `Drizzle.toCheck`, doubly-nested `NullOr(Struct)`, `isMultipleOf`), 3-limb SQLite + BIGINT PG `Relation.sum` (13 boundary groups incl. 2,050-row 1,025-cancel/overflow/carry), `renderAggregate` param order + injection identity + filtered refusal, `num.rem` PG `int4`, `num.div`, `num.mulScaled` (`shift = -12..24`), `time.*`, subnormals | 54 checks (~260 row checks) | **All 54 held (0 failures)** |
| `probe-03-more-corners.ts` | `toCheckExact` (`NullOr`/`Option`/`optionalKey` + `isBetween`/`isBetweenCodePoints`/`isLessThan`), `Arr.has` (`[]`, `[null]`, mixed, lone surrogates), `Sets.of` in `NullOr(Struct)`/Union/Struct writes, composite FK `COLLATE NOCASE`, foreign op arg used twice & reordered + total op returning `NaN`, `Sql.toUpdate` swap/`whereId=null`/guard refusal, refusals inside `min`/`max`/`every`/`count`/`any` | 56 checks (~280 row checks) | Confirmed **H6** on composite FKs; all other 55 checks held |
| `probe-04-case-arrays-and-drizzle.ts` | PG `CASE` array types (`int4[]` vs `float8[]` vs `bigint[]`), Drizzle array params (`'`, `\`, `{x,y}`, `$1`, `?`, `[]`), Unicode whitespace (`\u00A0`, `\v`, `\f`) in `str.trim`, non-ASCII in `lowerAscii`/`upperAscii`, astral `str.lt`/`str.len` | 49 checks (~147 row checks) | Surfaced **H4**/**H5**; all 48 other array-CASE, Drizzle escaping, and Unicode checks held |
| `probe-05-pg-array-typing.ts` | PG `Lit([1, 1.5])`, `Lit([])`, `Lit([null])`, `Lit(['a', 'b'])`, `If`/`Match` string & mixed numeric array literals, `Arr.has(lit([1, 1.5]), P.i)` (`Sql` + `Drizzle`), `Sql.toUpdate` array writes | 13 checks | Confirmed **H4** and **H5**; `Sql.toUpdate` array writes and `Arr.has(lit(['a', 'b']), ...)` held |
| `probe-06-fuzz-expr-and-folds.ts` (seed `2026120631`) | 700 random grammar terms (depth 1–3; `toValue` 655×2, `toWhere` 320×2, `Drizzle.toWhere` 320×2) over 6 edge-value rows (`COLLATE NOCASE`, `NaN`, `±Inf`, `int4`/`bigint` safe ends, subnormals, NUL, astral, quotes, calendar ends, empty/all-null/mixed/refusing child rows) and 3 partial environments (incl. `Option.none()`, missing optional key, `-0`, injection payload) | **15,540 row comparisons** + **1,950 injection checks** | **0 failures** |
| `probe-07-fuzz-updates-checks-keyed.ts` (seed `2026120632`) | 140 random transitions (`Sql.toUpdate` + `Drizzle.toUpdate`, 490 lowered updates × 5 edge rows with `COLLATE NOCASE`, `whereId`, nullable structs, unions, `Option`, conditional/unconditional `emits`, refusals) + 5 multi-rule `toCheckExact` schemas + reordered nested composite `Key.by` table (`toKeyedTable`/`orderBy`/`toKeyWhere`/`toKeyedUpdate`) | **2,450 update comparisons** + **49 check comparisons** + **22 keyed comparisons** | **0 failures** |
| `probe-08-dark-corners.ts` | PG `'-0.0'::float8` in `Relation.min`/`max`, `Num.min`/`max`/`abs`/`neg`; PG `int4`/`bigint` arithmetic on union-variant `Schema.Int` fields & `Schema.Literals([ints])` (`toValue`/`toWhere`/`toUpdate`/`Drizzle`); SQLite `Match` lone-surrogate/quote/empty labels; SQLite self-ref `COLLATE NOCASE` relation | 23 checks | Found **H1**, **H10**; confirmed **H6** on self-ref; SQLite `Match` lone-surrogate/quote/empty labels held |
| `probe-09-verify-all-highs.ts` | End-to-end minimal reproduction of H1–H10 across `Sql` and `Drizzle` on SQLite and Postgres | 25 checks | Confirmed all 10 Highs |
| **Total** | | **18,840+ row comparisons (+ 1,950 injection checks)** | **10 Highs** |

### Claims that held cleanly outside the 10 Highs

- **Parameter-only lowering (no SQL value interpolation):** Held across all 1,950 fuzzed injection checks and targeted tests (`'`, `"`, `\`, `;`, `--`, `/* */`, `$1`, `?`, `{x,y}`, `DROP TABLE`) across `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate` (`whereId` + writes + emits), `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `renderAggregate` (including injection identity values), and `Drizzle.toWhere` / `Drizzle.toUpdate`.
- **SQLite 3-limb `Relation.sum` and Postgres `BIGINT` `Relation.sum`:** Held across all 13 boundary groups including 2,050-row 1,025×`±MAX_SAFE_INTEGER` cancellation, exact `±MAX_SAFE_INTEGER` limb carries, `±(MAX_SAFE_INTEGER + 1)` refusal, empty, and all-null relations.
- **Core expression parity, three-valued logic, same-path-twice reads, and partial environments:** Held across all 15,540 fuzzed comparisons (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere` on SQLite and Postgres), including `num.div` (all 5 rounding modes), `num.rem` (incl. `-2147483648 % -1` on PG `int4`), `num.mulScaled` (`shift = -12..24`), `time.*`, `str.*` (Unicode whitespace, non-ASCII ASCII-casing, astral order/length), `arr.has`/`arr.count`/`sets.*`, `renderAggregate` parameter ordering, and refusals inside folds (`any`, `every`, `count`, `min`, `max`, `reduce`).
- **`Sql.toCheckExact` / `Drizzle.toCheck` vs `Schema.is`:** Held across all tested `NullOr`/`Option`/`optionalKey` wrappers, `isBetween`/`isLessThan`/`isLessThanOrEqualTo` on Postgres `NaN`/`±Infinity`, `isMultipleOf`, `isBetweenCodePoints`/`isStartingWith` on SQLite `Schema.String` (correctly reported in `omitted`) vs `Text.schema`, doubly-nested `NullOr(Struct)`, `Expr.refine` + built-in check combinations, and array length checks.
- **Keyed tables (`toKeyedTable`, `orderBy`, `toKeyWhere`, `toKeyedUpdate`):** Held on both SQLite and Postgres for reordered composite struct + nested struct + bool/int/text `Key.by` declarations, matching `Key.order`, exact selection, injection parameterization, and `Transition.step` parity.
- **Standard `Sql.toUpdate` / `Drizzle.toUpdate` vs `Transition.step`:** Held across all 2,450 fuzzed comparisons (including `Option(Box)` whole writes, `Sets.of` refusal inside `NullOr(Struct)`/Union/Struct, `whereId: null`, column swaps, guard refusals, and conditional/unconditional emit refusals) outside H1 and H2.
