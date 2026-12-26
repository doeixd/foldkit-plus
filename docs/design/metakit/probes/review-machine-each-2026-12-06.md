# Reader review of `Machine.each`, 2026-12-06

An independent **reader review** of `Machine.each` (`packages/metakit/src/machineEach.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts` and the fold/step paths they invoke), run on 2026-12-06 at commit `9103deec6` by Gemini 4 Neon.

**Reference:** stepping the child transition directly on the addressed row via `Transition.step` (against `packages/metakit/docs/semantics.md` and `evalNode`) and writing the row back into the keyed list — comparing resulting state (including `Keyed` vs plain array, `Set` vs plain array, `Option`, own-property presence, `-0`, `Schema.is(Outer)` admission, and no-op reference identity), refusal (`why._tag`, target/place, reason/detail), emitted records, and observed writes (`Machine.stepObserved` + `Machine.applyObserved`).

**Probes:** written before running to `packages/metakit/.rreview-each/` (untracked), run one at a time via `npx tsx .rreview-each/<file>` from `packages/metakit`, with full results logged in `packages/metakit/.rreview-each/log.txt`. **36,116 cases** ran in total (116 targeted cases across 6 probes + 36,000 generated/random-walk comparisons).

**Summary:** **9 High**, **5 Medium**, **3 Low** findings.

---

## Findings

### High

**H1. Whole-state child writes (`target: []`) are silently dropped, returning the unchanged state and swallowing write refusals.**
Probes: `p2-whole-state-and-states-children.ts` (cases `2a`, `2b`), `p3-writes-at-depth-and-held-types.ts` (case `3f`).

- **Cause:** `substitute` (`machineEachSubstitute.ts:81-97`) builds its write tree with `write.target.forEach(...)`. When a child transition writes the whole row (`target: []`, produced by `Transition.set(state, Rec.make(...))`, `Transition.opaque({ writes: ({ state }) => [state], ... })`, or any `Machine.states` state transition), `forEach` runs zero times, `tree` stays empty, `fields` is `[]`, and `liftEachTransition` emits `writes: []`.
- **Exact inputs & both answers:**
  - `2a`: `Row = { id, n, label }`, child `Transition.set(state, Rec.make(Row, { id: state.id, n: input.n, label: input.label }))` + emits `'Replaced'`. Row `{ id: 'a', n: 1, label: 'old' }`, input `{ id: 'a', n: 99, label: 'new' }`.
    - Child: `{ id: 'a', n: 99, label: 'new' }`, emitted `[{ _tag: 'Replaced', oldN: 1, newN: 99 }]`, `state !== before`.
    - Placed: succeeds with `emitted: [{ _tag: 'Replaced', oldN: 1, newN: 99 }]`, but row stays `{ id: 'a', n: 1, label: 'old' }` (`placed.writes.length === 0`, `state === before`).
  - `2b`: `Transition.opaque` with `writes: ({ state }) => [state]`, setting `n: 42` on `{ id: 'a', n: 1 }`.
    - Child: `{ id: 'a', n: 42 }`.
    - Placed: succeeds unchanged with `{ id: 'a', n: 1 }`.
  - `3f`: `Transition.set(state, Rec.make(Row, { id: state.id, n: Num.add(state.n, 1) }))` on `{ id: 'a', n: 9007199254740991 }`.
    - Child: refuses `Evaluation(unsafe-integer @ num.add)`.
    - Placed: **succeeds** unchanged with `{ id: 'a', n: 9007199254740991 }` because the write expression is never evaluated.
- **Fix:** Handle `write.target.length === 0` explicitly in `substitute` / `liftEachTransition` — either decompose `recordFields(write.value.node)` (and `If` trees of them) into patch fields, or add whole-row replacement to `patchFold` (with `stepped` fallback for opaque whole-row writes), and refuse at definition time if a whole-row write cannot be lowered rather than silently dropping it.

**H2. Unwritable child writes below the row's top answer `Guard(false)` instead of `Unwritable`, and hoisting write-validity checks into `when` breaks refusal precedence.** *(Confirms and expands the known discrepancy from `compile-reader-review-2026-12-05.md`.)*
Probes: `p1-unwritable-and-guards.ts` (cases `1a`, `1b`, `1c`, `1e`, `1f`, `1g`, `1h`), `p2-whole-state-and-states-children.ts` (case `2f-4`).

- **Cause:** `machineEachSubstitute.ts:99-140` turns write-time checks (`not(isNull(meta))`, `is(step._tag, 'A')`, `is(step._tag, onRow(write.value.node))`) into `conditions` conjoined onto `when` via `Bool.and` (`machineEach.ts:354`).
- **Exact inputs & both answers:**
  - `1a` (and `2f-4` inside a `Machine.states` parent): write `state.meta.note := 'x'` on `{ id: 'a', meta: null }`.
    - Child: `Unwritable(meta.note: is under "meta", which holds no value: write the whole value)`.
    - Placed: `Guard(answer=false)`.
    - *(Inconsistency `1h`: the same write with an `Expr.opaque` RHS takes `steppedField` -> `stepRow` and returns `Unwritable`, disagreeing with the non-opaque path.)*
  - `1b`: write `state.step.a := 9` on `{ id: 'a', step: { _tag: 'B', b: 2 } }`.
    - Child: `Unwritable(step.a: is a field of the variant "A" only, and "step" holds the variant "B": write the whole value)`.
    - Placed: `Guard(answer=false)`.
  - `1c`: write `state.step._tag := 'A'` on `{ id: 'a', step: { _tag: 'B', b: 2 } }`.
    - Child: `Unwritable(step._tag: changes the variant of "step" from "B" to "A": write the whole value)`.
    - Placed: `Guard(answer=false)`.
  - `1e`: guard `Ord.gt(state.n, 10)` is `false` (`n = 1`), tag-write RHS is `Expr.when(Ord.gt(Num.add(state.n, MAX_SAFE_INTEGER), 0), { then: 'A', else: 'B' })`.
    - Child: never evaluates writes; returns `Guard(answer=false)`.
    - Placed: evaluates `and(false, Refusal)` in `when`; returns `GuardRefused(unsafe-integer @ num.add)`.
  - `1f`: same transition with `n = 20` (guard is `true`, tag-write RHS overflows).
    - Child: `Evaluation(unsafe-integer @ num.add)`.
    - Placed: `GuardRefused(unsafe-integer @ num.add)`.
  - `1g`: guard `true`, `meta: null`, write `state.meta.count := Num.add(state.n, 1)` on `n = MAX_SAFE_INTEGER`.
    - Child: evaluates writes before `writeAt`; returns `Evaluation(unsafe-integer @ num.add)`.
    - Placed: short-circuits on `not(isNull(meta))` in `when`; returns `Guard(answer=false)`.
- **Fix:** Keep `when` to the child's guard alone. Evaluate write expressions first, then check parent presence, variant membership, and tag-write preservation at write time so unwritable writes return `Refused(Unwritable { target, detail })` with the same precedence as `transitionStep.ts`.

**H3. Declared sets (`Sets.of`) written by a child transition are stored as plain arrays instead of `Set`s, violating the state Schema.**
Probe: `p3-writes-at-depth-and-held-types.ts` (cases `3a-1`, `3a-2`, `3a-3`, `3b-2`).

- **Cause:** `liftEachTransition` calls `assemble({ stateSchema: Option.none(), ... })` (`machineEach.ts:379`), so no `write.holds` from `setHoldsOf` is attached; and `patchFold`'s `writeFields` (`ops/folds.ts:219-240`) only checks `isHeldList`, never `Set`.
- **Exact inputs & both answers:**
  - `3a-1`: `Transition.include(state.tags, 'y')` on `{ id: 'a', tags: new Set(['x']), n: 1 }`.
    - Child: `tags: Set(['x', 'y'])`, passes `Schema.is`.
    - Placed: `tags: ['x', 'y']` (plain `Array`), **fails `Schema.is(Outer)`**.
  - `3a-2`: `Transition.include(state.tags, 'x')` (no-op) on `{ id: 'a', tags: new Set(['x']), n: 1 }`.
    - Child: keeps `Set(['x'])`, preserves state identity (`state === before`), 0 observed writes.
    - Placed: stores plain `['x']`, breaks identity, emits a spurious `keyed-field` write, **fails `Schema.is(Outer)`**.
  - `3a-3`: `Transition.set(state.tags, ['b', 'a', 'b'])` on `{ id: 'a', tags: new Set(['x']), n: 1 }`.
    - Child: deduplicated `Set(['b', 'a'])`.
    - Placed: undeduplicated array `['b', 'a', 'b']`, **fails `Schema.is(Outer)`**.
  - `3b-2`: `Transition.include(state.meta.tags, 't2')` on `{ id: 'a', meta: { note: 'old', tags: new Set(['t1']) } }`.
    - Child: `meta.tags: Set(['t1', 't2'])`.
    - Placed: `meta.tags: ['t1', 't2']`, **fails `Schema.is(Outer)`**.
- **Fix:** Compute row-level `holds` (both `holdsOf` and `setHoldsOf` from `rowAst`) in `liftEachTransition` and apply it per patched field (or carry `WriteHolds` into `patchFold` / `writeFields`), matching `Transition.step`'s `setHeld.ts` (`holdSet` + `sameSet` identity).

**H4. Keyed lists (`Arr.keyed`) written where no `Keyed` was previously held are stored as plain arrays and accept duplicate and NUL keys.**
Probe: `p3-writes-at-depth-and-held-types.ts` (cases `3c-1`, `3c-2`, `3c-3`, `3c-4`, `3i-1`).

- **Cause:** Because `liftEachTransition` passes `stateSchema: Option.none()`, `write.holds` is `undefined`. `writeFields` (`ops/folds.ts:234`) only rebuilds a `Keyed` when the *previous* value at that top-level field was already a `HeldList` (`isHeldList(held)`).
- **Exact inputs & both answers:**
  - `3c-1`: `maybeParts: Schema.NullOr(Parts)` starting `null`, child sets `state.maybeParts := [{ pid: 'p1', q: 1 }]`.
    - Child: `Keyed(pid, [{ pid: 'p1', q: 1 }])`, passes `Schema.is`.
    - Placed: plain `Array`, **fails `Schema.is(Outer)`**.
  - `3c-2`: same with duplicate keys `[{ pid: 'p1', q: 1 }, { pid: 'p1', q: 2 }]`.
    - Child: refuses `Evaluation(duplicate-key @ keyed)`.
    - Placed: **succeeds** storing duplicate rows in a plain array.
  - `3c-3`, `3c-4`: `Transition.set(state.box, Rec.make(Box, { note: 'new', parts: input.parts }))` where `Box = { note, parts: Parts }`.
    - Child: `box.parts` is `Keyed` (and refuses duplicate keys with `Evaluation(duplicate-key)`).
    - Placed: `box.parts` is a plain array (failing `Schema.is(Outer)`) and **succeeds** with duplicate keys!
  - `3i-1`: `Machine.states` child lifted into `row.sub` entering `Active` with `items: Arr.keyed(SubItem, each => each.sid)` from `Idle`.
    - Child: `sub.items` is `Keyed`.
    - Placed: `sub.items` is a plain array, **fails `Schema.is(Outer)`**.
- **Fix:** Same fix as H3: compute `holdsOf(rowAst, [field])` once at lift time and apply it to each patched field (and `setHoldsOf` chained on top), so newly populated `NullOr(Keyed)`, structs containing `Keyed`, and entered union variants all hold `Keyed` and refuse duplicates/NUL.

**H5. Nested `Machine.each` placements with matching key names separated by a different key (`id -> code -> id`) or by `Machine.lift` (`each(id) -> lift -> each(id)`) silently overwrite the inner key in the input struct.**
Probe: `p4-nested-each-and-inputs.ts` (cases `4b`, `4c`).

- **Cause:** `placedInputSchema` (`machineEachInput.ts:66-68`) sets `nested = true` only when the *immediate* child transition's `placementOf(transition).key === key`. Any intervening placement with a different key (`'code'`) or no key (`Machine.lift`, `place.key = Option.none()`) yields `nested = false`, so line 98 executes `struct.mapFields(fields => ({ ...fields, [key]: keyField }))` and overwrites the inner `id`.
- **Exact inputs & both answers:**
  - `4b` (`Top(id) -> Mid(code) -> Leaf(id)`): state holds outer `'outer-1'` -> mid `'c1'` -> leaves `[{ id: 'inner-2', v: 10 }, { id: 'outer-1', v: 99 }]`.
    - Expected: outer and inner keys are independently addressable (`{ id: 'outer-1', input: { code: 'c1', id: 'inner-2', by: 5 } }`).
    - Placed: nested input is refused (`Input`); flat input `{ id: 'outer-1', code: 'c1', by: 5 }` steps leaf `'outer-1'` (`v: 99 -> 104`), making leaf `'inner-2'` completely unaddressable!
  - `4c` (`OuterRow(id) -> Machine.lift(box) -> Leaf(id)`): state holds row `'row-1'` -> `box.leaves: [{ id: 'leaf-2', v: 10 }, { id: 'row-1', v: 99 }]`.
    - Expected: outer `'row-1'` and inner `'leaf-2'` independently addressable.
    - Placed: nested input refused (`Input`); flat input `{ id: 'row-1', by: 3 }` steps leaf `'row-1'` (`v: 99 -> 102`), making `'leaf-2'` unaddressable!
- **Fix:** Determine `nested` from whether the child transition's `inputSchema` already has a property named `key` (or track the full set of placed keys carried by an arm rather than only the outermost `place.key`), and align `KeyedInput` at the type level.

**H6. A child's own input field sharing the list's key name has its Schema and field-level checks silently overwritten by `keyField`.**
Probe: `p4-nested-each-and-inputs.ts` (cases `4d-1`, `4d-2`).

- **Cause:** `machineEachInput.ts:98` unconditionally replaces `fields[key]` with `keyField` (`{ ...fields, [key]: keyField }`) while passing `{ unsafePreserveChecks: true }` (which preserves struct-level checks only, not field-level Schemas/checks on the overwritten property).
- **Exact inputs & both answers:**
  - `4d-1`: `Row` keyed by `id: Schema.String`, child input `Schema.Struct({ id: Schema.Int })`, apply `Transition.set(state.targetNum, Num.add(input.id, 1))`, row `{ id: 'row-a', targetNum: 0 }`.
    - Child (`{ id: 5 }`): `{ id: 'row-a', targetNum: 6 }`.
    - Placed (`{ id: 'row-a' }`): accepts the string input and fails at runtime with `Evaluation(ill-typed @ num.add: expected a number, got string)`.
  - `4d-2`: `Row` keyed by `id: Schema.String`, child input `Schema.Struct({ id: Schema.String.pipe(Schema.check(Schema.isMinLength(3))) })`, row `{ id: 'a', label: '' }`, input `{ id: 'a' }`.
    - Child: refuses `Input` (`'a'` fails `isMinLength(3)`).
    - Placed: **succeeds**, setting `label: 'a'`, because `keyField` dropped `isMinLength(3)`.
- **Fix:** Nest the child input under `{ [key]: keyField, input: childInput }` whenever `childInput` already declares a field named `key` (unifying H5 and H6 into one rule), or else intersect field checks and refuse incompatible field types at definition time.

**H7. Writing `null` or copying an absent `Schema.optionalKey` field below the row's top stores `field: null`, violating `Schema.optionalKey`; and writing `null` to an absent `Schema.optionalKey(Schema.Option(T))` below top writes `Option.none()` instead of leaving it absent.**
Probes: `p3-writes-at-depth-and-held-types.ts` (case `3d-1`), `p6-generated-fuzz.ts` (cases `6b-1`, `6b-2`).

- **Cause:** `machineEachSubstitute.ts:157` refuses an *untouched* (`entry === undefined`) `optionalKey` sibling, but permits a *written* `optionalKey` field below top and emits it unconditionally into `rec.make`, which always writes `[name, null]` (or `Option.none()` when `option` is true) and never omits the key.
- **Exact inputs & both answers:**
  - `3d-1`: `meta: Schema.Struct({ note: Schema.String, opt: Schema.optionalKey(Schema.Number) })`, row `{ id: 'a', meta: { note: 'hi' } }` (`opt` absent), child copies `state.meta.opt := state.meta.opt`.
    - Child: leaves `opt` absent (`Object.hasOwn(meta, 'opt') === false`), keeps identity, passes `Schema.is`.
    - Placed: writes `meta: { note: 'hi', opt: null }`, breaks identity, reports spurious write, and **fails `Schema.is(Outer)`**.
  - `6b-2`: `meta.x: Schema.optionalKey(Schema.Option(Schema.Int))`, row `{ id: 'a', meta: { note: 'hi' } }` (`x` absent), child sets `state.meta.x := null`.
    - Child: leaves `x` absent (no-op, `docs/semantics.md`: "null onto an absent key leaves it absent").
    - Placed: writes `{ note: 'hi', x: Option.none() }`.
  - *(Note on `6b-1`: writing `5` to absent `meta.x: Schema.optionalKey(Schema.Option(Schema.Int))` produces `x: Option.some(5)` in placed vs raw `5` in `transitionStep.ts:263`; the raw `5` is a bug in `transitionStep.ts` itself, outside `Machine.each`.)*
- **Fix:** Either refuse writing an `optionalKey` field below the row's top at definition time (consistent with line 157's refusal for untouched `optionalKey` siblings), or extend `rec.make` / add a patch-record op that preserves key omission when writing `null` onto an absent key.

**H8. On a plain array holding duplicate keys, `Machine.each` patches rows whose guard is false (or refused) and emits from the first matching row rather than the guarded row.**
Probe: `p5-edge-values-emits-duplicates-opaque.ts` (cases `5a-1`, `5a-2`, `5a-3`).

- **Cause:** `when` uses `anyFold` over `If(matchesKey, childGuard, false)`, while `writes` uses `patchFold` with `where: matchesKey` (omitting `childGuard`) and `emits` uses `findFold` with `where: matchesKey` (always the first row matching the key). Because `Transition.step` does not validate `stateSchema`, a plain array with duplicate keys reaches this directly.
- **Exact inputs & both answers:**
  - `5a-1`: `rows = [{ id: 'a', n: 0 }, { id: 'a', n: 10 }]`, child guard `n + 1 > 5`, write `n := n + 10`, emit `{ oldN: state.n }`, input `{ id: 'a' }`.
    - Reference (guarded row 1 only): row 0 stays `n: 0`, row 1 becomes `n: 20`, emits `{ oldN: 10 }`.
    - Placed: `when` passes (row 1), `patchFold` mutates **row 0** (`n: 0 -> 10`) AND row 1 (`n: 10 -> 20`), and `emits` emits `{ oldN: 0 }` (from row 0 whose guard was false!).
  - `5a-2`: `rows = [{ id: 'a', n: MAX_SAFE_INTEGER }, { id: 'a', n: 10 }]`.
    - Placed: `anyFold` settles past row 0's `GuardRefused` to `true` via row 1, then `patchFold` attempts to write row 0 and fails with `Evaluation(unsafe-integer)`.
  - `5a-3`: `rows = [{ id: 'a', n: 10 }, { id: 'a', n: 20 }]`.
    - Placed: patches both rows (`n: 20`, `n: 30`) while emitting only 1 record (`{ oldN: 10 }`).
- **Fix:** Either refuse duplicate keys explicitly when a plain array is passed to a keyed list step (matching `Keyed`'s uniqueness invariant), or include `elementCond` in `patchFold` and `findFold` when `source` is not a `Keyed`.

**H9. A child guard returning a non-boolean answers `Guard(false)` instead of `GuardRefused(ill-typed)` (and returning `null` answers `Guard(false)` instead of `Guard(null)`).**
Probe: `p1-unwritable-and-guards.ts` (cases `1i`, `1n`, `1o`, `1p`).

- **Cause:** `liftEachTransition` wraps `toElement(transition.when.node)` inside `anyFold`. `anyFold` calls `passing(test)` (`ops/rows.ts:88-91`), which computes `test === true`, collapsing both `null` and non-boolean values (e.g. `1`) to `false`.
- **Exact inputs & both answers:**
  - `1n`: child guard `when: ({ state }) => state.n` (returns `1` on `{ id: 'a', n: 1 }`).
    - Child: `GuardRefused(ill-typed @ transition guard: expected a boolean, got number)`.
    - Placed: `Guard(answer=false)`.
  - `1o`: same guard with a nested write (`meta.note := 'x'`): `Bool.and` checks the guard, giving `GuardRefused(ill-typed @ bool.and)` instead of `@ transition guard`.
  - `1i`, `1p`: child guard `Ord.gt(state.meta.count, 0)` (or `Expr.when(Ord.gt(state.meta.count, 0), { then: true, else: false })`) on `{ id: 'a', meta: null }` (returns `null`).
    - Child: `Guard(answer=null)`.
    - Placed: `Guard(answer=false)`.
- **Fix:** Evaluate the child guard via `findFold` over the matched row (returning `false` when no row matches, and otherwise returning the guard's own answer — `true`, `false`, `null`, non-boolean, or `Refusal` — directly to `stepWith`), so `stepWith` produces the exact same `Guard(null)` or `GuardRefused(ill-typed @ transition guard)` as the child.

---

### Medium

**M1. Any no-op write below the row's top breaks reference identity and causes `Machine.stepObserved` to emit a spurious `keyed-field` write.**
Probes: `p1-unwritable-and-guards.ts` (case `1d`), `p3-writes-at-depth-and-held-types.ts` (cases `3d-2`, `3e-1`), `p6-generated-fuzz.ts` (22 fuzz cases), `p7-deep-fuzz-and-nested.ts` (51 fuzz cases).

- **Cause:** `substitute` compiles every write below the row's top into `rec.make(...)`, which allocates a fresh record object even when every field equals its pre-state value. `writeFields` compares `Object.is(readable(held), value)`, sees two distinct objects, replaces the row in `Keyed`, returns a new outer state, and `observePatch` records a `keyed-field` write.
- **Exact input & both answers (`3e-1`):** `{ id: 'a', meta: { note: 'same', x: 1 } }`, write `state.meta.note := 'same'`.
  - Child: returns the same row reference (`state === before`), 0 observed writes.
  - Placed: allocates a new `meta`, new row, new `Keyed`, new outer state (`state !== before`), and `stepObserved` reports `[{ kind: 'keyed-field', path: ['rows'], key: { field: 'id', value: 'a' }, field: 'meta', value: { note: 'same', x: 1 } }]`.
- **Fix:** Either compare shallowly against the pre-state record in `writeFields` / a `rec.patch` helper when rebuilding a record from an existing one, or check equality of every written sub-field before replacing the parent record.

**M2. A single-state `Machine.states` child is accepted by `Arr.keyed` but falsely refused by `Machine.each`, and multi-state `Machine.states` children cannot be placed directly in `Machine.each`.**
Probe: `p2-whole-state-and-states-children.ts` (cases `2c`, `2d`).

- **Cause:** `Machine.make({ states })` always wraps its state Schema in `Schema.Union([...])`, even for one state (`machineMakeStates.ts:146`). `Arr.keyed` unwraps a 1-member union via `Path.declaredFields` and accepts it, whereas `keyPropertyOf` (`machineEachInput.ts:39`) checks `if (!SchemaAST.isObjects(unwrapped)) return Option.none()` without unwrapping unions. For multi-state `Machine.states` children where every state declares `id: Schema.String`, `Arr.keyed` itself also throws `the row Schema must be a struct` (and `Machine.each` would drop whole-state transitions per H1).
- **Exact input & both answers (`2c`):** `Machine.make({ states: Machine.states({ Active: { id: Schema.String, qty: Schema.Int } }), ... })`. `Arr.keyed(child.stateSchema, each => each.id)` succeeds, then `Machine.each(outer.rows, child)` throws `[metakit] Machine.each: the child's state has no field "id", the key "rows" declares`.
- **Fix:** Unwrap single-member unions (and intersect common key properties of multi-member tagged unions) in `keyPropertyOf`, and extend `Arr.keyed` + `Machine.each` (alongside H1) to admit tagged-union row Schemas whose variants all declare the key field.

**M3. `substitute` refuses `Transition.insert` (and `Transition.append`, `Transition.move`) on a keyed list below the row's top, contradicting its own error message.**
Probe: `p3-writes-at-depth-and-held-types.ts` (cases `3c-8`, `3c-9`).

- **Cause:** `machineEachSubstitute.ts:165` allows a write to a keyed list below the row's top only when `Node.$is('Rows')(entry)`. `Transition.insert` produces `Node.If` (around `arr.append`), and `Transition.append` / `Transition.move` produce `Node.Call`, so all three are rejected at definition time with an error message that says `"write it with Transition.patch, insert or remove, or place its rows with Machine.each"`.
- **Exact input (`3c-8`):** `Row = { id, box: { note, parts: Arr.keyed(Part, each => each.pid) } }`, child uses `Transition.insert(state.box.parts, { pid: input.pid, q: input.q })`.
  - Child: succeeds, inserting into `box.parts` as `Keyed`.
  - Placed: throws at definition time claiming it sets the keyed list as a plain list.
- **Fix:** Either recognise `Way.insert` / `Way.append` / `Way.move` in `substitute` (since `arr.append` and `arr.move` preserve a `HeldList` when evaluated on one) or apply `holdsOf` to patched fields (H4), which eliminates the need for the `substitute` ban altogether.

**M4. A `Transition.opaque` child (with `nested = false`) receives the outer placed input `{ [key]: ..., ...childInput }` instead of its own input.**
Probe: `p5-edge-values-emits-duplicates-opaque.ts` (cases `5e-1`, `5e-2`).

- **Cause:** `stateToEach` (`machineEach.ts:142`) and `stepRow` (`machineEach.ts:314`) pass `input` straight through when `nested` is `false`. Any opaque child that inspects `Object.keys(input)` / `Object.entries(input)` or spreads `{ ...input }` observes the injected outer key field (`id`) that the child's input Schema did not declare.
- **Exact input & both answers (`5e-1`, `5e-2`):** child `Transition.opaque` with `input: Schema.Struct({ v: Schema.Int })`, `run: (s, i) => ({ ...s, keysSeen: Object.keys(i).sort().join(',') })`, input `{ id: 'a', v: 1 }`.
  - Child: `keysSeen: "v"`.
  - Placed: `keysSeen: "id,v"`.
- **Fix:** When `nested = false` and the child's input struct does not declare `key`, strip `key` before passing `input` to `Opaque` children (in `stateToEach` and `stepRow`).

**M5. Under a union where two variants share a field name (`meta`) with different sub-structs, writing `step.meta.x` on the other variant silently drops the write.**
Probe: `p3-writes-at-depth-and-held-types.ts` (case `3g-2`).

- **Cause:** `variantChecks` (`variantWrite.ts:169`) stops when `types.size > 1` (both variants declare `meta` with different struct ASTs), emitting `checks: []`. Then `substitute`'s `build(member)` iterates only `member.propertySignatures` (`y`) and ignores keys in `below` (`x`) that `member` does not declare.
- **Exact input & both answers (`3g-2`):** `StepDiff = Union([TaggedStruct('A', { meta: { x } }), TaggedStruct('B', { meta: { y } })])`, child writes `['step', 'meta', 'x'] := 9` on `{ id: 'a', step: { _tag: 'B', meta: { y: 2 } } }`.
  - Child: writes `{ y: 2, x: 9 }`.
  - Placed: silently drops `x`, leaving `{ y: 2 }`.
- **Fix:** In `substitute`'s `record()`, `declares(member)` should recursively check nested `below` trees against `member`'s property types (and add a variant condition / refuse at definition time where `variantChecks` stopped early).

---

### Low

**L1. Writing a field below the row's top normalizes an untouched sibling field holding `-0` to `0`.**
Probe: `p3-writes-at-depth-and-held-types.ts` (case `3e-2`).

- **Cause:** `record()` re-reads untouched sibling fields through `Node.Path`, whose `readSegments` calls `normalizeRead(-0) -> 0`.
- **Exact input & both answers:** `{ id: 'a', meta: { note: 'old', x: -0 } }`, write `state.meta.note := 'new'`. Child keeps `Object.is(meta.x, -0) === true`; placed writes `meta.x: 0`.
- **Fix:** Cosmetic if `rec.make` stays the lowering (since MetaKit reads `-0` as `0` everywhere); disappears automatically if a record-patch operator preserves untouched properties directly.

**L2. NUL and `NaN` keys refuse with `GuardRefused(unportable / non-finite)` on a non-empty list, but `Guard(answer=false)` on an empty list.**
Probes: `p4-nested-each-and-inputs.ts` (case `4e`), `p5-edge-values-emits-duplicates-opaque.ts` (case `5b-2`).

- **Cause:** `anyFold` over `[]` returns `false` without evaluating `eq.is(each.id, input.id)`, so the NUL / `NaN` screen on `eq.is` never runs when the list is empty.
- **Fix:** Acceptable under `anyFold`'s empty-list rule if documented; if NUL / `NaN` keys should always refuse `unportable` / `non-finite`, screen `input[key]` in the key check (or `Text.wellFormed` / `Schema.Finite`).

**L3. Placing a list keyed by a structured `Key.by` selector fails with a misleading error leaking the internal JSON key ID.**
Probe: `p4-nested-each-and-inputs.ts` (case `4h`).

- **Exact input:** `Arr.keyed(CompRow, Key.by(each => [each.a, each.b]))` handed to `Machine.each`.
- **Answer:** throws `[metakit] Machine.each: the child's state has no field "{"tuple":["a","b"]}", the key "rows" declares; place a machine whose state is the list's row.`
- **Fix:** Check `keyDeclarationOfNode(list.node)?.structured !== undefined` in `eachAt` and throw a dedicated message stating that `Machine.each` requires a single-field scalar key (or add structured-key support to `Machine.each`).

---

## What agrees

Across all targeted cases outside the findings above and across **36,000 generated / random-walk steps**:

- **Top-level field writes on rows** (scalars, `Option`, `NullOr`, `optionalKey` copied or set, `Keyed` replaced when already held, `Rec.make` on a variant union, simultaneous swap writes): 100% agreement with the child step on state, `Schema.is(Outer)`, no-op identity, emitted records, and `Machine.stepObserved` + `Machine.applyObserved` (`p6`, `p7` Part 1: 12,000 single-level random-walk steps — 7,100 succeeded, 3,932 refused — 0 value/refusal/emit/replay diffs; only M1's 51 nested no-op identity hits).
- **2-level and 3-level nested `Machine.each` with identical key name (`id -> id` and `id -> id -> id`)**: 100% agreement across `p4` (`4a`), `p6` (`6a-3`), and `p7` Part 2 (8,000 nested `id -> id` random-walk steps — 908 succeeded, 701 refused — 0 diffs on state, refusals, emits, no-op identity, `stepObserved`, and `applyObserved`).
- **`Machine.each` placed inside a `Machine.states` parent** (`Machine.make({ states: Machine.states({ Open: { lines: Machine.each(...) }, Closed: ... }) })`): 100% agreement across `p2` (`2f-1`, `2f-2`, `2f-3`) and `p7` Part 3 (4,000 random-walk steps switching states and stepping placed arms — 0 diffs, valid `Keyed` on reopen, `Guard(false)` when parent is in `Closed`, exact `applyObserved` replay).
- **`Machine.states` child lifted into a row field (`row.sub`) without nested `Keyed`/`Sets`** (`p2` `2e-1`, `2e-2`): agrees on phase transitions and wrong-phase refusal.
- **Guards, Kleene logic, `If`, `Match`, and child folds**: `Bool.and(false, refusal)`, `Bool.or(true, refusal)`, `Bool.not(refusal)`, `Match` unmatched & NUL refusals, `Arr.sum/min/max/count/every/any` over empty lists, lists with `null`s, `null` lists, `NaN`, `-0`, and safe-integer overflow, plus shared DAG nodes and opaque guards/emits (`p1` `1j-1m`, `1q-1r`; `p5` `5d`; `p6` `6a-1..3`, `6d`).
- **Key types & edge keys**: `Schema.Number` (`0`, `-0`, `±MAX_SAFE_INTEGER`, `1.5`, `±Infinity`), `Schema.Boolean` (`true`, `false`), prototype-named keys (`constructor`, `__proto__`, `toString`, `hasOwnProperty`, `valueOf`, `''`), lone surrogates (`\uD800` / `\uDC00` matching `\uFFFD`), `Schema.optionalKey(Schema.String)` as key field, key renames (fresh key, colliding key -> `Evaluation(duplicate-key)`, NUL key -> `Evaluation(unportable)`), missing rows (`Guard(false)`), and invalid input/supplied checked before guard (`p3` `3h-1..3`; `p4` `4e-4g`, `4i`; `p5` `5b`, `5c`, `5f`; `p6` `6c`, `6e`, `6f`).
- **Foreign operations & static readers**: foreign op present/missing (`GuardRefused(unsupported)`), `Expr.judge` (`True`/`False`/`Unknown`), and `Footprint.of` on nested same-key placed arms (`p5` `5f`, `5g`).

---

## Why the existing tests missed these

- `each-conformance.test.ts` collapses every failure to `{ refused: true }` (never checking `why._tag`, `why.answer`, or refusal reason/detail), uses no `Sets.of`, no `NullOr(Keyed)` or nested `Keyed`, no whole-state writes, no `Machine.states` children, no `optionalKey` below top, and no duplicate-key plain arrays.
- `each-agreement.test.ts` explicitly passes a fresh note on every step (`note: \`${n}\``) to avoid M1's no-op identity mismatch, and tests only `LineMachine` with top-level scalar writes and one nested string write.
- `each-substitution.test.ts` checks `Result.isSuccess` parity only (ignoring `Unwritable` vs `Guard` on `meta: null` and wrong variant) and tests no `Sets.of`, `Keyed`-inside-struct, or `target: []` writes.
- `each-nested-keys.test.ts` tests only 2-level direct `id -> id` nesting and a child input `id: Schema.String` with no checks, missing 3-level alternating keys (`id -> code -> id`), `each -> lift -> each`, mismatched types, and dropped field checks.

---

## Probes

All in `packages/metakit/.rreview-each/` (run from `packages/metakit` with `npx tsx .rreview-each/<file>`, full log in `.rreview-each/log.txt`):

| Probe file | Focus | Cases | Findings |
| --- | --- | ---: | --- |
| `h.ts` | Shared comparison harness (strict `Keyed`/`Set`/`Option`/`hasOwn`/`-0` diff, refusal comparison, `stepObserved`/`applyObserved`, logger) | — | — |
| `p1-unwritable-and-guards.ts` | Unwritable child writes, refusal precedence, `Bool`/`If`/`Match` refusals, null/non-bool guards, opaque vs non-opaque below top | 19 | H2, H9, M1 |
| `p2-whole-state-and-states-children.ts` | Whole-state writes (`target: []`), single- and multi-state `Machine.states` children, `Machine.each` inside `Machine.states` parent | 10 | H1, H2, M2 |
| `p3-writes-at-depth-and-held-types.ts` | `Sets.of`, `NullOr(Keyed)`, `Keyed` inside struct / `Machine.states` child, `insert`/`append` below top, `optionalKey` below top, no-op below top, `-0` sibling, union shared-field sub-structs, key rename | 25 | H1, H3, H4, H7, M1, M3, M5, L1 |
| `p4-nested-each-and-inputs.ts` | 3-level `id -> id -> id`, alternating `id -> code -> id`, `each -> lift -> each`, colliding child `input.id` types/checks, Number/Boolean/prototype/`optionalKey`/`Key.by` keys, `supplied` | 26 | H5, H6, L2, L3 |
| `p5-edge-values-emits-duplicates-opaque.ts` | Duplicate keys on plain arrays, missing rows, NUL/surrogate keys, zero-write & conditional emits, child folds, `Transition.opaque` input pollution, foreign ops, `Expr.judge` & `Footprint` | 25 | H8, M4, L2 |
| `p6-generated-fuzz.ts` | Opaque guards/emits (single & nested), `optionalKey(Option)`, nullable outer path, swap writes, surrogate `stepObserved` + 12,000-case randomized sweep | 12,011 | H7, M1 |
| `p7-deep-fuzz-and-nested.ts` | 12,000 single-level random-walk steps + 8,000 nested `id -> id` random-walk steps + 4,000 `Machine.states`-parent random-walk steps | 24,000 | M1 |
| **Total** | | **36,116** | **9 High, 5 Medium, 3 Low** |

Since this review found Highs, a fresh reader review is owed after the fixes (not a replay of these probes).
