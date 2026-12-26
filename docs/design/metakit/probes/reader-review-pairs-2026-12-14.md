# Reader review: `Pairs.commutes`, `Pairs.idempotent` and `Pairs.pairs`

- **Date:** 2026-12-14
- **Commit reviewed:** `71b7bde92`
- **Reviewer:** Independent adversarial reader review (read-only on `packages/metakit/src/*`)
- **Reader under review:** `Pairs.commutes`, `Pairs.idempotent`, and `Pairs.pairs` in `packages/metakit/src/pairs.ts`, `transitionCommutes.ts`, `transitionCommutesReasons.ts`, and `transitionWrites.ts`, together with their callees in `ops/ways.ts`, `transitionWay.ts`, `temporalObligations.ts`, `passes/shapeSchema.ts`, and `ops/kind.ts`.
- **Reference:** `Transition.step` (`packages/metakit/src/transitionStep.ts`, `transitionRun.ts`), `Machine.dispatch` (`machineRun.ts`), `evalNode` (`ops/eval.ts`), and `pairsOutcome.ts` (`sameValue` / `differences`).
- **Verdict:** **5 High, 0 Medium, 2 Low.** (`Pairs.idempotent` had **0 soundness failures** across all targeted and edge-case probes; all 5 High findings are in `Pairs.commutes` and `Pairs.pairs`.)

## What the reader answers, and the claim behind each answer

| Export | Answer kind | Claim against the reference (`Transition.step` / `Machine.dispatch`) |
| --- | --- | --- |
| `Pairs.commutes(a, b, options)` | `Verdict.True` | From every admitted state, input, and supplied value, running `a` then `b` vs `b` then `a` leaves the same state (`sameValue`), the same multiset of emitted records, and the same multiset of refused steps. |
| `Pairs.commutes(a, b, options)` | `Verdict.Unknown` | Commutativity is not decided statically; carries a `walk` obligation. (Never returns `False`.) |
| `Pairs.idempotent(a, options)` | `Verdict.True` | From every admitted state, input, and supplied value, running `a` twice in a row leaves the same state as running `a` once (and emits nothing, and does not refuse the second run when the first succeeded). |
| `Pairs.idempotent(a, options)` | `Verdict.Unknown` | Idempotence is not decided statically; carries a `walk` obligation. (Never returns `False`.) |
| `Pairs.pairs(machine, options)` | Omitted pair `(a, b)` | Footprints are disjoint and the pair commutes by construction (so `Pairs.owed` / `Pairs.settle` need not walk it). |
| `Pairs.pairs(machine, options)` | Listed pair with `Verdict.True` | Same claim as `Pairs.commutes(a, b, options)`. |

## Probes run

| Probe | What it tested | Result |
| --- | --- | --- |
| `probe-pairs.ts` (Probes 1–7) | `Pairs.pairs` on disjoint writes under cross-field filter; `combine` with verified commutative + `associative: true` non-total op; distinct `ForeignOp` descriptors with same name; `Sets.of(...).check(...)`; `Arr.keyed(...).check(...)`; `Schema.Option(...).check(...)`; `patch` + `remove` with non-`Int` write into `Schema.Int`; `patch` + `remove` on `Sets.of` field | **H1, H2, H3, H5** |
| `probe-pairs-2.ts` (Probes 3, 4b, 5a–c, 7b, 9) | Distinct `ForeignOp` descriptors under `RewritePolicy.trusted`; `Option(Sets.of(Int)).check(...)` with `include` + `include`; `Option(Arr.keyed(Row)).check(...)` with disjoint `patch`es; `patch` + `remove` on `Sets.of(Int)` with `[NaN]` and `Schema.Literal('open')` with `'closed'` | **H4, H5, L1** |
| `probe-fuzz.ts` (Probes 1–13) | `Pairs.idempotent` across `insert` (`Option` key, whole-row `-0`/`NaN`/`Infinity`, structured `Key.by`), `patch` (key-changing on plain array), `patchWhere` (tested field), `combine` (verified `idempotent` + `associative`), `Machine.each`, `Redacted`; `Pairs.commutes` on `Redacted`, lone surrogates (`\uD800` vs `\uFFFD`), `-0` vs `0`, `Schema.Class`, `patch(String <- NullOr(String) null) + remove` | **H5, L2** (0 `idempotent` failures) |

---

## High findings

### H1. `Pairs.pairs` (via `Temporal.obligations`) omits non-commuting pairs on disjoint footprints under a shared Schema check

- **Location:** `packages/metakit/src/pairs.ts:75-97` (`pairs`), `packages/metakit/src/temporalObligations.ts:119-128, 159-178` (`disturbs`, `obligations`).
- **Problem:** `Pairs.pairs(machine)` delegates pair enumeration to `Temporal.obligations(machine)`, which only emits pairs where `disturbs(a, b) || disturbs(b, a)` (overlapping `Path.meets` footprints). When two transitions write disjoint fields (`state.x` and `state.y`) under a shared ancestor Schema carrying a cross-field filter (or union/index signature), `Pairs.commutes(SetX, SetY)` correctly returns `Unknown` ("a check over \"\" reads what both write"), but `Pairs.pairs(machine)` **omits the pair completely**, promising "A pair on disjoint state is left out: it commutes by construction." As a result, `Pairs.owed` and `Pairs.settle` never walk or detect the divergence.
- **Minimal reproduction:**
  ```ts
  const State = Schema.Struct({ x: Schema.Int, y: Schema.Int }).check(
    Schema.makeFilter(s => s.x + s.y <= 10),
  )
  const SetX = Transition.make({
    state: State,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.x, input.v)],
  })
  const SetY = Transition.make({
    state: State,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.y, input.v)],
  })
  const M = Machine.make({ state: State, transitions: { SetX, SetY } })
  // From s0 = { x: 0, y: 0 }, SetX({ v: 6 }) and SetY({ v: 6 })
  ```
- **Quoted probe output:**
  ```text
  === Probe 1: Pairs.pairs omits disjoint writes under cross-field filter ===
  verdict: {
    pairsListed: [ 'SetX/SetX', 'SetY/SetY' ],
    directCommutes: 'Unknown'
  }
  A->B: {"state":{"x":6,"y":0},"emitted":[],"refused":["SetY:Invalid"]}
  B->A: {"state":{"x":0,"y":6},"emitted":[],"refused":["SetX:Invalid"]}
  DIVERGES: true
  ```
- **Recommended fix:** Include pairs of writing transitions whose targets share an ancestor with `checksAcross` in `Pairs.pairs` (and `Temporal.obligations`), rather than assuming footprint disjointness implies commutativity whenever the state Schema has cross-field checks.

---

### H2. `Pairs.commutes` on `combine` + `combine` (`same-operation`) does not require `total`, breaking on verified commutative + `associative: true` partial operations

- **Location:** `packages/metakit/src/transitionWrites.ts:356-362, 385-393` (`claimed`, `holds` for `'same-operation'`).
- **Problem:** `holds('same-operation', ...)` requires only `commutative` and `associative: true` (`claimed(op, ['commutative', 'associative'], options)`), never checking `total`. A partial operation can be genuinely commutative AND strictly `associative: true` (including over refusals — NOT `unlessRefused`!) and pass `Conformance.checkOperation` with `tested` assurance: for example, bounded nonnegative addition `BoundedAdd` (`args: [0..10, 0..10]`, `returns: 0..10`, `(a, b) => a + b`). Because `a, b, c >= 0`, `a + b > 10` implies `a + b + c > 10`, so `op(op(a, b), c) === op(a, op(b, c))` holds unconditionally (both refuse whenever `a + b + c > 10`). However, in `Transition.step`, a refused step leaves the prior state intact instead of propagating `Refusal` to the next step. When `op(s, a)` and `op(s, b)` both succeed while `op(op(s, a), b)` and `op(op(s, b), a)` both refuse, `A -> B` leaves `op(s, a)` (refusing `B`) while `B -> A` leaves `op(s, b)` (refusing `A`).
- **Minimal reproduction:**
  ```ts
  const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
  const BoundedAdd = Operation.define({
    id: 'probe.boundedAdd',
    version: 1,
    args: [Bounded, Bounded] as const,
    returns: Bounded,
    nulls: 'strict',
    claims: { commutative: true, associative: true },
  })
  const foreign = Operation.implementations(
    'probe',
    Operation.implement(BoundedAdd, (a, b) => a + b),
  )
  const checked = Conformance.checkOperation(BoundedAdd, foreign) // ok: true, evidence: 1
  const policy = Expr.RewritePolicy.verified(checked.evidence)
  const State = Schema.Struct({ n: Bounded })
  const AddA = Transition.make({
    state: State,
    input: Schema.Struct({ v: Bounded }),
    apply: ({ state, input }) => [Transition.combine(state.n, BoundedAdd, input.v)],
  })
  const AddB = Transition.make({
    state: State,
    input: Schema.Struct({ v: Bounded }),
    apply: ({ state, input }) => [Transition.combine(state.n, BoundedAdd, input.v)],
  })
  // From s0 = { n: 0 }, AddA({ v: 6 }) and AddB({ v: 7 })
  ```
- **Quoted probe output:**
  ```text
  [Probe 2] Conformance.checkOperation ok: true evidence: 1

  === Probe 2: combine + combine with verified commutative + associative: true (non-total) ===
  verdict: True
  A->B: {"state":{"n":6},"emitted":[],"refused":["AddB:Evaluation"]}
  B->A: {"state":{"n":7},"emitted":[],"refused":["AddA:Evaluation"]}
  DIVERGES: true
  ```
- **Recommended fix:** Require `total` in `holds('same-operation', ...)` (`claimed(op, ['commutative', 'associative', 'total'], options)`), and verify that both operands' values cannot fail `op`'s `args` Schema checks inconsistently across orders (for a `total` op, `op(s, a)` and `op(s, b)` succeed whenever `s`, `a`, `b` are in `op.args`, and `op`'s result stays in `op.returns`).

---

### H3. `checksAcross` ignores `.check(...)` filters attached to `Sets.of` (and `Declaration`) nodes

- **Location:** `packages/metakit/src/transitionCommutes.ts:270-279` (`checksAcross`).
- **Problem:** When `ast` is a `SchemaAST.Declaration` recognized by `heldListOf(ast)` (`Sets.of` or `Arr.keyed`), `checksAcross` inspects only `(list.checks ?? [])` on the inner `SchemaAST.Arrays` and ignores `ast.checks` on the `Declaration` itself. Calling `.check(Schema.makeFilter(...))` on `Sets.of(Schema.Int)` attaches the filter to `ast.checks`, not `list.checks`. `checksAcross` returns `false`, and `Pairs.commutes` returns `Verdict.True()` for two `Transition.include` writes that violate the filter in opposite orders.
- **Minimal reproduction:**
  ```ts
  const SmallSet = Sets.of(Schema.Int).check(Schema.makeFilter(s => s.size <= 1))
  const State = Schema.Struct({ tags: SmallSet })
  const Inc1 = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.include(state.tags, 1)],
  })
  const Inc2 = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.include(state.tags, 2)],
  })
  // From s0 = { tags: new Set() }
  ```
- **Quoted probe output:**
  ```text
  === Probe 4a: Sets.of(Int).check(size <= 1) with include(1) and include(2) ===
  verdict: True
  A->B: {"state":{"tags":[1]},"emitted":[],"refused":["Inc2:Invalid"]}
  B->A: {"state":{"tags":[2]},"emitted":[],"refused":["Inc1:Invalid"]}
  DIVERGES: true
  ```
- **Recommended fix:** In `checksAcross`, check `checksBeyondKind(ast)` (or `(ast.checks ?? []).some(check => !Path.isKeyedCheckId(check.annotations?.representation?.id))`) on the `Declaration` node `ast` itself before returning `false` from `heldListOf(ast)`.

---

### H4. `unwrapped` discards `.check(...)` filters attached to `Schema.Option(...)`

- **Location:** `packages/metakit/src/transitionCommutes.ts:243-254` (`unwrapped`) and `349-362` (`checkedAcross`).
- **Problem:** `unwrapped(ast)` loops through `Path.optionInner(node)` and replaces `node` with `SchemaAST.toType(inner.value)` without inspecting `node.checks` on the `Option` wrapper. Any filter attached to `Schema.Option(Inner).check(...)` is silently dropped by both `checkedAcross` and `checkedWithin`.
- **Minimal reproductions:**
  1. `Schema.Option(Sets.of(Schema.Int)).check(opt => Option.isNone(opt) || opt.value.size <= 1)` with `Transition.include(state.tags, 1)` and `Transition.include(state.tags, 2)` from `{ tags: Option.some(new Set()) }`.
  2. `Schema.Option(Arr.keyed(Row, r => r.id)).check(opt => Option.isNone(opt) || opt.value.toArray().every(r => r.a + r.b <= 10))` with disjoint patches `a: 6` and `b: 6` on row `id: 1` from `{ items: Option.some(Keyed.make(Items, [{ id: 1, a: 0, b: 0 }])) }`.
- **Quoted probe output:**
  ```text
  === Probe 5a: Option(Sets.of(Int)).check(size <= 1) with include(1) and include(2) ===
  verdict: True
  A->B: {"state":{"tags":{"_id":"Option","_tag":"Some","value":[1]}},"emitted":[],"refused":["Inc2:Invalid"]}
  B->A: {"state":{"tags":{"_id":"Option","_tag":"Some","value":[2]}},"emitted":[],"refused":["Inc1:Invalid"]}
  DIVERGES: true

  === Probe 5c: Option(Arr.keyed(Row)).check(a + b <= 10) with disjoint patches ===
  verdict: True
  A->B: {"state":{"items":{"_id":"Option","_tag":"Some","value":[{"id":1,"a":6,"b":0}]}},"emitted":[],"refused":["PatchB:Invalid"]}
  B->A: {"state":{"items":{"_id":"Option","_tag":"Some","value":[{"id":1,"a":0,"b":6}]}},"emitted":[],"refused":["PatchA:Invalid"]}
  DIVERGES: true
  ```
- **Recommended fix:** When unwrapping an `Option` node in `checkedAcross` / `checkedWithin`, inspect `node.checks` (via `checksBeyondKind(node)` or `(node.checks ?? []).length > 0`) on the `Option` wrapper itself; if it carries any check, return `true` / `Option.some(...)` instead of discarding it.

---

### H5. `checkedAcross` / `checkedWithin` for `patch` / `patchWhere` + `removeWhere` gates on `checksBeyondKind`, missing kind, literal, nullability, and `Sets.of` refusals on patched fields

- **Location:** `packages/metakit/src/transitionCommutes.ts:352-356` (`checkedAcross`), `315-320` (`checkedWithin`), `270-285` (`checksAcross`); `packages/metakit/src/transitionWrites.ts:211-227` (`fieldWriteSteady`).
- **Problem:** When a `patch`/`patchWhere` (`deep`, place `['items', '*', field]`) meets a `removeWhere` (`shallow`, place `['items', '*']`), `checkedAcross` computes `refusable = !(deep.passes(raw) && shallow.passes(atShallow))`. Even when `refusable` is `true` (meaning the patched expression is NOT proven to pass the field's Schema `raw`), line 354 only flags the pair if `checkedWithin(raw)` is `true`. Because `checksAcross` uses `checksBeyondKind`, `checkedWithin(raw)` returns `false` for `Schema.Int`, `Schema.Finite`, `Schema.String`, `Schema.Literal(...)`, and `Sets.of(Schema.Int)`. Additionally, `fieldWriteSteady` in `transitionWrites.ts:217` only checks `containsKeyed` and ignores `HoldPlan.Set` (`Sets.of`). Consequently, whenever `patch` writes a value that fails `raw`'s kind, literal, non-nullability, or `Sets.of` check, `Patch -> Remove` refuses `Patch` (`Invalid`) whereas `Remove -> Patch` removes the row first so `Patch` is a no-op and succeeds (`refused: []`), yet `Pairs.commutes` returns `Verdict.True()`.
- **Minimal reproductions (4 variants):**
  1. `Row = Schema.Struct({ id: Schema.Int, a: Schema.Int })`, `PatchA` sets `a: input.a` (`input.a: Schema.Finite`, value `1.5`), `Remove1` removes `id: 1`.
  2. `Row = Schema.Struct({ id: Schema.Int, status: Schema.Literal('open') })`, `PatchStatus` sets `status: 'closed'`, `Remove1` removes `id: 1`.
  3. `Row = Schema.Struct({ id: Schema.Int, name: Schema.String })`, `PatchNull` sets `name: input.name` (`input.name: Schema.NullOr(Schema.String)`, value `null`), `Remove1` removes `id: 1`.
  4. `Row = Schema.Struct({ id: Schema.Int, tags: Sets.of(Schema.Int) })`, `PatchTags` sets `tags: input.tags` (`input.tags: Schema.Array(Schema.Number)`, value `[NaN]`), `Remove1` removes `id: 1`.
- **Quoted probe output:**
  ```text
  === Probe 6: patch(Schema.Int <- Schema.Finite 1.5) + remove(1) ===
  verdict: True
  A->B: {"state":{"items":[]},"emitted":[],"refused":["PatchA:Invalid"]}
  B->A: {"state":{"items":[]},"emitted":[],"refused":[]}
  DIVERGES: true

  === Probe 7b: patch(Sets.of(Int) <- Array(Number) with NaN) + remove(1) ===
  verdict: True
  A->B: {"state":{"items":[]},"emitted":[],"refused":["PatchTags:Invalid"]}
  B->A: {"state":{"items":[]},"emitted":[],"refused":[]}
  DIVERGES: true

  === Probe 9: patch(Literal("open") <- "closed") + remove(1) ===
  verdict: True
  A->B: {"state":{"items":[]},"emitted":[],"refused":["PatchStatus:Invalid"]}
  B->A: {"state":{"items":[]},"emitted":[],"refused":[]}
  DIVERGES: true

  [Probe 13] patch(String <- NullOr(String) null) + remove(1): { verdict: 'True', patchFirstOk: false, removeThenPatchOk: true }
  ```
- **Recommended fix:**
  1. In `checkedAcross` (`transitionCommutes.ts:352-356`), when `nested` is true and `deep.at.length > shallow.at.length` (e.g., `patch` under `removeWhere`), `refusable` alone (`!(deep.passes(raw) && shallow.passes(atShallow))`) means `deep` can be refused by `raw`'s Schema when `shallow` has not removed it — return `Option.some(path)` whenever `refusable` is true, without gating on `checkedWithin(raw)`.
  2. In `fieldWriteSteady` (`transitionWrites.ts:217`), check `containsKeyedOrSet(compiled.value.plan)` (not only `containsKeyed`) so `Sets.of` fields are not treated as unconditionally steady.

---

## Low findings

### L1. `holds('same-operation', ...)` compares `Node.foreignName(opA) === Node.foreignName(opB)` instead of descriptor identity `opA === opB`

- **Location:** `packages/metakit/src/transitionWrites.ts:386-392`.
- **Problem:** Two distinct `Operation.define` descriptors sharing the same `id` and `version` (with different `args`/`returns` Schemas) pass `Node.foreignName(opA) === Node.foreignName(opB)` and return `Verdict.True()` under `RewritePolicy.trusted`. Currently, `Operation.implementations` brands entries by descriptor and rejects duplicate names, so one of the two descriptors always refuses in both orders against a single `foreign` table; still, comparing `opA === opB` directly is tighter and matches `RewritePolicy.verified`'s descriptor-identity model.

### L2. `Pairs.idempotent` is conservative (`Unknown`) on structured-key `Transition.insert`

- **Location:** `packages/metakit/src/transitionWay.ts:112` (`insertOf` / `keyOf`).
- **Problem:** `keyOf(test.args[0]!, present.binder)` only recognizes single-segment `Path` nodes (`segments.length === 1`), so `Transition.insert` on a `Key.by(...)` structured-key list falls back to `Way.set()` and `Pairs.idempotent` returns `Unknown` ("it writes \"items.*.a\", which it also reads"). This is sound (conservative) rather than a soundness defect.
