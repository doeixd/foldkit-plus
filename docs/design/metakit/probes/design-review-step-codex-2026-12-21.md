# Design review: step (Codex)

- Reviewer: Codex gpt-6.3-astra
- Date: 2026-12-21
- Note reviewed: docs/design/metakit-step-pipeline-DESIGN.md
- HEAD at review: 727f2237d

---

# MetaKit step pipeline — independent design review

**Verdict: Rework.** Keep the two halves and their relative order. The shared step is worth building, but the proposed interface cannot yet express the reference's control flow, the induction is unsound as written, and the evidence does not establish the pre-gate budget requirement.

I reviewed the working tree at `da6ede809`, including the working copy of the seam map, and read the three requested GitHub issues. I also ran read-only, in-memory probes against the current source. No files were created, edited or deleted.

Below, `DESIGN` means `docs/design/metakit-step-pipeline-DESIGN.md`. Source paths are relative to `packages/metakit/src/`, decision rows to `docs/design/metakit/decisions/`.

## High

### H1. The proposed control interface cannot implement the step it promises

`DESIGN:45–54,61–77,94–120,225`

The skeleton promises several kinds of control, but `require` supplies only continuation or termination.

| Required behavior | Why `Go` / `Stop` is insufficient |
|---|---|
| Conditional emit | False or null skips that emit's fields and continues with subsequent emits. A refusal is collected. |
| Evaluation refusal | The reference continues evaluating values, then refuses before the first write. |
| Conditional branch | The concrete evaluator must avoid the untaken arm. Symbolic evaluators need separately scoped facts for each arm. |
| Successful write | The skeleton must retain the changed target and before/after values for observation. |
| Failed write | The refusal must preserve its stage, target, cause and origin, including a child step's refusal. |

The actual control flow is in `transitionStep.ts:151–158,174–179,230–280,385–417`. The compiled equivalent includes guarded pushes, separate exception regions and changed-target recording in `compileLower.ts:180–212,279–284,291–380`.

In particular, `finish(state, emitted)` cannot describe the compiled result's `writes` (`loweredBase.ts:123–130`) or the reference's deferred notices without additional session state. `changed` returns `V`, but the interface supplies no conditional execution operation that can consume that value without terminating the step.

**Required change:** retain direct-style sequencing for mandatory checks. Add explicit scoped conditional execution, delayed refusal collection, and a typed successful/failed completion carrying the relevant observations. Structural write checks must also be represented in the interface or generated from a shared plan. Today `writeStepChecks.ts:7–11` imports Effect, and its predicates cannot be applied directly to a symbolic `V`.

The interface is simultaneously too small for control and too permissive about values. A single `V` permits passing an unchecked state, a refusal or an ordinary expression result wherever a checked state is required. Preserve item 75's construction guarantees through distinct typed results for admission, checked state and stored value.

### H2. The induction fails for exact branches, correlated inputs and bounded claims

`DESIGN:198–227,229–243`; `271.md:39,56–64`; `273.md:21–49`

Three separate problems need correction.

**The proposed join law contradicts exactness.** Consider `if true then 1 else 2`. Its exact answer is `{1}`. The stated law requires the join to contain `{1,2}`. It therefore rejects the concrete, code and exact solver interpretations described by the note itself.

The law must be conditional on reachable arms. For a fixed environment, include the selected arm and the applicable implicit outcomes. For an abstract environment, include every reachable arm under its own narrowed environment.

**Independent concretizations lose correlation.** For `x - x`, with `x` ranging over `{0,1}`, evaluating the operands independently permits `-1` and `1`. The concrete result is always zero. That is a permissible interval over-approximation, but cannot establish the proposed equality law for an exact relational implementation.

State the relation over an environment and a consistent valuation of all live symbols, including binder scope, occupancy, facts and path conditions. Row 271 A–D already requires much of this.

**Set inclusion does not replace row 273's variance rules.** Full collecting semantics can compose by inclusion without monotone abstract transfer functions. That observation is valid. It does not establish that an arbitrary upper or lower bound under a named observation crosses an unordered position. In particular, `getOrElse`, conditional tests and fold elements need the distinctions in `273.md:32–49`.

The revised argument needs two explicitly separated results:

1. A simulation theorem for full collecting semantics, under a shared environment and reachable paths.
2. A theorem for transferring weaker claims, conditional on row 273's demand, congruence, variance and domain rules.

Item 74's bounded tests then supply evidence for the premises. They do not establish universal operation laws.

### H3. The proof model can erase an earlier `Invalid` by assuming a later write succeeds

`DESIGN:147,225,235`; `abstract/stepCheck.ts:172–211,664`; `prove/transition.ts:395–405,639–661`

**I reproduced a false proof in the current source.** This is a concrete consequence of the missing control law.

Starting from the existing `NullFirst` and `ParentFirst` fixtures in `test/hold-null-invalid.test.ts:34–56`, I added the guard `Opt.isNone(state.r)`. The admitted state was `{ a: 1, r: null }`, with input `{ v: null }`. Both values passed `covers`.

| Write order | Reference | Compiled | Abstract | Prove |
|---|---|---|---|---|
| Write null to required `a`, then `r.x` | `Invalid` | `Invalid` | `True`, vacuous | `True`, vacuous |
| Write `r.x`, then null to `a` | `Unwritable` | `Unwritable` | `True`, vacuous | `True`, vacuous |

The first result contradicts the project's own acceptance criterion in `test/small-agreement.test.ts:348–374`.

The checker assumes the parents of **all** writes are present before establishing reachability. That contradicts the guard, eliminating the execution before the first write can fail. `Prove.transition` accepts the checker's result without going to Z3. The solver model also constructs the corresponding global assumptions.

A second probe reproduced the false proof using an empty `Schema.Record(Schema.String, Schema.Int)` input and a read of its missing `v` key.

**Required change:** every write's failure must be recorded against the path reaching that write, before adding its success condition to the continuing path. Later checks must never constrain an earlier failure witness.

This finding belongs in the current soundness lane and the shared generated fixtures. Waiting for the second half would leave a known false proof inside the claimed domain, contrary to `294.md:23`.

### H4. The loaded step does not satisfy the read-once premise

`DESIGN:54,139,177,242`; `interpreterLoad.ts:162–170,272–297`; `transitionRecorded.ts:75–78`; `transitionStep.ts:305–327`

Row 290 has landed. The loader carries state checks and write absence decisions. However, its `keepsOf` still spreads `keepsNone`, leaving the input and supplied whole checks absent. Admission consequently checks the original value, and each subsequent term evaluation can read it afresh.

I probed a loaded transition writing `input.v` to two integer fields. The input's own-property descriptor returned successive integers.

| Reader | Committed state | Descriptor reads |
|---|---|---:|
| Reference | `{ a: 1, b: 1 }` | 1 |
| Loaded | `{ a: 1, b: 2 }` | 2 |
| Compiled | `{ a: 1, b: 1 }` | 1 |

With a getter instead, the loaded step invoked it once and refused `Evaluation`. The reference and compiled step refused `Input` without invoking it.

The mechanism is visible in `valueCheck.ts:192–202` and `ops/eval.ts:226–232`. The plain admission machinery already exists in `loweredWritten.ts:206–220,332–345`.

**Required change:** make admission produce the snapshot consumed by every later operation, including loaded input and supplied values. Test both trusted and received definitions, independently of `covers`. Rule 35 is a boundary guarantee, and restricting the theorem to admitted plain data cannot discharge it.

### H5. `Schema.is` is an insufficient oracle, and the refusal table omits a real outcome

`DESIGN:110–118,241,255–258`; `wholeCheck.ts:1–16`; `writtenStage.ts:85–101`; `loweredWritten.ts:309–324`

The note claims the plain check admits exactly what `Schema.is` admits.

I tested a struct with a required integer held as a non-enumerable own property. `Schema.is` returned true. All three execution readers refused it as `Invalid` with `Origin.Selection` during state copying.

That is consistent with the decoded-form requirements in `packages/metakit/docs/semantics.md:401,406`. It is inconsistent with the proposed oracle and the `State` row in §2.4.

The law must cover the type-side parse, decoded representation, copy refusal, failure place, owner order and representation conversion. Effect Schema is an independent oracle for one component of this law.

It must also distinguish a start-copy `Invalid` from a transition-caused `Invalid`. Otherwise the proposed blame classification is incorrect at the boundary.

## Medium

### M1. The first half has not earned permission to land before the gate

`DESIGN:161–192,265–283,380–420`; `294.md:13–15,26`; `workstreams/W12/item-78.md:15–22`

The note measures the old implementation and a four-stage toy skeleton. It does not measure a replacement with real checks, conditional emits, structural writes, notices and domain allocation.

Its budget baseline has also changed.

| Use | Draft Rolldown bytes | Latest recorded measurement | Current ceiling |
|---|---:|---:|---:|
| `stepAlone` | 44,143 | 44,735 | 44,960 |
| `load` | 54,667 | 77,222 | 77,610 |
| `counterLoaded` | 50,693 | 73,099 | 73,470 |
| `counterLowered` | 31,145 | 34,275 | 34,450 |
| `stepLowered` | 31,945 | 36,038 | 36,220 |
| `cartLowered` | 32,706 | 37,129 | 37,320 |
| `keyedCartLowered` | 45,829 | 51,966 | 52,230 |

Sources are `scripts/test/metakitBudgets.test.ts:1832–1833,1897–1903,1961–1962,2003–2004,2039–2040,2080–2081,2116–2117` and `status-2026-12-20.md:16`. These are recorded measurements, not fresh benchmarks from this review.

The available headroom is roughly half a percent. Identical printed source does not establish identical runtime dependencies. The module restrictions at `scripts/test/metakitBudgets.test.ts:2708–2722,2786–2814` also matter.

The timing argument has a separate defect. The existing gates primarily measure growth with collection size, so a uniform slowdown can pass them (`test/each-step-time.test.ts:43–45`, `test/lowered-step-time.test.ts:49–51`).

Finally, `packages/metakit/test/spec/` is absent in the reviewed tree. Item 78(b)'s independent stage coverage remains a hard prerequisite.

**Recommendation:** permit a representative implementation probe now. Require both bundlers, the import-closure checks, absolute warm/chained/refusal timings and the existing scaling gates before accepting the pre-gate implementation.

### M2. Byte identity requires preserving two different orders

`DESIGN:165–169`; `compileLower.ts:160–179,195–253,298–319`; `compileScope.ts:72–90`

The compiler constructs write and emit code before allocating the state-check constant. At execution time, the state check precedes both.

I confirmed this on the current compiler. A two-write transition allocated `w4`, `h5`, `w6`, `h7`, then `k8`, despite using `k8` before either write.

A naive forward traversal changes constant names and potentially which unsupported part is reported first. A conditional emit likewise constructs field expressions before its condition while executing the condition first.

The code domain needs an explicit distinction between building code and executing it, including deferred binding, temporary scope, declaration ordering and exception regions. This is achievable, but the current interface does not express it.

The contract is now `metakit/lowered@2`, with lowering pass version 3 (`compileJsPipeline.ts:48,186–187`). Update §4.3 and §6.3 accordingly. Preserve the front, capability and client-only identity in `compileStoredLower.ts:56–82`.

### M3. The copy-removal accounting is stale and incomplete

`DESIGN:277–281,301–323,337–360`; `packages/metakit/docs/seams.md:22–24,195`; `workstreams/W12/item-79.md:155–191`

| Issue | Assessment |
|---|---|
| **#887** | Still real. `loweredHold.ts:161–188` independently implements absence selection. The duplicate marker is already gone (`loweredBase.ts:132–133`). Item 75's `nullStores` can remove the decision copy. Sharing the complete recursive hold requires further work. |
| **#889** | Its actual defect is already removed. `loweredBase.ts:40,96,102` imports `CheckingStage` from `writeStepOrder.ts:37–44`. Replacing `lowerStep` addresses a different, broader duplication. |
| **#906 — machine door** | Both doors already call `dispatched` (`machineRun.ts:90–99`, `loweredStep.ts:254–307`). The shared message decision is not duplicated. The wrappers adapt different result types. |
| **#906 — loaded step** | `interpreterLoad.ts:141–170` delegates state checks to `hostStages` and uses the reference stage loop. The admission defect in H4 remains. |
| **#906 — `Machine.each`** | A real copy remains in `machineEachFold.ts:443–497,525–547`. Optional step 5 means the first half does not remove it as promised. |
| **#906 — proof readers** | Genuine independent models. Their removal belongs to the second half. |

There are further consumers missing from the inventory. Searching for `parentsPresent`, `variantChecks(` and `afterWrites(` found `prove/implementsEmits.ts:128–166` and `mutantEquivalenceGoals.ts:171–272`. Both reconstruct substantial write semantics.

The row patch also has compiled counterparts in `compileRows.ts:310–354`, `loweredRows.ts:112–166` and `loweredWritten.ts:126–153`. Moving only the reference patch leaves those implementations untouched.

The first half's eight-day estimate and claimed removal count therefore need recalculation.

### M4. The failure-position list is incomplete

`DESIGN:216–243,247–261`

Beyond H1–H5, the induction needs explicit treatment of these positions:

- **Operator-specific refusal semantics.** `nodeOps.ts:443–464` distinguishes strict operators from those handling null themselves. `ops/optOps.ts:17–38` lets a present first operand suppress a refused fallback. The generic call rule at `DESIGN:219` is false for that operator.
- **Implicit branch outcomes.** A null `Match` subject without a fallback produces null. A non-null unmatched subject refuses, and NUL text is screened first (`ops/eval.ts:133–162`).
- **Fold source and binder semantics.** A path used as a fold source is read differently from an ordinary path. `find` can perform a final held-value conversion. A patch examines its source's AST (`ops/eval.ts:267–283`, `ops/folds.ts:433–458`).
- **Facts and partial information.** Branch-local facts, absent environment slices and applied evidence need their own laws (`ops/residualize.ts:384–431`, `ops/judge.ts:231–254,437–449`).
- **Storage identity.** A logical value equality cannot establish no-op identity, omitted keys, held representation, changed targets or observed writes.
- **Build-time refusal.** A reader declining to lower a definition is distinct from an execution refusing an input. Exact domains must decline unsupported observations or restrict their claim. Returning every possible block is appropriate only for an over-approximation.
- **Scoped solver constraints.** Position occupancy, symbol identity, recursive Schema edges and may/must facts remain explicit premises under row 271.

The existing TypeScript census is useful as a ratchet. It cannot establish parametricity. A truthiness test, property access, indexing, serialization or a domain-specific side effect can distinguish representations without any of the four forbidden operators listed at `DESIGN:227`.

### M5. The proof observation needs provenance, and replay currently reconstructs it incorrectly

`DESIGN:118,235`; `abstract/replay.ts:333–407`; `prove/transition.ts:673–686`

The Abstract replay watches `Written` and then re-evaluates values to decide whether an earlier `Invalid` came from a child step. That reconstruction evaluates even the fields of an emit whose condition was false.

I reproduced this with a required integer written as null and a disabled emit containing division by zero. The reference returned `Invalid` both with and without the disabled emit. `Abstract.checkTransition` changed from `False` to `Unknown` because replay inspected the disabled field.

Carry the failure's originating step and stage through the internal outcome. The same information should serve replay and the proof model. Re-evaluating expressions to infer provenance breaks the proposed single-reading principle.

### M6. A stage selected alone is different from a prefix

`DESIGN:122–129`; `can.ts:42–67`; `writeStepOrder.ts:19–28`

`Transition.check` cannot run the prefix through `State` without requiring an input and supplied values. `Transition.can` accepts partial environments and explicitly reads no Schema.

Expose the internal operations for checking a state and judging a guard independently. Compose them into the full pipeline. Changing `can` to require a checked state is item 75's separate API decision.

Likewise, keep dispatch as a shared operation outside the ordinary transition order. Adding it unconditionally to `StepOrder` affects `historyWire.ts:58–61`, `hostBatch.ts:71` and SQL's stage traversal.

### M7. Staging is a reasonable amendment to row 293 D, but it is an amendment

`293.md:19–20`; `workstreams/W12/item-76.md:7–17`; `DESIGN:25–27,157–159`

The decision requires specialization by MetaKit's partial evaluator. The draft instead proposes a staged interpreter whose code domain generates JavaScript, leaving residualization to optional term passes.

I prefer the draft's approach. It avoids introducing step sequencing into the expression language and preserves the existing lowering target. Record the change explicitly in the decision register, including SQL's exemption and the fact that loaded definitions remain executable transition data.

## Low

- **The source inventory is dated.** The draft still attributes missing state checks to the loader, and lists the history and `covers` copies as future removals. The updated status records their removal (`status-2026-12-20.md:7–9,16–17`).
- **Operator descriptors do not yet contain all the claimed lowering knowledge.** `compileNode.ts:43–74,325–490` contains a separate operator dispatch table and substantial specialized logic. Moving those decisions is real second-half work.
- **The fallback at `DESIGN:328` risks reintroducing the central defect.** If direct dispatch is too expensive, specialize or generate the concrete instance from the same source of stage order. A separately maintained concrete implementation forfeits the construction guarantee.
- **The differential comparison is too narrow for the proposed theorem.** `test/small-agreement.test.ts:117–145` drops refusal origin, changed targets and identity. Add those observations where consumers promise them.

## What each reader gives up

| Reader | Safe to remove | Must retain |
|---|---|---|
| Reference | Its independent stage loop | Checked snapshots, opaque execution, refusal provenance, owner order, no-op identity and deferred notices |
| Compiled | Its handwritten stage sequencing | Build-time diagnostics, bindings, target-specific representation, plain checks, changed targets and specialized keyed operations |
| Loaded | The interim adapter where the shared operations replace it | `Transition` identity and composition, operator selection, receiver-derived checks, carried owners and read-once admission |
| `Machine.each` | Its separate write-check ordering | Keyed fast path, simultaneous RHS evaluation, child ownership, emit precedence and row-relative failure locations |
| Residualize | Duplicate traversal and branch selection | Residual syntax, facts, rewrite policies, assumptions, receipts and type-preserving replacement |
| Judge | Duplicate traversal and branch selection | Open-read summaries, `Unknown`, evidence tracking and replay of fact-dependent refutations |
| Abstract | Handwritten stage hypotheses | Interval and relational facts, reachability, conservative substitution, unsupported cases and evidence |
| Z3 | Handwritten stage model | Scoped constraints, occupancy, expression identity, witness reconstruction, assumptions and `ensures` |
| SQL and Drizzle | Duplicated term semantics where exact lowering is available | Set-based updates, column values, refusal screening, engine-specific behavior and tested standing |

The SQL exemption is justified. Its observation includes the values written into admitted rows, not merely the decision to admit a row (`sqlStatements.ts:1613–1724,1732–1775`).

## Answers to the seven open questions

**1. Is direct style enough for Z3?**  
Yes, for sequential checks. Record each failure under the current path condition, then narrow the continuing path. Add scoped branching and guarded merging for conditional emits and terms. Bottom-up `ite` construction does not require making the entire step continuation-passing.

**2. Is the first half worthwhile without generic term evaluation?**  
Yes. Shared stage sequencing, admission, refusal precedence and writing are independently valuable. Keep term traversal in the second half. Limit the first half's construction claim to the operations it genuinely shares.

**3. Is byte-identical output the right gate?**  
Yes, as a temporary migration gate against the current `lowered@2` implementation. Compare successful modules, imported helpers and unsupported-definition diagnostics. Preserve execution tests and runtime budgets independently. Make hoisting improvements afterwards.

**4. Should `loadables()` lower by default?**  
No. `vite.ts:4–15` promises that a transition export remains a transition, while a compiled export remains a function. `loadables.ts:16–39` preserves both forms. Automatically replacing one with the other changes consumer behavior and composition. Prefer explicit compiled exports for execution-only pages.

**5. What is the correct root observation?**  
For transition preservation, ask whether an admitted execution produces a transition-attributable `Invalid` or successfully returns a state outside the claimed domain. Include postconditions where the proof claims them. Preserve the distinction between start, nested-step and output failures.

Keep one `Hold` stage with three outcome classes — stored, invalid absence and other refusal. Splitting it into two stages creates an ordering distinction that the operation does not have.

**6. Should the four copies be filed now?**  
They have already been filed as #906. Reclassify the shared dispatch operation and loaded adapter against current source, and extend the census to the additional proof readers and compiled row-patch paths. The semantic disagreement in H1–H3 warrants immediate coverage independently of the migration.

**7. Are plain refinements part of this work?**  
Give them a separate item. A refinement's portable representation, identity, independent validation and target support are a distinct design problem. Preserve named lowering refusal until that design establishes exactness. Re-measure the example machines against current source before using the draft's coverage figures for prioritization.

## Recommended order

1. Address the reproduced soundness findings and add their shapes to the agreement fixtures.
2. Complete item 78(b)'s independent specification and stage mutations.
3. Settle item 75's tables, including failure provenance and checked-state boundaries.
4. Revise the domain interface and induction. Probe the real concrete, compiled and loaded paths with the revised design.
5. Admit the first half before the stage 1 gate only if the output, budget, dependency and timing evidence passes.
6. Keep generic term evaluation, Abstract, Z3 and SQL term lowering after the gate, subject to rows 271, 273 and 295.

**Final assessment:** the architectural direction is sound. The current note needs another design revision before implementation approval. The strongest reason is the reproduced false proof — it demonstrates that preserving the order of stages in a shared loop is insufficient unless the domain also preserves the executions reaching each stage.
