# Soundness review: the machine core (fresh, after fixes)

- **Date:** 2026-12-06
- **Reviewer:** Gemini 4 Neon
- **Commit:** `10f07849d` (fresh pass after `20a4cce95`, `cdd8bb7d1`, `4f7d84592`, `0f365367c`, `56ada396f`, `00ae71913`, `252abe9aa`, `604e5ceb4`, `50347ba6b`, `5b75e0109`)
- **Scope:** Soundness only — one question: is there an input on which a claim the code makes is false? No design or style findings.
- **Cases run:** 9,668 total (107 targeted probe cases across `probe-01`–`probe-09`, plus 9,561 seeded generated cases across `probe-07` seed `20261206` and `probe-08` seed `99887766`).
- **Verdict:** **14 Highs**.

---

## High findings

### H1. `Compile`'s lowered step for `Machine.each` silently drops `eachGuardFold` and `eachPatchFold` semantics

- **Claim:** Stepping a transition gives the same state, refusal (tag, place, reason), emitted records and observed writes through every path that steps it, including `Compile`'s lowered step where it lowers.
- **Minimal counterexamples:** `Row = Schema.Struct({ id: Schema.String, qty: Schema.NullOr(Schema.Number), sub: Schema.NullOr(Schema.Struct({ a: Schema.Number, b: Schema.Number })), phase: Schema.Union([Schema.TaggedStruct('Open', { draft: Schema.String }), Schema.TaggedStruct('Closed', { note: Schema.String })]) })`, `Rows = Arr.keyed(Row, r => r.id)`, child machine placed via `Machine.each(Path.from(Outer).items, child)` and compiled with `Compile.machine` -> `Compile.source` (lowers with no `Unlowerable`):
  1. **Null child guard:** `when: Ord.gt(state.qty, 0)` on `qty: null`. `Machine.dispatch` and in-process `Compile.machine` return `Guard({ answer: null })`; lowered JS returns `Guard({ answer: false })`.
  2. **Duplicate keys on plain array:** `items: [{ id: 'r1', qty: 5, ... }, { id: 'r1', qty: 10, ... }]`. `Machine.dispatch` returns `GuardRefused(duplicate-key)`; lowered JS returns `{ ok: true }` and patches both rows.
  3. **Write under `null` parent:** `apply: [Transition.set(state.sub.a, 42)]` on `sub: null`. `Machine.dispatch` and in-process `Compile.machine` return `Unwritable(['sub', 'a'])`; lowered JS returns `{ ok: true }` and invents a partial struct `{ a: 42, b: null }`.
  4. **Write to wrong union variant field:** `apply: [Transition.set(phase.draft, 'oops')]` on `phase: { _tag: 'Closed', note: 'done' }`. `Machine.dispatch` returns `Unwritable(['phase', 'draft'])`; lowered JS returns `{ ok: true }` (silent no-op).
  5. **Row `Sets.of` or nested `Arr.keyed` field:** `Transition.set(state.tags, ['b', 'a'])` / `Transition.set(state.sub, [{ k: '1' }])`. `Machine.dispatch` stores a `Set` / `Keyed`; lowered JS stores plain arrays `['b', 'a']` and `[{ k: '1' }]`.
- **Cause:** `packages/metakit/src/compileRows.ts:84-145` dispatches only on `rows.fold.id` (`'any'` / `'patch'`) and lowers every `any`/`patch` to generic `Lowered.any` / `Lowered.patch`, ignoring the custom folds `eachGuardFold` and `eachPatchFold` constructed by `packages/metakit/src/machineEach.ts:319,325-328` and `packages/metakit/src/machineEachFold.ts:208,300` (which carry raw guard return values, duplicate-key refusal, `writeChecks`, and row `fieldHolds`).
- **Recommended fix:** Mark `eachGuardFold` and `eachPatchFold` (so `compileRows.ts` recognizes them) and either emit lowered equivalents for raw guard answers, duplicate-key detection, `writeChecks` (`variant` / `keepsTag` / `put`), and row holds, or throw `Unlowerable` when those features are present.

---

### H2. `Compile` lowers whole-struct writes carrying both a `Keyed` list and a declared `Set` (`Sets.of`), silently dropping the `Set`

- **Claim:** `Compile`'s lowered step agrees with `Transition.step` (or throws `Unlowerable`), and held values (`Sets.of`, `Keyed`) survive writes.
- **Minimal counterexample:** `S = Schema.Struct({ items: Arr.keyed(Item, i => i.id), tags: Sets.of(Schema.String) })`, `Transition.set(state, { items: [{ id: 'a', n: 1 }], tags: ['x', 'y'] })`. `Transition.step` returns `tags: Set(2) { 'x', 'y' }`. `Compile.transition` does not throw `Unlowerable`, and the printed lowered JS returns `tags: ['x', 'y']` (plain `Array`, not a `Set`).
- **Cause:** `packages/metakit/src/setHeld.ts:192-198` chains `setHold` onto `prior` while keeping `plan: prior.plan` defined. `packages/metakit/src/compileLower.ts:277-292` treats `plan === undefined` as the sole indicator of a declared set (`plan === undefined ? refuse(atScope, 'a write to a declared set') : ...`), so whenever a keyed `plan` coexists with a `Set` at the same target, `compileLower.ts` lowers only the keyed `plan` and drops `setHold`.
- **Recommended fix:** Add an explicit boolean flag (e.g. `hasSets: true`) on `WriteHolds` whenever `setHoldsOf` attaches a `Set` hold (whether chained after `prior` or standalone), and refuse with `Unlowerable` (or emit `Set` holding) in `compileLower.ts` when `hasSets` is true.

---

### H3. `Machine.each` leaks the injected outer key into child expressions and emits reading `input` whole

- **Claim:** Stepping a transition placed by `Machine.each` produces the same child state and emitted records as stepping the child transition directly.
- **Minimal counterexample:** `Row = Schema.Struct({ id: Schema.String, lastInput: Schema.NullOr(Schema.Struct({ qty: Schema.Number })) })`, child transition taking `Schema.Struct({ qty: Schema.Number })` with `apply: ({ state, input }) => [Transition.set(state.lastInput, input)]` and `emits: ({ input }) => [Transition.emit('Recorded', { payload: input })]`. Stepping directly with `{ qty: 7 }` yields `lastInput: { qty: 7 }` and emit `{ _tag: 'Recorded', payload: { qty: 7 } }`. Stepping via `Machine.each` with `{ id: 'r1', qty: 7 }` yields `lastInput: { id: 'r1', qty: 7 }` and emit `{ _tag: 'Recorded', payload: { id: 'r1', qty: 7 } }`.
- **Cause:** `packages/metakit/src/machineEach.ts:129-145` (`stateToEach`) and `:251` (`rewriteEmitNode`) leave bare `Path(['input'])` unrewritten when `nested === false`, whereas `Opaque` nodes strip the injected key with `stripKey` (`:108,183`).
- **Recommended fix:** When `nested === false`, rewrite bare unbound `Path(['input'])` (segment length 1) to construct the child's input record without the injected `key` (e.g. `rec.make` over the child input Schema's own properties, or a stripping call) so non-opaque expressions see the same `input` value as `Opaque` terms and direct stepping.

---

### H4. Nested `Machine.each` with a colliding key name does not rewrite `writeChecks[i].rhs` inside `eachPatchFold`, refusing valid steps

- **Claim:** Stepping a child transition through nested placements (`Machine.each` inside `Machine.each`) agrees with stepping it directly.
- **Minimal counterexample:** `Item = Schema.Struct({ id: Schema.String, phase: Schema.Union([Schema.TaggedStruct('A', { x: Schema.Number }), Schema.TaggedStruct('B', { y: Schema.Number })]) })`, child transition `KeepTag` taking `{ tag: 'A' | 'B' }` and writing `state.phase._tag := input.tag`. Placed via `Machine.each(group.items, itemM)` inside `Machine.each(root.groups, groupM)` where both lists key on `id`. Stepping on `phase: { _tag: 'A', x: 1 }` with `{ id: 'g1', input: { id: 'i1', tag: 'A' } }`:
  - Direct `Transition.step` and single `Machine.each`: succeed (valid no-op tag write).
  - Nested `Machine.each`: fails with `Unwritable(['phase', '_tag'], 'changes the variant of "phase" from "A" to null: write the whole value')`.
- **Cause:** `packages/metakit/src/machineEachFold.ts:300-333` (`eachPatchFold`) closes over `writeChecks`, whose `check.rhs` nodes are invisible to `Node.mapRows` (`packages/metakit/src/machineEach.ts:155`) and `rewriteReads` (`packages/metakit/src/transitionLift.ts:61`). Under an outer `Machine.each` with a colliding key (`nested === true`), `check.rhs` still reads `['input', 'tag']` instead of `['input', 'input', 'tag']`, evaluating to `null`.
- **Recommended fix:** Carry `writeChecks` RHS nodes on the `Node.Rows` structure (or add a rewrite callback on `Node.Fold` invoked by `Node.mapRows` and `rewriteReads`) so outer `Machine.each` and `Transition.lift` rewrite `check.rhs` alongside `where` and `set`.

---

### H5. `Machine.each` violates the documented refusal order (`semantics.md` §6) on emit refusals vs `Unwritable` and on multi-write `Evaluation` ordering

- **Claim:** Refusals come in the documented order everywhere (`packages/metakit/docs/semantics.md` §6: Input -> Supplied -> Guard/GuardRefused -> write RHSs in listed order -> emits in listed order -> first Evaluation refusal -> Unwritable write checks).
- **Minimal counterexamples:**
  1. **`Unwritable` fires before emit `Evaluation`:** `Row = { id, sub: { a: number } | null, e: number }`, `apply: [Transition.set(state.sub.a, 10)]`, `emits: [Transition.emit('E', { v: Num.add(state.e, 1) })]` on `{ id: 'r1', sub: null, e: Number.MAX_SAFE_INTEGER }`. `Transition.step` returns `Evaluation(unsafe-integer)`; `Machine.each` returns `Unwritable(['sub', 'a'])`.
  2. **Multi-write `Evaluation` fires in Schema property order instead of write order:** `Sub = { a: number, b: number }`, `apply` lists Write 1 `state.sub.b := Num.add(MAX_SAFE_INTEGER, 1)` (`unsafe-integer`) and Write 2 `state.sub.a := <refusal>`. `Transition.step` returns Write 1's refusal (`unsafe-integer`); `Machine.each` returns Write 2's refusal because `sub.a` precedes `sub.b` in `Sub`'s `propertySignatures`.
- **Cause:**
  1. `packages/metakit/src/machineEachFold.ts:325-330` returns `wrapRefused(Unwritable)` during write-value evaluation inside `eachPatchFold`, which `stepWith` (`packages/metakit/src/transitionStep.ts:104-118`) evaluates before `transition.emits`.
  2. `packages/metakit/src/machineEachSubstitute.ts:173-190,212-235` groups writes by top-level field and emits `Rec.make` arguments in `member.propertySignatures` order rather than `transition.writes` order.
- **Recommended fix:** Evaluate all child write RHS expressions in `transition.writes` order before assembling nested `Rec.make` records, and defer `writeChecks` (`variantRefusal` / `unwritableAt`) until after `emits` have been evaluated (step 5 of `semantics.md` §6).

---

### H6. `Machine.states`' `plainOf` corrupts child `start` states holding `Option`, `Sets.of`, or nested `Keyed` lists

- **Claim:** Named states and held values (`Option`, `Sets.of`, `Keyed`) hold at run time; entering a state with a child initializes that child to its `start` state.
- **Minimal counterexample:** Child machine with `state = Schema.Struct({ opt: Schema.Option(Schema.Number), noneOpt: Schema.Option(Schema.String), tags: Sets.of(Schema.String) })`, `start: { opt: Option.some(7), noneOpt: Option.none(), tags: new Set(['a', 'b']) }`, placed in `Running: { child }` of `Machine.states({ Idle: {}, Running: { child } })`. Stepping `from(state.Idle).to(state.Running)` succeeds with `child: { opt: { value: 7 }, noneOpt: {}, tags: {} }` — `Option.isOption` is `false`, `tags instanceof Set` is `false`, `Schema.is(parent.stateSchema)` is `false`, and a subsequent `Transition.include(state.tags, 'c')` fails with `Evaluation(ill-typed: expected an array, got object)`. Similarly, a child `start` holding `Option.some(Keyed(...))` or `Array<{ rows: Keyed }>` loses both `Option` and `Keyed`.
- **Cause:** `packages/metakit/src/machineMakeStates.ts:112-119` (`plainOf`) runs `Object.fromEntries(Object.entries(value)...)` on every non-array, non-`HeldList` object, turning `Set` into `{}` (no own enumerable entries) and stripping `Option`'s prototype/tag into `{ value: 7 }` / `{}`. `entered()` (`:239`) embeds the mangled object as a literal without rebuilding `Option` or `Set`.
- **Recommended fix:** Build child start terms from the child's Schema AST (using `rec.make` so `Option` fields are wrapped as `Option.some`/`Option.none`, converting `Set` to `[...value]` for `setHoldsOf`, and converting `HeldList` to `toArray()` for `holdsOf`), together with H10's fix for `Keyed`/`Set` under `Option` and `Array`.

---

### H7. `Machine.states` passing `state` whole to `to(state.Target)` writes `null` into an `optionalKey` that the source state lacks

- **Claim:** Named state transitions produce values of the target state's Schema, leaving omitted `optionalKey` fields absent.
- **Minimal counterexample:** `Machine.states({ A: { x: Schema.Number }, B: { x: Schema.Number, note: Schema.optionalKey(Schema.String) } })` with `Promote: from(state.A).to(state.B, ({ state }) => state)`. Stepping from `m.states.A({ x: 5 })` succeeds with `{ _tag: 'B', x: 5, note: null }` (`Object.hasOwn(state, 'note') === true`, `Schema.is(m.stateSchema)(state) === false`).
- **Cause:** `packages/metakit/src/machineMakeStates.ts:215,241-243`: when `given` is a `Path` Proxy, `read[field]` always returns a child `Path` (never `undefined`), even for an `optionalKey` field that the source state `A` does not declare. `recordOf` evaluates that path to `null` and stores `note: null`.
- **Recommended fix:** When `Path.isPath(given)`, check whether the source state(s) declare `field` (via `config.states[sourceName]` or `given.ast`); if undeclared and `isOptionalMember(member)` is true, omit `field` from `entered`.

---

### H8. `Machine.phases` / `Machine.states` `choose` with 2+ alternatives silently treats non-boolean conditions as `false` instead of `GuardRefused(ill-typed)`

- **Claim:** A guard evaluating to a non-boolean refuses with `GuardRefused(ill-typed)` (`semantics.md` §6 step 2); `choose` takes the first `true` alternative and a `null` condition falls through.
- **Minimal counterexample:** `S = Schema.Struct({ phase: Schema.Literals(['A', 'B', 'C']), val: Schema.Unknown })` on `{ phase: 'A', val: 42 }`:
  - 1 alternative `[{ when: state.val, to: p.phase.B }]`: refuses with `GuardRefused(ill-typed: expected a boolean, got number)`.
  - 2 alternatives `[{ when: state.val, to: p.phase.B }, { otherwise: true, to: p.phase.C }]` (or two `when` alternatives): succeeds and transitions to `C`.
  - `Machine.states` `from(state.A).when(({ state }) => state.v).choose(...)` on `v: 42`: returns `Guard({ answer: false })` instead of `GuardRefused(ill-typed)`.
- **Cause:** `packages/metakit/src/machinePhases.ts:118-119,245-269,315` and `packages/metakit/src/machineMakeStates.ts:349` encode `isTrue(cond)` as `Node.Call({ op: isOp, args: [cond, Node.Lit({ value: true })] })`. `eq.is(42, true)` returns `false` instead of an `ill-typed` refusal.
- **Recommended fix:** Lower `isTrue(cond)` using `Node.If` (which rejects non-booleans with `ill-typed` while returning `null` for `null`), coalesced to `false` on `null` (e.g. `null.coalesce(If(cond, true, false), false)`).

---

### H9. Writing a value to an absent `Schema.optionalKey(Schema.Option(T))` stores the unwrapped raw value instead of `Option.some(value)`

- **Claim:** Held values (`Option`, `optionalKey`) survive every write and produce Schema-valid states (`semantics.md` §1 "No value" table lists `Schema.optionalKey(Schema.Option(S))`).
- **Minimal counterexample:** `S = Schema.Struct({ opt: Schema.optionalKey(Schema.Option(Schema.Number)) })`, `Transition.set(state.opt, 5)` on `{}` (key `opt` absent). `Transition.step`, `Compile.transition`, `Transition.patch` (on a row with absent `opt`), and `Machine.states` (`from(state.A).to(state.A, () => ({ opt: 5 }))`) all produce `{ opt: 5 }` (`Option.isOption(state.opt) === false`, `Schema.is(S)(state) === false`).
- **Cause:** `packages/metakit/src/transitionStep.ts:263` (`if (Option.isNone(held) || !Option.isOption(held.value))`), `packages/metakit/src/compileScope.ts:192` (`optSetHelper`), `packages/metakit/src/ops/folds.ts:252` (`writeFields`), and `packages/metakit/src/machineEachFold.ts:286` (`writeRowFields`) check only whether the *runtime* stored value is already an `Option`; when an `optionalKey` is absent, `held` is absent/`undefined`, so they store raw `value` instead of `Option.some(value)`.
- **Recommended fix:** Record on each assembled write (and patch field) whether the target's Schema is an `Option` (from `optionInner` on the target AST), and wrap non-null values in `Option.some` (and `null` in `Option.none()` when appropriate) even when the key was absent.

---

### H10. Write-hold planning (`holdsOf` / `setHoldsOf`) drops `Keyed` and `Sets.of` under `Option`, inside `Arr.keyed` rows, and on shared union fields with differing Schemas

- **Claim:** Held values (`Keyed` lists, declared `Sets.of`) survive every operation and write across `Transition.step` and `Machine.states`, and duplicate keys are always refused.
- **Minimal counterexamples:**
  1. **`Schema.Option(Arr.keyed(...))`:** `S = Schema.Struct({ optRows: Schema.Option(Arr.keyed(Row, r => r.id)) })`, `Transition.set(state.optRows, [{ id: 'a' }, { id: 'a' }])` on `{ optRows: Option.none() }` (or `{ optRows: Option.some(Keyed.empty(Rows)) }`). `Transition.step` succeeds with `Option.some([{ id: 'a' }, { id: 'a' }])` — a plain array holding duplicate keys, not a `Keyed` list and with no `duplicate-key` refusal.
  2. **`Sets.of` inside an `Arr.keyed` row:** `Row = Schema.Struct({ id: Schema.String, tags: Sets.of(Schema.String) })`, `Rows = Arr.keyed(Row, r => r.id)`, `Transition.append(state.rows, { id: 'r2', tags: ['k'] })`. `Transition.step` stores `r2.tags` as plain array `['k']` (`r2.tags instanceof Set === false`).
  3. **Tagged union (`Machine.states`) with shared field names of differing Schemas:** `Machine.states({ A: { tags: Sets.of(Schema.String), sub: Schema.Struct({ items: RowsA, a: Schema.Number }) }, B: { tags: Sets.of(Schema.Number), sub: Schema.Struct({ items: RowsB, b: Schema.String }) } })`. Stepping `from(state.A).to(state.A, () => ({ tags: ['x', 'y'] }))` or `({ sub: { items: [{ id: '1', a: 10 }], a: 1 } })` stores plain arrays (`tagsIsSet: false`, `itemsIsKeyed: false`, `Schema.is(m.stateSchema)` is `false`).
- **Cause:**
  1. `packages/metakit/src/writeHoldsOf.ts:58` returns `Option.none()` when `Option.isSome(optionInner(ast))`, and `packages/metakit/src/transitionStep.ts:252` checks `isHeldList(held.value)` without unwrapping `Option.some`.
  2. `packages/metakit/src/setHeld.ts:145` checks `SchemaAST.isArrays(only!)`, missing `Arr.keyed` `Declaration` nodes (`keyedListOf(only!)`).
  3. `packages/metakit/src/writeHoldsOf.ts:88` and `packages/metakit/src/setHeld.ts:176` (`astAt`) bail out with `Option.none()` whenever `types.size > 1` (two union variants share a field name with different ASTs).
- **Recommended fix:**
  1. Walk `optionInner` in `writeHoldsOf.ts` (as `setHeld.ts:128-139` already does) and handle `Option.some(HeldList)` in `writeAt`.
  2. Unwrap `keyedListOf(only!).value.list` in `setHeld.ts:145` so `arrayHold` holds `Set` fields inside `Arr.keyed` rows.
  3. Replace single-AST `astAt` in `writeHoldsOf.ts` and `setHeld.ts` with union/variant-aware walking (keyed on the enclosing union's discriminant, like `variantWrite.ts`) so each variant keeps its own `Keyed` and `Set` holds even when another variant reuses the field name.

---

### H11. `Machine.stepObserved` + `applyObserved` / `@doeixd/metakit/lowered/observed` destroy `Sets.of` (to `{}`) and lose `Keyed` after JSON round-trip whenever `prior` does not already hold them at that position

- **Claim:** Replaying observed writes (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) rebuilds exactly the stepped state, before and after a JSON round trip and the `ObservedWrite` Schema's decode.
- **Minimal counterexamples:**
  1. **`Machine.states` entering a variant with `Sets.of` and `Keyed`:** `Idle -> Active({ items: [{ id: 'a', qty: 1 }], tags: ['x', 'y'] })`. `stepObserved` emits `{ kind: 'path', path: [], value: { _tag: 'Active', items: Keyed(...), tags: Set(['x', 'y']) } }`. After `JSON.parse(JSON.stringify(writes))` and `ObservedWrite` Schema decode (both succeed), `value.tags` is `{}`! Both `Machine.applyObserved` and `LoweredObs.applyObserved` replay `tags: {}` instead of `Set(['x', 'y'])`, and `Machine.applyObserved` replays `items` as a plain array instead of `Keyed`.
  2. **`Option.none() -> Option.some(Set)`, `null -> Set`, absent `optionalKey -> Set`:** `JSON.stringify` turns all three live `Set`s in `writes` into `{}`; both `Machine.applyObserved` and `LoweredObs.applyObserved` replay `{}`.
  3. **`Transition.append` on a `Keyed` list whose existing row holds a `Set`:** `rows: Keyed([{ id: 'r1', tags: new Set(['a']) }])`, appending `r2`. `stepObserved` emits `kind: 'membership'` with the live `Keyed` list; `JSON.stringify` turns `r1.tags` into `{}`, corrupting the existing row on replay!
  4. **`Option.none() -> Option.some(Keyed)`:** After JSON round-trip, `Machine.applyObserved` replays `Option.some([{ id: 'a', n: 1 }])` (plain array, not `Keyed`).
- **Cause:**
  - `packages/metakit/src/transitionObserveSchema.ts:163-198` (`wireSets`) converts `Set` to array only when `prior` is *also* a `Set` at the exact same position in the same variant and same-length plain array; it never walks `HeldList`s, length-changed arrays, new variants, or `None -> Some` / `null -> Set` transitions.
  - `packages/metakit/src/transitionObserveSchema.ts:285-325` (`rebuildHeld`) and `packages/metakit/src/loweredObserved.ts:306-345` (`rebuildExisting`) only rebuild `Set` / `Keyed` when `prior` already holds one at that path; `ObservedPlan` (`packages/metakit/src/loweredObservedTable.ts:21-30`) has no `Set` node.
- **Recommended fix:** Recursively serialize every `Set` inside `stepObserved` (traversing `HeldList`s, `Option`s, arrays of any length, and records regardless of `prior`, using a tagged wire representation or a schema/plan), add `Set` to `ObservedPlan`, and allow `Machine.applyObserved` to revive `Keyed` and `Set` from a schema/plan (or tagged wire form) even when `prior` held another variant, `null`, `Option.none()`, or an omitted key.

---

### H12. `Machine.stepObserved` emits nested `undefined` on `Schema.optional` fields, failing `ObservedWrite` Schema decode before JSON round-trip and dropping the key after

- **Claim:** Observed writes from `Machine.stepObserved` satisfy the `ObservedWrite` Schema before and after JSON round-trip, and replay rebuilds the stepped state.
- **Minimal counterexample:** `S = Schema.Struct({ sub: Schema.Struct({ a: Schema.optional(Schema.Number), b: Schema.Number }) })`, `Transition.opaque` writing `sub: { a: undefined, b: 2 }` from `{ sub: { a: 1, b: 1 } }`. `Machine.stepObserved` returns `state.sub = { a: undefined, b: 2 }` (`Object.hasOwn(sub, 'a') === true`) and `writes = [{ kind: 'path', path: ['sub'], value: { a: undefined, b: 2 } }]`. `Schema.decodeUnknownResult(Schema.Array(Machine.ObservedWrite))(writes)` fails (`DefinedValue`: `"an observed write carries no undefined value"`), and after JSON round-trip `applyObserved` produces `{ b: 2 }` (`Object.hasOwn(sub, 'a') === false`).
- **Cause:** `packages/metakit/src/transitionObserve.ts:209-214` checks only top-level `afterSlot.value === undefined` for `delete`, while `packages/metakit/src/transitionObserveSchema.ts:22-40,57-65` (`DefinedValue` / `hasUndefined`) forbids `undefined` anywhere inside `value`.
- **Recommended fix:** Reject or normalize nested `undefined` consistently at the step boundary (or strip/encode optional `undefined` in `stepObserved` consistently with `Transition.step`) so `stepObserved` never emits a write that `ObservedWrite` rejects and JSON round-trip never changes own-key presence.

---

### H13. `@doeixd/metakit/lowered/observed` `applyObserved` throws when deleting an `optionalKey` inside a plain user struct shaped `{ _tag: 'Some', value }`

- **Claim:** `@doeixd/metakit/lowered/observed`'s `applyObserved` agrees with `Machine.applyObserved` and rebuilds the stepped state.
- **Minimal counterexample:** `Box = Schema.TaggedStruct('Some', { value: Schema.Struct({ a: Schema.optionalKey(Schema.Number), b: Schema.Number }) })`, `S = Schema.Struct({ box: Box })`, `Transition.opaque` deleting `state.box.value.a` from `{ box: { _tag: 'Some', value: { a: 1, b: 2 } } }`. `Machine.stepObserved` emits `[{ kind: 'delete', path: ['box', 'value', 'a'] }]`. `Machine.applyObserved` succeeds with `{ box: { _tag: 'Some', value: { b: 2 } } }`; `LoweredObs.applyObserved` throws `Error: [metakit] applyObserved: cannot delete box.value.a`.
- **Cause:** `packages/metakit/src/loweredObserved.ts:156` blocks `deleteAt` traversal through any object matching `isOptionShape(current)`, and `packages/metakit/src/loweredObservedTable.ts:66-76` (`isPlainOption`) treats any 2-key plain object `{ _tag: 'Some', value }` as an `Option` without checking `plan`.
- **Recommended fix:** Only treat `{ _tag: 'Some', value }` as a plain `Option` when `ObservedPlan` marks that path as `_tag: 'Option'` (and in `deleteAt` without a plan, only reject live Effect `Option`s and `{ _id: 'Option', _tag: 'Some' | 'None' }`).

---

### H14. `Machine.make` (`oneWriter`) accepts two distinct child machines placed at the same path when their writes target the child root

- **Claim:** One writer per part (`Machine.make`) refuses every second writer and refuses nothing it should accept.
- **Minimal counterexample:** Two distinct `Machine.states` machines `SubA` (`Off -> On`) and `SubB` (`On -> Off`) — or two distinct plain machines both writing `Transition.replace(state, Sub, ...)` — both lifted onto the same field `Path.from(Outer).sub` in `Machine.compose({ state: Outer, transitions: {}, children: { A: Machine.lift(p.sub, SubA), B: Machine.lift(p.sub, SubB) } })`. `Machine.make` / `Machine.compose` accepts both without throwing, giving `Outer.sub` two independent child writers.
- **Cause:** `packages/metakit/src/machineMake.ts:197-200` (`oneWriter`) flags a write against `place` only when `write.target.length > place.at.length || (place.each && patchesRows(write.value.node))`. Because a `Machine.states` transition or whole-child `replace` lifted to `['sub']` has `write.target = ['sub']` (`length === place.at.length`), `oneWriter` treats the second child's arms identically to a parent replacing the child whole.
- **Recommended fix:** In `oneWriter`, refuse whenever two distinct child placements (`mine.machine !== place.machine`) have overlapping paths (`isPrefix(place.at, mine.at)` or `isPrefix(mine.at, place.at)`) in overlapping states (`Option.isNone(mine.state) || Option.isNone(place.state) || mine.state.value === place.state.value`), before checking per-write targets.

---

## What held

Across the remaining targeted probes and 9,561 seeded generated cases (`probe-07` seed `20261206` and `probe-08` seed `99887766`):

- **Core stepping path parity (`Transition.step`, `Machine.dispatch`, `Machine.dispatchClient`, `Machine.update`, `Machine.stepObserved`, `Machine.intent`):** 400/400 generated cases (over 7 transition shapes with edge numbers `0`, `-0`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, `null`, `Option`, `optionalKey`, `NullOr`, unions, NUL, lone surrogates) + targeted probes matched on state, refusal tag/reason, and emits.
- **`Machine.lift`, `Machine.compose`, `Machine.attach`, `Machine.states` child parity (excluding H1–H10):** 400/400 generated cases + 300/300 deeply nested placement cases (`each` inside `states` inside `lift`, `each` inside `each` with distinct and colliding keys for non-`writeChecks` arms) agreed with direct `Transition.step` on state, emits, and refusals; absent/wrong-state children always returned `Guard(false)` without evaluating child guards.
- **Lowered `Compile.machine` / `Compile.transition` on non-`each`, non-`Set` machines:** 400/400 generated cases (across direct, `lift`, and `states`) + 96/96 refusal-order matrix cases + 35/35 unions-with-shared-fields cases agreed with `Transition.step`.
- **Unions with shared fields at depth (`variantWrite`):** 35/35 cases across 3-variant unions with shared structs, nested sub-unions, and tag writes matched `Compile` and maintained Schema validity on every accepted step.
- **Observed writes replay on already-held `Keyed` (scalar and structured `Key.by` tuples), `Sets.of`, `Option`, `optionalKey`, and `Transition.opaque` top-level deletions:** 469/469 accepted generated cases (out of 500; 31 refused) passed `ObservedWrite` Schema decode before and after JSON round-trip, and rebuilt the exact stepped state under both `Machine.applyObserved` and `@doeixd/metakit/lowered/observed` (with `ObservedPlan`).
- **Named states and `choose` on boolean/null/refusal conditions:** 1,500/1,500 generated cases (`C.choose-fallback` 500, `C.choose-nofallback` 500, `C.wrong-state` 500) took the exact first `true` alternative, fell through on `null`, short-circuited later refusing conditions, refused on the first pre-match refusal with `GuardRefused`, and refused every wrong-state dispatch with `Guard(false)` without mutating state.
- **Refusal order (`semantics.md` §6) on direct `Transition.step` and lowered `Compile.transition`:** 96/96 exhaustive combinations of `(Input × Supplied × Guard/GuardRefused × WriteEval × EmitEval × Unwritable)` matched the documented order.
- **`oneWriter` on valid single-writer topologies and single-child conflicts:** 17/19 targeted cases held (all `Machine.each` `patch`/`patchWhere`/`setAt`/`opaque` parent conflicts refused; `append`/`remove`/`move` accepted; disjoint-state writers guarded by `Eq.is`, `Bool.not(Eq.is)`, `Expr.match`, `Expr.matchOrElse` accepted; same-state conflicts refused; nested `states` conflicts refused; opaque root-ancestor writes refused).
- **`Machine.messages`, `Machine.answers`, `Machine.dispatchClient`, `Machine.intent`:** 1,000/1,000 fuzz cases + 27/27 targeted cases held — `Machine.messages` and `Machine.dispatchClient` never decoded or stepped answer arms (direct, lifted, composed, attached, or in `Machine.states`) and never accepted `supplied` (object, `null`, `undefined`, or prototype-inherited), including machines with 0 client arms or 0 answer arms.
- **`Transition.refusal` zero-leak and non-interference:** 2,400/2,400 generated full-environment cases (150 random depth-3 guards × 4 inputs × 4 secret states) + 600/600 partial-environment cases + targeted `Opaque`/labeled/`Machine.each`/`Rows` cases never leaked any state field name or secret state value and never violated unlabeled non-interference.
