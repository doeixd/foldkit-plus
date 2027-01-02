# Reader Review: `Prove.fn` (`@doeixd/metakit/prove`)

- **Date:** 2026-12-14
- **HEAD commit:** `9bdcf6bf7`
- **Reader reviewed:** `Prove.fn` (`packages/metakit/src/prove/fn.ts` and its supporting prover/abstract helpers)
- **Reference:** `Fn.runChecked` / `Fn.run` (`packages/metakit/src/fnRun.ts`), `Expr.evaluate` (`packages/metakit/src/ops/eval.ts`), and `Schema.is` / `Schema.decodeUnknownResult`
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

**FAIL — 5 High soundness findings** (0 Medium, 0 Low).

- **Total `Prove.fn` cases executed:** 500 (200 targeted adversarial cases across 13 probe scripts + 300 seeded generated cases with 557 concrete `Fn.runChecked` checks).
- **Soundness failures found:**
  - **4 classes of `True` on failing functions** (false `True`):
    - **H1:** `Schema.Option` / `Schema.OptionFromNullOr` return (and obligation) Schemas.
    - **H2:** `Sets.of(...)` return (and obligation) Schemas.
    - **H3:** Mixed-kind literal union return (and obligation) Schemas (e.g., `Schema.Union([Schema.Literal(1), Schema.Literal('a')])`).
    - **H4:** Type-mismatched non-number return Schemas (`Schema.Boolean`, `Schema.String`, `Schema.Array(Schema.Number)`) when Tier 3 cannot prove non-nullness (`!this.hasValue(value)`) and Z3 proves non-nullness.
  - **1 class of `False` on mathematically `True` functions and invalid witnesses on `False` functions** (false `False` / bad witness):
    - **H5:** Transforming parameter Schemas (`Schema.OptionFromNullOr`, `Schema.NumberFromString`, etc.) fail `runChecked` in `phase: 'params'` during witness replay because `readModel` builds Type-side values while `runChecked` calls `Schema.decodeUnknownResult` (Encoded side) and `Prove.fn` does not exclude `phase === 'params'`.

---

## Detailed Findings

### H1 (High): `Prove.fn` returns `True` for functions returning `Schema.Option` or `Schema.OptionFromNullOr`, which fail `Fn.runChecked` on every input

- **Files & lines:**
  - `packages/metakit/src/prove/fn.ts:101-113, 144-155`
  - `packages/metakit/src/prove/shape.ts:295, 329`
  - `packages/metakit/src/prove/fits.ts:353-374`
  - `packages/metakit/src/fnRun.ts:50, 140`
- **Minimal reproductions:**
  1. `Fn.identity(Schema.Option(Schema.Int))` on `{ value: Option.some(5) }` and `{ value: Option.none() }`
  2. `Fn.identity(Schema.OptionFromNullOr(Schema.Int))` on `{ value: 5 }` and `{ value: null }`
  3. `Fn.params({ x: Schema.Int }).returns(Schema.Option(Schema.Int)).body(({ x }) => x as any)` on `{ x: 5 }`
  4. `Fn.params({ r: Schema.Struct({ a: Schema.Option(Schema.Int) }) }).returns(Schema.Option(Schema.Int)).body(({ r }) => r.a as any)` on `{ r: { a: Option.some(5) } }`
  5. `Fn.iterate(Fn.identity(Schema.Option(Schema.Int)), 0)` on `{ value: Option.some(5) }`
- **Reference outcome (`Fn.runChecked`):** Fails in `phase: 'returns'` (`return value failed return Schema validation`) on 100% of admitted inputs. `Expr.evaluate` unwraps `Option` reads to the inner scalar or `null`, whereas `Fn.runChecked` validates the raw return value with `Schema.is(returnSchema)`, which requires an `Option` instance.
- **Reader outcome (`Prove.fn`):** `True`.
- **Root cause:** `Prove.fn` reuses `Transition`-oriented `shapeOf` / `writtenFits` / `resultFit`, which treat `Option<T>` as nullable `T` because `Transition`'s `writeAt` re-wraps written values into `Option.some`/`Option.none`. `Fn.runChecked` does not re-wrap. (Note: returning a whole struct `{ a: Option(Int) }` preserves the `Option` field and succeeds in `Fn.runChecked`; the mismatch occurs whenever the evaluated value itself is checked against an `Option` return or obligation Schema.)

---

### H2 (High): `Prove.fn` returns `True` for functions returning `Sets.of(...)` (or with `Sets.of(...)` intermediate obligations), which fail `Fn.runChecked` on every input

- **Files & lines:**
  - `packages/metakit/src/prove/fn.ts:101-113, 144-155`
  - `packages/metakit/src/prove/shape.ts:309-316`
  - `packages/metakit/src/fnRun.ts:50, 105, 140`
- **Minimal reproductions:**
  1. `Fn.identity(Sets.of(Schema.Int))` on `{ value: new Set([1, 2]) }`
  2. `Fn.params({ s: Sets.of(Schema.Int), x: Schema.Int }).returns(Sets.of(Schema.Int)).body(({ s, x }) => Sets.include(s, x) as any)` on `{ s: new Set([1]), x: 2 }`
  3. `Fn.params({ s: Sets.of(Schema.Int), x: Schema.Int }).returns(Sets.of(Schema.Int)).body(({ s, x }) => Sets.exclude(s, x) as any)` on `{ s: new Set([1, 2]), x: 1 }`
  4. `Fn.params({ r: Schema.Struct({ s: Sets.of(Schema.Int) }) }).returns(Sets.of(Schema.Int)).body(({ r }) => r.s as any)` on `{ r: { s: new Set([1, 2]) } }`
  5. `Fn.contramap(Fn.params({ s: Sets.of(Schema.Int) }).returns(Schema.Int).body(({ s }) => Sets.count(s)), { a: Sets.of(Schema.Int), x: Schema.Int }, ({ a, x }) => ({ s: Sets.include(a, x) as any }))` on `{ a: new Set([1]), x: 2 }`
- **Reference outcome (`Fn.runChecked`):** Fails in `phase: 'returns'` (or `'params'` for the `contramap` obligation) on 100% of admitted inputs. `Expr.evaluate` unwraps `ReadonlySet` reads to a plain `Array` and `Sets.include` / `Sets.exclude` return plain `Array`s, whereas `Fn.runChecked` checks `Schema.is(Sets.of(...))` (which requires `instanceof Set`).
- **Reader outcome (`Prove.fn`):** `True`.
- **Root cause:** Same `Transition`-vs-`Fn` representation mismatch as H1: `shapeOf` unwraps `Sets.of(T)` into its underlying list AST and `resultFit`/`writtenFits` check list semantics (assuming `Transition`'s `writeAt` converts back to `ReadonlySet`).

---

### H3 (High): `Prove.fn` returns `True` for mixed-kind literal union return and obligation Schemas

- **Files & lines:**
  - `packages/metakit/src/prove/fn.ts:101-113` (`fitsGoals` omits `unionFits`)
  - `packages/metakit/src/prove/shape.ts:395` (`kinds.size > 1` sets `sort: 'other'`)
  - `packages/metakit/src/prove/fits.ts:369` (`writtenFits` skips `literals` when `sort === 'other'`)
  - `packages/metakit/src/abstract/fits.ts:416` (`literal` arm returns `undecided`, not `state.gap`)
- **Minimal reproductions:**
  1. `Fn.params({ x: Schema.Int }).returns(Schema.Union([Schema.Literal(1), Schema.Literal('a')])).body(({ x }) => x as any)` on `{ x: 2 }`
  2. `Fn.params({ x: Schema.Int }).returns(Schema.Union([Schema.Literal(1), Schema.Literal(true)])).body(({ x }) => x as any)` on `{ x: 2 }`
  3. `Fn.params({ s: Schema.String }).returns(Schema.Union([Schema.Literal('a'), Schema.Literal(false)])).body(({ s }) => s as any)` on `{ s: 'b' }`
  4. `Fn.params({ x: Schema.Int }).returns(Schema.NullOr(Schema.Union([Schema.Literal(1), Schema.Literal('a')]))).body(({ x }) => x as any)` on `{ x: 2 }`
  5. `Fn.compose` where the first function declares `.returns(Schema.Union([Schema.Literal(1), Schema.Literal('a')]))` on `{ x: 2 }`
- **Reference outcome (`Fn.runChecked`):** Fails in `phase: 'returns'` (`return value failed return Schema validation` / `intermediate return Schema validation failed`).
- **Reader outcome (`Prove.fn`):** `True`.
- **Root cause:** `abstract/fits.ts:416` returns `undecided('imprecise', ...)` (not a gap) under the assumption that the solver checks literal membership. However, `shape.ts:395` gives mixed-kind literal unions `sort: 'other'`, so `writtenFits` (`fits.ts:369`) skips `inOp`, and `prove/fn.ts:101-113` (`fitsGoals`) does not call `unionFits` (unlike `prove/transition.ts:451`). No membership goal is sent to Z3, so Z3 returns `Unsat` and `Prove.fn` returns `True`.

---

### H4 (High): `Prove.fn` returns `True` for completely wrong non-number return types whenever Tier 3 cannot prove non-nullness (`!this.hasValue(value)`) and Z3 can

- **Files & lines:**
  - `packages/metakit/src/abstract/fits.ts:324-326`
  - `packages/metakit/src/abstract/stepCheck.ts:439-443`
  - `packages/metakit/src/prove/fn.ts:101-113, 144-158`
- **Minimal reproductions:**
  1. `Fn.params({ x: Schema.NullOr(SmallInt) }).where(({ x }) => Bool.or(Eq.is(x, 1), Eq.is(x, 2))).returns(Schema.Boolean).body(({ x }) => x as any)` on `{ x: 1 }`
  2. Same with `.returns(Schema.String)` or `.returns(Schema.Array(Schema.Number))` on `{ x: 1 }`
  3. `Fn.params({ b: Schema.NullOr(Schema.Boolean) }).where(({ b }) => Bool.or(Eq.is(b, true), Eq.is(b, false))).returns(Schema.String).body(({ b }) => b as any)` on `{ b: true }`
  4. `Fn.params({ s: Schema.NullOr(Schema.String) }).where(({ s }) => Bool.or(Eq.is(s, 'a'), Eq.is(s, 'b'))).returns(Schema.Boolean).body(({ s }) => s as any)` on `{ s: 'a' }`
  5. `Fn.params({ s: Sets.of(SmallInt) }).returns(Schema.Boolean).body(({ s }) => Sets.include(s, 1) as any)` on `{ s: new Set([1]) }` (and `Sets.exclude(s, 1)` into `Schema.Boolean`, `Sets.include(s, 1)` into `Schema.String`)
- **Reference outcome (`Fn.runChecked`):** Fails in `phase: 'returns'` (`return value failed return Schema validation`) on every admitted input.
- **Reader outcome (`Prove.fn`):** `True`.
- **Root cause:** In `packages/metakit/src/abstract/fits.ts:324-326`:
  ```ts
  if (!acceptsNull && !this.hasValue(value)) {
    return Option.getOrElse(numberTypeGap(this, value, info), () => this.unvalued(value))
  }
  ```
  For any non-number target (`boolean`, `text`, `other` such as `Schema.Array(Schema.Number)`), `numberTypeGap` returns `Option.none()` and `fitsTerm` exits early with `this.unvalued(value)` without checking whether `value`'s type matches `info.kind` and without pushing a gap to `state.gaps`. `resultFit` returns `ResultFit.Solve`, and `Prove.fn` asks Z3 only `not(isNull(value))`. Whenever Z3 proves `value` is non-null (from a disjunctive `where`, or because `arr.include`/`arr.exclude` is never null), `Prove.fn` returns `True` for a mismatched return type.

---

### H5 (High): `Prove.fn` witness replay passes Type-side values to `runChecked` and counts `phase: 'params'` failures as counterexamples, yielding `False` for mathematically `True` functions and invalid witnesses for `False` functions

- **Files & lines:**
  - `packages/metakit/src/prove/fn.ts:196-203`
  - `packages/metakit/src/prove/solve.ts:471-474`
  - `packages/metakit/src/fnRun.ts:49, 57-66`
- **Minimal reproductions (False on a mathematically True function):**
  1. ```ts
     Fn.params({
       x: Schema.OptionFromNullOr(Schema.Int),
       s: Schema.String.check(Schema.isMaxLength(2)),
     })
       .returns(Schema.String.check(Schema.isMaxLength(2)))
       .body(({ s }) => Expr.when(true, { then: s, else: '' }))
     ```
     - **Reference (`Fn.runChecked`):** Succeeds on every admitted input (e.g., `{ x: 0, s: '#0' }` -> `'#0'`, `{ x: null, s: '#0' }` -> `'#0'`).
     - **Reader (`Prove.fn`):** `False({"params.x":{"_id":"Option","_tag":"None"},"params.s":"#0"})`.
  2. Same function with `x: Schema.NumberFromString`:
     - **Reference (`Fn.runChecked`):** Succeeds on every admitted input (e.g., `{ x: '0', s: '#0' }` -> `'#0'`).
     - **Reader (`Prove.fn`):** `False({"params.x":5e-324,"params.s":"#0"})`.
- **Minimal reproduction (Invalid witness on a False function):**
  3. ```ts
     Fn.params({ x: Schema.NumberFromString })
       .returns(Schema.Number)
       .body(({ x }) => x)
       .ensures(({ result }) => Ord.gt(result, 0))
     ```
     - **Reader (`Prove.fn`):** `False({"params.x":0})`, which `Fn.runChecked(fn, { x: 0 })` rejects in `phase: 'params'` (`Expected string at ["x"]`) rather than `ensures`.
- **Root cause:** `readModel` constructs `env` on the **Type** side of `fn.paramsSchema` (`Option.none()`, `5e-324`), which `valid(slices, env)` validates via `Schema.is`. `prove/fn.ts:201-202` then calls `runChecked(fn, paramsVal)` — which decodes `paramsVal` via `Schema.decodeUnknownResult(fn.paramsSchema)` (the **Encoded** side) and fails with `FnContractError({ phase: 'params' })` — and treats any `Result.isFailure(checked)` as a confirmed counterexample. Any Z3 over-approximation (here `textFits` halving `maxLength(2)` to `1`) therefore turns a valid function into a `False` verdict with a bogus witness.

---

## Probes Run & Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-fn\` and executed via `npx tsx` from `C:\Users\Patrick\ui-sdk-work`.

| Probe script | Cases | Summary of outcomes |
|---|---:|---|
| `probe-01-returns-struct-union.ts` | 19 | **4 Highs**: `union-int-into-mixed-literals` (H3), `nullor-into-option` (H1), `int-into-option` (H1), `nullor-into-optionfromnullor` (H1). `Rec.make` / `If` struct returns, tagged unions, and non-mixed literal unions returned `Unknown` or `False` soundly. |
| `probe-02-option-absence.ts` | 11 | **2 Highs**: `identity-option-int` (H1), `identity-optionFromNullOr-int` (H1). Struct copies across `NullOr` / `optionalKey` / `UndefinedOr` / `Option` were sound. |
| `probe-02b-false-witness-transform.ts` | 3 | **3 Highs (H5)**: `OptionFromNullOr` and `NumberFromString` on mathematically `True` functions returned `False` with Type-side witnesses; `NumberFromString` on a `False` function returned a witness rejected in `phase: 'params'`. |
| `probe-03-held-forms-tuples-class.ts` | 23 | **3 Highs (H2)**: `set-identity`, `set-include-returns-set`, `set-exclude-returns-set` returned `True`. `Arr.keyed`, `Schema.Class`, `BigDecimal`, `DateTimeUtc`, `Duration`, `Tuple`, `TupleWithRest` were sound (`True` / `Unknown`). |
| `probe-03b-lists-keyed.ts` | 10 | 0 discrepancies. Same-AST tuple `Arr.with` (good/bad/OOB), `Array<string>` into `Array<number>`, `Arr.keyed` with `Arr.keep` / `Arr.with` were all sound. |
| `probe-04-edge-values.ts` | 18 | 0 discrepancies. Safe-integer `±(2^53 - 1)` overflow/underflow, `NaN`, `-0`, `±Infinity`, NUL bytes, lone surrogates, surrogate pairs (`"😀"` vs `isMinLength`/`isMaxLength`/`Str.len`), and `null` in `where`/`ensures` were all sound. |
| `probe-05-checks-refines.ts` | 18 | 0 discrepancies. `Expr.refine` (scalar, struct, nested, `NullOr`), `isMultipleOf`, `isPattern`, `isTrimmed`, custom `makeFilter`, `Schema.Record`, `Int`/`Finite` conversions were all sound. |
| `probe-06-control-rows-for-delim-combinators.ts` | 21 | **1 High (H3)**: `compose-intermediate-mixed-literals` returned `True`. `If`/`Match` untaken branches, delimiter keys (`"p.q"`), `Rows`, `For`, custom ops, projecting nodes, `Fn.compose` strictness, `Fn.ifElse`, `Fn.partial`, `Fn.contramap` were sound. |
| `probe-06b-no-return-schema.ts` | 14 | 0 discrepancies. Functions without `.returns(...)` using `Rows` (bounded/unbounded), `For`, custom ops, `Rec.make`/`If`/`Arr.with` projections in `ensures`, `Expr.opaque`, refusing `where`/`ensures`, and `Arr.at` OOB were all sound. |
| `probe-07-unions-constants-empty-absence-matrix.ts` | 23 | **4 Highs**: `mixed-lit-int-bool` (H3), `mixed-lit-str-bool` (H3), `mixed-lit-nullor` (H3), `iterate-0-option` (H1). Empty params `{}`, `Undefined`/`UndefinedOr`/`Null`, `Fn.iterate(f, 2)`, and struct absence-matrix copies were sound. |
| `probe-08-deep-struct-held-hashset.ts` | 14 | **3 Highs**: `struct-option-field-returned-as-option` (H1), `struct-set-field-returned-as-set` (H2), `contramap-set-param-obligation` (H2). Whole-struct returns preserving `Option`/`Sets.of` were sound; `Schema.ReadonlySet`/`Schema.HashSet` are rejected at build time. |
| `probe-09-generated-search.ts` | 300 | Seed `20261214`: 83 `True`, 47 `False`, 170 `Unknown`, 557 concrete checks. **22 discrepancies** across H1 (3), H2 (1), H3 (5), H4 (2 — discovered `Sets.include` returning `Schema.Boolean`), and H5 (11). |
| `probe-10-wrong-type-returns.ts` | 17 | **3 Highs (H4)**: `set-include-into-boolean`, `set-include-into-string`, `set-exclude-into-boolean` returned `True`. |
| `probe-11-unvalued-type-confusion.ts` | 9 | **5 Highs (H4)**: `NullOr(Int)` -> `Boolean`/`String`/`Array(Number)`, `NullOr(Boolean)` -> `String`, `NullOr(String)` -> `Boolean` with disjunctive `where` all returned `True`. |
