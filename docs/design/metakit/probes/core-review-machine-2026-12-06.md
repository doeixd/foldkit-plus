# Core review of MetaKit's machine core, 2026-12-06

An independent **core review** (correctness by probe + design and types by reading) of MetaKit's machine and transition core (`Transition`, `Machine.make`, `Machine.states`, `Machine.phases`, `Machine.update` / `dispatch` / `stepObserved` / `applyObserved` / `LoweredObserved.applyObserved`, `Footprint`, `oneWriter`, `Machine.reachability` / `phaseTable` / `diagram` / `affordances` / `intent` / `records`, `Machine.lift` / `compose` / `attach`, and parity with `Compile`'s emitted lowered code), excluding `Machine.each` (reviewed separately).

- **Date:** 2026-12-06
- **Commit:** `32698f361` (started at `3552aa87c`; no source or test file modified)
- **Reviewer:** Gemini 4 Neon (independent reviewer)
- **Reference:** `packages/metakit/docs/semantics.md` (§1, §4, §6), `packages/metakit/docs/inventory.md`, `docs/design/metakit-PLAN.md` §4 (rules 12, 22, 25–29), `AGENTS.md`, `Transition.step` (`src/transitionStep.ts`), and `Expr.evalResult` (`src/ops/eval.ts`)
- **Probe folder (untracked):** `packages/metakit/.rcore-machine/` (shared harness `h.ts` + 7 probes `p01`–`p07`, run one at a time via `npx tsx` from `packages/metakit`)
- **Cases run:** **2,717** (317 targeted cases across `p01`–`p07` + 2,400 seeded randomized differential steps in `p06`)
- **Summary:** **10 High**, **5 Medium**, **4 Low** findings. Zero overlap with `review-machine-each-2026-12-06.md`, `review-residualize-2026-12-06.md`, `review-judge-2026-12-06.md`, or H3/H5/H6 of `design-review-metakit-ui-2026-12-06.md`.

---

## Findings

### High

#### H1. Unsound `Footprint.disjoint` skips on whole-row folds (`Arr.byKey`, `Arr.find`, `Arr.keep`) and folds over filtered/derived lists (`Arr.sum(Arr.keep(...))`, `Arr.any(Arr.keep(...))`)

- **Location:** `packages/metakit/src/footprint.ts:162-208` (`walk`, `Rows` arm)
- **Probes:** `p05-footprints-and-one-writer.ts` (`1a`, `1b`, `1n`, `1o`), `p06-randomized-and-followups.ts` (`fuzzA-*-fp-6`, 14 hits), `p07-footprint-whole-row-folds.ts` (`7a`–`7e`)
- **Exact inputs & answers:**
  1. **Whole-row `Arr.byKey` / `Arr.find` / `Arr.keep`:**
     - `Row = { id: String, qty: Int, price: Int }`, `Rows = Arr.keyed(Row, e => e.id)`, `s0 = { rows: Keyed([{ id: 'a', qty: 2, price: 10 }, { id: 'b', qty: 0, price: 20 }]) }`.
     - Transition: `PatchAPrice` = `Transition.patch(state.rows, 'a', () => ({ price: 99 }))` (or `PatchAQty`).
     - Expressions: `Arr.byKey($.state.rows, 'a')`, `Arr.find($.state.rows, e => Ord.gt(e.qty, 0))`, `Arr.keep($.state.rows, e => Ord.gt(e.qty, 0))`.
     - **What happened:** `Footprint.readsOf(Arr.byKey($.state.rows, 'a'))` records only `[['state', 'rows', '*', 'id'], ['state', 'rows', Key(id='a'), 'id']]` because `where` sets `readsElement = true` and `rows.value` is `Option.none()`, so line 207 never emits the whole-row place `['state', 'rows', Key(id='a')]`. Likewise `Arr.keep` / whole-row `Arr.find` only record `['state', 'rows', '*', 'qty']`. `Footprint.disjoint(fp.writes, reads)` returns **`true`** even though stepping changes `Arr.byKey` from `{ id: 'a', qty: 2, price: 10 }` to `{ id: 'a', qty: 2, price: 99 }` (and `Arr.find` / `Arr.keep` likewise).
     - **What should happen:** `Footprint.disjoint` MUST return `false`; any fold that returns whole row objects (`keep`, `find` with `Option.isNone(rows.value)`, `patch`) must emit `bases` (`[...listPlace, key ?? EVERY]`) to `out`.
  2. **Fold over a filtered list (`Arr.sum(Arr.keep(...))`, `Arr.any(Arr.keep(...))`, double `keep`):**
     - Expressions: `Arr.sum(Arr.keep($.state.lines, e => Ord.gt(e.qty, 0)), e => e.price)`, `Arr.sum(Arr.keep($.state.lines, e => Ord.gt(e.qty, $.state.minQty)), e => e.price)`, `Arr.any(Arr.keep($.state.lines, e => Ord.gt(e.qty, 0)), e => Ord.gt(e.price, 50))`.
     - **What happened:** Line 164 collects *every* read of `Node.rowsSource(rows.over)` into `sources`, turning the inner filter's reads (`['state', 'lines', '*', 'qty']`, `['state', 'minQty']`) into the outer fold's list bases: `reads = [['state', 'lines', '*', 'qty', '*', 'price']]` (and `['state', 'minQty', '*', 'price']`). `Footprint.disjoint` against `PatchLineAPrice` (`['state', 'lines', Key(id='a'), 'price']`) returns **`true`** while `Arr.sum` changes from **`40` to `129`** and `Arr.any` changes from **`false` to `true`**.
     - **What should happen:** `Footprint.disjoint` MUST return `false`.
- **Recommended fix:** In `footprint.ts:162-208`:
  1. Separate **data-dependency reads** of `Node.rowsSource(rows.over)` (always emitted directly to `out`) from **element provenance places** (the list places whose elements flow out of the source expression: a `Path`'s own place, `keep`/`patch`/`with` preserving its input list's provenance, `If`/`Match` unioning branches' provenances, and falling back to every source list place otherwise).
  2. Whenever a fold returns whole rows (`keep`, or `find` with `Option.isNone(rows.value)`), emit `{ place: base, must: listMust && scans }` for every `base` in `bases` so writes to any field of the returned row(s) meet the read.

---

#### H2. `Machine.states` `plainOf` destroys `Option` and `Sets.of` in a placed child machine's `start` state when entering the parent state

- **Location:** `packages/metakit/src/machineMakeStates.ts:122-129` (`plainOf`) and `250` (`entered`)
- **Probe:** `p03-machine-states-and-phases.ts` (`1a`, `1b`, `1c`, `1d`)
- **Exact input & answers:**
  - `ChildWithOptAndSet = Machine.make({ states: Machine.states({ Ready: { note: Schema.Option(Schema.String), tags: Sets.of(Schema.String), count: Schema.Int } }), start: ({ state }) => state.Ready({ note: Option.none(), tags: new Set(['init']), count: 0 }), ... })` (and `ChildSome` with `note: Option.some('hi')`).
  - `Parent = Machine.make({ states: Machine.states({ Idle: {}, Active: { child: ChildWithOptAndSet } }), start: ({ state }) => state.Idle(), transitions: ({ state, from }) => ({ Activate: from(state.Idle).to(state.Active) }) })`.
  - Dispatch `{ _tag: 'Activate', input: {} }` on `Parent.states.Idle()`.
  - **What happened:** `plainOf` runs `Object.entries(...)` on every non-array object, turning `Option.none()` into **`{}`**, `Option.some('hi')` into **`{ value: 'hi' }`**, and `new Set(['init'])` into **`{}`**. The resulting state `{"_tag":"Active","child":{"_tag":"Ready","note":{},"tags":{},"count":0}}` fails `Option.isOption`, fails `instanceof Set`, drops all set members, and **fails `Schema.is(Parent.stateSchema)`**.
  - **What should happen:** Entering `Active` produces `child.note = Option.none()` (or `Option.some('hi')`) and `child.tags = Set(['init'])`, passing `Schema.is(Parent.stateSchema)`.
- **Recommended fix:** Build the entered child value from its Schema using `Rec.make` / `recordOf` (which converts `null` -> `Option.none()`, `v` -> `Option.some(v)` per field AST) and convert `Set` to its canonical array in `plainOf` (so `write.holds` from `setHoldsOf` rebuilds it as a `Set`), and `Option` to `Option.getOrNull` when feeding `recordOf` — never `Object.entries` on class instances (`Option`, `Set`).

---

#### H3. `Machine.phases` `choose` corrupts state/phase to `null` on a nullable `when`, refuses untaken branches whose sibling writes under a nullable parent (`Unwritable`), and turns untouched `Schema.optional` `undefined` into `null`

- **Location:** `packages/metakit/src/machinePhases.ts:246, 279-297` (`build`)
- **Probe:** `p03-machine-states-and-phases.ts` (`4a`, `4b`, `4c`, `4d`)
- **Exact inputs & answers:**
  1. **Nullable `when` condition (`4a`, `4b`):**
     - `ChooseState = { phase: Literals(['Idle', 'High', 'Low']), limit: NullOr(Int), ... }`, `choose([{ when: Ord.gt(state.limit, 10), to: cp.High }, { otherwise: true, to: cp.Low }])` stepped on `{ phase: 'Idle', limit: null, ... }`.
     - Same on a tagged union `Idle | High | Low` (`phases(UnionPhaseState, s => s)`).
     - **What happened:** `guard` is `fromGuard` (`true`), then the synthesized `Node.If({ cond: Ord.gt(limit, 10), then: 'High', otherwise: 'Low' })` evaluates `cond` to `null`, so `Node.If` returns **`null`**. The step succeeds with **`phase: null`** (and on the union, **`state: null`** — wiping the entire state!), violating `Schema.is` and destroying typestate.
     - **What should happen:** A non-`true` (`false` or `null`) `when` on alternative 1 must fall through to alternative 2 (`Low`), never write `null`.
  2. **Untaken branch's nested write (`4c`):**
     - Alternative 1: `{ when: Opt.isSome(state.meta), to: cp.High, writes: [Transition.set(state.meta.x, 99)] }`; Alternative 2: `{ otherwise: true, to: cp.Low }` (no write to `meta.x`). Stepped on `{ phase: 'Idle', meta: null, ... }`.
     - **What happened:** `targets` unions all alternatives' write targets; `valueIn` supplies `Path(['state', 'meta', 'x'])` (`null`) for the `otherwise` branch; `writeAt` then refuses the taken `otherwise` branch with **`Unwritable(meta.x: is under "meta", which holds no value)`**.
     - **What should happen:** Alternative 2 succeeds with `phase: 'Low'` and leaves `meta: null` untouched.
  3. **Untaken branch mutating `Schema.optional` `undefined` (`4d`):**
     - Alternative 1 writes `state.opt := 1` (`opt: Schema.optional(Schema.Int)`); Alternative 2 (`otherwise`) does not write `state.opt`. Stepped on `{ phase: 'Idle', opt: undefined, val: 0 }`.
     - **What happened:** `valueIn` reads `Path(['state', 'opt'])` as `null` and `writeAt` overwrites `{ opt: undefined }` with **`{ opt: null }`**, failing `Schema.is(ChooseState)`.
     - **What should happen:** Alternative 2 leaves `{ opt: undefined }` untouched.
- **Recommended fix:**
  1. Wrap each alternative's `cond` in `Eq.is(cond, true)` (matching `semantics.md` §1 "a predicate holds only when `true`") in both `edges` and `writes` `If` trees so `null` falls through cleanly to `otherwise` while refusals still propagate.
  2. Do not synthesize `target := Path(target)` writes for alternatives that did not write `target`: either represent conditional writes directly in `Transition` (a write with an optional `when` guard that skips `writeAt` when untaken) or write at the enclosing non-nullable ancestor.

---

#### H4. `Machine.lift` / `Transition.lift` over `Path.of` or `Path.make` (and `Machine.compose` / `Machine.attach`) silently drops `variant` checks and `Keyed`/`Sets.of` `write.holds`

- **Location:** `packages/metakit/src/transitionLift.ts:156-160`, `packages/metakit/src/machineMake.ts:184-206, 229-258, 416-419, 465-469`
- **Probe:** `p01-step-paths-parity.ts` (`2a-of-enter-holds`, `2a-make-enter-holds`, `2a-attach-of-enter-holds`, `2b-of-variant-unwritable`, `2c-of-tag-unwritable`)
- **Exact inputs & answers:**
  - `ChildUnion = Union([TaggedStruct('Idle', {}), TaggedStruct('Active', { rows: Arr.keyed(...), tags: Sets.of(String), label: String })])`, `OuterState = Struct({ title: String, sub: NullOr(ChildUnion) })`.
  - Lift `ChildMachine` with `Machine.lift(Path.of<Outer>().sub, ChildMachine)` (or `Path.make(['sub'])`) and pass to `Machine.compose({ state: OuterState, ... })` or `Machine.attach(Base, 'Sub', ...)`.
  - **What happened:** Because `Path.of` / `Path.make` carries `rootOf(path) = Option.none()`, `Transition.lift` assembles with `stateSchema: Option.none()`, and `Machine.compose` / `make` / `attach` never re-assemble arms against `OuterState`:
    1. `SubEnter` (`Transition.replace` into `Active`) stores `rows` and `tags` as **plain arrays** instead of `Keyed` and `Set`, failing `Schema.is(OuterState)` (whereas `Path.from(OuterState).sub` preserves both).
    2. `SubWriteLabel` (writing `sub.label` while `sub` is `Idle`) **succeeds**, producing `{ title: 'hi', sub: { _tag: 'Idle', label: 'x' } }` instead of `Unwritable`.
    3. `SubWriteTag` (writing `sub._tag := 'Active'` while `sub` is `Idle`) **succeeds**, producing `{ title: 'hi', sub: { _tag: 'Active' } }` (missing `rows`, `tags`, `label`) instead of `Unwritable`.
  - **What should happen:** Lifted arms in `Machine.compose`, `Machine.attach`, and `Machine.make` enforce the exact same `variant` checks and `write.holds` as the child machine regardless of whether `Path.from`, `Path.of`, or `Path.make` built the path.
- **Recommended fix:** (a) In `Transition.lift`, when `stateSchema` is `Option.none()`, preserve the child's existing `write.variant` (shifting every `check.at` and `tagWrite.at` by `path.segments`) and `write.holds`; and (b) in `makeOver` (`machineMake.ts:184`), re-assemble any arm whose `stateSchema` is `Option.none()` against `config.state`.

---

#### H5. Held-value reconstruction drops `Option`, `Keyed`, and `Sets.of` across five Schema positions, producing Schema-invalid states and accepting duplicate keys

- **Location:** `packages/metakit/src/transitionStep.ts:252-267` (`writeAt`), `packages/metakit/src/compileScope.ts:181-210` (`optSetHelper`), `packages/metakit/src/writeHoldsOf.ts:57-92`, `packages/metakit/src/setHeld.ts:135-163`, `packages/metakit/src/transitionAssemble.ts:34-56` (`keyedReading`)
- **Probes:** `p02-refusal-precedence-and-writes.ts` (`2a`, `2b`, `2c`, `2d`, `3c`), `p06-randomized-and-followups.ts` (`1a`, `1b`)
- **Exact inputs & answers:**
  1. **Absent `Schema.optionalKey(Schema.Option(Schema.Int))` (`p02` `2a`, `3c`):** `Transition.set(state.x, 5)` (or `Transition.opaque` returning `{ x: Option.some(7) }`) on `{}` writes raw **`{ x: 5 }`** (and `{ x: 7 }`) instead of `{ x: Option.some(5) }` in **both `Transition.step` and `Compile` emitted JS**, failing `Schema.is`. *(Root cause: `writeAt:263` and `optSetHelper:192` decide whether to wrap in `Option.some` by inspecting the prior runtime value instead of the Schema.)*
  2. **`Schema.Option(Arr.keyed(...))` (`p02` `2b`):** `Transition.set(state.lines, [{ id: 'a', qty: 1 }])` from `Option.none()` AND from `Option.some(Keyed(...))` stores **`Option.some(plainArray)`**, failing `Schema.is`, AND **succeeds with duplicate keys** `[{ id: 'a', qty: 1 }, { id: 'a', qty: 2 }]` instead of refusing `Evaluation(duplicate-key)`. *(Root cause: `writeHoldsOf.ts:58` returns `Option.none()` on any `Option`, and `writeAt:252` only checks `isHeldList(held.value)` without unwrapping `Option.some`.)*
  3. **Nested `Schema.Option(Schema.Struct({ tags: Sets.of(Schema.String) }))` (`p02` `2c`):** Writing `state.box` containing `opt: Rec.make(..., { tags: ['b', 'a'] })` stores `opt: Option.some({ tags: ['b', 'a'] })` (plain array), failing `Schema.is`. *(Root cause: `setHeld.ts:141` only handles `inner.value === holdSet`, dropping structs inside `Option`.)*
  4. **`Schema.Tuple([Schema.NullOr(Rows), Schema.Int])` (`p02` `2d`):** `Transition.set(state.pair[0], [{ id: 'a', qty: 1 }])` from `[null, 0]` stores a plain array, failing `Schema.is`. *(Root cause: `keyedReading` in `transitionAssemble.ts:46-55` and `astAt` in `writeHoldsOf.ts:83` never traverse `SchemaAST.isArrays`.)*
  5. **`Sets.of` and nested `Arr.keyed` inside list rows (`p06` `1a`, `1b`):** `Transition.append(state.rows, { id: 'r2', tags: ['t1', 't2'], subs: [{ sid: 's1', v: 1 }] })` and `Transition.patch(state.rows, 'r1', () => ({ tags: ['b', 'a'], subs: [{ sid: 's2', v: 2 }] }))` store plain arrays in `row.tags` and `row.subs`, failing `Schema.is`. *(Root cause: neither `writeHoldsOf` nor `setHeld` descends into list element Schemas.)*
- **Recommended fix:** Unify held-value reconstruction (`Option`, `Keyed`, `Sets.of`) into one recursive Schema-AST hold plan (covering `Objects`, `Arrays`/`Tuple`, `Union`, `Option`, `Keyed`, `Sets.of`, and `optionalKey(Option)`), attached per write in `transitionAssemble` and mirrored in `Compile`.

---

#### H6. `variantChecks` stops when two variants declare a shared field with different Schemas, allowing `Transition.step` to write wrong-variant fields and skip nested union checks

- **Location:** `packages/metakit/src/variantWrite.ts:167-170` (`variantChecks`)
- **Probe:** `p02-refusal-precedence-and-writes.ts` (`2e`, `2f`)
- **Exact inputs & answers:**
  1. `step: Union([TaggedStruct('A', { sub: Struct({ x: Int }) }), TaggedStruct('B', { sub: Struct({ y: Int }) })])`, write `Path.make(['state', 'step', 'sub', 'x']) := 99` on `{ step: { _tag: 'B', sub: { y: 2 } } }`.
     - **What happened:** At `field = 'sub'`, `declaring.length === members.length` (both declare `sub`), `types.size === 2 > 1` -> `break`, returning `checks: []`. `Transition.step` **succeeds**, writing `{ step: { _tag: 'B', sub: { y: 2, x: 99 } } }`.
     - **What should happen:** Refused with `Unwritable` (only variant `A` declares `sub.x`).
  2. `step: Union([TaggedStruct('A', { sub: Union([TaggedStruct('P', { p: Int }), TaggedStruct('Q', { q: Int })]) }), TaggedStruct('B', { sub: String })])`, write `['step', 'sub', 'p'] := 7` on `{ step: { _tag: 'A', sub: { _tag: 'Q', q: 1 } } }`.
     - **What happened:** `variantChecks` broke at `sub`, skipping the inner `P | Q` union check. `Transition.step` **succeeds**, writing `{ step: { _tag: 'A', sub: { _tag: 'Q', q: 1, p: 7 } } }`.
     - **What should happen:** Refused with `Unwritable` (`sub` holds variant `Q`, which does not declare `p`).
- **Recommended fix:** When `types.size > 1` on a tagged union in `variantChecks`, recursively check the remaining `target.slice(index + 1)` per variant branch (keyed by the outer variant tag) and emit conditional `VariantCheck`s / `TagWrite`s (or refuse when the held outer variant's member AST does not declare the rest of the path).

---

#### H7. `Machine.stepObserved` + `Machine.applyObserved` / `LoweredObserved.applyObserved` fail to rebuild stepped state in three cases

- **Location:** `packages/metakit/src/transitionObserve.ts:91, 190-198, 222-249, 324-342`; `packages/metakit/src/loweredObserved.ts:382-413, 507-514`
- **Probe:** `p04-observed-writes-and-replay.ts` (`1a`, `1b`, `2a`, `2b`, `3a`, `3b`)
- **Exact inputs & answers:**
  1. **Patching `Schema.Option(Keyed)` or `Schema.Option(Array)` (`1a`, `1b`):**
     - `optKeyed: Option.some(Keyed([{ id: 'a', qty: 1 }]))` (and `optArr: Option.some([{ id: 'a', qty: 1 }])`), `Transition.patch(state.optKeyed, 'a', () => ({ qty: 99 }))`.
     - **What happened:** `stepObserved` unwraps `Option` via `Path.readable` (`transitionObserve.ts:191-192`) and emits `[{ kind: 'keyed-field', path: ['optKeyed'], key: { field: 'id', value: 'a' }, field: 'qty', value: 99 }]`. Replaying with `Machine.applyObserved` reads raw `stored(['optKeyed'], current)` (`Option.some(...)`) and **throws `[metakit] applyObserved: optKeyed at id = a is not a list`**.
     - **What should happen:** `applyObserved` unwraps `Option.some`, replays the keyed write, and re-wraps in `Option.some(...)` (or `stepObserved` emits a `path` write when the target is held inside an `Option`).
  2. **`Transition.opaque` deleting an `optionalKey` field (`2a`, `2b`):**
     - `DelState = { a: Int, b: optionalKey(Int) }`, `OpDel` deletes `b` from `{ a: 1, b: 2 }`.
     - **What happened:** `Transition.step` returns `{ a: 1 }` (`Object.hasOwn(next, 'b') === false`). `stepObserved` emits `[{ kind: 'path', path: ['b'], value: undefined }]`. Both `Machine.applyObserved` and `LoweredObserved.applyObserved` call `Path.set` / `setAt` with `undefined`, producing `{ a: 1, b: undefined }` (**`Object.hasOwn(rep, 'b') === true`**, violating `Schema.optionalKey`).
     - **What should happen:** Replaying a deleted key removes the own property (`Object.hasOwn(rep, 'b') === false`).
  3. **Plain array with duplicate keys where row 0 is a no-op and row 1 changes (`3a`, `3b`):**
     - `rows: [{ id: 'a', qty: 10 }, { id: 'a', qty: 2 }]`, `Transition.patch(state.rows, 'a', () => ({ qty: 10 }))`.
     - **What happened:** `observeRow` (`transitionObserve.ts:91`) returns `true` on `Object.is(prior, updated)` for row 0 *before* inserting `'a'` into `keys`, so row 1 does not trigger the duplicate-key fallback and emits `keyed-field` for `id = 'a'`. Both `Machine.applyObserved` and `LoweredObserved.applyObserved` find **row 0** (`findIndex`), leaving row 1 at `qty: 2` (`[{ id: 'a', qty: 10 }, { id: 'a', qty: 2 }]` instead of `[{ id: 'a', qty: 10 }, { id: 'a', qty: 10 }]`).
     - **What should happen:** Record every row's key in `keys` (even when `Object.is(prior, updated)`) so any duplicate key in a plain array falls back to `whole` (`path`).
- **Recommended fix:** (1) Handle `Option.isOption` in `replayKeyedField` / `replayMembership` (or emit `path` for `Option`-wrapped lists in `stepObserved`); (2) represent key deletion explicitly on `ObservedWrite` (e.g. `kind: 'delete'` or handle `value === undefined` by deleting the own key in `applyObserved` / `loweredObserved`); (3) check/record `keys.add(value)` for every row of a plain array before skipping unchanged rows in `observePatch`.

---

#### H8. `Machine.make` `oneWriter` false-positives across disjoint states sharing a field name AND false-negatives on `Transition.opaque` whole-state writes, `Transition.setAt`, and `If`-wrapped patches

- **Location:** `packages/metakit/src/machineMake.ts:145-183` (`oneWriter`, `patchesRows`)
- **Probes:** `p03-machine-states-and-phases.ts` (`2a`, `2b`), `p05-footprints-and-one-writer.ts` (`2a`, `2b`, `2c`)
- **Exact inputs & answers:**
  1. **False positive across disjoint states (`p03` `2a`, `2b`):**
     - `Machine.make({ states: Machine.states({ One: { sub: SubA }, Two: { sub: SubB } }), ... })` where `SubA` (`IncA`) and `SubB` (`IncB`) have disjoint transition tags and live in mutually exclusive states under the same field name `sub` (or `One: { sub: SubA }` and `Two: { sub: Struct({ x: Int }) }` with a transition in `Two` writing `sub.x`).
     - **What happened:** `oneWriter` checks `isPrefix(place.at, write.target)` without checking `place.state`, throwing `[metakit] Machine.make: transition "IncA" writes "sub.a", inside the child "sub" of state Two, which only that child's own transitions write`.
     - **What should happen:** Writes in disjoint states do not conflict; `oneWriter` must respect `place.state`.
  2. **False negatives bypassing `oneWriter` (`p05` `2a`, `2b`, `2c`):**
     - `Transition.opaque` with `writes: ({ state }) => [state]` (`target: []`) beside `Machine.lift(Path.from(Parent).child, ChildM)`: `isPrefix(['child'], [])` is `false`, so `Machine.compose` accepts it and lets the parent overwrite `child.count` directly.
     - `Transition.setAt(state.lines, 0, { id: 'a', qty: 999, price: 0 })` beside `Machine.each(Path.from(Parent).lines, RowM)`: `patchesRows` returns `false`, so the parent mutates a row's fields directly.
     - `Transition.set(state.lines, Expr.when(true, { then: patchFold, else: state.lines }))` beside `Machine.each`: `patchesRows` only checks the top-level node (`Node.$is('Rows')(node)`), missing `patch` inside `If`/`Match`.
- **Recommended fix:** Scope `oneWriter` checks by `place.state` (skipping a place in state `S1` when the arm's guard/phaseEdges or own placement proves it runs only in `S2 !== S1`), check `Path.isPrefix(write.target, place.at)` for whole-state `Transition.opaque` writes (`target: []`), and walk `write.value.node` recursively in `patchesRows` (including `arr.with` / `setAt`).

---

#### H9. `Machine.records(transition)` rejects records actually emitted by `Transition.step` and throws on valid emit declarations

- **Location:** `packages/metakit/src/machineRecords.ts:32-38, 65-95, 111-128`
- **Probes:** `p03-machine-states-and-phases.ts` (`6b`, `6c`, `6d`, `6e`, `6f`), `p05-footprints-and-one-writer.ts` (`3a`, `3c`), `p06-randomized-and-followups.ts` (`1c`)
- **Exact inputs & answers:**
  1. **`Opt.getOrElse(state.maybeName, 'anon')` (`p03` `6b`):** `maybeName: NullOr(String)` holds `'alice'`. Step emits `{ _tag: 'Named', label: 'alice' }`. `resultSchema` picks `schemas.find(s => !acceptsNull(s))` = `Schema.Literal('anon')`, so `Machine.records` builds `NullOr(Literal('anon'))` and **rejects `{ _tag: 'Named', label: 'alice' }`**.
  2. **`Opt.getOrElse(state.a, state.b)` where both are `NullOr(String)` (`p03` `6c`):** `schemas.find(s => !acceptsNull(s))` returns `undefined`, so `Machine.records` **throws** `has no result Schema (Call)`.
  3. **`Num.div(state.x, state.y, { rounding: 'toward-zero', onZero: 'null' })` (`p03` `6d`, `p05` `3c`, `p06` `1c`):** `x = 10, y = 0`. Step emits `{ _tag: 'Div', q: null }`. Neither `x` nor `y` accepts `null`, so `Machine.records` builds `Schema.Number` and **rejects `{ _tag: 'Div', q: null }`**.
  4. **`Rows` folds over a nullable list (`p05` `3a`):** `Arr.any(state.maybeItems, e => Ord.gt(e, 0))` on `maybeItems: null` emits `{ _tag: 'Any', ok: null }`. `resultSchema`'s `Rows` arm returns non-nullable `Schema.Boolean` (or `Schema.Number` for `count`/`sum`) without checking whether the list source is nullable, **rejecting `{ _tag: 'Any', ok: null }`**.
  5. **Absent `Schema.optionalKey(Schema.String)` (`p03` `6e`):** Step emits `{ _tag: 'Opt', note: null }`. `pathSchema` ignores `SchemaAST.isOptional(ast)` and returns `Schema.String`, **rejecting `{ _tag: 'Opt', note: null }`**.
  6. **Two conditional emits sharing a tag (`p03` `6f`):** Two `Transition.emit('Log', ..., { when: ... })` declarations cause `Schema.toTaggedUnion('_tag')` to **throw `Duplicate discriminant: Log`**.
- **Recommended fix:** (1) For `op.returns === 'operand'` (`null.coalesce`), union the non-null members of all operand Schemas (only adding `NullOr` if every operand accepts `null`); (2) mark `num.div`/`num.rem` with `onZero === 'null'` as nullable; (3) in `Rows`, check whether `Node.rowsSource(rows.over)` is nullable and wrap with `orNull`; (4) in `pathSchema`, use `absenceOf(ast).mayBeAbsent` to wrap `optionalKey`/`optional` paths in `Schema.NullOr`; (5) group multiple emits with the same `tag` into a union of their structs (or merge compatible field Schemas) before `toTaggedUnion`.

---

#### H10. `Machine.diagram` drops all placed child machines when the parent `Machine.states` machine has no own `from` transitions

- **Location:** `packages/metakit/src/machinePhaseGraph.ts:186-219` (`diagramLines`)
- **Probe:** `p03-machine-states-and-phases.ts` (`5a`)
- **Exact input & answers:**
  - `RootApp = Machine.make({ states: Machine.states({ App: { flow: ChildFlow } }), start: ({ state }) => state.App() })` where `ChildFlow` has `Waiting -> Done` via `Finish` (the canonical single-state root application holding placed children).
  - Call `Machine.diagram(RootApp)`.
  - **What happened:** `ownGraphOf(RootApp)` returns `Option.none()` (no arm carries `phaseEdges`), so line 186's loop does not run, and line 219 only emits `placedIn(Option.none())`, skipping `flow` (whose `child.state` is `Option.some('App')`). `Machine.diagram(RootApp)` returns bare **`"stateDiagram-v2"`**, dropping `ChildFlow` completely (while `Machine.reachability` and `Machine.phaseTable` both include `ChildFlow`!).
  - **What should happen:** `Machine.diagram(RootApp)` renders `App` and its nested `flow` state diagram (`Waiting --> Done: Finish`).
- **Recommended fix:** When `graph` is `Option.none()` in `diagramLines`, group any children whose `child.state` is `Option.some(name)` under `state <name> { ... }` blocks (or have `Machine.states` attach its declared states metadata to the machine so `ownGraphOf` always knows the parent's states even with zero `from` transitions).

---

### Medium

#### M1. Refusal precedence inversion: `write.holds.hold` runs before `writeAt`'s missing-parent (`Unwritable`) check

- **Location:** `packages/metakit/src/transitionStep.ts:126-134`, `packages/metakit/src/compileLower.ts:320-324`
- **Probe:** `p02-refusal-precedence-and-writes.ts` (`1f`)
- **Details:** Writing duplicate rows `[{ id: 'a', qty: 1 }, { id: 'a', qty: 2 }]` to `state.meta.rows` when `state.meta === null` returns `Evaluation(duplicate-key)` in both `Transition.step` and `Compile` emitted JS, whereas writing valid rows returns `Unwritable(meta.rows is under "meta", which holds no value)`. Checking writability (`variantRefusal` + inside-`Option` + missing-parent) before calling `write.holds.hold` makes refusal precedence uniform and independent of write order.

#### M2. `Transition.opaque` `strayWrite` misses added/deleted `undefined` keys, and writing `{ c: undefined }` to `Schema.optional(Int)` stores `{ c: null }`

- **Location:** `packages/metakit/src/transitionOpaque.ts:29-50, 157-180`, `packages/metakit/src/ops/eval.ts:134`
- **Probe:** `p02-refusal-precedence-and-writes.ts` (`3a`, `3b`)
- **Details:** (a) In `strayWrite`, `Object.hasOwn(before, key) ? before[key] : undefined` equates an absent key with an own key holding `undefined`, so an opaque `run` that adds an undeclared `{ b: undefined }` (or deletes an undeclared `undefined` key) is not caught. (b) When `opaque.run` writes `{ c: undefined }` to `c: Schema.optional(Schema.Int)`, `evalNode` normalizes `undefined` from `Node.Opaque` to `null`, so `writeAt` writes `{ c: null }`, failing `Schema.is`. (c) `transitionOpaque.ts` also omits `closed(...)` on `when`/`emits` and `rejectReservedField` on `emits` (unlike `transitionMake.ts`).

#### M3. `Machine.states` rejects omitting `Schema.optionalKey` fields in both `state.<Name>({ ... })` constructors and `.to(state.<Name>, ...)` transitions

- **Location:** `packages/metakit/src/machineMakeStates.ts:175-182` (`valueOf`), `248-259` (`entered`)
- **Probe:** `p03-machine-states-and-phases.ts` (`3c`)
- **Details:** `Editing: { title: Schema.String, note: Schema.optionalKey(Schema.String) }` throws `[metakit] Machine.make: the value of state Editing needs its "note"` on `state.Editing({ title: 'hi' })` and `the transition into Editing does not give "note"` on `from(state.Idle).to(state.Editing, () => ({ title: 'hi' }))`. Both should skip missing fields where `Schema.isSchema(member) && SchemaAST.isOptional(member.ast)`, matching `recordOf` (`transitionReplace.ts:94`).

#### M4. `Footprint.of` on scalar key rename does not widen writes to the list, and `Footprint.readsOf` over `If`-selected lists downgrades condition `Must` to `May`

- **Location:** `packages/metakit/src/footprint.ts:101-102, 163-178, 204, 293`
- **Probe:** `p05-footprints-and-one-writer.ts` (`1d-access-useA-must`, `1p-scalar-key-rename-footprint-writes-list`)
- **Details:** (a) `changesKey` only checks `declared?.structured?.fields` and ignores scalar `declared.field`, so `Transition.patch(state.lines, 'a', () => ({ id: 'c' }))` records only `may: [['lines', Key(id='a'), 'id']]` rather than `must: [['lines']]` (asymmetric with structured keys). (b) For `Arr.sum(Expr.when(state.useA, { then: state.listA, else: state.listB }), e => e.price)`, `Footprint.readsOf` produces `may: [['state', 'useA', '*', 'price'], ...]`, so `Footprint.access(..., state.useA)` answers `May` instead of `Must`. Fixing H1's provenance separation resolves (b); extending `changesKey` to scalar `declared.field` resolves (a).

#### M5. `Machine.states` `answers` skips the "leaves this state" check for custom `Transition.make` arms

- **Location:** `packages/metakit/src/machineMakeStates.ts:352-360`
- **Probe:** `p06-randomized-and-followups.ts` (`1g`)
- **Details:** `state.Paying.answers(transitions.IdleOnly)` checks `edges.every(edge => edge.from.includes(entry.state))` only when `'phaseEdges' in arm`. A custom `Transition.make` arm guarded on `Eq.is(state._tag, 'Idle')` is accepted as an answer for `Paying` with no error. Either require answer arms to be built with `from(state.<Name>)` or judge the arm's `when` against `{ _tag: entry.state.name }` and refuse if `False`.

---

### Low

#### L1. `Machine.compose` has no `start` option, and `Machine.attach` drops `lazyChildren` and `StatesMachine.states`

- **Location:** `packages/metakit/src/machineMake.ts:357-428, 435-478`
- **Details:** `Machine.make` accepts `start?: S['Type']`, whereas `Machine.compose` omits `start`, forcing callers to either pass `from` to `reachability` or avoid `compose`. `Machine.attach` returns a fresh `Machine` via `make`, dropping any `lazyChildren` map or `.states` refs on the input machine.

#### L2. `Machine.affordances` includes `AnswerArm` transitions in `available`/`disabled`/`pending`

- **Location:** `packages/metakit/src/can.ts:1-6, 91-112`
- **Details:** `can.ts`'s doc comment says `affordances` is for disabling buttons and hiding agent tools, yet it iterates all `machine.transitions` including runner-only `AnswerArm`s (excluded from `Machine.messages`). Callers building UI/agent affordances must filter out answer arms manually, or `affordances` should either exclude answer arms or separate them.

#### L3. `Transition.wayOf` returns `Way.set()` for `Transition.insert` on structured `Key.by` lists

- **Location:** `packages/metakit/src/transitionWay.ts:110-122`
- **Details:** `insertOf` requires `keyOf(test.args[0], present.binder)` to be a single-segment `Path`, which fails for `Key.by` tuple/struct keys. As a result, `Machine.stepObserved` reports `{ kind: 'path' }` instead of `{ kind: 'membership' }` for structured-key inserts (replay still succeeds).

#### L4. Non-boolean `emit.when` is silently treated as false in `Transition.step` and `Compile`, undocumented in `semantics.md`

- **Location:** `packages/metakit/src/transitionStep.ts:107-108`, `packages/metakit/src/compileLower.ts:266`, `packages/metakit/docs/semantics.md:334`
- **Probe:** `p02-refusal-precedence-and-writes.ts` (`1h`)
- **Details:** Both `Transition.step` and `Compile` agree (`if (fires !== true) continue`), silently skipping the emit without refusing (unlike `transition.when`, where a non-boolean refuses with `GuardRefused(ill-typed)`). `semantics.md` §6 step 3 should state explicitly whether a non-boolean emit `when` is ignored or should refuse `Evaluation(ill-typed)`.

---

## Design and Type Observations

Judged against `AGENTS.md` ("What a delegated judgement aims for") and `docs/design/metakit-PLAN.md` §4 (rules 12, 22, 26–29):

1. **One Schema-driven held-value plan instead of four partial copies.** Four modules currently reconstruct `Option`, `Keyed`, and `Sets.of` independently — `writeHoldsOf.ts`, `setHeld.ts`, `transitionStep.ts:263` / `compileScope.ts:181` (inspecting prior runtime value), and `machineMakeStates.ts:122` (`plainOf`) — and all four have holes (H2, H4, H5, M3). One recursive Schema-AST `HoldPlan` (extending `heldForms.ts` to cover `Option`, `Keyed`, `Sets.of`, `Arrays`/`Tuple`, `Objects`, `Union`, and `optionalKey(Option)`), attached once in `transitionAssemble` and lowered directly by `Compile`, removes all four partial copies and makes Schema preservation uniform across `Transition.step`, `Machine.states`, `Machine.lift`, and `Compile`.
2. **Give `Machine.states` a first-class state graph and conditional writes.** `Machine.states` currently lowers through `Machine.phases` (`phasesWith`), which creates three cracks: `Machine.states` lacks `.choose`, `Machine.phases`'s `choose` merges distinct branch writes via `If(cond, val, Path(target))` (causing H3's `Unwritable` and `undefined -> null` bugs), and a `Machine.states` machine with only child transitions has `ownGraphOf === None` (causing H10's empty diagram). Making conditional writes a first-class transition-level concept (or per-outcome write lists) and recording declared states on `StatesMachine` eliminates H3 and H10 and unlocks `.choose` for `Machine.states` with one unified mechanism.
3. **Make `Transition.lift` and `Machine.make`/`compose`/`attach` preserve Schema guarantees by construction.** Today a caller using `Path.of<Outer>().sub` instead of `Path.from(Outer).sub` silently loses all `variant` checks and all `Keyed`/`Sets.of` holds (H4), with no type error and no runtime warning. `Machine.make`/`compose`/`attach` already have `config.state` and should guarantee every arm is assembled against it; `Transition.lift` should shift existing `variant`/`holds` as a fallback when `stateSchema` is absent.
4. **Separate dependency reads from element provenance in `Footprint.walk`.** `footprint.ts:163-178` treats every read inside a fold's source expression as a list base, conflating filter/condition reads with list provenance and causing H1's unsound `disjoint === true` skips. Separating data dependencies from list provenance + emitting whole-row places for row-returning folds (`byKey`, `find` without `value`, `keep`) makes `Footprint` genuinely sound as the foundation for MetaKit UI's change plans (W12 items 3 and 21).
5. **Explicit deletion on `ObservedWrite` (Rule 12).** Using `value: undefined` to mean "deleted key" on `ObservedWrite` (`path` and `keyed-field`) caused H7 (`applyObserved` storing `{ b: undefined }` instead of deleting `b`) and makes `JSON.stringify` drop the `value` property ambiguously. Adding `{ kind: 'delete', path }` (or an explicit `deleted: true` tag on `keyed-field`) makes replay lossless across JSON and unambiguous on `Schema.optional` vs `Schema.optionalKey`.
6. **Plan §4 rules audit (rules 12, 22, 26):**
   - **Rule 26 (values never import readers):** Clean across all inspected value modules (`transitionMake.ts`, `transitionAssemble.ts`, `transitionLift.ts`, `transitionLists.ts`, `transitionOpaque.ts`, `transitionReplace.ts`, `transitionShape.ts`, `machineMake.ts`, `machineMakeStates.ts`, `machinePhases.ts`, `machineTypes.ts`). None reaches `ops/eval`, `ops/judge`, `footprint`, `compile*`, or `machinePhaseGraph`.
   - **Rule 22 (typed references over strings):** Clean across `Machine.states` (`state.Open`, `state.Paying.answers(transitions.Settled)`), `Machine.phases` (`from(phase.A).to(phase.B)`), list selectors (`{ key: each => each.sku }`), and `Machine.intent(machine.transitions.Add)`. Strings remain only at definition sites and wire boundaries.
   - **Rule 12 (`Option` over `null`/`undefined`):** Clean on all public machine/transition APIs (`Machine.start`, `Transition.*Schema`, `Transition.ensures`, `Footprint.Reads.may`, `Placement.state`/`key`, `LazyChild.current`), with only the `ObservedWrite` wire boundary tension noted in observation 5.

---

## What Agrees

Across all targeted checks outside the findings above and across **2,400 seeded randomized differential steps** (`p06`, 1,200 steps on `MachineA` + 1,200 steps on `ShopM` with nested `CheckoutSub`):

- **Full stepping parity (`Transition.step` = `Transition.run` = `Machine.dispatch` = `Machine.update` = `Machine.intent` = `Machine.stepObserved` = `Machine.applyObserved` = `LoweredObserved.applyObserved` = `Compile.machine` in-process = real emitted JS from `Compile.source`):** 100% agreement on all 1,200 `MachineA` steps and 1,200 `ShopM` steps (values, `Keyed`/`KeyedTable`, `Option`/`PlainOption`, emits, refusal `_tag`/reason/at/target, and no-op reference identity).
- **Refusal precedence (core chain):** `Input` > `Supplied` > `Guard`/`GuardRefused` > `Evaluation` (writes in order, then emits `when`/fields, skipping fields of false/refused emit `when`) > `Unwritable` agreed identically between `Transition.step` and emitted `Compile` JS across all tested combinations (`p01`, `p02` `1a`–`1e`, `1g`–`1j`).
- **Prototype-named message tags:** `'constructor'`, `'__proto__'`, `'toString'`, `'hasOwnProperty'` all cleanly refused with `UnknownMessage` in both `Machine.dispatch` and emitted `Compile` JS (`p01` `2e`).
- **Typestate enforcement in `Machine.states`:** Every own transition and every lifted child transition (including 2-level nesting and `Open -> Closed` empty target state) is strictly refused with `Guard(false)` from every wrong state, across all 1,200 `ShopM` steps and targeted checks (`p03` `3a`–`3b`, `p06`).
- **List & set write helpers on top-level fields:** `insert` (NUL key refused on empty list, existing key no-op identity, lone surrogate `\uD800` matching `\uFFFD`), `append`, `move` (clamping both ends, no-op & missing identity), `remove`, `removeWhere`, `patch`, `patchWhere`, `setAt` (negative/OOB/fractional/`NaN`/`Infinity` refused, `-0` index accepted), `include`/`exclude` on `Sets.of` (with no-op identity), and `combine` with foreign operations (`unsupported` when absent, evaluated when supplied) all agreed (`p02` `4a`–`4g`, `p04` `4a`–`4r`).
- **Observed writes & zero-Effect `LoweredObserved` replay:** All 32 non-buggy cases in `p04` — including scalar `Keyed` patch with `Option` field, lone surrogate `\uD800` / `-0` keys, scalar key rename, structured `Key.by` field update and key rename (`keyed-remove` + `keyed-insert`), JSON wire round-trip with `ObservedPlan`, `Machine.states` whole-state (`target: []`) transitions, and all 2,400 randomized steps in `p06` — replayed identically.
- **`Footprint.disjoint` on direct paths and non-whole-row folds:** Disjoint literal keys (`'a'` vs `'b'`), lone surrogate keys (`'\uD800'` vs `'\uFFFD'`), `-0` vs `0` keys, structured `Key.by` renames, `setAt` on tuples, and 7 of 8 derived expressions across all 1,200 `MachineA` steps (everything except whole-row `Arr.byKey`) held 100% sound.
- **Phase readers on machines with own `from` transitions:** 2-level nested `Machine.diagram`, `Machine.reachability`, `Machine.phaseTable`, and `Machine.affordances` agreed with every observed transition across all 1,200 `ShopM` steps (`p03` `5b`–`5d`, `p06`).
- **Schema check parity & lazy loaders:** `admits(checkOf(S), v)` matched `Schema.is(S)(v)` on `Schema.Struct({})` (all 6 value kinds) and sparse arrays (`p02` `5a`–`5b`); `Transition.lazy` and `Machine.lazyChild` deduplicated concurrent loads and recovered after rejection (`p06` `1d`–`1f`).

---

## Probes Run

All probes live in `packages/metakit/.rcore-machine/` (untracked) and were run individually from `packages/metakit` via `npx tsx .rcore-machine/<file>`:

| Probe file | Focus | Cases | Passed | Failed | Findings |
| --- | --- | ---: | ---: | ---: | --- |
| `h.ts` | Shared comparison harness (strict `Keyed`/`Set`/`Option`/`hasOwn`/`-0` diff, refusal comparison, real emitted ESM loader for `Compile.source`) | — | — | — | — |
| `p01-step-paths-parity.ts` | Parity across `step`, `run`, `dispatch`, `update`, `intent`, `stepObserved`, `applyObserved`, `LoweredObserved`, `Compile` in-process & emitted JS; `Machine.lift` (`Path.from`/`Path.of`/`Path.make`) + `compose`/`attach`; prototype tags; `Machine.states` compiled | 149 | 144 | 5 | H4 |
| `p02-refusal-precedence-and-writes.ts` | Refusal precedence matrix (step vs emitted JS); `optionalKey(Option)`, `Option(Keyed)`, nested `Option(Struct(Set))`, `Tuple(NullOr(Keyed))`; `variantChecks` shared-field unions; `Transition.opaque`; all list/set/combine write helpers & edge values; `checkOf`/`admits` | 58 | 45 | 13 | H5, H6, M1, M2, L4 |
| `p03-machine-states-and-phases.ts` | `Machine.states` (`plainOf` on `Option`/`Set`, `oneWriter` sibling states, `optionalKey`, typestate, empty target); `Machine.phases` `choose` (null `when`, untaken writes, `optional`); `diagram`/`reachability`/`phaseTable`/`affordances`; `Machine.records` | 31 | 13 | 18 | H2, H3, H8, H9, H10, M3 |
| `p04-observed-writes-and-replay.ts` | `Machine.stepObserved` + `Machine.applyObserved` + `LoweredObserved.applyObserved` across `Option(Keyed)`/`Option(Array)` patch, `opaque` deletion, plain-array duplicate keys, scalar & structured `Key.by`, lone surrogates, `-0`, JSON round-trip, `Machine.states` | 38 | 32 | 6 | H7 |
| `p05-footprints-and-one-writer.ts` | `Footprint.disjoint` soundness oracle (`sum`/`any`/`count` over `keep`, double `keep`, `If`-chosen lists, scalar/structured key renames, lone surrogates, `-0`, `setAt`); `oneWriter` bypasses (`opaque` `target:[]`, `setAt`, `If`-wrapped patch); `Machine.records` follow-ups | 28 | 17 | 11 | H1, H8, H9, M4 |
| `p06-randomized-and-followups.ts` | List-row `Sets.of`/`Keyed` writes (`append`/`patch`); `Num.div(onZero:'null')` in `records`; shared transition arms; `lazy`/`lazyChild`; non-phase `answers`; **2,400 seeded randomized differential steps** across `MachineA` & `ShopM` (step/dispatch/update/obs/replay/emitted/footprint/phaseTable/affordances) | 2,407 | 2,389 | 18 | H1, H5, H9, M5 |
| `p07-footprint-whole-row-folds.ts` | Targeted soundness confirmation of `Footprint.disjoint` on `Arr.byKey`, whole-row `Arr.find`, and `Arr.keep` | 6 | 1 | 5 | H1 |
| **Total** | | **2,717** | **2,641** | **76** | **10 High, 5 Medium, 4 Low** |

Since this review found Highs, a fresh core review is owed after the fixes (not a replay of these probes).
