# Soundness pass: the machine core, second (fresh, after fixes)

- **Date:** 2026-12-06
- **Reviewer:** Gemini 4 Neon
- **Commit:** `2312f9b06` (machine core unchanged since `761c3c682`)
- **Kind:** Soundness review (`docs/design/metakit/reviews.md`) — one question only: is there an input on which a claim the code makes is false? No design or style findings.
- **Probes:** written to `packages/metakit/.rsound-machine2/` (`p01-compile-holds.ts`, `p02-each-equivalence.ts`, `p03-observed-replay.ts`, `p03b-observed-deep.ts`, `p04-states-phases-onewriter.ts`, `p05-refusal-order-messages-privacy.ts`, `p06-fuzz-machine.ts`, `p07-fuzz-deep.ts`, `p08-compile-nested.ts`, `p09-edge-checks.ts`) and run individually via `npx tsx`.
- **Verdict:** **12 Highs** found across **7,839 cases** (7,600 seeded generated cases + 239 targeted probe scenarios).

---

## Highs

### H1. `Compile` lowered step drops `Option` wrapping on absent `optionalKey(Option(S))` fields

- **Claim:** Stepping a transition gives the same state through every path that steps it, including `Compile`'s lowered step (`Compile.source`) where it lowers.
- **Minimal counterexample (`p01 [1a]`, `[1f]`, `p08 [8b]`):**
  - `State = Schema.Struct({ note: Schema.optionalKey(Schema.Option(Schema.String)) })`, `Input = Schema.Struct({ val: Schema.NullOr(Schema.String) })`, `apply: ({ state, input }) => [Transition.set(state.note, input.val)]`.
  - Input: `state = {}`, `input = { val: 'hello' }`.
  - `Transition.step`: `{ note: Option.some('hello') }`.
  - `Compile.transition` (in-process): `{ ok: true, state: { note: { _tag: 'Some', value: 'hello' } } }`.
  - `Compile.source` (lowered JS): `{ ok: true, state: { note: 'hello' } }` — raw string instead of `{ _tag: 'Some', value: 'hello' }`.
  - Reproduces identically on `Transition.patch` over a keyed row `{ id: '1' }` with absent `note: Schema.optionalKey(Schema.Option(Schema.String))` (`p01 [1f]`), and on a union variant `{ _tag: 'A' }` declaring `shared: Schema.optionalKey(Schema.Option(Schema.String))` alongside variant `B`'s `shared: Schema.NullOr(Schema.String)` (`p08 [8b]`).
- **Cause:** `packages/metakit/src/compileScope.ts:181-210` (`optSetHelper`, emitted by `compileLower.ts:318-320` and `compileRows.ts:159-167`) checks `isOpt(h)` on the existing value `h` before wrapping `v` with `toOpt(v)`. When the optional key is absent (`h === undefined`), `isOpt(undefined)` is `false`, so `optSet` returns raw `v`.
- **Recommended fix:** When the target's Schema unconditionally declares an `Option` (including `optionalKey(Option)`), wrap non-null `v` as `{ _tag: 'Some', value: v }` even when `h === undefined` (leaving `v === null && h === undefined` as `null` so `put` keeps the key absent). Where a union mixes an `Option` field in one variant with a non-`Option` field in another (`ByVariant`), dispatch on the active variant tag instead of relying solely on `isOpt(h)`.

---

### H2. `Compile` lowered step drops nested `Option` holds inside written structs, keyed rows, and `Machine.states` child `start` states

- **Claim:** Stepping a transition gives the same state through `Transition.step` / `Machine.dispatch` and `Compile`'s lowered step where it lowers.
- **Minimal counterexamples (`p01 [1b]`, `[1c]`, `[1d]`, `[1g]`, `p08 [8a]`):**
  1. Struct written whole: `State = Schema.Struct({ box: Schema.Struct({ note: Schema.Option(Schema.String) }) })`, `Transition.set(state.box, input.box)` on `input = { box: { note: 'hi' } }`:
     - `Transition.step`: `{ box: { note: Option.some('hi') } }`.
     - `Compile.source`: `{ ok: true, state: { box: { note: 'hi' } } }`.
  2. Struct holding both `Arr.keyed` and `Option` written whole (`p01 [1c]`): `Compile.source` holds `items` as a `KeyedTable` but leaves `note` as raw `'hi'`.
  3. `Arr.keyed` whose row declares `note: Schema.Option(Schema.String)` written from plain array `[{ id: '1', note: 'hello' }, { id: '2', note: null }]` (`p01 [1d]`): `Compile.source` wraps the array in `KeyedTable` but leaves `row.note` as raw `'hello'` / `null`.
  4. `Machine.states` entering a state with a child whose `start` holds `Option` (or nested `Machine.states` + `Machine.each` whose start rows hold `Option`, `p01 [1g]`, `p08 [8a]`): `machineMakeStates.ts:235` encodes `childStart` via `plainHeld`, which strips `Option` wrappers; `Transition.step` restores them via `HoldPlan`, while `Compile.source` returns `{ _tag: 'Active', child: { note: 'initial' } }` (and `{ id: 'r1', note: null, qty: 1 }, { id: 'r2', note: 'init', qty: 2 }`).
- **Cause:** `packages/metakit/src/compileLower.ts:279-294` only reads `write.holds` and ignores `write.optionHold`, and `packages/metakit/src/writeHolds.ts:152-186` (`lowerablePlan`) skips every `Option` field inside `Fields`, `Variants`, and `Keyed.row` (filtering by `containsKeyedOrSet`).
- **Recommended fix:** Extend `@doeixd/metakit/lowered`'s `Plan` / `hold` (`loweredRows.ts:234-269`) to represent `Option` and `Keyed.row` and emit `hold` for both `write.holds` and `write.optionHold` (or refuse as `Unlowerable` in `compileLower.ts` whenever a write's `HoldPlan` contains nested `Option`s that `lowered.hold` cannot rebuild).

---

### H3. `Compile` lowered step skips rekeying when copying a `Keyed` list into a target keyed by a different field

- **Claim:** Stepping a transition gives the same state and refusal through `Transition.step` and `Compile`'s lowered step.
- **Minimal counterexample (`p01 [1e]`, `[1e-2]`):**
  - `Row = Schema.Struct({ id: Schema.String, sku: Schema.String })`, `State = Schema.Struct({ byId: Arr.keyed(Row, r => r.id), bySku: Arr.keyed(Row, r => r.sku) })`, `Transition.set(state.bySku, state.byId)`.
  - On `byId = Keyed('id', [{ id: '1', sku: 'S1' }, { id: '2', sku: 'S1' }])`, `bySku = Keyed('sku', [])`:
    - `Transition.step` and in-process `Compile.transition`: `Evaluation(duplicate-key)` on field `"sku"`.
    - `Compile.source`: `{ ok: true, state: { byId, bySku } }` with `bySku.keyField === 'id'`.
  - On distinct `sku`s (`[{ id: '1', sku: 'S1' }]`): `Transition.step` produces `bySku.keyField === 'sku'`, while `Compile.source` produces `bySku.keyField === 'id'`.
- **Cause:** `packages/metakit/src/compileNode.ts:83-97` (`keyedValued`) returns `true` for any `Arr.keyed` node without checking that its key field matches the target's `plan.field`, so `compileLower.ts:285` omits `hold`. Furthermore, `packages/metakit/src/loweredRows.ts:247` (`case 'Keyed': return Array.isArray(value) ? keyed(plan.field, value) : value`) does not rekey a `KeyedTable` whose `keyField !== plan.field`.
- **Recommended fix:** Only skip `hold` in `compileLower.ts:285` when the source's declared key (and structured descriptor) matches the target's; in `loweredRows.ts:247`, rekey any `KeyedTable` with `value.keyField !== plan.field` or `value.structured !== undefined` via `keyed(plan.field, value.toArray())`.

---

### H4. `Machine.each` reverses refusal order between `holdWrite` (`Evaluation`) and later `writeChecks` (`Unwritable`)

- **Claim:** Stepping a transition gives the same refusal (tag, place, reason) through `Transition.step` and `Machine.each`, and refusals follow the documented step order (`packages/metakit/docs/semantics.md` §6 step 5: writes checked and applied in listed order).
- **Minimal counterexample (`p02 [2c]`):**
  - `Row = Schema.Struct({ id: Schema.String, subItems: Arr.keyed(Schema.Struct({ k: Schema.String }), r => r.k), meta: Schema.NullOr(Schema.Struct({ count: Schema.Number })) })`.
  - Child transition has two writes:
    - Write 0: `Transition.set(state.subItems, [{ k: 'dup' }, { k: 'dup' }])` (fails `holdWrite` with `Evaluation(duplicate-key)`).
    - Write 1: `Transition.set(state.meta.count, 1)` (fails `writeAt` with `Unwritable` on `meta: null`).
  - On `row0 = { id: '1', subItems: Keyed('k', []), meta: null }`:
    - Direct `Transition.step` / `Machine.dispatch(child, ...)`: `Why.Evaluation({ refusal: duplicate-key })`.
    - `Machine.each` (both `Keyed` held list and plain array): `Why.Unwritable({ target: ['meta', 'count'], detail: 'is under "meta", which holds no value: write the whole value' })`.
- **Cause:** `packages/metakit/src/machineEachFold.ts:360-380` (`patchElement`) evaluates every entry of `plan.writeChecks` before invoking `writeRowFields` (which runs `holdWrite`), instead of checking each write in the child's declared write order.
- **Recommended fix:** Tag both `writeChecks` and row-field `holdWrite` steps with their original `transition.writes` index and execute them in ascending write-index order, matching `stepWith` (`transitionStep.ts:121-139`).

---

### H5. `Machine.each` corrupts `Transition.opaque` writes of `Option.none()` onto absent `optionalKey(Option)` and `undefined` onto `optional(S)`

- **Claim:** Stepping a transition gives the same state through `Transition.step` and a placement by `Machine.each`.
- **Minimal counterexamples (`p02 [2d]`, `[2e]`):**
  1. `Row = Schema.Struct({ id: Schema.String, note: Schema.optionalKey(Schema.Option(Schema.String)), sub: Schema.Struct({ n: Schema.Number }) })`, `row0 = { id: '1', sub: { n: 1 } }`, `Transition.opaque` returning `{ ...state, note: Option.none() }`:
     - Direct `Transition.step`: `{ id: '1', sub: { n: 1 }, note: Option.none() }` (`Object.hasOwn(row, 'note') === true`).
     - `Machine.each`: `{ id: '1', sub: { n: 1 } }` (`note` silently dropped).
  2. `Row = Schema.Struct({ id: Schema.String, opt: Schema.optional(Schema.String) })`, `row0 = { id: '1', opt: 'a' }`, `Transition.opaque` returning `{ ...state, opt: undefined }`:
     - Direct `Transition.step`: `{ id: '1', opt: undefined }` (`opt === undefined`).
     - `Machine.each`: `{ id: '1', opt: null }` (`opt === null`, invalid under `Schema.optional(Schema.String)`).
- **Cause:** `packages/metakit/src/machineEach.ts:309` (`steppedField`) calls `Path.readable(row[field])`, turning both `Option.none()` and `undefined` into `null`. Then `ops/folds.ts:241` / `machineEachFold.ts:245` skips `!owned && value === null` (dropping `Option.none()`) and stores `null` for `undefined`.
- **Recommended fix:** Return the raw stored value `row[field]` (not `Path.readable(row[field])`) from `steppedField` when `Object.hasOwn(row, field)`, and preserve `Option` and `undefined` directly in `writeRowFields` / `writeFields` for stepped opaque fields.

---

### H6. `Schema.Record` (`indexSignatures`) loses held values (`Keyed`, `Set`, `Option`) on whole-record writes in `Transition.step` and on all replays in `applyObserved` / `lowered/observed`

- **Claim:** Held values (`Keyed`, `Set`, `Option`) survive writes, and replaying observed writes (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) rebuilds the stepped state after JSON round trip and `ObservedWrite` decode.
- **Minimal counterexamples (`p03b [1]`, `p09 [9d]`):**
  - `State = Schema.Struct({ buckets: Schema.Record(Schema.String, Arr.keyed(Row, r => r.id)) })`, `s0 = { buckets: {} }`:
    1. Single-key write `state.buckets.a := [{ id: '1' }]`: `Transition.step` and `Machine.stepObserved` produce `{ buckets: { a: Keyed<id>([{ id: '1' }]) } }`, while `Machine.applyObserved(s0, rtWrites, { schema: State })` and `LoweredObserved.applyObserved(s0, rtWrites, { plan })` both produce `{ buckets: { a: [{ id: '1' }] } }` (plain array, `isHeldList === false`, `isTable === false`).
    2. Whole-record write `state.buckets := { a: [{ id: '1' }] }` (or `Schema.Record(String, Sets.of(String))` / `Schema.Record(String, Schema.Option(String))`): `Transition.step` itself leaves `buckets.a` as a plain array / raw string instead of `Keyed` / `Set` / `Option`.
- **Cause:** `packages/metakit/src/writeHoldsOf.ts:113-128` (`fieldsPlanOf`) and `packages/metakit/src/transitionObservePlan.ts:213-221` (`planFromAst` for `Objects`) only walk `propertySignatures` and ignore `indexSignatures` (even though `writeHoldsOf.ts:237` walks `indexSignatures` in `planForTarget`).
- **Recommended fix:** Add index-signature support (e.g., a `Record` node or optional `rest` plan on `Fields`) to both `HoldPlan` (`writeHolds.ts` / `writeHoldsOf.ts`) and `ObservedPlan` (`loweredObservedTable.ts` / `transitionObservePlan.ts`).

---

### H7. `observedPlanOf` returns `undefined` for non-tagged unions mixing `Arr.keyed` or `Sets.of` with a struct, so observed replay fails to rebuild held values

- **Claim:** Replaying observed writes (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) rebuilds exactly the stepped state, before and after a JSON round trip and `ObservedWrite` decode.
- **Minimal counterexamples (`p03 [3b]`, `[3c]`):**
  1. `State = Schema.Struct({ data: Schema.Union([Arr.keyed(Row, r => r.id), Schema.Struct({ error: Schema.String })]) })`, `s0 = { data: { error: 'init' } }`, `Transition.set(state.data, [{ id: '1', n: 10 }])`:
     - `stepObserved` state: `data` is `Keyed<id>` (`isHeldList === true`).
     - After JSON round trip + `ObservedWrite` decode: `Machine.applyObserved(s0, rtWrites, { schema: State })` returns plain array (`isHeldList === false`), and `LoweredObserved.applyObserved(s0, rtWrites, { plan })` returns plain array (`isTable === false`).
  2. `State = Schema.Struct({ data: Schema.Union([Sets.of(Schema.String), Schema.Struct({ error: Schema.String })]) })`, `s0 = { data: { error: 'init' } }`, `Transition.set(state.data, ['a', 'b'])`:
     - `stepObserved` state: `data` is `Set(['a', 'b'])` (`instanceof Set === true`).
     - Both `Machine.applyObserved` and `LoweredObserved.applyObserved` return plain `['a', 'b']` (`instanceof Set === false`), both before and after JSON round trip.
- **Cause:** `packages/metakit/src/transitionObservePlan.ts:189-194` returns `undefined` whenever a non-tagged union has more than one non-scalar member, unlike `writeHoldsOf.ts:188-217`, which constructs `HoldPlan.Union`.
- **Recommended fix:** Add a `Union` node to `ObservedPlan` (`loweredObservedTable.ts` and `transitionObservePlan.ts`) matching `HoldPlan.Union` in `writeHoldsOf.ts` so a union of at most one array-like held type (`Keyed` / `KeyedStructured` / `Set` / `Array`) with struct(s) / `Option` hydrates identically to `Transition.step`.

---

### H8. `Machine.stepObserved` diverges from `Transition.step` on `undefined` produced by `Transition.opaque`

- **Claim:** Stepping a transition gives the same state and refusal through `Transition.step` and `Machine.stepObserved`.
- **Minimal counterexamples (`p03 [3a]`, `[3a-2]`):**
  1. `State = Schema.Struct({ a: Schema.Number, opt: Schema.optional(Schema.String), sub: Schema.Struct({ opt: Schema.optional(Schema.String) }) })`, `s0 = { a: 1, opt: 'x', sub: { opt: 'y' } }`, `Transition.opaque` returning `{ ...state, opt: undefined, sub: { opt: undefined } }`:
     - `Transition.step`: succeeds with `{ a: 1, opt: undefined, sub: { opt: undefined } }` (`Object.hasOwn(state, 'opt') === true`, `Object.hasOwn(state.sub, 'opt') === true`).
     - `Machine.stepObserved`: succeeds with `{ a: 1, sub: {} }` (`opt` keys stripped).
  2. `State = Schema.Struct({ a: Schema.Number, req: Schema.String })`, `Transition.opaque` returning `{ ...state, req: undefined as never }`:
     - `Transition.step`: succeeds.
     - `Machine.stepObserved`: fails with `Why.Evaluation({ refusal: Refusal('unportable', 'stepObserved', 'required field "req" holds undefined, which cannot be observed') })`.
- **Cause:** `packages/metakit/src/transitionObserve.ts:220-240, 261-283` and `packages/metakit/src/transitionObserveReplay.ts:179-204` (`cleanObservedState`) strip optional `undefined` properties and refuse required `undefined` properties only inside `stepObserved`, not inside `stepWith`.
- **Recommended fix:** Enforce the same `undefined` normalization/refusal at the `Transition.opaque` boundary in `stepWith` so `Transition.step` and `Machine.stepObserved` always return identical states and refusals.

---

### H9. `Machine.stepObserved` emits `NaN` / `Infinity` in `ObservedWrite`, which silently turns into `null` across JSON round trip and `ObservedWrite` decode

- **Claim:** Replaying observed writes (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) rebuilds exactly the stepped state, before and after a JSON round trip and the `ObservedWrite` Schema's decode.
- **Minimal counterexample (`p03 [3k]`):**
  - `State = Schema.Struct({ n: Schema.Number })`, `Input = Schema.Struct({ x: Schema.Number })`, `Transition.set(state.n, input.x)`.
  - On `s0 = { n: 1 }`, `input = { x: NaN }` (or `{ x: Infinity }`):
    - `Machine.stepObserved` succeeds with `state = { n: NaN }` and `writes = [{ kind: 'path', path: ['n'], value: NaN }]`.
    - `JSON.parse(JSON.stringify(writes))` turns `value` into `null`; `Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))` accepts it; `Machine.applyObserved(s0, rtWrites, { schema: State })` produces `{ n: null }` instead of `{ n: NaN }`.
- **Cause:** `packages/metakit/src/transitionObservePrepare.ts:156` passes all numbers through unchanged without checking `Number.isFinite`, and `packages/metakit/src/transitionObserveSchema.ts:57-65` (`DefinedValue`) checks only `hasUndefined`, not non-finite numbers.
- **Recommended fix:** Refuse non-finite numbers (`NaN`, `Infinity`, `-Infinity`) in `prepareObserved` (as `unportable`, matching `undefined`) and in `DefinedValue`, or encode them explicitly if `ObservedWrite` is meant to round-trip non-finite IEEE-754 values.

---

### H10. `Machine.make` (`oneWriter`) falsely refuses `Transition.append` / `insert` on a `Machine.each` list when a new row's field uses `Expr.opaque`

- **Claim:** One writer per part (`Machine.make`) refuses every second writer and refuses nothing it should accept.
- **Minimal counterexample (`p04 [4e-4]`):**
  - `Parent` places `RowMachine` via `Machine.each(Path.from(ParentState).items, RowMachine)` and declares `AddRowWithOpaqueField` using `Transition.append(state.items, { id: input.id, label: Expr.opaque({ name: 'slug', reads: [input.raw] }, env => env.input.raw.trim()) })`.
  - `Machine.compose` throws `[metakit] Machine.make: transition "AddRowWithOpaqueField" writes "items", inside the child "items", which only that child's own transitions write`.
  - `Transition.append` / `Transition.insert` only adds a new row and never mutates any existing row (`p09 [9b]` confirms `append` and `insert` are accepted when the new row's fields contain no `Expr.opaque`).
- **Cause:** `packages/metakit/src/machineMake.ts:234-244` (`patchesRows`) recurses into all `args` of every `Call` (`args.some(patchesRows)`), including the new-row field expressions of `arr.append`, where `Opaque: () => true` fires a false positive.
- **Recommended fix:** In `patchesRows` (`machineMake.ts:240`), for `op.id === 'arr.append'` (and `arr.move`), only check `args[0]` (the source list) and do not treat `Opaque` inside the newly appended row's field expressions as mutating existing rows.

---

### H11. `Machine.make` (`oneWriter`) accepts second writers that overwrite a placed child whole, overwrite a `Machine.each` list wholesale, or re-attach a state-scoped child unscoped

- **Claim:** One writer per part (`Machine.make`) refuses every second writer.
- **Minimal counterexamples (`p04 [4e-2]`, `[4e-3]`, `[4e-5]`, `[4e-6]`, `[4e-9]`, `p09 [9b]`):**
  1. **Whole-child write at `place.at` (`target.length === place.at.length`):** A parent with `Machine.lift(Path.from(ParentState).child, Child)` defines `Transition.set(state.child, { count: 999 })` or `Transition.opaque({ writes: [state.child], run: s => ({ ...s, child: { count: 999 } }) })` — or lifts `Child` at root `[]` and defines `Transition.set(state, { count: 999 })`. `Machine.make` accepts all three, bypassing `Child`'s own transitions (even though `oneWriter` refuses opaque ancestor writes at `target.length < place.at.length` and sub-field writes at `target.length > place.at.length`).
  2. **Whole-list overwrite on `Machine.each`:** A parent with `Machine.each(Path.from(ParentState).items, RowMachine)` defines `Transition.set(state.items, input.items)` or `Transition.set(state.items, [{ id: '1', label: 'hacked' }])`. `Machine.make` accepts both, allowing a second writer to mutate every row's fields.
  3. **Unscoped re-attachment of a state-scoped child:** A `Machine.states` parent places `Child` at `['child']` only in state `Active` (`state: Some('Active')`); `Machine.attach(statesParent, 'Unscoped', Machine.lift(Path.make(['child']), Child))` places the same `Child` at `['child']` with `state: None`. `Machine.make` accepts it, letting `UnscopedInc` run in `Idle` and write `Idle.child`.
- **Cause:**
  1. `packages/metakit/src/machineMake.ts:200-210` uses strict `<` (`write.target.length < place.at.length`) for opaque ancestor checks and strict `>` (`write.target.length > place.at.length`) for child-interior checks, leaving `write.target.length === place.at.length` completely unguarded for non-`each` placements (including `Transition.opaque`).
  2. `packages/metakit/src/machineMake.ts:236-237` (`patchesRows`) returns `false` for `Lit` and `Path`, accepting wholesale list replacement on `Machine.each`.
  3. `packages/metakit/src/machineMake.ts:174, 195` skips conflict detection whenever `place.machine === mine.machine && sameAt(place.at, mine.at)` without comparing `place.state` and `mine.state`.
- **Recommended fix:**
  1. Refuse `write.target.length === place.at.length` on non-`each` placements (including `Transition.opaque` and root `[]` lifts) except for authorized child resets (entering an enclosing state or resetting to `child.start`).
  2. For `place.each`, allow only membership operations (`arr.append`, `arr.move`, `rows.keep`, and empty `Lit([])` if clearing is permitted) on `place.at`, refusing arbitrary `Lit` / `Path` replacements.
  3. Require `Option.equals(place.state, mine.state)` (via value equality) in `machineMake.ts:174, 195` before treating two placements of the same machine at the same path as the same writer.

---

### H12. `Transition.refusal` leaks state-refusal facts via `fields` on unlabeled `If(Bool.and(...))` guards

- **Claim:** `Transition.refusal` never carries a value or place from state, and by its contract (`guardExplain.ts:382-388`) an unlabeled guard clause that depends on state must not report input fields that reveal state.
- **Minimal counterexample (`p06` Fuzz 2 `gi=52, gi=81`; minimal repro in `p08 [8e]`):**
  - `State = Schema.Struct({ secret: Schema.Number })`, `Input = Schema.Struct({ x: Schema.Number, b: Schema.Boolean })`.
  - Unlabeled guard: `Expr.when(Bool.and(Ord.gt(input.x, 0), Ord.gt(state.secret, 0)), { then: true, else: Bool.not(input.b) })`.
  - On `input = { x: -1, b: true }`:
    - `state = { secret: 1 }` -> `{ outcome: 'refused', fields: [], labels: [] }`.
    - `state = { secret: NaN }` -> `{ outcome: 'refused', fields: [{ field: ['x'], reason: 'guard', label: Option.none() }], labels: [] }`.
  - Also reproduces with `state.secret` holding `'\u0000'` in `Eq.is(state.secret, input.s)` (`p06` Fuzz 2 `gi=52, gi=81`) or overflowing `Num.add`. The client learns whether the private state field refused without any author-declared label.
- **Cause:** In `packages/metakit/src/guardExplain.ts:236-242` (`If`), when `branch.cond` evaluates to a `Refusal` (neither `true` nor `false`), line 241 calls `each([branch.cond])` without tainting `dependsOnNonInput` even when `branch.cond` reads state and `branch.otherwise` is non-literal. Inside `branch.cond` (`Bool.and`), `inspectIndependentFailures` (`guardExplain.ts:217-233`) then leaves `branchNonInput = false` and emits `input.x` — whereas when `state.secret` does not refuse, `branch.cond` is `false`, `If` takes `branch.otherwise` with `dependsOnNonInput = true`, and `fields` is `[]`.
- **Recommended fix:** In `packages/metakit/src/guardExplain.ts:241`, propagate `dependsOnNonInput || hasNonInputRead(branch.cond, scope)` when recursing into a non-boolean (`null`, open, or `Refusal`) `If` condition, so an unlabeled `If` whose condition depends on state never surfaces input fields conditionally on whether the state clause refused.

---

## What held (and over how many cases)

Across **7,839 total cases** (7,600 seeded generated cases in `p06-fuzz-machine.ts` and `p07-fuzz-deep.ts`, plus 239 targeted probe scenarios in `p01`–`p05`, `p08`, `p09`):

1. **Stepping equivalence across core paths (`p06` Fuzz 1: 100 random transitions × 25 environments = 2,500 steps; `p07` Fuzz 4: 1,000 `ByVariant` union cases; `p07` Fuzz 6: 600 nested `Machine.states` + `Machine.each` steps):**
   - `Transition.step`, `Machine.dispatch`, `Machine.dispatchClient`, `Machine.update`, `Machine.intent().message`, `Machine.lift` (with and without outer state Schema, including shifted `ByVariant` holds and tag-write checks), `Machine.compose`, `Machine.attach`, and `Machine.states` children agreed 100% on next state, emitted records, and refusal tag/place/reason across all **4,100** cases (outside the `Compile`, `Machine.each`, `Schema.Record`, and `stepObserved`-on-`undefined` Highs above).
   - `Machine.each` agreed 100% with direct `Transition.step` across all **2,500** generated transitions in Fuzz 1 and **600** nested `Machine.states` + `Machine.each` steps in Fuzz 6, plus nested `Machine.each`-inside-`Machine.each` with colliding key names (`p02 [2h]`), union-field row writes (`p09 [9h]`), and duplicate-key refusals on plain arrays (`p02 [2g]`, `p08 [8c]`), outside H4 and H5.
2. **Observed write replay (`p06` Fuzz 1: 540 replays; `p07` Fuzz 4: 1,000 union cases; `p07` Fuzz 5: 1,000 structured `Key.by` + `Sets.of` + `Option` + `optionalKey` cases; `p07` Fuzz 6: 600 nested `Machine.states` + `Machine.each` steps; `p03`/`p03b`/`p04 [4a]`/`p09 [9g]`):**
   - Across **3,140+** generated and targeted replays — covering scalar `Keyed`, structured tuple/struct `Key.by` (including simultaneous multi-row key shifts `1→2, 2→3, 3→4`), `Sets.of`, `Option(Keyed)`, `Option(Sets.of)`, `optionalKey(Option)`, keyed-field deletes, numeric-discriminant unions, `ByVariant` shared fields, nested `Keyed` inside `Keyed`, arrays of structs holding `Keyed`+`Set`, user structs literally tagged `Some`/`None`, and lone-surrogate keys — both `Machine.applyObserved(..., { schema })` and `@doeixd/metakit/lowered/observed`'s `applyObserved(..., { plan })` rebuilt the exact stepped state before and after `JSON.stringify`/`JSON.parse` + `ObservedWrite` Schema decode, outside H6, H7, H8, and H9.
3. **Named states and `choose` (`p06` Fuzz 3: 30 `Machine.states` machines × 50 steps = 1,500 cases; `p04 [4b]`–`[4d]`; `p09 [9c]`):**
   - Wrong-state transitions were refused (`Guard`) and never applied in all **1,500** cases (both interpreter and `Compile.machine` lowered JS).
   - `choose` took the first `true` alternative, fell through on `false` and `null`, short-circuited past later refused conditions when an earlier condition was `true`, refused with `GuardRefused` on `NaN` / non-boolean (`42`) conditions, and skipped untaken branches' overflowing write expressions.
4. **Refusal order (`p05 [5a]`: 7 combinations × 8 paths = 56 checks; plus all refusal cases in Fuzz 1–6):**
   - `Input` > `Supplied` > `Guard` / `GuardRefused` > `Evaluation` (writes before emits) > `Unwritable` (variant checks, inside `Option`, missing parent) held consistently across `Transition.step`, `Machine.dispatch`, `Machine.dispatchClient`, `Machine.stepObserved`, `Machine.lift`, `Machine.each`, and `Compile` (both in-process and lowered JS), outside H4 (`Machine.each` write-order reversal between `holdWrite` and later `writeChecks`).
5. **`Machine.messages` and `Machine.answers` (`p05 [5b]`–`[5c]`, `p06` Fuzz 3, `p09 [9a]`):**
   - Decoded only client arms (and `Machine.answers` only answer arms), including 0-client-arm and 0-answer-arm machines, transformed inputs (`NumberFromString`), and answer arms preserved through `Machine.states`, `Machine.lift`, `Machine.compose`, `Machine.attach`, and 1-state `Machine.each`.
   - Always refused `supplied` on the wire (object value, `undefined`, `null`, and prototype-inherited `supplied`), and `Machine.dispatchClient` always refused answer arms (`UnknownMessage`) and `supplied` (`Supplied`).
6. **`Transition.refusal` direct state-value / state-place redaction (`p05 [5d]`: 78 checks; `p06` Fuzz 2: 2,000 generated guard checks):**
   - In **2,078** checks across random guards (including `Opaque`, `Rows`, `Match`, `If`, `Bool`, non-boolean guards returning a secret state string), zero state field names and zero state values ever appeared in `Transition.refusal`'s output. Only the unlabeled `If(Bool.and(...))` state-refusal oracle leak (H12) broke invariance.
