# Reader Review: `Prove.machine` (`@doeixd/metakit/prove`)

- **Date:** 2026-12-14
- **HEAD commit:** `2263ad0e9`
- **Reader reviewed:** `Prove.machine` (`packages/metakit/src/prove/machine.ts`, with `prove/transition.ts`, `prove/fits.ts`, `prove/shape.ts`, `prove/witness.ts`, `prove/solve.ts`, `prove/evidence.ts`, `prove/patchRows.ts`, and `abstract/stepCheck.ts`)
- **Reference:** `Transition.step` / `Transition.run` (`packages/metakit/src/transitionStep.ts`) and `Machine.dispatch` (`packages/metakit/src/machineRun.ts`)
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

**FAIL — 3 High (soundness), 2 Medium, 2 Low findings.**

| Severity | Count | Summary |
|---|---:|---|
| **High** | **3** | False `PROVED (z3)` (`ok: true`) on transitions that refuse with `Why.Invalid` on admitted state + input (`keysDistinct` on `arr.append(otherList, row)`; `recordFits` on array/set writes when `admitsEveryValue` is true; `copyFits` on struct copies with mismatched leaf types). |
| **Medium** | **2** | Counterexample witness omits `supplied` (reproducer fails with `Why.Supplied` instead of reproducing); `witness.violated` misreports `ensures` failures as `'a check of the state Schema that is no rule'`. |
| **Low** | **2** | `witness.reproducer` uses raw `JSON.stringify` on held values (`Option`, `ReadonlySet`), emitting non-reproducing JS; `EvidenceStore` cache key omits `options.front`. |

- **Total executed:** 51 targeted adversarial probes + 286 generated machines (336 arms, 1,013 concrete step checks) across 9 probe scripts in `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-machine\`.
- **Areas confirmed sound in this pass:** `startChecked` consistency (`Machine.make`, `Machine.states`, `Machine.compose`, `Machine.attach`), `EvidenceStore` isolation across differing state Schemas, delimiter keys (`"a.b"` vs `{ a: { b } }`), `NaN` / `Infinity` / `-0`, safe-integer overflow boundaries, UTF-16 vs code-point text length / NUL / lone surrogates, `Option` / `optionalKey` / `NullOr` direct writes, `Schema.Class`, `BigDecimal`, `BigInt`, `Machine.each` (including nested `Machine.each`), and `Prove.machine` options (`strict`, `pin`, `allowUnknown`).

---

## Detailed Findings

### High

#### H1. `keysDistinct` assumes appended row's key is absent from `state[...target]` even when `arr.append` appends to a different list

- **Location:** `packages/metakit/src/prove/transition.ts:477-517` (`keysDistinct`)
- **Mechanism:** For any write `{ target, value }` where `state[...target]` is a bounded keyed list (`Arr.keyed` with `isMaxLength <= 64`) and `value` is a 2-argument `arr.append(base, row)` with `Node.$is('Path')(row)`, `keysDistinct` adds a Z3 premise asserting that `row`'s key does not match any element of `state[...target]`. It never checks that `base` (`value.args[0]`) is `state[...target]`. When `base` is another list (e.g., `state.backup`, `arr.keep(...)`, or `[]`), `state[...target]` can legitimately contain `row`'s key without triggering `duplicate-key`. Z3 treats that reachable state as unreachable and proves a broken transition.
- **Minimal repro (`probe-03-targeted-bugs.ts`, P2):**
  ```ts
  const Row = Schema.Struct({
    id: Schema.Int.pipe(Expr.refine($ => Bool.and(Num.gte($, 0), Num.lte($, 5)))),
    val: Schema.Int,
  })
  const KeyedRows = Arr.keyed(Row, r => r.id).check(Schema.isMaxLength(2))
  const State = Schema.Struct({
    items: KeyedRows,
    backup: KeyedRows,
    flag: Schema.Int.pipe(Expr.refine($ => Num.gte($, 0))),
  })
  const m = Machine.make({
    state: State,
    transitions: {
      replaceFromBackup: Transition.make({
        state: State,
        input: Schema.Struct({ row: Row }),
        when: ({ state }) => Num.lt(Arr.count(state.backup), 2),
        apply: ({ state, input }) => [
          Transition.set(state.items, Transition.append(state.backup, input.row).value),
          Transition.set(
            state.flag,
            Expr.when(Arr.any(state.items, r => Eq.is(r.id, input.row.id)), {
              then: -1,
              else: 1,
            }),
          ),
        ],
      }),
    },
  })
  ```
- **Reference outcome (`Machine.dispatch`):** On admitted state `{ items: [{ id: 1, val: 0 }], backup: [], flag: 0 }` and admitted input `{ row: { id: 1, val: 0 } }`, refuses with `Why.Invalid` (`the next state is not a value of its Schema at flag`).
- **Reader outcome (`Prove.machine`):** `ok: true`, `status: 'proved'` (`PROVED (z3) replaceFromBackup [z3, metakit-smt-v1]`).

---

#### H2. `recordFits` proves invalid array and set writes (both wrong-type literals and mismatched-element-type array paths) when `admitsEveryValue(info.ast)` is true

- **Location:**
  - `packages/metakit/src/prove/transition.ts:234-238` and `245-250` (`recordFits`)
  - `packages/metakit/src/prove/fits.ts:358-360` (`writtenFits`)
  - `packages/metakit/src/abstract/stepCheck.ts:349-351` (`recordFits` drops Tier 3 gaps when `!allPathsKnown(field, state.fields)`)
- **Mechanism:**
  1. **Held-form literals (`Sets.of(Schema.String)`):** At `prove/transition.ts:236-237`, when `present.held !== undefined`, `recordFits` bypasses `takesExactly(info.ast, field.value)` and calls `writtenFits(present, field, shape)`. Because `present.ast` is unwrapped to `Schema.Array(Schema.String)` and `admitsEveryValue(Schema.Array(Schema.String))` is `true`, `writtenFits` skips `listFits` and returns `[]` (no goals -> vacuously true). Entering a state with `tags: 42` or `tags: [123]` is proved.
  2. **Mismatched array/set expressions (`Array(Int)` / `Sets.of(Int)` -> `Array(String)` / `Sets.of(String)`):** At `prove/transition.ts:245-250`, `recordFits` only checks `isArrayExpr(field, shape)` (whether `field` is *any* array, ignoring element type) and calls `writtenFits(present, field, shape)`, which again returns `[]` whenever `admitsEveryValue(info.ast)` is `true`. Because the source field lives on a union variant (`Machine.states`), `stepCheck.ts:351` splices away Tier 3's type-mismatch gap (`!allPathsKnown(field, state.fields)`). Z3 then proves the transition with no goal for the field.
- **Minimal repros (`probe-04-more-bugs.ts` P8 / P34; `probe-05-patch-and-states.ts` P38; `probe-09-generated-adversarial.ts` A1 #32, #33, #54, #55):**
  ```ts
  // (a) Wrong-type literal into Sets.of(Schema.String)
  const States = Machine.states({
    Idle: {},
    Active: { tags: Sets.of(Schema.String) },
  })
  // from(state.Idle).to(state.Active, () => ({ tags: 42 as any }))   // or [123]

  // (b) Array(Int) or Sets.of(Int) into Array(String) or Sets.of(String)
  const States2 = Machine.states({
    Idle: { nums: Schema.Array(Schema.Int) },
    Active: { tags: Sets.of(Schema.String), strs: Schema.Array(Schema.String) },
  })
  // from(state.Idle).to(state.Active, ({ state }) => ({ tags: state.nums as any, strs: ['ok'] }))
  // from(state.Idle).to(state.Active, ({ state }) => ({ tags: ['ok'] as any, strs: state.nums as any }))
  ```
- **Reference outcome (`Machine.dispatch`):** Refuses with `Why.Invalid` (`the next state is not a value of its Schema at root`) on admitted `start` state and `{}`.
- **Reader outcome (`Prove.machine`):** `ok: true`, `status: 'proved'` (`PROVED (z3)`).

---

#### H3. `copyFits` never checks leaf type compatibility when copying a struct whole, causing false proofs on `Machine.states` transitions

- **Location:**
  - `packages/metakit/src/prove/transition.ts:105-131` (`copyFits`)
  - `packages/metakit/src/abstract/stepCheck.ts:349-351` (Tier 3 gap drop on union-variant source paths)
- **Mechanism:** `copyFits` checks only `(source.sort === 'struct') !== (info.sort === 'struct')` and `source.absent.none !== info.absent.none`. It never checks that leaf fields have compatible types (`source.sort === info.sort` or compatible array element schemas). It then delegates to `writtenFits({ ...info, nullWrite: 'fits' }, read, shape)` (line 129), which only emits numeric/text bounds or literal-set membership — returning `[]` for unconstrained `Schema.String`, `Schema.Boolean`, `Schema.Number`, `Schema.Array(Schema.String)`, and `Sets.of(Schema.String)`. In a `Machine.states` transition (where `stepCheck.ts:351` drops Tier 3's gap for union-variant paths), Z3 receives no goal for the mismatched leaf and proves the transition.
- **Minimal repro (`probe-07-copyfits-2states.ts` P45a/b/c/f; `probe-09-generated-adversarial.ts` A2, 15 pairs):**
  ```ts
  const States = Machine.states({
    Idle: { src: Schema.Struct({ x: Schema.Int }) },
    Active: { dst: Schema.Struct({ x: Schema.String }) },
  })
  const m = Machine.make({
    states: States,
    start: ({ state }) => state.Idle({ src: { x: 42 } }),
    transitions: ({ state, from }) => ({
      go: from(state.Idle).to(state.Active, ({ state: s }) => ({ dst: s.src as any })),
    }),
  })
  ```
  Also reproduces for `Boolean -> Number`, `Int -> Boolean`, `String -> Boolean`, `Finite -> String`, `Finite -> Boolean`, `Array(Int) -> Array(String)`, `Array(Int) -> Sets.of(String)`, `Array(Int) -> String`, `Array(Int) -> Boolean`, `Array(String) -> String`, `Array(String) -> Boolean`, `Int -> Array(String)`, `String -> Array(String)`, `Boolean -> Array(String)`, `Finite -> Array(String)`.
- **Reference outcome (`Machine.dispatch`):** Refuses with `Why.Invalid` (`the next state is not a value of its Schema at root`) on admitted `start` state `{ _tag: 'Idle', src: { x: 42 } }`.
- **Reader outcome (`Prove.machine`):** `ok: true`, `status: 'proved'` (`PROVED (z3)`).

---

### Medium

#### M1. `Replay` and `WitnessReport` omit `supplied`, so counterexample reproducers for transitions with `supplied` fail to reproduce

- **Location:** `packages/metakit/src/prove/transition.ts:575-599`, `packages/metakit/src/prove/witness.ts:305-337`, `packages/metakit/src/prove/machine.ts:65-74`
- **Mechanism:** `solveTransition` passes `supplied` to `Transition.run(tr, before, input, supplied)` to verify the counterexample, but stores only `{ before, input, after }` in `Replay`. `WitnessReport` has no `supplied` field, and `reproducer` formats `Transition.run(${tag}, ${JSON.stringify(before)}, ${JSON.stringify(input)})` without `supplied`.
- **Repro (`probe-01-targeted-soundness.ts` P6; `probe-09-generated-adversarial.ts` A5, 10 cases):**
  - Transition `shift` with `supplied: { delta: Schema.Int }` updating `state.x` (`>= 0`) to `state.x + supplied.delta`.
  - `Prove.machine` reports `status: 'refuted'`, `witness: { before: { x: 0 }, input: {}, after: { x: -1 }, violated: ['(x >= 0)'], reproducer: 'Transition.run(shift, {"x":0}, {})' }`.
  - Running `Transition.run(shift, { x: 0 }, {})` fails with `Why.Supplied` (`a supplied value is not a value of its Schema`) instead of reproducing `Why.Invalid`.

---

#### M2. `witnessReport` misreports `ensures` violations as `'a check of the state Schema that is no rule'`

- **Location:** `packages/metakit/src/prove/witness.ts:321-337` (`witnessReport`), `packages/metakit/src/prove/machine.ts:155`
- **Mechanism:** `witnessReport` checks only `Expr.refinementsOf(stateSchema)` against `after`. When a transition's `after` state satisfies `stateSchema` completely (`Schema.is(stateSchema)(after) === true`) but violates its `ensures` postcondition, `broken` is empty and `witness.violated` falls back to `['a check of the state Schema that is no rule']`.
- **Repro (`probe-01-targeted-soundness.ts` P5; `probe-09-generated-adversarial.ts` A5, 10 cases):**
  - `State = Schema.Struct({ x: Schema.Int })`, `dec` sets `x := x - 1` with `ensures: ({ state, next }) => Num.gt(next.x, state.x)`.
  - `Prove.machine` reports `status: 'refuted'`, `violated: ["a check of the state Schema that is no rule"]`, even though `stateSchema` has no checks and admits `after = { x: -1 }`.

---

### Low

#### L1. `witnessReport.reproducer` serializes held values (`Option`, `ReadonlySet`) via raw `JSON.stringify`

- **Location:** `packages/metakit/src/prove/witness.ts:335`, `packages/metakit/src/prove/machine.ts:68-72`
- **Details:** For a state with `Schema.Option(Schema.Int)` and `Sets.of(Schema.String)` (`probe-01-targeted-soundness.ts` P12), `witness.before` in memory is admitted by `stateSchema`, but `witness.reproducer` emits `Transition.run(breakX, {"x":0,"opt":{"_id":"Option","_tag":"None"},"tags":{}}, {})`, where `tags: {}` is not a `ReadonlySet` and `opt` is a plain object rather than an `Option`.

#### L2. `Prove.machine` `EvidenceStore` key omits `options.front`

- **Location:** `packages/metakit/src/prove/machine.ts:137-146`
- **Details:** `throughStore`'s `assumptions` includes `{ timeoutMs }` but omits `options?.front`. A proof cached under one front pipeline is reused even if a different `options.front` is passed. (Low because standard front pipelines are semantics-preserving.)

---

## Probes Run & Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-machine\` before execution and run via `npx tsx <file>` from `C:\Users\Patrick\ui-sdk-work`.

| Script | Scope | Executed | Findings |
|---|---|---:|---|
| `probe-01-targeted-soundness.ts` | Delimiter keys (`"a.b"`), `ensures` witness, `supplied` witness, `Machine.each` (`dec`/`safeDec`/`rekey`/outer sum), `Option`+`Sets.of` witness | 7 cases | **M1** (P6), **M2** (P5), **L1** (P12); P3/P4/P10/P11 OK |
| `probe-02-deep-soundness.ts` | `EvidenceStore` isolation/reuse, `Machine.states` + child, `NaN`/`-Infinity`/`-0`, `MAX_SAFE_INTEGER`, UTF-16 emoji/surrogate/NUL, `Option`/`optionalKey`/`NullOr`, `Schema.Class`, `BigDecimal`, `BigInt`, `Machine.attach` | 10 cases | All 10 OK (sound / undecided where expected) |
| `probe-03-targeted-bugs.ts` | `keysDistinct` on `arr.append(otherList, row)`, `copyFits` (`Expr.refine`, `NaN`, `Array(PosInt)`, `Sets.of`), `unionFits` (`Number`/`Finite` -> `Union(Int, String)`), `strict`/`pin` options | 7 cases | **H1** (P2); P23–P28 OK |
| `probe-04-more-bugs.ts` | `Machine.states` `recordFits` with `Keyed` (`qty=0`, duplicate key) & `Sets.of(String)` (`42`, `[123]`), direct `Sets.of(String)` writes (Tier 3 & Z3) | 7 cases | **H2** (P8-activateBadSetLit, P8-activateBadSetElem, P34); P8-activateBadQty, P8-activateDupKey, P29, P30 OK |
| `probe-05-patch-and-states.ts` | `Machine.states` + `Machine.each` + `choose`/`otherwise`, nullable `when`, `Transition.patchWhere` on `optionalKey`, direct `Array(Int)` -> `Sets.of(String)`/`Array(String)`, `Machine.states` `rec.make` `Array(Int)` -> `Sets.of(String)`/`Array(String)` | 6 cases | **H2** (P38: both `badSetPath` and `badArrPath` falsely proved); P32, P33, P35, P36, P37 OK |
| `probe-06-copyfits-and-more.ts` | Multi-state `Machine.states` `copyFits` & direct `Transition.set` struct copy | 7 cases | All 7 OK (undecided because multi-variant differing `box` field bypassed `readVariants`) |
| `probe-07-copyfits-2states.ts` | 2-state `Machine.states` `copyFits` (`Int->String`, `Bool->Number`, `Arr(Int)->Arr(String)`, `Finite->Int`, `Number->Finite`, `Arr(Int)->Sets.of(String)`, `Expr.refine`) | 7 cases | **H3** (P45a, P45b, P45c, P45f falsely proved); P45d, P45e, P45g OK |
| `probe-08-generated-search.ts` | Seeded (`20261214`) generated search: 60 arith/invariant/`If`/`ensures` machines, 40 `Machine.states` (arith/opt/child/set), 30 keyed `Transition.patch` machines, 20 `Machine.attach` machines | 150 machines, 200 arms (74 proved, 45 refuted, 81 undecided), 908 step checks | 0 disagreements |
| `probe-09-generated-adversarial.ts` | Seeded (`987654321`) adversarial search: 56 `Machine.states` direct field-type pairs, 30 `Machine.states` struct-wrapped `copyFits` pairs, 10 nested `Machine.each`, 20 edge-value machines (`NaN`/`-0`/`Infinity`/`MAX_SAFE_INTEGER`/NUL/surrogate/emoji/delimiter), 20 `ensures`+`supplied` machines | 136 machines, 136 arms (34 proved, 23 refuted, 79 undecided), 105 step checks | 39 disagreements: 19 `FALSE-PROOF-INVALID` (**H2** × 4, **H3** × 15), 10 `WITNESS-REPLAY-NOT-INVALID` (**M1**), 10 `WITNESS-VIOLATED-WRONG-MSG` (**M2**) |
