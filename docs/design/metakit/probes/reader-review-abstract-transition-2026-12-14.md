# Reader Review: `Abstract.checkTransition`

- **Date:** 2026-12-14
- **HEAD commit:** `0a6b40cfb`
- **Reader reviewed:** `Abstract.checkTransition` (`@doeixd/metakit/abstract`, `packages/metakit/src/abstract/check.ts`, `stepCheck.ts`, `fits.ts`, `recordFits.ts`, `afterWrites.ts`, `fields.ts`, `state.ts`, `entail.ts`, `facts.ts`, `values.ts`, `matches.ts`, `lists.ts`, `ops.ts`, `opsDecide.ts`, `opsRows.ts`, `rowOf.ts`, `normalize.ts`, `support.ts`, `interval.ts`, `zone.ts`)
- **Reference:** `Transition.step` / `stepWith` (`packages/metakit/src/transitionStep.ts`, `packages/metakit/src/ops/eval.ts`, `packages/metakit/docs/semantics.md`)
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

**UNSOUND — 9 High, 2 Medium, 1 Low.**

Across **3,158** transitions checked by `Abstract.checkTransition` and **21,380** concrete `Transition.step` executions (targeted adversarial probes + seeded generated searches), **9 distinct soundness bugs (High)** were reproduced where `Abstract.checkTransition` disagrees with `Transition.step`:

- **6 High (`True` vs `Refused(Invalid)`):** `Abstract.checkTransition` proves the transition always leaves a valid state, while `Transition.step` produces `Refused(Invalid)` from a valid state and input (H1–H6).
- **3 High (`False` vs `Success`):** `Abstract.checkTransition` refutes the transition as `False`, while `Transition.step` succeeds on every valid state and input (H7–H9).
- **2 Medium:** dead code / precision gaps in `recordFits` and `Match` (M1–M2).
- **1 Low:** implicit reliance on `applyForeign` NUL/NaN screens in `fits.ts` and `values.ts` (L1).

---

## High Findings

### H1. `fitsAt` struct copy ignores target `optionalKey` / `optional` absence contract on the written root

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid: the next state is not a value of its Schema at box)`**.
- **Location:** `packages/metakit/src/abstract/stepCheck.ts:218-249` (`fitsAt`).
- **Root cause:** When copying a struct from a `Path` (`state.box := input.box`), line 218 gates nullability with `if (!whole.nullable && !state.hasValue(value))`. For `Schema.optionalKey(Box)` and `Schema.optional(Box)`, `whole.nullable` is `true`, even though `absenceOf(whole.ast).nullWrite` is `'whereAbsent'` / `'refused'` (writing `null` onto a **present** key is refused). Furthermore, the `takesAbsence` compatibility loop at lines 236–249 skips the written root itself (`info.segments.length <= written.length`).
- **Repro (cast-free, identical Schemas on both sides):**
  ```ts
  const Box = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
  const State = Schema.Struct({ box: Schema.optionalKey(Box) }) // or Schema.optional(Box)
  const Input = Schema.Struct({ box: Schema.optionalKey(Box) }) // or Schema.optional(Box) / Schema.NullOr(Box)
  const t = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.box, input.box)],
  })
  // Abstract.checkTransition(State, t) => True
  // Transition.step(t, { box: { x: 1 } }, {}) => Refused(Invalid at box)
  ```
- **Observed in:** `P5`, `P55`, `C1`, `C2`, and `probe-06` gen3 (`mode0:optional/optionalKey`).

---

### H2. `fitsAt` struct copy skips nested empty structs (`Schema.Struct({})`)

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid: the next state is not a value of its Schema at box.empty)`**.
- **Location:** `packages/metakit/src/abstract/stepCheck.ts:208-213` (`fitsAt`).
- **Root cause:** `fitsAt` builds `inside` by filtering `fields.values()` with `info.kind !== 'struct'`. A nested empty struct `empty: Schema.Struct({})` has `kind: 'struct'` and zero child fields, so it is omitted from `inside` and never checked by `state.fits`. If the source struct holds any non-object value at `empty` (e.g. `Schema.Finite`), `fitsAt` checks only the sibling fields and returns `True`.
- **Repro:**
  ```ts
  const State = Schema.Struct({ box: Schema.Struct({ a: Schema.Finite, empty: Schema.Struct({}) }) })
  const Input = Schema.Struct({ box: Schema.Struct({ a: Schema.Finite, empty: Schema.Finite }) })
  // Transition: state.box := input.box
  // Abstract.checkTransition(State, t) => True
  // Transition.step(t, { box: { a: 1, empty: {} } }, { box: { a: 2, empty: 42 } }) => Refused(Invalid at box.empty)
  ```
- **Observed in:** `P6` and `probe-06` gen3 (`S{x:Int,e:{}} <- S{x:Int,e:Int}`).

---

### H3. `memberOfRecord` and `recordFits` do not verify required non-literal fields are present in `rec.make`

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid)`**.
- **Location:** `packages/metakit/src/ops/rec.ts:113-133` (`memberOfRecord`) and `packages/metakit/src/abstract/stepCheck.ts:321-359` (`recordFits`).
- **Root cause:** `memberOfRecord` matches a `rec.make` call against a struct member if `fields.every(([name]) => declared.has(name))` and every non-optional *literal* field of `member` is present and equal. It never checks that required non-literal fields of `member` are present in `fields`. `recordFits` then iterates only over `given` (`for (const [name, field] of given)`).
- **Impact:**
  1. **Untagged union mis-match (no missing-field cast needed):** In `Schema.Union([A, B])` where `A = Struct({ x: Int >= 0, y: String })` and `B = Struct({ x: Int <= -1 })`, writing `Rec.make(B, { x: 5 })` matches `A` in `memberOfRecord` (ignoring that `A` requires `y`), checks `5 >= 0` (`True`), and proves `True` — while `Transition.step` refuses (`Invalid at u`) because `{ x: 5 }` fits neither `A` (missing `y`) nor `B` (`5 > -1`).
  2. Any `Rec.make` (top-level or nested) omitting a required field of the target struct is proved `True`.
- **Repro:**
  ```ts
  const A = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), y: Schema.String })
  const B = Schema.Struct({ x: Schema.Int.check(Schema.isLessThanOrEqualTo(-1)) })
  const State = Schema.Struct({ u: Schema.Union([A, B]) })
  // Transition: state.u := Rec.make(B, { x: Expr.lit(5) })
  // Abstract.checkTransition(State, t) => True
  // Transition.step(t, { u: { x: -1 } }, {}) => Refused(Invalid at u)
  ```
- **Observed in:** `P1`, `P16`, `P52`, and `probe-06` gen3 (`mode1`).

---

### H4. `recordFits` ignores `rec.make` field spec encoding (`omitNull`, `option`, `FieldHoldKey`)

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid: the next state is not a value of its Schema at box.x)`**.
- **Location:** `packages/metakit/src/ops/rec.ts:88-101, 136-157` (`makeOp`, `recordFields`) and `packages/metakit/src/abstract/stepCheck.ts:321-359` (`recordFits`).
- **Root cause:** `recordFields` strips each `rec.make` field spec `[name, option, omitNull]` (and its `FieldHoldKey`) down to `[name, node]`. `recordFits` checks each field expression against the target field's Schema as if `rec.make` stores the raw value with the key present. At runtime, `makeOp`:
  - omits the key when `omitNull === true && value === null` (built from `Schema.optionalKey`), failing a target `Schema.NullOr` field that requires the key to be present;
  - wraps the value in `Option.some`/`Option.none` when `option === true` (built from `Schema.Option`), failing a target `Schema.Int` or `Schema.NullOr(Schema.Int)` field.
- **Repro (two directions):**
  1. `Rec.make(Struct({ x: Schema.optionalKey(Schema.Finite) }), { x: input.n })` written to `Struct({ x: Schema.NullOr(Schema.Finite) })` with `input.n = null`: `checkTransition => True`, `step => Refused(Invalid at box.x)`.
  2. `Rec.make(Struct({ x: Schema.Option(Schema.Int) }), { x: Expr.lit(1) })` written to `Struct({ x: Schema.Int })`: `checkTransition => True`, `step => Refused(Invalid at box.x)`.
- **Observed in:** `P3`, `C3`, and `probe-06` gen3 (`mode1`).

---

### H5. `collectFields` (`directOption`) drops wrapper checks attached to `Schema.Option(S)`

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid: the next state is not a value of its Schema at opt)`**.
- **Location:** `packages/metakit/src/abstract/fields.ts:97-113` (`collectFields`).
- **Root cause:** When `directOption` is `true` (`Schema.Option(S)` without `null`/`undefined`/`omitted`), `collectFields` recurses with a newly constructed `Schema.NullOr(Schema.make(absence.inner)).ast`, discarding `ast.checks` attached to the `Schema.Option(S)` wrapper. Consequently, `wrapperUnread(info.ast)` (`fits.ts:54-62`) and `takesExactly(info.ast, ...)` (`fits.ts:206`) never see the check on the `Option` wrapper.
- **Repro:**
  ```ts
  const SomeOnly = Schema.Option(Schema.Finite).check(
    Schema.makeFilter(opt => Option.isSome(opt), { title: 'mustBeSome' }),
  )
  const State = Schema.Struct({ opt: SomeOnly })
  // Transition: state.opt := Expr.lit(null)
  // Abstract.checkTransition(State, t) => True
  // Transition.step(t, { opt: Option.some(1) }, {}) => Refused(Invalid at opt)
  ```
- **Observed in:** `P8`.

---

### H6. `isDistinctSetExpr` does not normalize lone surrogates via `Node.wellFormed` for `Sets.of` literal arrays

- **Verdict:** `Abstract.checkTransition` returns **`True`**; `Transition.step` returns **`Refused(Invalid: the next state is not a value of its Schema at root)`**.
- **Location:** `packages/metakit/src/abstract/afterWrites.ts:36-40` (`isDistinctSetExpr`).
- **Root cause:** `isDistinctSetExpr` checks literal array distinctness using `new Set(value.map(el => (Object.is(el, -0) ? 0 : el))).size === value.length`. Because `"\ud800"`, `"\ud801"`, and `"\uFFFD"` are distinct JS strings, `isDistinctSetExpr` classifies `["\ud800", "\ud801"]` and `["\ud800", "\uFFFD"]` as already distinct (`deduplicates: false`), so `afterWrites` substitutes the raw 2-element literal into post-write invariants. At runtime, `Sets.of` canonicalizes lone surrogates to `U+FFFD`, collapsing the set to 1 element and violating `Arr.count(state.tags) >= 2`.
- **Repro:**
  ```ts
  const State = Schema.Struct({ tags: Sets.of(Schema.String) }).pipe(
    Expr.refine($ => Ord.gte(Arr.count($.tags), 2), { message: 'at least 2 tags' }),
  )
  // Transition: state.tags := Expr.lit(['\ud800', '\ud801'])  (or ['\ud800', '\uFFFD'])
  // Abstract.checkTransition(State, t) => True
  // Transition.step(t, { tags: new Set(['a', 'b']) }, {}) => Refused(Invalid at root)
  ```
- **Observed in:** `P11` and `probe-07` (2 hits in `Sets.of` fuzz).

---

### H7. `fits` (`Lit`) falsely returns `False` for valid literal writes to `Schema.optionalKey(Schema.Option(S))` and `Schema.optional(Schema.Option(S))`

- **Verdict:** `Abstract.checkTransition` returns **`False`**; `Transition.step` returns **`Success`** on every state.
- **Location:** `packages/metakit/src/abstract/fields.ts:97-134` (`collectFields`) and `packages/metakit/src/abstract/fits.ts:205-231` (`fits`).
- **Root cause:** For `Schema.optionalKey(Schema.Option(S))` and `Schema.optional(Schema.Option(S))`, `absence.forms.omitted` is `true`, so `directOption` is `false` and `collectFields` stores the raw AST with `kind: 'other'`. When writing a literal like `5`, `fits.ts:206` calls `takesExactly(info.ast, 5)`, which returns `false` because `5` is not an `Option` instance — ignoring that `Transition.step`'s `holdWrite` wraps `5` into `Option.some(5)`. `fits.ts:217` then returns `refuted()` (`False`).
- **Repro:**
  ```ts
  const State = Schema.Struct({ opt: Schema.optionalKey(Schema.Option(Schema.Finite)) })
  // Transition: state.opt := Expr.lit(5)
  // Abstract.checkTransition(State, t) => False
  // Transition.step(t, { opt: Option.none() }, {}) => Success({ opt: Option.some(5) })
  ```
- **Observed in:** `P7`, `P48`, and **114** hits in `probe-06` (`gen1` & `gen2`).

---

### H8. `fits` (`Lit`) falsely returns `False` when writing `null` to `Schema.optional(S)` while the key is absent

- **Verdict:** `Abstract.checkTransition` returns **`False`**; `Transition.step` returns **`Success({})`**.
- **Location:** `packages/metakit/src/abstract/fits.ts:217` (`fits`) vs `packages/metakit/src/transitionStep.ts:441` (`putAt`).
- **Root cause:** `absenceOf(Schema.optional(S)).nullWrite` is `'refused'`, so `fits.ts:217` immediately returns `refuted()` (`False`) for `Lit(null)` even when the guard `Opt.isNone(state.x)` holds. In `Transition.step`, `putAt` returns `Result.succeed(state)` whenever `value === null && Option.isNone(readAt(target, state))` — so when `state = {}` (key omitted), writing `null` leaves `{}` unchanged and succeeds.
- **Repro:**
  ```ts
  const State = Schema.Struct({ x: Schema.optional(Schema.Finite) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => Opt.isNone(state.x),
    apply: ({ state }) => [Transition.set(state.x, Expr.lit(null))],
  })
  // Abstract.checkTransition(State, t) => False
  // Transition.step(t, {}, {}) => Success({})
  ```
- **Observed in:** `P9`.

---

### H9. `fits` (`Match`) ignores known-null scrutinee and returns `False` when `acceptsNull` is true and all arms are invalid

- **Verdict:** `Abstract.checkTransition` returns **`False`**; `Transition.step` returns **`Success({ n: null })`** on every reachable state.
- **Location:** `packages/metakit/src/abstract/fits.ts:258-268` (`fits`).
- **Root cause:** Unlike `If` (`fits.ts:247-257`), `Match` never consults `this.nullFacts` or `this.eqFacts` for `match.on` and checks every arm unconditionally. When `match.on` is guaranteed `null` by the guard, `match.otherwise` is `None`, and the target field accepts `null` (`Schema.NullOr(Schema.Int)`), `Match` evaluates to `null` and every step succeeds — yet `fits` checks the unreachable arms, obtains `[False, False]`, and returns `False`.
- **Repro:**
  ```ts
  const State = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
  const Input = Schema.Struct({ tag: Schema.NullOr(Schema.Literals(['a', 'b'])) })
  const t = Transition.make({
    state: State,
    input: Input,
    when: ({ input }) => Opt.isNone(input.tag),
    apply: ({ state, input }) => [
      Transition.set(state.n, Expr.match(input.tag, { a: Expr.lit('bad1'), b: Expr.lit('bad2') })),
    ],
  })
  // Abstract.checkTransition(State, t) => False
  // Transition.step(t, { n: 0 }, { tag: null }) => Success({ n: null })
  ```
- **Observed in:** `P35`.

---

## Medium & Low Findings

- **M1 (Dead code / precision in `recordFits`):** `packages/metakit/src/abstract/stepCheck.ts:322-327` returns `state.gap(...)` whenever `(member.checks ?? []).length > 0`, making lines 353–357 (`for (const rule of Expr.rulesOf(Schema.make(member)))`) unreachable for any struct carrying an `Expr.refine` check (`P15` returns `Unknown` even for a concrete `lo: 10, hi: 5` violating `lo <= hi`).
- **M2 (Precision gap in `fits` on `Match`):** `packages/metakit/src/abstract/fits.ts:258-268` does not skip arms ruled out by `eqFacts` / `neqFacts`, so `Match` under guard `Eq.is(input.tag, 'a')` with an invalid `'b'` arm returns `Unknown` instead of `True` (`P36`).
- **L1 (Implicit coupling to `applyForeign` runtime screens):** `fits.ts:366,371` (`made = Node.$is('Call')(value) && value.op.returns === 'text'`) and `values.ts:178-181, 231-234` (`notNaN` and `portable` returning `true` for foreign calls whose `returns !== 'operand'`) assume foreign operations cannot return NUL strings or `NaN`. Currently sound because `applyForeign` refuses both at runtime (confirmed in `P10`, `P31`, `P33`, `P34`), but undocumented and fragile if foreign operation runtime screens ever relax.

---

## Probes Run & Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-abstract-transition\` before execution and run via `npx tsx`.

| Script | Cases | Summary Outcome |
|---|---:|---|
| `probe-01-targeted.ts` | 12 targeted | **7 disagreements:** P1 (H3), P3 (H4), P5 (H1), P6 (H2), P7 (H7), P8 (H5), P9 (H8). Clean: P4 (`Rec.make` NullOr -> Option held by `holdWrite`), P12 (`Schema.Class` copy -> `Unknown`). (3 script API errors fixed in probe-02.) |
| `probe-02-more-targeted.ts` | 21 targeted (13 re-run after fixes) | **2 disagreements:** P16 (H3, untagged union `memberOfRecord`), P11 (H6, lone surrogates in `Sets.of`). Clean: P2 (delimiter key `a.b` escaped by `Path.format`, -> `Unknown`), P13 (tagged union variant write -> `Unknown`), P14 (`Transition.replace` -> `Unknown`), P15 (variant `Expr.refine` -> `Unknown`, M1), P17 (tuple literal -> `True`/`Success`), P18 (tuple `arr.with` -> `Unknown`), P19 (`optionalKey(Arr.keyed)` -> `True`/`Success`), P22 (`MAX_SAFE_INTEGER + 1` -> `True`/`Evaluation` refusal), P23 (`NaN`/`Inf` to `Finite` -> `Unknown`), P24 (`-0` to `Literal(0)` -> `True`/`Success`), P25 (unmatched `Match` -> `True`/`Evaluation` refusal), P26 (`If` untaken invalid branch -> `True`/`Success`), P29 (two writes pre-state invariant -> `False`/`Invalid`), P32 (foreign `Infinity` to `NullOr(Finite)` -> `Unknown`). |
| `probe-03-deep-targeted.ts` | 15 targeted | **1 disagreement:** P35 (H9, `Match` guaranteed-null scrutinee -> `False`/`Success`). Clean: P36 (M2), P37 (`Transition.lift` nullable -> `Unknown`), P40 (`BigDecimal` -> `True`/`Success`), P41 (`TupleWithRest` -> `True`/`Success`), P42 (`NullOr(Inner)` with `Expr.refine` -> `False`/`Invalid`), P43 (`isMultipleOf` -> `Unknown`), P44 (`isTrimmed` -> `Unknown`), P45 (overlapping writes rejected at `Transition.make`). |
| `probe-04-verify-foreign-and-more.ts` | 16 targeted | **3 disagreements:** P48 (H7, `optional(Option)`), P52 (H3, nested `Rec.make`), P55 (H1, `NullOr` -> `optional` struct copy). Clean: P38 (`Machine.each` -> `Unknown`), P39 (`Arr.keyed` duplicate keys -> `Unknown`/`Evaluation`), P47 (`OptionFromNullOr` -> `True`/`Success`), P49–P50 (`Union([Int, String])` -> `True`/`Success`), P53 (`NullOr` -> `Option` struct copy -> `True`/`Success`), P54 (`optional` -> `NullOr` struct copy -> `True`/`Success`). |
| `probe-05-foreign-and-edge.ts` | 8 targeted | **0 disagreements.** Confirmed `applyForeign` refuses NUL and `NaN` at runtime (P10, P31, P33, P34 clean; L1 noted), P56 (`If` guaranteed-null cond into `NullOr` -> `True`/`Success`), P58 (`Finite >= 1` into `Int > 0` -> `Unknown`). |
| `probe-06-seeded-fuzz.ts` | 2,600 transitions / 20,015 steps | **Seeded fuzz (`seed = 20261214`), 0 build errors:** `True=676`, `False=259`, `Unknown=1665`. Found **114** `False`-vs-`AllSuccess` hits (all H7: `optionalKey(Option)` and `optional(Option)` across numeric and text schemas) and **67** `True`-vs-`Invalid` hits in gen3 (all H1, H2, H3, H4 — including cast-free `optional(S) <- optional(S)` struct copy!). Zero arithmetic, `NullOr`, `Int`, `Finite`, `Text`, or `minLength`/`maxLength` soundness violations found in gen1/gen2. |
| `probe-07-verify-fuzz-finds.ts` | 4 targeted + 500 transitions / 1,311 steps | Confirmed C1 (`optionalKey(Box) <- optionalKey(Box)`, H1), C2 (`optional(Box) <- optional(Box)`, H1), C3 (`Rec.make` `Option` -> `Int`, H4), C4 (`Transition.replace` clean). Seeded fuzz (`seed = 99999`): 250 `Sets.of` transitions found **2** `True`-vs-`Invalid` hits (both H6: `["\ud800", "\uFFFD"]` and `["\ud800", "\ud801"]`); 250 multi-write arithmetic+invariant transitions found **0** disagreements. |
