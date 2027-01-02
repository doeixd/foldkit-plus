# Soundness review: the SQL and Drizzle readers

- **Date:** 2026-12-06
- **Reviewed at:** `53dbebc138d6b5577167da60a59691464687bfae`
- **Reviewer:** Gemini 4 Neon
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Area:** `@doeixd/metakit/sql` (`Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode`, `Sql.toCheck`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, custom aggregates through `renderAggregate` and `relatedSubquery`) and `@doeixd/metakit/drizzle` (`Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`).
- **Method:** Static audit of all SQL and Drizzle lowering/rendering modules followed by targeted edge-case probes (`packages/metakit/.rsound-sql/probe1-hypotheses.ts`, `probe2-related-and-text.ts`, `probe3-deep-edges.ts`, `probe4-subtle-corners.ts`, `probe7-verify-minimal.ts`) and three seeded generated searches (`probe5-generated-expr-search.ts`, seed `202612061`; `probe5b-adversarial-expr-search.ts`, seed `202612062`; `probe6-generated-update-check-keyed.ts`, seed `202612063`), executed against both SQLite (`node:sqlite`) and Postgres (`@electric-sql/pglite`), run one at a time via `npx tsx` inside `packages/metakit`.
- **Totals:** **15 Highs** across **14,147 concrete cases** (1,623 targeted + 7,263 generated expression + 3,794 adversarial expression/fold + 1,467 generated update/check/keyed).

---

## Highs

### H1 — `relatedSubquery` emits unparenthesized `NOT EXISTS (...)` for `Relation.every`, inverting or corrupting enclosing comparisons (`Opt.isNone`, `Opt.isSome`, `Eq.is`, `Eq.in`, `Eq.among`) in both `Sql` and `Drizzle` on SQLite and Postgres

- **Claim:** For every term `Sql.toWhere`, `Sql.toValue`, or `Drizzle.toWhere` lowers, running the SQL on SQLite and Postgres gives exactly what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String, b: Schema.NullOr(Schema.Boolean) })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Int })
  const rel = Relation.define({ name: 'c7', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row
  const every = Relation.every(P, rel, c => Ord.gt(c.v, 0))
  // Rows: p1 (b=null, child v=5 => every=true), p2 (b=true, child v=-1 => every=false)

  // 1) Eq.in(every, [true, false]):
  //    Expr.evalResult => true for p1 & p2  (expected ['p1', 'p2'])
  //    Sql.toWhere & Drizzle.toWhere (SQLite + Postgres) => []
  //    Generated SQL: ... AND (NOT EXISTS (SELECT 1 ...) IN (TRUE, FALSE))
  //
  // 2) Opt.isNone(every):
  //    Expr.evalResult => false for p1 & p2 (expected [])
  //    Sql.toWhere & Drizzle.toWhere (SQLite + Postgres) => ['p1', 'p2']
  //    Generated SQL: (NOT EXISTS (SELECT 1 ...) IS NULL)
  //
  // 3) Opt.isSome(every):
  //    Expr.evalResult => true for p1 & p2  (expected ['p1', 'p2'])
  //    Sql.toWhere & Drizzle.toWhere (SQLite + Postgres) => []
  //
  // 4) Eq.is(every, P.b):
  //    Expr.evalResult => false for p1 (true !== null) & p2 (false !== true) (expected [])
  //    Sql.toWhere & Drizzle.toWhere (SQLite + Postgres) => ['p1']
  //    Generated SQL: (NOT EXISTS (SELECT 1 ...) IS NOT DISTINCT FROM "b")
  ```
- **Cause:** `packages/metakit/src/sqlRender.ts:224-242` (`relatedSubquery`) returns `NOT EXISTS (SELECT 1 FROM ...)` for `every` (and `EXISTS (SELECT 1 FROM ...)` for `any`) without outer parentheses. In SQL, `IS NULL`, `IS NOT NULL`, `IS NOT DISTINCT FROM`, `=`, and `IN (...)` bind tighter than `NOT`, so `NOT EXISTS (...) IS NULL` parses as `NOT (EXISTS (...) IS NULL)` (`TRUE`), and `NOT EXISTS (...) IN (TRUE, FALSE)` parses as `NOT (EXISTS (...) IN (TRUE, FALSE))` (`FALSE`).
- **Recommended fix:** Wrap both arms of `relatedSubquery` (`packages/metakit/src/sqlRender.ts:224-242`) in outer parentheses: `(EXISTS (SELECT 1 ...))` and `(NOT EXISTS (SELECT 1 ...))`.

---

### H2 — Postgres float underflow crashes `arithmeticRefusal` in `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate`, `Drizzle.toWhere`, and `Drizzle.toUpdate`

- **Claim:** For every lowered term, Postgres agrees with `Expr.evalResult` (and `Sql.toUpdate` / `Drizzle.toUpdate` agree with `Transition.step`), including small finite float products that underflow to `0` in JavaScript.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
  const P = Path.forEnv({ row: Row }).row
  // Row: { x: 1e-200, y: 1e-200 }

  // 1) Opt.getOrElse(Num.mul(P.x, P.y), 0)
  //    Expr.evalResult => 0
  //    Sql.toValue / Drizzle.toWhere (postgres) => ERROR: value out of range: underflow
  //
  // 2) Eq.is(Num.mul(P.x, 1e-200), 0)
  //    Expr.evalResult => true
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (postgres) => ERROR: value out of range: underflow
  //
  // 3) Transition setting state.x = Num.mul(state.x, input.flt) with input.flt = 1e-200
  //    Transition.step => { x: 0 }
  //    Sql.toUpdate / Drizzle.toUpdate (postgres) => ERROR: value out of range: underflow
  ```
- **Cause:** `packages/metakit/src/sqlRefusal.ts:169-170` (`arithmeticRefusal`) computes `resultOutside = outsideSafe(wideArithmetic(ctx.dialect, args, left!, right!, operator))`. Whereas value lowering (`packages/metakit/src/sqlBuilders.ts:257-258`) guards Postgres float multiplication with `postgresFloatProduct`, `wideArithmetic` (`sqlBuilders.ts:148-157`) emits bare `("x" * "y")` for floats, which raises `value out of range: underflow` in Postgres whenever `|x| <= 2^53`, `|y| <= 2^53`, and `x * y` underflows `double precision`.
- **Recommended fix:** In `packages/metakit/src/sqlRefusal.ts:169-170`, when `ctx.dialect === 'postgres' && operator === '*' && !integerArithmetic(args)`, short-circuit small operands before forming the product: `(CASE WHEN abs(left) < 1 AND abs(right) < 1 THEN FALSE ELSE ((left * right) NOT BETWEEN -9007199254740991 AND 9007199254740991) END)`. A product with at least one operand `>= 1` cannot underflow `double precision`, and a product of two operands `< 1` cannot exceed `±(2^53 - 1)`, so this avoids both underflow and subqueries (working inside `CHECK` as well).

---

### H3 — `Num.neg` returns `-0` instead of `0` on Postgres float columns in `Sql.toValue`, `Sql.toUpdate`, and `Drizzle.toUpdate`

- **Claim:** Numbers normalize `-0` to `0`, so SQL evaluation and `UPDATE` agree with `Expr.evalResult` and `Transition.step`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ x: Schema.Finite })
  const P = Path.forEnv({ row: Row }).row
  // Row: { x: 0 } (or { x: -0 })

  // Expr.evalResult(Num.neg(P.x), { row: { x: 0 } })            => 0  (Object.is(v, -0) === false)
  // Sql.toValue(Num.neg(P.x), { dialect: 'postgres' })          => -0 (Object.is(v, -0) === true)
  // Sql.toValue(Opt.getOrElse(Num.neg(P.x), 0), { dialect: 'postgres' }) => -0
  // Sql.toUpdate / Drizzle.toUpdate setting state.x = Num.neg(state.x) writes -0 to Postgres
  ```
- **Cause:** `packages/metakit/src/sqlOperators.ts:299-303` emits `(- inner)` for non-integer `num.neg` without the `+ 0` normalization that `floatArithmetic` (`packages/metakit/src/sqlBuilders.ts:260`) applies to `+`, `-`, and `*`.
- **Recommended fix:** Emit `q`((- ${...}) + 0)`` in the non-integer branch of `num.neg` at `packages/metakit/src/sqlOperators.ts:302`.

---

### H4 — `Opt.getOrElse(null, null)` lowers to untyped `COALESCE(NULL, NULL)`, which Postgres types as `text`, crashing enclosing numeric, integer, and equality expressions

- **Claim:** Lowered expressions agree with `Expr.evalResult` on Postgres, including null literals in `null.coalesce`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Row: { n: 10 }

  // 1) Num.add(P.n, Opt.getOrElse(Expr.lit(null), Expr.lit(null)))
  //    Expr.evalResult => null
  //    Sql.toValue (postgres) => ERROR: GREATEST types text and bigint cannot be matched
  //
  // 2) Eq.is(P.n, Opt.getOrElse(Expr.lit(null), Expr.lit(null)))
  //    Expr.evalResult => false
  //    Sql.toValue / Sql.toWhere / Drizzle.toWhere (postgres)
  //      => ERROR: operator does not exist: integer = text
  ```
- **Cause:** `packages/metakit/src/sqlOperators.ts:229-240` lowers `null.coalesce(NULL, NULL)` to `COALESCE(NULL, NULL)`. Postgres resolves an all-NULL `COALESCE` to `text` rather than `unknown`. `If` (`sqlLowering.ts:230-231`) and `Match` (`sqlLowering.ts:295`) already collapse all-NULL arms to bare `NULL` for this exact reason, but `null.coalesce` does not.
- **Recommended fix:** In `packages/metakit/src/sqlOperators.ts:229-240`, when `isNullLit(args[0]!) && isNullLit(args[1]!)`, return `Result.succeed(q`NULL`)`.

---

### H5 — `Sql.toCheck` and `Drizzle.toCheck` emit invalid non-existent struct column names for checks inside `Schema.NullOr(Struct)`, `Schema.Option(Struct)`, and `Schema.optionalKey(Struct)`

- **Claim:** `Sql.toCheck` and `Drizzle.toCheck` hold on a flattened table for exactly the rows the Schema accepts (or refuse with `SqlUnsupportedError`).
- **Minimal counterexample:**
  ```ts
  const Inner = Schema.Struct({ zip: Schema.Int.check(Schema.isGreaterThan(0)) })
  const Outer = Schema.Struct({ addr: Schema.NullOr(Inner) })
  // (Same for Schema.Option(Inner) and Schema.optionalKey(Inner))

  // Sql.toCheck(Outer, { dialect: 'sqlite' | 'postgres' })
  //   => CHECK (((("addr" IS NULL) OR ("addr_zip" > 0))) IS TRUE)
  // SQLite CREATE TABLE t (addr_zip INTEGER, CHECK ...):  ERROR: no such column: "addr"
  // Postgres CREATE TABLE t (addr_zip INTEGER, CHECK ...): ERROR: column "addr" does not exist
  // Drizzle.toCheck(Outer, tableWithAddrZip): Failure(SqlUnsupportedError: table has no column "addr")
  ```
- **Cause:** `packages/metakit/src/exprRules.ts:255-264` (`guardNullable`) constructs the null-guard path with `ast: Option.none()`. Because `node.ast` is `None`, `nullTestOf` (`packages/metakit/src/sqlPresence.ts:51`) skips struct presence resolution and passes the struct path `['addr']` straight through as column `"addr"`, which does not exist on a flattened table.
- **Recommended fix:** Pass the enclosing nullable/optional struct AST to `guardNullable` in `packages/metakit/src/exprRules.ts:255-264, 283, 298, 319` so `nullTestOf` resolves it to a flattened presence column (e.g., `"addr_zip" IS NULL`), or refuses with `SqlUnsupportedError` when no presence column exists.

---

### H6 — `Sql.toCheck` and `Drizzle.toCheck` emit subqueries inside `CHECK (...)` for `Arr.has` on SQLite and on Postgres `Schema.Array(Schema.Number)`, producing rejected DDL

- **Claim:** `Sql.toCheck` and `Drizzle.toCheck` produce valid SQL `CHECK` expressions that hold on the rows the Schema accepts, or refuse with `SqlUnsupportedError`.
- **Minimal counterexample:**
  ```ts
  // 1) SQLite (any array element type):
  const S1 = Expr.refine(p => Arr.has(p.tags, 'admin'))(
    Schema.Struct({ tags: Schema.Array(Schema.String) }),
  )
  // Sql.toCheck(S1, { dialect: 'sqlite' }) emits CHECK (... EXISTS (SELECT 1 FROM ..., json_each(...) ...) ...)
  // SQLite CREATE TABLE => ERROR: subqueries prohibited in CHECK constraints

  // 2) Postgres (Schema.Array(Schema.Number), where nonFinite element hazard triggers unnest):
  const S2 = Expr.refine(p => Arr.has(p.nums, 1))(
    Schema.Struct({ nums: Schema.Array(Schema.Number) }),
  )
  // Sql.toCheck(S2, { dialect: 'postgres' }) emits CHECK (... EXISTS (SELECT 1 FROM unnest("nums") ...) ...)
  // Postgres CREATE TABLE => ERROR: cannot use subquery in check constraint
  ```
- **Cause:** `packages/metakit/src/sqlHas.ts:57-99` (`lowerHas`) never inspects `ctx.check === true`. It always emits `EXISTS (SELECT 1 ... json_each ...)` on SQLite, and emits `EXISTS (SELECT 1 FROM unnest(...))` on Postgres whenever `elementHazards(args[0]!).nonFinite` is true. Neither dialect permits subqueries in `CHECK` constraints.
- **Recommended fix:** In `packages/metakit/src/sqlHas.ts:57-99`, return `unsupported('arr.has: ... subquery in a CHECK')` whenever `ctx.check === true` and lowering requires a subquery (always on SQLite; on Postgres when `hazards.nonFinite` is true).

---

### H7 — `presence` in `sqlPresence.ts` selects a union-of-structs field as a leaf scalar column, crashing `Opt.isNone(row.box)` and `Sql.toUpdate` / `Drizzle.toUpdate` writes under nullable structs

- **Claim:** `Opt.isNone` on a nullable struct and `Sql.toUpdate` / `Drizzle.toUpdate` writes under a nullable struct test a real scalar presence column of the flattened table, or refuse with `SqlUnsupportedError`.
- **Minimal counterexample:**
  ```ts
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), a: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), b: Schema.String })
  const Box = Schema.Struct({ u: Schema.Union([VarA, VarB]), x: Schema.NullOr(Schema.Int), k: Schema.Int })
  const Row = Schema.Struct({ id: Schema.String, box: Schema.NullOr(Box) })
  const P = Path.forEnv({ row: Row }).row

  // Flattened table columns: (id, box_u__tag, box_u_a, box_u_b, box_x, box_k) — NO "box_u" column!
  // Sql.toWhere(Opt.isNone(P.box))
  //   => ("box_u" IS NULL)   // SQLite: no such column: "box_u"; Postgres: column "box_u" does not exist
  // Drizzle.toWhere(Opt.isNone(P.box), tbl) => Failure(table has no column "box_u")
  // Sql.toUpdate('t', writeBoxX, {})
  //   => UPDATE "t" SET "box_x" = ... WHERE ... AND NOT COALESCE(("box_u" IS NULL), FALSE)
  ```
- **Cause:** `packages/metakit/src/sqlPresence.ts:35-43` (`presence`) treats any non-nullable field where `Option.isNone(fieldsOf(field.type))` as a leaf scalar column. Because `fieldsOf` (`sqlPresence.ts:16-24`) returns `Option.none()` for multi-member unions of structs (`members.length !== 1`), `presence` stops at `u` and returns `['box', 'u']` even though `u` flattens into `box_u__tag`, `box_u_a`, `box_u_b` (and even when a valid scalar column `box_k` follows it).
- **Recommended fix:** In `packages/metakit/src/sqlPresence.ts:35-43`, when `present(field.type).some(SchemaAST.isObjects)` and `Option.isNone(fieldsOf(field.type))`, check `taggedUnion(present(field.type))` and use its required discriminant column `[...segments, tagged.tag]` if present, or continue scanning remaining fields instead of returning the non-existent struct-union path.

---

### H8 — `Sql` and `Drizzle` silently alias colliding column names (`a_b` vs `a.b`) inside related-row bodies (`SqlPiece.Each`)

- **Claim:** Lowering refuses two distinct paths that flatten to the same column name rather than reading one column for both fields.
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({
    parentId: Schema.String,
    a_b: Schema.Int,
    a: Schema.Struct({ b: Schema.Int }),
  })
  const rel = Relation.define({ name: 'colrel', parent: Parent, child: Child, foreignKey: c => c.parentId })
  const pred = Relation.any(Path.forEnv({ row: Parent }).row, rel, c => Eq.is(c.a_b, c.a.b))

  // Sql.toWhere(pred, { dialect: 'sqlite', table: 'nodes', relations: [[rel, { table: 'colchild', foreignKey: 'parentId' }]] })
  //   => Success: EXISTS (SELECT 1 FROM "colchild" WHERE ... AND (("colchild"."a_b" IS "colchild"."a_b")) IS TRUE)
  // Drizzle.toWhere(pred, pgNodes, ...) => Success (same tautology!)
  ```
- **Cause:** Outer `Column` pieces pass through `columnNames(...)` (`packages/metakit/src/sqlText.ts:87, 98` and `packages/metakit/src/drizzle.ts:128-130`), which detects and refuses collisions (`a_b` vs `a.b`). Related `Each` pieces bypass `columnNames` in both `packages/metakit/src/sqlText.ts:122` (`options.column(segments)`) and `packages/metakit/src/drizzle.ts:165` (`segments.join('_')`).
- **Recommended fix:** Create a per-relation `columnNames(...)` tracker in `renderRows` in both `sqlText.ts` and `drizzle.ts`, and route `SqlPiece.Each` through it.

---

### H9 — `lowerRows` allows `min` and `max` over non-numeric related columns, returning text or boolean values in SQLite and numeric-looking text in Postgres where `Expr.evalResult` refuses

- **Claim:** A term that `Expr.evalResult` refuses (`ill-typed`) must be refused by SQL lowering or make SQL fail / return `NULL`, never return a value.
- **Minimal counterexample:**
  ```ts
  // Node.Rows with fold: minFold / maxFold over Related('ch'), reading text column `s` or boolean column `b`:
  // Child row: { id: 'c1', pid: 'p1', s: '123', b: true }
  //
  // 1) related.min(s) on SQLite (s = 'hello' or '123'):
  //    Expr.evalResult => Failure(Refusal('ill-typed', 'rows.min: expected a number, got string'))
  //    Sql.toValue (sqlite) => 'hello' / '123'
  //
  // 2) related.min(s) on Postgres (s = '123'):
  //    Expr.evalResult => Failure(Refusal('ill-typed', 'rows.min: expected a number, got string'))
  //    Sql.toValue (postgres) => '123' (CAST('123' AS DOUBLE PRECISION) succeeds and passes finite check)
  //
  // 3) related.max(b) on SQLite (b = true):
  //    Expr.evalResult => Failure(Refusal('ill-typed', 'rows.max: expected a number, got boolean'))
  //    Sql.toValue (sqlite) => 1
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:319-379` (`lowerRows`) checks `isAlwaysInteger` for `sum` (line 328), but never verifies that `rows.value` is numeric for `min` or `max`. In `packages/metakit/src/sqlRender.ts:170-178`, SQLite's `"v" IN (9e999, -9e999)` is false for text and booleans, and Postgres's `CAST("v" AS DOUBLE PRECISION)` accepts numeric text strings.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:328-333`, refuse `min` and `max` over related rows unless `rows.value` has `operandKind(value)` in `['number', 'null']`.

---

### H10 — `Sql` and `Drizzle` lower `rows.reduce` over related rows when `op.claims.identity` is missing, returning a value where `Expr.evalResult` refuses

- **Claim:** A term that `Expr.evalResult` refuses must be refused by SQL lowering or fail in SQL, never return a value.
- **Minimal counterexample:**
  ```ts
  const noIdOp = Operation.define({ id: 'test.sumNoId', args: [Schema.Int, Schema.Int], returns: Schema.Int })
  const lower = OperationSql.lowerings(
    OperationSql.lowering(noIdOp, {
      sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
      postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
      aggregate: { sqlite: x => OperationSql.piece`SUM(${x})`, postgres: x => OperationSql.piece`SUM(${x})` },
    }),
  )
  // Node.Rows({ fold: reduceFold, over: Related('items'), value: Each('v'), op: noIdOp.descriptor })
  // Related row: { v: 7 }
  //
  // Expr.evalResult => Failure(Refusal('unsupported', 'rows.reduce: reduce has no operation or identity'))
  // Sql.toValue (sqlite & postgres) => (SELECT COALESCE((SUM("items"."v")), NULL) ...) => returns 7
  // Drizzle.toWhere(Eq.equals(reduce, 7), ...) => returns ['p1']
  ```
- **Cause:** `packages/metakit/src/sqlText.ts:192-193` and `packages/metakit/src/drizzle.ts:222-223` read `const identity = op.claims?.identity?.value` without checking that `op.claims?.identity` exists (nor that `op` claims `commutative`, `associative`, and `identity.side === 'both'`). `undefined` is lowered by `literal(undefined)` to `NULL` instead of returning `SqlUnsupportedError`.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts` (`lowerRows`) and/or `sqlText.ts:192` & `drizzle.ts:222`, refuse `rows.reduce` unless `op.claims?.commutative === true && op.claims.associative === true && op.claims.identity !== undefined && op.claims.identity.side === 'both'`.

---

### H11 — `oneKind` for `If` and `Match` ignores `'unknown'` arms (such as array/set columns), emitting heterogeneous `CASE` expressions that crash Postgres

- **Claim:** `Sql.toValue` refuses conditionals whose arms are different kinds of value (`sql.ts:166-168`), and lowered SQL executes consistently with `Expr.evalResult`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ b: Schema.Boolean, tags: Schema.Array(Schema.String), n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  const expr = wrap(Node.If({ cond: P.b.node, then: P.tags.node, otherwise: P.n.node }))
  // Row: { b: true, tags: ['a'], n: 5 }

  // Expr.evalResult => ['a']
  // Sql.toValue(expr, { dialect: 'postgres' })
  //   => Success: (CASE WHEN "b" THEN "tags" WHEN NOT "b" THEN "n" END)
  //   => Postgres EXEC: ERROR: CASE types text[] and integer cannot be matched
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:115-125` (`oneKind`) strips both `'null'` and `'unknown'` (`filter(kind => kind !== 'null' && kind !== 'unknown')`). Because `operandKind` returns `'unknown'` for list/set columns and untyped paths, mixing an array column with a number/text/boolean column produces `kinds.size === 1` and bypasses the check.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:115-125`, do not drop `'unknown'` when checking arm compatibility: refuse if any non-null arm has kind `'unknown'` alongside a known kind, or if two non-null arms do not share one known kind (or matching list element kind).

---

### H12 — `Sql.toUpdate` and `Drizzle.toUpdate` ignore `transition.suppliedSchema`, executing updates that `Transition.step` refuses with `Why.Supplied`

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes, or refuse.
- **Minimal counterexample:**
  ```ts
  const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const Input = Schema.Struct({ delta: Schema.Int })
  const t = Transition.make({
    state: State,
    input: Input,
    supplied: { secret: Schema.String },
    when: () => Expr.lit(true),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
  })

  // Transition.step(t, { id: 'a', n: 1 }, { delta: 2 })
  //   => Failure(Refused: "a supplied value is not a value of its Schema")
  // Sql.toUpdate('t7', t, { delta: 2 }, { dialect: 'sqlite' | 'postgres' }) => Success (updates row!)
  // Drizzle.toUpdate(t, { delta: 2 }, table, { dialect: 'postgres' | 'sqlite' }) => Success (updates row!)
  ```
- **Cause:** `packages/metakit/src/sqlStatements.ts:373-388` (`lowerUpdate`) validates `transition.inputSchema` (line 380) but never checks `transition.suppliedSchema` (contrast `packages/metakit/src/sqlKeyed.ts:247`, which refuses when `suppliedSchema` does not admit `{}`).
- **Recommended fix:** In `packages/metakit/src/sqlStatements.ts:373-388`, check `Option.exists(transition.suppliedSchema, schema => !Schema.is(schema)({}))` and fail with `SqlUnsupportedError` (or `Refused(Why.Supplied())`), matching `sqlKeyed.ts:247` and `transitionStep.ts:85-87`.

---

### H13 — `Sql.toUpdate` and `Drizzle.toUpdate` write raw unsorted/duplicate arrays into `Sets.of(...)` columns, diverging from `Transition.step` canonicalization

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes, or refuse; declared sets (`Sets.of`) hold deduplicated canonical elements after writes.
- **Minimal counterexample:**
  ```ts
  const State = Schema.Struct({ id: Schema.String, tags: Sets.of(Schema.String) })
  const Input = Schema.Struct({ tags: Schema.Array(Schema.String) })
  const t = Transition.make({
    state: State,
    input: Input,
    when: () => Expr.lit(true),
    apply: ({ state, input }) => [Transition.set(state.tags as any, input.tags as any)],
  })

  // Transition.step(t, { id: 'a', tags: new Set(['z']) }, { tags: ['b', 'a', 'a'] })
  //   => state.tags = Set { 'b', 'a' } (cardinality 2; Sets.count === 2)
  // Sql.toUpdate('t8', t, { tags: ['b', 'a', 'a'] }, { dialect: 'sqlite' })
  //   => UPDATE "t8" SET "tags" = json(?) WHERE ?   params: ['["b","a","a"]', 1] (cardinality 3!)
  // Sql.toUpdate('t8', t, { tags: ['b', 'a', 'a'] }, { dialect: 'postgres' })
  //   => UPDATE "t8" SET "tags" = $1 WHERE $2::boolean  params: [['b', 'a', 'a'], true] (cardinality 3!)
  ```
- **Cause:** `packages/metakit/src/sqlStatements.ts:430-461` (`lowerStep`) never consults `write.holds` when lowering a write's value, unlike `transitionStep.ts:126-132`, which routes `computedValue` through `write.holds.hold(...)` to deduplicate and canonicalize declared sets.
- **Recommended fix:** In `packages/metakit/src/sqlStatements.ts:430-461`, when `write.holds !== undefined`, either canonicalize literal arrays (normalizing lone surrogates, `-0`, sorting, and deduplicating as `canonicalizeSet` does) and refuse non-literal writes, or refuse writes to `Sets.of` / `Arr.keyed` targets with `SqlUnsupportedError`.

---

### H14 — `Sql.toUpdate` and `Drizzle.toUpdate` lower a write of `null` (`Option.none()`) to a `Schema.Option(Struct)` field as `SET "opt" = NULL` instead of its flattened columns (or refusing)

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes on flattened tables, or refuse with `SqlUnsupportedError`.
- **Minimal counterexample:**
  ```ts
  const Box = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const State = Schema.Struct({ id: Schema.String, opt: Schema.Option(Box) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.opt as any, null)],
  })

  // Transition.step(t, { id: '1', opt: Option.some({ a: 1, b: 2 }) }, {}) => { id: '1', opt: Option.none() }
  // Sql.toUpdate('opt_struct', t, {}, { dialect: 'sqlite' | 'postgres' })
  //   => UPDATE "opt_struct" SET "opt" = NULL WHERE ...
  // SQLite exec on flattened table (id, opt_a, opt_b) => ERROR: no such column: opt
  ```
- **Cause:** `packages/metakit/src/sqlStatements.ts:241` (`wholeColumns`) returns `Option.none()` when `Option.isSome(Path.optionInner(held))`. `lowerStep` (`sqlStatements.ts:436-460`) then falls through to the scalar-column branch and emits `SET "opt" = NULL` against a non-existent column.
- **Recommended fix:** In `packages/metakit/src/sqlStatements.ts:240-244, 436-460`, either expand `Option(Struct)` to its flattened columns (setting every column under it to `NULL` for `null`) or refuse whole writes to `Option(Struct)` with `SqlUnsupportedError`.

---

### H15 — `Sql.toUpdate` (`whereId` and `variantRefusal`) and `Drizzle.toUpdate` (`variantRefusal`) omit `COLLATE BINARY` on SQLite text columns, mutating wrong rows and wrong union variants under `COLLATE NOCASE` / `COLLATE RTRIM`

- **Claim:** `Sql.toUpdate` (including `whereId`) and `Drizzle.toUpdate` mutate only rows matching exact code-point identity and allowed union variants, agreeing with `Transition.step`.
- **Minimal counterexample:**
  ```ts
  // 1) whereId on SQLite COLLATE NOCASE:
  //    CREATE TABLE upd_nc (id TEXT COLLATE NOCASE PRIMARY KEY, n INTEGER);
  //    INSERT INTO upd_nc VALUES ('Alpha', 1);
  //    Sql.toUpdate('upd_nc', setN99, {}, { dialect: 'sqlite', whereId: { field: s => s.id, value: 'alpha' } })
  //    => UPDATE "upd_nc" SET "n" = CAST(? AS INTEGER) WHERE "id" = ? AND ?  params: [99, 'alpha', 1]
  //    Mutates row 'Alpha' to n = 99!
  //
  // 2) variantRefusal tagWrite on SQLite COLLATE NOCASE:
  //    u: Schema.Union([Open(_tag: 'Open', count), Closed(_tag: 'Closed', reason)])
  //    Row: u__tag = 'Open'; transition sets u._tag = 'open'
  //    Transition.step => Refused ('changes the variant of "u" from "Open" to "open"')
  //    Sql.toUpdate / Drizzle.toUpdate => NOT COALESCE("u__tag" = (?), FALSE)
  //    Overwrites u__tag to 'open'!
  //
  // 3) variantRefusal checks (NOT IN) on SQLite COLLATE NOCASE:
  //    u: Schema.Union([VarA(_tag: 'A', onlyUpper), Vara(_tag: 'a', onlyLower)])
  //    Row: u__tag = 'a', u_onlyUpper = NULL; transition sets u.onlyUpper = 99
  //    Transition.step => Refused ('is a field of the variant "A" only, and "u" holds the variant "a"')
  //    Sql.toUpdate / Drizzle.toUpdate => "u__tag" NOT IN (?)
  //    Overwrites u_onlyUpper to 99 on variant 'a'!
  ```
- **Cause:** `packages/metakit/src/sql.ts:273-277` (`whereId`) and `packages/metakit/src/sqlStatements.ts:173-192` (`variantRefusal`) emit plain `=` and `NOT IN` without `COLLATE BINARY` on SQLite text comparisons, unlike `textEqual`, `eq.in`, and `matchTarget`.
- **Recommended fix:** On SQLite, append `COLLATE BINARY` to text comparisons in `whereId` (`packages/metakit/src/sql.ts:273-277`, when `typeof value === 'string'`) and in `variantRefusal` (`packages/metakit/src/sqlStatements.ts:173-192`, for `tagWrite` and `checks` when comparing string tags).

---

## What held (and over how many cases)

Across **14,147 concrete cases** spanning SQLite (`node:sqlite`), Postgres (`@electric-sql/pglite`), `@doeixd/metakit/sql`, and `@doeixd/metakit/drizzle`, the following claims held with zero counterexamples outside the 15 Highs above:

1. **Core expression parity (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere` vs `Expr.evalResult`) — 7,263 generated cases (seed `202612061`, 260 random depth-3 terms × edge rows across both dialects) + 3,794 adversarial cases (seed `202612062`):**
   - Three-valued logic (`Bool.and`, `Bool.or`, `Bool.not`, `Expr.implies`) including refusal propagation under `AND`, `OR`, `NOT`, `Opt.isNone`, `Opt.isSome`, `Opt.getOrElse`, `Eq.is`, `Eq.equals`, `Eq.in`, `Eq.among` (including empty candidate lists with refusing needles), and `Match` (exhaustive, partial with `otherwise`, empty cases, and unmatched refusals).
   - `NULL` vs `Option.none()` vs `Option.some(...)` vs missing keys in `options.env` partial environments (unknown missing keys in partial `env` are safely refused as unbound paths rather than mis-lowered).
   - Safe integer ends (`±(2^53 - 1)`), Postgres `int4` (`-2^31 .. 2^31 - 1`) vs `int8`, `Num.add`, `Num.sub`, `Num.mul`, `Num.div` across all five rounding modes (`half-even`, `half-away-from-zero`, `floor`, `ceiling`, `toward-zero`) and both `onZero` policies (`null`, `refuse`), `Num.rem` (including `-2147483648 % -1` on Postgres `int4`), `Num.mulScaled` (shifts `-1`, `0`, `1`, `2`, `17`, inside and outside absorbing ops), and `NaN` / `±Infinity` screening in `Eq.*`, `Ord.*`, and arithmetic.
   - Text comparison, collation, lone surrogates, and NUL (162 `COLLATE NOCASE` SQLite cases + Postgres lone surrogate & astral cases): `Eq.is`, `Eq.equals`, `Eq.in`, `Eq.among`, `Str.lt`/`lte`/`gt`/`gte`, `Str.startsWith`, `Str.endsWith`, `Str.contains`, `Str.len` (code-point length), `Str.lowerAscii`, `Str.upperAscii`, `Str.trim`, `Str.concat`, and `Match` all agreed with `Expr.evalResult` on `COLLATE NOCASE` columns, astral characters (`😀` vs `\uFF00`), lone surrogates (`\uD800` vs `\uFFFD`), and NUL screening on SQLite.
   - `Arr.has`, `Arr.count`, `Arr.isEmpty`, and `Sets.*` reads (`Sets.has`, `Sets.count`, `Sets.isEmpty`) over `Schema.Array` (strings, ints, numbers, booleans) and `Sets.of` on both dialects, including lone surrogates in SQLite `json_each`, `U+FFFE`/`U+FFFF`, GLOB metacharacters (`[a]*?`), NUL elements (SQLite), and `NaN`/`Infinity` elements (Postgres).
   - Calendar operations (`Time.addDays`, `Time.daysBetween`, `Time.startOfMonth`, `Time.addMonths`, `Time.overlaps`) across 380 boundary cases including `EARLIEST_DAY` (`0001-01-01`), `LATEST_DAY` (`9999-12-31`), out-of-range days, leap years (`0004`, `1900`, `2000`, `2024`), month-end clamping (`0001-01-31 + 1m`, `2024-01-31 + 1m`, `2023-01-31 + 1m`, `9999-11-30 + 1m`), `1582-10-04`, and `±MAX_SAFE_INTEGER` month offsets, both standalone and inside `Opt.getOrElse`/`Opt.isNone`/`Eq.is`.
   - Related folds (`Relation.any`, `Relation.every` at top level, `Relation.count`, `Relation.sum`, `Relation.min`, `Relation.max`, and valid commutative-monoid `Relation.reduce` via `renderAggregate`) over empty, all-null, mixed, overflowing, and refusing related rows, self-referential relations, Drizzle tables with mapped JS/SQL column names, and parameter bind ordering on SQLite & Postgres (SQLite `related.sum` int64 overflow raises `integer overflow` rather than returning a wrong value).
2. **`Sql.toUpdate` and `Drizzle.toUpdate` vs `Transition.step` — 1,300 generated transition/row checks (seed `202612063`, 65 transitions × 5 edge rows × 2 dialects × 2 readers):**
   - Multi-column updates reading old values simultaneously, nullable struct field writes & whole struct replacements (`Rec.make` / `null`), discriminated union field writes & whole variant replacements, `Option` scalar writes, and conditional/unconditional `emits` (including refusing emit conditions and refusing emit fields on firing vs non-firing rows) all agreed with `Transition.step` outside H2, H3, H7, H12–H15.
3. **`Sql.toCheck` and `Drizzle.toCheck` vs `Schema.is` — 68 targeted + generated schema/row checks across SQLite and Postgres:**
   - Numeric bounds (`isGreaterThan`, `isLessThan`, `isBetween`, `isMultipleOf`), text checks (`isStartingWith`, `isEndingWith`, `isIncluding`, `isBetweenCodePoints`), array length (`isMinLength`), `Option`/`NullOr`/`optionalKey` scalar checks, non-null nested struct checks, `Expr.refine` cross-field checks, and tricky string literals (quotes, backslashes, semicolons, comment markers, lone surrogates) all held outside H5 and H6.
4. **Keyed tables (`Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`) — 126 targeted + generated checks across SQLite and Postgres:**
   - Composite tuple, struct, and nested-struct keys in declared `Key.by` column order (reordered relative to row declaration order, mixing text, int, and boolean) matched code-point/int/bool `ORDER BY` order, selected exact single rows via `toKeyWhere`, refused non-key values (e.g. lone surrogates), parameterized quotes/injection payloads, matched `Transition.step` on `toKeyedUpdate`, and failed via `PRIMARY KEY` `UNIQUE` constraint when a patch would create a duplicate key.
5. **SQL injection / parameter isolation — 28 adversarial payload checks across `Sql.toWhere`, `Sql.toUpdate` (`whereId`), `Sql.toKeyWhere`, `Sql.toCheck`, and `Drizzle.toWhere`:**
   - No parameterized lowering ever interpolated a value (`' OR '1'='1`, `'; DROP TABLE ...; --`, `a'b"c\d;e--f/*g*/h`, newlines, `$1`, `?`, `\'`) into SQL text; NUL bytes in string literals were refused across both dialects; `toCheck`'s `inlineLiteral` properly escaped quotes and preserved backslashes/comment markers inside string literals.
