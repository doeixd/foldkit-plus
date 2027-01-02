# Second design review of commit A of row 304 (Gemini, 2026-12-21)

The reviewer was `gemini-4-neon-high`. It was given the note as revised after [the first review](./design-review-equality-a-gemini-2026-12-21.md) and ran nothing: every counterexample is reasoned from source. Codex has not reviewed A yet.

## What the author checked

| Finding | Checked how | Result |
| --- | --- | --- |
| A2-1, the prover's premise | read `prove/transition.ts` | Holds. With no structural precondition both lengths are 0, so every write is skipped before `holdWriteGoals`; `holdElementGoals` asks of an element only whether it is null, never of its fields |
| A2-2, the compiled hold of `Key.by` | read `compileLower.ts`, `passes/held.ts`, `applyKeyedPlan` | The three facts it rests on hold: only a plan that is `Keyed` at its top is matched, a structured plan is refused when printed, and the row plan runs before the keys are asked. Its programs were not run: they are of a state after A |
| A2-3, a known list as the literal of its rows | read `ops/sameAnswer.ts`, `conformance.ts` | Holds: the conformance check compares with a referee that tells a list from its rows, so it would refuse the residual the note asks for |
| A2-4, an empty `Array` hold plan | read `writeHoldsCodec.ts`, `recSchema.ts`, `artifactDecode.ts`, `applyArrayPlan` | Holds: the decoder refuses the empty plan, `rec.make` would carry it, and the plan's loop reads every element |
| A2-5, lists known in part | probe, and read `ops/folds.ts`, `ops/rows.ts`, `machineEachFold.ts` | **Holds today, before A.** Over `Keyed.partial(Lines, [{ id: 1, n: 1 }])`, `Compile.expr` answers false to "any row of id 2" and true to "every row has id 1", where `Expr.evalResult` refuses; over the same list given by `Expr.opaque`, evaluation itself answers `every`, `any` and `count` |
| A2-6, the module's layer and four callers | read `loweredTable.ts`, `keyedTable.ts`, `loweredOps.ts`, `loweredStructured.ts`, `compileNode.ts`, `ops/folds.ts` | Holds for the reader's five operations and the four callers. The bundle limits it names were not run |
| A2-7, forged marks | probe | Holds, and is fixed by a commit of its own, before A: a value is a list only where this copy made it |
| A2-8, missing test rows | read | Taken |

What changed is "A in detail" in [the note](../../metakit-equality-congruence-DESIGN.md).

## The review as given

**Verdict:** rework

### Findings

**A2-1 — High**
- **Location:** [transition.ts], [transition.ts], [transition.ts], [fits.ts]
- **Counterexample (reasoned from source):** Point 6 ("The goals of the `Hold` stages, each write's own included, are asked without the premise; the goals of the `Written` stage keep it") does not close A1 in `prove/transition.ts` for two structural reasons.
  1. `earlyStages` skips every write once `reachSoFar.length === reachAll.length` (`prove/transition.ts:920`). On any transition without `Variant`/`InsideOption`/`MissingParent` preconditions — including both A1 counterexamples — `reachAll` is empty, `earlyStages` is empty, `holdWriteGoals` is never called, and every `Hold` null-refusal goal sits only inside `fits()` in `writtenGoals` (`prove/transition.ts:938`), which still receives `keysDistinct()`. The same skip drops the last write's `Hold` goals even when earlier writes have preconditions.
  2. Even if `holdWriteGoals` is run for every write without `keysDistinct()`, `holdListGoals` (`prove/transition.ts:601-670`) checks only `absenceOf(rest)` on the appended element (`prove/transition.ts:659`) and never recurses into the row's fields. On A1's second counterexample (`State = Struct({ lines: Arr.keyed(Struct({ id: Int, qty: Int }), r => r.id).pipe(isMaxLength(2)) })`, `Input = Struct({ row: Struct({ id: Int, qty: NullOr(Int) }) })`, guard `Arr.any(state.lines, r => Eq.is(r.id, input.row.id))`, write `lines := Arr.append(state.lines, input.row)`), `holdListGoals` emits `[]` because `input.row` itself is non-null; `input.row.qty !== null` exists only in `writtenFits` (`writtenGoals`), where `keysDistinct()` contradicts the guard and still yields vacuous `Verdict.True` while `Transition.step` fails `Hold` with `Why.Invalid`. The same gap hits `arr.with` and `rows.patch` setting a non-nullable row field to `null`.
- **Change:** In `prove/transition.ts`, always emit a premise-free `Hold` stage for every write `0..n-1` (do not skip on `reachSoFar.length === reachAll.length`), and either extend `holdListGoals` (for `arr.append`, `arr.with`, `rows.patch`, and literals) to emit every nested row-field `nullRefused` goal without `keysDistinct()`, or omit `keysDistinct()` whenever any write up to and including that keyed append can fail `Hold` with `nullRefused` on a row or earlier write.

**A2-2 — High**
- **Location:** [compileLower.ts], [held.ts], [loweredStructured.ts], [writeHolds.ts]
- **Counterexample (reasoned from source):** Point 5's compiled hold for `Key.by` ("rebuilds from the table the place holds") breaks reference/compiled agreement in three cases:
  1. **Null or absent previous value at the place:** `State = Struct({ src: Arr.keyed(Row, Key.by(r => [r.a, r.b])), dst: NullOr(Arr.keyed(Row, Key.by(r => [r.a, r.b]))) })` (or `Option`, `optionalKey`, or a union variant switch), starting at `{ src: Keyed([{ a: 1, b: 1 }]), dst: null }`. For `dst := Arr.append(state.src, { a: 1, b: 1 })`, the reference step calls `HoldPlan.Keyed.keyed` and refuses `Why.Evaluation(Refusal('duplicate-key', at: 'keyed'))`, whereas a compiled hold reading `s.dst` finds `null` (no table to rebuild from) and either stores the plain array (failing `Written` as `Why.Invalid`) or throws `ill-typed`. Worse, for `dst := Arr.with(Arr.append(state.src, { a: 1, b: 1 }), 1, { a: 2, b: 2 })`, the inner append falls back to a plain array and `arr.with` fixes the duplicate key, so the reference step **succeeds** while the compiled hold has no table at `s.dst` and fails. The same happens on a single `NullOr(Key.by)` field when Write 0 sets `lines := null` and Write 1 writes `lines := Arr.append(state.lines, ...)`.
  2. **Row-plan order:** On `State = Struct({ lines: Arr.keyed(Struct({ a: Int, b: Int, qty: Int }), Key.by(r => [r.a, r.b])) })` with `input.row = { a: 1, b: 1, qty: null }` duplicating an existing key, reference `applyKeyedPlan` (`writeHolds.ts:478-482`) runs `holdRows` before `keyed(held.rows)` and refuses `Why.Invalid` (`origin: Write(['lines'])`). Rebuilding from the table without running `rowPlan` first (since `passes/held.ts:106` refuses structured `Keyed` in `printableHoldPlan`) refuses `Why.Evaluation(duplicate-key)` instead.
  3. **Wrapped or nested `Key.by`:** `compileLower.ts:233` matches only top-level `holdPlan._tag === 'Keyed'`; `NullOr(Key.by)` wraps it in `HoldPlan.Absence`, and `Option(Key.by)` or struct fields wrap it in `Option`/`Fields`, hitting `passes/held.ts:106`.
- **Change:** In `compileLower.ts` and `passes/held.ts`, either refuse lowering by name (rule 33) whenever a write's `Key.by` target may lack a prior table at `Hold` time (nullable/optional/variant/nested or written earlier in the same step) and run `rowPlan` before `previous.rebuild(heldRows)` when a prior table is guaranteed, or lower structured holds with a selector-based builder (matching `loweredWrittenTable.ts:123`'s `madeByKeyBy` check) that runs `rowPlan` first.

**A2-3 — High**
- **Location:** [sameAnswer.ts], [conformance.ts], [conformance.ts], [residualize.ts], [judge.ts], [residualJudge.ts], [nodeKey.ts], [compileHeld.ts]
- **Counterexample (reasoned from source):** Point 7 ("A known list in a residual is the literal of its rows") directly contradicts "Not taken from the review" (keeping `isHeldList` in `ops/sameAnswer.ts:38` until Commit G).
  1. For `expr = $.lines` (or `Arr.move($.lines, 'id', $.x, 0)`, or `Arr.keep($.lines, r => Eq.is(r.v, $.x))`) with `env = { lines: Keyed.make(Lines, [{ id: 1, v: 1 }]), x: 1 }` and `partial = { lines: env.lines }`: `evalNode(expr, env)` returns `Keyed` (`isHeldList === true`), while under Point 7 `residualizeNode(expr, partial)` emits `Node.Lit({ value: [{ id: 1, v: 1 }] })`, so `evalNode(residual, env)` returns a plain array (`isHeldList === false`). `conformance.ts:106` and `conformance.ts:266` (`sameOutcome` -> `sameAnswer`) then fail because `oneForm` (`ops/sameAnswer.ts:38`) returns `false`.
  2. `settleNode($.lines, partial)` (`ops/judge.ts:174`) still returns `Settled.Known({ value: Keyed })`, disagreeing with `residualSettled($.lines, partial)` (`residualJudge.ts:62`) under `sameAnswer` and `Equal.equals`.
  3. Changing `Node.Lit({ value: keyed })` to `Node.Lit({ value: rows })` changes `Node.key` (`nodeKey.ts:76`) from `ref#N` to JSON-shaped `[{"id":...}]` for flat rows, but a shallow `toArray()` leaves any nested `Keyed` inside a row as a `Keyed`, so `plainLiteral` (`compileHeld.ts:55`) still refuses `Compile.expr(Expr.residualize(...))` as `'formless'` and `Node.key` still holds `ref#N`. Also `ops/residualize.ts` emits `Lit` at four sites (`Path` L212, `Call` L346, `Opaque` L442, `Rows` L470 / `ops/partialRows.ts:234`), not only `Path`.
- **Change:** Remove the `isHeldList` branch from `oneForm` in `ops/sameAnswer.ts:38` in Commit A (keeping the `Set` and `Option` branches until G; A's own contract is that no operator can distinguish a `Keyed` from its rows), recursively unhold nested vouched tables in every residual `Lit` (`Path`, `Call`, `Opaque`, `Rows`), and align `ops/judge.ts` / `ops/partialRows.ts` so `settleNode` and `residualSettled` agree.

**A2-4 — High**
- **Location:** [writeHoldsOf.ts], [writeHoldsCodec.ts], [artifactDecode.ts], [recSchema.ts], [writeHolds.ts], [writeHolds.ts], [loweredHold.ts]
- **Counterexample (reasoned from source):** Point 4 ("a place whose elements need no conversion has no plan. Such a place gets one, whose only work is to ask whether the value is a table") breaks three consumers of `writePlanOf` / `HoldPlan.Array` if `arrayPlanOf` (`writeHoldsOf.ts:103-112`) emits `HoldPlan.Array({ elements: [], rest: Option.none() })`:
  1. `writeHoldsCodec.ts:261` explicitly rejects an empty `Array` descriptor (`if (elements.every(el => el === null) && rest.value === null) return Option.none()`), breaking `Artifact.decode` for every `Rec.make` / `Transition.replace` over a struct with a plain array field.
  2. Before Commit F deletes `FieldHoldKey`, `ops/recSchema.ts:341` attaches `writePlanOf(type, [])` onto every `rec.make` field spec tuple. For `Schema.NullOr(Schema.Array(Schema.String))` (where `writePlanOf` previously returned `Option.none()`), `rec.make` now acquires a 4-tuple hold descriptor, changing `Node.key` and `Artifact.fingerprint` (`nodeKey.ts:68`) and causing `artifactDecode.ts:407` to reject any `Rec.make(LocalStruct, { tags: ['a'] })` whose `LocalStruct` is not in `rootAst`/`options.result.ast` (`carries a hold descriptor with no matching receiver Schema`).
  3. `writeHolds.ts:494-511` and `loweredHold.ts:253-270` loop `0..value.length - 1` unconditionally on `HoldPlan.Array`, turning every write of an unchanged 100,000-element plain array from O(1) into an O(n) scan (identity of the unchanged array survives because `next` stays `undefined`, so `next ?? value` returns `value`, only the cost regresses). And `applySetPlan` (`writeHolds.ts:325`) still checks only `Array.isArray` and `instanceof Set`, not vouched tables.
- **Change:** Update `writeHoldsCodec.ts:261` to accept empty `Array` descriptors, allow `artifactDecode.ts:385-415` to hydrate a plain empty `Array` descriptor without requiring a receiver struct (or emit the empty `Array` plan only in `writePlanOf`, not `compileHoldPlan`, and omit it from `FieldHoldKey` in `recSchema.ts` until F removes `FieldHoldKey`), add an O(1) fast path `if (elements.length === 0 && rest === undefined) return value` for plain arrays in both `writeHolds.ts:applyArrayPlan` and `loweredHold.ts`, and read vouched tables through the one list module in `applySetPlan` (`writeHolds.ts:325`).

**A2-5 — High**
- **Location:** [loweredCopy.ts], [loweredRows.ts], [folds.ts], [machineEachFold.ts], [machineEachFold.ts], [rows.ts], [eval.ts]
- **Counterexample (reasoned from source):** Point 3 names only three refusal sites for part-known lists (`ops/eval.ts`, `logicalDomain.ts`, `ops/rows.ts`), leaving four entrances open:
  1. **`Compile.expr` never checks `whole`:** `Keyed.partial(Lines, [{ id: 1 }])` is vouched (`readerOf` returns `keyedReader`). In `Compile.expr(Arr.any($.state.lines, r => Eq.is(r.id, 2)))` or `Compile.expr(Arr.append($.state.lines, { id: 1 }))`, `loweredCopy.ts:reads` passes it straight through `readOnce.copyRead`, and `loweredRows.ts:keyedRows` / `appendKeyed` answers `false` or falls back to a whole plain array `[{ id: 1 }, { id: 1 }]`, while reference `Expr.evaluate` refuses `unsupported` at `'path'`.
  2. **`ops/folds.ts:99-103` (`probe`) runs before `elementsOf` (`ops/rows.ts`):** For `Arr.every(Node.Lit({ value: Keyed.partial(Lines, [{ id: 1 }]) }), r => Eq.is(r.id, 1))`, `probe` does not check `source.whole`, evaluates `list.size > one.length ? false : result`, and returns `true` even though unknown rows exist; `Arr.patch` with a duplicate key falls back to a whole plain array.
  3. **`machineEachFold.ts:185-200, 585-620` (`eachGuardFold`, `eachPatchFold`) never call `elementsOf`:** both dispatch on `isHeldList(source)` and `listElements(source)` without checking `whole`.
  4. **Direct `Node.Lit({ value: partial })` / `Node.apply` into list operators (`arr.count`, `arr.append`, `eq.in`, `set.*`, `rec.make`):** bypasses all three named sites and turns `Keyed.partial` into a plain array on fallback.
  Note on `judge`/`residualize`/`can`: refusing `!whole` in `ops/eval.ts`, `logicalDomain.ts`, and the one list module does **not** break them because `lookupRead` (`ops/partial.ts:349, 419`) already returns `Option.none()` for `!value.whole` and `partialRows` / `eachGuardFold.judge` read `Keyed.partial` through `lookupHeld` (`raw = true`). However, `ops/rows.ts:76` (`elementsOf`) should propagate `whole: list.whole` in `Elements.Held` rather than refusing unconditionally, so `fold.evaluate` (`ops/folds.ts:107`) refuses `unsupported` while `partialRows` (`ops/partialRows.ts:142`) still handles `Node.Lit(partial)` with `whole: false`.
- **Change:** Refuse `!whole` (`unsupported`) inside the one list module's whole-list operations, in `loweredCopy.ts:reads` / `loweredBase.ts:at` (matching `ops/eval.ts:154, 199`), and in `ops/folds.ts:99` (`probe`) and `machineEachFold.ts:185, 585`; expose a dedicated partial-rows reader exclusively for `ops/partialRows.ts` and `machineEachFold.ts:judge`; pass `whole` through `Elements.Held` in `ops/rows.ts:76`.

**A2-6 — High**
- **Location:** [loweredTable.ts], [keyedTable.ts], [keyedList.ts], [loweredObservedTable.ts], [compileNode.ts], [loweredOps.ts], [loweredOps.ts], [loweredStructured.ts], [folds.ts], [entry-closures.test.ts], [metakitBudgets.test.ts], [metakitBudgets.test.ts]
- **Counterexample (reasoned from source):** Point 1 leaves two architectural constraints unspecified and misses four term callers:
  1. **Small-page closure (Rule 14) and `Keyed` vs `KeyedTable` preservation:** `entry-closures.test.ts:87, 98` and `metakitBudgets.test.ts:2741` forbid unkeyed pages (`counterLowered`, `cartLowered`, `step`, `load`) from bundling any `keyed*` module and forbid `./lowered` from bundling Effect or `keyedList`. If the one list module imports `keyedTable.ts`, every unkeyed operator pulls `keyedTable`/`keyedIndex`/`keyedTree` into every page; if it constructs `KeyedTable` directly, reference operators return `KeyedTable` instead of `Keyed`, failing `isKeyed` (`keyedParse.ts:34`), `isHeldList` (`wholeCheck.ts:334`), and `keyedByRows`. Today `TableReader` (`loweredTable.ts:21-43`) has only 5 methods (`rows`, `held`, `since`, `replace`, `rebuild`), `tableReader.replace` (`keyedTable.ts:112`) assumes the key did not change, and `tableReader.rebuild` / `keyedReader.rebuild` throw incompatible `Refusal` classes on key failure.
  2. **Unnamed term callers:** (a) `loweredOps.ts:76, 88, 286, 294` (`isIn`, `among`, `elementOf`, `record`) still check `isArray(...)`, so a `KeyedTable` reaching `eq.in`/`eq.among` via an untyped or `Schema.Unknown` path in `Compile.expr` (where `compileNode.ts:656`'s `keyedSourceOf` returns `NONE_KEYED`) throws `ill-typed` while reference answers a boolean; (b) `compileNode.ts:512` (`isList` for `structured !== undefined`) checks only `isTable(listVar)`, skipping `rowHold` on a chained structured append after a plain-array fallback; (c) `loweredStructured.ts:14` (`tableOf`) throws `ill-typed` on any plain array returned by an inner fallback in `rows`, `append`, `replace`, `remove`, `rekeyed`, `move`, and `setAt`; (d) `ops/folds.ts:278-284` (`writeFields` schema-less nested keyed rebuild inside `patchFold`) still calls strict `inner.rebuild(value)` directly instead of falling back to plain array `value`.
- **Change:** Put the one list module at the `loweredTable.ts` leaf layer (importing only `loweredTable.ts` and `platform.ts`, zero `keyed*` and zero Effect), dispatching through an extended `TableReader` (`whole`, `length`, `at`, `get`, `keyOf`, `append`, `setAt`, `replace` handling key changes, `remove`, `move`, `rebuild` returning `undefined` on any of the four key refusals, implemented by `keyedReader`, `tableReader`, and `selectorReader` in `loweredObservedTable.ts`). Route `loweredOps.ts` (`isIn`, `among`, `elementOf`, `record`), `compileNode.ts:512`, `loweredStructured.ts`, and `ops/folds.ts:writeFields` through it.

**A2-7 — High**
- **Location:** [nodeText.ts], [nodeText.ts], [nodeText.ts], [nodeText.ts], [nodeText.ts], [nodeText.ts], [loweredBase.ts], [logicalDomain.ts], [logicalDomain.ts], [eval.ts], [partial.ts], [compileScope.ts], [compileRows.ts], [keyedParse.ts], [keyedList.ts], [keyedList.ts], [foreignCall.ts], [admitted.ts], [kind.ts]
- **Counterexample (reasoned from source):** Moving only the new list module to `readerOf` leaves Point 2 ("a subclass of `Keyed`, a proxy of one, and a table another copy made" are refused) broken in two ways:
  1. **Forged `HeldListId`/`TableId` and `Keyed` subclasses still run methods outside the list module:** `Eq.is(forged, [{ id: 1 }])` hits `nodeText.ts:28, 252` (`HeldListId in value`) and `loweredBase.ts:154` (fallback to `value.toArray()` when `readerOf` is `undefined`); `Expr.opaque(..., () => forged)` and Schema-free paths hit `logicalDomain.ts:116, 212-222` (`isTable || hasOwn(HELD_LIST_ID)` calling `toArray()` and `rebuild()`); `ops/eval.ts:99, 152` skips `checkLeafReadable` and runs `forged.at(0)`; `compileScope.ts:172` (`holdKeyedHelper`) calls `v.toArray()` without `readerOf`; and `class Evil extends Keyed { override toArray() { return [{ id: 999 }] } }` passes `isKeyed(evil)` (`#keyed in evil` is true while `readerOf(evil)` is `undefined`), so `Schema.decodeUnknownSync(Arr.keyed(...))(evil)` (`keyedParse.ts:34-44`) accepts and returns an unvouched `Keyed` that operators then refuse as `ill-typed`.
  2. **`Keyed.fromTable(table)` (`keyedList.ts:389-393`) silently returns an unvouched `Keyed`:** When given a `KeyedTable` built by another bundle copy of `@doeixd/metakit/lowered` (or hand-constructed via `new KeyedTable`), `fromTable` calls `new Keyed(table.keyField, table.index, table.tree, table.structured)`. Because `madeTogether(table.tree, table.index)` is `false` in this copy, `vouchIfMade` does not vouch it, so `fromTable` returns a `Keyed` with `readerOf === undefined` whose every derived `.append()` also stays unvouched (`sourceOf(k).made === false`) and is refused `ill-typed` everywhere.
- **Change:** Gate `nodeText.ts`, `loweredBase.ts:tableRows`, `logicalDomain.ts`, `ops/eval.ts`, `ops/partial.ts`, `ops/foreignCall.ts`, `ops/admitted.ts`, `ops/kind.ts`, `compileScope.ts:holdKeyedHelper`, `compileRows.ts:509`, and `keyedParse.ts:34` on `readerOf(value) !== undefined` (no fallback to `HeldListId in value` or dynamic `.toArray()`). Reject subclassing in `Keyed` (`if (new.target !== Keyed) throw ...`) and require `readerOf(table) !== undefined` in `Keyed.fromTable` (throwing a clear error instead of returning an unvouched `Keyed`).

**A2-8 — Low**
- **Location:** [metakit-equality-congruence-DESIGN.md] ("Order inside A")
- **Counterexample (reasoned from source):** The test list in "Order inside A" omits `eq.in` (lists only `among`), `arr.include` / `arr.exclude` (including no-op identity on `raw === null`), `rec.make` and `arr.append`'s record form with an empty keyed list as field spec, `Compile.expr` on `Keyed.partial`, forged `HeldListId`/`TableId` and `Keyed` subclasses against `Eq.is`/`Opaque`/`decode`, `Key.by` writes onto a `null` prior place and with a `null`-refusing row plan, and `conformance.ts` residual equality on a keyed list.
- **Change:** Add those rows to "Order inside A" before the switch commit.

### THE LIST OF FILES YOU READ

- `docs/design/metakit-equality-congruence-DESIGN.md` (working tree)
- `docs/design/metakit/probes/design-review-equality-a-gemini-2026-12-21.md`
- `docs/design/metakit/decisions/302.md`
- `packages/metakit/tsdown.config.ts`
- `packages/metakit/src/abstract/fits.ts`
- `packages/metakit/src/abstract/lists.ts`
- `packages/metakit/src/abstract/stepCheck.ts` (HEAD)
- `packages/metakit/src/abstract/values.ts`
- `packages/metakit/src/artifactDecode.ts`
- `packages/metakit/src/bundle.ts`
- `packages/metakit/src/bundleSlots.ts`
- `packages/metakit/src/can.ts`
- `packages/metakit/src/compile.ts`
- `packages/metakit/src/compileHeld.ts`
- `packages/metakit/src/compileJsPipeline.ts`
- `packages/metakit/src/compileLower.ts`
- `packages/metakit/src/compileMigration.ts`
- `packages/metakit/src/compileNode.ts`
- `packages/metakit/src/compileRows.ts`
- `packages/metakit/src/compileScope.ts`
- `packages/metakit/src/compileStep.ts`
- `packages/metakit/src/conformance.ts`
- `packages/metakit/src/historyReplay.ts`
- `packages/metakit/src/hostBatch.ts`
- `packages/metakit/src/interpreterLoad.ts`
- `packages/metakit/src/interpreterPrepare.ts` (HEAD)
- `packages/metakit/src/keptDelta.ts`
- `packages/metakit/src/keptPositions.ts`
- `packages/metakit/src/keyedCopy.ts`
- `packages/metakit/src/keyedIndex.ts`
- `packages/metakit/src/keyedList.ts`
- `packages/metakit/src/keyedParse.ts`
- `packages/metakit/src/keyedTable.ts`
- `packages/metakit/src/keyedTerms.ts`
- `packages/metakit/src/keyedTree.ts`
- `packages/metakit/src/logicalDomain.ts`
- `packages/metakit/src/lowered.ts`
- `packages/metakit/src/loweredBase.ts`
- `packages/metakit/src/loweredCopy.ts`
- `packages/metakit/src/loweredHold.ts`
- `packages/metakit/src/loweredKey.ts`
- `packages/metakit/src/loweredObserved.ts`
- `packages/metakit/src/loweredObservedTable.ts`
- `packages/metakit/src/loweredOps.ts`
- `packages/metakit/src/loweredRefusal.ts`
- `packages/metakit/src/loweredRows.ts`
- `packages/metakit/src/loweredScreen.ts`
- `packages/metakit/src/loweredStructured.ts`
- `packages/metakit/src/loweredTable.ts`
- `packages/metakit/src/loweredWrittenTable.ts`
- `packages/metakit/src/machineEachFold.ts` (HEAD)
- `packages/metakit/src/mutantEquivalenceGoals.ts`
- `packages/metakit/src/nodeKey.ts`
- `packages/metakit/src/nodeOps.ts`
- `packages/metakit/src/nodeText.ts`
- `packages/metakit/src/ops/admitted.ts`
- `packages/metakit/src/ops/arrAt.ts`
- `packages/metakit/src/ops/arrIndex.ts`
- `packages/metakit/src/ops/arrKeyed.ts`
- `packages/metakit/src/ops/arrOps.ts`
- `packages/metakit/src/ops/eq.ts`
- `packages/metakit/src/ops/eval.ts`
- `packages/metakit/src/ops/folds.ts`
- `packages/metakit/src/ops/foreignCall.ts`
- `packages/metakit/src/ops/judge.ts`
- `packages/metakit/src/ops/kind.ts`
- `packages/metakit/src/ops/leftover.ts`
- `packages/metakit/src/ops/partial.ts`
- `packages/metakit/src/ops/partialRows.ts`
- `packages/metakit/src/ops/rec.ts`
- `packages/metakit/src/ops/recSchema.ts`
- `packages/metakit/src/ops/residualize.ts`
- `packages/metakit/src/ops/rows.ts`
- `packages/metakit/src/ops/sameAnswer.ts`
- `packages/metakit/src/ops/set.ts`
- `packages/metakit/src/passes/held.ts`
- `packages/metakit/src/pathRemove.ts`
- `packages/metakit/src/pathStore.ts`
- `packages/metakit/src/prove/fits.ts`
- `packages/metakit/src/prove/implements.ts`
- `packages/metakit/src/prove/implementsEmits.ts`
- `packages/metakit/src/prove/patchRows.ts`
- `packages/metakit/src/prove/transition.ts`
- `packages/metakit/src/readOnce.ts`
- `packages/metakit/src/residualJudge.ts`
- `packages/metakit/src/transitionAssemble.ts`
- `packages/metakit/src/transitionContract.ts`
- `packages/metakit/src/transitionObserve.ts`
- `packages/metakit/src/transitionObserveDomain.ts`
- `packages/metakit/src/transitionObservePlan.ts` (HEAD)
- `packages/metakit/src/transitionObservePrepare.ts`
- `packages/metakit/src/transitionObserveReplay.ts`
- `packages/metakit/src/transitionReplace.ts`
- `packages/metakit/src/transitionStep.ts`
- `packages/metakit/src/transitionWrites.ts`
- `packages/metakit/src/writeHoldRun.ts`
- `packages/metakit/src/writeHolds.ts`
- `packages/metakit/src/writeHoldsCodec.ts`
- `packages/metakit/src/writeHoldsOf.ts`
- `packages/metakit/src/writtenStage.ts`
- `packages/metakit/test/entry-closures.test.ts`
- `packages/metakit/test/support/smallEquality.ts`
- `scripts/test/metakitBudgets.test.ts`

### What was checked and found right

- **Vouching of legitimate same-copy tables (`keyedTable.ts:70-158`, `keyedList.ts:197, 380, 416, 431, 448`, `keyedCopy.ts:115`, `loweredCopy.ts:282`, `loweredObservedTable.ts:309`, `historyReplay.ts:163`, `keptPositions.ts:30-45`, `keptDelta.ts:96, 555`):** Every table legitimately created in the same package copy — by `Keyed.empty`, `Keyed.make`, `Keyed.partial`, `keyedFromRows`, `keyed('id', rows)`, `keyedStructured` (`selectorReader`), `fromTable` on a same-copy `KeyedTable`, `keyedParse` (`fromRows`), `stateCopy` (`keyedCopy`/`loweredCopy`), `History`, `Kept`, and `Object.freeze` on any of them — is frozen and holds `(tree, index)` registered in `madeParts`, so `vouchIfMade` vouches for all of them. `tsdown.config.ts` builds unbundled (`unbundle: true`), so all entries in one install share one `loweredTable.ts` module.
- **Storage write callers stay strict:** `transitionObserve.ts`, `transitionObservePlan.ts`, `transitionObservePrepare.ts`, `transitionObserveReplay.ts`, `transitionObserveSchema.ts`, `loweredObserved.ts`, `loweredObservedTable.ts`, `keyedTerms.ts`, `pathRemove.ts`, `pathStore.ts:storeAt`, `writtenStage.ts:spineOf`, `writeHoldRun.ts:rebuildList`, `writeHolds.ts:applyKeyedPlan`, `loweredRows.ts:holdKeyedList`, `historyReplay.ts`, `historyEntryEncode.ts`, and `journalRedactNormalize.ts` are all storage operations and must keep strict `Keyed`/`KeyedTable` refusals.
- **Observed write of a duplicate-key append (`transitionObserve.ts:194-243`, `transitionStep.ts:154-159`, `writeHoldRun.ts:82, 93`):** `stepWith` invokes `onWrite` only after `Result.isSuccess(result)`. When `arr.append` falls back to a plain array in `WriteValues`, `Hold` refuses `duplicate-key` (both with a `stateSchema` via `applyKeyedPlan` and without one via `rebuildList`), so `stepObserved` fails identically to `Transition.step` without emitting writes.
- **`Interpreter.load` (`interpreterLoad.ts`, `bundleSlots.ts:109`):** Bundles currently refuse all list slots (`describeAst` -> `'a list'`) and `arr.append` is outside `safeIntK3`, so `Interpreter.load` cannot encounter keyed lists or disagree with reference steps after A.
- **`Prove.implements` emits (`prove/implementsEmits.ts:82-145`), `mutantEquivalenceGoals.ts:403`, `abstract/lists.ts:61`, `abstract/values.ts:63-66`, `prove/transition.ts:774` (`countWrittenPatches`), and `commutes` (`transitionWrites.ts`, `ops/ways.ts`):** `verifyEmits` checks only succeeding steps (where `Hold` has passed, so `buildKeysDistinct` remains sound); `writeSafetyGoals` asserts `keysDistinct` as a goal, not a premise; `abstract/values.ts:63` already excludes keyed lists from unrefused inserts; `countWrittenPatches` runs only on post-`Hold` `rules`/`ensures`; and `commutes` does not rely on `arr.append` refusing inside `WriteValues`.
- **Unchanged plain-array identity (`writeHolds.ts:510`, `loweredHold.ts:270`):** Both `applyArrayPlan` and `loweredHold`'s `Array` arm return `next ?? value`, preserving reference identity of an unchanged plain array (once the O(1) empty-plan fast path in A2-4 is added).
- **A needs no piece of C, D, or E:** Lone-surrogate key handling (`keyedList.ts:95`, `keyAdmission.ts`), ambiguous Option+record unions, `sameTerm`, and foreign argument holds are orthogonal to Commit A; only `ops/sameAnswer.ts:38`'s `isHeldList` clause (scheduled for G) and `FieldHoldKey` on `rec.make` (scheduled for F) interact with A's Points 7 and 4 (Findings A2-3 and A2-4).
