# Compile as a pipeline of typed lowering passes

**Status: designed and revised 2026-12-09 (after cold read and independent design review; see [probe report](./metakit/probes/design-review-compile-passes-2026-12-09.md) and [decision 200](./metakit/decisions/200.md)). Nothing here is built yet except what is marked built.**

MetaKit lowers one definition (an expression, a transition, a machine, or a Schema) into several outputs: a plain JavaScript step for a page (`@doeixd/metakit/compile`), SQL text or Drizzle SQL (`@doeixd/metakit/sql`, `/drizzle`), a Z3 query (`@doeixd/metakit/prove`), a specialized expression (`Expr.specialize`), and a change plan (`@doeixd/metakit/change`). This note turns lowering into a **pipeline of small typed passes** so that every target shares one computation of each semantic fact and every pass is held to the reference evaluator by a generated law.

Each claim carries one mark: *built* (in the source at `0543c554c`), *measured* (from a probe or test), *designed* (proposed here), or *idea* (recorded, not scheduled).

## The problem: every reader works out the same facts again

Before any target can emit code, SQL, or a proof, it must answer the same questions about a definition: where `Option`s, declared sets, and keyed lists live in the state and how writes rebuild them; whether a node may refuse, be `NaN`, or hold a NUL byte (`\0`, which Postgres rejects); whether a numeric term is bounded or integral; and in what order a step checks its input, guard, emits, and writes.

Today each reader walks the Effect `SchemaAST` for itself while emitting output (`compileScope.ts`, `compileNode.ts`, `compileRows.ts`, `compileLower.ts`, `sqlShapes.ts`, `sqlOperandKinds.ts`, `sqlPresence.ts`, `changeLinear.ts`). Two readers computing the same fact two ways diverge at edge cases. Across the 19 soundness reports of 2026-12-06 and 07 (170 High findings, *measured*):

- 75 involved a held form (`Option`, set, keyed list, or hold plan) rebuilt by one path and dropped by another.
- 27 involved `Compile` disagreeing with `Transition.step`.
- 21 involved a shape fact (may refuse, `NaN`, NUL, operand kind) read differently by two readers.
- 8 involved `-0` normalization missed by one reader.
- 2 involved step refusal order (`Machine.each` vs `semantics.md` §6).

The fixes that lasted made two paths share one artifact: `Compile`'s in-process executor and printed module share one `J.Module` (`7c28d1e2b`, *built*), and `observedPlanOf` derives from `compileHoldPlan` (`transitionObservePlan.ts:131`, *built*).

## Core types: `Pass`, `Pipeline`, `LowerUnsupportedError`

A **pass** is a typed value with pure build-time metadata (`meta`, `kind`) and a `run` function. To avoid Effect 4 `Result`/`Effect` union mismatches (where `Result` is not assignable to `Effect`), keep sync compilation zero-overhead (Rule 11), and preserve exact error narrowing, `Pass` is a discriminated union of `SyncPass` and `EffectPass` (*designed*):

```ts
export interface PassMeta<Id extends string = string> {
  readonly id: Id
  readonly version: number
}

export type PassKind = 'rewrite' | 'annotate' | 'lower' | 'target-rewrite' | 'emit'

export interface SyncPass<in In, out Out, out E = never, Id extends string = string> {
  readonly _tag: 'SyncPass'
  readonly meta: PassMeta<Id>
  readonly kind: PassKind
  readonly run: (input: In) => Result.Result<Out, E>
}

export interface EffectPass<
  in In,
  out Out,
  out E = never,
  out R = never,
  Id extends string = string,
> {
  readonly _tag: 'EffectPass'
  readonly meta: PassMeta<Id>
  readonly kind: PassKind
  readonly run: (input: In) => Effect.Effect<Out, E, R>
}

export type Pass<in In, out Out, out E = never, out R = never, Id extends string = string> =
  | SyncPass<In, Out, E, Id>
  | EffectPass<In, Out, E, R, Id>
```

**Why `Pass` carries no `Law` function:** `@doeixd/metakit/pass` is a build-side entry, and `@doeixd/metakit/kit` (which re-exports `Pass.rewrite`) is browser-safe (`entry-closures.test.ts` forbids both from reaching evaluators or `Arbitrary` generators). By Rules 26, 28, and 29, `Pass` carries only pure metadata (`meta`, `kind`); executable law harnesses live in `@doeixd/metakit/pass/laws` and bind to passes by typed reference (Rule 22).

**Left-to-right `Pipeline` composition:** Instead of variadic tuple chaining (which hurts polymorphic inference, error locality, and `tsc` scaling), pipelines compose left-to-right using `NoInfer<Out>` so any stage mismatch errors on the exact `Pipeline.then(...)` line in O(1) type-checking per step (*designed*):

```ts
const jsPipeline = Pipeline.start(Normalize.forTransition()).pipe(
  Pipeline.then(Annotate.forTransition()),
  Pipeline.then(Js.lowerTransition()),
  Pipeline.then(Js.printModule()),
)

// Sync pipelines run synchronously with zero Effect runtime overhead:
const output = Pipeline.runSync(jsPipeline, transition)
// Adding any EffectPass promotes the pipeline to EffectPipeline, run with Pipeline.runEffect.
```

A pipeline's **identity** is its ordered list of `(pass.meta.id, pass.meta.version)` pairs, deterministically hashed for stored-output caches (`sqlStoredCompile.ts`, `EvidenceStore`). `Pipeline.runWithTrace(pipeline, input)` records `(meta, input, output)` at every stage as plain data so `@doeixd/metakit/pass/laws` can pinpoint the first failing pass.

**One lowering refusal type (`LowerUnsupportedError`):** `@doeixd/metakit` already exports `Transition.Refused` (`_tag: 'Refused'`) for run-time step refusals, and SQL returns `Result<..., SqlUnsupportedError | Refused>` to keep run-time refusals distinct from static target limits (Rule 5). Build-time lowering refusals therefore unify under **`LowerUnsupportedError`**—never `Refused`—collecting every unlowerable part in one non-empty list (*designed*):

```ts
export interface UnsupportedPart {
  readonly at: string
  readonly detail: string
  readonly fix?: string | undefined
}

export class LowerUnsupportedError extends Data.TaggedError('LowerUnsupportedError')<{
  readonly target: string
  readonly pass: PassMeta
  readonly parts: readonly [UnsupportedPart, ...ReadonlyArray<UnsupportedPart>]
}> {}
```

During Item A, `Compile.*` keeps throwing `Compile.Unlowerable` at the `compileStep.ts` boundary so existing callers and soundness tests remain green; `Compile.Unlowerable`, `SqlUnsupportedError`, and `prove`'s internal `Unsupported` cut over to `LowerUnsupportedError` together in Item F.

## The four representations and `Annotated<Def>`

There is **no shared middle IR** between MetaKit terms and target trees (Rule 8: a second tree is one more representation every reader must agree on). Lowering moves through four representations (*designed*):

1. **The definition (`Def`):** One of four concrete shapes: `Expr<Env, A>` (with its `PathRoot[]` anchors), `Transition<S, I, E, Sup>`, `Machine<S, T>` (respecting `clientOnly` arm filtering before lowering), or `SchemaAST` (for `Sql.toCheck`), plus an optional Phase 1 specialization `Receipt`.
2. **The annotated definition (`Annotated<Def>`):** A branded wrapper holding the definition alongside a lazily populated, memoized fact table. Because `Node.Binder` (`nodeTree.ts:22`) is `{ readonly slot: symbol }` and does not carry its fold source, `Annotate` builds a one-pass lexical `Binder -> SourceAsts` map per root. `Annotated` exposes three query surfaces:
   - `nodeFact(root, node)` (expression-level facts: `Shape`, `Held` for reads)
   - `targetFact(root, target)` (non-`Node` Schema targets: `(stateAst, write.target)`, `(rowAsts, [field])` for `rows.patch`, `arr.append`)
   - `checkFact(root, boundary)` (`portableCheck` options for `input` / `supplied` when no raw AST is present)
3. **A target's tree:** `J.Module` (`compileJs.ts`), `ReadonlyArray<SqlPiece>` (`sqlPieces.ts`), or Z3 terms (`prove/lowerTypes.ts`).
4. **The output:** JavaScript source or in-process step, SQL text + parameters, Drizzle `SQL`, or a `Verdict`.

Phase 1 rewrites must preserve internal node metadata symbols (`FieldHoldKey` on `rec.make` literals, `EACH_GUARD_KEY` / `EACH_PATCH_KEY` on `Machine.each` folds) until they migrate into `Held` or typed AST fields.

## The five phases

The types enforce phase order: rewrites take `Def`, `Annotate` produces `Annotated<Def>`, and target lowerers require `Annotated<Def>`, so a rewrite can never run after facts are computed and facts are never stale (*designed*).

### Phase 1: Rewrite (`Def -> Def`, law *Same*)

- **Specialize (parameterized):** `Specialize.under({ partial, assumptions, rewritePolicy })` wraps `Expr.specialize` (item 20, *built*). Naming the input `assumptions` (from `Abstract.facts`) keeps it distinct from Phase 2 `Annotate` facts. Because `Sql.toWhere`, `Sql.lowerUpdate`, `Sql.updateProblem`, and `Compile` specialize under different inputs (or none), `Pipeline.defaultFront` runs `[Normalize]`, while `Pipeline.specializingFront(opts)` runs `[Specialize.under(opts), Normalize]`.
- **Normalize:** Canonicalizes literals (`-0` to `0`, `undefined` to `null`) once for every target. Idempotent.
- **Author rewrites:** Registered via `Pass.rewrite` and inserted with `Pipeline.after(Normalize.pass, myPass)` in `@doeixd/metakit/kit`.

### Phase 2: Annotate (`Def -> Annotated<Def>`, law *Sound*)

Build-side fact modules live under `packages/metakit/src/passes/` (distinct from the kernel module `src/facts.ts`). Each is computed lazily when a target asks for it:

| Fact | What it answers | Replaces |
|---|---|---|
| **Held** (`passes/held.ts`) | Where `Option`, declared sets, and keyed lists live; how writes rebuild them (`compileHoldPlan`) | Schema walks in `compileScope.ts`, `compileNode.ts`, `compileRows.ts`, `compileLower.ts`, `sqlPresence.ts`, `transitionObservePlan.ts` |
| **Shape** (`passes/shape.ts`) | Separate, named queries: `mayRefuse`, `mayHoldNul`, `mayBeNaN`, `operandKind`, `isSafeBounded` (within `±2^53−1`, floats allowed), `isIntegerOrNull` (unifying `ops/integerTerm.ts` and `sqlShapes.ts`), and `linearIntegral` / `exactDomain` (`changeLinear.ts`) | Duplicated checks across `sqlShapes.ts`, `sqlOperandKinds.ts`, `changeLinear.ts` |
| **Footprint** (`passes/footprint.ts`) | Read/write places of a step or expression | Wraps `footprint.ts`, `footprintWalk.ts` |
| **Schedule / WriteStepOrder** (`passes/schedule.ts` + kernel `writeStepOrder.ts`) | Canonical `semantics.md` §6 step order AND exact 5-stage per-write check sub-order (`Variant -> Hold -> InsideOption -> MissingParent -> Mutate`, plus `emit.when === true`). Kernel `WriteStepOrder` is shared by `Transition.step`, `Machine.each` (at construction time), `Compile`, and `Interpreter.prepare`; SQL `lowerUpdate` derives its declarative `StepObligations` from the same structure | Hand-coded orders in `compileLower.ts`, `transitionStep.ts`, `sqlStatements.ts`, `machineEachFold.ts` |
| **Plans** (`passes/plans.ts`) | `Change.plans` (`Keep`, `KeepWhile`, `Update`, `Evaluate`) as an `EffectPass` when a decider is supplied | Wraps `change*.ts` |

### Phase 3: Lower (`Annotated<Def> -> Tree`, law *Runs*)

Each target reads facts from `Annotated<Def>` instead of walking `SchemaAST`, and collects all unsupported parts into one `LowerUnsupportedError`:

- **JavaScript (`J.Module`):** `compileNode.ts`, `compileRows.ts`, `compileLower.ts`, `compileCheck.ts`, `compileHeld.ts`. Preserves `clientOnly` filtering and `ProgramId` (`vite.ts` `loadables()`). Constant hoisting stays inside `Js.lower` in Item A.
- **SQL (`SqlPiece[]`):** `sqlLowering.ts`, `sqlOperators.ts`, `sqlBuilders.ts`, `sqlRefusal.ts`, `sqlRelatedRows.ts`. Dialect-specific parts (`postgresType`, casts, collations) stay in SQL.
- **Z3 (`prove/lower*.ts`):** One-sided soundness (a `True` proof is never contradicted by evaluation; a `False` witness replays).
- **Prepared interpreter (`interpreterPrepare.ts`):** Executor with no printer.

### Phase 4: Target tree rewrite (`Tree -> Tree`, law *Runs*, optional)

Optional target-local tree clean-up (e.g. post-lowering hoisting if extracted later). A target may have none.

### Phase 5: Emit (`Tree -> Output`, law *Prints*)

One tree, multiple endings (`printModule` and `executeModule` for `J.Module`; `sqlText.ts` and `drizzle.ts` for `SqlPiece[]`). Endings may return `Result<Output, LowerUnsupportedError>` where render-time schema/column bindings can fail (e.g. missing Drizzle column).

## Agreement harnesses (`@doeixd/metakit/pass/laws`)

Four law functions in `@doeixd/metakit/pass/laws` draw inputs from the shared row 78 shapes table (`conformanceSamples.ts`, failing if any shape is drawn zero times, Rule 24) and accept optional custom generators/environments so language authors (e.g. the Billing example) can test custom rewrites on domain terms:

| Law | Applies to | Oracle |
|---|---|---|
| **`Law.same`** | Phase 1 rewrites | `evalNode` / `evaluateStep` agree on value, `null`, or refusal + reason over environments admitted by `Receipt` |
| **`Law.sound`** | Phase 2 facts | Per-fact oracle holds on every generated run (may weaken toward `Unknown`, never wrong) |
| **`Law.runs`** | Phase 3/4 lowerings | Imperative targets (JS, prepared): exact agreement including first refusal; SQL `lowerUpdate`: row updated iff `evaluateStep` succeeds and `LowerUnsupportedError` if an unguarded expression could refuse; Z3: one-sided proof/witness soundness |
| **`Law.prints`** | Phase 5 endings | Printed/loaded artifact agrees with executing the target tree |

`Law.trace(tracedRun, witnesses)` checks a `Pipeline.runWithTrace` output stage by stage and reports the first pass whose law fails. End-to-end tests (`lower.test.ts`, `lower-option.test.ts`, SQL conformance, `item3-soundness.test.ts`) remain the final verdict.

## Target contract (`Target`, W6 step 3) and RFC `#751`

W6 step 3's target contract is a capability-typed `Target` descriptor naming which definition kinds a target supports (`lowerExpr`, `lowerStep`, `checkSchema`, `prove`), its passes, endings, runtime entry and version, and its *Runs*/*Prints* oracles. JavaScript, SQL, and Z3 are its instances. RFC `#751`'s size/layout analyses fit as new Phase 2 fact modules and WebAssembly as a new `Target` (nothing from `#751` is scheduled before its Fable review).

## Build-time budget and repo gates

Lowering a machine today takes ~0.45 ms (`Checkout`), ~0.71 ms (`HandCart`), and ~1.25 ms (`Cart`, 7.3 ms with printing). Item A commits a reproducible `Cart` timing comparison in `test/` holding `Compile.machine(Cart)` to `<= 1.2x` baseline. Every new entry follows Rule 29 (one module per namespace, `namespaces-check.mjs`, `tsdown.config.ts`), updates `test/entry-closures.test.ts`, `test/base-boundary.test.ts`, `docs/inventory.md`, and `scripts/test/metakitBudgets.test.ts`.

## Proposed W12 items (in order)

**Item A. Passes, pipelines, and the JavaScript pipeline.**
- *What:* `Pass` (`SyncPass | EffectPass`), `Pipeline` (`start`, `then`, `runSync`, `runEffect`, `runWithTrace`, `identity`), `LowerUnsupportedError` in `@doeixd/metakit/pass` (Rule 29 module-per-namespace); `Law` and `Law.trace` in `@doeixd/metakit/pass/laws`; `Compile.transition`, `machine`, `machineClient`, and `expr` run through the JavaScript pipeline (with `Annotate` as a pass-through wrapper in Item A, keeping `Compile.Unlowerable` at `compileStep.ts` and preserving `clientOnly` and `ProgramId`).
- *Files:* new `src/passes/pass.ts`, `src/passes/pipeline.ts`, `src/passes/error.ts`, `src/passes/laws.ts`, `src/pass.ts`, `src/passLaws.ts`; `compileStep.ts`, `compileScope.ts`; `package.json`, `tsdown.config.ts`, `docs/inventory.md`, `test/entry-closures.test.ts`, `scripts/test/metakitBudgets.test.ts`, new `test/pass-pipeline.test.ts` and `test/pass-pipeline.test-d.ts`.
- *Done when:* `lower.test.ts`, `lower-option.test.ts`, `entry-closures.test.ts`, `base-boundary.test.ts`, `namespaces:check`, and `vite` `loadables()` tests pass unchanged; `Law.runs` and `Law.prints` run generated checks for the JS pipeline, each law counting the outcomes it reached (a value, null, each refusal reason, guard not met) and failing on a class reached zero times unless the test says why it cannot be reached (row 210 C); `Law.trace` names a planted fault's pass; in-repo `Cart` timing is `<= 1.2x` baseline; page bytes are unchanged; mutations killed.

**Item B. The Held fact.**
- *What:* Move `compile*.ts` and `sqlPresence.ts` Schema walks into `src/passes/held.ts` over `compileHoldPlan` with lexical `Binder -> SourceAsts`, `nodeFact`, `targetFact`, and `checkFact`; `Compile`, SQL presence, and `observedPlanOf` read it.
- *Done when:* `compileNode.ts`, `compileRows.ts`, and `compileLower.ts` do not import `SchemaAST`; `Law.sound` for Held passes against `Transition.step` and draws every held-form shape; mutation specs updated.

**Item C. The Shape fact.**
- *What:* `src/passes/shape.ts` with distinct queries (`mayRefuse`, `mayHoldNul`, `mayBeNaN`, `operandKind`, `isSafeBounded`, `isIntegerOrNull`, `linearIntegral`, `exactDomain`), unifying `ops/integerTerm.ts`, `sqlShapes.ts`, `sqlOperandKinds.ts`, and `changeLinear.ts` while keeping SQL dialect logic in SQL.
- *Schema half (row 208, amending row 200 C, 2026-12-11):* one answer to a Schema's numeric range and integrality, a list's and a text's length bound (with its unit), and its finite values up to a cap ("more than the cap" and "not finite" kept apart), read from Effect's checks through the checks table and from literals, unions and booleans; `isSafeBounded`, `isIntegerOrNull` and `exactDomain` are derived from it; its readers are the prover's list bound, the page's array-only keyed list, W12 item 16's enumeration and SQL's shapes. The bound reads it replaces (in `abstract/fields.ts`, `conformanceValues.ts`, `prove/shape.ts`, `prove/lowerLists.ts`, `abstract/fits.ts`, `compileCheck.ts`) are confirmed by the builder.
- *Done when:* `Law.sound` passes per query; sql2–sql5 shape findings are drawn shapes that pass; no module outside `passes/shape.ts` and the checks table reads a length or range check from a `SchemaAST`; `Law.sound` holds each Schema answer on values drawn from the Schema, and on a Schema with a custom check the answer is unbounded.

**Item D. Kernel `WriteStepOrder` and the Schedule fact.**
- *What:* Kernel `writeStepOrder.ts` (exact 5-stage write check sub-order + emit `when === true`) consumed by `Transition.step`, `Machine.each`, `Compile` (`passes/schedule.ts`), and `Interpreter.prepare`; SQL `lowerUpdate` derives `StepObligations` from it.
- *Done when:* Generated two-refusal tests verify first-refusal identity for imperative targets (including machine H5 / machine2 H4) and row-update equivalence for SQL.

**Item E. Shared front (`Pipeline.defaultFront` / `Pipeline.specializingFront`).**
- *What:* `passes/normalize.ts` (`-0` -> `0`, `undefined` -> `null`) and `passes/specialize.ts`; SQL `lowerWhere`/`lowerUpdate`/`updateProblem` and `Compile` share the front; literal canonicalization leaves `compileNode.ts` and SQL builders.
- *Done when:* `Law.same` passes for each front pass under its `Receipt`; all eight `-0` findings are drawn shapes that pass.

**Item F. Unified `LowerUnsupportedError` and Target contract page (W6 step 3).**
- *What:* Cut over `Compile.Unlowerable`, `SqlUnsupportedError`, and `prove`'s `Unsupported` to `LowerUnsupportedError` across the workspace (`metakit`, `remote-drizzle`, `examples/metakit`); document `Target` in `packages/metakit/docs/targets.md` with JS, SQL, and Z3 as instances.
- *Done when:* W6 step 3's done-when passes and a cold reader reviews `targets.md`.

**Item G. Rewrite passes in `@doeixd/metakit/kit`.**
- *What:* Export `Pass.rewrite` and `Pipeline.after` from `@doeixd/metakit/kit` (staying browser-safe); add one rewrite and its `Law.same` test (with custom domain generator) to `examples/metakit/src/billing/`.
- *Done when:* Billing's rewrite passes `Law.same`, a planted bad rewrite fails it, call sites need no casts/annotations, and Jev approves the kit change.
