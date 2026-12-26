# Gemini's review of step 3, parts A to D, 2026-12-26

By `gemini-4-neon-high`, of the tree at `05236ae1a`: the first part of §7's step 4. The coordinator read it and gave the findings out; each lane reproduces its own before it repairs. The probe files it names were kept beside the lanes' notes, not in the repository.


Every claim below is marked **ran** (observed by running a Vitest probe) or **read** (observed by reading source or documentation).
All 8 findings below were checked against `gh issue list --state open --limit 100` (**ran**) and against the excluded set (`#904`, `#917`, `#951`, `#965`, `#970`, `#971`, `#972`); none duplicates an open issue in that list.
Every finding below was **ran**; there are no unrun findings.

Probe files left beside this document:
- `probe-a-keyed.test.ts` (Part A generated and targeted tests)
- `probe-b-keys.test.ts` (Part B generated pairwise tests)
- `probe-c-surrogates.test.ts` (Part C expression, literal, record, fold, and SQL tests)
- `probe-c-history.test.ts` (Part C History, SQL keyed, `matchTagsExhaustive`, and `Rec.get`/`Eq.is` literal tests)
- `probe-d-option-paths.test.ts` (Part D path constructors, container shapes, `Artifact.decodeForSchema`, and generated tests)
- `probe-verify-extra.test.ts` (extra checks for `Transition.move`, `Path.at`, `Artifact.decodeExpr`, and `matchTagsExhaustive`)

---

## Findings (Worst First)

### 1. [Part C] `arr.patch` expression leaks raw lone surrogates and disagrees across `eval`, `compile`, and `residualize`

**Shrunk program (ran, `probe-c-surrogates.test.ts`):**
- Schema:
  ```ts sketch
  const Row = Schema.Struct({ id: Schema.Int, '\uD800': Schema.Int })
  const Env = Schema.Struct({ items: Schema.Array(Row) })
  ```
- Stored value: `{ items: [{ id: 1, '\uD800': 7 }] }`
- Term: `Eq.is(arr.patch(state.items, each => Eq.is(each.id, 999), () => [['id', Expr.lit(0)]]), state.items)` (no-op `Node.Rows` with `patchFold`).
- Also tested with a string value field: `Row2 = Schema.Struct({ id: Schema.Int, text: Schema.String })`, stored `{ items: [{ id: 1, text: '\uD800' }, { id: 2, text: '\uDFFF' }] }`, term `arr.patch(state.items, each => Eq.is(each.id, 2), () => [['text', Expr.lit('ok')]])`, on both plain array and `Arr.keyed`.

**Reader answers (ran):**
- On the no-op `Eq.is(arr.patch(...), state.items)`:
  - `Expr.evalResult`: `Success(false)`.
  - `Compile.expr`: `{ ok: true, value: false }`.
  - `Expr.residualize(expr, { env })` then `Expr.evalResult`: `Success(true)`.
- On `arr.patch` over `[{ id: 1, text: '\uD800' }, { id: 2, text: '\uDFFF' }]` (both plain and `Keyed`):
  - `Expr.evalResult`: `Success([{ id: 1, text: '\uD800' }, { id: 2, text: 'ok' }])` (untouched row keeps raw `'\uD800'`).
  - `Compile.expr`: `{ ok: true, value: [{ id: 1, text: '\uD800' }, { id: 2, text: 'ok' }] }` (raw `'\uD800'`).
  - `Expr.residualize(expr, { env })` then `Expr.evalResult`: `Success([{ id: 1, text: '\uFFFD' }, { id: 2, text: 'ok' }])` (normalized).

**Cause (read):**
- `packages/metakit/src/pathRead.ts:199` (`readFoldResult`): `if ((!single && rows.fold.id !== 'keep') || Node.isRefusal(result)) return result` skips entering untouched rows of `patch` through `readDeclared` / `enterRead`.
- `packages/metakit/src/compileNode.ts:646` (`lower`, `Rows` arm): `if (rows.fold.id !== 'keep' || takes === 'state') return result` applies `termReader` only to `keep`, not `patch`, even when `takes !== 'state'`.
- `packages/metakit/src/ops/folds.ts:468,484` (`patchFold`): pushes untouched `element` from the lazy raw source list unchanged, or returns `elements` unchanged when no row matches.
- `packages/metakit/src/nodeText.ts:334` and `packages/metakit/src/loweredBase.ts:207` (`same`): compare plain-record keys with raw `Object.hasOwn(b, key)` rather than well-formed keys, so `{ id: 1, '\uD800': 7 }` from `arr.patch` compares unequal to `{ id: 1, '\uFFFD': 7 }` from `state.items`.

**Class of fault:**
Skipped text-normalization boundary on an expression fold result (`patch`) combined with raw-key comparison in equality (`same`).

**Where else the same fault may live (read):**
- Any `Call` operator that reads its first argument with `readsRows` (`byRows = true` in `packages/metakit/src/ops/eval.ts:265`) and returns untouched elements from the raw list when evaluated as a term (rather than as a state edit), including `arr.append`, `arr.move`, `arr.remove`, and `arr.with`.
- Both copies of structural equality (`packages/metakit/src/nodeText.ts:301-336` and `packages/metakit/src/loweredBase.ts:198-212`) compare record keys raw without `wellFormed`.

---

### 2. [Part C] `Expr.lit` keeps raw lone surrogates in scalar strings and record keys, disagreeing with `Sql.toValue` and breaking `Eq.is`

**Shrunk programs (ran, `probe-c-surrogates.test.ts` and `probe-c-history.test.ts`):**
- Program 2a (scalar string literal):
  - Schema: `{}` (empty env)
  - Stored value: `{}`
  - Term: `Expr.lit('\uD800')`
- Program 2b (record literal with lone-surrogate key):
  - Schema: `const S = Schema.Struct({ '\uD800': Schema.Int }); const Env = Schema.Struct({ r: S })`
  - Stored value: `{ r: { '\uD800': 1 } }`
  - Terms:
    - `Eq.is(state.r, Expr.lit({ '\uD800': 1 }))`
    - `Eq.is(Expr.lit({ '\uD800': 1 }), Expr.lit({ '\uFFFD': 1 }))`
    - `call(Rec.getOp, [Expr.lit({ '\uD800': 1 }), '\uFFFD'])`

**Reader answers (ran):**
- Program 2a (`Expr.lit('\uD800')`):
  - `Expr.evalResult`: `Success('\uD800')`.
  - `Compile.expr`: `{ ok: true, value: '\uD800' }`.
  - `Expr.residualize` then `Expr.evalResult`: `Success('\uD800')`.
  - `Sql.toValue` (sqlite and postgres): binds `params: ['\uFFFD']` (disagrees with `eval`, `compile`, and `residualize`; `packages/metakit/docs/semantics.md:21` states "`Sql.toValue` of `'\ud800'` and a read of it both give `'\uFFFD'`").
- Program 2b:
  - `Eq.is(state.r, Expr.lit({ '\uD800': 1 }))`: `false` in `Expr.evalResult`, `Compile.expr`, and `Expr.residualize`.
  - `Eq.is(Expr.lit({ '\uD800': 1 }), Expr.lit({ '\uFFFD': 1 }))`: `false` in `Expr.evalResult`, `Compile.expr`, and `Expr.residualize`.
  - `call(Rec.getOp, [Expr.lit({ '\uD800': 1 }), '\uFFFD'])`: `Success(1)` in `Expr.evalResult` and `Expr.residualize` (`Compile.expr` declines `rec.get`), contradicting `Eq.is` returning `false`.

**Cause (read):**
- `packages/metakit/src/literalValue.ts:57` (`copyOf`): returns primitive strings unchanged (`if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value`).
- `packages/metakit/src/literalValue.ts:87-97` (`copyOf`): writes raw `key` via `put(out, key, part)` and checks for colliding `wellFormed(key)` keys at line 96, but never replaces the stored keys or string values with `wellFormed(...)`.
- `packages/metakit/src/ops/eval.ts:35-36` (`valueOf`): normalizes only `undefined` and `-0`, not lone surrogates.
- `packages/metakit/src/nodeText.ts:334` and `packages/metakit/src/loweredBase.ts:207` (`same`): compare record keys raw, so `{ '\uD800': 1 }` does not equal `{ '\uFFFD': 1 }`.

**Class of fault:**
Incomplete ingress normalization on literal values (`literalValue.ts`) paired with raw record-key comparison in equality (`same`).

**Where else the same fault may live (read):**
- Nested arrays and records inside `Expr.lit(...)` (`literalValue.ts:57-99`), which are also hoisted verbatim into compiled JS by `packages/metakit/src/compileNode.ts:601-606`.
- Literal operands wrapped implicitly by `toNode` in `packages/metakit/src/ops/core.ts` (for example `Eq.is(state.r, { '\uD800': 1 })`).

---

### 3. [Part C & B] `Rec.make` emits raw lone-surrogate field names and `recordKey` does not normalize field names

**Shrunk programs (ran, `probe-c-surrogates.test.ts`):**
- Program 3a (`Rec.make` vs `state.r`):
  - Schema: `const S = Schema.Struct({ '\uD800': Schema.Int }); const Env = Schema.Struct({ r: S })`
  - Stored value: `{ r: { '\uD800': 1 } }`
  - Term: `Eq.is(state.r, Rec.make(S, { '\uD800': Expr.lit(1) }))`
- Program 3b (`Kept.distinct` over `Rec.make` with lone-surrogate vs `U+FFFD` field names):
  - Schema: `const Row = Schema.Struct({ id: Schema.Int })`, `const Out1 = Schema.Struct({ '\uD800': Schema.Int })`, `const Out2 = Schema.Struct({ '\uFFFD': Schema.Int })`
  - Stored rows: `[[ '1', { id: 1 } ], [ '2', { id: 2 } ]]`
  - Projection: `Expr.when(Eq.is(each.id, 1), { then: Rec.make(Out1, { '\uD800': Expr.lit(1) }), else: Rec.make(Out2, { '\uFFFD': Expr.lit(1) }) })`

**Reader answers (ran):**
- Program 3a:
  - `Expr.evalResult`: `Success(false)` (`state.r` reads `{ '\uFFFD': 1 }` while `Rec.make` produces `{ '\uD800': 1 }`).
  - `Compile.expr`: `{ ok: true, value: false }`.
  - `Expr.residualize(expr, { env })` then `Expr.evalResult`: `Success(false)`.
- Program 3b:
  - `Kept.evaluateOperator` (`Kept.distinct`): returns 2 distinct entries with keys `'r:[["\ud800",1]]'` and `'r:[["\ufffd",1]]'`.

**Cause (read):**
- `packages/metakit/src/ops/rec.ts:81,88,90` (`makeOp`): emits raw `spec[0]` as the property key without `wellFormed`.
- `packages/metakit/src/loweredOps.ts:261-271` (`record`): emits raw `spec[0]` via `put(out, spec[0], value)`.
- `packages/metakit/src/ops/valueKey.ts:16-26` (`recordKey`): iterates `Object.keys(value).sort(byCodePoint)` and passes raw `name` into `tupleText([name, part])` without `wellFormed(name)`.

**Class of fault:**
Missing text normalization on constructed record field names and on record key serialization.

**Where else the same fault may live (read):**
- `packages/metakit/src/ops/arrOps.ts:138-144` (`evaluateAppend` field-list form) and `packages/metakit/src/loweredOps.ts:253` (`elementOf`): emit raw `field[0]` into the constructed row.
- `packages/metakit/src/ops/folds.ts:289` (`writeFields` in `patchFold`): writes raw `field` name onto the patched object.

---

### 4. [Part A] `arr.move` and `Transition.move` disagree between `Keyed` and plain lists (and between `eval` and `residualize`) when any row holds `Infinity` or `-Infinity`

**Shrunk program (ran, `probe-a-keyed.test.ts` and `probe-verify-extra.test.ts`):**
- Schema:
  ```ts sketch
  const Row = Schema.Struct({ id: Schema.Number })
  const KeyedLines = Arr.keyed(Row, each => each.id)
  const KState = Schema.Struct({ items: KeyedLines })
  const PState = Schema.Struct({ items: Schema.Array(Row) })
  ```
- Stored value:
  - Keyed: `{ items: Keyed.make(KeyedLines, [{ id: Infinity }, { id: 1 }]) }`
  - Plain: `{ items: [{ id: Infinity }, { id: 1 }] }`
- Term: `call(Arr.moveOp, [state.items, 'id', 1, 0])` (and `Transition.move(state.items, input.k, input.to)` with `{ k: 1, to: 0 }`).

**Reader answers (ran):**
- Expression (`arr.move`):
  - `Expr.evalResult` on Keyed: `Success([{ id: 1 }, { id: Infinity }])`.
  - `Compile.expr` on Keyed: `{ ok: true, value: [{ id: 1 }, { id: Infinity }] }`.
  - `Expr.residualize(expr, { env })` then `Expr.evalResult` on the same Keyed state: `Failure(Refusal { reason: 'non-finite', at: 'arr.move', detail: 'list element key is Infinity' })`.
  - `Expr.evalResult`, `Compile.expr`, and `Expr.residualize` on Plain: all refuse with `Refusal { reason: 'non-finite', at: 'arr.move', detail: 'list element key is Infinity' }`.
- Transition (`Transition.move`):
  - `Transition.step` on Keyed: `Success({ state: { items: [{ id: 1 }, { id: Infinity }] } })`.
  - `Transition.step` on Plain: `Failure(Refused { why: { _tag: 'Evaluation', refusal: { reason: 'non-finite', at: 'arr.move', detail: 'list element key is Infinity' } } })`.

**Cause (read):**
- `packages/metakit/src/portable.ts:67` (`scalarKey`): accepts `Infinity` and `-Infinity` (`value === value ? value + 0 : refusals.nan()`), so `Keyed.make` admits rows with non-finite keys.
- `packages/metakit/src/ops/arrOps.ts:335-339` (`moveOp`): takes the `isHeldList` fast path `held.move(key.value, toIndex)` directly without checking other rows' keys for finiteness.
- `packages/metakit/src/ops/arrOps.ts:367-373` (`moveOp` plain-list scan): refuses every row key with `typeof candidate === 'number' && !Number.isFinite(candidate)` (`reason: 'non-finite'`).

**Class of fault:**
Indexed fast path skips a validation screen (`Number.isFinite`) performed by the plain-list scan, causing both a Keyed-vs-plain disagreement and an `eval`-vs-`residualize` disagreement on the same Keyed value.

**Where else the same fault may live (read):**
- `packages/metakit/src/loweredEdit.ts` (`move` on lowered keyed tables) mirrors the same `isHeldList` fast path (**ran** via `Compile.expr` returning `ok` on Keyed and `non-finite` on Plain).
- Any other keyed fast path in `packages/metakit/src/ops/arrOps.ts` or `packages/metakit/src/ops/folds.ts` that bypasses scanning unrelated rows when `scalarKey` admits `Infinity`/`-Infinity` (in `probe-a-keyed.test.ts`, 31 other list/set/fold ops agreed across Keyed and Plain on `Infinity`/`-Infinity`, **ran**).

---

### 5. [Part B] `Kept.distinct` merges `{ a: null }` and `{ a: undefined }` (and `[null]` and `[undefined]`) into one key while `Eq.is` calls them different

**Shrunk programs (ran, `probe-b-keys.test.ts`):**
- Program 5a (record with optional nullable field):
  - Schema: `const R = Schema.Struct({ a: Schema.optional(Schema.NullOr(Schema.Int)) })`
  - Values: `v1 = { a: null }`, `v2 = { a: undefined }`
- Program 5b (tuple with nullable vs undefined element):
  - Schema: `const T = Schema.Tuple([Schema.UndefinedOr(Schema.NullOr(Schema.Int))])`
  - Values: `v1 = [null]`, `v2 = [undefined]`

**Reader answers (ran):**
- `Eq.is(a, b)` on `(v1, v2)`:
  - `Expr.evalResult`: `Success(false)`.
  - `Compile.expr`: `{ ok: true, value: false }`.
  - `Expr.residualize` then `Expr.evalResult`: `Success(false)`.
- `Kept.distinct` on `[v1, v2]`:
  - `Kept.evaluateOperator`: returns 1 entry (`[["r:[[\"a\",null]]", { a: null }]]` for 5a; `[["t:[null]", [null]]]` for 5b).
  - Incremental `Kept.init` / `Kept.step`: produces the same single key, collapsing `v2` into `v1`.

**Cause (read):**
- `packages/metakit/src/portable.ts:64` (`scalarKey`): `if (value === undefined || value === null) return null` collapses `undefined` and `null` to `null`.
- `packages/metakit/src/logicalDomain.ts:59` (`valueKey`) forwards to `scalarKey`, which `packages/metakit/src/ops/valueKey.ts:20` (`recordKey`) and `packages/metakit/src/keptDistinct.ts:116` call on each record field and tuple element.
- `packages/metakit/src/nodeText.ts:301-336` (`same`): treats `null` and `undefined` as unequal (`null !== undefined`), so `Eq.is({ a: null }, { a: undefined })` and `Eq.is([null], [undefined])` are `false`.

**Class of fault:**
Key-function / equality kernel mismatch (`scalarKey` conflates `undefined` and `null` inside composite records and tuples while `same` distinguishes them).

**Where else the same fault may live (read):**
- Every caller of `valueKey` / `scalarKey` on composite values (`packages/metakit/src/keptGroup.ts`, `packages/metakit/src/keptJoin.ts`, `packages/metakit/src/ops/folds.ts` `countDistinctFold`). Note: in `probe-b-keys.test.ts` (**ran**), `Kept.group`, `Kept.join`, and `Arr.countDistinct` were also exercised on scalar `null` vs `undefined` (where path reads map `undefined` to `null`, so `Eq.is` agreed); the disagreement arises whenever `undefined` appears inside a composite record or tuple (such as an optional struct field or `UndefinedOr` tuple element).

---

### 6. [Part D] `Path.compose` (untyped inner) and `Path.at` (on `Path.root` / `Path.make` / `Path.field` / `Path.child`) bypass `optionAmbiguity` refusal at construction

**Shrunk program (ran, `probe-d-option-paths.test.ts` and `probe-verify-extra.test.ts`):**
- Schema:
  ```ts sketch
  const Mixed = Schema.Union([
    Schema.Option(Schema.Int),
    Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int }),
  ])
  const Root = Schema.Struct({ v: Mixed })
  const WrapRoot = Schema.Struct({ r: Root })
  ```
- Stored values:
  - Plain record: `{ v: { _tag: 'Some', value: 7 } }` (or `{ r: { v: { _tag: 'Some', value: 7 } } }`)
  - Effect Option: `{ v: Option.some(7) }` (or `{ r: { v: Option.some(7) } }`)
- Terms (all constructed without throwing):
  1. `Path.compose(Path.forSchema(Root), Path.make(['v']))` (also `Path.compose(Path.forSchema(Root), Path.of<typeof Root.Type>().v)`)
  2. `Path.at(Path.root(Option.some(Root.ast)), 'v')`
  3. `Path.at(Path.make(['r'], Option.some(Root.ast)), 'v')`
  4. `Path.at(Path.field('r', Option.some(Root.ast)), 'v')`
  5. `Path.at(Path.child(Path.forSchema(WrapRoot), 'r', Root.ast), 'v')`

**Reader answers (ran):**
- Construction: all 5 succeed without throwing (whereas `Path.forSchema(Root).v` and `Path.at(Path.forSchema(Root), 'v')` throw `[metakit] Path: cannot resolve "v" through a union mixing Option...`).
- `Expr.evalResult`: returns `Success({ _tag: 'Some', value: 7 })` on the plain record and `Success(7)` on `Option.some(7)` for all 5 paths.
- `Expr.residualize(expr, { env })` then `Expr.evalResult`: returns `Success({ _tag: 'Some', value: 7 })` on the plain record and `Success(7)` on `Option.some(7)` for all 5 paths.
- `Compile.expr`: throws `[metakit] Path: cannot resolve "v" through a union mixing Option...` on all 5 paths (disagrees with `eval` and `residualize`).

**Cause (read):**
- `packages/metakit/src/path.ts:276-315` (`compose`): concatenates `outer.segments` and `inner.segments` and takes `end.ast` (`inner.ast`, which is `Option.none()`) without resolving `inner.segments` through `outer.ast`, so `schemaOf(outer.ast)` / `optionAmbiguity` is never checked.
- `packages/metakit/src/path.ts:782-786` (`at`): reads `Reflect.get(path, ChildKey)` and falls back to `compose(path, make([name]))` whenever `path` was not created by `rootedAccessor` (`Path.root`, `Path.make`, `Path.field`, `Path.child` all omit `ChildKey` even when they carry `Option.some(ast)`).

**Class of fault:**
Incomplete validation on alternate path constructors (`compose`, `at`, `root`, `make`, `field`, `child`) that bypass the Schema resolution performed by `Path.forSchema` accessors.

**Where else the same fault may live (read):**
- `Path.child(parent, name, childAst)` when passed an ambiguous `childAst` directly (`packages/metakit/src/path.ts:255-275`): does not check `optionAmbiguity` on `childAst` either (**ran** in `probe-d-option-paths.test.ts`: `Path.child(Path.forSchema(Root), 'v', Mixed.ast)` does not throw, though `Compile.expr` later throws when compiling it).

---

### 7. [Part D] `Arr.at(tuplePath, 0)` silently swallows `optionAmbiguity` refusal and builds an executable `arr.at` expression

**Shrunk program (ran, `probe-d-option-paths.test.ts`):**
- Schema:
  ```ts sketch
  const Mixed = Schema.Union([
    Schema.Option(Schema.Int),
    Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int }),
  ])
  const State = Schema.Struct({ t: Schema.Tuple([Mixed]) })
  ```
  (Also reproduces on `Schema.Struct({ t: Schema.Union([Schema.Tuple([Schema.Option(Schema.Int)]), Schema.Tuple([Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })])]) })`.)
- Stored values: `{ t: [{ _tag: 'Some', value: 7 }] }` and `{ t: [Option.some(7)] }`.
- Term: `Arr.at(Path.forSchema(State).t, 0)`.

**Reader answers (ran):**
- Construction: `Path.forSchema(State).t[0]` throws `[metakit] Path: cannot resolve "0" through a union mixing Option...`, while `Arr.at(Path.forSchema(State).t, 0)` does **not** throw and returns `Call(arr.at, [$["t"], 0])`.
- `Expr.evalResult`: returns `Success({ _tag: 'Some', value: 7 })` on the plain record and `Success(7)` on `Option.some(7)`.
- `Expr.residualize(expr, { env })` then `Expr.evalResult`: returns `Success({ _tag: 'Some', value: 7 })` on the plain record and `Success(7)` on `Option.some(7)`.
- `Compile.expr`: declines `arr.at` with `LowerUnsupportedError`.

**Cause (read):**
- `packages/metakit/src/ops/arrIndex.ts:242-248` (`position`): calls `schemaOf(ast).field(name)` (with `fixed = true`) to test whether `Arr.at(tuplePath, 0)` lowers to `tuplePath[0]`.
- `packages/metakit/src/pathSchema.ts:169-174` (`lookup`):
  ```ts sketch
  const place = resolvePlace(ast, [name])
  if (place.kind === 'unsupported') {
    if (fixed || name === 'then') return Option.none()
    throw new Error(`[metakit] Path: cannot resolve "${name}" through ${place.detail}`)
  }
  ```
  When `fixed` is `true`, `lookup` turns `place.kind === 'unsupported'` into `Option.none()`, so `position` returns `Option.none()` and `Arr.at` falls back to emitting `Call(arr.at, ...)` instead of throwing the `optionAmbiguity` error.

**Class of fault:**
Silent swallowing of a schema-level `unsupported` refusal (`optionAmbiguity`) under the `fixed = true` lookup flag, letting a fallback operator node bypass the refusal.

**Where else the same fault may live (read):**
- Any other caller of `schemaOf(ast).field(name)` (`fixed = true` in `packages/metakit/src/pathSchema.ts`) that treats `Option.none()` as "not a fixed field" rather than propagating `place.kind === 'unsupported'`.
- `Arr.at` on a dynamic index `Arr.at(state.t, input.i)` or on `Schema.Array(Mixed)` does not resolve through `position` at all (so `Arr.at(Schema.Array(Mixed), 0)` also constructs without refusal, **ran** in `probe-d-option-paths.test.ts`; note `Artifact.decodeForSchema` refuses both `Arr.at(Tuple([Mixed]), 0)` and `Arr.at(Array(Mixed), 0)` at decode time, **ran** in `probe-verify-extra.test.ts`).

---

### 8. [Part A] `Kept.distinct` refuses an empty `Keyed` list while accepting an empty plain array `[]`

**Shrunk program (ran, `probe-a-keyed.test.ts`):**
- Schema:
  ```ts sketch
  const Row = Schema.Struct({ id: Schema.Int, v: Schema.Int })
  const KeyedLines = Arr.keyed(Row, each => each.id)
  const RowK = Schema.Struct({ id: Schema.Int, items: KeyedLines })
  const RowP = Schema.Struct({ id: Schema.Int, items: Schema.Array(Row) })
  ```
- Stored entries:
  - Keyed: `[['1', { id: 1, items: Keyed.empty(KeyedLines) }]]`
  - Plain: `[['1', { id: 1, items: [] }]]`
- Term: `Kept.distinct(each => each.items)` evaluated via `Kept.evaluateOperator`.

**Reader answers (ran):**
- Keyed: `Refused` (`reason: 'ill-typed'`, `at: 'kept.distinct'`, `detail: 'expected a scalar, or a record or tuple of scalars, got object'`).
- Plain: `Value([['t:[]', []]])`.

**Cause (read):**
- `packages/metakit/src/keptDistinct.ts:113` (`project`): checks `if (Array.isArray(raw))` rather than `isList(raw)` / `listRows(raw)`, so a `Keyed` list falls through to `valueKey(raw, AT, 'distinct value')` and is refused as `ill-typed`.

**Class of fault:**
Raw `Array.isArray` check on a value that may be a `Keyed` list, violating "a keyed list is a list to every operator" (Step 3 A).

**Where else the same fault may live (read):**
- Any remaining `Array.isArray(...)` check in `Kept` or expression operators that expects a list value without calling `listRows` / `isList` (in `packages/metakit/src/keptDistinct.ts:113`, `Array.isArray(raw)` is the direct cause).

---

## Unrun Findings

None. Every finding above was run and verified.

---

## Coverage Summary by Part

### Part A — "An index changes no answer" (`probe-a-keyed.test.ts`, `probe-verify-extra.test.ts`)
- **What ran:**
  - 6,400 generated scalar-number cases (seed `20261226`) across 32 list, set, fold, and equality operators (`Arr.count`, `any`, `every`, `find`, `the`, `keep`, `sum`, `min`, `max`, `countDistinct`, `has`, `indexOf`, `at`, `first`, `last`, `length`, `isEmpty`, `slice`, `take`, `drop`, `concat`, `append`, `move`, `with`, `remove`, `patch`, `Sets.include`, `Sets.exclude`, `Sets.union`, `Sets.intersect`, `Sets.diff`, `Eq.is`) comparing `Arr.keyed` vs plain `Schema.Array` across `Expr.evalResult`, `Compile.expr`, and `Expr.residualize` (empty and full env). Values drawn: `-0`, `0`, `1`, `2`, `-1`, `Number.MAX_SAFE_INTEGER`, `Number.MIN_SAFE_INTEGER`, `9007199254740992`, `Infinity`, `-Infinity`, `0.5`, with empty lists, singletons, repeated keys on plain lists, and multi-row lists.
  - 1,950 generated cases over odd-character string keys (NUL, lone surrogates, `__proto__`, `constructor`, `toString`, quotes, backslashes, newlines, astral emoji), nested keyed lists, and composite `Key.by` keys (both tuple and struct selectors).
  - 18 partial keyed list (`Keyed.partial`) operator cases across `eval`, `compile`, `residualize`, and `judge`, plus `Prove.invariant` on `append(dup)` (prover returned safe `Unknown`).
  - `Transition.step` for `Transition.move` on Keyed vs plain with `Infinity`.
  - `Kept.distinct` on empty `Keyed` vs `[]`.
- **What held:** 0 disagreements on all 1,950 odd-string, nested-keyed, and composite `Key.by` cases, on all 18 partial-list cases, and on 31 of 32 operators in the 6,400 scalar-number cases.
- **Disagreements found:** Finding 4 (34/6,400 cases, all `arr.move` with `Infinity`/`-Infinity`, also reproduced in `Transition.move`) and Finding 8 (`Kept.distinct` on empty `Keyed`).
- **What was not drawn:** `Kept.group`/`Kept.join` over a `Keyed`-valued group/join key (both refuse non-scalar keys), `Sql.toValue` on keyed-list operators, `Prove.transition` over `Transition.move`, and `Keyed` lists with `BigInt` or `Date` keys (`Arr.keyed` does not admit them as scalar keys).

### Part B — One key function for distinct, group, and join (`probe-b-keys.test.ts`)
- **What ran:**
  - 495 generated pairs (seed `20261227`) across `Eq.is` (`eval`, `Compile.expr`, `residualize`), `Kept.distinct` (`evaluateOperator` and incremental `init`/`step`), `Kept.group`, `Kept.join`, and `Arr.countDistinct` (`eval`, `residualize`, `Kept.evaluateFold`).
  - Shapes drawn: numbers (`0`, `-0`, `1`, `-1`, `0.5`, `Number.MAX_SAFE_INTEGER`, `9007199254740992`, `Infinity`, `-Infinity`, `NaN`), strings (including ASCII, unicode, `__proto__`, lone surrogates), booleans, `null`, `undefined`, flat records with identical keys in different insertion orders, records with optional nullable fields (`{ a: null }` vs `{ a: undefined }`), tuples (`[null]` vs `[undefined]`, `[0]` vs `[-0]`), nested lists (`[[1]]`), nested records (`{ a: { b: 1 } }`), `Date`, `BigDecimal`, `DateTime.Utc`.
- **What held:**
  - `Date`, `BigDecimal`, `DateTime.Utc`, `Infinity`, `-Infinity`, `NaN`, nested lists (`[[1]]`), and nested records (`{ a: { b: 1 } }`) were refused by name (`ill-typed` / `non-finite`) in `Kept.distinct`, `Kept.group`, and `Kept.join` rather than producing mismatched keys.
  - Records with keys in different insertion orders, `-0` vs `0`, booleans, safe integers, and well-formed strings agreed across `Eq.is`, `Kept.distinct`, `Kept.group`, `Kept.join`, and `Arr.countDistinct`.
- **Disagreements found:** Finding 5 (`{ a: null }` vs `{ a: undefined }` and `[null]` vs `[undefined]` merged in `Kept.distinct` while `Eq.is` is `false`) and Finding 3 (`Rec.make` / `recordKey` on lone-surrogate record field names).
- **What was not drawn:** `Map` or `Set` values inside `Kept` keys, `RegExp` values, and custom `Equal` class instances.

### Part C — Lone surrogates read as `U+FFFD` at every depth (`probe-c-surrogates.test.ts`, `probe-c-history.test.ts`)
- **What ran:**
  - 140 generated and targeted expression cases (seed `20261228`) with lone high surrogates (`\uD800`), lone low surrogates (`\uDFFF`), reversed pairs (`\uDFFF\uD800`), and well-formed `U+FFFD` in scalar values, keyed-list keys, nested record values, record field names, `Expr.lit`, `Rec.make`, `Rec.get`, `Expr.match` / `Expr.matchTagsExhaustive`, `arr.patch`, `arr.keep`, `arr.append`, `Eq.is`, `Kept.distinct`, and `Sql.toValue` / `Sql.toWhere` / `Sql.toCheck` / `Sql.toUpdate` / `Sql.toKeyWhere` / `Sql.toKeyedUpdate` (sqlite and postgres).
  - History end-to-end tests (`History.recording`, `History.record`, `History.finish`, `History.replay`, `History.encode`, `History.decode`, `History.verify` with `History.runner`, `History.author`, `History.hash`) with lone surrogates in start state, keyed rows, record field names, inputs, patches, removals, and emitted records, plus UTF-8-normalized JSON (`\ud800` -> `\ufffd`).
- **What held:**
  - Path reads (`state.text`, `state.rec`, nested structs/arrays, `Keyed` lookups) normalized lone surrogates to `U+FFFD` in `eval`, `Compile.expr`, and `residualize`.
  - `Expr.match` and `Expr.matchTagsExhaustive` matched `_tag: '\uD800'` identically across `eval`, `Compile.expr`, `residualize`, and `Sql.toValue` (sqlite & postgres).
  - `Sql.toValue`, `Sql.toWhere`, `Sql.toCheck`, `Sql.toUpdate`, and `Sql.toKeyedUpdate` bound normalized `U+FFFD` (0 raw surrogates in SQL text or parameters); `Sql.toKeyWhere` refused lone surrogates via `Text.wellFormed` key admission.
  - `History` record, replay, encode, decode, verify (recorded, decoded, UTF-8-normalized, and authored) all agreed (`Agreed`, `full` fidelity) and matched `packages/metakit/docs/semantics.md:497` (untouched stored rows keep stored bytes; newly written fields and emitted records normalize to `U+FFFD`). Note: `History.hash` on two `Verified` histories whose `start` and `input` differ only in `\uD800` vs `\uFFFD` produces distinct hashes because `start` and `input` are encoded as stored.
- **Disagreements found:** Findings 1, 2, and 3.
- **What was not drawn:** `Prove.invariant` / `Prove.transition` (Z3) on lone-surrogate literals or record keys, and `Drizzle` adapter bindings (`@doeixd/metakit-drizzle`).

### Part D — Path to an `Option` place against a record shaped like an `Option` (`probe-d-option-paths.test.ts`, `probe-verify-extra.test.ts`)
- **What ran:**
  - 563 cases total: 18 ambiguous `Option` union shapes across every path constructor (`Path.forSchema`, `Path.at`, `Path.compose`, `Path.root`, `Path.make`, `Path.field`, `Path.child`, `Arr.at`), 16 container shapes (unions, tuples, tuple unions, arrays, `Schema.Record` dictionaries, nested structs, `Schema.NullOr`, `Schema.optional`), 13 `Artifact.decodeForSchema` cases + 2 `Artifact.decodeExpr` cases, and 300 generated random cases (seed `20261229`) comparing `eval`, `Compile.expr`, and `residualize`.
- **What held:**
  - Direct `Path.forSchema(S).field` and `Path.forSchema(S).tuple[0]` refused all 18 ambiguous `Option` unions and all ambiguous union/tuple/dictionary container shapes at construction (including `Option(T) | Struct({ _tag: Literal('Some'), value: T })`, `Option(T) | Struct({ _tag: Literal('None') })`, `Option(T) | Record(String, Unknown)`, `Option(T) | TemplateLiteral(['S', String])`, and nested unions).
  - All 13 `Artifact.decodeForSchema` cases and 2 `Artifact.decodeExpr` cases refused ambiguous paths (including `Arr.at` over `Tuple([Mixed])` and `Array(Mixed)`).
  - All 300 generated direct-accessor cases agreed across `eval`, `Compile.expr`, and `residualize`.
- **Disagreements found:** Findings 6 and 7.
- **What was not drawn:** `Schema.suspend` recursive unions mixing `Option` and a record shaped like an `Option`, and `Path.from` / `Transition.set` write-path builders on `Path.compose` outputs.
