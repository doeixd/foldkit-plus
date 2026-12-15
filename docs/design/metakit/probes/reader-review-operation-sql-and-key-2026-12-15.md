# Reader review: `@doeixd/metakit/operation/sql` and `@doeixd/metakit/key` + `/address`

- **Date:** 2026-12-15
- **Commit reviewed:** `6287a0b7d`
- **Lane:** Lane 3 of `docs/design/metakit-PLAN.md` (`packages/metakit/docs/inventory.md` row 998 & W12 `item-55.md` owed reader review of key equality, order, hash, and encoding)
- **Readers under review:**
  - `@doeixd/metakit/operation/sql` and foreign SQL lowering: `packages/metakit/src/operationSql.ts` (`piece`, `renderPiece`, `lowering`, `lowerings`, `renderCall`, `renderAggregate`), `packages/metakit/src/sqlLowering.ts` (foreign `Call` and `rows.reduce`), `packages/metakit/src/sqlText.ts`, `packages/metakit/src/drizzle.ts`, `packages/metakit/src/sqlBuilders.ts` (`screenForeignResult`, `normalizeNegativeZero`), `packages/metakit/src/sqlRefusal.ts`, and `packages/metakit/src/passes/shapeKind.ts` (`nodeFitsForeignArg`, `foreignCallArgsWithin`, `reduceInputWithin`).
  - `@doeixd/metakit/key` & `@doeixd/metakit/address`: `packages/metakit/src/key.ts`, `packages/metakit/src/keyAdmission.ts`, `packages/metakit/src/keyCodec.ts`, `packages/metakit/src/address.ts`, `packages/metakit/src/keyRow.ts`, `packages/metakit/src/keyTypes.ts`, `packages/metakit/src/ops/traits.ts`, and `packages/metakit/src/hash.ts`.
- **References:** `Expr.evalResult`, `ops/foreignCall.ts` (`applyForeign`), `ops/folds.ts` (`reduceFold`), `Eq.is`, `Ord.lt`, `Str.lt`, `packages/metakit/docs/semantics.md` §5, and Identity Laws 1–7, 12 (`docs/design/metakit-identity-DESIGN.md`).
- **Databases probed:** Postgres (PGlite) and SQLite (`node:sqlite`).
- **Verdict:**
  - **`@doeixd/metakit/operation/sql` & foreign SQL lowering:** **1 High, 1 Medium, 1 Low.**
  - **`@doeixd/metakit/key` & `@doeixd/metakit/address`:** **0 High, 0 Medium, 2 Low.**

---

## Findings

### H1. `nodeFitsForeignArg` falsely proves `Arr.at` over `Schema.Array(Schema.Number)` fits `Schema.Finite` and `Schema.Array(Schema.String)` fits `Text.schema`, bypassing `foreignCallArgsWithin` on Postgres (`NaN`) and SQLite (`\u0000`)

- **Severity:** High (wrong rows included in `WHERE` and concrete values returned in `toValue` where `Expr.evalResult` refuses `'ill-typed'`).
- **Area:** `@doeixd/metakit/operation/sql` / foreign SQL lowering.
- **Location:**
  - `packages/metakit/src/passes/shapeKind.ts:139-143` (`nodeFitsForeignArg`, `Call` arm)
  - Consumed by `packages/metakit/src/sqlLowering.ts:496` (`foreignCallArgsWithin`)
- **Cause:**
  For any non-foreign `Call` other than `null.coalesce`, `nodeFitsForeignArg` falls through to `operandKind(at)` and unconditionally passes `finite = true` to `targetAcceptsNumber(target.ast, isAlwaysInteger(at), true)` and `noNul = true` to `targetAcceptsText(target.ast, true)`.
  While arithmetic and string primitives refuse non-finite numbers and NUL bytes themselves, `arr.at` returns the raw element of an array or tuple without screening `NaN`, `±Infinity`, or `\u0000`. Consequently, `foreignCallArgsWithin` returns `true` when `Arr.at(row.nums, 0)` (over `Schema.Array(Schema.Number)`) is passed to a foreign operation declaring `args: [Schema.Finite]`, or when `Arr.at(row.strs, 0)` (over `Schema.Array(Schema.String)`) is passed to a foreign operation declaring `args: [Text.schema]`. SQL then lowers the foreign call unscreened and evaluates it directly on `NaN` or `\u0000`, whereas `applyForeign` (`ops/foreignCall.ts:125-138`) checks `op.checkArgs` and returns `Refusal('ill-typed')`.
- **Concrete minimal inputs (reproduced live on PGlite and `node:sqlite`):**
  1. **Postgres (`NaN`):**
     ```ts
     const Row = Schema.Struct({ nums: Schema.Array(Schema.Number) })
     const p = Path.from(Schema.Struct({ row: Row })).row
     const isPos = Op.define({
       id: 'probe.isPos',
       version: 1,
       args: [Schema.Finite],
       returns: Schema.Boolean,
     })
     // impl: x => x > 0
     // SQL lowering: x => piece`${x} > 0`
     const expr = isPos(Arr.at(p.nums, 0))
     // Row in DB: { id: 1, nums: ARRAY['NaN'::float8] }, { id: 2, nums: ARRAY[5.0::float8] }
     ```
     - `Sql.toValue` / `Sql.toWhere` lowers to `((("nums")[1] + 0) > 0)`.
     - `Expr.evalResult` on `{ row: { nums: [NaN] } }` returns **`Refusal('ill-typed')`** (`probe.isPos@1: argument 1 is NaN, outside its Schema (Expected a finite number)`).
     - PGlite `toValue` returns **`true`** for row `1`, and `toWhere` returns ids **`[1, 2]`** (including `[NaN]`).
  2. **SQLite (`\u0000` NUL):**
     ```ts
     const Row = Schema.Struct({ strs: Schema.Array(Schema.String) })
     const p = Path.from(Schema.Struct({ row: Row })).row
     const startsA = Op.define({
       id: 'probe.startsA',
       version: 1,
       args: [Text.schema],
       returns: Schema.Boolean,
     })
     // impl: s => s.startsWith('a')
     // SQL lowering: s => piece`substr(${s}, 1, 1) = 'a'`
     const expr = startsA(Arr.at(p.strs, 0))
     // Row in DB: { id: 1, strs: '["a\\u0000b"]' }, { id: 2, strs: '["a"]' }
     ```
     - `Sql.toValue` / `Sql.toWhere` lowers to `(substr(json_extract("strs", '$[0]'), 1, 1) = 'a')`.
     - `Expr.evalResult` on `{ row: { strs: ['a\u0000b'] } }` returns **`Refusal('ill-typed')`** (`probe.startsA@1: argument 1 is a\x00b, outside its Schema (text holding a NUL character)`).
     - `node:sqlite` `toValue` returns **`1`** for row `1`, and `toWhere` returns ids **`[1, 2]`** (including `['a\u0000b']`).
- **Recommended fix:**
  In `packages/metakit/src/passes/shapeKind.ts:nodeFitsForeignArg`, handle `!Node.isForeign(op) && op.id === 'arr.at'` explicitly before the `operandKind` fallback:
  - If `args[0]` is a literal array, check its element(s) at `literalPosition(args[1])` (or every element when dynamic) against `value === null || value === undefined || check.is(value)`.
  - Otherwise call `elementAstsAt(args[0], args[1])`: return `false` when `Option.isNone(asts)`, else `asts.value.every(el => astFitsTarget(el, target.ast, check.is))`.

---

### M1. `reduceInputWithin` does not check that `op.result` fits `op.args[0]`, allowing `rows.reduce` to lower when step 2 refuses `'ill-typed'`

- **Severity:** Medium (SQL returns a concrete value where `Expr.evalResult` refuses `'ill-typed'` on `>= 2` related rows when `op.returns` is wider than `op.args[0]`).
- **Area:** `@doeixd/metakit/operation/sql` / `rows.reduce` SQL lowering.
- **Location:**
  - `packages/metakit/src/passes/shapeKind.ts:177-188` (`reduceInputWithin`)
  - Consumed by `packages/metakit/src/sqlLowering.ts:631` (`lowerRows`)
- **Cause:**
  `reduceFold` (`packages/metakit/src/ops/folds.ts:351`) feeds each intermediate result back into `op.args[0]` (`acc = applyForeign(op, [acc, value], foreign)`). `reduceInputWithin` checks `identity.value` against `op.args[0]` and `value.value` against `op.args[1]`, but never checks that `op.result` fits `op.args[0]`. When `op.result` is wider than `op.args[0]` (e.g. `args: [Schema.Int, Schema.Int]`, `returns: Schema.Finite`), SQL lowers the aggregate and returns a value while `reduceFold` refuses `'ill-typed'` on the second row.
- **Concrete minimal input (reproduced live on `node:sqlite`, same on PGlite):**
  ```ts
  const halfSum = Op.define({
    id: 'probe.halfSum',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Finite,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  // impl: (a, b) => (a + b) / 2; SQL aggregate: AVG(v)
  // Related rows for parent 1: [{ v: 1 }, { v: 3 }]
  ```
  - `Expr.evalResult` returns **`Refusal('ill-typed')`** (`probe.halfSum@1: argument 1 is 0.5, outside its Schema (Expected an integer)`).
  - `Sql.toValue` lowers and `node:sqlite` returns **`2`**.
- **Recommended fix:**
  In `packages/metakit/src/passes/shapeKind.ts:reduceInputWithin`, also require `op.result !== undefined && astFitsTarget(op.result.ast, op.args[0]!.ast, op.checkArgs[0]!.is)`.

---

### L1. `operationSql.ts` `parenthesized` does not guard against a trailing SQL `--` line comment in a `piece` template

- **Severity:** Low (syntax error when a lowering template ends in a `--` comment; cannot cause a wrong answer or SQL injection because `piece` holes are strictly typed `SqlPiece` values).
- **Area:** `@doeixd/metakit/operation/sql`.
- **Location:** `packages/metakit/src/operationSql.ts:283-287` (`parenthesized`).
- **Concrete minimal input (reproduced live on `node:sqlite`):**
  - `lowering(op, { sqlite: x => piece\`${x} + 1 -- add one\` })` renders `NULLIF(NULLIF(("x" + 1 -- add one), 9e999), -9e999)`, which fails with `Error: incomplete input` because the closing `)` is commented out.
- **Recommended fix:**
  Include a newline before `)` when the rendered fragment contains `--` (or emit `combine(['(', inner, '\n)'])` when any template string in `fragment` contains `--`).

---

### L2. `keyCodec.ts:normalized` converts non-plain class instances into plain objects, so `Key.encode` accepts instances that `Key.decodeJson` and `Equal.equals` reject

- **Severity:** Low (only affects invalid/untyped non-plain objects cast past TypeScript; does not violate Identity Laws 1–7 on drawn keys).
- **Area:** `@doeixd/metakit/key`.
- **Location:** `packages/metakit/src/keyCodec.ts:48-57` (`normalized`).
- **Cause:**
  `normalized` checks `typeof value === 'object' && value !== null` without verifying `isPlainObject` (`proto === Object.prototype || proto === null`), rebuilding any object via `Object.fromEntries(Object.entries(value)...)`. This strips the prototype of class instances like `new Date()` or `new Map()`, turning `new Date()` into `{}`. By contrast, `Key.decodeJson` runs `hash.ts:canonical`, which checks `isPlainObject` (`hash.ts:110-113`) and rejects class instances as `'not-canonical'`.
- **Concrete minimal inputs (reproduced live):**
  - `Key.encode(Schema.Struct({}))(new Date() as any)` returns `'{}'`, while `Key.decodeJson(Schema.Struct({}))(new Date())` fails with `InvalidKey('not-canonical')`.
  - `Key.encode(Schema.Struct({ a: Schema.Int }))(Object.assign(new Date(), { a: 1 }) as any)` returns `'{"a":1}'`, while `Key.decodeJson` fails with `InvalidKey('not-canonical')`.
- **Recommended fix:**
  In `packages/metakit/src/keyCodec.ts:51`, check `isPlainObject(value)` (`proto === Object.prototype || proto === null`) before mapping `Object.entries(value)`, leaving class instances untouched so Schema encoding / `canonical` rejects them.

---

### L3. `Key.by` rejects a single structured field whose Schema is wrapped in `Schema.suspend`

- **Severity:** Low (definition-time throw; never produces a wrong answer).
- **Area:** `@doeixd/metakit/key`.
- **Location:** `packages/metakit/src/key.ts:145-150` (`Key.by`).
- **Cause:**
  Line 147 checks `!SchemaAST.isArrays(schema.ast) && !SchemaAST.isObjects(schema.ast)` without unwrapping `SchemaAST.isSuspend`, whereas `keyAdmission.ts`, `keyCodec.ts`, and `orderForAst` all unwrap `Suspend`.
- **Concrete minimal input (reproduced live):**
  ```ts
  const SuspTuple = Schema.suspend(() => Schema.Tuple([Schema.Int, Text.wellFormed]))
  Arr.keyed(Schema.Struct({ id: SuspTuple, v: Schema.Int }), Key.by(r => r.id))
  // Throws: Error: [metakit] Key.by: use a direct selector for a scalar key
  ```
- **Recommended fix:**
  Unwrap `SchemaAST.isSuspend` (with a cycle set) before testing `SchemaAST.isArrays` / `SchemaAST.isObjects` at `packages/metakit/src/key.ts:147`.

---

## Areas verified with zero divergences

### `@doeixd/metakit/operation/sql` & foreign SQL lowering
- **`piece` / `renderPiece` injection & placeholder ordering:** `PIECE_TAG` and `RAW_TAG` are private symbols; `piece` rejects any non-`SqlPiece` hole at runtime. `renderPieceWith` walks holes strictly left-to-right and renders each argument where it appears, so reordered and duplicated argument holes (`piece\`(${c} - ${b}) + ${a} + ${c}\``) bind `$1..$4` (Postgres) and `?` (SQLite) in exact text order (verified live on both PGlite and `node:sqlite`).
- **`loweringOf` identity check:** `operationSql.ts:208-223` checks `differenceFrom(entry.op, op)` so a lowering registered under one `id@version` cannot silently serve a different operation descriptor.
- **`screenForeignResult` & `-0` normalization:** On PGlite, `screenForeignResult` works cleanly over `numeric`, `bigint`, `int4`, and `SUM(bigint)` in `rows.reduce`, and clears `-0.0` with `+ 0`. On `node:sqlite`, `NULLIF(NULLIF((-"x"), 9e999), -9e999)` over `0.0` yields `+0` (`Object.is(val, -0) === false`).
- **`nulls: 'own'` refusal absorption & `RewritePolicy` gating:** `sqlLowering.ts:541` wraps `nulls: 'own'` calls in `absorb`, refusing unscreenable operands (`arr.at`, untotal foreign ops). `Opt.isNone(totalForeign(Arr.at(p.nums, 0)))` is safely refused by `sqlRefusal.ts:288` (`foreignArgsWithin`). Note: `nulls: 'strict'` lowerings are not wrapped in `absorb` and are therefore required by contract to be SQL null-strict (e.g. a lowering using `CASE WHEN ${x} > 0 THEN TRUE ELSE FALSE END` instead of `${x} > 0` returns `false` on `NULL`, which is a lowering-author contract obligation).

### `@doeixd/metakit/key` & `@doeixd/metakit/address` (Identity Laws 1–7, 12)
- **Law 1 (Admission):** Refuses `Schema.Number`, `Schema.Finite`, `Schema.String`, `Text.schema` (lone surrogates), `Schema.BigInt`, `Schema.NullOr`, `Schema.Option`, `Schema.optionalKey`, `Schema.optional`, `Schema.Redacted`, `Schema.Array`, `Schema.Record`, `Schema.Class`, `Schema.withDecodingDefault`, and mixed-kind unions with exact paths and reasons. Admits `Schema.Int`, `Schema.Boolean`, `Text.wellFormed`, `Id.make`, safe-integer/boolean/well-formed-text literals (including `Literal(-0)`), same-kind scalar unions, `Schema.brand`, `Schema.suspend` (acyclic), empty/non-empty structs (including `'__proto__'` field), and fixed tuples.
- **Laws 2, 3, 7 (Equality, Hash, Total Order):** Reflexive, symmetric, transitive, antisymmetric, and total across `-0` vs `0` (including nested in structs/tuples), different struct key insertion orders, `Object.create(null)`, `'__proto__'` struct fields, `EmptyStruct`/`EmptyTuple`, `Suspend` tuples, and astral Unicode (`\uFFFF` < `\u{10000}` by code point, matching `Str.lt` rather than UTF-16 code units). `Key.equivalence`, `Equal.equals`, `Key.order === 0`, `Key.hash`, and Effect's `Hash.hash` all agree.
- **Laws 4, 5, 6 (Injective, Canonical, Compositional Encoding):** All three forms (`encodeJson`, `encode`, `encodeSegments`) round-trip cleanly across all admitted shapes (including `Literal(1)`, `Literal(true)`, `Literal(-0)`, `Literals([1, 2])`, `Union([Int, Literal(1)])`, `'__proto__'`, `BrandedInt`, `EmptyStruct`, `EmptyTuple`, `Suspend` tuples). Non-canonical inputs (`1.0`, `1e0`, `-0`, `' 1'`, `['01']`, `['1e2']`, `['+1']`, `['-0']`, `['TRUE']`, `['1']` for bool, `"\u0061"`, NUL, lone surrogates, out-of-order struct fields, `{ a: 1, extra: undefined }` in `decodeJson`, holey arrays) are all refused.
- **Law 12 (Addresses):** `Address.make` normalizes `-0` to `0` so `Address.text`, `Address.segments`, `Equal.equals`, `Hash.hash`, and `PrimaryKey.value` all agree. `Address.decode` refuses non-canonical JSON, extra whitespace, `{"__proto__":1,"key":1}`, and wrong roots/fields; `Address.decodeSegments` refuses short/long segment arrays.
