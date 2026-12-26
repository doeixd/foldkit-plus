# Reader Review: `Prove.transition` (`@doeixd/metakit/prove`)

- **Date:** 2026-12-14
- **HEAD commit:** `9bdcf6bf7`
- **Reader reviewed:** `Prove.transition` (`packages/metakit/src/prove.ts`, `packages/metakit/src/prove/*`, and its Tier 3 gate `packages/metakit/src/abstract/stepCheck.ts`, `fits.ts`, `fields.ts`)
- **Reference:** `Transition.step` (`packages/metakit/src/transitionStep.ts`), `ops/eval.ts`, `packages/metakit/docs/semantics.md`
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

**NOT SOUND — 6 High, 1 Medium, 0 Low findings.**

Across **762 transitions** (**62 targeted adversarial cases** + **700 seeded generated trials**) and **5,149 reference `Transition.step` checks**, `Prove.transition` returned **`True`** on multiple admitted `(state, input)` inputs where `Transition.step` either returned `Refused(Invalid)` or succeeded while violating `ensures`, and returned **`False`** with an incomplete `flat` witness when a Schema contained an empty struct `Schema.Struct({})`.

| Severity | Count | Summary |
| --- | ---: | --- |
| **High** | 6 | False `True` proofs (Tier 3 and/or Z3) where `Transition.step` returns `Refused(Invalid)` or violates `ensures` |
| **Medium** | 1 | `Verdict.False` witness omits empty structs `Schema.Struct({})` from `flat` |
| **Low** | 0 | — |

---

## Detailed Findings

### H1 (High): Wrapper checks on `Schema.Option` and `Schema.OptionFromNullOr` are dropped in `collectFields`, letting both Tier 3 and Z3 prove `True` past them

- **Location:** `packages/metakit/src/abstract/fields.ts:97-113` (`collectFields`), `packages/metakit/src/abstract/stepCheck.ts:562-566` (`checkTransitionGaps`), `packages/metakit/src/abstract/fits.ts:54-77` (`wrapperUnread`, `unreadOf`)
- **Root cause:** For a direct `Option` (`absence.isOption && !isNestedOption && !null && !undefined && !omitted`), `collectFields` recurses on `Schema.NullOr(Schema.make(absence.inner)).ast`, discarding `ast.checks` (any `.check(...)` filter on the `Option` wrapper itself). Consequently:
  1. `unreadOf(info)` -> `wrapperUnread(info.ast)` sees no checks on the `NullOr` replacement.
  2. `stepCheck.ts:563` only inspects `Expr.rulesOfExact(stateSchema).unread` at paths strictly *above* the write target (`check.at.length < target.length`), skipping checks at `check.at === target`.
  3. Tier 3 records no gap and proves `True` synchronously (`zone`); even when `ensures` forces escalation to Z3, Z3 also sees no gap and proves `True` (`z3`).
- **Repro (`probe-01-targeted.ts` H3a/H3b, `probe-02-targeted.ts` H3c/H8e):**
  ```ts
  const NonEmptyOpt = Schema.Option(Schema.Int).check(
    Schema.makeFilter(opt => Option.isSome(opt), { identifier: 'MustBeSome' }),
  )
  const State = Schema.Struct({ opt: NonEmptyOpt })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.opt, Expr.lit(null))],
  })
  // Admitted input: state = { opt: Option.some(1) }, input = {}
  ```
  Same failure for `EvenOpt` (`Option.isNone(opt) || opt.value % 2 === 0`) writing `input.v` (`v = 3`), with or without `ensures`, and for `Schema.OptionFromNullOr(Schema.Int).check(...)`.
- **Reader outcome:** `Prove.transition` returns `True` (`zone` without `ensures`; `z3` with `ensures`).
- **Reference outcome:** `Transition.step` returns `Refused(Invalid: the next state is not a value of its Schema at opt)`.

---

### H2 (High): `fitsTerm` returns `unvalued` without recording a gap for non-number fields when `!hasValue(value)`, bypassing type checks in Z3

- **Location:** `packages/metakit/src/abstract/fits.ts:324-326` (`fitsTerm`), `packages/metakit/src/prove/fits.ts:353-374` (`writtenFits`)
- **Root cause:** In `abstract/fits.ts:324-326`:
  ```ts
  if (!acceptsNull && !this.hasValue(value)) {
    return Option.getOrElse(numberTypeGap(this, value, info), () => this.unvalued(value))
  }
  ```
  When the target field is non-nullable and Tier 3 cannot prove `hasValue(value)` (for example `Arr.at(tuple, 0)` or `Opt.coalesce(a, b)` under a De Morgan guard `not(isNone(a) && isNone(b))`), `fitsTerm` returns `this.unvalued(value)` **without recording a gap** for any non-number target (`boolean`, `text`, `struct`, `other`). When `Prove.transition` escalates to Z3, `writtenFits` emits only `not(isNull(value))` for `bool`, unconstrained `text`, non-`Path` `struct`, and unconstrained `other` — never checking that `value` actually has the target's type. Because Z3 can prove `not(isNull(value))`, Z3 returns `Unsat` -> `True`.
- **Repro (`probe-05-targeted.ts` H24a/H24b/H24f, `probe-06-targeted.ts` H24h/H24i, `probe-08-fuzz-deep.ts` trial 494):**
  ```ts
  const State = Schema.Struct({
    flag: Schema.Boolean,
    nums: Schema.Tuple([Schema.Int]),
  })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.flag, Arr.at(state.nums, 0) as any)],
  })
  // Admitted input: state = { flag: true, nums: [42] }, input = {}
  ```
  Also reproduced writing `Arr.at(state.nums, 0)` into `Schema.String` (H24b), writing `Opt.coalesce(input.a, input.b)` (two `NullOr(Int)`s under `not(isNone(a) && isNone(b))`) into `Schema.Boolean` (H24f), `Schema.Struct({ a: Schema.String })` (H24h), and `Schema.Struct({})` (H24i), and writing `Opt.coalesce(NullOr(String), optionalKey(PosInt))` into `Tuple([Number, String])` (fuzz trial 494).
- **Reader outcome:** `Prove.transition` returns `True` (`tier: "z3"`).
- **Reference outcome:** `Transition.step` returns `Refused(Invalid: the next state is not a value of its Schema at flag)` (or `s`, `box`, `empty`, `a`).

---

### H3 (High): `admitsEveryValue` treats unchecked `Schema.Array` and `Schema.Tuple` as admitting every value, skipping `listFits` in Z3

- **Location:** `packages/metakit/src/prove/fits.ts:90-97` (`admitsEveryValue`) and `:358-360` (`writtenFits`); also interacts with `packages/metakit/src/abstract/fits.ts:324` (`unvalued`) and `packages/metakit/src/abstract/stepCheck.ts:351` (`recordFits` gap splice on `!allPathsKnown`) and `packages/metakit/src/prove/transition.ts:245-250` (`recordFits` for arrays)
- **Root cause:** `admitsEveryValue` returns `true` for `SchemaAST.isArrays(ast)` whenever its element and rest schemas have no checks (e.g. `Schema.Array(Schema.Number)`, `Schema.Array(Schema.String)`, `Schema.Tuple([Schema.Number, Schema.String])`). In `writtenFits`:
  ```ts
  if (present(info.ast).some(SchemaAST.isArrays) && !admitsEveryValue(info.ast)) {
    return guardNull(info, value, shape, listFits(info.ast, value, shape))
  }
  ```
  Because `!admitsEveryValue(info.ast)` is `false`, `listFits` is completely skipped. Whenever Tier 3 does not record a gap (either because `arr.with`/`arr.append` hits `fitsTerm`'s `unvalued` early return, or because `recordFits` splices out gaps when `!allPathsKnown` for a tagged-union variant field), Z3 sees only `not(isNull(value))` and proves `True` even when wrong-typed elements are written into the array or tuple.
- **Repro (`probe-03-targeted.ts` H14a/H14b, `probe-06-targeted.ts` H30a/H30b/H31, `probe-08-fuzz-deep.ts` trials 69/74/418):**
  ```ts
  // (a) Tuple([Number, String]) with string written at index 0:
  const State1 = Schema.Struct({ tup: Schema.Tuple([Schema.Number, Schema.String]) })
  const tr1 = Transition.make({
    state: State1,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tup, Arr.with(state.tup, 0, Expr.lit('oops') as any) as any)],
  })
  // Admitted input: { tup: [1, 'ok'] }, {}

  // (b) Array(Number) with string appended:
  const State2 = Schema.Struct({ nums: Schema.Array(Schema.Number) })
  const tr2 = Transition.make({
    state: State2,
    input: Schema.Struct({ s: Schema.String }),
    apply: ({ state, input }) => [
      Transition.set(state.nums, Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [state.nums.node, input.s.node] })) as any),
    ],
  })
  // Admitted input: { nums: [1] }, { s: 'oops' }

  // (c) Tagged union Rec.make copying Array(String) into Array(Number) or Tuple([Number, Number]):
  const A = Schema.TaggedStruct('a', { strs: Schema.Array(Schema.String) })
  const B = Schema.TaggedStruct('b', { nums: Schema.Array(Schema.Number) })
  const State3 = Schema.Struct({ u: Schema.Union([A, B]) })
  const tr3 = Transition.make({
    state: State3,
    input: Schema.Struct({}),
    when: ({ state }) => Eq.is((state.u as any)._tag, 'a'),
    apply: ({ state }) => [Transition.set(state.u, Rec.make(B, { nums: (state.u as any).strs }) as any)],
  })
  // Admitted input: { u: { _tag: 'a', strs: ['hello'] } }, {}
  ```
- **Reader outcome:** `Prove.transition` returns `True` (`tier: "z3"`) in all cases.
- **Reference outcome:** `Transition.step` returns `Refused(Invalid)` (at `tup.0`, `nums.1`, `u`, `a.0`).

---

### H4 (High): Checks (`Expr.refine` and `Schema.makeFilter`) on `Sets.of(...)` are dropped by `readerAst` and `shape.ts`, letting Z3 prove `True` past them

- **Location:** `packages/metakit/src/exprRules.ts:308` (`collectAstRefinements`), `packages/metakit/src/prove/shape.ts:309-315` (`readShape`), `packages/metakit/src/abstract/fits.ts:324` (`fitsTerm`)
- **Root cause:** `Sets.of(S)` produces a `SchemaAST.Declaration` whose `.check(...)` / `.pipe(Expr.refine(...))` attaches checks to the `Declaration` node, NOT to the inner `set.value.list` (`SchemaAST.Arrays`).
  1. `exprRules.ts:308` runs `const ast = readerAst(schemaAst)`, which replaces the `Declaration` with `set.value.list`, dropping `schemaAst.checks` completely (`Expr.rulesOfExact(State)` returns `{ rules: [], unread: [] }`).
  2. `shape.ts:309-313` replaces `current` with `set.value.list`, dropping `Declaration.checks` from `PathInfo.ast`.
  3. Combined with `abstract/fits.ts:324` returning `unvalued` (no gap) for `arr.append` / `arr.include`, Z3 checks only element types on `Arrays(Int)` and proves `True`.
- **Repro (`probe-03-targeted.ts` / `probe-04-targeted.ts` H15a, H15c):**
  ```ts
  // (a) Expr.refine on Sets.of:
  const TagSet = Sets.of(Schema.Int).pipe(Expr.refine(s => Ord.gte(Arr.count(s), 2), 'at least 2'))
  const State = Schema.Struct({ tags: TagSet })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.set(
        state.tags,
        Expr.fromNode(
          Node.Call({
            op: Arr.appendOp,
            args: [Node.Call({ op: Arr.appendOp, args: [Expr.lit([]).node, input.a.node] }), input.b.node],
          }),
        ) as any,
      ),
    ],
  })
  // Admitted input: state = { tags: new Set([1, 2]) }, input = { a: 1, b: 1 }

  // (b) Schema.makeFilter on Sets.of:
  const EvenSizeSet = Sets.of(Schema.Int).check(
    Schema.makeFilter(s => s.size % 2 === 0, { identifier: 'EvenSizeSet' }),
  )
  const State2 = Schema.Struct({ tags: EvenSizeSet })
  const tr2 = Transition.make({
    state: State2,
    input: Schema.Struct({ a: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.set(state.tags, Expr.fromNode(Node.Call({ op: Arr.includeOp, args: [state.tags.node, input.a.node] })) as any),
    ],
  })
  // Admitted input: state = { tags: new Set([1, 2]) }, input = { a: 3 }
  ```
- **Reader outcome:** `Prove.transition` returns `True` (`tier: "z3"`).
- **Reference outcome:** `Transition.step` returns `Refused(Invalid: the next state is not a value of its Schema at tags)` in both cases.

---

### H5 (High): `keysDistinct` assumes the appended row's key is distinct from the target list `state.<target>` instead of the base list `value.args[0]`

- **Location:** `packages/metakit/src/prove/transition.ts:477-517` (`keysDistinct`)
- **Root cause:** For any write of `arr.append(base, row)` to a bounded keyed list `state.<target>`, `keysDistinct` adds a `given` premise asserting that `row`'s key does not match any row of **`list` (`state.<target>`)** — without verifying that `value.args[0]` (`base`) is `state.<target>`. When `base` is a different list (e.g. `state.b`) written into `state.a`, `keysDistinct` introduces an unsound assumption about `state.a` that can contradict the transition's guard, causing Z3 to return `Unsat` (`True`) for any broken `ensures` or invalid post-state.
- **Repro (`probe-02-targeted.ts` H4b):**
  ```ts
  const Row = Schema.Struct({ id: Schema.Int, x: PosInt })
  const KeyedRows = Arr.keyed(Row, r => r.id).check(Schema.isMaxLength(2))
  const State = Schema.Struct({ a: KeyedRows, b: KeyedRows })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({ row: Row }),
    when: ({ state, input }) =>
      Expr.all(
        Eq.is(Arr.count(state.a), 1),
        Eq.is(Arr.count(state.b), 0),
        Arr.any(state.a, r => Eq.is(r.id, input.row.id)),
      ),
    apply: ({ state, input }) => [
      Transition.set(state.a, Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [state.b.node, input.row.node] })) as any),
    ],
    ensures: ({ next }) => Eq.is(Arr.count(next.a), 99),
  })
  // Admitted input: a = Keyed([{ id: 1, x: 10 }]), b = Keyed([]), input = { row: { id: 1, x: 5 } }
  ```
- **Reader outcome:** `Prove.transition` returns `True` (`tier: "z3"`).
- **Reference outcome:** `Transition.step` succeeds with `next.a = Keyed([{ id: 1, x: 5 }])` (`count = 1`), violating `ensures` (`ensuresOk = false`).

---

### H6 (High): Z3's `writtenFits` equates lone surrogates with `U+FFFD` via `codeOf` (`wellFormed`), proving `True` for `Schema.Literal('\uFFFD')`

- **Location:** `packages/metakit/src/prove/lowerContext.ts:33-34` (`codeOf`), `packages/metakit/src/prove/fits.ts:369-371` (`writtenFits`)
- **Root cause:** `lowerContext.ts:34` normalizes text with `Node.wellFormed(raw)` so that Z3 matches `Eq.is`'s well-formed equality (where `Eq.is('\uD800', '\uFFFD') === true`). While Tier 3 (`packages/metakit/src/abstract/fits.ts:409`) explicitly refuses to prove `Literal` membership when a text fact contains `'\uFFFD'`, Z3's `writtenFits` emits `inOp(value, info.literals)` without guarding for `'\uFFFD'` in `info.literals`. Thus a guard `Eq.is(input.a, '\uFFFD')` entails `inOp(input.a, ['\uFFFD'])` in Z3, proving `True` even though `Transition.step` writes the raw lone surrogate `'\uD800'`, which `Schema.Literal('\uFFFD')` rejects.
- **Repro (`probe-02-targeted.ts` H13d):**
  ```ts
  const State = Schema.Struct({ s: Schema.Literal('\uFFFD') })
  const tr = Transition.make({
    state: State,
    input: Schema.Struct({ a: Schema.String }),
    when: ({ input }) => Eq.is(input.a, '\uFFFD'),
    apply: ({ state, input }) => [Transition.set(state.s, input.a as any)],
  })
  // Admitted input: state = { s: '\uFFFD' }, input = { a: '\uD800' }
  ```
- **Reader outcome:** `Prove.transition` returns `True` (`tier: "z3"`).
- **Reference outcome:** `Transition.step` passes the guard (`Eq.is('\uD800', '\uFFFD') === true`) and returns `Refused(Invalid: the next state is not a value of its Schema at s)`.

---

### M1 (Medium): `readModel` omits empty structs (`Schema.Struct({})`) from `Verdict.False`'s `flat` witness

- **Location:** `packages/metakit/src/prove/witness.ts:245` (`readModel`)
- **Root cause:** `readModel` pushes `[name, info]` into `named` only when `info.sort !== 'struct' || info.isOption`, assuming non-Option structs are represented by their child fields. An empty struct `Schema.Struct({})` has `sort === 'struct'`, `isOption === undefined`, and zero child fields, so it is omitted from `flat` even though `env` holds `{}`. Consequently, the public `witness` returned in `Verdict.False(Option.some(flat))` is missing the required empty-struct key and is not admitted by `stateSchema` / `inputSchema` when reconstructed from `flat`.
- **Repro (`probe-08-fuzz-deep.ts` trials 29, 155, 376, 489):**
  - Trial 29: `State = Schema.Struct({ a: Schema.Struct({}), b: Schema.Array(Schema.String) })`, write `state.a = null` -> `Verdict.False` returns `flat = { "state.b": [], "input.x": 1, "input.y": [] }` (missing `"state.a": {}`).

---

## Probes Run & Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-transition\` before execution and run with `npx tsx` from `C:\Users\Patrick\ui-sdk-work`.

| Script | Scope | Cases / Trials | Step Checks | Outcome |
| --- | --- | ---: | ---: | --- |
| `probe-01-targeted.ts` | Overlapping writes (`Transition.make` rejected), `Option` wrapper checks (H3a/H3b), delimiter keys `"p.q"` vs `p.q` (H5a/H5b/H5c), `NullOr(RefinedStruct)` copy (H6) | 6 | 6 | **2 High** (H3a, H3b -> H1); H5, H6 sound |
| `probe-02-targeted.ts` | `Option` wrapper check + Z3 `ensures` (H3c), `OptionFromNullOr` wrapper check (H8e), `keysDistinct` cross-list append (H4a/H4b), `Rec.make` with `Option` (H7a–c), `optionalKey(Option)` (H8a–d), `Struct({})` & optional struct (H10a/b), `Schema.Class` (H11a/b), `BigDecimal`/`DateTime`/`Duration` (H12a), `-0`/`NaN`/NUL/lone surrogate (H13a–d) | 22 | 22 | **4 High** (H3c/H8e -> H1, H4b -> H5, H13d -> H6); H7, H8a–d, H10–H12, H13a–c sound |
| `probe-03-targeted.ts` | Tagged-union `Rec.make` array/tuple mismatch (H14a/b), `Sets.of` with `Expr.refine` (H15a/b), `Tuple` with optional/rest elements (H16a–c), `Rows.sum` (H18a/b), safe-integer boundary `MAX_SAFE_INTEGER` & `Finite` overflow (H21a/b) | 11 | 11 | **3 High** (H14a/b -> H3, H15a -> H4); H15b, H16, H18a/b, H21 sound |
| `probe-04-targeted.ts` | `Sets.of` `Expr.refine` & `makeFilter` deep dive (H15a/c), `Match` on `NullOr` without `otherwise` (H17a), `Rec.make` projection in `ensures` (H20a) | 4 | 4 | **2 High** (H15a/c -> H4); H17a, H20a sound |
| `probe-05-targeted.ts` | `unvalued`-without-gap type bypass in Z3 (`Arr.at`, `Opt.coalesce` into `Boolean`/`String`/`Struct`, H24a–g), `Arr.keyed` with `makeFilter` & `Expr.refine` (H25a/b), `Transition.patchWhere` with `Option` wrapper check (H26), `Transition.lift` breaking parent `Expr.refine` (H27a) | 11 | 11 | **3 High** (H24a/b/f -> H2); H24c–e/g, H25–H27 sound |
| `probe-06-targeted.ts` | `Opt.coalesce(Int, Int)` into `Struct({a:String})` & `Struct({})` (H24h/i), `Arr.with` on `Tuple([Number, String])` (H30a/b), `Arr.append` on `Array(Number)` (H31), `Rows.sum` intermediate overflow `[MAX_SAFE_INTEGER, 1, -1]` (H32), struct `makeFilter` inside `Option` (H33a/b) | 8 | 8 | **5 High** (H24h/i -> H2, H30a/b/H31 -> H3); H32, H33 sound |
| `probe-07-fuzz.ts` | Seeded generated search (`seed=20261214`): scalars, `NullOr`, `Option`, `optionalKey`, `Array`, `Tuple`, 7 guard kinds, 10 write kinds, `ensures` | 200 | 1,581 | `True=39, False=21, Unknown=140`, 0 bugs |
| `probe-08-fuzz-deep.ts` | Deep seeded generated search (`seed=20261215`): adds `OptionFromNullOr`, `optionalKey(Option)`, `Union(PosInt,Str)`, `Struct`, `Struct({})`, `Tuple(Num,Str)`, `Array(Num/Str)`, `Sets.of`, 8 guard kinds, 14 write kinds, `ensures` | 500 | 3,506 | `True=91, False=19, Unknown=390`; **4 `True->Invalid`** (trials 69, 74, 418 -> H3; trial 494 -> H2) and **4 `False->UnadmittedWitness`** (trials 29, 155, 376, 489 -> M1) |
| **Total** | | **762** | **5,149** | **6 distinct High, 1 Medium, 0 Low** |
