# MetaKit step pipeline — independent design review, Round 2

| | |
|---|---|
| **Reviewer** | Codex |
| **Date** | 2026-12-21 |
| **Note reviewed** | `docs/design/metakit-step-pipeline-DESIGN.md` |
| **Revisions** | `7c3126bdf`, `4ed5cb631` |
| **HEAD** | `50e7b9664` |
| **Decision** | W12 item 76, Row 297 |
| **Verdict** | **Rework** |

## Executive assessment

**Keep the plan, the single driver, the per-instruction algebras, the two-pass compiler and the revised build order.** These are substantial improvements over Round 1. The decision to separate generic term evaluation from step interpretation is justified.

The revised interface still cannot express several operations the reference performs. More importantly, the proposed induction assumes properties that the algebra interface and instruction laws do not establish. An implementation following the note literally could preserve the stage order, pass the proposed structural census and still give a false proof.

I found **five High, five Medium and two Low findings**. The most important are:

1. `Put` can refuse. The proposed instruction treats it as an infallible state transformation.
2. The symbolic interface cannot explicitly carry the narrowed execution state through structural gates or merge conditional scopes.
3. The simulation theorem incorrectly assumes that refusing executions disappear from an over-approximation's continuing state.
4. The staged compiler's handling of refusal is inconsistent with the instruction law it is supposed to satisfy.
5. The plan duplicates responsibilities assigned to item 75 and lacks an explicit contract for Row 296's logical-to-stored boundary.

The architecture is worth preserving. **Step 0 should wait for a revision of the operational contract and its argument.** No further architectural exploration is necessary before making those changes.

### Review scope and evidence

This was a read-only design review. I inspected the revised note, Round 1 report, decision register, review requirements, related designs, seam map and implementation paths. I did not modify files, run `tsc`, execute tests or benchmark the implementation.

The shared workspace moved from `3d481703d` to `50e7b9664` during the review. The intervening committed change I checked was a construction-review document. The working seam map also contained pre-existing modifications.

Several soundness fixes have landed since the revised note's source baseline of `095d3eeae`. I distinguish those implementation improvements from guarantees established by the proposed design. A source inspection here does not discharge the separate independent Wave 1 soundness review required by `docs/design/metakit/reviews.md:205`.

Unless otherwise indicated:

- `DESIGN` means `docs/design/metakit-step-pipeline-DESIGN.md`.
- `CONSTRUCTION` means `docs/design/metakit-construction-DESIGN.md`.
- `EQUALITY` means `docs/design/metakit-equality-congruence-DESIGN.md`.
- Source paths are relative to `packages/metakit/src/`.
- Test paths are relative to `packages/metakit/test/`.

---

## 1. Disposition of all 16 Round 1 findings

**8 Closed, 8 Partial, 0 wholly unaddressed.**

Closed means the requested design correction is adequate. Partial means the revision addresses the concern but leaves a material obligation unresolved. A Closed design finding does not certify an unexecuted implementation.

| Round 1 | Disposition | Evidence and remaining obligation |
|---|---|---|
| **H1 — Control interface** | **Partial** | `DESIGN:74–124` introduces gates, collection, scopes, distinct carriers and a completion. These address the original examples conceptually. `transitionStep.ts:400–417,448–473` still requires a refusing mutation, and the algebra cannot express conditional change recording or symbolic path transitions explicitly. See R2-H1 and R2-H2. |
| **H2 — Induction** | **Partial** | `DESIGN:243–278` correctly changes the relation to whole environments, restricts exact branches to reachable arms and separates weaker claims. The inference at line 264 assumes disjoint passing and refusing executions without establishing it. The code algebra also fails the stated gate premise. See R2-H3 and R2-H4. |
| **H3 — Earlier `Invalid` erased by a later parent assumption** | **Partial** | The current implementation has materially changed. `abstract/stepCheck.ts:176–212,668–715` now develops parent assumptions per write. `prove/transition.ts:887–914,974–1011` constructs early goals separately. `test/soundness-922-924.test.ts:22–68` contains the regression. The design's generic interface still gives a structural gate `Gate<R, void>`, leaving the essential path transition outside its type. |
| **H4 — Loaded read-once admission** | **Partial** | `interpreterLoad.ts:191–217,239–243` now uses a snapshot for both input and supplied values. That is real progress. `DESIGN:219,304` still describes `taken` as the complete admission operation. `loweredWritten.ts:206–220`, `compileLower.ts:128–136` and `transitionStep.ts:305–327` show additional admission work. See R2-M1. |
| **H5 — Oracle and start-state blame** | **Closed** | `DESIGN:145–152,313` correctly distinguishes the MetaKit admission law from the narrower Schema oracle. Current `writtenStage.ts:85–101,157–159` and `loweredWritten.ts:100–109,286–322` distinguish start rejection from output invalidity. Claim-specific attribution still belongs to item 75. |
| **M1 — Pre-gate permission** | **Partial** | Row 297 D and `DESIGN:332–341` correctly withdraw permission on the present evidence. The proposed reference-only probe cannot establish the compiler and loader conditions it is required to establish. See R2-M2. |
| **M2 — Two compilation orders** | **Closed** | `DESIGN:198–213` explicitly separates resolution from printing, preserves declined-definition diagnostics, records `lowered@2` and pass version 3, and includes the stored key. `compileLower.ts:160–179,195–253` and `compileJsPipeline.ts:48,186` support the decision. |
| **M3 — Copy-removal inventory** | **Partial** | `DESIGN:382–397,414–426` adds the missing proof readers, compiled row paths and shared machine dispatch. The item still permits proof readers to consume only plan data, and leaves row emit precedence and SQL stage ordering outside the promised single control mechanism. See R2-M3. |
| **M4 — Failure positions and parametricity** | **Closed** | `DESIGN:268,280–296` addresses the identified operator, branch, fold, evidence, storage, build-time and solver exceptions. The census is correctly described as a guard against mistakes. Additional step-level exceptions are identified below. |
| **M5 — Replay provenance** | **Partial** | `abstract/replay.ts:427–457` now observes the evaluations actually performed, eliminating the disabled-emit re-evaluation mechanism. `DESIGN:97–103,326` proposes explicit provenance. It has yet to define the complete occurrence and claim projections required by `CONSTRUCTION:333–339`. |
| **M6 — Standalone stages and dispatch** | **Closed** | `DESIGN:158–162` correctly separates standalone checking and partial guard judgment. `can.ts:75–90`, `machineRun.ts:90` and `loweredStep.ts:254,306` support the decision. |
| **M7 — Amendment of Row 293 D** | **Closed** | Row 297 A–C formally adopts the new plan and staged compilation. `DESIGN:190–196,217–221` preserves loaded transition composition. A stale workstream sentence remains a documentation issue. |
| **L1 — Dated inventory** | **Closed** | `DESIGN:13–23,384–392` corrects the original historical claims about the loader, stage order, dispatch and absence. The subsequent Wave 1 changes require a further status refresh. |
| **L2 — Descriptor lowering knowledge** | **Closed** | `DESIGN:364–372` acknowledges the separate lowering implementation and moves that work out of this item. |
| **L3 — Handwritten fallback** | **Closed** | `DESIGN:403` replaces the proposed independent concrete implementation with generation from the shared plan. |
| **L4 — Differential observation** | **Partial** | `DESIGN:291,315,351` recognizes the missing observations. `test/small-agreement.test.ts:117–145` still projects away origin, changed targets and identity. The proposed completion and comparison law do not yet say how to compare the distinct public observations, especially conditional notices and stored representations. See R2-M4. |

The revision genuinely engaged with all sixteen findings. The remaining issues arise primarily from the replacement interface and from the interaction between independently revised designs.

---

# 2. High findings

## R2-H1. `Put` is a refusing operation, and its successful result must carry change information

**Location**

- `DESIGN:64–66,80–82,115–120,150–152,256,310`
- `transitionStep.ts:258–265,400–417,443–473`
- `pathStore.ts:169–173`
- `keyedList.ts:265–269,293–301`
- `loweredStep.ts:61–80`
- `compileLower.ts:278–284`

The proposed signature is:

```ts
readonly put: (
  i: Put,
  state: C['state'],
  stored: C['stored'],
) => C['state']
```

The induction treats it as an effect on the state. The observations table does not give it a refusal row.

The reference's corresponding operation has a different contract:

```ts
Result.Result<State, Refused>
```

In particular:

- An opaque deletion of the root refuses `Unwritable`.
- `setAt` can propagate a refusal from a held collection.
- Such a refusal becomes `Why.Evaluation`.
- A successful mutation may return the unchanged state.
- Only a changed state contributes a notice.

### Counterexample A — Deleting the root

Consider the instruction-level execution with:

- A valid initial state.
- Write target `[]`.
- Computed value `Absent`.

At `transitionStep.ts:400–412`, `Absent` bypasses the ordinary hold. At `transitionStep.ts:457–463`, the mutation refuses with `Unwritable`.

The proposed `Put` must supply a state. It has no result representing this refusal.

Even if the current public builders prevent a particular root deletion, the design must either establish that invariant for every plan producer or represent the reference behavior. A type that accepts the instruction sequence and has no corresponding completion is insufficient.

### Counterexample B — A keyed write that introduces a duplicate

Take a keyed collection with keys `1` and `2`. A replacement of the first row changes its key to `2`.

The collection's rewrite can refuse the duplicate, as shown at `keyedList.ts:293–301`. The path update propagates the refusal at `pathStore.ts:169–173`, and `putAt` maps it to an evaluation refusal.

The existence of a separate compiler restriction on writes inside keyed lists does not resolve this for the reference algebra.

### Counterexample C — An unchanged write followed by a changed write

Given `{ a: 1, b: 1 }`, execute:

1. `a := 1`
2. `b := 2`

The reference observes only the second mutation. The compiler tests whether the state returned by `put` differs before pushing its target.

The proposed driver is forbidden from comparing carriers (`DESIGN:268`). The algebra returns only the next state. No operation in its interface tells the driver whether to append the target or notice.

This leaves either an unexpressed comparison in the driver or hidden observation state in each algebra.

### Required correction

Make mutation an explicit gate whose continuing result includes:

- The next working state.
- The mutation's change decision.
- The information needed to produce an observation.
- The appropriate mutation refusal, including occurrence.

For symbolic algebras, a change decision must itself be representable under a path condition. A host-language boolean is sufficient only for a concrete execution.

Represent deletion explicitly in the stored-write result, or establish its elimination before this instruction through a typed invariant.

Add mutation failure and unchanged mutation to the observation table and the per-instruction law table.

**This is a blocker for step 0.** It is already necessary for a faithful reference algebra.

---

## R2-H2. The interface does not carry the symbolic execution state through gates or conditional scopes

**Location**

- `DESIGN:80–93,107–124,245–258,357–359`
- `abstract/stepCheck.ts:176–212,668–715`
- `abstract/afterWrites.ts:215–274`
- `prove/transition.ts:790–823,887–914,974–1011`
- `prove/implementsEmits.ts:166–181,259–265`

The revision correctly states the intended control protocol. The signatures express a weaker operation.

For example:

```ts
readonly missingParent: (
  i: MissingParent,
  state: C['state'],
) => Gate<R, void>
```

`variant` and `insideOption` have the same successful result type.

For a symbolic execution, passing `MissingParent` changes what the remaining execution represents. The driver needs the narrowed state, including its path condition and correlated environment.

`Option.some(undefined)` communicates only that some execution can continue.

The algebra can implement this by mutating a solver context or by attaching hidden state to an existing carrier. Either choice places the central control invariant outside the proposed driver.

### Counterexample — Two paths with different first failures

Consider two possible initial executions:

| Execution | `r` | `v` |
|---|---|---|
| E1 | `null` | `null` |
| E2 | `{ x: 0 }` | `1` |

The transition writes `r.x := 1`, followed by `a := v`, where `a` is required.

E1 must stop at `MissingParent`. E2 must continue and succeed.

A `Gate<R, void>` can record the missing-parent refusal and report that something passes. It cannot give the driver the information that the succeeding path is E2 alone.

If the subsequent `Hold` sees both environments, it can report a spurious `Invalid` for E1. If the algebra instead installs a global parent assumption, another ordering of the writes can erase an earlier invalidity.

That is precisely the class of error Round 1 H3 exposed.

### The same gap exists for an emit scope

`DESIGN:59,82,113` describes an emit through a condition and field slots.

There is no definition of:

- Which instructions belong to that scope.
- How the driver enters and leaves the scope.
- How a failed condition contributes a delayed refusal.
- How skipped executions rejoin the following instruction.
- How a field evaluated on a subset of executions is represented in the slot store.
- How emitted records and their ordering survive the join.

Consider an emit that fires only when `x !== 0`, with field `1 / x`, followed by an unconditional emit.

For `x = 0`, the field must be skipped and the second emit retained. For `x = 1`, both emits must run. A symbolic execution has to retain both paths at the end of that scope.

An algebra that narrows permanently to `x !== 0` silently loses the first execution.

### Required correction

Define the algebra over an explicit execution frame. At minimum, the frame needs to represent:

- The admitted environment and immutable pre-step state.
- The current working state.
- Live slots and their definedness.
- Pending evaluation refusals.
- Emitted records.
- Pending observations.
- The reader's reachability information.

A gate must return guarded refusal outcomes and a continuing frame. A scope must have an explicit child program and an explicit join, or an equivalent representation whose law specifies both operations.

The concrete implementation may erase unused components. A staged implementation may specialize them away. Neither optimization should alter the semantic interface.

The driver must own the operations that record terminal executions, continue successful executions and merge the surviving branches.

A bare `Gate<R, void>` is appropriate only if its `void` is a payload alongside an independently threaded execution frame.

---

## R2-H3. The simulation theorem assumes exact separation where its premises give only inclusion

**Location**

- `DESIGN:91,156,243–266,272–278`
- `docs/design/metakit/decisions/297.md:15`
- `docs/design/metakit-PLAN.md:65,73`

The revised theorem is much closer to a sound argument. Whole-environment concretization solves the original correlation problem. The reachable-arm correction solves the original exact-branch counterexample.

The following inference remains invalid:

> An execution that refuses at instruction `k` is recorded at `k` by the gate law, and it is not in the passing state.

The second part does not follow from `DESIGN:253`.

The gate law requires that a concrete refusal be included in the abstract refusals, and a concrete success have a represented successor. It places no restriction on additional executions represented by the abstract successor.

### Counterexample — An imprecise abstract gate

Let the concrete frame contain two executions:

- `c₀`, where a parent is absent.
- `c₁`, where the parent is present.

Let an abstract gate produce:

- A refusal representing `c₀`.
- An unchanged abstract state representing both `c₀` and `c₁`.

This satisfies the stated inclusion premises.

The next instruction can nevertheless report `Invalid` for `c₀`, even though the concrete step already refused that execution as `Unwritable`.

This is an ordinary consequence of an imprecise over-approximation. It disproves the claimed disjointness.

It does not necessarily produce an unsound `True`. It does falsify the stronger theorem and can produce an invalid witness or an unjustified exactness claim.

### A second missing invariant — Accumulated terminal outcomes

The argument also relies on earlier outcomes remaining valid independently of subsequent narrowing.

A solver can record the formula for an early refusal and later assert a global constraint that makes that formula unsatisfiable. Recording first provides no protection if both formulas are ultimately interpreted under incompatible shared constraints.

The current prover's separate early queries at `prove/transition.ts:887–914,974–1011` illustrate why this matters.

### Required correction

State two separate simulation conclusions.

**For exact algebras**, require equality of guarded concrete outcomes, including the partition of terminal and continuing executions.

**For over-approximating algebras**, require inclusion of every concrete terminal outcome and every concrete live successor. Permit overlap and spurious paths.

The induction invariant should quantify over both:

1. All concrete executions already terminated, represented by the accumulated terminal outcomes.
2. All concrete executions still live, represented by the current execution frame.

Every driver operation must preserve both components.

The theorem should also state the obligation for an answer:

- A proof of safety requires the represented bad outcomes to be impossible.
- A concrete counterexample requires replay under the original admitted environment.
- An imprecise extra outcome may force `Unknown`.
- An exact equivalence claim requires both inclusions under the chosen observation.

This is a relatively small mathematical revision, but it is essential to the project's central soundness claim.

---

## R2-H4. The code algebra cannot satisfy the gate law as written

**Location**

- `DESIGN:80–91,192–209,245–258,304–311`
- `compileLower.ts:128–136,195–212,291–328,366–378`
- `loweredBase.ts:422–434`
- `loweredHold.ts:186,392–393`

The design states that the code algebra prints an early return and always passes.

The gate law requires a concrete refusal to occur in `i_A(a).refused`, while the exactness clause requires the refusal result to be exact per environment.

These describe different times.

### Counterexample — A guard that sometimes refuses

Consider a transition with guard `input.enabled`.

The generator produces a single program. During generation it cannot know whether a future input will have `enabled: false`.

Under the proposed code algebra:

- The generation-time `Gate` passes.
- Its generated program contains a conditional refusal.

For an execution with `enabled: false`, the concrete gate refuses. The generation-time gate has supplied no corresponding refusal.

The instruction law fails unless the interpretation of the generated program is explicitly inserted into the relation.

### Delayed collection has the same problem

`transitionStep.ts:230–257` evaluates the written values and enabled emit fields before settling the first refusal.

The current compiled path evaluates those expressions inside the exception region at `compileLower.ts:291–328,366–378`. A thrown lowering-runtime refusal may leave that region before later expressions execute.

For example, consider a first write whose evaluation refuses and a later enabled emit containing another refusing expression.

The reference visits both. Compiled execution can return after the first.

They may have the same externally visible outcome for the admitted pure, lowerable fragment. That is a plausible optimization. It is not instruction-by-instruction equality of evaluation traces.

The proposed byte-identical migration gate makes this distinction unavoidable.

### Required correction

Make the staging theorem explicit.

For every accepted plan and admitted environment, the denotation of its generated module must agree with running the corresponding plain interpreter under the specified completion observation.

The proof needs a relation between:

- The generated code prefix and its runtime execution.
- The generated bindings and live symbolic slots.
- Runtime early returns and represented terminal outcomes.
- Runtime exception regions and refusal classification.
- Code-generation diagnostics and unsupported definitions.

Permit early exit from delayed evaluation only under a stated condition showing that the omitted evaluations cannot change the required outcome. Include any assumption about purity, effects, observable reads and refusal precedence.

Keep build-time refusal separate from runtime refusal throughout the argument.

This preserves the two-pass byte-identical strategy without asking a generator to behave as a concrete evaluator at generation time.

---

## R2-H5. The step plan conflicts with item 75's write binding and leaves Row 296's storage boundary unspecified

**Location**

- `DESIGN:51–72,124–128,180,217,285,309,433–435`
- `CONSTRUCTION:83–91,211–223,320–339`
- `EQUALITY:49–53,57`
- `interpreterLoad.ts:355–371`
- `writeStepChecks.ts:31–37`
- `transitionStep.ts:385–412`

The three designs need a shared account of how a write is constructed and how it consumes a logical value.

### A. Two makers of a write's meaning

Item 75 assigns `bindWrite(equation, stateAst)` the job of constructing an executable write. Its `WritePlan` has three cases:

- `Store`
- `Hold`
- `Impossible`

The pipeline note says `planStep` derives the hold plan, absence descriptor and structural places from the Schema.

Its `Variant` instruction carries only a successful `VariantWrite`. Its `Hold` instruction always carries a `HoldPlan`.

There is no representation of the complete `WritePlan` decision.

The current `variantProblem` accepts a `Result` and explicitly handles a failed derivation at `writeStepChecks.ts:34–37`.

### Counterexample — An impossible write preceded by refusal

Consider a target that no possible variant of the current union declares. Suppose the transition's guard is false.

The correct result is a guard refusal. If the guard passes but a write value refuses, evaluation takes precedence. Only a genuinely reached impossible write should produce its structural refusal.

If `planStep` cannot represent the `Impossible` case, an implementer can easily move that refusal to plan construction, changing the observable order.

The executable write should already carry the decision. The step plan should schedule that decision at its proper place.

### B. Loaded definitions have no source Schema to rederive these facts from

`interpreterLoad.ts:355–371` reconstructs write requirements and absence information while setting `stateSchema` to `Option.none()`.

Therefore a `planStep` that requires the original state Schema cannot be the universal plan builder claimed by §4.4.

The loaded path requires admitted, receiver-derived bound write data. The design must name the relationship between those data and item 75's source-side `bindWrite`.

The statement that the bundle supplies everything needed is plausible within today's supported profile. The proposed instruction fields are insufficient to establish it.

### C. Row 296 changes the values passed between instructions

`EQUALITY:49–53` requires reads to produce recursive logical values and destination write plans to reconstruct storage.

Consider a record containing:

- An optional integer.
- A declared set.
- A nested record with an omitted field.

Reading the record produces a logical record with normalized absences and canonical collection values. Writing it to a destination must rebuild that destination's storage representation.

A plan that stores the raw expression result, uses a source hold, or substitutes logical equality for storage equality can give the correct displayed value while changing the stored shape or suppressing a required observation.

The generic names `value` and `stored` are a useful start. They need explicit semantic contracts.

### Required correction

Assign each operation a single owner.

| Operation | Owner |
|---|---|
| Bind an equation to a destination | Item 75's `bindWrite`, or its verified portable reconstruction |
| Decide `Store`, `Hold`, `Impossible` | The bound write |
| Derive absence and structural requirements | The corresponding construction kernels |
| Schedule those decisions | `planStep` |
| Evaluate logical values | The reader's Row 296-compatible evaluator |
| Reconstruct destination storage | The bound write's storage operation |
| Apply the mutation and classify change | The shared mutation protocol |
| Check and record the occurrence | Item 75's occurrence representation |

Specify when an executable definition is eligible for planning. A `Transition.Part` without admission must remain unexecutable. A loaded plan must use validated reconstructed facts.

This correction removes duplicated semantic authority before it becomes code.

---

# 3. Medium findings

## R2-M1. `taken` is only part of admission

**Location**

- `DESIGN:217–219,304,324`
- `loweredWritten.ts:206–220`
- `compileLower.ts:110–136`
- `interpreterLoad.ts:144–217,239–243`
- `transitionStep.ts:305–327`

The revised note identifies the right read-once primitive, but assigns it too much responsibility.

`taken` produces a copy or a copying refusal. The compiled path separately checks `admits` and `decoded`. The current loaded implementation builds a copy guide, calls `host.taken`, checks decoded form and subsequently applies the recorded admission predicate.

### Counterexample

An ordinary copied numeric input can be structurally readable while failing its required integer check or a recorded refinement.

A plain algebra that implements admission as `taken` alone may allow the guard to observe an input the original step rejects.

### Required correction

Define admission as one operation that guarantees:

1. Snapshot before repeated use.
2. Preservation of the correct failure stage and place.
3. Decoded representation checks.
4. All applicable recorded predicates.
5. Consumption of the resulting snapshot by every later operation.

Test all of these for both `Input` and `Supplied`, on trusted and received bundles. Include accessors, changing descriptors and ordinary values that copy successfully but fail admission.

The current source contains much of this machinery. The note should preserve it explicitly.

---

## R2-M2. Step 0 cannot satisfy its own acceptance conditions

**Location**

- `DESIGN:223–237,332–351,482`
- `docs/design/metakit/decisions/297.md:14,24`
- `scripts/test/metakitBudgets.test.ts:1837,1907,1966,2008,2044,2085,2121`

The representative probe is described at `DESIGN:345` as the plan, driver and reference algebra under `transitionStep.ts`.

Its acceptance conditions include:

- Both bundlers.
- All relevant import closures.
- Absolute compiled timings.
- The byte-identical compiler differential.
- Loaded-page budgets.

The plain algebra is scheduled in step 2. The code algebra is scheduled in step 3.

A reference-only prototype cannot demonstrate that either substitution fits its dependency closure or reproduces its emitted code.

Running the unchanged compiler against itself would satisfy a differential mechanically while giving no evidence about the proposed compiler.

### Current authoritative ceilings

The existing budget file defines separate ceilings for the two bundlers.

| Use | Rolldown | esbuild |
|---|---:|---:|
| `stepAlone` | 44,960 | 53,920 |
| `load` | 77,610 | 89,600 |
| `counterLoaded` | 73,470 | 85,420 |
| `counterLowered` | 34,450 | 35,050 |
| `cartLowered` | 37,320 | 37,990 |
| `keyedCartLowered` | 52,230 | 53,040 |
| `stepLowered` | 36,220 | 36,870 |

These are ceilings read from source. I did not measure the current bundles.

The note also says both that any growth stops the build (`DESIGN:237`) and that staying within the ceilings is sufficient (`DESIGN:336`). Those are different policies.

### Required correction

Define step 0 as a disposable vertical implementation probe covering:

- A real reference execution.
- A real loaded execution.
- A generated module from the proposed code algebra.
- A representative row patch.
- At least one declined definition with competing diagnostics.

Include successful, refusing, unchanged, conditional-emit, multi-write, nested-owner and keyed cases.

Separate three outcomes:

1. **Probe admissibility** — whether the experiment may run.
2. **Pre-gate implementation permission** — whether sufficient evidence exists to start landing the migration early.
3. **Migration completion** — whether the full differential and all planned readers pass.

The full corpus requirement can remain the final migration gate. If Row 297 D requires it before any production implementation, the probe must implement enough of the compiler to compare that corpus. The estimate must reflect that work.

Also specify the baseline commit, warmup, samples, comparison statistic and treatment of measurement noise for absolute timings. A literal requirement that no individual measurement be slower is unsuitable for a timing gate.

---

## R2-M3. Reading plan data alone still permits independent stage models

**Location**

- `DESIGN:27–32,70,173–177,182–184,349,359–360`
- `machineEachFold.ts:385–432,452,539–541`
- `prove/implementsEmits.ts:139–181,259–265`
- `mutantEquivalenceGoals.ts:176–207,252–270`
- `sqlStatements.ts:342,709`
- `hostBatch.ts:71`
- `historyWire.ts:59`

The strongest claim of Row 297 A is that one driver owns the sequencing of a step.

`DESIGN:359` permits `implementsEmits` and mutant equivalence to use the solver algebra **or the plan's data**.

These options establish different guarantees.

A consumer can retrieve every structural check from the plan and still conjoin all its parents before evaluating any write failure. It has avoided rederiving the predicates and preserved the original soundness defect.

### Counterexample — Reintroducing the Round 1 false proof

A consumer reads:

- The first write's `Hold`.
- The second write's `MissingParent`.

It builds a constraint requiring every parent to exist, then asks whether any hold fails.

All data come from the new plan. The guard ruling out the second write's parent still erases the reachable invalid first write.

The plan itself does not prevent this.

### Row patches have the same issue

`machineEachFold.ts:432,539–541` explicitly reads stage precedence and determines when an emit refusal wins over a write refusal.

Moving only `writeStepRefusal` onto the plan preserves this separate ordering decision.

### Required correction

Distinguish consumers by the claim they make:

- A reader claiming the outcome of an execution must use the driver or a generated specialization of its control.
- A proof reader must consume guarded outcomes from the symbolic driver, unless a separate equivalence argument justifies another formulation.
- A data-only reader may inspect plans for dependencies, schemas, printing or an explicitly narrower operation.
- SQL may retain its set-based semantics with an explicit correspondence and its existing tested standing.

Require `implementsEmits` to consume the successful-step and enabled-emit conditions produced by the shared interpretation. Require mutant equivalence to consume the appropriate guarded write-safety obligations.

For the row patch, include the emit evaluation and settlement precedence in the shared subprogram, or explicitly derive the optimization from that program.

The phrase “only code that reads the order tables” also needs qualification. History and host schemas legitimately consume stage metadata without executing a step.

---

## R2-M4. Completion, provenance and the agreement observation need a defined projection

**Location**

- `DESIGN:95–103,262,274,291,315,437`
- `CONSTRUCTION:333–339`
- `EQUALITY:57`
- `transitionStep.ts:144–158,251–265,290–295`
- `abstract/replay.ts:427–457`
- `test/small-agreement.test.ts:117–145`

The proposed completion contains valuable information. It needs to specify how that information is produced and observed by readers with different public contracts.

### Counterexample A — Two different occurrences with the same `Why`

A nested transition writes null into a required field and propagates `Invalid`.

A parent transition independently writes null into a corresponding field.

Both can expose matching final `Why` fields and a similar stored place. Only one is the parent's own invalid write.

A bare `stage`, `instruction` and `origin` tuple does not automatically preserve the owner, child scope, write position and expression occurrence required for correct attribution.

Item 75 already specifies these distinctions. The step design should reuse its occurrence.

### Counterexample B — Deferred notifications

A first write changes the state. A second write refuses.

The reference must produce no callback invocation, even though the first mutation succeeded internally.

A completion that records notices eagerly in a side-effecting algebra can violate this while returning the correct final `Refused`.

### Counterexample C — Equal logical values with unequal storage

A change from `-0` to `0`, an omitted property becoming present, or a storage representation changing while its logical read remains equal can affect observation.

`EQUALITY:57` assigns stored equality to state and write comparisons. The differential should not compare those outputs through logical value equality.

### Required correction

Define a complete internal outcome and an observation projection per reader.

| Observation | Required comparison |
|---|---|
| Step success | Stored state and emitted records, with explicit representation correspondence |
| No-op | Identity relative to that execution's supplied state |
| Changed targets | Ordered targets, including the specified treatment of repeated writes |
| Observed writes | Ordered write, before and after observations, released only after final success |
| Refusal | Full internal occurrence, including nested provenance |
| Public refusal | The documented projection of that occurrence |
| Proof answer | The claim's classification of those occurrences |

Do not require compiled public results to expose internal notices that their API does not promise. Compare the appropriate projection or instrument the internal algebra.

The current small-agreement normalization cannot yet establish these observations.

---

## R2-M5. The plan's construction invariants are weaker than its stated type guarantees

**Location**

- `DESIGN:51–72,107–124,268,351`
- `CONSTRUCTION:83–91,211–223`
- `docs/design/metakit-PLAN.md:114,136`

The note describes a typed instruction list and distinct carrier types, then claims invalid substitutions require a cast.

The shown sketch does not establish that claim.

A general `ReadonlyArray<Instruction>` can represent:

- A `Put` without a preceding `Hold`.
- A `Hold` consuming a slot belonging to another write.
- A `Check` before settlement.
- An emit field referencing an out-of-scope slot.
- A checked state originating from a different admission.
- A `Variant` instruction that cannot express a failed variant derivation.

A generic carrier mapping can also instantiate several properties with structurally identical types. Indexing through `C['checked']` and `C['raw']` does not itself create nominal separation.

### Counterexample

A concrete implementation selects `unknown` for both raw values and evaluated logical values, and the same state structure for checked and working states.

The generic design may still typecheck while a reader returns an unchecked value as the checked result. A ban on casts inside the driver would not detect the defect in that algebra.

### Required correction

Give the plan a private construction boundary and use typed references for slot producers, write identities and scope membership.

A suitable design could use phase-specific records for the four major regions:

1. Admission.
2. Guard.
3. Evaluation, scoped emits and settlement.
4. Ordered mutation and final checking.

A private builder can lower those records to a flat instruction sequence for execution. This preserves the performance option without exposing malformed instruction lists.

Use item 75's checked result and bound-write witnesses directly. Add compile-time negative tests for swapped slots, unbound writes, raw-state substitution and invalid plan construction.

A census remains useful as a secondary check.

---

# 4. Low findings

## R2-L1. The decision, note and workstream disagree about current status

**Location**

- `DESIGN:5,317–326,346,478–485`
- `docs/design/metakit/decisions/297.md:9–16,24,28`
- `docs/design/metakit/workstreams/W12/item-76.md:5–13`
- `docs/design/metakit/reviews.md:205,216–217`

The note continues to describe the redesigned architecture as awaiting a decision and the four defects as awaiting filing.

Row 297 already records the decision. The workstream records the subsequent Wave 1 fixes. The source confirms substantive changes.

The workstream also retains the old `residualize` specialization description at line 13.

Update the documents to distinguish historical probe evidence, decisions already made, fixes landed, remaining verification and outstanding design questions.

Preserve the original probe results with their commit identifiers.

## R2-L2. The generated fallback needs a narrower stated applicability

**Location**

- `DESIGN:51,191–192,403`

The proposed fallback generates an inlined reference at build time.

Generation is an appropriate way to prevent handwritten copies. A library built before users construct their transitions cannot generate a separate module for every dynamically constructed transition.

The note should distinguish:

- Generating a fixed interpreter implementation from the instruction definitions.
- Specializing statically known application plans at application build time.
- Running dynamically constructed plans under the normal interpreter.

A fallback for the reference must preserve opaque terms and admission checks that the application compiler declines.

---

# 5. Verification of the four operational stages

The source's authoritative sequence consists of eight named step stages and five per-write substages at `writeStepOrder.ts:19–28,46–56`.

For design review, they can be grouped into the following four operational regions.

| Region | Required behavior | Revised design |
|---|---|---|
| **1. Admission** | Input, supplied snapshot, initial state, owner order and start blame | **Partial.** Correct ordering and blame model. Complete admission and checked-state ownership require clarification. |
| **2. Guard** | Guard refusal, false/null result, strict true, standalone partial judgment | **Adequate conceptually.** The symbolic continuation still needs a scoped execution frame. |
| **3. Value evaluation** | All write values against the original environment, conditional emits, skipped fields, delayed refusal, nested failure precedence | **Partial.** The three control forms identify the requirements, but the scoped program, join and staged short-circuit law are absent. |
| **4. Writes and final check** | Original-state variant checks, current-state parent checks, destination hold, refusing mutation, conditional notices, whole-owner result checks | **Incomplete.** The proposed `Put` cannot represent the reference, and the single-driver symbolic protocol remains underspecified. |

### What the revision gets right

The original-state/current-state distinction is accurately reflected in the proposed `variant`, `insideOption` and `missingParent` parameters.

The reference deliberately uses the original state for variant checks and the current state for the other structural checks. `transitionStep.ts:385–406` and `writeStepOrder.ts:46–54` agree.

This distinction must survive the execution-frame redesign.

### What still needs an explicit law

An earlier write can change the value a later parent check observes. `abstract/afterWrites.ts:215–233` already contains logic for locating the parent value after prior writes.

The symbolic `Put` operation therefore has to update the frame from which later parent checks read. Carrying only the original environment or a final-state substitution cannot establish this property.

---

# 6. Seams verification

The relevant seam-map entries are `packages/metakit/docs/seams.md:22–27`, with further detail at lines `101–134,181–195`.

The revision's §10 is a substantial improvement. The following changes are still required for Rule 47.

## 6.1 Stage order and execution

| Reader | Source evidence | Required disposition |
|---|---|---|
| Reference | `transitionStep.ts:185–287,370–424` | Replace stage sequencing with the driver. Retain the dedicated mutation semantics and snapshot guarantees. |
| Compiled | `compileLower.ts:195–284,298–378` | Generate execution from the same control representation. Keep resolution order as an explicit compiler concern. |
| Loaded | `interpreterLoad.ts:191–243,334–371` | Consume verified reconstructed plans. Preserve both admission stages and non-empty state admission. |
| Machine dispatch | `machineRun.ts:90`, `loweredStep.ts:254–306` | Reclassify as a shared dispatch decision. No new transition stage is needed. |
| Row patch | `machineEachFold.ts:385–432,452,539–541` | Share evaluation precedence and mutation, including conditional emit handling. |
| Abstract proof | `abstract/stepCheck.ts:176–212,668–715` | Consume the driver's guarded reachability and outcomes. Preserve interval facts and typed evidence. |
| Z3 proof | `prove/transition.ts:790–823,887–914` | Consume guarded execution-path obligations. Preserve occupancy, model identity and scoped assertions. |
| Emit contract | `prove/implementsEmits.ts:139–181,259–265` | Consume successful-step conditions and enabled-emit scopes. |
| Mutant equivalence | `mutantEquivalenceGoals.ts:176–270` | Consume shared guarded write-safety obligations. |
| SQL | `sqlStatements.ts:342,709` | Consume bound structural requirements and an explicit stage correspondence. Keep the set-based operation and tested standing. |
| Host and wire | `hostBatch.ts:71`, `historyWire.ts:59` | Consume stage vocabulary and occurrence projections without becoming step interpreters. |

The present seam map itself warns at `seams.md:195` that the search does not find independently written write models. That warning continues to apply to readers that import `stepPlan` and independently interpret its checks.

An import assertion alone cannot establish single-driver execution.

## 6.2 Absence and storage

The relevant kernel is broader than the null-storage decision.

The seam includes:

- The absence descriptor.
- The current held value.
- Omission and deletion.
- The destination's `WritePlan`.
- Recursive storage conversion.
- Keyed and set identity.
- Mutation refusal and change classification.

The reference's `Absent` handling at `transitionStep.ts:400–412,448–467` and the lowered handling at `loweredStep.ts:75–80` must be accounted for alongside `nullStores`.

Sharing the absence decision is worthwhile. It does not establish the complete storage operation.

## 6.3 Refusal, occurrence and attribution

The seam map at `seams.md:117–134` identifies several consumers that interpret refusal reasons independently.

The pipeline should consume item 75's proposed separation of:

1. Reason and payload.
2. Occurrence.
3. Consequence for a particular claim.

`abstract/replay.ts:427–457` currently observes evaluated refusals directly. That avoids the previous disabled-emit defect. A future occurrence-based implementation must preserve that improvement and remove its need to infer child attribution indirectly.

The solver, migration proof, history projections and host comparison require explicit treatment where their obligations differ.

## 6.4 Read forms, equality and the domain of an answer

These deserve explicit cells in the revised pipeline note.

Row 296 affects more than an individual term evaluator:

- Which values may enter slots.
- Which values require destination conversion.
- Which values may be read through a union.
- Which comparisons preserve stored changes.
- Which environments a solver can claim to cover.

`EQUALITY:50` explicitly permits a state to pass the initial state check while failing a whole-value read that is ambiguous between union members.

Consequently, successful `TakeState` must not imply that every later expression is readable or covered by a proof.

A solver that treats initial admission as complete logical readability can discard a real evaluation refusal or claim an unsupported domain.

The correct boundary is:

- Admission establishes a checked stored state under its owners.
- Term evaluation establishes the logical operation's result or refusal.
- `covers` and the proof reader establish the domain of the particular answer.

## 6.5 Observed writes

The observed-write fold can remain outside the driver. Its **producer** is part of the driver's semantics.

`transitionStep.ts:151–158,258–265` specifies the conditional accumulation and eventual release of observations.

The pipeline should give this producer a seam entry, including the compiled changed-target result and its agreement law. Excluding the downstream fold from step execution does not remove the need to specify how observations are produced.

---

# 7. Alignment with item 75 and Row 296

| Design decision | Alignment | Required action |
|---|---|---|
| Private checked-state construction | Partial | Use the actual admission witness, including its applicable owner contract. |
| `Transition.Part` | Partial | Restrict planning to executable definitions, with an explicit placement and portable reconstruction path. |
| `WritePlan` and `bindWrite` | Conflict | Make the pipeline consume the bound decision. Remove competing Schema derivation from `planStep`. |
| `BeforeState` and stage metadata | Compatible | Distinguish stage metadata consumers from execution-order owners. |
| Refusal occurrence and claims | Partial | Reuse item 75's occurrence record and claim-specific classifiers. |
| Recursive logical values | Partial | Define the evaluated carrier as logical under the applicable term contract. |
| Destination-only storage construction | Partial | Give `Hold` and mutation a fully specified destination-bound operation. |
| Stored equality and logical equality | Partial | Assign equality and identity observations by consumer. |
| Union read ambiguity | Missing | Keep initial admission, read refusal and proof coverage separate. |
| Keyed and unkeyed bundle separation | Partial | Keep the distinct plan families and their module-closure guarantees through specialization. |

These dependencies support the ordering in Row 297. They also show why item 75's tables alone are insufficient preparation. The bound-write and occurrence contracts must be settled before the pipeline commits to its instruction representation.

---

# 8. Recommended form of the soundness argument

The revised proof should remain relatively small. It does not require a Lean development or a universal generic evaluator.

## 8.1 Define the concrete execution relation

A configuration consists of:

- The admitted environment.
- The immutable initial state.
- The current working state.
- The live slots.
- Pending evaluation refusals.
- Active scopes.
- Emitted records.
- Pending observations.

A driver state contains live configurations and accumulated terminal outcomes.

These are mathematical objects. The concrete implementation can use a compact representation.

## 8.2 State the invariant

After every instruction prefix:

- Every concrete execution already terminated has its corresponding represented terminal outcome.
- Every concrete execution still running has a corresponding live representation.
- Every pending evaluation refusal retains its position and provenance.
- Already recorded terminal outcomes remain valid under their original reachability conditions.

For an exact algebra, require equality of the represented outcomes and live executions.

For an over-approximating algebra, require inclusion.

## 8.3 Supply the local obligations

| Operation | Obligation |
|---|---|
| Gate | Record each reachable concrete refusal and preserve every passing successor. |
| Collect | Preserve the value or pending refusal with its exact evaluation position. |
| Scope | Include every reachable branch, skip disabled fields and rejoin surviving executions without leaking branch facts. |
| Settle | Select the first pending refusal per execution, preserving nested attribution. |
| Mutation | Represent both refusal and successful update, including conditional observation. |
| Completion | Preserve final identity, stored output, emission ordering and deferred observations under the required projection. |

The driver induction then proceeds over the remaining instruction structure, including scoped subprograms.

## 8.4 Separate staged compilation

Interpret generated code under a runtime environment before applying the simulation relation.

Prove agreement for accepted definitions. Treat build diagnostics, resolution order and byte identity as separate compiler requirements.

## 8.5 Separate weaker claims

Retain `DESIGN:270–274`'s appeal to Row 273.

The transfer theorem must name:

- The source and destination observation.
- The required demand.
- The permitted variance.
- The domain carried by the claim.
- The standing of each premise.
- The behavior where the required refinement fails.

A coarse solver flag can be adequate for some claims. Its adequacy must follow from the claim's observation, including nested provenance and the classification of mutation failures.

## 8.6 Keep independent evidence independent

Item 74's bounded differential supplies evidence for the local obligations.

Item 78(b)'s specification step supplies independent evidence for the order and composition of operations.

Neither test should obtain its expected order or expected failure selection by executing `planStep` or the new driver. Otherwise, a shared planning defect can make every reader agree on the same wrong answer.

---

# 9. Minimum adversarial acceptance matrix

The following cases should enter the shared agreement fixtures and mutation specifications.

| Case | Expected observation | Mutation that must be detected |
|---|---|---|
| Null to required field before absent parent | Transition-attributable `Invalid` | Assume every parent present before the first write |
| Same writes reversed | `Unwritable` | Move all hold checks before structural checks |
| Missing key of an admitted record | Same precedence as the corresponding logical absence | Treat missing as a present stored value |
| Disabled emit containing division by zero | No field evaluation | Evaluate every emit field unconditionally |
| Refusing emit condition followed by successful emit | Correct first delayed refusal | Stop or discard condition refusal incorrectly |
| Earlier write-value refusal and later emit refusal | Earlier occurrence wins | Replace first pending refusal with the latest |
| One symbolic emit enabled on only part of the domain | Both surviving branches preserved | Leak enabled-branch assumptions after the scope |
| Mutation producing a duplicate keyed value | Correct mutation refusal | Treat `Put` as infallible |
| Root deletion, if admitted by a plan producer | `Unwritable` | Treat deletion as ordinary replacement |
| Unchanged write followed by a changed write | Only the changed target observed | Append every target |
| Changed write followed by failed `Written` | No callback delivery | Publish notices immediately |
| Nested child `Invalid` and parent `Invalid` | Different internal occurrence and blame | Collapse child provenance into the parent |
| Changing input descriptor | One snapshot | Read the original input again |
| Changing supplied descriptor | One snapshot | Snapshot only input |
| Getter-backed input | Refused without invoking getter | Read directly before copying |
| Copyable input failing a refinement | Admission refusal | Use `taken` without the remaining checks |
| Non-enumerable required start field | `State` | Map a start-copy error to `Invalid` |
| Same shape introduced by output | Appropriate output failure | Classify every copy failure as `State` |
| Nested logical record written into held storage | Destination representation restored | Reuse source storage or bypass the destination plan |
| Equal logical values with different stored identity | Correct stored change and identity | Use logical equality for storage change detection |
| Ambiguous union read | Admitted state can still have a refused read | Infer whole-value readability from admission |
| Two competing unsupported compiler features | Same first build diagnostic | Resolve in execution order |

The existing Wave 1 regression files are useful starting evidence. The migration still needs shared, reader-independent agreement fixtures and mutations for these classes.

---

# 10. Required before step 0 starts

I recommend the following as the explicit confirming-review gate.

### Design corrections

- [ ] **Make mutation a refusing operation** carrying its change decision and observation information.
- [ ] **Define an explicit symbolic execution frame**, with guarded terminal outcomes and a continuing frame for every gate.
- [ ] **Define scoped emit programs and joins**, including skipped paths, refusal collection, field-slot availability and emission ordering.
- [ ] **Repair the simulation theorem** by separating exact equality from over-approximate inclusion and preserving previously recorded outcomes.
- [ ] **State the staged-code denotation law** and the conditions permitting early exit from delayed evaluation.
- [ ] **Reconcile the instruction model with item 75** by consuming bound writes, typed admission and occurrence records.
- [ ] **Specify the Row 296 boundary** between logical evaluation, destination storage, stored comparison and proof readability.
- [ ] **Remove the data-only escape hatch for execution-modeling proof readers**, or supply the corresponding equivalence argument.
- [ ] **Define the step 0 experiment and its acceptance criteria** so every claimed result is measured on an actual replacement path.

### Existing prerequisites

- [ ] Complete item 78(b)'s independent specification step and its stage mutations. `packages/metakit/test/spec/` was absent during this review.
- [ ] Settle item 75's checked-state, stage, bound-write and refusal-occurrence contracts.
- [ ] Complete the separately owed independent Wave 1 soundness review, with the relevant regression shapes retained.
- [ ] Update the seam and status records to distinguish existing source fixes from the proposed migration.

### Evidence required before pre-gate production work

- [ ] Both bundlers pass all applicable existing ceilings.
- [ ] Existing module-closure restrictions remain intact.
- [ ] Absolute warm, chained and refusing timings pass a defined comparison against the baseline.
- [ ] Existing scaling and keyed-operation gates remain intact.
- [ ] Generated modules, helper imports and declined-definition diagnostics satisfy the agreed differential.
- [ ] The representative implementation demonstrates conditional emits, failed mutation, deferred observations and a loaded transition with complete admission.

The last group is evidence produced by the probe. It should not become a circular prerequisite for starting the experiment itself.

---

# 11. Decision recommendation

| Row 297 part | Recommendation |
|---|---|
| **A — Plan and driver** | Retain. Amend the execution-frame, scope and mutation contracts. |
| **B — Staged compilation** | Retain. Add the denotational staging law and explicit optimization premises. |
| **C — Narrowed scope** | Adopt as written. |
| **D — Pre-gate restriction** | Retain. Clarify the scope and acceptance procedure of step 0. |
| **E — Soundness argument** | Revise before approving the design. |
| **F — Existing soundness defects** | Retain the independent soundness lane and verify the landed fixes separately. |

## Final verdict — Rework

Round 2 establishes that the revised architecture is a credible foundation. It also identifies a smaller and more precise set of remaining design obligations than Round 1.

The central requirement is that **the driver must own the evolution of reachable executions, including terminal failures, scoped branches and observed mutations**. A plan that merely lists the correct predicates cannot provide this guarantee.

Once the five High findings are resolved, the remaining work is sufficiently bounded for a focused confirming review and a representative implementation probe. The project should preserve the existing two-half schedule and keep the symbolic migration after the stage 1 gate.