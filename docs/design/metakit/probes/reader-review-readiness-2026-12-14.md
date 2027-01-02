# Reader Review: `queryReadiness` (`@doeixd/metakit/graph/readiness`)

- **Date:** 2026-12-14
- **HEAD commit:** `0a6b40cfb`
- **Reader reviewed:** `queryReadiness` ([`packages/metakit/src/graph/readiness.ts`](../../../../packages/metakit/src/graph/readiness.ts))
- **Reference:** `Sql.toWhere` ([`packages/metakit/src/sql.ts`](../../../../packages/metakit/src/sql.ts), [`sqlPipeline.ts`](../../../../packages/metakit/src/sqlPipeline.ts), [`sqlLowering.ts`](../../../../packages/metakit/src/sqlLowering.ts), [`sqlText.ts`](../../../../packages/metakit/src/sqlText.ts), [`sqlRender.ts`](../../../../packages/metakit/src/sqlRender.ts)), `Expr.residualize` ([`ops/residualize.ts`](../../../../packages/metakit/src/ops/residualize.ts)), `Expr.evalResult` ([`ops/eval.ts`](../../../../packages/metakit/src/ops/eval.ts))
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

**Needs fixes (4 High, 3 Medium, 1 Low).**

- **Total cases executed:** 3,071 distinct `(query, partialEnv)` cases (71 targeted adversarial checks + 3,000 seeded generated queries) and 19,856 concrete row evaluation comparisons.
- **Generated conformance on Schema-typed boolean queries (`probe3-generated.ts`, seed `20261214`, 3,000 queries):**
  - 0 `ready`-but-`Sql.toWhere`-refused disagreements, 0 `unsupported`-but-`Sql.toWhere`-succeeded disagreements, and 0 evaluation mismatches across all 19,856 row evaluations on the 1,241 `ready` queries.
  - 8 occurrences of `missing-was-given` (all caused by H4: `Opaque` with declared parameter `reads` inside a row-dependent branch).
- **Targeted adversarial probes (`probe1-targeted.ts`, `probe2-deep.ts`, `probe2b-rest.ts`):**
  - Found 4 High, 3 Medium, and 1 Low discrepancies where `queryReadiness` disagrees with `Sql.toWhere`, `Expr.evalResult`, or its own `missing` contract.

| Severity | Count | Summary |
|---|---:|---|
| **High** | 4 | H1: `lowerNode` skips boolean-domain check (`lowerPredicate`); H2: wildcard `'*'` in `Path.isPrefix` treats unbound `env['*']` as a row column (silently wrong SQL); H3: renderer-only structural refusals (column collisions, nested related rows, >65,535 params) reported as `ready: true`; H4: `Opaque` with given parameter `reads` inside a branch falsely reported as `missing` instead of `unsupported`. |
| **Medium** | 3 | M1: `Symbol` in `partialEnv` throws uncaught `Error` instead of returning `unsupported`; M2: literal key `'*'` in `params` subsumes sibling missing parameters in `minimizePaths`; M3: complete `Schema.Record`, `Schema.Unknown` object, or `Schema.Struct` with omitted `optionalKey` reported as `missing` even when supplied in `partialEnv`. |
| **Low** | 1 | L1: JSDoc omits default `'postgres'` dialect and signature leaves `A` unconstrained despite checking a filter predicate. |

---

## Detailed Findings

### High Findings

#### H1. `queryReadiness` calls `lowerNode` instead of `lowerPredicate`, returning `ready: true` for expressions `Sql.toWhere` refuses

- **Location:** `packages/metakit/src/graph/readiness.ts:58` vs `packages/metakit/src/sqlPipeline.ts:164-167`, `packages/metakit/src/sqlLowering.ts:147-154`.
- **Cause:** `Sql.toWhere` lowers via `lowerPredicate(node, at, 'toWhere')`, which runs `checkArgDomain('toWhere', fronted(node), 'boolean')` before lowering. `queryReadiness` calls `lowerNode(residual.node, { dialect: 'postgres', rowPrefix })`, which skips `checkArgDomain`.
- **Repro 1 (validly typed `Expr<Env, boolean>` without Schema AST):**
  ```ts
  const untypedFlag = Path.of<{ readonly row: { readonly flag: boolean } }>().row.flag
  queryReadiness(untypedFlag, {})
  // Reader outcome:    { ready: true, residual: untypedFlag }
  // Reference outcome: Sql.toWhere(residual) -> Failure:
  //   '[sql/metakit.sql.lower@1] toWhere: the kind of operand "row.flag" is not known from its Schema, which SQL needs to check as evaluation does (expected boolean)'
  ```
- **Repro 2 (non-boolean expressions accepted by unconstrained `<Env, A>` signature):**
  - `row.a` (`Schema.Int`), `row.t` (`Schema.String`), `Expr.lit(42)`, `row.mixed` (`Schema.Union([Schema.Boolean, Schema.Int])`), `Relation.count(row, rel)`, `Expr.matchOrElse(row.t, { a: Expr.lit(1) }, Expr.lit(2))`.
  - **Reader outcome:** `{ ready: true }` for all six.
  - **Reference outcome:** `Sql.toWhere` refuses all six as ill-typed (`expected boolean`).

#### H2. Wildcard segment `'*'` in `Path.isPrefix` treats unbound `env['*']` (or any parameter under `rowPrefix = ['*']`) as a row column, producing silently wrong SQL

- **Location:** `packages/metakit/src/graph/readiness.ts:51`, `packages/metakit/src/pathSegments.ts:8,15-21`, `packages/metakit/src/sqlLowering.ts:465`.
- **Cause:** `Path.isPrefix` delegates to `sameSegment(a, b) => a === b || a === '*' || b === '*'`. When an environment has a top-level slice literally named `'*'`, `Path.isPrefix(['row'], ['*', 'x'])` returns `true`. `queryReadiness` filters `['*', 'x']` out of `missing` and calls `lowerNode`, which also uses `Path.isPrefix`, stripping the first segment and lowering `env['*'].x` as column `"x"` (i.e. `row.x`). Symmetrically, if `rowPrefix` is `['*']`, `Path.isPrefix(['*'], ['params', 'p'])` returns `true` and treats `params.p` as column `"p"`.
- **Repro:**
  ```ts
  const StarEnv = {
    row: Schema.Struct({ x: Schema.Int }),
    '*': Schema.Struct({ x: Schema.Int }),
  }
  const eStar = Expr.in(StarEnv, env => Ord.gt(env['*'].x, 0))
  queryReadiness(eStar, {})
  // Reader outcome:    { ready: true, residual: eStar } (no missing params!)
  // Sql.toWhere:       Success { text: '("x" > $1::bigint)', params: [0] } (reads row.x!)
  // Reference eval:    Expr.evalResult(eStar, { row: { x: 10 }, '*': { x: -5 } }) -> Success(false)
  // SQL on row.x = 10: TRUE (silently disagrees with evaluation!)
  ```

#### H3. `queryReadiness` skips renderer-level structural checks, returning `ready: true` for queries `Sql.toWhere` always refuses

- **Location:** `packages/metakit/src/graph/readiness.ts:58` vs `packages/metakit/src/sqlRender.ts:127`, `packages/metakit/src/sqlText.ts:120-126,163-167`.
- **Cause:** Without `options.prepare`, `queryReadiness` only runs `lowerNode` (which produces `SqlPiece[]`) and never runs the renderer checks that are independent of foreign/relation configuration.
- **Repros (all return `{ ready: true }` in `queryReadiness`, all fail in `Sql.toWhere`):**
  1. **Column name collision (`sqlRender.ts:127`):**
     ```ts
     const CollideRow = Schema.Struct({ a_b: Schema.Int, a: Schema.Struct({ b: Schema.Int }) })
     const eCollide = Expr.in({ row: CollideRow }, ({ row }) => Ord.gt(row.a_b, row.a.b))
     // queryReadiness(eCollide, {}) -> { ready: true }
     // Sql.toWhere(residual)        -> Failure: '[sql/metakit.sql.lower@1] paths "a_b" and "a.b" both name the column "a_b"'
     ```
  2. **Nested related rows (`sqlText.ts:163`):**
     ```ts
     const eNestedRel = Expr.in({ row: Row }, ({ row }) =>
       Relation.any(row.p, rel, each => Ord.gt(each.score, 0)),
     )
     // queryReadiness(eNestedRel, {}) -> { ready: true }
     // Sql.toWhere(residual, { table: 'parents', relations: [[rel, { table: 'children', foreignKey: 'parentId' }]] })
     //   -> Failure: '[sql/metakit.sql.lower@1] rows related to a row reached through "p"'
     ```
  3. **Postgres parameter limit (`sqlText.ts:120`):**
     - `Expr.all(...Array.from({ length: 65_536 }, (_, i) => Ord.gt(row.a, i)))`
     - `queryReadiness` -> `{ ready: true }`
     - `Sql.toWhere` -> Failure: `'[sql/metakit.sql.lower@1] postgres binds at most 65535 parameters in one statement, and this one binds more'`

#### H4. `Opaque` with declared parameter `reads` inside a row-dependent branch is falsely reported as `missing` even when its parameters are given

- **Location:** `packages/metakit/src/graph/readiness.ts:45-55`, `packages/metakit/src/ops/residualize.ts:407-417`.
- **Cause:** `Expr.residualize` intentionally skips evaluating `Opaque` nodes when `inBranch === true` (inside a row-dependent `If` or `Match` arm) to avoid executing opaque side-logic on untaken branches. The `Opaque` node remains in `residual`, so `Expr.reads(residual)` still includes its declared parameter reads (`['params', 'p']`). `queryReadiness` does not distinguish a read that was left un-substituted because it is inside an unevaluated `Opaque` from a genuinely absent parameter, so it returns `{ ready: false, missing: Option.some([['params', 'p']]), unsupported: Option.none() }` even though `params.p` was supplied.
- **Repro (also occurred 8 times in `probe3-generated.ts`, e.g. #95, #387, #733):**
  ```ts
  const eOpaqueBranch = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
    Expr.when(Ord.gt(row.a, 0), {
      then: Expr.opaque({ name: 'checkP', reads: [params.p] }, env => env.params.p > 0),
      else: Expr.lit(true),
    }),
  )
  queryReadiness(eOpaqueBranch, { params: { p: 5 } })
  // Reader outcome:    { ready: false, missing: Some([['params', 'p']]), unsupported: None }
  // Expected outcome:  params.p IS given; the query is unsupported (opaque term cannot lower to SQL).
  ```
  Same behavior occurs inside `Expr.matchOrElse` branches (`probe2b-rest.ts` E5).

---

### Medium Findings

#### M1. `Symbol` in `partialEnv` throws an uncaught `Error` instead of returning `unsupported`

- **Location:** `packages/metakit/src/graph/readiness.ts:45` vs `packages/metakit/src/sqlPipeline.ts:139-145`.
- **Cause:** `Sql.toWhere(expr, { env })` checks `holdsSymbol(value)` before specializing and returns `Result.fail(LowerUnsupportedError)`. `queryReadiness` passes `partialEnv` directly to `Expr.residualize`, which constructs a `Lit(Symbol(...))` that throws in `Node.key` when laws or `lowerNode` key it.
- **Repro:**
  ```ts
  const eP = Expr.in({ row: Row, params: Params }, ({ row, params }) =>
    Bool.and(Ord.gt(row.a, params.p), Ord.gt(row.a, params.p)),
  )
  queryReadiness(eP, { params: { p: Symbol('bad') as any } })
  // Reader outcome:    throws Error('[metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key')
  // Reference outcome: Sql.toWhere(eP, { env: { params: { p: Symbol('bad') } } })
  //   -> Failure: '[sql/metakit.sql.lower@1] the parameter "params" holds a symbol, which is not a value a column holds'
  ```

#### M2. Literal key `'*'` in `params` subsumes sibling missing parameters in `minimizePaths`

- **Location:** `packages/metakit/src/graph/readiness.ts:50`, `packages/metakit/src/graph/match.ts:42-51`.
- **Cause:** `minimizePaths` uses `covers`, which treats `'*'` as a wildcard matching any single segment. If `params` has a literal field named `'*'`, missing `['params', '*', 'a']` (or `['params', '*']`) subsumes and drops `['params', 'b', 'a']` (or `['params', 'other']`) from `missing`.
- **Repro:**
  ```ts
  const StarParams = Schema.Struct({ '*': Schema.Int, other: Schema.Int })
  const e = Expr.in({ row: Row, params: StarParams }, ({ row, params }) =>
    Bool.and(Ord.gt(row.a, params['*']), Ord.gt(row.a, params.other)),
  )
  queryReadiness(e, {})
  // Reader outcome:   missing = Some([['params', '*']])  (['params', 'other'] omitted!)
  // Expected outcome: missing = Some([['params', '*'], ['params', 'other']])
  ```

#### M3. Complete `Schema.Record`, `Schema.Unknown` (object), or `Schema.Struct` with omitted `optionalKey` values in `partialEnv` are reported as `missing`

- **Location:** `packages/metakit/src/graph/readiness.ts:45-55`, `packages/metakit/src/ops/partial.ts:16-26,148-157`.
- **Cause:** `lookupPartial` treats a plain object as whole only if its Schema is a closed struct (no index signatures) with every declared property present. Passing `{ params: { rec: { k: 1 } } }` for a `Schema.Record`, `{ params: { unk: { x: 1 } } }` for `Schema.Unknown`, or `{ params: { opt: { a: 1 } } }` for a struct with an omitted `Schema.optionalKey` leaves the `Path` un-substituted in `residual`, so `queryReadiness` reports the already-supplied parameter in `missing` (e.g. `[['params', 'rec']]`).

---

### Low Findings

#### L1. JSDoc and type signature underspecify default dialect and filter domain

- **Location:** `packages/metakit/src/graph/readiness.ts:28-43,58`.
- **Detail:** `queryReadiness` documents that it "checks the residual filter" and defaults to structural SQL lowering, but (a) does not document that the default dialect is `'postgres'` (queries can be ready on Postgres and refused on SQLite unless `prepare` is supplied), and (b) types `expr` as `Expr.Expr<Env, A>` with unconstrained `A` rather than `Expr.Expr<Env, boolean | null>` (which compounds H1).

---

## Probes Run and Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-readiness\` before execution and run with `npx tsx` from `C:\Users\Patrick\ui-sdk-work`.

### 1. `probe1-targeted.ts` (50 checks, 9 discrepancies)
- **Section 1 (Non-boolean & unknown-kind):** 1a `row.a` (`DIFF`, H1), 1b `row.t` (`DIFF`, H1), 1c `Expr.lit(42)` (`DIFF`, H1), 1d `Path.of().row.flag` (`DIFF`, H1), 1e `row.flag` (`OK`).
- **Section 2 (Wildcard `'*'`):** 2a `env['*'].x > 0` (`DIFF`, H2), 2b `params['*'].a` + `params.b.a` (`DIFF`, M2).
- **Section 3 (Renderer-only refusals):** 3a column collision `row.a_b > row.a.b` (`DIFF`, H3), 3b foreign op without SQL lowering (`DIFF`, documented as requiring `prepare`), 3c direct `Relation.any(row, rel, ...)` (`OK` vs `Sql.toWhere` with `table`/`relations`), 3d nested `Relation.any(row.p, rel, ...)` (`DIFF`, H3).
- **Section 4 (Opaque in branch):** 4a `Opaque(reads: [params.p])` inside `when(row.a > 0, ...)` with `{ params: { p: 5 } }` (`DIFF`, H4).
- **Section 5 (Record parameter):** 5a `Opt.isNone(params.rec)` with `{ params: { rec: { k: 1 } } }` (`DIFF`, M3).
- **Section 6 (`Symbol` / `BigInt` / `Function` in `partialEnv`):** `Symbol` threw uncaught `Error` (`DIFF`, M1); `BigInt` and `Function` returned `unsupported` matching `Sql.toWhere` (`OK`).
- **Section 7 (Adversarial numbers & strings):** 27 checks across `NaN`, `Infinity`, `-Infinity`, `-0`, `±MAX_SAFE_INTEGER`, `±(MAX_SAFE_INTEGER+1)`, `null`, wrong types, `'\0'`, `'a\0b'`, `'\uD800'`, `'\uDFFF'`, `''` — all 27 `OK` (both `Sql.toWhere` and `Expr.evalResult` agreed).
- **Section 8 (`Arr.any` over `params.items`):** empty, `[1, 5, 10]`, `[1, NaN]`, `[2^53]` — all 4 `OK`.
- **Section 9 (Delimiter keys & `Path.root()`):** `params['x.y']` vs `params.x.y` and `rowPrefix: Path.root()` — all 3 `OK`.

### 2. `probe2-deep.ts` (12 checks, 6 discrepancies)
- **Section A (More non-boolean / unknown-kind):** A1 `Expr.lit(null)` (`OK`), A2 `when(row.flag, null, null)` (`OK`), A3 `row.mixed` (`DIFF`, H1), A4 `Relation.count(row, rel)` (`DIFF`, H1), A5 `Expr.matchOrElse` returning number (`DIFF`, H1), A6 `Opt.getOrElse(untypedFlag, true)` (`OK`, both refuse), A7 `when(row.flag, untypedFlag, true)` (`OK`, both refuse).
- **Section B (Wildcard `'*'` in `rowPrefix` & `params`):** B1 `rowPrefix: ['*']` treats `params.p` as column (`DIFF`, H2); B2 `params['*']` + `params.other` omits `params.other` (`DIFF`, M2).
- **Section C (Postgres parameter limit):** C1 65,536 bound parameters (`DIFF`, H3 — `queryReadiness` returns `ready: true`, `Sql.toWhere` refuses).
- **Section D (Related rows):** D1 missing `params.p` inside `Relation.any` (`OK`), D2 given `params.p` inside `Relation.any` (`OK`), D3 reading outer `row.a` rejected at construction by `Relation.any`.

### 3. `probe2b-rest.ts` (9 checks, 4 diffs — 3 real findings, 1 sound Schema-based fold)
- **D4:** `Opaque` inside `Relation.any` rejected at construction (`OK`).
- **E1–E3:** Dead branches (`when` with missing param, `when` with unread opaque, `andThen` with `all = false`) — all 3 `OK` (`ready: true`).
- **E4:** `Bool.and(params.all, Ord.gt(row.a, params.p))` with `all = false` and `params.p: Schema.Int` folded to `false` (`ready: true`) — sound under the `Schema.Int` precondition (`cannotRefuse` holds).
- **E5:** `Opaque(reads: [params.p])` inside `Expr.matchOrElse` branch with `{ params: { p: 5 } }` falsely reported `missing: [['params', 'p']]` (`DIFF`, H4).
- **F1–F2:** Struct with omitted `optionalKey` and `Schema.Unknown` plain object falsely reported as `missing` (`DIFF`, M3).
- **G1:** Column collision with explicit `prepare: r => Sql.toWhere(r)` properly returns `unsupported` (`OK`).

### 4. `probe3-generated.ts` (Seed `20261214`, 3,000 queries, 19,856 row evaluations)
- **Distribution:** `ready: 1,241`, `unsupported: 693`, `missing: 950`, `undeclared: 116`.
- **Results:**
  - `ready-reads-non-row`: 0
  - `ready-sql-refused`: 0
  - `ready-eval-mismatch`: 0 (across 19,856 row evaluations)
  - `unsupported-reads-non-row`: 0
  - `unsupported-sql-succeeded`: 0
  - `missing-empty`: 0
  - `missing-omitted-read`: 0
  - `undeclared-but-reads-some`: 0
  - `missing-was-given`: **8 occurrences** (all H4: `Opaque(reads: [params.p])` inside a row-dependent `If`/`Match` branch when `params.p` was given).
