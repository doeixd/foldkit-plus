# Soundness Review: SQL and Drizzle Readers — Fourth Pass (Fresh, After Fixes)

- **Date:** 2026-12-06
- **Reviewed at:** `c5d2eeae5` (verified SQL/Drizzle source unchanged through `7c28d1e2b`, after third-pass single-emitter fixes `9ee1be5aa` and `58ac64bc6`)
- **Reviewer:** Gemini 4 Neon (soundness review — fresh pass, no replay of `soundness-sql-2026-12-06.md`, `soundness-sql2-2026-12-06.md`, or `soundness-sql3-2026-12-06.md`)
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`): one question — *is there an input on which a claim the code makes is false?* No design or style findings.
- **Area:** `@doeixd/metakit/sql` (`Sql.toWhere`, `Sql.toValue`, `Sql.lowerNode`, `Sql.toCheck`, `Sql.toCheckExact`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `relatedSubquery`), `@doeixd/metakit/operation/sql` (`renderAggregate`), and `@doeixd/metakit/drizzle` (`Drizzle.toWhere`, `Drizzle.toUpdate`, `Drizzle.toCheck`).
- **Method:** Full static audit of all SQL and Drizzle lowering/rendering modules — specifically testing whether the third pass's single emitters (`sqliteCollation`/`withSqliteBinary`, `widenPostgresOperand`, `postgresArrayType`/`isBareNull`, `checkOperandKinds`/`checkArgDomain`, and `-0` normalization) cover every site — followed by 8 probe scripts written to `packages/metakit/.rsound-sql4/` and executed one at a time via `npx tsx` inside `packages/metakit` against SQLite (`node:sqlite`), Postgres (`@electric-sql/pglite`), and `drizzle-orm` (5 targeted probes + 3 seeded generated searches: seeds `2026120701`, `2026120702`, and `2026120703`).
- **Result:** **8 Highs** across **28,500+ concrete row-level comparisons** (plus **3,162 parameter-isolation / SQL-injection checks**).

---

## Highs

### H1. Covered `Relation.any` and `Relation.every` strip refusal guards from the body subquery, crashing Postgres with `bigint out of range` whenever a child row refuses and a sibling row settles the quantifier (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** For every term `Sql.toWhere`, `Sql.toValue`, or `Drizzle.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row, including refusals inside folds (`Relation.any` / `Relation.every` short-circuiting on a decisive sibling row).
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, n: Schema.Int })
  const rel = Relation.define({ name: 'vh1', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row
  // Postgres tables: vh1_p (id TEXT), vh1_c (id TEXT, pid TEXT, n BIGINT)
  // Parent 'p1' has children: c1 = { n: 9007199254740991 } (refuses n*n), c2 = { n: 5 } (settles quantifier)

  // 1) Eq.is(Relation.any(P, rel, c => Ord.gt(Num.mul(c.n, c.n), 0)), true)
  //    Expr.evalResult => true  (c2 settles `any` to true despite c1 refusing)
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) => ERROR: bigint out of range
  //
  // 2) Eq.is(Relation.every(P, rel, c => Ord.lt(Num.mul(c.n, c.n), 10)), false)
  //    Expr.evalResult => true  (c2 has 25 >= 10, settling `every` to false despite c1 refusing)
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) => ERROR: bigint out of range
  //
  // (Also reproduces with Opt.isNone(Relation.any(...)), Bool.or(..., Relation.any(...)),
  //  and Bool.and(Relation.every(...), ...).)
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:409-440` (`lowerRows`). When an enclosing `absorb` (`Eq.is`, `Opt.isNone`, `Bool.or`, `Bool.and`, etc.) lowers a quantified fold with `ctx.covered === true`:
  1. Line 410 sets `whereCheck = []`, so line 434 (`if (quantified && whereCheck.success.length > 0)`) skips `quantifiedStatus` and falls through to bare `EXISTS` / `NOT EXISTS`.
  2. Line 423 still forwards `ctx.covered` (`true`) to `lowerEach`, stripping `clampSafe` from `rows.where` inside `EXISTS`/`NOT EXISTS`.
  3. Because `rowsRefusal` (`packages/metakit/src/sqlRefusal.ts:442-448`) correctly returns `FALSE` when a sibling row settles the quantifier, Postgres enters the `ELSE` branch and executes the unclamped `CAST((CAST("c"."n" AS numeric) * CAST("c"."n" AS numeric)) AS bigint)` on `c1`, raising `bigint out of range` and aborting the query.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:409-440`, do not lower `rows.where` with `covered = true` inside a bare `EXISTS` / `NOT EXISTS` when `quantified && ctx.covered` — `ctx.covered` only guarantees that the *quantifier's result* did not refuse, not that every child row's predicate is non-refusing. Pass `covered = false` to `lowerEach` for `quantified && ctx.covered` (or keep `quantifiedStatus` / clamp per-row operands).

---

### H2. `markUntyped` skips parameter casting when a column appears only in an `absorb` refusal check, crashing Postgres with `could not determine data type of parameter` when a string literal meets a bare-`NULL` `Match` or `If` (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`)

- **Claim:** For every term `Sql.toWhere`, `Sql.toValue`, or `Drizzle.toWhere` lowers, running the SQL on Postgres gives what `Expr.evalResult` gives on the same row.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, t: Domain.Text.schema, i: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Postgres row: { id: 'r1', t: 'Alpha', i: 1 }

  // 1) Eq.is(Expr.lit('hello'), Expr.match(P.t, { Alpha: Expr.lit(null) as any }))
  //    Expr.evalResult => false
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) emit:
  //      (CASE WHEN (CASE "t" WHEN $1 THEN FALSE ELSE ("t" IS NOT NULL) END) THEN NULL ELSE ($2 IS NOT DISTINCT FROM NULL) END)
  //    Postgres EXEC => ERROR: could not determine data type of parameter $2
  //
  // 2) Eq.is(Expr.lit('hello'), Expr.when(Ord.gt(Num.add(P.i, 1), 0), { then: Expr.lit(null) as any, else: Expr.lit(null) as any }))
  //    Expr.evalResult => false
  //    Sql.toWhere / Sql.toValue / Drizzle.toWhere (PG) emit:
  //      (CASE WHEN COALESCE((((CAST("i" AS numeric) + CAST(CAST($1::bigint AS bigint) AS numeric)) NOT BETWEEN -9007199254740991 AND 9007199254740991)), FALSE) THEN NULL ELSE ($2 IS NOT DISTINCT FROM NULL) END)
  //    Postgres EXEC => ERROR: could not determine data type of parameter $2
  ```
- **Cause:** `packages/metakit/src/sqlLowering.ts:243` applies `markUntyped` (`packages/metakit/src/sqlPieces.ts:138`) to the entire `absorb`-wrapped SQL (`CASE WHEN <refusal-check> THEN NULL ELSE <body> END`). Because the refusal check contains a `Column` (`"t"` or `"i"`), `hasColumn` (`sqlPieces.ts:94-104`) returns `true`, so `markUntyped` leaves the string parameter `$2` inside the `ELSE` branch uncast even though `($2 IS NOT DISTINCT FROM NULL)` contains no column and `$2` meets only bare `NULL`.
- **Recommended fix:** Apply `markUntyped` to `body` inside `absorb` (`packages/metakit/src/sqlRefusal.ts:137`) *before* wrapping with `nullOnRefusal(combineChecks(checks), markUntyped(body))`, so a column appearing solely in a refusal guard never suppresses casting of an otherwise column-free body.

---

### H3. Postgres `-0` normalization (`sql.ts:213`) covers only typed `Sql.toValue` calls, leaking `-0` in `Sql.toUpdate`, `Drizzle.toUpdate`, and `Sql.toValue` on union-variant and untyped float paths

- **Claim:** Numbers normalize `-0` to `0`, so `Sql.toUpdate` / `Drizzle.toUpdate` write what `Transition.step` writes and `Sql.toValue` returns what `Expr.evalResult` returns.
- **Minimal counterexample:**
  ```ts
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), f: Schema.Finite })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), s: Domain.Text.schema })
  const State = Schema.Struct({ id: Schema.String, f: Schema.Finite, g: Schema.Finite, phase: Schema.Union([VarA, VarB]) })
  // Postgres row: { id: 'r1', f: '-0.0'::float8, g: 1.0, phase: { _tag: 'A', f: '-0.0'::float8 } }

  // 1) Sql.toUpdate & Drizzle.toUpdate copying state.f (or writing Num.min(state.f, 1), Opt.getOrElse(state.f, 0)):
  const copyF = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.g, state.f)],
  })
  // Transition.step => state.g = 0 (Object.is(g, 0) === true)
  // Sql.toUpdate('vh3', copyF, {}, { dialect: 'postgres' }) => UPDATE "vh3" SET "g" = "f" WHERE $1::boolean
  //   Postgres writes g = -0 (Object.is(g, -0) === true)
  // Drizzle.toUpdate(copyF, {}, pgTbl, { dialect: 'postgres' }) => Postgres writes g = -0
  // (Same for Transition.set(state.g, Num.min(state.f, 1)).)

  // 2) Sql.toValue on a union-variant Schema.Finite path (phase.f) or untyped path (Path.of<...>().f):
  const phaseF = Path.compose(P.phase, Path.make(['f']))
  // Expr.evalResult(phaseF, ...) => 0 (Object.is(v, 0) === true)
  // Sql.toValue(phaseF, { dialect: 'postgres' }) => "phase_f"  => returns -0 (Object.is(v, -0) === true)
  ```
- **Cause:** Third pass `9ee1be5aa` added `-0` normalization only at `packages/metakit/src/sql.ts:213-215` (inside `fragment`, gated on `observe === 'value'` and `operandKind(expr.node) === 'number'`), leaving:
  1. `packages/metakit/src/sqlStatements.ts:534-545` (`lowerStep`), which never normalizes Postgres non-integer numeric write expressions (`Sql.toUpdate` / `Drizzle.toUpdate`).
  2. `packages/metakit/src/sql.ts:213`, which skips `+ 0` whenever `operandKind(expr.node)` is `'unknown'` (union-variant paths whose `Path` has `ast: Option.none()`, and untyped paths).
  3. `packages/metakit/src/sqlRender.ts:262`, where `relatedSubquery` for `min`/`max` still emits bare `MIN("v")`/`MAX("v")` without `+ 0` on Postgres (relying solely on `sql.ts:213`).
- **Recommended fix:** Normalize non-integer numeric writes on Postgres in `lowerStep` (`packages/metakit/src/sqlStatements.ts:534-545`, using both `operandKind(value)` and the target field's Schema AST from `stateSchema`), normalize `MIN("v")`/`MAX("v")` with `(${fold.toUpperCase()}("v") + 0)` in `packages/metakit/src/sqlRender.ts:262`, and resolve or refuse untyped float paths so `Sql.toValue` cannot leak `-0` on union-variant `Schema.Finite` reads.

---

### H4. Boolean predicate positions (`Sql.toWhere`, `Drizzle.toWhere`, `transition.when`, conditional `emits` `when`, `rows.where`, `Sql.toCheck` / `Drizzle.toCheck`) omit `checkArgDomain(..., 'boolean')`, accepting non-boolean terms that select/mutate/accept wrong rows on SQLite and crash Postgres

- **Claim:** A term that evaluation refuses (`ill-typed`) or rejects (`holds === false`, `Schema.is === false`, `Transition.step` `Refused`) must be refused by lowering or behave identically in SQL; never select, mutate, or accept rows that the reference rejects (or skip/crash rows that `Transition.step` accepts).
- **Minimal counterexample:**
  ```ts
  const Parent = Schema.Struct({ id: Schema.String, n: Schema.Int, big: Schema.Int })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, n: Schema.Int })
  const rel = Relation.define({ name: 'vh4', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row
  // Rows: p1 = { id: 'p1', n: 1, big: 9007199254740991 }, c1 = { id: 'c1', pid: 'p1', n: 1 }

  // 1) Sql.toWhere / Drizzle.toWhere with non-boolean root (P.n as any):
  //    Expr.holds(P.n, { row: p1 }) => false
  //    Sql.toWhere / Drizzle.toWhere (SQLite) => WHERE "n" => selects ['p1']!
  //
  // 2) Related fold where predicate (Relation.any / every / count / sum / min with c => c.n as any):
  //    Expr.evalResult(Relation.any(P, rel, c => c.n as any), ...) => false (passesOf requires === true)
  //    Sql.toWhere / Drizzle.toWhere (SQLite) => ("c"."n") IS TRUE => selects ['p1']!
  //
  // 3) Transition guard (when: ({ state }) => state.n as any):
  //    Transition.step => Failure(Refused: GuardRefused)
  //    Sql.toUpdate / Drizzle.toUpdate (SQLite) => WHERE "n" => mutates p1.n from 1 to 99!
  //
  // 4) Conditional emit guard (Transition.emit('E', { x: Num.add(state.big, 1) }, { when: state.n as any })):
  //    Transition.step on p1 => Success(n = 42) (1 !== true, so emit does not fire or evaluate x)
  //    Sql.toUpdate (SQLite) => ("n") IS TRUE evaluates TRUE, firing emit refusal => leaves p1.n = 1!
  //    Sql.toUpdate (Postgres) => ERROR: argument of IS TRUE must be type boolean, not type integer
  //
  // 5) Sql.toCheckExact / Drizzle.toCheck on Expr.refine(r => r.n as any)(Schema.Struct({ n: Schema.Int })):
  //    Schema.is({ n: 1 }) => false
  //    Sql.toCheck (SQLite) => CHECK (("n") IS TRUE) => ACCEPTS n = 1!
  //    Sql.toCheck (Postgres) => CREATE TABLE fails: ERROR: argument of IS TRUE must be type boolean, not type integer
  ```
- **Cause:** Third pass `9ee1be5aa` added `checkOperandKinds` / `checkArgDomain` (`packages/metakit/src/sqlOperandKinds.ts`) only for `Call` operators, `If.cond`, and `Match.on`, omitting every SQL boolean-predicate entry point:
  - `lowerWhere` (`packages/metakit/src/sqlStatements.ts:118-132`),
  - `lowerCheckExact` (`packages/metakit/src/sqlStatements.ts:96`),
  - `lowerStep` for `entry.when` and `transition.when` (`packages/metakit/src/sqlStatements.ts:563-574`),
  - `lowerRows` for `rows.where` (`packages/metakit/src/sqlLowering.ts:431`).
- **Recommended fix:** Enforce `checkArgDomain(..., 'boolean')` at every boolean-predicate position: when `lowerNode` lowers a root `observe === 'truth'` predicate, on `rows.where` in `lowerRows` (`sqlLowering.ts:431`), and on `entry.when` and `transition.when` in `lowerStep` (`sqlStatements.ts:563-574`).

---

### H5. `checkArgDomain` (`sqlOperandKinds.ts:150`) treats `'unknown'` operands (union-variant paths and untyped paths) as domain-valid, lowering `ill-typed` `Ord.*`, `Str.*`, `Bool.*`, `Arr.count`, and `Arr.isEmpty` terms on SQLite into SQL that returns values and selects rows

- **Claim:** A term `Expr.evalResult` refuses (`ill-typed`) must be refused by SQL lowering or make SQL fail / return `NULL`, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), s: Schema.String, n: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), flag: Schema.Boolean })
  const Row = Schema.Struct({ id: Schema.String, phase: Schema.Union([VarA, VarB]) })
  const P = Path.forEnv({ row: Row }).row
  const phaseS = Path.compose(P.phase, Path.make(['s'])) // ast: Option.none()
  const phaseN = Path.compose(P.phase, Path.make(['n'])) // ast: Option.none()
  // SQLite row: { id: 'r1', phase__tag: 'A', phase_s: '[1,2,3]', phase_n: 12345 }
  // (Also reproduces with Path.of<...>() untyped paths.)

  // 1) Ord.lte(phaseS as any, phaseS as any)
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toWhere & Drizzle.toWhere (SQLite) => ("phase_s" <= "phase_s") => selects ['r1']!
  //
  // 2) Arr.count(phaseS as any) / Eq.equals(Arr.count(phaseS as any), 3)
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toValue (SQLite) => json_array_length("phase_s") => returns 3! (Sql.toWhere selects ['r1']!)
  //
  // 3) Str.len(phaseN as any) / Str.startsWith(phaseN as any, '1') / Bool.and(phaseN as any, phaseN as any)
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toValue / Sql.toWhere (SQLite) => length = 5, startsWith selects ['r1'], Bool.and selects ['r1']!
  ```
- **Cause:** `packages/metakit/src/sqlOperandKinds.ts:149-151` (`checkArgDomain`) returns `Result.succeed(undefined)` whenever `operandKind(arg)` is `'unknown'`, even though union-variant paths (whose `Path` carries `ast: Option.none()`) and untyped paths have `operandKind === 'unknown'`. Unlike `sameKind` (`sqlOperandKinds.ts:42-48`), which refuses `'unknown'` operands because SQL needs a Schema-known kind to match evaluation, `checkArgDomain` lets them pass unchecked.
- **Recommended fix:** In `packages/metakit/src/sqlOperandKinds.ts:149-152`, refuse `'unknown'` operands (except `domain === 'list'` when `isListNode(arg)` is true), matching `sameKind`'s policy. Where a union-variant `Path` is constructed from a Schema, carry its resolved field AST so valid union-variant operations remain typed while mismatched ones are rejected.

---

### H6. `astMayHoldNul` (`sqlShapes.ts:266-274`) ignores `Schema.Enum` members containing NUL, omitting SQLite NUL screens so `Sql.toWhere`, `Sql.toValue`, and `Drizzle.toWhere` select rows where `Expr.evalResult` refuses (`unportable`)

- **Claim:** A term `Expr.evalResult` refuses (`unportable` for text holding a NUL byte `\u0000`) must be refused by lowering or yield SQL `NULL`/error, never return a value or select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({
    id: Schema.String,
    e: Schema.Enum({ Bad: 'a\u0000b', Ok: 'ok' } as const),
  })
  const P = Path.forEnv({ row: Row }).row
  // SQLite row: ('r1', 'a' || char(0) || 'b')
  const expr = Str.startsWith(P.e, 'a')

  // Expr.evalResult(expr, { row: { id: 'r1', e: 'a\u0000b' } }) => Failure(Refusal('unportable'))
  // Sql.toWhere(expr, { dialect: 'sqlite' })
  //   => (substr("e", 1, length(?)) COLLATE BINARY = ?)   [NO instr("e", char(0)) > 0 screen!]
  //   => selects ['r1']!
  // Drizzle.toWhere(expr, sqTbl, { dialect: 'sqlite' }) => selects ['r1']!
  ```
- **Cause:** `packages/metakit/src/sqlShapes.ts:266-274` (`astMayHoldNul`) inspects `SchemaAST.isString`, `SchemaAST.isTemplateLiteral`, and `SchemaAST.isLiteral`, but omits `SchemaAST.isEnum` — even though `operandKind` (`sqlShapes.ts:381`) and `astMatchesDomain` (`sqlOperandKinds.ts:96`) accept `SchemaAST.isEnum`.
- **Recommended fix:** Add a `SchemaAST.isEnum` check to `astMayHoldNul` in `packages/metakit/src/sqlShapes.ts:266-274`:
  `(SchemaAST.isEnum(member) && member.enums.some(([, value]) => typeof value === 'string' && value.includes('\u0000')))`.

---

### H7. Foreign operations and `Relation.reduce` trust `op.result` (`Schema.Finite`, `Text.schema`) without checking that input / element Schemas satisfy `op.args`, skipping Postgres `NaN`/`Infinity` and SQLite NUL screens and selecting rows where `Expr.evalResult` refuses (`ill-typed`)

- **Claim:** A term `Expr.evalResult` refuses (`ill-typed`, when an argument or related element falls outside a foreign operation's declared `args` Schema) must be refused by lowering or yield SQL `NULL`/error, never select a row in `WHERE`.
- **Minimal counterexample:**
  ```ts
  const DoubleFinite = Operation.define({ id: 'vh7.dbl', args: [Schema.Finite], returns: Schema.Finite })
  const EchoText = Operation.define({ id: 'vh7.echo', args: [Domain.Text.schema], returns: Domain.Text.schema })
  const SumFinite = Operation.define({
    id: 'vh7.sumF',
    args: [Schema.Finite, Schema.Finite],
    returns: Schema.Finite,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  // Lowerings: DoubleFinite -> (x * 2), EchoText -> s, SumFinite aggregate -> SUM(v)
  const Parent = Schema.Struct({ id: Schema.String, x: Schema.Number, s: Schema.String })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, x: Schema.Number })
  const rel = Relation.define({ name: 'vh7_kids', parent: Parent, child: Child, foreignKey: c => c.pid })
  const P = Path.forEnv({ row: Parent }).row

  // 1) Postgres: p1 has x = 'NaN'::float8 (or 'Infinity'::float8)
  //    Bool.not(Ord.lt(DoubleFinite(P.x as any), 0))
  //    Expr.evalResult => Failure(Refusal('ill-typed': argument 1 is NaN, outside Schema.Finite))
  //    Sql.toWhere (PG) => (NOT ((("x" * 2)) < $1::bigint))  [NO NaN screen!] => selects ['p1']!
  //
  // 2) SQLite: p1 has s = 'a\u0000b'
  //    Str.startsWith(EchoText(P.s as any), 'a')
  //    Expr.evalResult => Failure(Refusal('ill-typed': outside Text.schema))
  //    Sql.toWhere (SQLite) => (substr(("s"), 1, length(?)) COLLATE BINARY = ?) [NO NUL screen!] => selects ['p1']!
  //
  // 3) Postgres: p1 has children [{ x: 5.0 }, { x: 'NaN'::float8 }] (also SQLite with JoinText & 'a\u0000b')
  //    Bool.not(Ord.lt(Relation.reduce(P, rel, SumFinite, c => c.x as any), 0))
  //    Expr.evalResult => Failure(Refusal('ill-typed'))
  //    Sql.toWhere (PG) => emits NO NaN/non-finite screen on c.x or on SUM("v") => selects ['p1']!
  ```
- **Cause:**
  1. `packages/metakit/src/sqlShapes.ts:307-311, 319-320, 328, 337, 344` (`foreignMayHoldNul`, `foreignMayBeNaN`, `mayHoldNul`, `mayBeNaN`): returns `false` whenever `op.result` is `Text.schema` or `Schema.Finite`, without checking whether the call's arguments (or `rows.value` for `reduce`) satisfy `op.args` (`foreignArgsWithin`).
  2. `packages/metakit/src/sqlLowering.ts:246-256` (`Call` foreign) and `packages/metakit/src/sqlLowering.ts:386-399` (`lowerRows` `reduce`): never verifies `foreignArgsWithin` (nor screens/refuses inputs whose Schema is wider than `op.args`), whereas `applyForeign` enforces `op.args` Schemas before calling the implementation.
- **Recommended fix:** In `packages/metakit/src/sqlLowering.ts:246-256` and `386-399`, refuse foreign calls and `rows.reduce` when an argument / `rows.value` is not proven within `op.args` via `foreignArgsWithin` (or screen non-finite/NUL inputs); and in `packages/metakit/src/sqlShapes.ts:319-344`, only trust `op.result` in `mayHoldNul`/`mayBeNaN` when `foreignArgsWithin` holds.

---

### H8. `lowerRem` (`sqlIntegerDivision.ts:60-61`) ignores invalid, non-literal, or `null` `onZero` arguments when the divisor is a non-zero literal, returning a remainder where `Expr.evalResult` returns `null` or refuses (`ill-typed`)

- **Claim:** For every term `Sql.toValue` or `Sql.toWhere` lowers, running the SQL on SQLite and Postgres gives what `Expr.evalResult` gives on the same row (including `null` for `nulls: 'strict'` operators and refusal for invalid policy arguments).
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, a: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  // Row: { id: 'r1', a: 7 }

  // 1) Node.Call({ op: Num.remOp, args: [P.a.node, Node.Lit({ value: 2 }), Node.Lit({ value: null })] })
  //    Expr.evalResult => null  (remOp is nulls: 'strict')
  //    Sql.toValue (SQLite & Postgres) => ("a" % 2) => returns 1!
  //
  // 2) Node.Call({ op: Num.remOp, args: [P.a.node, Node.Lit({ value: 2 }), Node.Lit({ value: 'bogus' })] })
  //    Expr.evalResult => Failure(Refusal('ill-typed': expected an onZero policy, got "bogus"))
  //    Sql.toValue (SQLite & Postgres) => ("a" % 2) => returns 1!
  ```
- **Cause:** `packages/metakit/src/sqlIntegerDivision.ts:60-61` silently defaults `onZero` to `'refuse'` whenever `onZeroNode` is not a valid `OnZero` literal (unlike `lowerDiv` at lines 13-15, which rejects invalid/non-literal `onZeroNode` with `unsupported`), and `packages/metakit/src/sqlShapes.ts:171-190` (`mayRefuse`) treats `num.rem` with a non-zero literal divisor as non-refusing without validating `onZeroNode`.
- **Recommended fix:** In `packages/metakit/src/sqlIntegerDivision.ts:60-61`, require `onZeroNode === undefined || (Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value))` and otherwise return `unsupported('num.rem: onZero policy is not a literal')` (matching `lowerDiv` lines 13-15); validate `onZeroNode` in `sqlShapes.ts:171-190` as well.

---

## What Held and Case Counts

All probes ran from `packages/metakit` via `npx tsx .rsound-sql4/<file>` against `node:sqlite`, `@electric-sql/pglite`, and `drizzle-orm` (no `tsc`, no test runner, no `mutate`, no build):

| Probe | Scope | Cases / Comparisons | Outcome |
|---|---|---:|---|
| `probe-01-single-emitters-and-gaps.ts` | PG `-0` in `toUpdate`/`Drizzle.toUpdate`/`toValue` (union-variant & untyped); `checkArgDomain` `'unknown'` bypass; `Schema.Enum` NUL on SQLite; foreign ops & `Relation.reduce` trusting `op.result`; `num.rem` invalid/`null` `onZero`; PG `Match` on `Lit(null)`; SQLite `Arr.has` `COLLATE NOCASE` needle; PG `Arr.has` (`P.ints` vs `1.5`, `Lit([])`, `Lit([null])`) | 42 checks (~75 row comparisons) | Found **H3**, **H5**, **H6**, **H7**, **H8**; SQLite `Arr.has` `COLLATE NOCASE` needle, PG `Arr.has` literal lists/`1.5`, and PG `Match` on `Lit(null)` held |
| `probe-02-nested-options-keyed-checks-folds.ts` | `NullOr(Option)` & `Option(Struct({ x: Option }))` reads/env/`toCheckExact`; `toKeyedUpdate` empty/lone-surrogate; PG `Relation.sum` + derived arithmetic (`div`/`rem`/`addDays`/`addMonths`/`mulScaled`/`when`); `Fn.make(...).where(...)` contract guards; `toCheckExact` lone surrogates / `isLessThan`+`refine` / `isBetweenCodePoints` / nested arrays; boolean union tags; `Sets.of` in `Option(Struct)`; `emit.when`; `whereId` (`NaN`, `Option`) | 60 checks (~130 row comparisons) | Surfaced **H4** (`emit.when`); all other 59 checks held |
| `probe-03-deep-corners.ts` | Non-boolean predicate positions (`toWhere`, `Drizzle.toWhere`, `transition.when`, `emit.when`, `toCheck`); covered `Relation.any`/`every` with refusing child + decisive sibling on PG (`Sql` + `Drizzle`); PG `CASE` mixing `integer[]`/`bigint[]`/`double precision[]`; PG `Arr.has(P.ints, Relation.sum)`; PG `toCheck` `Num.mul(f, 5e-324)` | 28 checks (~55 row comparisons) | Found **H1**, **H4**; PG array `CASE` coercions, `Arr.has(P.ints, Relation.sum)`, and `toCheck` `5e-324` held |
| `probe-04-more-adversarial.ts` | `Relation.any`/`every`/`count`/`sum`/`min` with non-boolean `where` (`Sql` + `Drizzle`); PG `Sql.toUpdate`/`Drizzle.toUpdate` array writes (`INTEGER[]`/`DOUBLE PRECISION[]`/`TEXT[]`); `Eq.among(Lit(null), [null])`; tricky `toCheck` literals; PG mixed array conditionals; `Relation.min` refusing value on filtered-out row; `Schema.Enum` safe-int PG arithmetic | 38 checks (~70 row comparisons) | Confirmed **H4** on `rows.where`; all other 33 checks held |
| `probe-05-fuzz-expr-folds-env.ts` (seed `2026120701`) | 500 random grammar terms (depth 1–3; `toWhere` 2,790, `toValue` 2,814, `Drizzle.toWhere` 2,790) across 6 edge rows (`COLLATE NOCASE`/`RTRIM`, `NaN`, `±Inf`, `-0`, `int4`/`bigint` safe ends, subnormals, NUL, astral, quotes, calendar ends, empty/all-null/mixed/refusing child rows) and 4 partial environments | **8,394 row comparisons** + **936 injection checks** | Independently discovered **H2** (`i=391`) and re-discovered **H1** (`i=232`); 0 injection failures |
| `probe-05b-fuzz-expr-clean.ts` (seed `2026120702`) | 1,000 random grammar terms (depth 1–3; `toWhere` 5,628, `toValue` 5,736, `Drizzle.toWhere` 5,628) over edge rows, `Fn.make(...).where(...)` guards, `Relation.reduce`, same-path-twice reads, and 4 partial environments | **16,992 row comparisons** + **1,894 injection checks** | **0 failures** |
| `probe-06-fuzz-updates-checks-keyed.ts` (seed `2026120703`) | 160 random transitions (`Sql.toUpdate` + `Drizzle.toUpdate`, SQLite + Postgres, with `whereId`, swaps, nullable structs, unions, `Option`, conditional/unconditional `emits`, refusals) + multi-rule `toCheckExact` schemas + reordered nested-struct+bool+int+text composite `Key.by` table (`toKeyedTable`/`orderBy`/`toKeyWhere`/`toKeyedUpdate`) | **2,740 update comparisons** + **20 check comparisons** + **14 keyed comparisons** + **332 injection checks** | **0 failures** |
| `probe-07-verify-all-highs.ts` | End-to-end minimal reproduction of H1–H8 across `Sql` and `Drizzle` on SQLite and Postgres | 23 assertions | Confirmed all 8 Highs |
| **Total** | | **28,500+ row comparisons (+ 3,162 injection checks)** | **8 Highs** |

### Claims that held cleanly outside the 8 Highs

- **Parameter-only lowering (no SQL value interpolation):** Held across all 3,162 fuzzed injection checks and targeted tests (`'`, `"`, `\`, `;`, `--`, `/* */`, `$1`, `?`, `DROP TABLE`) across `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate` (`whereId` + writes + emits), `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `renderAggregate`, `Drizzle.toWhere`, and `Drizzle.toUpdate`; `Sql.toCheck` properly escaped quotes and preserved backslashes/comments/newlines in inlined DDL literals.
- **Third-pass single emitters on their wired sites:**
  - `sqliteCollation` / `withSqliteBinary` held across `Eq.*`, `Str.*`, `Match` (typed and untyped), `whereId`, `variantRefusal`, `Arr.has` (`COLLATE NOCASE` needle), and `relatedSubquery` joins (`Sql` + `Drizzle`).
  - `widenPostgresOperand` + `isIntAst` held across `Schema.Int`, `Schema.Literals([ints])`, `Schema.Enum` of safe ints (`-2147483648`, `±9007199254740991`), and union-variant `Schema.Int` fields.
  - `postgresArrayType` + `typedArm` held across mixed int/float arrays, string arrays, empty/all-null arrays in `CASE`, and `Sql.toUpdate`/`Drizzle.toUpdate` array column writes.
- **Core expression parity, three-valued logic, same-path-twice reads, `Fn` contract guards, combined-absence `Option`s, and partial environments:** Held across all 16,992 fuzzed comparisons in `probe-05b` (`Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere` on SQLite and Postgres), including `Num.div` (all 5 rounding modes), `Num.mulScaled`, `Time.*`, `Str.*`, `Arr.*`, `Sets.*`, `Relation.sum` (3-limb SQLite + PG `BIGINT`), `Relation.min`/`max`/`count`/`reduce`, and `Relation.min` with refusing values on filtered-out rows.
- **`Sql.toUpdate` / `Drizzle.toUpdate` vs `Transition.step`:** Held across all 2,740 fuzzed comparisons (including `whereId`, boolean/string union tags, `Sets.of` in `Option(Struct)` refusal, nullable struct writes, and conditional/unconditional `emits`) outside H3 and H4.
- **`Sql.toCheckExact` / `Drizzle.toCheck` vs `Schema.is`:** Held across all tested `NullOr`/`Option`/`optionalKey`/nested-`Option` wrappers, `isLessThan` + `Expr.refine` combinations on Postgres `NaN`/`±Infinity`, `isBetween`, `isMultipleOf`, `isBetweenCodePoints` omission on SQLite `Schema.String`, lone surrogates in `Expr.refine`, and `5e-324` subnormals outside H4.
- **Keyed tables (`toKeyedTable`, `orderBy`, `toKeyWhere`, `toKeyedUpdate`):** Held on both SQLite and Postgres for reordered nested-struct + boolean + int + text composite `Key.by` declarations, matching `Key.order`, exact selection, injection parameterization, lone-surrogate rejection, and `Transition.step` parity.
