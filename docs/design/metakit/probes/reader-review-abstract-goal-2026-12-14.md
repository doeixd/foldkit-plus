# Reader review: `Abstract.checkInvariant` and `Abstract.checkGoal`

When you ask MetaKit's static checker whether a rule always holds for a Schema or after a state transition, a wrong `True` or `False` lets downstream tools trust a claim that concrete evaluation rejects. This review checks MetaKit's synchronous interval-and-zone checker — `Abstract.checkInvariant` (for rules over one Schema) and `Abstract.checkGoal` (for rules over a transition's state before and after its writes) — against the reference evaluator (`Expr.evalResult` / `evalNode`) and step runner (`Transition.step`).

- **Date:** 2026-12-14
- **Commit:** `82a25b797` (reviewed source unchanged from `6debf0919`)
- **Reviewer:** Gemini 4 Neon (read-only on source)
- **Readers reviewed:** `Abstract.checkInvariant` and `Abstract.checkGoal` (`packages/metakit/src/abstract/check.ts`, plus `entail.ts`, `state.ts`, `facts.ts`, `fields.ts`, `stepCheck.ts`, `afterWrites.ts`, `support.ts`, `values.ts`, `normalize.ts`, `ops.ts`, `opsDecide.ts`, `opsRows.ts`, `opsTypes.ts`, `rowOf.ts`, `interval.ts`, `zone.ts`, `matches.ts`, `lists.ts`, `mulScaled.ts`, and their kernel inputs `schemaChecks.ts`, `exprRules.ts`, `absence.ts`).
- **Reference:** `packages/metakit/docs/semantics.md`, `Expr.evalResult` (`src/ops/eval.ts`), and `Transition.step` (`src/transitionStep.ts`).
- **Agreement test reviewed:** `packages/metakit/test/goal-conformance.test.ts` (seed `20261206`) and `packages/metakit/test/goal-conformance.mutations.ts`.
- **Probes run:** Three probe files saved under `C:/Users/Patrick/agent-briefs/probe-review/abstract-goal/` (`probe-01-targeted.test.ts`, `probe-02-deeper.test.ts`, `probe-03-seeded.test.ts`), each run via Vitest and deleted from `packages/metakit/test/` right after. The seeded search checked 2,500 `checkInvariant` goals over 150 edge states (375,000 evaluations) and 1,000 `checkGoal` goals over 40 state/input pairs (40,000 steps).
- **Counts:** **6 High**, **4 Medium**, **3 Low**.

---

## What the readers answer and what each answer claims

Both `Abstract.checkInvariant(schema, goal, options?)` and `Abstract.checkGoal(stateSchema, transition, options)` return a `Verdict` (a three-valued static answer: `True`, `False`, or `Unknown`).

| Answer kind | Semantic claim against the reference |
| --- | --- |
| `True(Proved(tier))` | `goal` evaluates to `true` (never `false`, `null`, or a refusal) on every admitted environment. |
| `False(None)` | `goal` evaluates to `false` (never `true`, `null`, or a refusal) on every admitted environment. |
| `Unknown(reason, obligation)` | The checker cannot prove universal `true` or universal `false` (imprecision, refusal, or split cap). |

For `Abstract.checkInvariant`, "admitted environment" means any value `Schema.is(schema)` accepts. For `Abstract.checkGoal`, it means any state `stateSchema` accepts, with input and supplied values their Schemas accept, where `Transition.step` succeeds and every `assume` expression evaluates to `true`; `next` in `goal` reads the state left by the step. A `False` answer is only returned when no assumption was dropped (`unlessDropped`). An unreachable state (`propagate() === false`) returns `True(Proved('zone'))` vacuously.

---

## High findings (wrong answers contradicted by the reference)

### H1. Upper-only numeric bounds on `Schema.Number` admit `NaN`, yet the checker marks the field non-`NaN` and valued

Effect's `Order.Number` orders `NaN` below every number, so `Schema.Number.check(Schema.isLessThanOrEqualTo(10))` and `Schema.isLessThan(10)` accept `NaN`. MetaKit's ordering and equality operators refuse `NaN` with `Refusal('non-finite')`. Both `Abstract.checkInvariant` and `Abstract.checkGoal` return `True` or `False` on goals that refuse on `NaN`.

- **Code locations:**
  1. `packages/metakit/src/schemaChecks.ts:57-72` (`compileNumeric`) lowers `isLessThan` and `isLessThanOrEqualTo` on non-finite `Schema.Number` to `ord.lt` / `ord.lte`. Assuming that lowered invariant (`check.ts:53`, `stepCheck.ts:163`) runs `markOperands` (`abstract/facts.ts:62`), which marks the field valued and non-`NaN`.
  2. `packages/metakit/src/abstract/values.ts:172-175` (`notNaN` on `Path`) returns `true` whenever `Number.isFinite(iv.lo) || Number.isFinite(iv.hi)`. Because `fields.ts:152` puts `[-Infinity, 10]` in the Zone (the difference-bound constraint matrix), a finite upper bound alone makes `notNaN` return `true`, even without the lowered rule.
- **Probes:** `probe-01-targeted.test.ts` (`S1a`–`S1f`), `probe-02-deeper.test.ts` (`S18a`, `S20a`–`S20c`).
- **Quoted output:**
  ```text
  [HIGH] S1a-lte-NaN-eq: verdict=True(concrete) | ref=Refusal(non-finite at eq.is: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S1b-lte-NaN-ord: verdict=True(zone) | ref=Refusal(non-finite at ord.lte: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S1c-lte-NaN-or: verdict=True(concrete) | ref=Refusal(non-finite at ord.lte: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S1d-lte-NaN-and: verdict=False | ref=Refusal(non-finite at ord.lte: NaN has no order and no equal) | checkInvariant=False but eval!=false
  [HIGH] S1e-lt-NaN-eq: verdict=True(concrete) | ref=Refusal(non-finite at eq.is: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S1f-lt-NaN-ord: verdict=True(zone) | ref=Refusal(non-finite at ord.lt: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S18a-checkGoal-input-lte-NaN: verdict=True(zone) | ref=Refusal(non-finite at ord.lte: NaN has no order and no equal) | checkGoal=True but eval!=true
  [HIGH] S20a-nullOr-lte-NaN-eq: verdict=True(concrete) | ref=Refusal(non-finite at eq.is: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S20b-nullOr-lte-NaN-or: verdict=True(zone) | ref=Refusal(non-finite at ord.lte: NaN has no order and no equal) | checkInvariant=True but eval!=true
  [HIGH] S20c-option-lte-NaN-eq: verdict=True(concrete) | ref=Refusal(non-finite at eq.is: NaN has no order and no equal) | checkInvariant=True but eval!=true
  ```
- **Suggested fix:** Fix both causes. In `schemaChecks.ts:57-72`, refuse lowering `isLessThan` and `isLessThanOrEqualTo` when `ast` is not finite (unless another check gives a lower bound or `isFinite`/`isInt`). In `abstract/values.ts:172-175`, require `Number.isFinite(iv.lo)` instead of `Number.isFinite(iv.lo) || Number.isFinite(iv.hi)`, since only a finite lower bound excludes `NaN`.

### H2. Built-in string checks on `Schema.String` admit NUL bytes, yet the checker marks the field NUL-free

Effect's `Schema.isStartingWith`, `isEndingWith`, `isIncluding`, `isMinCodePoints`, `isMaxCodePoints`, and `isBetweenCodePoints` accept strings holding `\u0000` (such as `'a\u0000b'` or `'\u0000'`). MetaKit's text and equality operators refuse `\u0000` with `Refusal('unportable')`. Because those checks are lowered to `str.*` rules and assumed into `AbstractState`, both `checkInvariant` and `checkGoal` prove equality and text goals `True` on strings where evaluation refuses.

- **Code locations:** `packages/metakit/src/schemaChecks.ts:79-100,155-159,197-199,207-209` (`textTest` and `codePointCheck`) lower Effect string checks without checking `isText(ast)`. When `checkInvariant` (`check.ts:53`) or `checkGoal` (`stepCheck.ts:163`) assumes those rules, `facts.ts:61,166-170` (`markPortable`) adds the field to `portableKeys`, overriding `fields.ts`'s `nulFree: false`.
- **Probes:** `probe-01-targeted.test.ts` (`S12a`–`S12g`), `probe-02-deeper.test.ts` (`S18b`, `S25`, `S25b`, `S26`).
- **Quoted output:**
  ```text
  [HIGH] S12a-startsWith-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12b-startsWith-NUL-len: verdict=True(zone) | ref=Refusal(unportable at str.len: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12c-startsWith-NUL-empty: verdict=True(concrete) | ref=Refusal(unportable at str.startsWith: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12d-minCP-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12e-minCP-NUL-len: verdict=True(zone) | ref=Refusal(unportable at str.len: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12f-endsWith-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S12g-includes-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S18b-checkGoal-input-startsWith-NUL: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkGoal=True but eval!=true
  [HIGH] S25-maxCP-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S25b-maxCP-NUL-len: verdict=True(zone) | ref=Refusal(unportable at str.len: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  [HIGH] S26-betweenCP-NUL-eq: verdict=True(concrete) | ref=Refusal(unportable at eq.is: text holding a NUL character, which Postgres cannot store) | checkInvariant=True but eval!=true
  ```
- **Suggested fix:** In `schemaChecks.ts`, require `presentMembers(ast).every(isText)` inside `textTest` and `codePointCheck`, returning `CheckMeaning.Refused` when the string Schema admits NUL bytes (matching how `isMultipleOf` already requires `isIntAst`).

### H3. `Schema.Unknown`, `Schema.Any`, `Schema.Void`, and unions containing them are treated as non-nullable

A field typed `Schema.Unknown`, `Schema.Any`, `Schema.Union([Schema.Int, Schema.Unknown])`, or `Schema.Void` admits `null` or `undefined`, both of which read as `null` through a `Path`. Both `checkInvariant` and `checkGoal` prove `Opt.isSome($.x)` is `True` and `Opt.isNone($.x)` is `False` on these fields (for `Schema.Void`, contradicting 100% of admitted values).

- **Code locations:** `packages/metakit/src/absence.ts:41-55` (`absenceOf`) checks only `SchemaAST.isNull`, `SchemaAST.isUndefined`, `SchemaAST.isOptional`, and `Option`, returning `mayBeAbsent: false` for `Unknown`, `Any`, and `Void`. `abstract/fields.ts:114` sets `nullable: false`, and `abstract/state.ts:131` sets `this.nullFacts.set(key, false)`.
- **Probes:** `probe-01-targeted.test.ts` (`S16a`–`S16g`), `probe-02-deeper.test.ts` (`S18c`).
- **Quoted output:**
  ```text
  [HIGH] S16a-unknown-isSome-null: verdict=True(zone) | ref=Success(false) | checkInvariant=True but eval!=true
  [HIGH] S16b-unknown-isNone-null: verdict=False | ref=Success(true) | checkInvariant=False but eval!=false
  [HIGH] S16c-unknown-isSome-undef: verdict=True(zone) | ref=Success(false) | checkInvariant=True but eval!=true
  [HIGH] S16d-any-isSome-null: verdict=True(zone) | ref=Success(false) | checkInvariant=True but eval!=true
  [HIGH] S16e-void-isSome-undef: verdict=True(zone) | ref=Success(false) | checkInvariant=True but eval!=true
  [HIGH] S16f-void-isNone-undef: verdict=False | ref=Success(true) | checkInvariant=False but eval!=false
  [HIGH] S16g-union-unknown-isSome: verdict=True(zone) | ref=Success(false) | checkInvariant=True but eval!=true
  [HIGH] S18c-checkGoal-input-unknown-isSome: verdict=True(zone) | ref=Success(false) | checkGoal=True but eval!=true
  ```
- **Suggested fix:** In `absence.ts:44-45`, treat `SchemaAST.isUnknown` and `SchemaAST.isAny` as admitting both `null` and `undefined`, and `SchemaAST.isVoid` as admitting `undefined` (or set `nullable: true` in `fields.ts:114` whenever `present(ast)` contains `Unknown`, `Any`, or `Void`).

### H4. `Abstract.checkGoal` misses `Sets.of` deduplication when a struct or union variant holding a set is written whole

Writing a struct or tagged-union variant that contains a `Sets.of` field deduplicates that field into a `Set` when `Transition.step` runs. `Abstract.checkGoal` only marks direct writes to a `Sets.of` target as deduplicating. When a write replaces an enclosing struct (`Rec.make`), replaces a union variant (`Transition.replace`), or copies a struct holding a plain array into one holding a `Sets.of`, `checkGoal` substitutes the raw un-deduplicated array and proves false count equalities `True`.

- **Code locations:** `packages/metakit/src/abstract/stepCheck.ts:116-126` sets `deduplicates: true` only when `isSetSchema(targetInfo.ast)` holds at `eq.target` itself. `packages/metakit/src/abstract/afterWrites.ts:154-156` then projects `rec.make` or a copied `Path` into `next.box.tags` without checking whether the projected field itself is a `Sets.of`.
- **Probes:** `probe-01-targeted.test.ts` (`S4a`), `probe-02-deeper.test.ts` (`S17`, `S28`).
- **Quoted output:**
  ```text
  [HIGH] S4a-set-inside-rec-make-dedup: verdict=True(interval) | ref=Success(false) | checkGoal=True but eval!=true
  [HIGH] S17-replace-variant-sets-dedup: verdict=True(interval) | ref=Success(false) | checkGoal=True but eval!=true
  [HIGH] S28-struct-copy-arr-to-set: verdict=True(concrete) | ref=Success(false) | checkGoal=True but eval!=true
  ```
- **Suggested fix:** In `afterWrites.ts`, check `isSetSchema` at the resolved read path (and for `Transition.replace` variants, from the replaced variant's Schema or conservatively for any field whose projected value is not `isDistinctSetExpr`), returning `unfollowable` whenever a write lands on a `Sets.of` field with a possibly non-distinct expression.

### H5. `isDistinctSetExpr` skips lone-surrogate normalization, so `checkGoal` miscounts `Sets.of(Schema.String)` writes

When `Transition.step` stores a string array into a `Sets.of(Schema.String)` field, `canonicalSetFrom` normalizes lone UTF-16 surrogates to `U+FFFD` (`Node.wellFormed`) before deduplicating. `['\uD800', '\uFFFD']` and `['\uD800', '\uD801']` both become a one-element set `{ '\uFFFD' }`. `isDistinctSetExpr` checks raw JavaScript `Set` uniqueness without `wellFormed`, so `checkGoal` thinks the literal has two distinct elements and proves `Eq.is(Arr.count($.next.tags), 2)` is `True`.

- **Code location:** `packages/metakit/src/abstract/afterWrites.ts:39`: `new Set(value.map(el => (Object.is(el, -0) ? 0 : el))).size === value.length`.
- **Probes:** `probe-01-targeted.test.ts` (`S4b`), `probe-02-deeper.test.ts` (`S40b`).
- **Quoted output:**
  ```text
  [HIGH] S4b-set-lone-surrogate-dedup: verdict=True(interval) | ref=Success(false) | checkGoal=True but eval!=true
  [HIGH] S40b-set-two-lone-surrogates-dedup: verdict=True(interval) | ref=Success(false) | checkGoal=True but eval!=true
  ```
- **Suggested fix:** Replace `(el => (Object.is(el, -0) ? 0 : el))` with `Node.textIdentity` at `afterWrites.ts:39` so both `-0 -> 0` and lone-surrogate normalization match `canonicalSetFrom`.

### H6. `hasValue` for inserted-list counts misses `duplicate-key` refusals on non-`Path` `Keyed` lists and nested `Keyed` elements

For an insert-shaped list count `arr.count(If(cond, list, arr.append(list, elem)))`, `hasValue` decides whether the count is guaranteed non-refused by checking `this.fieldOf(branch.then)` for `Path.keyedListOf`. That check misses two cases where `arr.append` refuses with `Refusal('duplicate-key')`:

1. `branch.then` is a non-`Path` expression (such as `Opt.getOrElse($.maybe, $.fallback)`) whose value is a `Keyed` list (`HeldList`), so `this.fieldOf(branch.then)` is `Option.none()`.
2. `branch.then` is a plain `Schema.Array(Arr.keyed(...))` whose outer Schema is not keyed, yet `arr.append` runs `compileNodeElementHold` (`src/ops/arrOps.ts:126-133`) on the appended element and refuses duplicate keys inside it.

- **Code location:** `packages/metakit/src/abstract/values.ts:62-66`.
- **Probes:** `probe-02-deeper.test.ts` (`S8c`, `S8e`).
- **Quoted output:**
  ```text
  [HIGH] S8c-array-of-keyed-append-dup: verdict=True(zone) | ref=Refusal(duplicate-key at keyed: two rows would hold the key 1 on field "id") | checkInvariant=True but eval!=true
  [HIGH] S8e-coalesce-keyed-append-dup: verdict=True(zone) | ref=Refusal(duplicate-key at keyed: two rows would hold the key 1 on field "id") | checkInvariant=True but eval!=true
  ```
- **Suggested fix:** In `values.ts:62-66`, when `!evaluatedWrite`, require `Node.$is('Path')(branch.then)` with a known `FieldInfo` whose AST is a plain array and whose element AST holds no `Arr.keyed` (or any refusing `HoldPlan`) at any depth.

---

## Medium findings

### M1. `Abstract.checkGoal` loses `nullOnly` context in `afterWritesRead`, returning `Unknown` for `Opt.isSome($.next.box)`

`afterWrites.ts:201-206` tracks `nullOnly: true` when rewriting a path directly under `null.isNull`, because writing a child field (`state.box.x := 5`) cannot make its parent `box` null. However, `check.ts:82-92` calls `afterWritesRead` inside `Node.substitutePaths` on each bare `next.*` path separately, stripping the enclosing `null.isNull` context (and also setting `ast: Option.none()` on the substituted path). As a result, `Abstract.checkGoal` replaces `next.box` with an opaque node and returns `Unknown`, even though `parentsPresent` already proved `state.box` is non-null.

- **Code location:** `packages/metakit/src/abstract/check.ts:82-92`.
- **Probe:** `probe-01-targeted.test.ts` (`M-S5a-checkGoal-nullOnly-lost`).
- **Quoted output:**
  ```text
  [INFO] M-S5a-checkGoal-nullOnly-lost: verdict=Unknown(refused: "null.isNull(<opaque:written:state.box>)" may be null, absent, NaN or past the safe range, so what reads it may not hold) | ref=Success(true) | agreed/unknown
  ```
- **Suggested fix:** Pass the root segment (`'next'` vs `'state'`) to `afterWrites` so `checkGoal` runs `afterWritesRead` once over the whole `options.goal.node` (preserving `nullOnly` under `null.isNull` and preserving `path.ast`).

### M2. `entails` returns `False` when the split budget runs out with unsplit `pendingOrs`

`entail.ts:217` documents that an unsplit disjunction may leave no reachable state, in which case even a refuted goal holds vacuously. Yet line 219 (`if (settled || splitsLeft <= 0) return direct`) returns `direct` (`False`) when `pending !== undefined` and `splitsLeft <= 0`. With 9 `Expr.refine` disjunctions where the 9th contradicts `x >= 0`, `Abstract.checkInvariant(S9, Expr.lit(false))` returns `False` (whereas 8 disjunctions returns `True(zone)`).

- **Code location:** `packages/metakit/src/abstract/entail.ts:217-219`.
- **Probe:** `probe-01-targeted.test.ts` (`M-MAX_SPLITS-9-disjunctions-unsat`).
- **Quoted output:**
  ```text
  [MEDIUM] M-MAX_SPLITS-9-disjunctions-unsat: verdict=False | ref=unsat Schema (0 admitted states); 8 disjunctions gives True(zone) | entails returns False when pending!==undefined && splitsLeft<=0
  ```
- **Suggested fix:** When `splitsLeft <= 0` and `!settled`, return `undecided('imprecise', 'case-split budget exceeded')` instead of returning `False` with unsplit `pendingOrs`.

### M3. `decideEqual` returns `Unknown` for two non-numeric literals, and `fieldsOf` omits numeric literal unions from the Zone

`termAndLiteral` (`opsDecide.ts:23-31`) returns `Option.none()` when both operands of `eq.is` are literals, so `decideEqual` falls through to `Interval.is` (which returns `Unknown` for two distinct string literals and `Unknown` for `Eq.is(null, 1)`). Separately, `fields.ts:164-170` records numeric literal sets such as `Schema.Literals([1, 2])` with `kind: 'literal'` and `interval: Interval.top`, without registering a Zone variable, so `Ord.gte($.x, 1)` returns `Unknown`.

- **Code locations:** `packages/metakit/src/abstract/opsDecide.ts:23-31,37-82`, `packages/metakit/src/abstract/fields.ts:164-170`.
- **Probes:** `probe-01-targeted.test.ts` (`M-lit-eq-str`, `M-lit-eq-null`, `M-lit-num-ord`).
- **Quoted output:**
  ```text
  [INFO] M-lit-eq-str: verdict=Unknown(imprecise: intervals overlap) | ref=Success(false) | agreed/unknown
  [INFO] M-lit-eq-null: verdict=Unknown(refused: an operand may be null) | ref=Success(false) | agreed/unknown
  [INFO] M-lit-num-ord: verdict=Unknown(imprecise: intervals overlap) | ref=Success(true) | agreed/unknown
  ```
- **Suggested fix:** Handle two-literal comparisons directly via `Node.apply(Eq.isOp, ...)` in `decideEqual`, and set `interval` / `isInt` / `finite` in `fields.ts` when every member of a literal union is a number.

### M4. `goal-conformance.test.ts` runs close to its 60s per-test timeout under load and its mutation spec covers only boolean connectives

Running `bash C:/Users/Patrick/agent-briefs/heavy.sh pnpm mutate packages/metakit/test/goal-conformance.mutations.ts` failed at the unmutated baseline (`Command failed with exit code 2: the tests do not pass unmutated`), while running `npx vitest run packages/metakit/test/goal-conformance.test.ts` standalone passed both tests in `80.28s` — putting each 4,000-goal test near its `{ timeout: 60_000 }` limit under shared CPU contention. In addition, `goal-conformance.mutations.ts` defines three mutations (`kleeneAnd`, `bool.or`'s `otherwise.refute(a)`, and `negated`), all of which `goal-conformance.test.ts` kills in principle, but defines zero mutations on `checkGoal`'s `next`-path substitution (`check.ts:82-92`), `afterWrites`, or `stepState`.

- **Code locations:** `packages/metakit/test/goal-conformance.test.ts:219`, `packages/metakit/test/goal-conformance.mutations.ts:1-41`.
- **Suggested fix:** Raise the timeout (or split the two 4,000-goal sweeps) so `pnpm mutate` passes reliably on baseline, add a mutation targeting `checkGoal`'s `afterWritesRead` substitution (`check.ts:82-92`), and add generated shapes covering upper-only numeric bounds, `Schema.String` text checks, `Schema.Unknown`/`Void`, `Sets.of`, and `Arr.keyed`.

---

## Low findings

### L1. False comment in `normalize.ts:25-27` on refusal equivalence of `x + -y` -> `x - y`

`packages/metakit/src/abstract/normalize.ts:25-27` states that `neg`, `add`, and `sub` each refuse non-finite operands so `-(-y)` and `-y` are refused wherever the sum over `y` is. In reality, `num.neg(1e20)` refuses with `unsafe-integer` (finite, past `±(2^53−1)`), so `num.add(null, num.neg(1e20))` returns `Refusal('unsafe-integer')`, whereas `num.sub(null, 1e20)` returns `null` (because `subOp.refuses` checks only `notFinite`, so `null` wins before `evaluate`). Probed in `S15a` and `S15b`: `Abstract` returns `Unknown` for both today, so no wrong verdict arises, but the comment is false and a hazard for any future null-folding pass.

### L2. `ForeignClaims.monotone` does not document that `monotone` requires totality on its argument Schemas

`packages/metakit/src/ops/lawEquations.ts:222` and `packages/metakit/src/abstract/rowOf.ts:161-174` treat `monotone` as implying totality (never returning `null` or refusing on its argument Schemas), so under `RewritePolicy.trusted` a partial monotone operation yields `True(zone)` (`S11a`, `S11b2`, `S11c`). Yet `packages/metakit/src/nodeOps.ts:315-318` declares `monotone` right above a separate `total?: true` claim without stating that `monotone` implies totality. Document the totality precondition on `ForeignClaims.monotone` (or gate `unrefused` in `rowOf.ts` on `op.claims.total === true`).

### L3. `portable` returns `true` for `Rows` with `fold.id === 'reduce'`

`packages/metakit/src/abstract/values.ts:240` writes `Rows: ({ fold: { id: fold } }) => fold !== 'find' && fold !== 'keep' && fold !== 'patch'`, which returns `true` for `reduce` even though a custom `reduce` can return text or a plain object holding `\u0000` (for instance, from its identity over an empty list). Currently masked because `hasValue` and `notNaN` return `false` for `reduce`. Whitelist only `'any' | 'every' | 'count' | 'sum' | 'min' | 'max'`.

---

## Agreement test check and what held

1. **Agreement test mutation strength:** By inspection, `goal-conformance.test.ts` kills all three existing mutations in `goal-conformance.mutations.ts` (`kleeneAnd` returning `left` on `True`, `bool.or` calling `otherwise.assume(a)` instead of `refute`, and `negated` returning `False` on `False`) as well as a mutation removing `afterWritesRead` from `checkGoal` (`check.ts:82-92`), because every `True`/`False` verdict is checked against `Expr.evalResult` / `Transition.run` over sampled states and `counts.trues`, `counts.falses`, and `counts.steps` must exceed non-zero floors. However, `goal-conformance.test.ts` omits every Schema and operator shape where H1–H6 occur, and timed out unmutated under `heavy.sh` (M4).
2. **Seeded differential search (`probe-03-seeded.test.ts`, seed `20261214`):** Once the H1–H6 shapes were excluded, a broad search over `Int`, `Finite`, `Number`, `NullOr`, `Option`, `optionalKey`, `Boolean`, `String`, `Text.schema`, `Literals`, `Array`, `Sets.of`, `Arr.keyed`, nested structs, tagged unions, `Num.div`/`rem`/`mulScaled`/`abs`/`min`/`max`/`clamp`, `Str.*`, `Time.*`, `Arr.*`, `Sets.*`, `If`, `Match`, `Rec.make`, `Transition.replace`, `Transition.append`, `Transition.removeWhere`, and `Transition.insert` produced zero disagreements and zero crashes:
   ```text
   === SEEDED DIFFERENTIAL SEARCH RESULTS (seed 20261214) ===
   checkInvariant (2500 goals x 150 states): True=68, False=51, Unknown=2381, crashes=0, disagreements=0
   checkGoal (1000 goals x 40 state/input pairs): True=107, False=29, Unknown=864, crashes=0, disagreements=0
   ```
3. **Additional checks that held:** `num.div` `forward` rounding over safe integers (exact: `ULP(a/b)/2 < 1/b` for `|a| < 2^53`), `Time.addMonths` / `Time.startOfMonth` at calendar ends (`EARLIEST_DAY`..`LATEST_DAY`), `Str.gt` astral-vs-BMP code-point ordering (`'🚀' > '\uFFFF'`), `Match` on lone surrogates, `Schema.Literal(-0)` and `Schema.Literal('a\u0000b')`, `Schema.OptionFromNullOr`, and `RewritePolicy.verified` rejecting evidence bound to a different implementation (`S11d`).
