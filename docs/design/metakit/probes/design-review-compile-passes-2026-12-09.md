# Cold Reader & Independent Design Review: Compile as a Pipeline of Typed Lowering Passes

**Date:** 2026-12-09  
**Commit reviewed:** `05df4f705` (with CI fix `0543c554c`)  
**Documents reviewed:** [`docs/design/metakit-compile-passes-DESIGN.md`](../../metakit-compile-passes-DESIGN.md), [`docs/design/metakit/decisions/200.md`](../decisions/200.md)

## Cold Reader Findings (Flash, no source access)

1. **First 150 words:** Posed the design as an unanswered maintainer question without stating the architecture or target contract.
2. **Code sketch gaps (lines 44–52):**
   - Unused type parameter `E = never` on `Pass<In, Out, E = never, R = never>` while `run` hardcoded `Refused`.
   - `Law<In, Out>`, `Refused`, `Pipeline`, `Annotated<D>`, and `Target` had no concrete TypeScript definitions.
   - `Specialize.under(facts)` collided with Phase 2 "facts" (`Abstract.facts` vs `Annotate` facts) and omitted partial values.
   - `Pass.rewrite({ name, run })` omitted `version` and `law`, and `Law.same` did not explain how a custom language author supplies custom terms/operations.
3. **Multiplicity contradiction:** Line 125 promised one refusal naming every unlowerable part, while Row D gave singular `{ target, pass, at, detail, fix }`.
4. **Repetition and length:** The same facts, files, laws, and refusal consolidation were repeated across 4–6 sections (~5,300 words, over budget).

## Independent Design Review Findings (Pro, verified against source)

### High (6)
- **H1 (`Refused` collision & multiplicity):** `@doeixd/metakit` already exports `Transition.Refused` (`transitionStep.ts:38`), and `sqlStatements.ts` returns `Result<..., SqlUnsupportedError | Refused>`. Rename the lowering refusal to `LowerUnsupportedError` with `parts: readonly [UnsupportedPart, ...ReadonlyArray<UnsupportedPart>]`. Keep `Compile.Unlowerable` at `compileStep.ts` during Item A and cut over `Unlowerable`/`SqlUnsupportedError`/prover `Unsupported` in Item F.
- **H2 (`Result | Effect` return union):** In Effect 4.2.0, `Result` is not assignable to `Effect`. Split `Pass` into a discriminated union `SyncPass<in In, out Out, out E, Id> | EffectPass<in In, out Out, out E, out R, Id>` so sync pipelines run via `Pipeline.runSync` with zero Effect overhead and proper `E` narrowing.
- **H3 (`Law` on `Pass` violates Rules 26/28/29 & `entry-closures.test.ts`):** `entry-closures.test.ts` forbids `./compile` and browser-safe `./kit` from reaching evaluators or law-check generators. Keep `Pass` in `@doeixd/metakit/pass` pure (`meta`, `kind` only) and place executable law harnesses and `trace` in `@doeixd/metakit/pass/laws`.
- **H4 (`Pipeline.make(...passes)` variadic tuple inference):** Variadic tuple chaining hurts polymorphic inference, error locality, and `tsc` scaling. Use left-to-right `Pipeline.start(...).pipe(Pipeline.then(...))` with `NoInfer<Out>` for O(1)-per-step checking and exact error lines.
- **H5 (`Annotated<D>` source mismatches):** `Node.Binder` (`nodeTree.ts:22-24`) is `{ readonly slot: symbol }` and does not carry fold source (`compileRows.ts` builds `Scope.elementAsts` top-down). `Compile` also queries non-`Node` targets (`(stateAst, write.target)`, `(rowAsts, [field])`, `portableCheck` options, `PathRoot[]`), respects `clientOnly` filtering (`compileLower.ts:407-419`), and relies on `FieldHoldKey` and `EACH_GUARD_KEY`/`EACH_PATCH_KEY` symbols. Parameterize `Annotated` over the four definition shapes with lexical `Binder -> SourceAsts`, `nodeFact`, `targetFact`, and `checkFact`.
- **H6 (`Schedule` vs `Transition.step`, SQL `lowerUpdate`, and `Machine.each`):** Per-write refusal order is 5-stage (`Variant -> Hold -> InsideOption -> MissingParent -> Mutate`) plus `emit.when === true`. SQL `lowerUpdate` emits a declarative `WHERE ... AND NOT COALESCE(refused, FALSE)` and cannot report "first refusal when two parts refuse". `Machine.each` folds at machine construction time, not Phase 3. Split into kernel `WriteStepOrder` (shared by `Transition.step`, `Machine.each`, `Compile`, `Interpreter.prepare`) and scoped per-target *Runs* laws (first-refusal identity for imperative targets; row-update equivalence + refusal-screen coverage for SQL).

### Medium (6)
- **M1 (`Shape`):** `exact` and `integral` (`changeLinear.ts:206, 236`) are distinct predicates, `ops/integerTerm.ts` is a third, and `sqlShapes.ts:263` `isBoundedSafe` admits bounded floats. Specify distinct `Shape` queries with distinct *Sound* laws.
- **M2 (Item A invariants):** Preserve `clientOnly` arm filtering, `ProgramId` (`vite.ts` `loadables()`), and keep hoisting inside `Js.lower` during Item A.
- **M3 (`Pipeline.front`):** Parameterized factory (`Pipeline.defaultFront` / `Pipeline.specializingFront(opts)`), since `Sql.toWhere`, `Sql.lowerUpdate`, `Sql.updateProblem`, and `Compile` specialize under different inputs.
- **M4 (Item A repo gates):** Include `test/entry-closures.test.ts`, Rule 29 module-per-namespace (`namespaces-check.mjs`), `tsdown.config.ts`, `inventory.md`, `test/base-boundary.test.ts`, and an in-repo `Cart` timing baseline.
- **M5 (Module namespace):** Kernel `src/facts.ts` already exists; put build-side pass and fact modules under `src/passes/`.
- **M6 (`Target` contract):** Capability-typed target kinds (`lowerExpr`, `lowerStep`, `checkSchema`, `prove`) and allow Phase 5 endings to return `Result<Output, LowerUnsupportedError>`.

## Resolution
All 6 Highs, 6 Mediums, and cold-reader findings were folded into [`metakit-compile-passes-DESIGN.md`](../../metakit-compile-passes-DESIGN.md) and [`decisions/200.md`](../decisions/200.md) on 2026-12-09 before starting Item A.
