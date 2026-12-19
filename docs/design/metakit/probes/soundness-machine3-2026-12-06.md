# Soundness pass: the machine core, third (fresh, after fixes)

- **Date:** 2026-12-06
- **Commit:** `b93dec13f`
- **Reviewer:** Gemini 4 Neon
- **Kind:** soundness review (`docs/design/metakit/reviews.md`)
- **Probes:** `packages/metakit/.rsound-machine3/` (`probe-1-stepping-paths.ts`, `probe-1b-deep.ts`, `probe-2-observed-replay.ts`, `probe-3-states-phases-choose.ts`, `probe-4-one-writer.ts`, `probe-5-refusal-order.ts`, `probe-6-messages-and-refusal.ts`, `probe-7-fuzz-machine.ts`, `probe-8-adversarial-fuzz.ts`, `probe-9-verify-new.ts`, `probe-10-verify-h13.ts`)
- **Cases run:** 8,478 total (8,400 seeded generated cases + 78 targeted probes)
- **Result:** **15 Highs**

---

## Highs

### H1. `Transition.step` throws uncaught `Refusal` on duplicate key inside a `Keyed` list, and `removeAt` crashes on `Absent` deletion inside a `Keyed` list

- **Claim:** Stepping a transition returns `Result.fail(Refused)` for every refusal (never throws an uncaught `Node.Refusal`) and preserves held lists across writes and key deletions (`semantics.md §6`).
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ items: Rows })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({ newId: Schema.String }),
    apply: ({ input }) => [
      Transition.set(Path.make(['state', 'items', '0', 'id']) as any, input.newId),
    ],
  })
  const s0 = { items: Keyed.make(Rows, [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]) }
  Transition.step(t, s0, { newId: 'b' })
  // Throws uncaught Refusal: keyed: two rows would hold the key "b" on field "id"
  // instead of returning Result.fail(Refused(Why.Evaluation)).
  ```
  Similarly, writing `Absent` to `['items', '0', 'note']` on a `Keyed` list throws `TypeError: Cannot destructure 'record' as it is undefined` inside `removeAt` (because `removeAt` reads `record['0']` on a `HeldList` instead of `current.at(0)` / `current.setAt(0, ...)`).
- **Cause:** `packages/metakit/src/pathStore.ts:128` (`storeAt` throws `next` when `current.setAt(...)` returns a `Refusal`), while `packages/metakit/src/transitionStep.ts:254` (`writeAt`) calls `setAt(target, state, value)` without catching `Node.Refusal`. In `packages/metakit/src/transitionStep.ts:258-272`, `removeAt` handles `Array.isArray(current)` and plain objects but has no `isHeldList(current)` branch.
- **Recommended fix:** Catch `Node.isRefusal(err)` in `writeAt` (`transitionStep.ts:254`) and return `Result.fail(new Refused({ why: Why.Evaluation({ refusal: err }) }))`. Add an `isHeldList(current)` branch in `removeAt` (`transitionStep.ts:258-272`) using `current.at(Number(key))` and `current.setAt(Number(key), child)` (converting any returned `Refusal` to `Why.Evaluation`).

---

### H2. `Machine.each` (`eachPatchFold`) drops `Option`-only `HoldPlan`s when `needsEachPatch` is true and no outer `stateSchema` re-hydrates the list

- **Claim:** Stepping a transition placed by `Machine.each` produces the same state and held values (`Option`, `optionalKey(Option)`, nested `Option`) as stepping the child transition directly.
- **Minimal counterexample:**
  ```ts
  const Box = Schema.Struct({ opt: Schema.Option(Schema.String) })
  const Row = Schema.Struct({
    id: Schema.String,
    sub: Schema.NullOr(Schema.Struct({ x: Schema.Number })),
    note: Schema.optionalKey(Schema.Option(Schema.String)),
    box: Box,
  })
  const child = Machine.make({
    state: Row,
    transitions: {
      Update: Transition.make({
        state: Row,
        input: Schema.Struct({ s: Schema.String }),
        apply: ({ state, input }) => [
          Transition.set(state.sub.x as any, 42), // forces needsEachPatch = true
          Transition.set(state.note, input.s),
          Transition.set(state.box, Expr.lit({ opt: 'hello' }) as any),
        ],
      }),
    },
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const lifted = Machine.each(Path.make(['rows'], Option.some(Rows.ast)) as any, child)
  const row0 = { id: '1', sub: { x: 0 }, box: { opt: Option.none() } }
  // Direct Transition.step:   row.note = Option.some('hello'), row.box.opt = Option.some('hello')
  // Machine.each lifted step: row.note = 'hello' (not Option), row.box.opt = 'hello' (not Option)
  ```
- **Cause:** `packages/metakit/src/machineEachFold.ts:53-65` (`fieldHoldsOf`) and `packages/metakit/src/machineEachSubstitute.ts:340-343` filter `compileHoldPlan(rowAst, [field])` with `compiled.value.hasKeyedOrSet`, discarding every `Option`-only `HoldPlan` (`optionalKey(Option)`, structs/arrays/unions holding `Option`). Unlike `patchFold` (`ops/folds.ts:255`), `eachPatchFold`'s `writeRowFields` (`machineEachFold.ts:278-280`) then receives `undefined` for `fieldHolds.get(field)`.
- **Recommended fix:** Retain every `Option.isSome(compiled)` in `fieldHoldsOf` (`machineEachFold.ts:60`) so `eachPatchFold` executes the full row `HoldPlan` on every written field, matching `Transition.step` and `patchFold`.

---

### H3. In-process `Compile.transition` disagrees with `Transition.step` and `Compile.source` on a tagged union whose variants share a non-discriminant literal field

- **Claim:** Stepping a transition via `Compile.transition` gives the same state and refusal as `Transition.step` and `Compile.source`.
- **Minimal counterexample:**
  ```ts
  const VarA = Schema.Struct({ ver: Schema.Literal(1), kind: Schema.Literal('a'), note: Schema.String })
  const VarB = Schema.Struct({ ver: Schema.Literal(1), kind: Schema.Literal('b'), note: Schema.Option(Schema.String) })
  const State = Schema.Struct({ u: Schema.Union([VarA, VarB]) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) => Eq.is(state.u.note, 'hi'),
    apply: ({ state }) => [Transition.set(state.u.note as any, 'bye')],
  })
  const s0Held = { u: { ver: 1 as const, kind: 'b' as const, note: { _tag: 'Some' as const, value: 'hi' } } }
  // Transition.step:      Success({ u: { ver: 1, kind: 'b', note: Option.some('bye') } })
  // Compile.source(t):    { ok: true, state: { u: { ver: 1, kind: 'b', note: { _tag: 'Some', value: 'bye' } } } }
  // Compile.transition(t): { ok: false, why: { _tag: 'Guard', answer: false } }
  ```
- **Cause:** `packages/metakit/src/compileHeld.ts:217-227` (`toInterpretedByAst`) matches a union struct member with `member.propertySignatures.some(...)` over any required literal property. Because `VarA` appears first and shares `ver: 1`, `VarA` matches even when `kind === 'b'`, leaving `VarB.note` unconverted as a plain `{ _tag: 'Some', value: 'hi' }` object instead of `Option.some('hi')`.
- **Recommended fix:** Match union struct members by checking that *every* required literal property of the member matches (using `.every` over required literal properties, requiring at least one, or resolving the union's unique discriminant via `taggedUnion` / `discriminantOf`).

---

### H4. `Compile.source` skips `Lowered.hold` on `alreadyHeldKeyed` writes (`Transition.patch`, `Transition.append`, `Transition.remove`, `Machine.each`), returning a plain `Array` and accepting duplicate keys on plain-array inputs

- **Claim:** `Compile`'s lowered step agrees with `Transition.step` (and in-process `Compile.transition`) on held `KeyedTable` output and `duplicate-key` refusals.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows })
  const tPatch = Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [
      Transition.patch(state.rows, input.id, r => ({ n: Num.add(r.n, 1) })),
    ],
  })
  const dupPlain = { rows: [{ id: 'a', n: 1 }, { id: 'a', n: 2 }] }
  // Transition.step & in-process Compile.transition: Refused(Evaluation: duplicate-key)
  // Compile.source(tPatch): { ok: true, state: { rows: [{ id: 'a', n: 2 }, { id: 'a', n: 3 }] } }
  ```
  The same failure occurs for `Transition.append(state.rows, { id: 'a', n: 1 })` on `{ rows: [{ id: 'a', n: 1 }] }` (`Compile.source` returns `{ ok: true, state: { rows: [{ id: 'a', n: 1 }, { id: 'a', n: 1 }] } }`), and for `Transition.patch` / `Machine.each` on a unique plain array (`Transition.step` and in-process `Compile.transition` return `Keyed` / `KeyedTable`, whereas `Compile.source` returns a plain `Array`).
- **Cause:** `packages/metakit/src/compileLower.ts:255-262` statically sets `alreadyHeldKeyed = true` and omits `Lowered.hold(...)`, assuming the runtime list is already a `KeyedTable`. At runtime, `Lowered.rekeyed` (`loweredRows.ts:227`) and `Lowered.appendKeyed` (`loweredRows.ts:214`) pass plain arrays through without keying or checking for duplicate keys.
- **Recommended fix:** Always emit `Lowered.hold(...)` for `HoldPlan.Keyed` writes in `compileLower.ts:254-270` (`holdAt` in `loweredRows.ts:370-372` already returns `value` in O(1) when `value` is already a matching `KeyedTable` with `plan.row === undefined`).

---

### H5. `Compile.source` skips holding row-level `Option` / nested held forms on `Transition.setAt` (`arr.with`) over a structured keyed list

- **Claim:** `Compile`'s lowered step agrees with `Transition.step` and preserves held values inside rows written by `Transition.setAt`.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ a: Schema.Int, b: Schema.Boolean, note: Schema.Option(Schema.String) })
  const Rows = Arr.keyed(Row, Key.by(r => [r.a, r.b] as const))
  const State = Schema.Struct({ rows: Rows })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({ note: Schema.String }),
    apply: ({ state }) => [
      Transition.setAt(state.rows, 0, Expr.lit({ a: 1, b: true, note: 'new' }) as any),
    ],
  })
  // Transition.step:       rows[0].note = Option.some('new')
  // Compile.transition(t): rows[0].note = { _tag: 'Some', value: 'new' }
  // Compile.source(t):     rows[0].note = 'new' (unwrapped string!)
  ```
- **Cause:** `packages/metakit/src/compileNode.ts:455-462` lowers `arr.with` directly to `ks_setAt(list, id, selector, third)` without applying the row's `HoldPlan` to `third`, and `packages/metakit/src/compileNode.ts:128` (`sameStateList`) combined with `packages/metakit/src/compileLower.ts:261` (`alreadyHeldKeyed`) skips outer `Lowered.hold(...)` on the write.
- **Recommended fix:** When lowering `arr.with` in `compileNode.ts:455-462`, apply `Lowered.hold` with the row's `printableHoldPlan` to `third` (matching `arr.append` at `compileNode.ts:423-433`), and remove `arr.with` from `sameStateList` unless its replacement row is already held.

---

### H6. `Transition.replace`, `Machine.states`, and `Machine.phases` write `{ field: null }` into a `Schema.optionalKey` field when given a `null`-evaluating expression

- **Claim:** Writing `null` to a `Schema.optionalKey(S)` field leaves the key out (never stores `null`, `semantics.md §1`), and `Machine.states` / `Transition.replace` transitions preserve the state Schema.
- **Minimal counterexample:**
  ```ts
  const Input = Schema.Struct({ note: Schema.optionalKey(Schema.String) })
  const m = Machine.make({
    states: Machine.states({
      A: { n: Schema.Number },
      B: { note: Schema.optionalKey(Schema.String) },
    }),
    transitions: ({ state, on }) => ({
      Go: on(Input).from(state.A).to(state.B, ({ input }) => input),
    }),
  })
  const r = Machine.dispatch(m, { _tag: 'A', n: 1 }, { _tag: 'Go', input: {} })
  // r.success.state = { _tag: 'B', note: null }
  // Object.hasOwn(r.success.state, 'note') === true
  // Schema.is(m.stateSchema)(r.success.state) === false!
  ```
  The same failure occurs for `Transition.replace(state.phase, StateB, { note: input.note })` and in `Compile.machine(m)`.
- **Cause:** `packages/metakit/src/transitionReplace.ts:97` builds `[name, Option.isSome(Path.optionInner(property.type))]` without `omitNull` (unlike `Rec.make`'s `fieldSpec` in `ops/recSchema.ts`), so `rec.make` stores `note: null` when the expression evaluates to `null`.
- **Recommended fix:** Use `fieldSpec(name, property.type)` in `transitionReplace.ts:97` so `optionalKey` fields that do not admit `null` set `omitNull = true` (omitting the key when the value evaluates to `null`), and add `omitNull` support to `Compile`'s `rec.make` lowering (`compileNode.ts:151,360-370`, `loweredOps.ts`).

---

### H7. `Transition.step` drops `Sets.of` and `Schema.Option` holds in an untagged union of structs when members declare structurally identical Schemas inline

- **Claim:** Held values (`Sets.of`, `Option`, `Arr.keyed`) survive writes under a union.
- **Minimal counterexample:**
  ```ts
  const A = Schema.Struct({ a: Schema.Number, tags: Sets.of(Schema.String), note: Schema.Option(Schema.String) })
  const B = Schema.Struct({ b: Schema.String, tags: Sets.of(Schema.String), note: Schema.Option(Schema.String) })
  const State = Schema.Struct({ u: Schema.Union([A, B]) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.u, Expr.lit({ a: 1, tags: ['x'], note: 'hi' }) as any)],
  })
  const r = Result.getOrThrow(Transition.step(t, { u: { b: 'init', tags: new Set(), note: Option.none() } }, {}))
  // r.state.u = { a: 1, tags: ['x'], note: 'hi' }
  // tags instanceof Set === false, Option.isOption(note) === false!
  ```
- **Cause:** `packages/metakit/src/writeHoldsOf.ts:291-308` collects declaring members' property ASTs into `new Set<SchemaAST.AST>()` and skips any field where `types.size !== 1`. Because inline `Sets.of(Schema.String)` and `Schema.Option(Schema.String)` calls allocate distinct `SchemaAST.AST` instances, `types.size` is `2` and the hold plan is dropped.
- **Recommended fix:** In `writeHoldsOf.ts:291-311`, compute `planAt(prop.type, nextAncestors)` per declaring struct and compare canonical descriptors (`JSON.stringify(describeHoldPlan(plan))`), retaining the field plan whenever all declaring structs yield an equivalent `HoldPlan` (and none declares a conflicting non-held type).

---

### H8. Observed-write replay (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) corrupts plain user records `{ _id: 'Option', _tag: 'None' | 'Some' }` into `Option` values

- **Claim:** Replaying observed writes (`Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) rebuilds exactly the stepped state, before and after JSON round-trip and `ObservedWrite` Schema decode.
- **Minimal counterexample:**
  ```ts
  const Doc = Schema.Struct({ _id: Schema.String, _tag: Schema.String })
  const State = Schema.Struct({ doc: Doc })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.doc, { _id: 'Option', _tag: 'None' })],
  })
  const s0 = { doc: { _id: 'other', _tag: 'Init' } }
  const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
  // obs.state.doc:                         { _id: 'Option', _tag: 'None' } (plain object)
  // Machine.applyObserved(s0, obs.writes): Option.none() (Option.isOption === true!)
  // LoweredObserved.applyObserved(...):    { _tag: 'None' } (_id stripped!)
  // Fails identically both BEFORE and AFTER JSON round-trip.
  ```
- **Cause:** `packages/metakit/src/transitionObservePrepare.ts:97` only escapes records whose `_id` matches `isWireSentinelId` (`loweredObservedTable.ts:94-95`: `'metakit/Undefined' | 'metakit/NonFinite' | 'metakit/Escape'`), omitting plain records with `_id === 'Option'`. Meanwhile `reviveOptions` (`transitionObserveSchema.ts:251-252`) and `normalizeOptions` (`loweredObservedTable.ts:394-398`) unconditionally convert any `{ _id: 'Option', _tag: 'None' | 'Some' }` into an `Option`.
- **Recommended fix:** In `prepareObserved` (`transitionObservePrepare.ts:97`), also wrap plain user records matching `isJsonEffectNone` or `isJsonEffectSome` in `{ _id: WIRE_ESCAPE_ID, value: encoded }` (live `Option.isOption` values return earlier at line 52 and are unaffected).

---

### H9. `@doeixd/metakit/lowered/observed` throws when replaying `keyed-field` / `keyed-remove` / `keyed-insert` on a plain array whose key field is `Schema.Option(...)`

- **Claim:** `@doeixd/metakit/lowered/observed`'s `applyObserved` agrees with `Machine.applyObserved` and rebuilds the stepped state.
- **Minimal counterexample:**
  ```ts
  const Row = Schema.Struct({ id: Schema.Option(Schema.String), count: Schema.Number })
  const State = Schema.Struct({ rows: Schema.Array(Row) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.rows, 'a', r => ({ count: Num.add(r.count, 1) }))],
  })
  const s0Interp = { rows: [{ id: Option.some('a'), count: 1 }] }
  const s0Plain = { rows: [{ id: { _tag: 'Some', value: 'a' }, count: 1 }] }
  const obs = Result.getOrThrow(Machine.stepObserved(t, s0Interp, {}))
  // Machine.applyObserved succeeds;
  // LoweredObserved.applyObserved(s0Plain, obs.writes) THROWS:
  // Error: [metakit] applyObserved: no row of rows at id = a
  ```
- **Cause:** `packages/metakit/src/loweredObserved.ts:252,307,318` read `scalarLookupKey(readOwn(row, field))` without unwrapping plain or live `Option` values via `unwrapSome` (unlike `transitionObserve.ts:275`, which uses `readMember` -> `Path.readable`, and `loweredObservedTable.ts:270`, which unwraps `Option` in `writtenScalarKey`).
- **Recommended fix:** Unwrap `Option` before calling `scalarLookupKey` at `loweredObserved.ts:252,307,318` using a helper matching `writtenScalarKey` (`unwrapSome(raw)` / `isOptionShape(raw)`).

---

### H10. `observedPlanOf` drops held forms (`Keyed`, `Set`, `Option`) in untagged struct unions and in non-string tagged unions with multiple literal discriminants

- **Claim:** Replaying observed writes with `{ schema }` / `{ plan }` rebuilds `Keyed`, `Set`, and `Option` values identically to `Transition.step` after a JSON round-trip.
- **Minimal counterexamples:**
  1. Untagged struct union:
     ```ts
     const Items = Arr.keyed(Schema.Struct({ id: Schema.String, n: Schema.Number }), r => r.id)
     const A = Schema.Struct({ a: Schema.Number, items: Items })
     const B = Schema.Struct({ b: Schema.String, items: Items })
     const State = Schema.Struct({ u: Schema.NullOr(Schema.Union([A, B])) })
     // Stepping from { u: null } to { u: { a: 1, items: [{ id: 'x', n: 10 }] } }:
     // Transition.step holds items as Keyed; observedPlanOf(State) returns undefined,
     // so applyObserved({ schema: State }) and LoweredObserved({ plan }) leave items as a plain Array.
     ```
  2. Non-string union with two literal discriminants:
     ```ts
     const V1 = Schema.Struct({ kind: Schema.Literal(1), active: Schema.Literal(true), items: Items })
     const V2 = Schema.Struct({ kind: Schema.Literal(2), active: Schema.Literal(false), label: Schema.String })
     const State = Schema.Struct({ u: Schema.Union([V1, V2]) })
     // Transition.step holds items as Keyed; observedPlanOf(State) returns undefined,
     // leaving items as a plain Array in both Machine.applyObserved and LoweredObserved.
     ```
- **Cause:** `packages/metakit/src/transitionObservePlan.ts:126` (`nonStringDiscriminant`) returns `undefined` whenever `matches.length !== 1` (whereas `writeHoldsOf.ts:75-83` picks the first discriminant), and `packages/metakit/src/transitionObservePlan.ts:214-237` omits the untagged-struct-union fallback that `writeHoldsOf.ts:290-312` implements.
- **Recommended fix:** Return `matches[0]` in `nonStringDiscriminant` (`transitionObservePlan.ts:126`), and add the untagged-struct-union fallback in `planFromAst` (`transitionObservePlan.ts:227-237`), comparing derived child `ObservedPlan`s structurally across declaring structs.

---

### H11. `observedPlanOf` emits a bare `Keyed` plan for `Schema.Union([Arr.keyed(...), Schema.Array(Schema.Number)])`, causing `applyObserved` and `LoweredObserved` to throw on valid plain-array values

- **Claim:** Replaying observed writes with `{ schema }` / `{ plan }` rebuilds every Schema-valid stepped state without throwing.
- **Minimal counterexample:**
  ```ts
  const Items = Arr.keyed(Schema.Struct({ id: Schema.String }), r => r.id)
  const State = Schema.Struct({ data: Schema.Union([Items, Schema.Array(Schema.Number)]) })
  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.data, [1, 2, 3] as any)],
  })
  const s0 = { data: [0] }
  const obs = Result.getOrThrow(Machine.stepObserved(t, s0, {}))
  // obs.state = { data: [1, 2, 3] }
  // observedPlanOf(State) = { _tag: 'Fields', fields: [['data', { _tag: 'Keyed', field: 'id' }]] }
  // Machine.applyObserved(s0, obs.writes, { schema: State }) THROWS: Refusal('ill-typed', 'keyed', 'expected a record, got number')
  // LoweredObserved.applyObserved(s0, obs.writes, { plan }) THROWS: Refusal('ill-typed', 'keyed', 'expected a record, got number')
  ```
- **Cause:** `packages/metakit/src/transitionObservePlan.ts:190,203-210` only pushes arrays whose element has a non-`undefined` plan into `listLikeMembers`, ignoring `Schema.Array(Schema.Number)`. Consequently `listLikeMembers.length === 1` promotes `{ _tag: 'Keyed' }` onto the entire union (unlike `writeHoldsOf.ts:225,254,266`, which counts every array/set/keyed member in `arrayMemberCount`).
- **Recommended fix:** Count every `Arr.keyed`, `Sets.of`, and `SchemaAST.isArrays(m)` member in an `arrayMemberCount` counter at `transitionObservePlan.ts:198-210`, and push `listLikeMembers[0]` only when `arrayMemberCount === 1 && listLikeMembers.length === 1`.

---

### H12. `Machine.make`'s `oneWriter` allows a transition leaving state `B` in `Machine.states` to enter state `A` via a root write with an arbitrary non-start value for `A`'s placed child

- **Claim:** One writer per part (`Machine.make`) refuses every second writer of a placed child's state.
- **Minimal counterexample:**
  ```ts
  const Counter = Schema.Struct({ count: Schema.Number })
  const counterMachine = Machine.make({
    state: Counter,
    start: { count: 0 },
    transitions: {
      Inc: Transition.make({ state: Counter, input: Schema.Struct({}), apply: ({ state }) => [Transition.add(state.count, 1)] }),
    },
  })
  const UnionState = Schema.Union([
    Schema.TaggedStruct('A', { child: Counter }),
    Schema.TaggedStruct('B', { x: Schema.Number }),
  ])
  const m = Machine.make({
    states: Machine.states({ A: { child: counterMachine }, B: { x: Schema.Number } }),
    transitions: () => ({
      Smuggle: Transition.make({
        state: UnionState,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.is(state._tag, 'B'),
        apply: ({ state }) => [Transition.set(state, { _tag: 'A', child: { count: 999 } })],
      }) as any,
    }),
  })
  // Machine.make ACCEPTS Smuggle!
  // Machine.dispatch(m, { _tag: 'B', x: 1 }, { _tag: 'Smuggle', input: {} })
  // -> Success({ _tag: 'A', child: { count: 999 } })
  ```
- **Cause:** `packages/metakit/src/machineMake.ts:383` skips checking a write against `place` whenever `!mayRunInState(shape, place.state)` — even when `write.target.length === 0` (a root write that can leave state `B` and *enter* `place.state` `'A'` with an arbitrary child value). This bypasses `isAuthorizedAncestorWrite`'s own root-tag check at `machineMake.ts:321-324`.
- **Recommended fix:** In `machineMake.ts:381-386`, only skip via `!mayRunInState(shape, place.state)` when `write.target.length > 0`; for root writes (`write.target.length === 0`), always run `isAuthorizedAncestorWrite(write.value.node, write.target, place)` so any root write entering `place.state` is verified against `place.machine.start`.

---

### H13. `Machine.make`'s `oneWriter` ignores placed zero-transition child machines, allowing parent transitions to write directly into the child's fields

- **Claim:** One writer per part (`Machine.make`) refuses every second writer of a placed child's state.
- **Minimal counterexample:**
  ```ts
  const Counter = Schema.Struct({ count: Schema.Number })
  const emptyChild = Machine.make({ state: Counter, start: { count: 0 }, transitions: {} })
  const Parent = Schema.Struct({ child: Counter })
  const m = Machine.compose({
    state: Parent,
    transitions: {
      WriteInside: Transition.make({
        state: Parent,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.child.count, 999)],
      }),
    },
    children: { C: Machine.lift(Path.from(Parent).child, emptyChild) },
  })
  // Machine.compose ACCEPTS WriteInside without throwing!
  ```
  The same bypass occurs when `emptyChild` is placed inside `Machine.states({ Active: { child: emptyChild } })` with a `Transition.make` arm writing `state.child.count`.
- **Cause:** `packages/metakit/src/machineMake.ts:354` discovers placements solely from `Object.values(arms).flatMap(arm => Option.toArray(placementOf(arm)))`. A placed child machine with `transitions: {}` contributes zero arms, so its placement is never recorded and never checked by `oneWriter`.
- **Recommended fix:** Carry placement metadata on `Lifted` / `EachLifted` / `Machine.states` (not only per-arm) and pass all declared child placements into `oneWriter` in `Machine.compose`, `Machine.attach`, and `Machine.make({ states })`.

---

### H14. `Machine.make`'s `oneWriter` accepts overwriting a non-nullable placed child with `null` (and `preservesEachList` accepts row-replacing `arr.append(Lit([]), ...)` / `arr.append(keep(at, ...), ...)` terms)

- **Claim:** One writer per part (`Machine.make`) refuses unauthorized writes that overwrite a placed child's state.
- **Minimal counterexample:**
  ```ts
  const Counter = Schema.Struct({ count: Schema.Number })
  const counterMachine = Machine.make({
    state: Counter,
    start: { count: 0 },
    transitions: {
      Inc: Transition.make({ state: Counter, input: Schema.Struct({}), apply: ({ state }) => [Transition.add(state.count, 1)] }),
    },
  })
  const Parent = Schema.Struct({ child: Counter }) // non-nullable!
  const m = Machine.compose({
    state: Parent,
    transitions: {
      NukeChild: Transition.make({
        state: Parent,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.child, null as any)],
      }),
    },
    children: { C: Machine.lift(Path.from(Parent).child, counterMachine) },
  })
  // Machine.compose ACCEPTS NukeChild!
  // Stepping on { child: { count: 5 } } yields { child: null } (Schema.is(Parent) === false).
  ```
  In addition, `preservesEachList` (`machineMake.ts:425,434`) recursively accepts `arr.append` whose first argument is `Lit([])` or `Rows(keep, state.items, ...)`, allowing an AST/decoded-artifact transition to clear/remove a row and append an arbitrarily mutated replacement row under the same key.
- **Cause:** `packages/metakit/src/machineMake.ts:264` (`isAuthorizedChildWrite`) unconditionally accepts `Lit(null)` without checking whether the parent state Schema admits absence (`null` / `optionalKey`) at `place.at`; and `packages/metakit/src/machineMake.ts:425,434` (`preservesEachList`) allows `arr.append` over `Lit([])` and `keep` rather than only directly over the current list path (or `arr.move` / another `arr.append` on the current list path).
- **Recommended fix:** Pass the parent `stateSchema` AST into `oneWriter` and accept `Lit(null)` in `isAuthorizedChildWrite` only when the Schema at `place.at` admits `null` or omission (`absenceOf(targetAst).mayBeAbsent`). In `preservesEachList`, disallow `arr.append` over `Lit([])` or `keep` (require `arr.append`'s first argument to preserve all existing rows, i.e., `Path(at)` or `arr.move` / `arr.append` thereof).

---

### H15. `Machine.make({ states })` throws at definition time when entering a state whose placed child has a valid `Schema.optional` `start` holding explicit `undefined`

- **Claim:** A placed child machine with a valid `start` (accepted by `Machine.make`) can be entered by a `Machine.states` transition without giving the child's value.
- **Minimal counterexample:**
  ```ts
  const ChildState = Schema.Struct({ n: Schema.Number, opt: Schema.optional(Schema.String) })
  const child = Machine.make({ state: ChildState, start: { n: 0, opt: undefined }, transitions: {} })
  Machine.make({
    states: Machine.states({ Idle: {}, Active: { c: child } }),
    transitions: ({ state, from }) => ({ Start: from(state.Idle).to(state.Active) }),
  })
  // Throws: [metakit] a literal must be a number, boolean, string, null, array or plain object;
  // got a value holding one that is not
  ```
- **Cause:** `packages/metakit/src/machineMakeStates.ts:235` calls `plainHeld(childStart(...))`, and `packages/metakit/src/writeHoldRun.ts:98-100` copies own keys with value `undefined` unchanged into the returned plain object; `transitionReplace.ts:91` then passes that object to `toNode` -> `Node.Lit`, which rejects `undefined`.
- **Recommended fix:** Either omit own `undefined` properties in `plainHeld` (or construct the child's start record via `rec.make` / `Schema.optional`-aware literal stripping) or reject explicit `undefined` in `checkedState` if `Node.Lit` cannot represent it.

---

## What held

| Area / Claim | Cases | Result |
|---|---|---|
| Stepping agreement (`Transition.step`, `Machine.dispatch`, `Machine.dispatchClient`, `Machine.update`, `Machine.stepObserved`, `Machine.intent`, `Machine.lift`/`compose`, `Machine.attach`, `Machine.each` on `Keyed` and plain arrays, `Machine.states`, `Compile.transition` in-process and `Compile.source`, `Compile.machine` in-process and `Compile.source`) on random operator-grammar transitions over edge-value environments (`null`, `-0`, `NaN`, `Infinity`, `MAX_SAFE_INTEGER`, `MIN_SAFE_INTEGER`, `'\u0000'`, `'\uD800'`, `Option`, `optionalKey`, `NullOr` structs, tagged unions, `Keyed` lists) | 3,200 generated (1,600 interpreter/placement + 1,600 Compile) + 18 targeted | Held across all 3,200 generated cases (modulo H1–H7 on targeted/adversarial shapes) |
| Nested placements: 2-level nested `Machine.each` with colliding key field (`id`) and 3-level `Machine.each` inside `Machine.states` inside `Machine.lift`/`compose` | 700 generated (400 + 300) | Held across all 700 cases (state, emits, refusals, null child & wrong state) |
| `Machine.each` with whole-row and deep `Transition.opaque` (including `optionalKey` delete, explicit `undefined`, emits, and observed replay before/after JSON) | 300 generated | Held across all 300 cases |
| `ByVariant` (tagged union sharing a field with `Arr.keyed` vs `Option` vs plain `Array`) across `Transition.step`, `Compile` (in-proc & source), `Machine.applyObserved`, and `LoweredObserved` | 400 generated | Held across all 400 cases |
| `Schema.Record` index signatures and `Schema.Tuple` holding `Arr.keyed` and `Option` across `Transition.step`, `Compile` (in-proc & source), `Machine.applyObserved`, and `LoweredObserved` | 300 generated | Held across all 300 cases |
| `Compile.machine` & `Compile.source` on `Machine.each` over `Keyed` tables (duplicate keys, NUL/lone-surrogate/NaN keys, refused guards, missing keys) | 400 generated | Held on `KeyedTable` inputs; found H4 on plain-array inputs |
| Observed-write replay (`Machine.stepObserved` -> `ObservedWrite` Schema decode -> JSON round-trip -> decode -> `Machine.applyObserved` and `@doeixd/metakit/lowered/observed`) over scalar & structured `Keyed` lists, nested `Keyed`, `Sets.of`, `Option`, `optionalKey`, `-0`, `NaN`, `Infinity`, `delete`, rekeying, `setAt`, `move`, tagged unions, plain arrays with length changes | 1,500 generated | Held across all 1,500 generated cases (found H8–H11 on targeted adversarial shapes) |
| Named states (`Machine.states` and `Machine.phases`): wrong-state refusal (even with same-named fields in another state), `choose` first-true short-circuiting, `null` condition fallthrough, refused condition before/after first-true, `.when().choose()`, `otherwise`, multi-from | 800 generated + 12 targeted | Held across all 800 generated cases and targeted `choose` probes (found H6 and H15 on `optionalKey` / child `start` with `undefined`) |
| Refusal order (`Input` -> `Supplied` -> `Guard` / `GuardRefused` -> write RHS & emit `Evaluation` -> write-order `variant` `Unwritable` -> `holdWrite` `Evaluation` -> `writeAt` `Unwritable`) across `Transition.step`, `Machine.dispatch`, `Machine.stepObserved`, `Machine.lift`, `Machine.each`, `Compile.transition`, `Compile.source` | 17 targeted simultaneous-failure cases | Held across all 17 cases |
| `oneWriter` legitimate-write checks (sibling writes, rich child reset via `Rec.make` / `Lit` with `Keyed`+`Set`+`Option`, `optionalKey` child reset, `Rec.with` on struct & nullable ancestor, `Transition.replace` leaving a child's state, `Machine.attach` conflict detection) | 8 targeted positive & negative checks | Held on all legitimate-write checks (no false positives found); found H12–H14 false-accept bypasses |
| `Machine.messages`, `Machine.answers`, `Machine.dispatchClient` (client vs answer arms across direct, `Machine.lift`, `Machine.compose`, `Machine.attach`, `Machine.states`, 0 client arms; refusal of `supplied` as object, `null`, `undefined`, and prototype-inherited property) | 20 targeted checks | Held on all 20 checks (0 Highs) |
| `Transition.refusal` secrecy and non-interference (no state value, redacted value, or state place ever carried; unlabeled input fields never leak state via `Bool.and`/`or`/`not`, `If`, `Match`, `Rows`, `Machine.each`, `Machine.lift`, `Machine.states`, or `Transition.label`) | 800 generated + 15 targeted | Held across all 815 cases (0 Highs) |
