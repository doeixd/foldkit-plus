# Soundness Review: SQL and Drizzle Readers — Fifth Pass (Fresh, After Fixes)

- **Date:** 2026-12-06
- **Reviewed at:** `473994b95` (SQL/Drizzle source unchanged since fourth-pass fixes `4a61819cd` / `e7879441f`)
- **Reviewer:** Gemini 4 Neon (soundness review — fresh pass, no replay of `soundness-sql-2026-12-06.md`, `soundness-sql2-2026-12-06.md`, `soundness-sql3-2026-12-06.md`, or `soundness-sql4-2026-12-06.md`)
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Area:** `@doeixd/metakit/sql` (`Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode`, `Sql.toCheck`, `Sql.toCheckExact`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `relatedSubquery`), `@doeixd/metakit/operation/sql` (`renderAggregate`), and `@doeixd/metakit/drizzle` (`Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`).
- **Method:** Full static audit of all SQL and Drizzle lowering/rendering modules — specifically attacking whether any SQL construction still bypasses the single emitters (`sameKind`/`checkArgDomain`, `typedArm`/`markUntyped`, `literal`, `normalizeNegativeZero`, `nonFiniteScreens`/`operandScreens`, and whole-struct projection) — followed by 7 probe scripts written to `packages/metakit/.rsound-sql5/` and executed one at a time via `npx tsx` inside `packages/metakit` against SQLite (`node:sqlite`), Postgres (`@electric-sql/pglite`), and `drizzle-orm` (4 targeted probes + 3 seeded generated searches: seeds `2026120751`, `2026120752`, and `2026120753`).
- **Result:** **8 Highs** across **38,850+ concrete row-level comparisons** (plus **4,336 parameter-isolation / SQL-injection checks**).

---

## Highs

### H1. `Eq.among(x, [null])` bypasses `sameKind` in `kindsOf` (`sqlOperandKinds.ts:69-71`), selecting rows where `Expr.evalResult` refuses on NUL/`NaN` arrays and crashing Postgres on untyped text paths (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** A term `Expr.evalResult` refuses (`unportable` for NUL inside an array, `non-finite` for `NaN` inside an array) must be refused by lowering or yield SQL `NULL`/error, never select a row in `WHERE`; and every lowered term on Postgres must execute consistently with `Expr.evalResult`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({
    id: Schema.String,
    tags: Schema.Array(Schema.String),
    nums: Schema.Array(Schema.Number),
    s: Schema.String,
  })
  const P = Path.forEnv({ row: Row }).row
  const U = Path.of<{ readonly row: { readonly id: string; readonly s: string } }>().row

  // 1) SQLite row r_nul: { tags: ['a\u0000b'] }
  //    Opt.isNone(Eq.among(P.tags as any, [null] as any))
  //    Expr.evalResult => Failure(Refusal('unportable'))
  //    Sql.toWhere / Drizzle.toWhere (SQLite) => (("tags" IN (NULL)) IS NULL) => selects ['r_nul', 'r_ok']!
  //
  // 2) Postgres row r_nan: { nums: ['NaN'::float8] }
  //    Opt.isNone(Eq.among(P.nums as any, [null] as any))
  //    Expr.evalResult => Failure(Refusal('non-finite'))
  //    Sql.toWhere / Drizzle.toWhere (Postgres) => (("nums" IN (NULL)) IS NULL) => selects ['r_nan', 'r_ok']!
  //
  // 3) Postgres row: { s: 'ok' } with untyped path U.s
  //    Opt.isNone(Eq.among(U.s as any, [null] as any))
  //    Sql.toWhere (Postgres) => (CASE WHEN ("s" = 'NaN'::float8) THEN NULL ELSE (("s" IN (NULL)) IS NULL) END)
  //    Postgres EXEC => ERROR: operator does not exist: text = double precision
  ```
- **Cause:** `packages/metakit/src/sqlOperandKinds.ts:69-71` (`kindsOf`) returns `[]` for `eq.among` whenever `candidates.every(value => value === null || value === undefined)`, skipping `sameKind` on `args[0]` even when `candidates.length > 0` (unlike `eq.in`, which returns `[named(args[0]!)]`). Because `mayHoldNul` and `mayBeNaN` (`packages/metakit/src/sqlShapes.ts:518-563`) do not inspect array elements, `refusalChecks` emits no refusal guard for `P.tags`/`P.nums` while `ops/eq.ts:109` (`Node.refusedForEquality`) refuses NUL and `NaN` inside array needles; and for untyped text paths, `mayBeNaN` emits `("s" = 'NaN'::float8)` which fails Postgres type checking.
- **Recommended fix:** In `packages/metakit/src/sqlOperandKinds.ts:69-71`, return `[]` for `eq.among` only when `candidates.length === 0`; when `candidates.length > 0` and all candidates are nullish, return `[named(args[0]!)]` (matching `eq.in`) so `sameKind` rejects `'unknown'` and array operands.

---

### H2. `Match` with `cases: []` and `otherwise` skips `checkArgDomain('match', on, 'text')` (`sqlLowering.ts:342`), letting `Schema.Array(Schema.String)` and `Sets.of(Schema.String)` holding NUL select rows on SQLite where `Expr.evalResult` refuses (`unportable`) (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** A term `Expr.evalResult` refuses (`unportable` for NUL inside a `Match` subject) must be refused by lowering or yield SQL `NULL`/error, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({
    id: Schema.String,
    tags: Schema.Array(Schema.String),
    tagSet: Sets.of(Schema.String),
  })
  const P = Path.forEnv({ row: Row }).row
  // SQLite row r_nul: tags = '["a\\u0000b"]', tagSet = '["a\\u0000b"]'
  // SQLite row r_ok:  tags = '["ok"]',        tagSet = '["ok"]'
  const expr = wrap(Node.Match({
    on: P.tags.node, // (same for P.tagSet.node)
    cases: [],
    otherwise: Option.some(Node.Lit({ value: true })),
  }))

  // Expr.evalResult(expr, envNul) => Failure(Refusal('unportable'))  (matchHoldsNul recurses into arrays/sets)
  // Sql.toWhere(expr, { dialect: 'sqlite' }) => ?  params: [1] => selects ['r_nul', 'r_ok']!
  // Drizzle.toWhere(expr, sqTbl, { dialect: 'sqlite' })        => selects ['r_nul', 'r_ok']!
  // Sql.toValue(expr, { dialect: 'sqlite' })                   => returns 1 on r_nul!
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:342-345` gates `checkArgDomain('match', on, 'text')` behind `if (cases.length > 0)`, allowing array and declared-set subjects when `cases` is empty. Because `mayHoldNul` (`packages/metakit/src/sqlShapes.ts:518-539`) returns `false` for `Schema.Array(Schema.String)` and `Sets.of(Schema.String)`, `guardOperands` at `sqlLowering.ts:381` emits no NUL screen and returns the fallback alone.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:342-345`, enforce `checkArgDomain('match', on, 'text')` regardless of `cases.length` (or refuse list/set `on` nodes whose `elementHazards(on).nul` is true / refuse non-scalar `on` in `Match`).

---

### H3. `Fn` contract guards using `allowNull` (`sqlLowering.ts:323-329`) emit uncast string parameters inside `(${target} IS NULL)` on Postgres, crashing with `could not determine data type of parameter` (`Sql.toValue`, `Sql.toWhere`, `Drizzle.toWhere`)

- **Claim:** For every term `Sql.toValue`, `Sql.toWhere`, or `Drizzle.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Postgres row: { id: 'r1', n: 10 }
  const idStr = Fn.make({ s: Domain.Text.schema, n: Schema.Int }, ({ s }) => s).where(({ s, n }) =>
    Expr.when(Opt.isNone(s), { then: true, else: Ord.gt(n, 0) }),
  )
  const vExpr = idStr({ s: Expr.lit('hello'), n: P.n })
  const wExpr = Eq.equals(vExpr, 'hello')

  // Expr.evalResult(vExpr, ...) => 'hello'  |  Expr.evalResult(wExpr, ...) => true
  // Sql.toValue(vExpr, { dialect: 'postgres' }) emits:
  //   (CASE WHEN (NOT ("n" IS NULL)) THEN (CASE WHEN (CASE WHEN ($1 IS NULL) THEN CAST($2 AS boolean) WHEN NOT ($3 IS NULL) THEN ("n" > $4::bigint) END) THEN CAST($5 AS text) END) END)
  //   params: ['hello', true, 'hello', 0, 'hello']
  // Postgres EXEC (Sql.toValue, Sql.toWhere, Drizzle.toWhere) =>
  //   ERROR: could not determine data type of parameter $1
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:323-329` (`lowerGuardCond`) interpolates `target` directly into `(${target} IS NULL)` and `NOT (${target} IS NULL)` without passing `target` through `typedArm(ctx.dialect, allowNullCond.value.target, target)`. Because `Match` does not call `markUntyped` (and `inner` contains column `"n"`, so `hasColumn` would return `true` anyway), a string literal target remains an untyped `$1` beside `IS NULL`.
- **Recommended fix:** Wrap `target` with `typedArm(ctx.dialect, allowNullCond.value.target, target)` at `packages/metakit/src/sqlLowering.ts:323-329` (or short-circuit non-null literal targets directly to `inner`).

---

### H4. `markArgument` (`sqlPieces.ts:124-131`) strips `cast` from array literal arguments to foreign operations, crashing Postgres with `could not determine polymorphic type because input has type unknown` whenever another argument reads a column (`Sql.toValue`, `Sql.toWhere`, `Drizzle.toWhere`)

- **Claim:** For every term `Sql.toValue`, `Sql.toWhere`, or `Drizzle.toWhere` lowers (including foreign operations), running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Postgres row: { id: 'r1', n: 10 }
  const AddLen = Operation.define({
    id: 'vh4.addLen',
    args: [Schema.Int, Schema.Array(Schema.Int)], // (same with Schema.Array(Domain.Text.schema) and ['a', 'b'])
    returns: Schema.Int,
  })
  // Postgres lowering: (n, a) => OperationSql.piece`(${n} + COALESCE(array_length(${a}, 1), 0))`
  const expr = AddLen(P.n, Expr.lit([1, 2]))
  const wExpr = Eq.equals(expr, 12)

  // Expr.evalResult(expr, ...) => 12  |  Expr.evalResult(wExpr, ...) => true
  // Sql.toValue(expr, { dialect: 'postgres', foreign: lower }) emits:
  //   ((("n" + COALESCE(array_length($1, 1), 0))) + 0)   params: [[1, 2]]  (NO ::bigint[] cast!)
  // Postgres EXEC (Sql.toValue, Sql.toWhere, Drizzle.toWhere) =>
  //   ERROR: could not determine polymorphic type because input has type unknown
  ```
- **Cause:** `packages/metakit/src/sqlPieces.ts:124-131` (`markArgument`) maps every array `SqlPiece.Value` piece to `SqlPiece.Value({ value: piece.value })` — dropping `cast: 'operand'` that `literal([1, 2])` set and leaving `['a', 'b']` uncast. At `packages/metakit/src/sqlLowering.ts:284`, `markUntyped` skips casting because sibling argument `P.n` contains a `Column` (`hasColumn === true`).
- **Recommended fix:** In `packages/metakit/src/sqlPieces.ts:124-131` (`markArgument`), set `cast: 'operand'` on array literal arguments whenever `Option.isSome(postgresArrayType(piece.value))` (preserving `::bigint[]`, `::double precision[]`, `::boolean[]`, `::text[]`).

---

### H5. Foreign operations and `Relation.reduce` (`renderAggregate`) do not screen SQL results for `±Infinity` (Postgres & SQLite) or top-level NUL (SQLite `Sql.toValue`), selecting rows and returning values where `Expr.evalResult` refuses (`non-finite` / `unportable`) (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** A term `Expr.evalResult` refuses (`non-finite` when a foreign op or `Relation.reduce` yields `±Infinity`, or `unportable` when it yields text holding a NUL) must be refused by SQL lowering or yield SQL `NULL`/error, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String, x: Schema.Number, s: Schema.String })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, x: Schema.Number, s: Schema.String })
  const rel = Relation.define({ name: 'vh5', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row

  const EchoNum = Operation.define({ id: 'vh5.echoNum', args: [Schema.Number], returns: Schema.Number })
  const EchoStr = Operation.define({ id: 'vh5.echoStr', args: [Schema.String], returns: Schema.String })
  const SumNum = Operation.define({
    id: 'vh5.sumNum',
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  // Lowerings: EchoNum -> x, EchoStr -> s, SumNum aggregate -> SUM(x)
  // Row p_inf: x = Infinity ('Infinity'::float8 PG / 9e999 SQLite), s = 'a\u0000b' (SQLite)
  // Child c1 of p_inf: x = Infinity, s = 'a\u0000b'

  // 1) Ord.gt(EchoNum(P.x), 0)  and  Ord.gt(Relation.reduce(P, rel, SumNum, c => c.x), 0)
  //    Expr.evalResult => Failure(Refusal('non-finite': gave Infinity))
  //    Sql.toWhere & Drizzle.toWhere (BOTH Postgres AND SQLite!) => select ['p_inf']!
  //
  // 2) Sql.toValue(EchoStr(P.s), { dialect: 'sqlite', foreign: lower })
  //    (and Sql.toValue(Relation.reduce(P, rel, JoinStr, c => c.s), { dialect: 'sqlite', ... }))
  //    Expr.evalResult => Failure(Refusal('unportable'))
  //    SQLite => returns "a\u0000b" (concrete value, NOT NULL)!
  ```
- **Cause:** `packages/metakit/src/ops/foreignCall.ts:90, 106` (`applyForeign`) unconditionally refuses any non-finite (`NaN`, `±Infinity`) or NUL result from a foreign call or `Relation.reduce`, even when `op.args` and `op.result` are `Schema.Number` / `Schema.String` (so `foreignCallArgsWithin` / `reduceInputWithin` pass). In SQL lowering:
  1. `packages/metakit/src/sqlLowering.ts:277-287` (`Call` foreign) and `495-499` (`lowerRows` `reduce`) emit the raw foreign/aggregate SQL with no result screen for `±Infinity` (Postgres & SQLite) or NUL (SQLite).
  2. `packages/metakit/src/sqlBuilders.ts:395-412` (`numberOrder`) only screens `NaN` (not `±Infinity`), so `±Infinity` returned by a foreign op or `Relation.reduce` passes straight through `Ord.*` on both dialects.
- **Recommended fix:** When lowering a foreign call (`packages/metakit/src/sqlLowering.ts:277-287`) or `rows.reduce` (`packages/metakit/src/sqlLowering.ts:495-499`), screen numeric results with `nonFiniteScreens` (`NaN`, `±Infinity` on Postgres; `±9e999` on SQLite -> `NULL`) whenever `mayBeNaN` is true (or require `astProvenFinite(op.result.ast)`), and on SQLite screen text results for `instr(..., char(0)) > 0 -> NULL` whenever `mayHoldNul` is true.

---

### H6. Postgres `-0.0` normalization (`normalizeNegativeZero`) bypasses foreign operation arguments, passing `-0.0` to SQL lowerings where `Expr.evalResult` normalizes `-0` to `0` on read (`Sql.toValue`, `Sql.toWhere`, `Drizzle.toWhere`)

- **Claim:** Numbers normalize `-0` to `0`, so running lowered SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, f: Schema.Finite })
  const P = Path.forEnv({ row: Row }).row
  const ShowNum = Operation.define({ id: 'vh6.showNum', args: [Schema.Finite], returns: Domain.Text.schema })
  // JS impl: x => String(x)  |  Postgres lowering: x => OperationSql.piece`CAST(${x} AS text)`
  // Postgres row: { id: 'r1', f: '-0.0'::float8 }

  // 1) Sql.toValue(ShowNum(P.f), { dialect: 'postgres', foreign: lower })
  //    Expr.evalResult => "0"   (readSegments normalizes -0 to 0 before calling ShowNum)
  //    Postgres        => "-0"  (emits (CAST("f" AS text)))
  //
  // 2) Sql.toWhere / Drizzle.toWhere(Eq.equals(ShowNum(P.f), '0'), { dialect: 'postgres', foreign: lower })
  //    Expr.evalResult => true  (expects ['r1'])
  //    Postgres        => []    ("-0" = '0' is false!)
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:278-283` lowers each foreign argument without passing non-integer numeric arguments through `normalizeNegativeZero` (`packages/metakit/src/sqlBuilders.ts:55-84`). Because `packages/metakit/src/ops/eval.ts:18, 39` normalizes `-0` to `0` on path read, a JS foreign implementation never receives `-0`, whereas Postgres passes raw `'-0.0'::float8` from `"f"` directly into the foreign SQL lowering.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:278-283` (and in `lowerRows` for `rows.reduce` values at `sqlLowering.ts:495`), pass lowered non-literal numeric arguments through `normalizeNegativeZero(ctx.dialect, arg, each.success, { context: Node.foreignName(op) })`.

---

### H7. `variantRefusal` (`sqlStatements.ts:246-269`) bypasses `literal()` for union tag constants (leaking raw NUL into Postgres) and omits `sameKind` on `tagWrite` (mutating rows on SQLite and crashing Postgres on mismatched-type tag writes) (`Sql.toUpdate`, `Drizzle.toUpdate`)

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes (or refuse), and never pass unvalidated NUL values into Postgres parameters.
- **Minimal counterexample:**
  ```ts
  // 1) Union tag with NUL bypasses literal() and crashes Postgres:
  const BadA = Schema.Struct({ _tag: Schema.Literal('a\u0000b'), x: Schema.Int })
  const GoodB = Schema.Struct({ _tag: Schema.Literal('ok'), y: Schema.Int })
  const StateA = Schema.Struct({ id: Schema.String, u: Schema.Union([BadA, GoodB]) })
  const tA = Transition.make({
    state: StateA,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set((state.u as any).x, 42)],
  })
  // Sql.toUpdate & Drizzle.toUpdate (PG) emit:
  //   UPDATE "vh7a" SET "u_x" = $1::bigint WHERE $2::boolean AND NOT COALESCE(("u__tag" NOT IN ($3)), FALSE)
  //   params: [42, true, "a\u0000b"]
  // Postgres EXEC => ERROR: invalid byte sequence for encoding "UTF8": 0x00

  // 2) Mismatched-type tagWrite skips sameKind:
  const NumA = Schema.Struct({ _tag: Schema.Literal(1), a: Schema.Int })
  const NumB = Schema.Struct({ _tag: Schema.Literal(2), b: Schema.Int })
  const StateB = Schema.Struct({ id: Schema.String, s: Schema.String, u: Schema.Union([NumA, NumB]) })
  const tB = Transition.make({
    state: StateB,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set((state.u as any)._tag, state.s as any)],
  })
  // Row: { id: 'r1', s: '1', u: { _tag: 1, a: 10 } }
  // Transition.step => Failure(Refused: "u._tag" changes the variant of "u" from 1 to "1": write the whole value)
  // Sql.toUpdate & Drizzle.toUpdate (SQLite) => "u__tag" = ("s") evaluates 1 = '1' as TRUE => MUTATES ROW (changes = 1)!
  // Sql.toUpdate & Drizzle.toUpdate (Postgres) => ERROR: operator does not exist: integer = text
  ```
- **Cause:**
  1. `packages/metakit/src/sqlStatements.ts:266` constructs `SqlPiece.Value({ value })` directly instead of lowering each `allowed` tag through `literal(value)` (`sqlPieces.ts:183`), bypassing `unheld()` (NUL, non-finite, unsafe-integer, `-0` checks).
  2. `packages/metakit/src/sqlStatements.ts:246-252` emits `Column = (value)` for `tagWrite` without enforcing `sameKind` (`sqlOperandKinds.ts:37`) between the union's tag kind and the written RHS expression.
- **Recommended fix:** In `packages/metakit/src/sqlStatements.ts:246-274`, lower every `allowed` tag constant through `literal(value)` (propagating `SqlUnsupportedError`), and in `tagWrite` validate `sameKind` between the union tag's declared literal kind and `operandKind(rhsNode)` before emitting `Column = (value)`.

---

### H8. Whole-struct writes in `Sql.toUpdate` and `Drizzle.toUpdate` silently drop refusing extra fields in `Rec.make` and misclassify empty structs (`Schema.Struct({})`) as scalar columns (`sqlStatements.ts:282-322, 360-365, 547-572`)

- **Claim:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes (leaving rows whose step refuses unchanged), or refuse with `SqlUnsupportedError`.
- **Minimal counterexample:**
  ```ts
  // 1) Extra refusing field in Rec.make silently dropped:
  const Box = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const BoxExtra = Schema.Struct({ a: Schema.Int, b: Schema.Int, extra: Schema.Int })
  const State = Schema.Struct({ id: Schema.String, big: Schema.Int, box: Schema.NullOr(Box) })
  const tExtra = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [
      Transition.set(
        state.box as any,
        Rec.make(BoxExtra, { a: 1, b: 2, extra: Num.mul(state.big, state.big) }) as any,
      ),
    ],
  })
  // Row: { id: 'r1', big: 9007199254740991, box: { a: 0, b: 0 } }
  // Transition.step => Failure(Refused: evaluation refused: num.mul: ... past ±(2^53−1))
  // Sql.toUpdate & Drizzle.toUpdate (SQLite & Postgres) =>
  //   UPDATE "vh8a" SET "box_a" = 1, "box_b" = 2 WHERE TRUE  (NO refusal guard!)
  //   MUTATES row to box = { a: 1, b: 2 }!

  // 2) Empty struct misclassified as scalar column:
  const StateEmpty = Schema.Struct({ id: Schema.String, empty: Schema.NullOr(Schema.Struct({})) })
  const tEmpty = Transition.make({
    state: StateEmpty,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.empty, null)],
  })
  // Sql.toUpdate (SQLite & Postgres) => UPDATE "vh8b" SET "empty" = NULL WHERE TRUE  (no such column "empty"!)
  // (Also for BoxWithEmpty = Schema.Struct({ a: Schema.Int, empty: Schema.Struct({}) }):
  //  Transition.replace emits SET "box_a" = ..., "box_empty" = ...)
  ```
- **Cause:**
  1. `packages/metakit/src/sqlStatements.ts:552-571` iterates only `columns.value` and projects each via `columnOf` (`sqlStatements.ts:360-365`), ignoring any fields present in `recordFields(call)` that do not map to a column in `columns.value` — dropping their refusal checks.
  2. `packages/metakit/src/sqlStatements.ts:282-295, 318-321` (`columnsUnder` / `wholeColumns`) treats an empty `Schema.Struct({})` (`inner.length === 0` / `columns.length === 0`) identically to a scalar column, causing `lowerStep` to fall through to single-column writes targeting nonexistent columns.
- **Recommended fix:**
  1. Before projecting a whole-struct `Rec.make` write (`sqlStatements.ts:547-572`), verify that every field in `recordFields(call)` (including inside `If`/`Match` arms) corresponds to a column in `columns.value`, or refuse with `SqlUnsupportedError` when unmapped fields exist.
  2. In `columnsUnder` and `wholeColumns` (`sqlStatements.ts:282-322`), distinguish empty structs (`SchemaAST.isObjects(m) && m.propertySignatures.length === 0`) from scalar columns and refuse whole writes to or containing empty structs with `SqlUnsupportedError`.

---

## What Held and Case Counts

All probes ran from `packages/metakit` via `npx tsx .rsound-sql5/<file>` against `node:sqlite`, `@electric-sql/pglite`, and `drizzle-orm` (no `tsc`, no test runner, no `mutate`, no build):

| Probe | Scope | Cases / Comparisons | Outcome |
|---|---|---:|---|
| `probe-01-emitter-bypasses.ts` | Empty-case `Match` on `Array(String)`/`Sets.of(String)` with NUL (SQLite); PG `Match` on `Lit(null)`/`Lit('a')`; `Fn` `allowNull` guard on `Lit('hello')`; PG `Arr.has([], null)`/`Arr.has([null], null)`/`Arr.has(P.ints, P.f)`/`Arr.has(P.floats, P.i)`; `toKeyedUpdate` empty patch & lone-surrogate key; PG `-0.0` in foreign args & `Array(Finite)`; `variantRefusal` NUL tag & mismatched `tagWrite`; `NullOr(Struct({}))`; `Relation.min`/`sum` filtered-out overflow; PG `Opt.getOrElse(nonNull, overflow)` `toUpdate` | 30 checks (~70 row comparisons) | Found **H2**, **H3**, **H6**, **H7**, **H8** (empty struct); PG `Match` on `Lit(null)`/`Lit('a')`, `Arr.has([], null)`/`Arr.has(P.ints, P.f)`, `Relation.min`/`sum` filtered-out overflow, `Opt.getOrElse(nonNull, overflow)` `toUpdate`, and `toKeyedUpdate` lone-surrogate/empty-patch rejections held |
| `probe-02-deep-bypasses.ts` | `Opt.isNone(Eq.among(P.tags/P.nums/Untyped.s, [null]))` (SQLite + PG, `Sql` + `Drizzle`); `markArgument` array literal cast stripping on PG foreign calls; foreign op & `Relation.reduce` `Infinity` (PG + SQLite) & NUL (SQLite `toValue`); nested `Option(Option(Int))` (`Path` rejection & `toCheckExact`); `Rec.make` extra refusing field & `BoxWithEmpty`; `postgresProduct` 16 Dekker/subnormal/tie edge pairs; `Sql.toCheck` `COLLATE NOCASE` `Text.schema` checks | 37 checks (~95 row comparisons) | Found **H1**, **H4**, **H5**, **H8** (`Rec.make` extra refusing field); all 16 `postgresProduct` Dekker/subnormal edge pairs (including `-0` bit-for-bit), `Option(Option)` `Path` rejection & `toCheckExact`, and `Sql.toCheck` `COLLATE NOCASE` text checks held |
| `probe-03-more-corners.ts` | Partial `env` (missing `optionalKey`, `Option.none`/`some`, `-0`, lone surrogates); `Sql.toCheckExact` (`isLessThan(10)`+`Expr.refine` on PG `NaN`/`±Inf`, `isBetweenCodePoints` emoji on SQLite+PG, `int4` `-2147483648` negation, `NullOr(isLessThan(10))`); conditional `emits` (`flag=true/false/null` + refusing field & refusing `emit.when`); SQL injection & NUL literal isolation across `Sql` & `Drizzle`; simultaneous swap `UPDATE a=b, b=a`; `SET` vs `whereId` column collision; composite `Key.by` `orderBy` | 99 checks (52 injection checks) | All core parity, `toCheckExact`, `emits`, injection, swap, collision, and `Key.by` `orderBy` checks held |
| `probe-04-fuzz-expr-folds-env.ts` (seed `2026120751`) | 1,000 random grammar terms (depth 1–3; `toValue` 1,898, `toWhere` 736, `Drizzle.toWhere` 736) across 6 edge rows (`COLLATE NOCASE`, `NaN`, `±Inf`, `-0`, `int4`/`bigint` safe ends, subnormals, NUL, lone surrogates, astral, quotes/backslashes/injection, calendar ends, empty/all-null/mixed/refusing child rows, nullable structs, `Sets.of`, `Fn` guards, same-path-twice reads) and 4 partial `env` environments | **20,208 row comparisons** + **2,634 injection checks** | **0 core mismatches** (0 injection failures; 11 harness `NaN===NaN` checks and 4 unclamped-test-aggregate rows confirmed non-bugs) |
| `probe-05-fuzz-updates-checks-keyed.ts` (seed `2026120752`) | 160 random transitions (`Sql.toUpdate` + `Drizzle.toUpdate`, SQLite + Postgres, with `COLLATE NOCASE` `whereId`, `-0`, `int4`, swaps, `Option`, nullable structs, tagged unions, `Transition.replace`, conditional/unconditional `emits`, refusals) + 4 multi-rule `toCheckExact` schemas + composite tuple `Key.by` (`toKeyedTable`/`toKeyWhere`/`toKeyedUpdate` with `-0` and injection keys) | **2,710 update comparisons** + **37 check comparisons** + **10 keyed comparisons** + **330 injection checks** | **0 failures** |
| `probe-06-fuzz-adversarial.ts` (seed `2026120753`) | 800 random adversarial terms (depth 1–3) over self-referential `COLLATE NOCASE` tree relation + composite `(fkId, fkTenant)` `COLLATE NOCASE` relation + nested folds (`any`/`every`/`count`/`sum`/`min`/`max`) with refusing `where` and filtered-out refusing `value` + `Fn` `allowNull` guards + `Arr.has` literal/column arrays (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`, SQLite + Postgres) | **15,664 row comparisons** + **1,320 injection checks** | **0 failures** |
| `probe-07-verify-all-highs.ts` | End-to-end minimal reproduction of H1–H8 across `Sql` and `Drizzle` on SQLite and Postgres | 12 assertions | Confirmed all 8 Highs |
| **Total** | | **38,850+ row comparisons (+ 4,336 injection checks)** | **8 Highs** |

### Claims that held cleanly outside the 8 Highs

- **Parameter-only lowering (no SQL value interpolation):** Held across all 4,336 fuzzed and targeted injection checks (`'`, `"`, `\`, `;`, `--`, `/* */`, `$$`, `$1`, `?`, `DROP TABLE`, lone surrogates) across `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate` (`whereId` + writes + emits), `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `Drizzle.toWhere`, and `Drizzle.toUpdate`; NUL literals were refused everywhere except H7 (`variantRefusal` bypassing `literal()`).
- **Fourth-pass single-emitter fixes on their wired sites:**
  - Covered `Relation.any` / `Relation.every` with refusing child + decisive sibling held across all 15,664 adversarial comparisons (`Sql` + `Drizzle`, SQLite + Postgres).
  - `nullOnRefusal`'s per-branch `markUntyped` held for `absorb`-wrapped `Match`/`If` with bare-`NULL` arms.
  - `normalizeNegativeZero` held across `Sql.toValue`, `Sql.toUpdate`, `Drizzle.toUpdate`, and `relatedSubquery` `min`/`max` outside H6 (foreign op arguments).
  - `lowerPredicate` / `checkArgDomain` held on all boolean-predicate entry points, `rows.where`, `emit.when`, `toCheck`, and `'unknown'` operands outside H1 (`Eq.among(..., [null])`) and H2 (`Match` with `cases: []`).
  - `Schema.Enum` NUL screening, `foreignCallArgsWithin` / `reduceInputWithin`, and `num.rem` `onZero` validation all held outside H5.
- **Core expression parity, three-valued logic, arithmetic, calendar, text, arrays/sets, folds, self-referential & composite-FK relations, and partial environments:** Held across 35,872 fuzzed comparisons (`probe-04` + `probe-06`) plus 16 Dekker/subnormal `postgresProduct` boundary pairs.
- **`Sql.toUpdate` / `Drizzle.toUpdate` vs `Transition.step`:** Held across all 2,710 fuzzed comparisons (including `whereId` on `COLLATE NOCASE`, `-0` writes, simultaneous swaps, `Option`, nullable structs, tagged unions, `Transition.replace`, and conditional/unconditional `emits` including refusing `emit.when`) outside H7 and H8.
- **`Sql.toCheckExact` / `Drizzle.toCheck` vs `Schema.is`:** Held across all tested schemas (including `isLessThan` + `Expr.refine` on Postgres `NaN`/`±Inf`, `NullOr(isLessThan)`, `isBetween` + `isMultipleOf` + `Expr.refine`, `Text.schema` `isStartingWith`/`isEndingWith`/`isIncluding`/`isBetweenCodePoints` with emoji and `COLLATE NOCASE`, `int4` `-2147483648` negation, and nullable nested structs).
- **Keyed tables (`toKeyedTable`, `orderBy`, `toKeyWhere`, `toKeyedUpdate`):** Held on SQLite and Postgres for reordered composite tuple and nested-struct + bool + int + text `Key.by` declarations, matching exact key order, `-0` normalization, injection parameterization, and lone-surrogate/empty-patch rejections.
