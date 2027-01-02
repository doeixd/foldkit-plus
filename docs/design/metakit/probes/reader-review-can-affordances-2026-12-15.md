# Reader review: `Transition.can`, `Machine.affordances`, and `Machine.intent`

- **Date:** 2026-12-15
- **Lane:** Lane 3 of `docs/design/metakit-PLAN.md` (`packages/metakit/docs/inventory.md` row 978)
- **Readers under review:**
  - `Transition.can`, `Machine.affordances`, `Machine.intent` (`packages/metakit/src/can.ts`)
  - Underlying partial-evaluation and guard-judgement machinery (`packages/metakit/src/ops/judge.ts`, `packages/metakit/src/ops/residualize.ts`, `packages/metakit/src/ops/partial.ts`, `packages/metakit/src/ops/partialRows.ts`, `packages/metakit/src/ops/laws.ts`, `packages/metakit/src/ops/kind.ts`, `packages/metakit/src/machineEachFold.ts`, `packages/metakit/src/machinePhases.ts`)
- **Reference:** `Transition.step` (`packages/metakit/src/transitionRun.ts`, `packages/metakit/src/transitionStep.ts`), `Machine.dispatch` / `Machine.dispatchClient` (`packages/metakit/src/machineRun.ts`), and `Machine.messages` (`packages/metakit/src/machineMessages.ts`).
- **Verdict:** **3 High**, **1 Medium**, **2 Low** findings.

---

## High findings

### H1. `Machine.each`'s `eachGuardFold` delegates `.judge` to `anyFold.judge`, contradicting `Transition.step` on non-boolean child guards (on Schema-valid `Keyed` lists) and on plain-array duplicate keys / sibling-row key refusals

- **Locations:**
  - `packages/metakit/src/machineEachFold.ts:112-179` (`eachGuardFold`, specifically line 175 `judge: anyFold.judge`)
  - `packages/metakit/src/ops/folds.ts:130-141` (`quantifier(true)`)
  - `packages/metakit/src/ops/rows.ts:140-143` (`passing`)
  - `packages/metakit/src/transitionStep.ts:353-360` (`guardRefusal`)
- **Root cause:**
  1. **Non-boolean child guard on a valid `Keyed` list:** `eachGuardFold.evaluate` (`machineEachFold.ts:135, 173`) returns the addressed row's **raw** child-guard result directly to `stepWith`'s `guardRefusal`, which refuses any non-boolean/non-null value with `Why.GuardRefused({ refusal: illTyped('transition guard', 'a boolean', answer) })`. By contrast, `eachGuardFold.judge` is `anyFold.judge`, which combines row answers with `quantifier(true)` -> `passing(answer)` (`Node.isRefusal(answer) ? answer : answer === true`). For any non-boolean non-refusal value (`42`, `'yes'`, etc.), `passing` coerces it to `false`, so `Transition.can` returns `Verdict.False(Option.none())` (claiming `Why.Guard`) instead of `Verdict.False(Option.some(Refusal))` (`Why.GuardRefused`).
  2. **Duplicate keys and sibling-row key refusals on plain arrays:** `Transition.step` admits plain arrays at the `State` stage and runs `eachGuardFold.evaluate` (`machineEachFold.ts:139-173`), which scans every row, refuses duplicate matching keys with `Refusal({ reason: 'duplicate-key', at: 'keyed' })`, and returns the first key-comparison refusal (`unportable` NUL, `non-finite` `NaN`) from any row even if an earlier row matched (`line 171`). `anyFold.judge` short-circuits to `true` on the first passing row without checking later rows, so `Transition.can` returns **`Verdict.True`** while `Transition.step` refuses with **`Why.GuardRefused`**. When duplicate rows all fail the child guard, `Transition.can` returns `Verdict.False(Option.none())` (`Why.Guard`) while `Transition.step` returns `Why.GuardRefused(duplicate-key)`.
- **Concrete minimal inputs:**
  1. **Non-boolean child guard on a Schema-valid `Keyed` list:**
     ```ts
     const Row = Schema.Struct({ id: Schema.String, ok: Schema.Boolean })
     const Items = Arr.keyed(Row, r => r.id)
     const Parent = Schema.Struct({ items: Items })
     const child = Machine.make({
       state: Row,
       transitions: {
         Act: Transition.make({
           state: Row,
           input: Schema.Struct({}),
           when: ({ state }) => Expr.when(state.ok, { then: 'yes' as unknown as boolean, else: false }),
           apply: ({ state }) => [Transition.set(state.ok, false)],
         }),
       },
     })
     const parent = Machine.make({
       state: Parent,
       transitions: Machine.each(Path.forSchema(Parent).items, child).transitions,
     })
     const state = { items: Keyed.make(Items, [{ id: 'a', ok: true }]) }
     const input = { id: 'a' }
     ```
     - **`Transition.can(parent.transitions.Act, { state, input })`:** `Verdict.False(Option.none())` (claims `Why.Guard`).
     - **`Transition.step(parent.transitions.Act, state, input)`:** `Refused(Why.GuardRefused({ refusal: Refusal(ill-typed, at: 'transition guard', 'expected a boolean, got string') }))`.
     - Same divergence when the child guard is `Expr.opaque({ name: 'num42', reads: [] }, () => 42 as unknown as boolean)` (and on 2-row `Keyed` lists and `Keyed.partial` lists).
  2. **Plain array with duplicate matching keys:**
     - Same `Row`/`Items`/`Parent` with `when: ({ state }) => state.ok`.
     - `state = { items: [{ id: 'a', ok: true }, { id: 'a', ok: true }] }`, `input = { id: 'a' }`:
       - **`Transition.can`:** `Verdict.True`.
       - **`Transition.step`:** `Refused(Why.GuardRefused(duplicate-key))`.
     - `state = { items: [{ id: 'a', ok: false }, { id: 'a', ok: false }] }`, `input = { id: 'a' }`:
       - **`Transition.can`:** `Verdict.False(Option.none())` (claims `Why.Guard`).
       - **`Transition.step`:** `Refused(Why.GuardRefused(duplicate-key))`.
  3. **Plain array with a sibling row holding NUL or `NaN` in the key field:**
     - `state = { items: [{ id: 'a', ok: true }, { id: 'b\u0000c', ok: false }] }`, `input = { id: 'a' }`:
       - **`Transition.can`:** `Verdict.True`.
       - **`Transition.step`:** `Refused(Why.GuardRefused(unportable, at: 'eq.is'))`.
     - With `id: Schema.Number`, `state = { items: [{ id: 1, ok: true }, { id: NaN, ok: false }] }`, `input = { id: 1 }`:
       - **`Transition.can`:** `Verdict.True`.
       - **`Transition.step`:** `Refused(Why.GuardRefused(non-finite, at: 'eq.is'))`.
- **Recommended fix:** Give `eachGuardFold` its own `.judge` implementation in `packages/metakit/src/machineEachFold.ts` matching `eachGuardFold.evaluate`:
  - For a pinned `Keyed` list (whole or partial), return the addressed row's raw judged `where.then` answer (not coerced through `passing`) so `knownVerdict` produces `Why.GuardRefused(ill-typed, at: 'transition guard')` for non-booleans.
  - For a plain array, judge `where.cond` across every row without short-circuiting past duplicate keys or later key-comparison refusals, and return the matched row's raw judged `where.then` answer only when every row's `where.cond` is known, no refusal occurred, and `matchCount === 1` (returning `duplicate-key` when `matchCount > 1`, `false` when `matchCount === 0` and all `where.cond` are known, and leaving open otherwise).

---

### H2. `isWhole` in `ops/partial.ts` treats `Schema.Redacted`, `Schema.Class`, and `Schema.ReadonlyMap` as unconditionally whole, causing `Transition.can` to answer `False` (or `True`) on partial states whose completions contradict it

- **Locations:**
  - `packages/metakit/src/ops/partial.ts:133-157` (`isWhole`, specifically line 146 `if (!isPlainObject(value)) return true`)
  - `packages/metakit/src/wholeCheckForms.ts:19-67` (`classFields`, `redactedInner`, `mapOf`)
- **Root cause:** `isWhole` recursively checks `Option`, `Array`, `HeldList`, and `Set` elements against their inner Schema ASTs, then treats every other non-plain-object (`if (!isPlainObject(value)) return true`) as atomic and whole. However, `Redacted`, `Schema.Class` instances, and `ReadonlyMap` instances can wrap structs whose fields are only partly populated in a `PartialEnv`. Treating them as whole makes `lookupPartial` return the partial value as concrete, so `Eq.is` (or `Bool.not(Eq.is(...))`) settles to `False` (or `True`) on a partial state where the completed state evaluates to the opposite boolean.
- **Concrete minimal inputs:**
  1. **`Schema.Redacted`:**
     ```ts
     const SecretObj = Schema.Struct({ a: Schema.Int, b: Schema.Int })
     const S = Schema.Struct({
       secret: Schema.Redacted(SecretObj),
       secret2: Schema.Redacted(SecretObj),
     })
     const CheckEq = Transition.make({
       state: S,
       input: Schema.Struct({}),
       when: ({ state }) => Eq.is(state.secret as any, state.secret2 as any),
       apply: () => [],
     })
     const partial = { secret: Redacted.make({ a: 1 } as any), secret2: Redacted.make({ a: 1, b: 2 }) }
     const full = { secret: Redacted.make({ a: 1, b: 2 }), secret2: Redacted.make({ a: 1, b: 2 }) }
     ```
     - **`Transition.can(CheckEq, { state: partial })`:** `Verdict.False(Option.none())`.
     - **`Transition.step(CheckEq, full, {})`:** succeeds (`ok: true`).
     - Negating the guard (`Bool.not(Eq.is(...))`) gives `Transition.can` = **`Verdict.True`** while `Transition.step` refuses with **`Why.Guard({ answer: false })`**.
  2. **`Schema.Class`:**
     - `class Box extends Schema.Class<Box>('Box')({ a: Schema.Int, b: Schema.Int }) {}`, `when: ({ state }) => Eq.is(state.box as any, state.box2 as any)`.
     - `partial = { box: Object.assign(Object.create(Box.prototype), { a: 1 }), box2: new Box({ a: 1, b: 2 }) }`, `full = { box: new Box({ a: 1, b: 2 }), box2: new Box({ a: 1, b: 2 }) }`.
     - **`Transition.can`:** `Verdict.False(Option.none())`; **`Transition.step` on `full`:** succeeds.
  3. **`Schema.ReadonlyMap`:**
     - `Schema.Struct({ m1: Schema.ReadonlyMap(Schema.String, SecretObj), m2: Schema.ReadonlyMap(Schema.String, SecretObj) })`, `when: ({ state }) => Eq.is(state.m1 as any, state.m2 as any)`.
     - `partial = { m1: new Map([['k', { a: 1 }]]), m2: new Map([['k', { a: 1, b: 2 }]]) }`, `full = { m1: new Map([['k', { a: 1, b: 2 }]]), m2: new Map([['k', { a: 1, b: 2 }]]) }`.
     - **`Transition.can`:** `Verdict.False(Option.none())`; **`Transition.step` on `full`:** succeeds.
- **Recommended fix:** Extend `isWhole` in `packages/metakit/src/ops/partial.ts:133-157` using the existing helpers in `wholeCheckForms.ts`:
  - `Redacted.isRedacted(value)`: check `isWhole(Redacted.value(value), Option.flatMap(ast, a => ...redactedInner...))` (returning `false` if no `redactedInner` AST is available and the inner value is not atomic).
  - `value instanceof Map`: check every key and value against `mapOf` key/value ASTs.
  - `Schema.Class` instances: when `ast` resolves via `classFields`, validate declared properties with `structWhole`.

---

### H3. `Machine.affordances` leaks `Machine.internal` and `state.<Name>.answers` arms as `available` (and `Machine.intent` builds client messages for them) despite `Machine.dispatchClient` / `Machine.messages` refusing them

- **Locations:**
  - `packages/metakit/src/can.ts:91-112` (`affordances`, specifically line 103 `Object.keys(machine.transitions)`)
  - `packages/metakit/src/can.ts:63-85` (`intent`)
  - `packages/metakit/src/machineTypes.ts:68-93, 210` (`AnswerArm`, `InternalArm`, `ClientTransitions`, `isClientArm`)
  - `packages/metakit/src/machineRun.ts:94, 138-155` (`dispatchClient`)
- **Root cause:** `Machine.affordances` is documented as driving UI controls and agent tool availability (`can.ts:3-4`: "to disable a button or hide an agent's tool before any input is entered"; `machine.ts:5`: "`intent` and `affordances` ask what a partial state allows (UI and agents)"). However, `affordances` iterates over every key in `machine.transitions` without filtering by `isClientArm`, so server-only `Machine.internal(...)` arms and runner-only `state.<Name>.answers(...)` arms are listed in `available` (and `disabled`/`pending`). Likewise, `Machine.intent` accepts `InternalArm` and `AnswerArm` without restriction and constructs `{ _tag, input }` messages that `Machine.dispatchClient` refuses as `Why.UnknownMessage`.
- **Concrete minimal inputs:**
  1. **Internal arm (`Machine.internal`):**
     ```ts
     const S = Schema.Struct({ count: Schema.Int })
     const PublicInc = Transition.make({ state: S, input: Schema.Struct({}), when: ({ state }) => Ord.lt(state.count, 10), apply: ({ state }) => [Transition.add(state.count, 1)] })
     const InternalReset = Machine.internal(Transition.make({ state: S, input: Schema.Struct({}), when: ({ state }) => Ord.gte(state.count, 0), apply: ({ state }) => [Transition.set(state.count, 0)] }))
     const m = Machine.make({ state: S, transitions: { PublicInc, InternalReset } })
     ```
     - **`Machine.affordances(m, { count: 5 })`:** `{ available: ['PublicInc', 'InternalReset'], disabled: [], pending: [] }`.
     - **`Machine.intent(m.transitions.InternalReset).can({ state: { count: 5 } })`:** `Verdict.True`; `.message({})` returns `{ _tag: 'InternalReset', input: {} }`.
     - **`Machine.dispatchClient(m, { count: 5 }, msg)`:** `Refused(Why.UnknownMessage({ tag: 'InternalReset' }))`.
  2. **Answer arm (`Machine.states` + `answers`):**
     ```ts
     const LoadingStates = Machine.states({ Idle: {}, Loading: { url: Schema.String }, Done: { data: Schema.String } })
     const mStates = Machine.make({
       states: LoadingStates,
       transitions: ({ from, state }) => ({
         Start: from(state.Idle).to(state.Loading, () => ({ url: 'https://example.com' })),
         Loaded: from(state.Loading).to(state.Done, () => ({ data: 'ok' })),
       }),
       answers: ({ state, transitions }) => [state.Loading.answers(transitions.Loaded)],
     })
     const loadingState = { _tag: 'Loading' as const, url: 'https://example.com' }
     ```
     - **`Machine.affordances(mStates, loadingState)`:** `{ available: ['Loaded'], disabled: ['Start'], pending: [] }`.
     - **`Machine.intent(mStates.transitions.Loaded).can({ state: loadingState })`:** `Verdict.True`; `.message({})` returns `{ _tag: 'Loaded', input: {} }`.
     - **`Machine.dispatchClient(mStates, loadingState, msg)`:** `Refused(Why.UnknownMessage({ tag: 'Loaded' }))`.
- **Recommended fix:**
  - Filter `Machine.affordances` with `isClientArm(transition)` (`packages/metakit/src/can.ts:103-110`) and narrow its return type to `keyof ClientTransitions<Transitions> & string` so UI and agent callers never see internal or answer arms.
  - For `Machine.intent`, either restrict its `Arm` parameter to exclude `InternalArm | AnswerArm` (consistent with `Intent`'s doc comment "Admission and client message construction for one arm of a machine") or explicitly separate client vs host intent construction.

---

## Medium findings

### M1. `Transition.can` reads `options.foreign` directly rather than through `foreignOf`, invoking getters (diverging from `Transition.step`'s `Why.Supplied` refusal) and throwing `TypeError` on `options.foreign = null`

- **Locations:**
  - `packages/metakit/src/can.ts:27`
  - `packages/metakit/src/transitionRun.ts:75-89` (`foreignOf`)
  - `packages/metakit/src/ops/judge.ts:318` & `packages/metakit/src/ops/foreignCall.ts:107`
- **Concrete minimal inputs:**
  1. **Getter on `options.foreign`:**
     - `const getterOpts = {}; Object.defineProperty(getterOpts, 'foreign', { enumerable: true, get: () => foreign })`
     - **`Transition.can(T, { state: { x: 1 } }, getterOpts)`:** invokes the getter and returns `Verdict.True`.
     - **`Transition.step(T, { x: 1 }, {}, undefined, getterOpts)`:** refuses with `Why.Supplied()` without invoking the getter.
  2. **`options.foreign = null`:**
     - Both `Transition.can(T, { state: { x: 1 } }, { foreign: null as any })` and `Transition.step(T, { x: 1 }, {}, undefined, { foreign: null as any })` throw an uncaught `TypeError: Cannot convert undefined or null to object` at `Object.hasOwn`.
- **Recommended fix:** Validate `options.foreign` as a plain own-data object (or `undefined`) consistently across `foreignOf`, `Transition.can`, and `applyForeign` / `judgeNode`, rejecting `null` / non-objects / getters cleanly.

---

## Low findings

### L1. `Machine.affordances` cannot accept host `supplied` values, and neither `Transition.can` nor `Machine.affordances` checks input Schema inhabitance (e.g., `Schema.Never`)

- **Locations:** `packages/metakit/src/can.ts:22-27, 91-112`.
- **Details:**
  - `Machine.affordances(machine, state, options)` always calls `can(transition, { state }, options)` without `supplied`, so any arm whose guard depends on `supplied` (and does not short-circuit on `state`) is always classified `pending`.
  - A transition with an uninhabited `input` Schema (such as `Schema.Never`) and `when: () => true` is classified `Verdict.True` / `available` even though no input can pass `Transition.step`'s `Input` stage. This is consistent with the documented guard-only contract (`can` evaluates `transition.when` alone), so it is recorded as Low/informational.

### L2. Minor `judgeNode` vs `residualizeNode` completeness gap for `arr.at` in `openCall`

- **Locations:** `packages/metakit/src/ops/judge.ts:154-168` (`openCall`) vs `packages/metakit/src/ops/kind.ts:224-226` (`cannotRefuseCall`).
- **Details:** `cannotRefuseCall` (used by `residualizeNode`) recognizes that `arr.at` on an admitted-elements list with a safe-integer index cannot refuse, whereas `openCall` in `ops/judge.ts` omits this case. Sound (`Unknown`), only a minor parity/completeness gap.

---

## What agreed

Across 960 differential checks on `Machine.phases` (tagged unions, `from`/`to`/`choose`/`otherwise`, partial tag-only states, `Option`, `-0`, `NaN`, NUL, `MAX_SAFE_INTEGER`) and valid `Keyed` `Machine.each` transitions (with boolean guards, `Keyed.partial`, `Option`, `-0`, `NaN`, NUL input keys), plus targeted probes on `ForeignRewritePolicy` (`trusted` / `verified`), `Arr.count` / `Arr.countDistinct` `lowerBound` rewrites, `Opaque` guards, `null` vs `Option.none()` vs `Unknown`, and `supplied`:
- `Machine.phases` agreed 100% between `Transition.can`, `Machine.affordances`, `Machine.intent`, and `Transition.step` (including short-circuiting out-of-phase states before potentially refusing conditions).
- `Machine.each` agreed 100% on valid `Keyed` and `Keyed.partial` lists whenever the child guard evaluates to `boolean | null | Refusal` (including empty lists with NUL input keys, non-empty lists with NUL input keys, and `null` child guards).
- `ForeignRewritePolicy.trusted` properly refused to drop `fAddNum(state.n, 0)` when `state.n` is `Schema.Number` (could be `NaN`), while folding `fAddInt(state.i, 0)` on `Schema.Int`.
- `Arr.count` `lowerBound` properly stayed `Unknown` when `where` read `Schema.Number` (could be `NaN` on an unheld row) and folded to `True` on `Schema.Int`.
- `-0` and `Option.some(-0)` normalized consistently to `0` across `Transition.can` and `Transition.step`.
- `Bool.or(true, foreignOp(state.x))` without an implementation in `options.foreign` soundly returned `Verdict.Unknown` while `Transition.step` refused with `Why.GuardRefused(unsupported)`.
