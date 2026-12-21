# Outside Reader + Soundness Review: `Compile.transition` and `Compile.machine` (`/compile`)

- **Date:** 2026-12-21
- **Commit:** `50e7b9664`
- **Scope:** Wave 2 — Outside Reader + Soundness Review of `/compile` answering readers (`Compile.transition`, `Compile.machine`, `Compile.machineClient`, `Compile.expr`, `Compile.source`; inventory row at `packages/metakit/docs/inventory.md#L1016`; fresh post-fix review owed in `docs/design/metakit/reviews.md` after `compile-reader-review-2026-12-05.md`; Rules 20, 24, 32, 34, 35, 36, 40, 47).
- **Modules reviewed in full:**
  - `packages/metakit/src/compile.ts`, `compileCheck.ts`, `compileHeld.ts`, `compileJs.ts`, `compileJsPipeline.ts`, `compileLower.ts`, `compileLowerWriteChecks.ts`, `compileMigration.ts`, `compileNode.ts`, `compileRows.ts`, `compileScope.ts`, `compileStep.ts`, `compileStored.ts`, `compileStoredLower.ts`
  - `packages/metakit/src/lowered.ts`, `loweredBase.ts`, `loweredCopy.ts`, `loweredHold.ts`, `loweredObserved.ts`, `loweredObservedTable.ts`, `loweredOps.ts`, `loweredOption.ts`, `loweredPlaces.ts`, `loweredRows.ts`, `loweredRules.ts`, `loweredScreen.ts`, `loweredStep.ts`, `loweredStructured.ts`, `loweredTable.ts`, `loweredWritten.ts`, `loweredWrittenCheck.ts`, `loweredWrittenTable.ts`
  - Supporting & reference modules compared directly: `loadableWrite.ts`, `passes/held.ts`, `passes/heldAsts.ts`, `passes/front.ts`, `transitionStep.ts`, `writtenStage.ts`, `writeStepChecks.ts`, `writeStepOrder.ts`, `writeHolds.ts`, `writeHoldRun.ts`, `wholeCheck.ts`, `wholeCheckPath.ts`, `valueCheck.ts`, `checkOf.ts`, `copyWalk.ts`, `stateCopy.ts`, `platform.ts`, `nodeText.ts`, `heldRead.ts`, `ops/eval.ts`, `ops/bool.ts`, `ops/eq.ts`, `ops/arith.ts`, `ops/str.ts`, `ops/rec.ts`, `ops/recSchema.ts`, `ops/arrOps.ts`, `ops/arrAt.ts`, `ops/arrIndex.ts`, `ops/rows.ts`, `ops/folds.ts`, `ops/format.ts`, `machineMake.ts`, `machineTypes.ts`, `machineRun.ts`, `machineEachFold.ts`, `machineEachSubstitute.ts`.
- **Verdict:** **FAIL (Rework Required)** — **11 High**, **5 Medium**, **3 Low** findings across soundness, in-process Effect `Option` parity, `rows.patch` / `arr.append` / `arr.with` / `arr.move` agreement with `Transition.step`, `__proto__` prototype-mutation bugs, uncaught `TypeError` in `shown`, custom-front `Lit` handling + `loweredOps` `find`/`undefined` bug, and Rule 35 proxy parity. All 5 findings from the 2026-12-05 review (`H1–H3`, `M1`, `L1`) are confirmed **Closed**.

---

## Summary of Findings

| ID | Severity | Area | Summary |
| --- | --- | --- | --- |
| **H1** | High | Soundness / In-Process Effect `Option` (`#887`) | `hostLowered` omits `hold`/`holdKeyed`; `loweredHold.ts` only checks `plainOption`, double-wrapping Effect `Option` inputs (`Invalid`), breaking no-op state identity/writes, and converting Effect `Option` to plain `{ _tag }` |
| **H2** | High | Soundness / In-Process `Machine.each` | `hostStages` omits `keptRow`, and `loweredWritten.ts:keptRow` hardcodes `copyGuide(undefined)`, rejecting honest Effect `Option` row fields in `Compile.machine` with `Invalid` |
| **H3** | High | Soundness / `rows.patch` Seam Mismatch | `compileRows.ts` uses `writtenPlanAt` (`writePlanOf`) with row-local `[field]` instead of `compileHoldPlan`: reports wrong `Invalid` `origin`/`at` (`Write(qty)` / `qty` vs `Write(lines)` / `lines`) and refuses valid `Compile.expr` patch nodes |
| **H4** | High | Soundness / `__proto__` Prototype Mutation | `loweredRows.ts:writeFields` assigns `next[field] = value` instead of `Object.defineProperty`: patching an absent `optionalKey` named `'__proto__'` mutates `next`'s prototype and fails `Written` as `Unreadable` |
| **H5** | High | Soundness / Equality Kernel (`__proto__`) | `loweredBase.ts:normalizeCanonical` assigns `out[k] = ...`: `Eq.is` over `Set`s holding records with own `'__proto__'` gives false `true` (`__proto__: null`) and fails `unsupported` (`__proto__: { a: 1 }`) |
| **H6** | High | Soundness / `arr.with` on `Key.by` | `compileNode.ts:rowHoldPlanOf` uses `compileHoldPlan` instead of `writePlanOf`: refuses `null` on `optionalKey`, leaks undeclared extra keys into committed state, and disagrees on `null` row refusal |
| **H7** | High | Soundness / `arr.move` on `Key.by` | `loweredStructured.ts:move` returns `null` when `source === null` and `index` is non-number (ref refuses `ill-typed`), and returns `[]` on empty `Key.by` table with non-comparable `Map` / cyclic key (ref refuses `unsupported`) |
| **H8** | High | Soundness / Refusal Order (`arr.append`) | `compileNode.ts` lowers `arr.append` (single-arg and multi-arg) by evaluating row/field `hold` eagerly before `append` checks `list === null`, throwing `duplicate-key` where `Transition.step` returns `null` |
| **H9** | High | Soundness / Uncaught Crash (`shown`) | `loweredBase.ts:shown` calls `asText(value)` without `try/catch`: `Match` unmatched on a null-prototype object holding a `BigInt` throws uncaught `TypeError` instead of returning `Refused(Evaluation(unmatched))` |
| **H10** | High | Soundness / `Lit` & `loweredOps` `undefined` | `compileNode.ts:Lit` omits `-0 -> 0` and `undefined -> null` normalization (breaking custom `front`), and `loweredOps.ts:arithmetic`/`textual` use `args.find(...) !== undefined`, returning `NaN` (instead of `null`/`ill-typed`) for `add(undefined, 1)` |
| **H11** | High | Soundness / Read Form `'storage'` | `compileNode.ts:lowerPath` treats `HeldRead` `'storage'` as a no-op instead of unwrapping Effect `Option` as `heldRead.ts:heldAt` does |
| **M1** | Medium | Rule 35 / Proxy Parity | `loweredCopy.ts:pageGuide.kind` probes `~effect/Option` and `~effect/Redacted` via `getOwnPropertyDescriptor` on every object, turning a throwing `getOwnPropertyDescriptor` proxy into `Unreadable` where `Transition.step` refuses `State`/`Input`/`Supplied` |
| **M2** | Medium | Parity / Whole-State `Absent` | `loweredStep.ts:put` does not refuse `ABSENT` with `target.length === 0` as `Unwritable` (unlike `transitionStep.ts:456`), failing later as `Invalid` |
| **M3** | Medium | Parity / Codegen (`loadableWrite.ts`) | `loadableWrite.ts:literal` prints `new Array(2)` as `[,]` (length 1 instead of 2) and crashes `Compile.source` with a raw `Error` on non-JSON literal objects accepted in-process |
| **M4** | Medium | Rule 40 / `Rec.make` `optionalKey` | `compileNode.ts:fieldSpec` rejects 3-tuple `[name, option, true]` (`omitNull: true` from `Rec.make` with `optionalKey`) with misleading `LowerUnsupportedError: rec.make of fields not statically known` |
| **M5** | Medium | Latent Seam Divergences | `loweredPlaces.ts:putOwned` does not unwrap `Option` ancestors (unlike `writtenStage.ts:226`), and `loweredStep.ts:heldTag` does not traverse `KeyedTable` (unlike `writeStepChecks.ts:14`) |
| **L1** | Low | Known Issue / Inventory Accuracy | `#850` remains open (Effect `Some` with getter `value`: `State` vs `Unreadable`); `packages/metakit/docs/inventory.md#L1016` still describes reference refusal as `Invalid` instead of `State` |
| **L2** | Low | Rule 32 / De-slop | `loweredHold.ts` remains an *own copy* (`#887`); 4 plain-object predicates exist across `loweredBase.ts`, `compileHeld.ts`, `loweredObserved.ts`, `stateCopy.ts`; private `byCodeUnits` copied in `compileLower.ts:416` |
| **L3** | Low | Diagnostic Quality (`Key.by`) | `loweredWrittenCheck.ts:51-57` (and reference `wholeCheckPath.ts:keyOfRow`) report `Key { key: undefined }` on `Key.by` row check failures because `check.keyed` is the JSON selector string |

---

## Status of Prior 2026-12-05 Review Findings (`compile-reader-review-2026-12-05.md`)

Fresh verification against commit `50e7b9664` (owed in `docs/design/metakit/reviews.md`):

| Prior ID | Summary | Status | Evidence |
| --- | --- | --- | --- |
| 2026-12-05 **H1** | Whole-state write stack overflow (`Machine.states`) | **Closed** | Probe **F2**: `Checkout` (16/16 full & client-only) and `StatesCart` (3/3 sequence) agree in-process and printed. |
| 2026-12-05 **H2** | Keyed list inside written value or under union not held | **Closed** | `printableHoldPlan` + `holdKeyed` + `keyedSourceOf` handle nested/union keyed lists; Probe **F1** 0/7,000 mismatches. |
| 2026-12-05 **H3** | Sparse array input passes printed check | **Closed** | `taken` (`copyWalk.ts:arrayCopy`) and `all` (`loweredBase.ts:357`) refuse holes. |
| 2026-12-05 **M1** | `Match` unmatched wording normalizes lone surrogate | **Closed** | `compileNode.ts:575-586` preserves raw subject for `unmatched`. |
| 2026-12-05 **L1** | In-process machine step disagrees on non-string tag | **Closed** | Both `Machine.dispatch` and `Compile.machine` share `dispatched` (`loweredStep.ts:242`). |

---

## Rule 32–36 Census (`git grep` Evidence)

### 1. Where else do JS code generation, lowered runtime, hold plans, or checks live?

Command:
```powershell
git grep -n -E "printModule|executeModule|lowerTransition|lowerMachine|lowerExpression|printableHoldPlan|compileHoldPlan|writePlanOf" -- packages/metakit/src
```

Key results:
- **JS codegen & execution:** `compileJs.ts:148,343` (`printModule`, `executeModule`), `compileJsPipeline.ts:11-184` (`jsTarget`, pipelines), `compileLower.ts:411,419,462` (`lowerTransition`, `lowerMachine`, `lowerExpression`), `compileMigration.ts:254-344` (`Compile.migration`), `compileStep.ts:130-220` (`Compile.source`, `transition`, `machine`, `machineClient`, `expr`), `compileStoredLower.ts` (`@doeixd/metakit/compile/stored`), `loadableWrite.ts:62-125` (`literal`, `definitionModule`, `reexportModule`, `indexModule`).
- **Hold plans (`writePlanOf` vs `compileHoldPlan`):**
  - `writePlanOf`: `writeHoldsOf.ts`, `path.ts`, `ops/arrIndex.ts:62`, `ops/recSchema.ts:346`, `abstract/recordFits.ts:20`, `compileMigration.ts:254`, `passes/held.ts:48` (`writtenPlanAt`).
  - `compileHoldPlan`: `writeHoldsOf.ts`, `writeHoldsJoin.ts`, `ops/folds.ts:242`, `machineEachFold.ts:95`, `artifactDecode.ts:244`, `passes/held.ts:40` (`planAt`).
  - **Seam bug found by census:** `compileRows.ts:352` calls `writtenPlanAt` (`writePlanOf`) where reference `ops/folds.ts:242` calls `compileHoldPlan` (**H3**), while `compileNode.ts:443` (`arr.with`) calls `planAt` (`compileHoldPlan`) where reference `ops/arrIndex.ts:62` calls `writePlanOf` (**H6**) — the two call sites are inverted relative to the reference!
- **Other readers answering a step (`packages/metakit/docs/inventory.md`):**
  - Reference: `Transition.step` / `Transition.run` (`transitionStep.ts`), `Machine.dispatch` / `Machine.dispatchClient` (`machineRun.ts`).
  - Loaded bundle: `Artifact.encodeLoadable` / `Artifact.decodeLoadable` + `Interpreter.load` (`interpreterLoad.ts`, `hostBatch.ts`).
  - SQL/Drizzle: `Sql.toUpdate` (`sqlStatements.ts`), `Drizzle.toUpdate` (`drizzle.ts`).
  - Static checkers: `Abstract.checkTransition`, `Prove.transition`, `Prove.machine`.

### 2. Concept Census in `compile*.ts` and `lowered*.ts` (Rule 32)

Command:
```powershell
git grep -n -E "Option\.isOption|Option\.getOrNull|SchemaAST\.is(Null|Undefined|Optional)|Schema\.is\(|isPlain\b|isPlainObject|isPlainRecord|__proto__|plainOption\(" -- packages/metakit/src/compile*.ts packages/metakit/src/lowered*.ts
```

Findings from concept census:
- **`plainOption(` vs `optionOf(`:** `loweredHold.ts:104,174,194,201,242` calls `plainOption` directly instead of `optionOf`, leaving Effect `Option` unrecognized during in-process `Compile.transition` (**H1**). `loweredWrittenCheck.ts:46` calls `plainOption(value) ?? (isObject && ours.has && !isPlainRecord ? effectOption(value) : undefined)`, which works only when `hostStages` passes `copyGuide(effectOptions)` — missed by `keptRow` (**H2**).
- **`__proto__` own-property handling:**
  - Safe (`Object.defineProperty` / computed key): `compileJs.ts:138,202`, `loadableWrite.ts:54`, `loweredHold.ts:127`, `loweredObservedTable.ts:144`, `loweredStep.ts:41` (`{ ...base, [key]: child }`), `platform.ts:81` (`put`).
  - **Unsafe plain assignment:** `loweredRows.ts:127` (`next[field] = value`, **H4**), `loweredBase.ts:261` (`out[k] = ...`, **H5**).
- **Plain-object predicates (Rule 32 / L2):** 4 distinct copies exist in the compiled/lowered path: `loweredBase.ts:132` (`isPlain`), `compileHeld.ts:39` (`isPlainObject`), `loweredObserved.ts:53` (`isPlainRecord`), and `stateCopy.ts` (`isPlainRecord`, imported by `loweredWrittenCheck.ts` and `loweredWrittenTable.ts`).
- **Effect imports in `lowered*.ts`:** 0 runtime Effect imports (verified; `lowered*.ts` stays Effect-free).

### 3. Export Consumer Census (Rule 34)

Automated scan of every `export const|function|class|type|interface` across all 30 `packages/metakit/src/compile*.ts` and `packages/metakit/src/lowered*.ts` files against `packages/`, `examples/`, and `skills/`:
- **Total exports checked:** 312
- **Unused exports:** **0**

### 4. Map / Cache Keying Census (Rule 36)

Checked all `Map`/`WeakMap`/`Set` caches in `compile*.ts` and `lowered*.ts`:
- `compileJsPipeline.ts:156` (`built: WeakMap<Front.Front, ...>`): keyed by `Front` identity — safe.
- `compileScope.ts:33` (`helpers: Map<string, string>`): keyed by fixed helper key (`'holdKeyed'`) — safe.
- `compileMigration.ts:87` / `passes/held.ts:249` (`reads: Map<string, Walked>`): keyed by `JSON.stringify(segments)` — injective for `ReadonlyArray<string>`.
- `loweredWrittenCheck.ts:214` (`passedUnder: Facts<PortableCheck, Marks>`): keyed by `PortableCheck` object identity and frozen `made` values — safe.
- `loweredRules.ts:23` (`patterns: Facts<Rule, RegExp>`): keyed by `Rule` identity, resets `lastIndex = 0` before each `exec` — safe.

---

## Detailed Findings

### High Findings

#### H1 — In-process `Compile.transition` (`hostLowered`) breaks Effect `Option` in `loweredHold.ts`
- **Locations:**
  - `packages/metakit/src/compileStep.ts:103-107` (`hostLowered`)
  - `packages/metakit/src/loweredHold.ts:103-106,174,192-218,242` (`unwrapOpt`, `absenceHeld`, `holdAt`)
  - `packages/metakit/src/compileHeld.ts:11-16` (docstring contract)
- **Class:** Rule 32 (Option recognition split between `hostStages` and `loweredHold.ts`; `#887`) + Soundness.
- **Description:**
  `compileHeld.ts:13` promises: *"An Effect `Option<A>` is assignable to it as well: a function `Compile` made reads one in this process, and a step keeps it as an Effect `Option`, as `Transition.step` does."* `hostLowered` overrides `copied`, `taken`, and `written` with `hostStages(effectOptions)` so Effect `Option` values enter the step intact, **but does not override `hold` / `holdKeyed` / `toOption` / `optionSet`**, and `loweredHold.ts` calls `plainOption(...)` (which returns `undefined` for Effect `Option`).
  1. **Honest step refused `Invalid`:** Writing `Transition.set(state.box, input.box)` where `input.box = { opt: Option.some(2) }` passes `taken` as an Effect `Option.some(2)`. `holdAt` (`loweredHold.ts:201`) fails `plainOption(value)`, treats `Option.some(2)` as a raw inner value, and double-wraps it into `{ _tag: 'Some', value: Option.some(2) }`, which `Written` refuses as `Invalid` at `box.opt` while `Transition.step` succeeds (**Probe C1**).
  2. **No-op identity, `writes`, and Effect `Option` broken:** Writing `1` onto `{ opt: Option.some(1) }` or `null` onto `{ opt: Option.none() }` (`optionalKey(Option(Int))`) fails `plainOption(previous)` at `loweredHold.ts:174,194`, replacing the Effect `Option` with a plain `{ _tag: 'Some', value: 1 }` / `{ _tag: 'None' }`, breaking `result.state === state`, and emitting spurious `writes: [['opt']]` (**Probe C1**).
- **Minimal reproduction:** Probe **C1** below.

#### H2 — In-process `Compile.machine` on `Machine.each` (`keepingRows`) refuses honest Effect `Option` row fields
- **Locations:**
  - `packages/metakit/src/loweredWritten.ts:126-159,331-345` (`keptRow`, `hostStages`)
  - `packages/metakit/src/compileStep.ts:103-107` (`hostLowered`)
- **Class:** Rule 32 / `hostStages` omission.
- **Description:**
  `hostStages(effectOptions)` wraps `copied`, `taken`, and `written` with `copyGuide(effectOptions)`, but omits `keptRow`. `keptRow` (`loweredWritten.ts:137-147`) calls `written(..., copyGuide(undefined), ...)` with the page-only guide. When a `Machine.each` row machine has a narrower Schema than the parent list's row Schema (attaching `keepingRows`), any row holding an Effect `Option` field passes `State` via `hostStages.copied` and is then rejected by `keptRow` as `Invalid` at `rows.<key>.<optField>`, whereas `Machine.dispatch` succeeds.
- **Minimal reproduction:** Probe **C2** below.

#### H3 — `compileRows.ts` uses `writtenPlanAt` (`writePlanOf`) on `rows.patch`, yielding wrong `Invalid` `origin`/`at` and refusing valid `Compile.expr` terms
- **Locations:**
  - `packages/metakit/src/compileRows.ts:352-362`
  - `packages/metakit/src/loweredHold.ts:380-400` (`holdWith`)
  - `packages/metakit/src/ops/folds.ts:242` (reference uses `compileHoldPlan`)
- **Class:** Seam inversion (`writePlanOf` vs `compileHoldPlan`).
- **Description:**
  Reference `ops/folds.ts:242` holds patched row fields using `compileHoldPlan(ast, [field])` (no `Absence` step). `compileRows.ts:352` instead uses `writtenPlanAt(rowAsts, [field])` (`writePlanOf`) and invokes `hold(lowered, plan, row, [field])`. When `patchWhere` writes `null` to a non-nullable row field `qty`:
  1. `holdWith` catches the `Absence(refused)` refusal and stamps `cause: { _tag: 'Invalid', origin: { _tag: 'Write', target: ['qty'] }, at: [{ _tag: 'Field', name: 'qty' }] }`, which `loweredStep.ts:refused` returns verbatim — reporting `origin: Write(qty)` and `at: qty` instead of `origin: Write(lines)` and `at: lines` (**Probe A1**).
  2. Evaluating the same `rows.patch` node via `Compile.expr` fails with `Refusal { reason: 'ill-typed', at: 'write' }`, whereas reference `evalNode` succeeds with `[{"id":"a","qty":null}]` (**Probe A1**).
- **Minimal reproduction:** Probe **A1** below.

#### H4 — `loweredRows.ts:writeFields` mutates prototype on absent `'__proto__'` field in `rows.patch`
- **Locations:**
  - `packages/metakit/src/loweredRows.ts:116-130` (`writeFields`, line 127 `next[field] = value`)
  - `packages/metakit/src/ops/folds.ts:259-264` (reference uses `Object.defineProperty`)
- **Class:** Prototype-mutation defect (Row 78 `__proto__` key).
- **Description:**
  When `Transition.patchWhere` writes an `optionalKey` field named `'__proto__'` onto a row that does not yet have `'__proto__'` as an own property (`{ id: 'a' }`), `next = { ...row }; next['__proto__'] = { a: 9 }` invokes `Object.prototype.__proto__`'s setter, setting `next`'s prototype to `{ a: 9 }` instead of defining an own property. `Written` then rejects `next` with `Unreadable { stage: 'Written', at: lines.[0], kind: 'an object of a kind no copy rebuilds' }`, whereas `Transition.step` succeeds with own property `'__proto__': { a: 9 }` and `Object.prototype` intact.
- **Minimal reproduction:** Probe **A4b** below.

#### H5 — `loweredBase.ts:normalizeCanonical` mutates prototype on own `'__proto__'` keys inside `Set`s
- **Locations:**
  - `packages/metakit/src/loweredBase.ts:257-263` (`normalizeCanonical`, line 261 `out[k] = ...`)
  - `packages/metakit/src/nodeText.ts:174` (reference uses `defineOwn`)
- **Class:** Equality kernel mirror divergence (`seams.md` Equality row; Row 78 `__proto__` key).
- **Description:**
  When normalizing a `Set` containing a plain record with an own `'__proto__'` key, `out[k] = ...` mutates `out`'s prototype and drops the own `'__proto__'` key:
  1. If own `'__proto__'` is `null`, `out`'s prototype becomes `null` (still `isPlain === true`) and `'__proto__'` disappears, so `Eq.is(new Set([rNull]), new Set([rPlain]))` returns **`true`** in `Compile.transition` (inProc & printed) where `Transition.step` returns **`false`** (**Probe B6c-step**).
  2. If own `'__proto__'` is `{ a: 1 }`, `out`'s prototype becomes `{ a: 1 }` (`isPlain === false`), so `Eq.is(new Set([rObj1]), new Set([rObj2]))` fails with **`Evaluation(unsupported)`** in `Compile.transition` (inProc & printed) where `Transition.step` returns **`true`** (**Probe B6c-step**).
- **Minimal reproduction:** Probes **B6c** and **B6c-step** below.

#### H6 — `Transition.setAt` (`arr.with`) on `Key.by` lists uses `compileHoldPlan` instead of `writePlanOf`
- **Locations:**
  - `packages/metakit/src/compileNode.ts:115-124,443` (`rowHoldPlanOf` -> `planAt` -> `compileHoldPlan`)
  - `packages/metakit/src/loweredStructured.ts:109-137` (`setAt`)
  - `packages/metakit/src/ops/arrIndex.ts:59-72` (reference uses `writePlanOf`)
- **Class:** Seam inversion (`compileHoldPlan` vs `writePlanOf`; Row 267 H `extraKeys` & absence hold).
- **Description:**
  Because `compileNode.ts:443` lowers `arr.with` with `planAt` (`compileHoldPlan`, which carries no `Absence` and `closed: false`) instead of `writePlanOf`:
  1. Writing `{ a: 1, b: 2, opt: null }` where `opt` is `Schema.optionalKey(Schema.Int)` fails with `Invalid` in `Compile.transition` (inProc & printed) where `Transition.step` omits `opt` and succeeds (**Probe A6(opt:null)**).
  2. Writing `{ a: 1, b: 2, extra: 99 }` **leaks the undeclared key `extra: 99` into committed state** in `Compile.transition` (inProc & printed), whereas `Transition.step` strips `extra` via `Fields(closed: true)` (**Probe A6(extraKey)**).
  3. Writing `null` as a row disagrees on refusal site/detail (`at: 'keyed'`, `'expected a record, got object'` vs reference `at: 'write'`, `'null written where the Schema holds no absence'`; **Probe A6(nullRow)**).
- **Minimal reproduction:** Probe **A6** below.

#### H7 — `Transition.move` (`arr.move`) on `Key.by` lists disagrees with reference on `null` list + non-number index and empty table + non-comparable key
- **Locations:**
  - `packages/metakit/src/loweredStructured.ts:52-106` (`screenMoveKey`, `move`)
  - `packages/metakit/src/ops/arrOps.ts:289-320` (`moveOp`)
- **Class:** Refusal order & screening divergence (`seams.md` Refusal row; Row 267 H `opaqueEquality`).
- **Description:**
  1. When `source === null` and `index === 'bad'`, reference `moveOp` (`ops/arrOps.ts:294-298`) refuses `ill-typed` (`expected an integer index, got string`) before checking `held === null`. `loweredStructured.ts:87` checks `if (source === null) return null` before `typeof index !== 'number'`, so `Compile.transition` (inProc & printed) succeeds with `{ lines: null }` (**Probe A7(nullSource+badIdx)**).
  2. `screenMoveKey` (`loweredStructured.ts:52-74`) only screens NUL text and non-finite numbers; unlike `refusedForSet` (`ops/arrOps.ts:291`), it neither refuses non-comparable objects (`Map`, class instances) nor cyclic objects (`seen.has` returns silently). On an empty `Key.by` table with `key = new Map()`, `Compile.transition` (inProc & printed) succeeds with `{ lines: [] }` while `Transition.step` refuses `Evaluation(unsupported)` (**Probe A7(empty+MapKey)**).
- **Minimal reproduction:** Probe **A7** below.

#### H8 — `arr.append` evaluates row/field `hold` eagerly before checking `list === null`
- **Locations:**
  - `packages/metakit/src/compileNode.ts:392-415`
  - `packages/metakit/src/ops/arrOps.ts:99-135` (`evaluateAppend`)
- **Class:** Refusal order divergence.
- **Description:**
  In both single-arg (`arr.append(list, row)`) and multi-arg (`arr.append(list, spec, ...vals)`) forms, `compileNode.ts` passes `hold(row, rowHold)` / `hold(val, fieldHold)` as eager arguments to `append(...)`. Reference `evaluateAppend` returns `null` immediately when `list === null` without running `elementHold`. When `state.lines` is `null` and the appended row holds a nested keyed list with duplicate keys, `Transition.step` succeeds with `{ lines: null }`, whereas `Compile.transition` (inProc & printed) throws `Evaluation(duplicate-key)`.
- **Minimal reproduction:** Probes **A5b** and **G2(multi)** below.

#### H9 — Uncaught `TypeError` crash in `loweredBase.ts:shown` on unprintable null-prototype object
- **Locations:**
  - `packages/metakit/src/loweredBase.ts:138-145` (`shown`)
  - `packages/metakit/src/ops/format.ts:13-17` (`formatValue`)
- **Class:** Uncaught exception / missing error guard.
- **Description:**
  `shown` wraps `asJson(value)` in `try/catch`, then calls `asText(value)` (`String(value)`) outside any `try/catch` (whereas `ops/format.ts:13-17` wraps `asText(value)` in `try/catch`). On an unmatched `Match` subject such as `Object.assign(Object.create(null), { n: 1n })`, `JSON.stringify` throws on `BigInt` and `String(value)` throws `TypeError: Cannot convert object to primitive value`. Because `TypeError` is not a `Refusal`, `refusalOf` rethrows it uncaught out of `Compile.transition` (inProc & printed), whereas `Transition.step` cleanly returns `Refused(Evaluation(unmatched, 'no case names <unprintable value>'))`.
- **Minimal reproduction:** Probe **D2** below.

#### H10 — `compileNode.ts:Lit` omits `-0`/`undefined` normalization (breaking custom `front`), and `loweredOps.ts` `arithmetic`/`textual` fail on `undefined` via `args.find(...) !== undefined`
- **Locations:**
  - `packages/metakit/src/compileNode.ts:552-559` (`Lit`)
  - `packages/metakit/src/loweredOps.ts:87,143` (`arithmetic`, `textual`)
  - `packages/metakit/src/ops/eval.ts:22-25,253` (`valueOf`)
- **Class:** `Lit` normalization divergence + JS `Array.prototype.find` / `undefined` trap.
- **Description:**
  1. `compileNode.ts:552` lowers `Node.Lit` without `valueOf` (`undefined -> null`, `-0 -> 0`), relying silently on `Front.standard`'s `Normalize.pass`. Under any custom `CompileOptions.front` that does not normalize literals: `Node.Lit(-0)` writes `-0`, breaks no-op state identity (`writes: [['n']]`), and emits `-0`; `Node.Lit(undefined)` makes `Eq.is(Lit(undef), null)` return `false` (ref `true`) and writing to `Schema.Option` fail `Invalid` (ref `OK(None)`).
  2. In `loweredOps.ts:87` (`arithmetic`) and `loweredOps.ts:143` (`textual`), `const other = args.find(arg => typeof arg !== 'number'); if (other !== undefined) throw ill(...)` **fails to detect `undefined`** because `Array.prototype.find` returns `undefined` both when not found and when the matching element is `undefined`! Consequently `Lowered.add(undefined, 1)` evaluates `undefined + 1` and returns **`{ ok: true, value: NaN }`** instead of `null` or `ill-typed` (**Probe B2c-NaN**), and `Lowered.len(undefined)` crashes on `wellFormed(undefined)`. (Compare `loweredOps.ts:10`, which properly uses `findIndex(...) >= 0`.)
- **Minimal reproduction:** Probes **B1c**, **B2c**, **B2c-NaN** below.

#### H11 — `compileNode.ts:lowerPath` treats `HeldRead` `'storage'` as a no-op instead of unwrapping Effect `Option`
- **Locations:**
  - `packages/metakit/src/compileNode.ts:520-536` (`case 'storage': return expr`)
  - `packages/metakit/src/heldRead.ts:44-55` (`heldAt`)
- **Class:** Seam divergence (`seams.md` "A value's read forms" row).
- **Description:**
  `heldRead.ts:heldAt` unwraps an Effect `Option` when `form === 'storage'`. `compileNode.ts:535` merges `'storage'` with `'exact'` and returns `expr` unmodified. For a path carrying no `forms` (`formAt` returns `'storage'`), `evalNode` unwraps `{ a: Option.some(5) }` to `5`, while `Compile.expr` returns `{ ok: true, value: Option.some(5) }`.
- **Minimal reproduction:** Probe **D3** below.

---

### Medium Findings

#### M1 — Rule 35 proxy divergence: `loweredCopy.ts` probes `~effect/Option` / `~effect/Redacted` via `getOwnPropertyDescriptor` on every object
- **Locations:** `packages/metakit/src/loweredCopy.ts:198-205`, `packages/metakit/src/loweredOption.ts:12-20`
- **Description:** `pageGuide.kind` invokes `isRedacted(value)` and `effectOption(value)` (both calling `carries` -> `descriptorOf`) on every object before checking `proto === objectProto`. On `new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('trap-boom') } })`, `Compile.transition` (inProc & printed) refuses `Unreadable` (`stage: 'State' | 'Input' | 'Supplied'`), whereas `Transition.step` refuses `State` (at `n`), `Input`, and `Supplied` (**Probe E2**).

#### M2 — `loweredStep.ts:put` does not refuse `ABSENT` on whole-state write (`target.length === 0`) as `Unwritable`
- **Locations:** `packages/metakit/src/loweredStep.ts:54` vs `packages/metakit/src/transitionStep.ts:456-463`
- **Description:** Writing `Node.Lit(Absent)` to `target = []` is refused by `Transition.step` as `Unwritable { target: [], detail: 'cannot be deleted: write the whole value' }`. `loweredStep.ts:put` returns `Symbol(metakit/Absent)` as the next state, failing later at `Written` with `Invalid { origin: Write([]), at: [] }` (**Probe B3**).

#### M3 — `loadableWrite.ts:literal` misprints sparse array literals and throws raw `Error` on non-JSON literal objects
- **Locations:** `packages/metakit/src/loadableWrite.ts:69-75`, `packages/metakit/src/compileNode.ts:552-559`
- **Description:** `value.map((each, index) => literal(each, ...)).join(',')` prints `new Array(2)` (length 2) as `[,]` (length **1** in JS!), diverging between in-process and printed execution (**Probe B4**). Separately, non-JSON literal objects (`Date`, `RegExp`, etc.) inside `Node.Lit` succeed in in-process `Compile.expr`/`transition` (`executeModule` evaluates `J.value` directly) and then crash `Compile.source` with a raw `Error: no literal writes the value` instead of `LowerUnsupportedError`.

#### M4 — `compileNode.ts:fieldSpec` rejects `Rec.make` with `optionalKey` (`omitNull: true`) with a misleading refusal
- **Locations:** `packages/metakit/src/compileNode.ts:127-137,346-352`
- **Description:** `Rec.make` emits `[name, option, true]` when a struct field has `absentWrite === 'omit'` (`Schema.optionalKey(Schema.Int)`). `fieldSpec` only admits `each.length === 2 || (each.length === 3 && each[2] === false)`, rejecting honest `Rec.make` transitions with `LowerUnsupportedError: rec.make of fields not statically known` (**Probe D4**), violating Rule 40 (misleading refusal reason; either support `omitNull` or refuse by exact name).

#### M5 — Latent seam divergences in `loweredPlaces.ts:putOwned` and `loweredStep.ts:heldTag`
- **Locations:** `packages/metakit/src/loweredPlaces.ts:138-149` vs `packages/metakit/src/writtenStage.ts:226-234`; `packages/metakit/src/loweredStep.ts:95-113` vs `packages/metakit/src/writeStepChecks.ts:14-23`
- **Description:** `loweredPlaces.ts:putOwned` never unwraps `Option` ancestors (unlike `writtenStage.ts:putOwned`), and `loweredStep.ts:heldTag` does not step through `KeyedTable` (unlike `writeStepChecks.ts:heldTag` via `readAt`). Both are currently masked by upstream guards (`assertLiftablePath` blocks lifting through `Option`; `compileLower.ts` refuses `insideKeyed`), so they are latent seam defects.

---

### Low Findings

#### L1 — Known issue `#850` still open and misdescribed in `inventory.md`
- **Locations:** `packages/metakit/docs/inventory.md#L1016`, `packages/metakit/test/step-readers-conformance.test.ts:212-227`
- **Description:** `#850` (Effect `Some` with getter `value` refused `State` by reference vs `Unreadable` by printed step) remains open; `inventory.md#L1016` still states `refused Invalid by the reference` instead of `State`.

#### L2 — Seam debt (`#887`) and duplicated small helpers across `compile*` / `lowered*`
- **Locations:** `loweredHold.ts` (`#887`), `loweredBase.ts:132`, `compileHeld.ts:39`, `loweredObserved.ts:53`, `compileLower.ts:416`
- **Description:** `loweredHold.ts` remains an *own copy* of absence holding (root cause of **H1**), 4 plain-object checks exist across the compiled/lowered modules, and `compileLower.ts:416` defines another private `byCodeUnits`.

#### L3 — `Key.by` row check failures report `Key { key: undefined }`
- **Locations:** `packages/metakit/src/loweredWrittenCheck.ts:51-57`, `packages/metakit/src/wholeCheckPath.ts:keyOfRow`
- **Description:** Both `Transition.step` and `Compile.transition` agree in Probe **G1**, both reporting `at: lines.{undefined}.v` because `check.keyed` is the JSON selector string `'{"tuple":["a","b"]}'` and `row[keyField]` looks it up as an own property name on `row`.

---

## What Agreed (Positive Soundness & Security Coverage)

- **Stage ordering & refusal precedence (Probe E1):** 9/9 simultaneous multi-stage failure combinations (`Input` > `Supplied` > `State` > `Guard`/`GuardRefused` > `WriteValues` > `EmitValues` > `Writes` (`Variant` > `MissingParent`) > `Written`) agreed identically across `Transition.step`, in-process `Compile.transition`, and printed `Compile.transition`.
- **Seeded differential soundness sweep (Probe F1, seed `20261221`):** 3,500 generated steps (**7,000 comparisons** across in-process and printed `Compile.machine` vs `Machine.dispatch`) covering `optionalKey`, `optional`, `UndefinedOr`, `NullOr`, tagged unions, `Rec.make`, `Machine.each`, keyed lists, delimiter key `"a.b"`, emits with `when` null/false/true, and Row 78 edge values — **0 mismatches**.
- **`Machine.states` & `Compile.machineClient` (Probe F2):** `Checkout` (16/16 full dispatch + 16/16 client-only dispatch) and `StatesCart` (3/3 placed-child + `Machine.each` sequence) — **0 mismatches**.
- **Code-generation escaping & injection resistance (Probe E3):** Keys, tags, arms, `Match` labels, and `RegExp` patterns containing `"`, `'`, `` ` ``, `\`, `\n`, `\r`, `\u2028`, `\u2029`, `*/`, `/*`, `${process.exit(99)}`, `a.b`, `__proto__`, `constructor`, `toString`, `default`, `return` printed to a 6,811-byte ES module, imported cleanly, executed with zero code injection, preserved own `'__proto__'` properties on both state and emitted records, and agreed 100% with `Machine.dispatch`.
- **Rule 35 flipping getters & `has`-trap proxies (Probes E2, G3):** Flipping getters on `state`, `input`, `supplied` ran **0 times** (`stateCalls=0, inputCalls=0, supCalls=0` — refused by descriptor inspection without invoking getters), machine `message`/`options` proxies agreed 3/3, and throwing `has`-trap proxy agreed in Probe **G3**.

---

## Verbatim Probe Execution Logs

Temporary probe file `packages/metakit/test/zz-probe-review-compile.test.ts` was executed in batches with:
```powershell
npx vitest run packages/metakit/test/zz-probe-review-compile.test.ts --project unit
```
and deleted immediately after logging (`Test-Path` returned `False`).

### Batch 1 — Targeted Probes A1, A4b, A5b, A6, A7, B3, B4, C1, C2, D1–D5, E2, E3

```text
stdout | Group A > A1: Transition.patchWhere writing null to non-nullable Int field (origin/at & Compile.expr)
A1 ref: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines"})
A1 inProc: FAIL({"_tag":"Invalid","origin":"Write(qty)","at":"qty"})
A1 printed: FAIL({"_tag":"Invalid","origin":"Write(qty)","at":"qty"})
A1 expr ref: [{"id":"a","qty":null}]
A1 expr comp: {"ok":false,"refusal":{"reason":"ill-typed","at":"write","detail":"null written where the Schema holds no absence","cause":{"_tag":"Invalid","origin":{"_tag":"Write","target":["qty"]},"at":[{"_tag":"Field","name":"qty"}]}}}

stdout | Group A > A4b: Transition.patchWhere adding absent optionalKey "__proto__" mutates prototype
A4b ref: OK({"state":{"lines":[{"id":"a","__proto__":{"a":9}}]},"emitted":[]})
A4b inProc: FAIL({"_tag":"Unreadable","stage":"Written","at":"lines.[0]","detail":"an object of a kind no copy rebuilds"})
A4b printed: FAIL({"_tag":"Unreadable","stage":"Written","at":"lines.[0]","detail":"an object of a kind no copy rebuilds"})
A4b ref hasOwn __proto__: true proto===Obj: true

stdout | Group A > A5b: Direct arr.append(null, badRow) evaluates rowHold BEFORE checking list === null
A5b ref: OK({"state":{"lines":null},"emitted":[]})
A5b inProc: FAIL({"_tag":"Evaluation","reason":"duplicate-key","detail":"two rows would hold the key \"dup\" on field \"k\""})
A5b printed: FAIL({"_tag":"Evaluation","reason":"duplicate-key","detail":"two rows would hold the key \"dup\" on field \"k\""})

stdout | Group A > A6: Transition.setAt (arr.with) on Key.by list with optionalKey(Int)=null, extraKey, nullRow
A6(opt:null) ref: OK({"state":{"lines":[{"a":1,"b":2}]},"emitted":[]})
A6(opt:null) inProc: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines.{undefined}.opt"})
A6(opt:null) printed: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines.{undefined}.opt"})
A6(extraKey) ref: OK({"state":{"lines":[{"a":1,"b":2}]},"emitted":[]})
A6(extraKey) inProc: OK({"state":{"lines":[{"a":1,"b":2,"extra":99}]},"emitted":[],"writes":[["lines"]]})
A6(extraKey) printed: OK({"state":{"lines":[{"a":1,"b":2,"extra":99}]},"emitted":[],"writes":[["lines"]]})
A6(nullRow) ref: FAIL({"_tag":"Evaluation","reason":"ill-typed","detail":"null written where the Schema holds no absence"})
A6(nullRow) inProc: FAIL({"_tag":"Evaluation","reason":"ill-typed","detail":"expected a record, got object"})
A6(nullRow) printed: FAIL({"_tag":"Evaluation","reason":"ill-typed","detail":"expected a record, got object"})

stdout | Group A > A7: Transition.move (arr.move) on Key.by list with source=null & badIdx, or empty table & non-comparable key
A7(nullSource+badIdx) ref: FAIL({"_tag":"Evaluation","reason":"ill-typed","detail":"expected an integer index, got string"})
A7(nullSource+badIdx) inProc: OK({"state":{"lines":null},"emitted":[],"writes":[]})
A7(nullSource+badIdx) printed: OK({"state":{"lines":null},"emitted":[],"writes":[]})
A7(empty+MapKey) ref: FAIL({"_tag":"Evaluation","reason":"unsupported","detail":"a value of no kind equality compares (a Map, a typed array, a class instance)"})
A7(empty+MapKey) inProc: OK({"state":{"lines":[]},"emitted":[],"writes":[]})
A7(empty+MapKey) printed: OK({"state":{"lines":[]},"emitted":[],"writes":[]})

stdout | Group B > B3: Node.Lit(Absent) written to whole state (target=[])
B3 ref: FAIL({"_tag":"Unwritable","target":"","detail":"cannot be deleted: write the whole value"})
B3 inProc: FAIL({"_tag":"Invalid","origin":"Write()","at":""})
B3 printed: FAIL({"_tag":"Invalid","origin":"Write()","at":""})

stdout | Group B > B4: Sparse array literal in Expr.lit changes length when printed via Compile.source
B4 sparse src: import {answerRefused,reads} from "@doeixd/metakit/lowered" | const k1=[,] | export default ((env)=>{try{const r0=reads(env);return {"ok":true,"value":k1};}catch(error){return answerRefused(error);}})
B4 sparse inProc len: 2 printed len: 1

stdout | Group C > C1: In-process Compile.transition with Effect Option in state and input
C1 noop ref: { same: true, writes: [], isOpt: true }
C1 noop inProc: {
  same: false,
  writes: [ [ 'opt' ] ],
  isOpt: false,
  optVal: { _tag: 'Some', value: 1 }
}
C1 box(Effect Option in input) ref: OK({"state":{"opt":{"_id":"Option","_tag":"Some","value":1},"box":{"opt":{"_id":"Option","_tag":"Some","value":2}}},"emitted":[]})
C1 box(Effect Option in input) inProc: FAIL({"_tag":"Invalid","origin":"Write(box)","at":"box.opt"})
C1 nullOntoNone ref: { same: true, writes: [], isOpt: true }
C1 nullOntoNone inProc: {
  same: false,
  writes: [ [ 'opt' ] ],
  isOpt: false,
  opt: { _tag: 'None' }
}

stdout | Group C > C2: In-process Compile.machine on Machine.each with keepingRows and Effect Option on row
C2 ref: OK({"state":{"rows":[{"id":"a","n":2,"note":{"_id":"Option","_tag":"Some","value":"hi"}}]},"emitted":[]})
C2 inProc: FAIL({"_tag":"Invalid","origin":"Write(rows)","at":"rows.{a}.note"})

stdout | Group D > D2: Match unmatched on null-prototype object holding a BigInt
D2 ref: FAIL({"_tag":"Evaluation","reason":"unmatched","detail":"no case names <unprintable value>"})
D2 inProc: THREW(TypeError: Cannot convert object to primitive value)
D2 printed: THREW(TypeError: Cannot convert object to primitive value)

stdout | Group D > D3: Path with form="storage" (no forms carried) reading Effect Option in Compile.expr
D3 storage form ref: 5 comp: {"ok":true,"value":{"_id":"Option","_tag":"Some","value":5}}

stdout | Group D > D4: Rec.make with optionalKey(Int) vs optionalKey(NullOr(Int))
D4 Rec.make(optionalKey(Int)): LowerUnsupportedError: [js/metakit.js.lowerTransition@3] the write to box: rec.make of fields not statically known

stdout | Group E > E2: Rule 35 flipping getters, throwing getters, proxies on state/input/supplied/message/options
E2(throwProxyState) MISMATCH:
  ref: {"_tag":"State","at":"n"}
  in:  {"_tag":"Unreadable","stage":"State","at":"","detail":"a value whose reading throws"}
  pr:  {"_tag":"Unreadable","stage":"State","at":"","detail":"a value whose reading throws"}
E2(throwProxyInput) MISMATCH:
  ref: {"_tag":"Input"}
  in:  {"_tag":"Unreadable","stage":"Input","at":"","detail":"a value whose reading throws"}
  pr:  {"_tag":"Unreadable","stage":"Input","at":"","detail":"a value whose reading throws"}
E2(throwProxySup) MISMATCH:
  ref: {"_tag":"Supplied"}
  in:  {"_tag":"Unreadable","stage":"Supplied","at":"","detail":"a value whose reading throws"}
  pr:  {"_tag":"Unreadable","stage":"Supplied","at":"","detail":"a value whose reading throws"}
E2 getters/proxies stateCalls=0 inputCalls=0 supCalls=0 mismatches=3
E2 machine checks done, mismatches=0

stdout | Group E > E3: Code-generation escaping & injection resistance in Compile.source (succeeding step)
E3 source length: 6811
E3 ref ok: true inProc ok: true printed ok: true
E3 __proto__ agree: true true 11 11
E3 emit agree: true true true
```

### Batch 2 — Stage Order (E1), Seeded Differential Sweep (F1, F2), Set `__proto__` (B6c-step), Custom Front `Lit` (B1c, B2c, B2c-NaN), G1–G3

```text
stdout | Group B2 > B6c-step: Set with own __proto__ record through Compile.transition (inProc & printed)
B6c-step(Set(rNull) vs Set(rPlain)) ref: OK({"state":{"eq":false},"emitted":[]})
B6c-step(Set(rNull) vs Set(rPlain)) inProc: OK({"state":{"eq":true},"emitted":[],"writes":[["eq"]]})
B6c-step(Set(rNull) vs Set(rPlain)) printed: OK({"state":{"eq":true},"emitted":[],"writes":[["eq"]]})
B6c-step(Set(rObj1) vs Set(rObj2)) ref: OK({"state":{"eq":true},"emitted":[]})
B6c-step(Set(rObj1) vs Set(rObj2)) inProc: FAIL({"_tag":"Evaluation","reason":"unsupported","detail":"a value of no kind equality compares (a Map, a typed array, a class instance)"})
B6c-step(Set(rObj1) vs Set(rObj2)) printed: FAIL({"_tag":"Evaluation","reason":"unsupported","detail":"a value of no kind equality compares (a Map, a typed array, a class instance)"})

stdout | Group B2 > B1c & B2c: Node.Lit(-0) and Node.Lit(undefined) with custom identity Front
B1c ref: { same: true, writes: [], posZero: true }
B1c inProc: {
  same: false,
  writes: [ [ 'n' ] ],
  posZero: false,
  emitPosZero: false
}
B1c printed: {
  same: false,
  writes: [ [ 'n' ] ],
  posZero: false,
  emitPosZero: false
}
B2c Eq.is(Lit(undef),null) ref: true comp: { ok: true, value: false }
B2c add(Lit(undef),1) ref: null comp: { ok: true, value: NaN }
B2c write Lit(undef) to Option ref: OK({"state":{"n":0,"opt":{"_id":"Option","_tag":"None"}},"emitted":[]})
B2c write Lit(undef) to Option inProc: FAIL({"_tag":"Invalid","origin":"Write(opt)","at":"opt"})
B2c write Lit(undef) to Option printed: FAIL({"_tag":"Invalid","origin":"Write(opt)","at":"opt"})

stdout | Final mini probes > B2c-NaN: why did Num.add(Lit(undefined), 1) return NaN in loweredOps?
B2c-NaN source: import {add,answerRefused,reads} from "@doeixd/metakit/lowered" | export default ((env)=>{try{const r0=reads(env);return {"ok":true,"value":add(undefined,1)};}catch(error){return answerRefused(error);}}) | 
B2c-NaN result: { ok: true, value: NaN }

stdout | Final mini probes > G1: Key.by State/Written failure segment key in Transition.step vs Compile.transition
G1 ref: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines.{undefined}.v"})
G1 inProc: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines.{undefined}.v"})
G1 printed: FAIL({"_tag":"Invalid","origin":"Write(lines)","at":"lines.{undefined}.v"})

stdout | Final mini probes > G2: arr.append multi-arg with null list and bad nested keyed field
G2(multi) ref: OK({"state":{"lines":null},"emitted":[]})
G2(multi) inProc: FAIL({"_tag":"Evaluation","reason":"duplicate-key","detail":"two rows would hold the key \"dup\" on field \"k\""})
G2(multi) printed: FAIL({"_tag":"Evaluation","reason":"duplicate-key","detail":"two rows would hold the key \"dup\" on field \"k\""})

stdout | Final mini probes > G3: Proxy with throwing `has` trap (Rule 35 parity between ref and Compile)
G3(hasTrap) ref: OK({"state":{"n":2},"emitted":[]})
G3(hasTrap) inProc: OK({"state":{"n":2},"emitted":[],"writes":[["n"]]})
G3(hasTrap) printed: OK({"state":{"n":2},"emitted":[],"writes":[["n"]]})

stdout | Group E > E1: Stage ordering matrix (Input, Supplied, State, Guard, GuardRefused, WriteValues, EmitValues, Writes, Written)
E1 stage ordering checked=9, mismatches=0

stdout | Group F > F1: Seeded sweep over Compile.machine (inProc & printed) vs Machine.dispatch
F1 seeded sweep: total=3500 steps (7000 comparisons), mismatches=0

stdout | Group F > F2: Machine.states (Checkout & StatesCart) + Compile.machineClient vs Machine.dispatchClient
F2 Machine.states Checkout: checked=16, fullMis=0, clientMis=0
F2 StatesCart sequence: steps=3, cartMis=0
```
