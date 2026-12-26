# Design review: MetaKit made descriptors (row 305)

**Subject:** `docs/design/metakit-made-descriptors-DESIGN.md` and `docs/design/metakit/decisions/305.md`
**Reviewer:** Gemini (independent adversarial design review)
**Edited:** the probes' code and output, and the inputs that got past a check, are left out; the class of value that got in is kept. The checks of each finding against the code are in the last section of [the note](../../metakit-made-descriptors-DESIGN.md).
**Date:** 2026-12-21

## Verdict

**rework**

The core architecture (descriptors carrying their own readers, verified against a private load-captured `WeakMap` by kind and deeply frozen, required `PathNode.read: { way, end }`, and frozen made implementation tables) is sound in principle, but the note cannot be built as written. Both headline claims fail:

1. **Five unclosed forgery paths** plus nested mutability and uncaptured `WeakMap` access still let caller-written functions run unchecked during evaluation, judging, and residualization.
2. **The claimed bundle-size savings do not happen as specified**: `Path.from` / `Path.forEnv` (`rootedAccessor`) still statically pulls `logicalDomain.ts` onto `step` and `judge`; `path` (`Path.of`) regresses heavily by pulling `logicalDomain.ts` and `platform.ts`; and `exprRead.ts`, `transitionRun.ts`, `ops/leftover.ts`, and `ops/partialRows.ts` still hold `ops/opaqueView.ts`, `readerPolicy.ts`, and `readerOptions.ts`.
3. **Key/hash laundering, cross-package breakage, and seam drift** (`Node.key`/`Artifact` laundering forged operators, `Interpreter.withAllowlist`/`mergeForeign`/`attestClaims`/`packages/entity` breaking on plain tables, and `compileNode.ts` diverging on `Free` paths) are not addressed.

Revise the design note to close these before Codex reviews it and before code is written.

---

## Findings (most serious first)

### 1. Five unclosed forgery paths still execute arbitrary caller functions

**Claim broken:** "Evaluation runs a part's functions only if MetaKit made that part, and refuses any other part by name. There are two places where a caller's own code runs, and both are declared as such: an opaque body (`run`) and an implementation given to `Operation.implement`." (Design note, "The decision" and §1–2.)

**Evidence (source + probes):**

1. **`FieldHoldKey` on a `Lit` inside a genuine `rec.make` call.**
   - `nodeOps.ts:75`: `FieldHoldKey = Symbol.for('metakit/Rec.keyedHold')` (re-exported by `path.ts:50` and `nodeKey.ts:29`).
   - `ops/rec.ts:96-98` and `writeHoldRun.ts:140-149`: `makeOp` (a genuine core operator) reads `descriptorOf(spec, FieldHoldKey)?.value` off its `Lit` first argument and executes `meta.hold(value)`.

2. **`HeldListId` on a plain object in `env` or `Lit`.**
   - `nodeOps.ts:77`: `HeldListId = Symbol.for('@doeixd/metakit/HeldList')`.
   - `pathStore.ts:81-94`: `isHeldList` checks only `hasOwn(value, HeldListId)`. `ops/eval.ts:95` skips `checkLeafReadable` for plain objects and held lists; `readOnce.ts:94` (`onTheWay`) passes plain objects straight through.
   - Downstream readers invoke `list.at` (`ops/eval.ts:154`, `pathStore.ts:129`), `list.pinOf`/`list.keyOf` (`ops/rows.ts:112-119`), `list.get`/`list.rebuild` (`ops/folds.ts:60,112`), `list.toArray` (`pathStore.ts:91`, `nodeText.ts:36-38`, `ops/foreignCall.ts:40`), `list.append` (`ops/arrOps.ts:138`), `list.setAt` (`ops/arrIndex.ts:78`, `pathStore.ts:171`), and `previous.rebuild` (`writeHoldRun.ts:75`).

3. **Public `ownFold` and global `Symbol.for` `BuiltKey` on folds.**
   - `nodeTree.ts:289-325`: `BuiltKey = Symbol.for('@doeixd/metakit/Fold.built')` is a global symbol, so any caller can put it on a fold of their own.
   - `build.ts:85`: `ownFold` is publicly exported on `@doeixd/metakit/build`. If `ownFold` remains public and calls `made('fold', fold)`, any caller can register arbitrary `evaluate`/`judge` functions under a kernel fold name.

4. **Forged `Implementation` records accepted by `Operation.implementations`.**
   - `operationImplementations.ts:241-291`: `Operation.implementations(name, ...list)` takes plain `Implementation` objects (`{ op, key, entry: { run, mismatch }, requires? }`) without verifying that `Operation.implement` or `Operation.derived` created them.
   - A caller can supply arbitrary `entry.mismatch` (which runs before `nulls: 'strict'` in `ops/foreignCall.ts:134` and can bypass `differenceFrom` for any spoofed key) and arbitrary `requires` records that `implementations` copies into the table it marks as `made`.

5. **`PathNode.set` (`HeldSetAccess.read` / `.write`) runs in `judge`, `residualize`, `Path.get`, and `Path.set`.**
   - `ops/partial.ts:512` (`lookupRead`, called by `ops/judge.ts:190` and `ops/residualize.ts:212`) calls `path.set.read`; `path.ts:346,401` call `set.read` and `set.write`. `evalNode` does not call `path.set.read`.
   - Row 305 explicitly lands *before* commit F of row 304 deletes `PathNode.set`. Until F lands, a path node carrying a caller's own set access runs it in `judge`/`residualize`, and causes `judge` and `evalNode` to disagree.

**Proposed change:**
- Make `FieldHoldMeta` (attached by `writeHolds.ts` / `artifactDecode.ts`), `HeldList` (`Keyed` instances in `keyedList.ts`), `Implementation` (returned by `Operation.implement` and `Operation.derived`), and `HeldSetAccess` (until F deletes it) `made` kinds checked via `isMade` before any method on them is invoked.
- Replace `BuiltKey` (`Symbol.for`) in `nodeTree.ts` with `made.ts` (plus a private `WeakMap<Fold, string>` for `ownerOf`), and remove `ownFold` from the public `@doeixd/metakit/build` export (keeping it internal for `machineEachFold.ts`, the sole non-test caller in the workspace).
- In `Operation.implementations`, verify `isMade('implementation', item)` for every item and `isMade('table', item.requires)` before copying `requires`.

---

### 2. The claimed bundle-size savings do not hold on `step`, `judge`, `compare`, or `path`

**Claim broken:** Section "The problem" and "What it saves": `step` drops ~0.4k under ceiling, `compare` drops to ~0.6k over, `judge` drops to ~0.3k over, and "No page of the budget test that lacks a custom operation, an opaque body or a raw path holds their readers, and the module lists say so."

**Evidence (source + probes):**

Probe 8 and Probe 8b (esbuild minified browser bundle of the exact `compare`, `step`, `judge`, and `path` sources from `scripts/test/metakitBudgets.test.ts`) plus static import tracing show five static edges the design note missed:

1. **`Path.from` and `Path.forEnv` pull `logicalDomain.ts` onto `step` and `judge` via `rootedAccessor`.**
   - `path.ts:500-548`: `Path.from` (`forSchema`) and `Path.forEnv` (used by `Transition.make` on `step` and `Expr.in` on `judge`) both call `rootedAccessor`.
   - `path.ts:535`: every property read calls `rootedAccessor([...segments, prop], fieldOf(prop), ...)`. `fieldOf(prop)` returns `Option.Option<PathSchema>`, which is `Option.none()` when stepping past declared fields.
   - Because `rootedAccessor` is live on `step` and `judge`, and must attach `{ _tag: 'Free', read: toLogicalValue }` whenever `schema` is `Option.none()`, neither esbuild nor Rolldown can tree-shake `logicalDomain.ts` (~3.5 KB) off `step` or `judge`.

2. **`Path.of` regresses the `path` page budget by pulling `logicalDomain.ts` and `platform.ts`.**
   - `scripts/test/metakitBudgets.test.ts:1430-1444`: the `path` budget page is `import * as Path from '@doeixd/metakit/path'; console.log(Path.of().segments)`, with modules `['absent', 'nodeKey', 'nodeOps', 'nodeTree', 'path', 'pathRoot', 'pathStore', 'plain']`.
   - If `Path.of` attaches `Free` (`toLogicalValue`), `path` pulls `logicalDomain.ts`, `platform.ts`, `loweredOption.ts`, `loweredTable.ts`, `nodeOrder.ts`, and `portable.ts` (~7–10 KB), blowing past its ceiling (`rolldown: 19_980, esbuild: 28_520`).

3. **`exprRead.ts` and `transitionRun.ts` still directly import `ops/opaqueView.ts`, `readerPolicy.ts`, and `readerOptions.ts`.**
   - `exprRead.ts:14,54,67,77` directly imports `runOpaque` from `ops/opaqueView.ts` and passes it to `evalNode` — keeping `ops/opaqueView.ts`, `callerView.ts`, `stateCopyBuiltins.ts`, and `logicalDomain.ts` (~8.4 KB combined in Probe 8b) on `compare`.
   - `exprRead.ts:18,19,175,198,230` imports `readForeignOption` (`readerOptions.ts`) and `checkReaderOptions` / `safeReaderOptions` (`readerPolicy.ts` -> `ops/arity.ts` + `readerOptions.ts`) — keeping `readerPolicy.ts` (5,374 B), `ops/arity.ts` (740 B), and `readerOptions.ts` (2,314 B) on `judge` and `readerOptions.ts` (2,245 B) on `compare`.
   - `transitionRun.ts:9,74` imports `readForeignOption` (`readerOptions.ts`) — keeping `readerOptions.ts` (2,255 B) on `step`, `stepAlone`, and `load`.

4. **`ops/judge.ts`, `ops/leftover.ts`, and `ops/partialRows.ts` still import `foreignEntry` from `readerOptions.ts`.**
   - `ops/judge.ts:46,86,219,360`, `ops/leftover.ts:6,138`, and `ops/partialRows.ts:15` all call `foreignEntry(foreign, name)` to test whether an open foreign call is bound. Unless `foreignEntry` / `ownDataOption` are replaced by tiny `isMade('table', ...)` + own-property checks in `made.ts` (or a leaf without `snapshotForeignTable`/`resolveRawEntry`/`readOptionResult`), `readerOptions.ts` remains on `judge`.

5. **Top-level side effects in `made(...)` and `stateCopyBuiltins.ts` risk defeating tree-shaking on `literal`, `compare`, and `judge`.**
   - `stateCopyBuiltins.ts:69-77` runs a top-level `for` loop mutating `typedArrays`. If `exprTerms.ts` (`Expr.opaque`) initializes `TERM_GIVES = made(...)` without `/* @__PURE__ */` (or shares a module with `Expr.lit` and `Expr.in` without pure annotation), `literal`, `compare`, and `judge` can retain `ops/opaqueView.ts`, `callerView.ts`, and `stateCopyBuiltins.ts`.
   - Likewise, every top-level `made('op', ...)` and `made('fold', ...)` call in `ops/*.ts` must carry `/* @__PURE__ */` (and `ops/foreignCall.ts:62`'s `plainBindings` must either be deleted or marked `/* @__PURE__ */`), or importing one operator from a multi-operator module retains all siblings.

**Proposed change:**
- Split typed and untyped accessors cleanly: `Path.from` / `Path.forEnv` should use a typed accessor that either refuses undeclared property traversal (throwing when `fieldOf(prop)` is `Option.none()` rather than silently dropping to `Free`, except where the parent Schema itself is `Schema.Unknown`/`Schema.Any`/index-signature, whose Schema-read already owns that case) or separates `Path.raw` / `Path.of` into their own subpath/module so typed pages (`step`, `judge`) never reach `logicalDomain.ts`. Decide explicitly whether the `path` budget page (`Path.of`) updates its ceiling (because `Path.of` genuinely constructs a raw path) or whether `Path.of` is replaced by `Path.from` in that budget.
- Update `exprRead.ts`, `transitionRun.ts`, `ops/judge.ts`, `ops/leftover.ts`, `ops/partialRows.ts`, `can.ts`, `guardExplain.ts`, and `residualJudge.ts` to replace `readForeignOption` / `checkReaderOptions` / `safeReaderOptions` / `snapshotPolicy` / `foreignEntry` with a tiny option-reader leaf that reads `options.foreign` and `options.rewritePolicy` once by own data descriptor and checks `isMade('table', ...)` / `isMade('policy', ...)`. Remove `runOpaque` from `exprRead.ts` (eval reads `node.gives.view` off the made `Term` descriptor instead).
- Move `Expr.opaque` (or `TERM_GIVES`) behind a `/* @__PURE__ */` lazy/pure boundary and wrap `stateCopyBuiltins.ts`'s `typedArrays` setup in a `/* @__PURE__ */` IIFE so bundlers can drop it whenever `Expr.opaque` is unused.
- Prototype and measure all affected budget pages (`step`, `stepAlone`, `load`, `compare`, `judge`, `path`, `literal`) with both esbuild and Rolldown before finalizing the row.

---

### 3. Shallow freezing and uncaptured `WeakMap` methods do not stop post-construction mutation or prototype hijacking

**Claim broken:** §2: "`made` freezes `descriptor` at every depth MetaKit owns and records it as made, as a `kind`. ... A genuine part changed after it was made cannot be: it is frozen."

**Evidence (source + probes):**

1. **`WeakMap.prototype` replacement after load bypasses a naive `WeakMap`.**
   - The note writes "holds a private `WeakMap`" without requiring load-captured built-ins.

2. **Nested mutable fields exist on every descriptor kind today.**
   - **Core ops:** `Num.addOp` and `Num.addOp.properties` are unfrozen. Mutating `op.properties.absorbing` or `op.properties.identity` changes `judge`/`residualize` without touching the top-level op.
   - **`Operation.define` (`operationDefine.ts:456-470`):** `descriptor.args` is the caller's own mutable array `spec.args` (`argsFrozen: false`); `descriptor.checkArgs` is an unfrozen array (`checkArgsFrozen: false`); each `checkArgs[i]` and `checkResult` `{ is, issue }` object is unfrozen (`checkArg0Frozen: false, checkResultFrozen: false`).
   - **`Operation.derived` (`operationDerived.ts`):** `descriptor.definition`, `params`, `where`, `obligations`, `ensures`, `implementation`, and `implementation.entry` are all unfrozen.
   - **`Operation.implementations` (`operationImplementations.ts:241-291`):** Individual `table[key]` entries are unfrozen (`entryFrozen: false`), and `table[IMPLEMENTATIONS_META].entries` is a `Map` (`metaEntriesIsMap: true`), which `Object.freeze` does NOT make immutable — anyone reading `table[IMPLEMENTATIONS_META].entries` can call `.set()`/`.clear()`.
   - **`RewritePolicy.trusted` and `RewritePolicy.verified` (`ops/rewritePolicy.ts:104-113`, `ops/lawsForeign.ts:485-495`):** Both policies are unfrozen (`trustedFrozen: false, verifiedFrozen: false`), and `verified(evidence)` closes over the caller's mutable `evidence` array without copying it.
   - **Getters already on an object survive `Object.freeze`:** Probe 9 confirmed `Object.freeze({ get x() { ... } })` still invokes the getter on read (`getterRan: 1`).

**Proposed change:**
- In `made.ts`, capture `WeakMap`, `WeakMap.prototype.get`, `WeakMap.prototype.set`, `Object.freeze`, `Reflect.ownKeys`, `Object.getOwnPropertyDescriptor`, `Object.hasOwn`, and `Function.prototype.call` at module load (directly in `made.ts` rather than importing `platform.ts`, so pages that keep `platform.ts` off stay small).
- Deep-freeze every MetaKit-owned sub-structure inside each constructor before calling `made`:
  - Core ops: freeze `op`, `op.properties`, and nested property objects (`identity`, `absorbing`, `associative`, `invertible`, `reflexive`, `monotone`, `total`).
  - `Operation.define` / `Operation.derived`: copy and freeze `args` (and freeze Schemas' ASTs via `schemaFreeze` if not already), freeze `checkArgs` and each `{ is, issue }`, freeze `checkResult`, freeze `claims` (already done), and deep-freeze `definition` (`params` pairs, `where`, `obligations`, `ensures`).
  - `Operation.implement` / `Operation.implementations`: freeze `entry` (`{ run, mismatch }`) and `Implementation`; copy entries into a null-prototype frozen record; store `IMPLEMENTATIONS_META` in a private `WeakMap` (returning a fresh copy or frozen array/read-only view from `implementationsMeta`) instead of exposing a mutable `Map` on a global symbol.
  - `RewritePolicy.verified`: snapshot the `evidence` array into a frozen copy at construction time (reading only genuine `ForeignRewriteEvidence` instances once by index) and freeze the returned policy.
- Because `made` is internal-only, verify that no constructor ever passes a caller-owned object directly to `made` without rebuilding it with own data properties.

---

### 4. `Node.key`, `Equal.equals`, `Artifact.encodeExpr`, and `Artifact.fingerprint` silently launder forged parts

**Claim broken:** §6: "printing, `Node.key`, hashes, equality, the artifact and history codecs: See the tag and never the function. The wire is unchanged." And "Done when: One forged part of each kind ... are each refused with one name by every reader."

**Evidence (source):**
- `nodeKey.ts:116`: `Call: ({ op, args }) => `${opKey(op)}(${args.map(at).join(',')})`` reads only `op.id` (or `foreignName(op)`).
- `artifactTable.ts:240-250`: `Call` emits `{ _tag: 'Core', id: op.id }` or `{ _tag: 'Foreign', id, version }` without checking `isMade`.
- Contrast with `Rows` (`nodeTree.ts:346`, `nodeKey.ts:131`, `artifactTable.ts:294`, `test/issue746.test.ts:1-12`): for a forged fold, `#746` established the invariant that `Node.key` throws and `Artifact.encodeExpr` fails with `UnsupportedNodeError`, explicitly because *"A forged reading under a kernel name would otherwise share the kernel fold's key and hash while evaluating differently."*
- Under §6 as written, a copy of `Num.addOp` with another `evaluate`:
  - evaluates to `Refusal('unsupported')` in `evalNode` / `judge` / `residualize` / `Compile` / SQL / prover,
  - yet produces the **exact same `Node.key`**, compares **`Equal.equals === true`**, and gets the **exact same `Artifact.fingerprint`** as the genuine `Num.add`,
  - and survives `Artifact.encodeExpr` -> `Artifact.decodeExpr`, coming back as the genuine `Num.add` that evaluates to `3` instead of `Refusal('unsupported')`!

**Proposed change:**
- Apply the `#746` rule uniformly to all `made` descriptor kinds (not just folds):
  - `Node.Call`, `Node.Path`, `Node.Opaque`, and `Node.Rows` throw on an unmade descriptor at construction (answering Open Question 4: yes).
  - `Node.key` throws and `Artifact.encodeExpr` / `Artifact.fingerprint` fail with `UnsupportedNodeError` on a node constructed around the constructors carrying an unmade `op`, `fold`, `read.end` (`Free`), or `gives` (`Term`).
  - Also update `nodeKey.ts:128` (`gives === 'state'` -> `gives._tag === 'State'`) and `historyBudget.ts:89-93` (`readGives` must validate `isMade` on `OpaqueGives` and `PathNode.read.end`, and `snapshotNode` must check `isMade` on `Call.op` and `Rows.fold` instead of blindly trusting `raw.op`).

---

### 5. Freezing `ForeignImplementations` to `Operation.implementations` breaks `Interpreter`, `attestClaims`, `ops/folds.ts`, and `packages/entity`

**Claim broken:** §5: "`foreign` takes only such a table. A plain record does not compile, and a cast one is refused at the first call, by name. About 30 places in tests pass one. ... This is the second answer that changes."

**Evidence (source):**

Searching `packages/` and `examples/` finds **five production call sites** (not just ~30 test sites) that construct or pass plain records or spread tables, plus **38+ test sites** across `packages/metakit/test/` and `packages/agent/test/`:

1. **`packages/metakit/src/interpreterBackend.ts:122-170`:**
   - `filterForeign` (`:126`) builds a plain `{}` for `Interpreter.withAllowlist`.
   - `mergeForeign` (`:140`) spreads `{ ...base, ...override }` for `Interpreter.step(..., { foreign })`.
   - `memoryBackendOf` (`:170`) defaults `ambient ?? {}` (a plain `{}` rather than `EMPTY_FOREIGN`).
   - All three produce unmade plain records that `evalNode` will refuse!
2. **`packages/metakit/src/ops/lawEquations.ts:68-70` (`attestClaims`):**
   - Copies `foreign` into a new plain frozen object `bindings = Object.freeze(Object.fromEntries(...))` and passes `bindings` to `applyForeign` (`:105`). That breaks `attestClaims` on every call!
3. **`packages/metakit/src/ops/folds.ts:96,109`:**
   - Falls back to `foreign ?? {}` when calling `probe` and `combine` (`rows.reduce`), passing a plain `{}` instead of `EMPTY_FOREIGN`.
4. **`packages/metakit/src/abstract/replay.ts:430`:**
   - Default parameter `state: Pick<AbstractState, 'foreign'> = { foreign: {} }`.
5. **`packages/entity/src/reading.ts:113-139` (`foreignOf`):**
   - Constructs a plain record via `Object.fromEntries(...)` and passes it to `settleNode` (`packages/entity/src/judgeRun.ts:139`).
   - Worse, `packages/entity/src/expr/defineOperator.ts:95` discards the `Operation` returned by `Operation.define` and caches only `.descriptor`, so `packages/entity` cannot call `Operation.implement(op, ...)` without refactoring `defineOperator.ts` and `primitive.ts` to retain the `Operation` handle.
6. **External & test sites:** `packages/agent/test/composedMachineTools.test.ts:91` passes an inline plain object; `packages/metakit/test/attestClaims.test.ts:252,254` spreads `{ ...table, [add.key]: add.entry }`; and ~38 sites in `packages/metakit/test/` pass inline `{ 'op@1': { run: ... } }` tables.
7. **Unmentioned behavior change:** Callers (including `Interpreter` and `attestClaims.test.ts`) can no longer compose or restrict tables via `{ ...a, ...b }` or `Object.fromEntries`; there is currently no blessed combinator to merge or filter two made tables.

**Proposed change:**
- Add blessed, `made`-preserving combinators on `Operation` (or `operationImplementations.ts`): e.g. `Operation.emptyImplementations` (the single `made` `EMPTY_FOREIGN`), `Operation.mergeImplementations(base, override)`, and internal `filterImplementations(table, allowlist)` (checking `isMade('table', ...)` on inputs and producing a new frozen `made('table', ...)`).
- Fix `interpreterBackend.ts` (`filterForeign`, `mergeForeign`, `ambient ?? EMPTY_FOREIGN`), `ops/lawEquations.ts` (stop cloning `foreign` into a plain object; check `isMade('table', foreign)` directly), `ops/folds.ts` (`foreign ?? EMPTY_FOREIGN`), `abstract/replay.ts` (`EMPTY_FOREIGN`), and `packages/entity/src/{reading.ts,expr/defineOperator.ts,expr/primitive.ts}` (retain `Operation` and build the table via `Operation.implementations`).
- Document this in the note's "Breaks" section.

---

### 6. `PathNode.read: { way, end }` misses readers/builders in `src` (and other packages) and creates a `Compile` seam divergence

**Claim broken:** §3: "The helpers that join and insert forms stay the only code that rebuilds the field. They gain one for dropping the first position, which three sites do by hand (`machineEachRewrite.ts`, `relationScope.ts`, `prove/patchRows.ts`). ... This changes one answer. ... The wire is unchanged."

**Evidence (source):**

1. **`compileNode.ts:700-725` diverges on `Free` paths.**
   - `compileNode.ts:700` reads `formAt(path.forms, offset + position)` and lowers `'storage'` as `unwrapOption(..., true)` followed by `Lowered.read(last)` (`:725`). It never runs `toLogicalValue`.
   - Section 3 changes paths that start at a declared place and go past what the Schema declares to run `toLogicalValue` (`end: { _tag: 'Free' }`), refusing class instances and unwrapping nested `{ b: Option.some(1) }` -> `{ b: 1 }`.
   - If `compileNode.ts` treats `end._tag === 'Free'` as `'storage'`, `Compile` and `evalNode` will disagree on those paths (a seam defect under rule 47).

2. **Missed `forms` readers/builders in `packages/metakit/src`:**
   - `ops/kind.ts:75-86` (`readsAlike`): compares `left.forms` and `right.forms` directly (must compare `way` and `end._tag` / `end.form`).
   - `ops/partial.ts:470,483,486`: passes `path.forms` to `lookupPartial` and `enterRead`.
   - `exprMatch.ts:239-250`: reads `on.node.forms` and appends a form for the discriminant segment.
   - `exprRules.ts:224`: builds `Node.Path` using `Node.formsJoined(place, [formOf(ast)])`.
   - `artifactTable.ts:238`: encodes `path.forms` to wire (must map `{ way, end: { _tag: 'Form', form } }` -> `[...way, form]`, `{ way: allStorage, end: Free }` -> omitted, `{ way: nonStorage, end: Free }` -> `[...way, 'storage']` so wire format and hashes stay identical).
   - `bundleDecode.ts:212,297-298` and `artifactClaims.ts:277-292`: validate carried wire `forms`.
   - `interpreterPrepare.ts:59`: destructures `{ segments, bound, forms }` from `Path`.
   - `historyBudget.ts:190,200`: snapshots `Path.forms` when cloning an expression.
   - `build.ts:81`: publicly exports `readForms` and `joinedReadForms` on `@doeixd/metakit/build`.
   - Additional `forms` rewriters: `abstract/support.ts:152`, `changeRows.ts:225`, `keyedRegion.ts:513`, `machineEach.ts:140`, `machineEachRewrite.ts:57,66`, `policyMake.ts:195`, `prove/patchRows.ts:37,49,184`, `relationScope.ts:88`, `sqlKeyed.ts:425`, `sqlStatements.ts:1548`, `transitionLift.ts:74,219`, `nodePaths.ts:117,148`, `exprTerms.ts:223`.
   - Actual `Node.Path` construction count in `packages/metakit/src` is **110** (note says "About 85"), plus **cross-package `Node.Path` and `Node.Opaque` builders** the note missed entirely:
     - `packages/entity/src/expr/operand.ts:299,310,334`
     - `packages/entity/src/expr/operator.ts:253,257`
     - `packages/entity/src/expr/relation.ts:105`
     - `packages/entity/src/expr/primitive.ts:113`
     - `packages/remote-drizzle/src/rewrites.ts:163`
     - `packages/remote/src/maintained/coverage.ts:36,49`

**Proposed change:**
- In `compileNode.ts:700`, explicitly refuse `end._tag === 'Free'` (by name) if `Compile` cannot lower `toLogicalValue`, or lower it to match evaluation. Add a seam test comparing `evalNode` and `Compile` on a path past a declared place.
- Update the note's §3, §6, and "Breaks" sections to list `ops/kind.ts`, `ops/partial.ts`, `exprMatch.ts`, `exprRules.ts`, `artifactTable.ts`, `interpreterPrepare.ts`, `historyBudget.ts`, `build.ts`, and the cross-package builders in `packages/entity`, `packages/remote`, and `packages/remote-drizzle`, plus the exact wire bijection for `read: { way, end }` <-> `forms?`.

---

### 7. `Conformance.checkOpSoundness` and its mutation test break on modified core operators

**Claim broken:** §2: "A forged descriptor (`{ ...genuine }` ...) is not in the map and is refused, even if every function on it is genuine." (No exception or replacement noted for conformance checks.)

**Evidence (source):**
- `packages/metakit/test/conformance.test.ts:26-29`:
  ```ts
  it('holds the operator it is given, not the one its id names', () => {
    const swapped = { ...coreOps['num.add'], evaluate: coreOps['num.sub'].evaluate }
    expect(Conformance.checkOpSoundness(swapped).ok).toBe(false)
  })
  ```
- `packages/metakit/test/references-step9.mutations.ts:25-33`: this test is the sole killer for the mutation `'checkOpSoundness checks one fixed operator whatever it is given'` (`cases(op)` -> `cases(coreOps[id])`).
- Under row 305, `swapped` is an unmade descriptor:
  - If all readers in `checkOpSoundness` (`evalNode`, `residualizeNode`, `judgeNode`, Tier 3) refuse `swapped` uniformly with `Refusal('unsupported')`, `sameAnswer(refusal, refusal)` is `true` and `checkOpSoundness(swapped).ok` flips to **`true`**, breaking the test and leaving the mutation alive!
  - Even if Tier 3 fails to check `isMade` and disagrees, the test would pass for the wrong reason (forgery instead of `num.sub` disagreeing with `num.add`'s laws).
- Checked other consumers: `mutantExpr.ts` only swaps genuine core operator descriptors (`ordLtOp` <-> `ordLteOp`, etc.), `propertyChecks.ts` and `foldChecks.ts` pass candidate `properties` separately alongside genuine `op`/`fold`, and `@doeixd/metakit/language` (`language.ts`) only groups `Operation.define` operations. None of those need forged core ops.

**Proposed change:**
- Decide explicitly in the note how `Conformance.checkOpSoundness` handles an unmade `Node.Op`: the cleanest fix is for `checkOpSoundness` itself to check `isMade('op', op)` and report an immediate failure (e.g. `checks.expect('evaluation', ..., false, 'operator was not made by MetaKit')`) — which keeps `checkOpSoundness(swapped).ok === false` AND still kills the mutation in `references-step9.mutations.ts:25` (when mutated to `cases(coreOps[id])`, the call uses genuine `coreOps['num.add']` unless `checkOpSoundness` checks `op` directly). Update `conformance.test.ts:26` to test both the unmade refusal and genuine operator selection (`str.concat` vs `num.add`).

---

### 8. `callerView.ts` role change is misclassified, and `ops/opaqueView.ts` (also a `reader`) was overlooked

**Claim broken:** §4: "`callerView.ts` is then an implementation 'handed the reader that walks a body', which is how `valuesAndReaders.ts` defines the role `value`. Its role changes from `reader` to `value` for that reason."

**Evidence (source):**
- `packages/metakit/test/support/valuesAndReaders.ts:1-25, 409, 540`:
  - `ops/opaqueView.ts` is ALSO marked `'reader'` (`:409`) and imports `unreadable` as a value from `ops/eval.ts` (`ops/opaqueView.ts:9`). The note does not mention `ops/opaqueView.ts`'s role or its `unreadable` import.
  - `callerView.ts` is marked `'reader'` (`:540`), imports only `effect` and `'shared'` modules (`stateCopyBuiltins.ts`, `copyWalk.ts`, `loweredOption.ts`, `loweredTable.ts`, `platform.ts`), and is imported by both `ops/opaqueView.ts:6` and `guardExplain.ts:26` (a reader, for Schema admission checks with no term evaluator).
  - By `valuesAndReaders.ts`'s own definitions:
    - `ops/opaqueView.ts` (`runOpaque`, once it takes `evaluate` as a parameter and constructs the refusal without importing `ops/eval.ts`) **does** match `'value'` ("an operator's or a fold's own implementation, which is handed the reader that walks a body", alongside `ops/foreignCall.ts`, `ops/rows.ts`, `ops/partialRows.ts`, `transitionStep.ts`).
    - `callerView.ts` does **not** match `'value'` — it defines no program part and takes no term evaluator (`throughView` wraps any JS value in a read-once proxy over a `Copying` walk, shared with `guardExplain.ts`). It matches **`'shared'`** ("data and helpers both sides use... It defines no program part and interprets none; values import it, so it is held to the value rule"), beside `stateCopy.ts`, `copyWalk.ts`, and `stateCopyBuiltins.ts`.
- **Import cycle check:** Once `ops/opaqueView.ts` drops both `evalNode` and `unreadable` from `ops/eval.ts` (keeping at most a type import), `exprTerms.ts -> ops/opaqueView.ts -> callerView.ts -> {stateCopyBuiltins, copyWalk, loweredOption, loweredTable, platform}` has **no import cycle**.

**Proposed change:**
- Move `unreadable` (or a small refusal helper) out of `ops/eval.ts` so `ops/opaqueView.ts` has zero value imports from `ops/eval.ts`.
- Classify `ops/opaqueView.ts` as `'value'` (matching `ops/rows.ts` and `ops/foreignCall.ts`) and `callerView.ts` as `'shared'` (matching `stateCopy.ts`, `copyWalk.ts`, and `stateCopyBuiltins.ts`), not `'value'`.

---

### 9. Inaccurate `structuredClone` statement in §2

**Claim broken:** §2: "A structured clone of a part throws `DataCloneError`, since it holds functions. A clone of a term made only of declared paths and literals holds none and still works, as far as it does today."

**Evidence (probe):**
  - `structuredClone(Path.from(Schema.Struct({ x: Schema.Int })).x.node)` **already throws `DataCloneError` on HEAD** (`cloneTyped: 'DataCloneError'`), because `ast` (and `root.ast`) holds Effect's `SchemaAST`, which contains functions/symbols.
  - Conversely, `structuredClone(Path.of<{ readonly x: number }>().x.node)` **succeeds on HEAD** (`cloneRaw: 'cloned'`) and **will start throwing `DataCloneError`** after row 305 because `read.end` (`Free`) now holds a function.

**Proposed change:**
- Correct §2 and "Breaks": `structuredClone` of a declared path already throws `DataCloneError` (due to `SchemaAST`), and `structuredClone` of a raw path (`Path.raw` / `Path.of`) will now also throw `DataCloneError` (only `Lit` terms and `ast: Option.none()` paths with `Form` ends survive `structuredClone`).

---

## Answers to the four open questions

### 1. A declared `Schema.Unknown` below a struct — unifying with the read plan

Unifying the Schema-directed read and Schema-free read into one plan walker is **sound only if `Free` and `Unknown` remain distinct plan nodes**, because they have **opposite semantics on Effect `Option`**:
- Today `heldRead.ts:27-37` reads `formOf(Schema.Unknown.ast)` as `'value'`, which **refuses** an Effect `Option` (`"an Effect Option where its Schema declares none"`).
- `logicalDomain.ts:12-13` (`toLogicalValue`, i.e. `Free`) **unwraps** an Effect `Option` (`Option.some(1)` -> `1`, `Option.none()` -> `null`).

Collapsing `Schema.Unknown` and `Free` into one "empty plan" would silently change `Schema.Unknown` to unwrap `Option`s.

Second, on **bundle size**: if every typed path pulls the full `logicalDomain.ts` walker because the read-plan interpreter statically calls it for `Unknown` / `Free`, then typed scalar pages (`step`, `judge`, `load`) lose the 3.5 KB saving row 305 aims for. The cleaner design is:
- Keep `ReadEnd` as a sum where simple scalar/identity forms (`exact`, `option`, `value` at a leaf) do not import the deep walker, and a plan node that actually needs the deep walker (`Free`, `Unknown` inside a struct, or a composite read plan in commit F) carries its own `made` runner function.
- Under that design, `Free` becomes **one `made` plan among others** (specifically the Schema-free plan that unwraps `Option`s, distinct from the `Unknown` plan that refuses `Option`s), and a page with only scalar/plain-struct paths still imports neither `logicalDomain.ts` nor the deep walker.

### 2. Is `callerView.ts` a `value` by the definition of the roles?

**No — it is `shared`, while `ops/opaqueView.ts` is `value`.** See Finding 8:
- `ops/opaqueView.ts` (`runOpaque`, handed `evaluate` and stripped of its `unreadable` import from `ops/eval.ts`) directly fits `valuesAndReaders.ts`'s `value` definition ("an operator's or a fold's own implementation, which is handed the reader that walks a body").
- `callerView.ts` (`throughView`) defines no program part, interprets no term, takes no term evaluator, and is shared with `guardExplain.ts:26` (a reader running Schema admission checks). Calling it `value` stretches the rule to get past Rule 26; classifying it as `shared` (with `copyWalk.ts`, `stateCopy.ts`, and `stateCopyBuiltins.ts`) matches both its imports (all `shared` + `effect`) and its definition.

### 3. Ways to run a function MetaKit did not make that the note does not close

Yes — six concrete ways (five probed above, plus Schema checks):
1. **`FieldHoldKey` (`Symbol.for('metakit/Rec.keyedHold')`)** on a `Lit` passed to genuine `Rec.makeOp` (Finding 1.1).
2. **`HeldListId` (`Symbol.for('@doeixd/metakit/HeldList')`)** on a plain object in `env` or `Lit` (Finding 1.2).
3. **Public `ownFold` (`build.ts:85`) and global `BuiltKey` (`Symbol.for('@doeixd/metakit/Fold.built')`)** on `Rows.fold` (Finding 1.3).
4. **Forged `Implementation` passed to `Operation.implementations`** (`entry.mismatch` and `requires`, Finding 1.4).
5. **`PathNode.set`'s `read` and `write`** (live in `ops/partial.ts:512` / `judge` / `residualize` / `Path.get` / `Path.set` until commit F deletes it; Finding 1.5).
6. **Post-construction mutation of nested unfrozen fields** (`checkArgs[i].is`, `checkResult.is`, `op.properties`, `definition`, `table[key]`, `IMPLEMENTATIONS_META.entries`, `verified`'s `evidence` array) and **`WeakMap.prototype` monkey-patching** (Finding 3, Probes 5, 6, 9).

On the other items listed in Question 3:
- **A Schema's own checks (`Schema.filter`):** Runs inside `Operation.define`'s compiled `checkArgs`/`checkResult`, inside `Step`'s `Input`/`Supplied`/`State`/`Written` checks, and inside `arr.with` / `writePlanOf` / `Path.set`. That is caller-declared validation code (as the note acknowledges), provided `Operation.define` freezes the Schema AST (`schemaFreeze.ts`) and the compiled `{ is, issue }` guards so a caller cannot swap a filter after definition.
- **A getter on a frozen part:** `Object.freeze` does NOT stop an accessor already present on an object. This is closed only because `made` is private and MetaKit's own constructors create fresh plain-data objects (never passing a caller-supplied object straight into `made`).
- **A descriptor reached through a `Proxy`:** Closed. A `Proxy` has a distinct object identity from its target, so `WeakMap.prototype.get` returns `undefined` for `new Proxy(genuine, ...)`.

### 4. Should a forged part be refused where a term is built, as well as where it is read?

**Yes — both.**
- `Node.Rows` already enforces this exact rule (`nodeTree.ts:358-363`, `#746`): it throws at construction and every reader refuses a node built around the constructor.
- Enforcing `isMade` in `Node.Call`, `Node.Path`, and `Node.Opaque` (in addition to `Node.Rows`) makes forged terms unbuildable through public constructors (correct by construction, row 293), lands mistakes on the line the term was built, and prevents forged terms from entering `Node.key`, `Equal.equals`, or `Artifact.encodeExpr` where they would collide with genuine terms.
- Keeping the `isMade` check at read time (evaluation, judging, residualizing, prepared interpreter, kept folds, `Compile`, SQL, prover, `Node.key`, `Artifact`) still catches forged plain objects created around `Node.*` by a cast or a spread of a node with another `op`.

---

## Checked and found sound

- **Recording the whole descriptor (not just the reader function) in one private `WeakMap<object, MadeKind>`:** Sound (once `WeakMap.prototype.get`/`set` are captured at load). It stops copying a genuine reader onto a forged descriptor with false guards or a false null rule, stops substituting a genuine part of the wrong kind (e.g. a table for an operator), and stops `new Proxy(genuine, ...)`.
- **Refusing a descriptor from a second copy of the package:** Sound and consistent with existing sealed obligations and `Refusal`'s private `#brand` (`nodeOps.ts:86-98`). Including the hint about duplicate package installs in the refusal detail is helpful.
- **Replacing `JSON.parse` / object-spread descriptors:** Refused automatically by `WeakMap` identity; no brand field can be copied by `{ ...genuine }` or JSON round trips.
- **Moving the foreign-table snapshot to `Operation.implementations` (when entries and `Implementation`s are properly verified and frozen):** Sound. It preserves the mid-evaluation immutability guarantee (an opaque body or implementation cannot mutate a table mid-run) while removing per-evaluation table snapshotting from `ops/eval.ts`, `ops/judge.ts`, and `ops/residualize.ts`.
- **Splitting `Path.make(segments, ast)` and `Path.raw(segments)`:** Sound for explicit path construction; eliminates accidental schema-less `Path.make(segments)` calls (though `Path.from`/`Path.of` still need the `rootedAccessor` split in Finding 2).
- **Carrying `OpaqueGives` as `{ _tag: 'Term', view, take } | { _tag: 'State' }`:** Sound for keeping `callerView.ts` off `Transition.opaque` and `Machine.each` (`State` needs no reader), provided `nodeKey.ts:128`, `historyBudget.ts:89-93`, and cross-package `Node.Opaque` sites are updated and `Expr.opaque` does not pull `stateCopyBuiltins.ts` into pages that don't call `Expr.opaque`.
- **No conflict with `mutant*.ts`, `propertyChecks.ts`, `foldChecks.ts`, or `language.ts`:** Inspected all four; none of them construct spread/modified `Node.Op` or `Node.Fold` descriptors (only `conformance.test.ts:27` does, covered in Finding 7).
- **Wire format stability for `PathNode.read`:** Sound if `artifactTable.ts:238` maps `{ way, end }` back to the exact `forms?` wire representation (`undefined` when all `way` are `'storage'` and `end` is `Free`; `[...way, 'storage']` when any `way` is non-storage and `end` is `Free`; `[...way, end.form]` when `end` is `Form`), and `artifactDecode.ts` / `interpreterLoad.ts` invert that bijection.
