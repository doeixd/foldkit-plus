# MetaKit step pipeline — Round 3 confirming design review

| | |
|---|---|
| **Reviewer** | Codex |
| **Date** | 2026-12-21 |
| **Note reviewed** | `docs/design/metakit-step-pipeline-DESIGN.md` |
| **Decision reviewed** | `docs/design/metakit/decisions/297.md` |
| **Revision reviewed** | `d8610204b` |
| **HEAD at completion** | `e653971e0` |
| **Workstream** | W12 item 76 |
| **Verdict** | **Rework** |

## 1. Executive assessment

Round 3 substantially improves the design. The frame-threading driver, explicit emit scopes, refusing mutation, separate simulation theorems, staged compilation law and vertical implementation probe are credible foundations.

**Keep the architecture.** The remaining blockers concern contracts between the architecture and its dependencies.

The most consequential finding arose during this review. Item 75's Round 3 construction revision landed at `e653971e0`, establishing stronger and more precise contracts than the pipeline assumes. In particular, it requires actual root admission and distinguishes two kinds of impossible writes with different failure positions.

The pipeline currently violates both contracts.

I also found an unresolved discrepancy between the proposed stored-change semantics and the existing reference and compiled execution paths. This affects observable writes, identity, the byte-identical migration requirement and potentially keyed-operation complexity.

### Summary

| Round 2 dispositions | Closed | Partial | Open |
|---|---:|---:|---:|
| High findings | 3 | 2 | 0 |
| Medium findings | 2 | 3 | 0 |
| Low findings | 1 | 1 | 0 |
| **All findings** | **6** | **6** | **0** |
| §10 design corrections | **6** | **3** | **0** |

Remaining and newly identified findings comprise **3 High, 3 Medium and 1 Low**.

**Gate 0 is not approved.** The remaining changes are sufficiently bounded for a targeted revision and confirming review. There is no reason to reopen the choice of architecture.

### Review scope

I read the Round 2 report, the Round 3 pipeline note and decision, and inspected the relevant source and companion designs.

The shared workspace advanced from `d8610204b` to `e653971e0` during the review. The latter change updated the construction design and Row 293. I checked that change because it directly affects this decision. The two documents under review remained unchanged.

Source observations below refer to committed files, avoiding unrelated concurrent working-tree modifications.

This was a read-only design review. I modified no files, ran no tests or benchmarks, and did not run `tsc`.

Unless otherwise indicated:

- **DESIGN** means `docs/design/metakit-step-pipeline-DESIGN.md`.
- **CONSTRUCTION** means `docs/design/metakit-construction-DESIGN.md` at `e653971e0`.
- **EQUALITY** means `docs/design/metakit-equality-congruence-DESIGN.md`.
- Source paths are relative to `packages/metakit/src/`.

---

## 2. Complete Round 2 disposition

A **Closed** disposition means the revised design adequately answers the original finding. It does not certify an implementation that has yet to be built. **Partial** means the revision addresses the original concern but leaves a material obligation unresolved.

### 2.1 High findings

| Finding | Disposition | Evidence |
|---|---|---|
| **R2-H1 — Refusing mutation and change information** | **Partial** | DESIGN §§2.3, 2.5 and 5.2 correctly introduce a refusing `Mutate`, explicit deletion, a symbolic change predicate, updated working state and deferred notices. These cover `transitionStep.ts:400–417,448–473` and `pathStore.ts:165–174`. The proposed `sameStored` change decision disagrees with the existing identity-based mutation protocol. See R3-H3. |
| **R2-H2 — Symbolic execution state and scoped joins** | **Closed** | DESIGN §§2.3–2.4 explicitly threads `Frame` through every gate, retains guarded terminals, and introduces `openEmitScope`, a scoped body and `joinEmitScope`. The continuing frame can now carry the per-write narrowing needed by `abstract/stepCheck.ts:676–715` and `prove/transition.ts:887–914`. |
| **R2-H3 — Simulation incorrectly assumed disjointness** | **Closed** | DESIGN §§5.1–5.3 distinguishes exact equality from over-approximate inclusion, permits overlap, preserves accumulated terminals independently of later narrowing, and requires replay before `False`. The original counterexample is now expressly admitted by Theorem 1B. |
| **R2-H4 — Generation-time gate versus runtime refusal** | **Closed** | DESIGN §5.4 places the generated module's runtime denotation in the relation, separates build diagnostics, and states five conditions for early exit. This addresses the different execution strategies in `transitionStep.ts:230–257` and `compileLower.ts:298–378`. The staged theorem's domain still merits the narrower clarification in R3-M2. |
| **R2-H5 — Item 75 binding and Row 296 storage boundary** | **Partial** | DESIGN §§2.1–2.2 and 2.6 remove independent Schema derivation and assign logical evaluation and destination reconstruction to their proper owners. However, the newly landed Item 75 contract requires `RootAdmission` and distinguishes `Impossible(UnwritableVariant)` from `Impossible(UnsupportedDestination)`. The pipeline does not yet implement those distinctions. See R3-H1 and R3-H2. |

### 2.2 Medium findings

| Finding | Disposition | Evidence |
|---|---|---|
| **R2-M1 — `taken` is only part of admission** | **Closed** | DESIGN §§2.2, 4.4 and 5.8 require snapshotting, stage/place preservation, decoded-form checking, recorded predicates and snapshot binding for both input and supplied values. This matches the distribution of responsibilities across `interpreterLoad.ts:191–217,239–243`, `transitionStep.ts:305–327` and `compileLower.ts:128–139`. The root-state issue is separate. |
| **R2-M2 — Step 0 cannot satisfy its own gates** | **Partial** | DESIGN §§4.5 and 7.1–7.2 now require four genuine replacement paths, both bundlers, the existing closures, a baseline and repeated timing samples. The proposal still leaves the exact Gate 1 corpus and p95 acceptance rule unsettled. See R3-M3. |
| **R2-M3 — Data-only proof-reader escape hatch** | **Closed** | DESIGN §3 and §7.3 require all four execution-modeling proof readers to consume guarded driver outcomes. The row patch now shares emit settlement precedence. SQL has a narrower, expressly documented contract. This addresses `prove/implementsEmits.ts:134–181,259–265` and `mutantEquivalenceGoals.ts:176–207`. |
| **R2-M4 — Completion, provenance and projections** | **Partial** | DESIGN §2.7 defines a meaningful completion and reader-specific projections, preserving callback deferral and nested provenance. Item 75 now independently owns `StepCompletion` and `RefusalOccurrence`, with an actual occurrence vocabulary that differs from the pipeline sketch. Stored-change correspondence is also unresolved. See R3-H3 and R3-M1. |
| **R2-M5 — Construction invariants weaker than claimed** | **Partial** | DESIGN §§2.1 and 2.4 improve the representation through phased plans and separate slot classes. The shown classes lack private constructors, slot brands distinguish kinds but do not establish producer ownership, and `BoundWriteStep` still reconstructs parallel bound-write fields. See R3-M1. |

### 2.3 Low findings

| Finding | Disposition | Evidence |
|---|---|---|
| **R2-L1 — Inconsistent status records** | **Partial** | The header, §§6, 8 and 12, and Row 297 now distinguish historical evidence, landed fixes and outstanding reviews. `workstreams/W12/item-76.md:13` still describes `residualize` specialization. The seam-map corrections remain prospective. The plan also records an initial Wave 1 review and subsequent confirming work. |
| **R2-L2 — Generated fallback applicability** | **Closed** | DESIGN §9 separates package-generated fixed interpreters, application-build-time specialization and dynamic interpretation. It preserves the reference interpreter's responsibility for opaque and otherwise non-lowerable definitions. |

---

## 3. Verification of the nine §10 design corrections

| # | Required correction | Disposition | Confirmation |
|---|---|---|---|
| **1** | Make mutation a refusing operation carrying change and observation information | **Partial** | The operation and its outcomes are present. The meaning of stored change needs reconciliation with the runtime and migration contract. |
| **2** | Define an explicit symbolic execution frame and guarded terminal outcomes | **Closed** | §§2.3–2.4 provide the required frame, continuing gate result, path conditions and terminal accumulator. |
| **3** | Define scoped emit programs and joins | **Closed** | §2.3 covers enabled, skipped and condition-refusing branches, field-local slots, pending refusals, rejoining and emission order. |
| **4** | Repair the simulation theorem | **Closed** | §§5.1–5.3 establish separate equality and inclusion obligations and monotone terminal preservation. |
| **5** | State the staged-code denotation law and early-exit conditions | **Closed** | §5.4 supplies Theorem 1C, structural correspondences, separate diagnostic behavior and explicit optimization premises. |
| **6** | Reconcile the model with Item 75 | **Partial** | The ownership table is directionally correct. Root admission, impossible-write timing, sealed executable writes and the actual occurrence contract must follow Item 75's latest revision. |
| **7** | Specify the Row 296 boundary | **Closed** | §2.6 correctly distinguishes logical reads, destination storage, stored equality and proof readability. The boundary is specified. Its compatibility with existing mutation behavior remains a separate migration blocker under correction 1. |
| **8** | Remove the data-only execution-modeling escape hatch | **Closed** | §3 requires driver execution or a separately justified equivalent interpretation by decision row. SQL and metadata consumers have distinct standing. |
| **9** | Specify a genuine replacement-path step 0 experiment | **Partial** | The experiment is now representative and its three gates are separated. Its differential scope and statistical pass conditions require final specification. |

---

## 4. High findings

### R3-H1 — A non-empty owner list does not establish root admission

**Severity: High — Gate 0 blocker**

**Evidence**

- DESIGN §§0, 1, 2.1, 2.2, 4.4 and 7.1.
- Row 297 A and D.
- CONSTRUCTION §1.3, particularly lines 72–92.
- `interpreterLoad.ts:334,355–371`.

The pipeline continues to define executable eligibility through non-empty owners:

```ts
readonly owners: NonEmptyReadonlyArray<OwnerSpec>
```

Its portable constructor rejects only:

```ts
definition.keeps.length === 0
```

Item 75's Round 3 revision explicitly rejects that criterion.

An owner at `['child']` establishes a property of the child. It establishes nothing about the surrounding root.

#### Counterexample

Consider a definition requiring a root state with:

- `count`, an integer.
- `child`, a valid child record.

A received definition contains one valid child owner and no root owner.

The caller supplies a state with a valid child and a fractional `count`.

Under the pipeline's declared eligibility rule:

1. `keeps.length` is one.
2. The child check passes.
3. `TakeState` produces a purported checked state.
4. The guard and expressions can observe an unchecked root.

This contradicts the stated meaning of `CheckedState` and the premise of the symbolic execution model.

The problem also exists independently of hostile input. A legitimate composition can retain child obligations while losing the root obligation.

#### Required correction

Consume Item 75's sealed admission carrier directly.

- Require `RootAdmission<State>` at `[]`.
- Keep additional owners separately, in placement order.
- Make `planStep` consume the executable definition's sealed obligations.
- Make portable planning require verified root admission.
- Reject both empty owner lists and child-only owner lists.
- Preserve the distinction between machine root admission and selected-arm obligations.

The shared admission carrier should determine the checks for both `TakeState` and `Written`. The plan should avoid manufacturing a second pair of independently accessible owner arrays.

**Acceptance test:** A loadable containing a valid child owner with no root owner must refuse `MissingAdmission` before any expression executes.

---

### R3-H2 — All `Impossible` writes are scheduled at the wrong common position

**Severity: High — Gate 0 blocker**

**Evidence**

- DESIGN §2.1, construction invariants.
- DESIGN §2.5, `Variant` and `Hold`.
- DESIGN §5.8, instruction laws.
- CONSTRUCTION §2.3, lines 399–404.
- `transitionStep.ts:385–417`.

The pipeline states that every `WritePlan.Impossible` is scheduled at `Variant`.

Item 75 now distinguishes four cases.

| Item 75 case | Required behavior |
|---|---|
| Statically invalid definition | Reject during definition construction |
| Target unavailable in the currently held variant | Runtime `Variant` refusal |
| `Impossible(UnwritableVariant)` | Runtime `Variant` refusal |
| `Impossible(UnsupportedDestination)` | Compile/encode refusal, or runtime `Hold` refusal |

The last case conflicts with the pipeline's blanket scheduling rule.

#### Counterexample

A write has an unsupported destination storage capability and a missing parent.

The required runtime order is:

1. Variant.
2. Inside option.
3. Missing parent.
4. Hold.
5. Mutation.

The missing-parent refusal must win before the unsupported destination is reached.

Scheduling every impossible operation at `Variant` changes the winning refusal. Even where the public tag remains `Unwritable`, the occurrence, detail and precedence differ. The new agreement projection explicitly promises to preserve those distinctions.

#### Required correction

Have `BoundWriteStep` retain Item 75's sealed `CompiledWrite`, including its actual `WritePlanKind`. Interpret the failure at the position assigned by the binding contract.

The pipeline should schedule the owner's decision through one exhaustive interpretation. It should never classify an impossible write independently.

Update the observation and instruction-law tables accordingly.

**Acceptance tests**

- False guard before an impossible variant write.
- Earlier evaluation refusal before an impossible destination write.
- Missing parent before an unsupported destination.
- Reached unsupported destination producing the appropriate `Hold` occurrence.
- Unsupported portable destination declined at its established build boundary.

---

### R3-H3 — The stored-change law conflicts with the existing execution protocol and byte-identical migration

**Severity: High — Gate 0 blocker**

**Evidence**

- DESIGN §§2.3, 2.5–2.7, 4.2, 5.8 and 7.5 case 20.
- EQUALITY decisions 3 and 9.
- `platform.ts:20`.
- `pathStore.ts:20,193`.
- `transitionStep.ts:258–265`.
- `loweredStep.ts:61–80`.
- `compileLower.ts:278–284`.
- `storedSame.ts:25–60`.
- `writtenStage.ts:103–107`.
- `loweredWritten.ts:76–79`.

Round 3 specifies structural stored equality as the change decision:

```text
sameStored(working, working') → unchanged
```

The existing mutation paths use reference identity.

`platform.ts` establishes:

```ts
export const same = Object.is
```

The reference records a notice when the resulting state differs by that predicate. The lowered runtime similarly uses `Object.is` for the stored leaf, while generated code records a target when `n !== s`.

`sameStored` has a different meaning. It recursively compares records and collections.

#### Counterexample A — Fresh, structurally equal record

Take the stored state:

```ts
{ profile: { n: 1 } }
```

A write constructs a fresh record containing `{ n: 1 }` at `profile`.

Assume the destination conversion supplies a fresh record as the stored replacement.

The existing identity-based mutation can create a new working state and produce a changed target. The proposed structural equality law suppresses the change.

The two observations can therefore differ even while the final states compare equal under `sameStored`.

| Observation | Existing identity protocol | Proposed structural protocol |
|---|---|---|
| Stored contents | Equal | Equal |
| Changed target | Can be present | Absent |
| Deferred notification | Can be present | Absent |
| Returned identity | Can change | Preserved on no-op |

This is an observable semantic decision. The design currently describes a migration with no published behavioral break.

#### Counterexample B — Keyed operations

`storedSame.ts:31–37` compares held lists through their arrays.

A generic implementation that applies `sameStored` to the entire working state before accepting each changed keyed update can traverse the collection. That conflicts with the requirement to preserve logarithmic keyed patches.

Neither the current change predicate nor the proposed performance gate establishes that a structural comparison can be installed in the hot path without that cost.

#### Counterexample C — Byte-identical output

DESIGN §5.8 specifies that compiled mutation prints:

```ts
n !== s
```

This establishes the new `sameStored` change law only if the shared underlying mutation operation returns the original root whenever the resulting stored value compares equal.

The current `loweredStep.ts:61–80` does not establish that invariant for fresh structurally equal objects.

Byte-identical generated source can therefore coexist with different runtime behavior if the helper changes. Comparing source alone cannot settle this discrepancy.

#### Required correction

Record one explicit decision distinguishing:

1. Stored value agreement between readers.
2. Whether a particular mutation counts as a change.
3. Whether final state identity may be reused.
4. Whether a callback or changed target is owed.

If structural stored equality is the intended mutation policy, specify its implementation contract at the destination mutation boundary, its compatibility consequences and its incremental complexity. Make the lowered helper satisfy the same contract.

If existing mutation identity is retained, revise the instruction and completion laws so `sameStored` is used for the observations it actually governs.

Add a differential against the pre-migration runtime for fresh equal records, equal lists, keyed replacements and nested options. Preserve the existing signed-zero and omission cases.

This decision belongs before step 0 because it determines what the probe measures.

---

## 5. Medium findings

### R3-M1 — The plan's construction boundary still permits the substitutions it claims to prevent

**Evidence**

- DESIGN §§2.1, 2.4 and 2.7.
- CONSTRUCTION §§2.3 and the occurrence contract at lines 604–624.

The phased representation improves sequencing. The TypeScript sketch still overstates what the types establish.

#### A. Private fields do not make construction private

The shown declaration has the form:

```ts
export declare class StepPlan {
  readonly #plan: true
  // ...
}
```

The private field establishes nominal compatibility. The declaration supplies no private constructor.

The same applies to the slot-reference classes. The construction boundary should explicitly prevent construction outside its owning module.

#### B. Slot kinds do not establish ownership

`WriteSlotRef` separates a write slot from an emit field slot.

It does not prevent pairing write 0's slot with write 1's bound write. Similarly, the shared `EmitFieldSlotRef` type does not distinguish fields belonging to different emit scopes.

The proposed negative tests check cross-kind substitution. They do not establish same-kind producer ownership.

#### C. Bound-write facts are split apart again

The current `BoundWriteStep` independently exposes:

- `target`.
- `variant`.
- `options`.
- `parents`.
- `plan`.
- `canDelete`.
- `keyedFamily`.

Item 75's revision seals executable construction specifically to prevent exchanging a valid plan between different writes.

Rebuilding its fields as a structural record in the pipeline reintroduces the representation problem at the next boundary.

#### D. Completion ownership has moved

CONSTRUCTION line 604 now explicitly assigns internal `StepCompletion`, occurrence capture and claim functions to Item 75 independently of Item 76.

Its occurrence uses `writeStep`, `exprSite`, `nested` and structured `detail`. The pipeline independently describes `writeOrder`, `expressionOrigin` and `nestedProvenance`.

The concepts align, but the ownership and representation need consolidation.

#### Required correction

- Give the sealed classes private constructors.
- Retain the sealed executable write as a single reference.
- Construct slot associations inside the private builder through producer-owned records.
- Make scope membership an invariant of the representation or the private builder.
- State precisely which guarantees are enforced by types and which are held by construction, runtime validation and differential laws.
- Consume Item 75's actual completion and occurrence definitions.

Add negative tests for mismatched write identities, exchanged plans, cross-scope field slots and direct constructor calls.

A zero-cast census is useful additional evidence. It cannot establish these associations by itself.

---

### R3-M2 — The staged theorem and exact simulation need explicit domain and prefix qualifications

**Evidence**

- DESIGN §§5.1–5.4, 5.7 and 5.8.
- `compileLower.ts:128–139,298–320`.
- `transitionStep.ts:185–227`.

The revised mathematical argument answers Round 2's principal objection. Two edge conditions remain.

#### A. Staged denotation covers only admitted runtime calls

Theorem 1C quantifies over every *admitted* runtime call.

The generated module also performs admission. Restricting the theorem to already-admitted inputs does not establish the agreement of:

- Invalid copied input.
- Invalid supplied values.
- Invalid initial state.
- Getter-backed arguments.
- Admission-stage refusal position and payload.

The adversarial matrix tests these cases separately, which is appropriate evidence. The theorem should explicitly distinguish the domains.

#### B. Configuration before admission

The concrete configuration in §5.1 includes an admitted environment and checked `before` state at every prefix.

Before the first admission instruction, those components do not yet exist. A failed admission never constructs them.

A phase-indexed configuration or explicit partially populated environment would make the induction's initial case precise.

#### C. Early-exit condition strength

The five early-exit conditions are appropriate conservative premises. The assertion that they are individually necessary and collectively sufficient is stronger than the argument establishes.

For example, an otherwise effectful operation known to be unreachable need not invalidate a particular optimization.

The useful claim is that satisfying all five conditions licenses the optimization. Failing a premise requires explicit collection or a separately justified optimization.

The accepted fragment should also guarantee that omitted evaluations terminate with modeled outcomes.

#### Required correction

Separate:

- Boundary agreement over raw calls, including admission refusals.
- Execution agreement over admitted environments.
- Compilation admissibility over accepted definitions.

Define initial configurations accordingly and state the five optimization conditions as sufficient premises.

---

### R3-M3 — Gate 1 still has two unresolved acceptance decisions

**Evidence**

- DESIGN §§4.5, 7.1 and 7.2.
- Row 297 D.

The new probe is a substantial improvement. It finally measures the proposed replacement paths.

Two ambiguities remain.

#### A. Differential corpus

Gate 1 requires parity on the probe corpus and adds full-corpus coverage conditionally if Row 297 D requires it.

Row 297 D does not resolve the condition. It requires a byte-identical differential without naming its corpus.

Gate 2 already explicitly requires the full lowering corpus.

A clean resolution would be:

| Gate | Required differential |
|---|---|
| Gate 1 | Named, versioned representative probe corpus, including competing diagnostics |
| Gate 2 | Full lowering tests and examples before deleting the existing compiler |

This is compatible with the stated vertical-probe purpose.

#### B. Timing decision

The protocol specifies warmup, interleaved samples, medians, p95 and median tolerances.

It supplies no p95 pass criterion, and “within measurement noise” can be read as an alternative to the numerical threshold.

Specify whether p95 is binding or diagnostic. Define how a noisy run is classified, including whether it is repeated or deemed inconclusive.

The baseline should be recorded as an immutable commit identifier in the probe report.

The proposal's existing hard bundle ceilings and unchanged import-closure checks should remain intact.

---

## 6. Low finding

### R3-L1 — Companion status records remain inconsistent

**Evidence**

- DESIGN header and §§6, 8, 10 and 12.
- Row 297 F.
- `docs/design/metakit/workstreams/W12/item-76.md:13`.
- `docs/design/metakit-PLAN.md:217`.
- `packages/metakit/docs/seams.md:195`.

The revision preserves historical evidence and accurately identifies the four original source changes.

The remaining inconsistencies are:

- Item 76's workstream still describes generic-step `residualize` specialization.
- The machine door is still classified as an independent copy in the committed seam map.
- The two subsidiary proof readers are absent from that classification.
- The plan records an initial Wave 1 review with findings and subsequent corrective work, while the revised pipeline describes the independent review generically as outstanding.

DESIGN §12 acknowledges the workstream and seam-map refresh. That makes this a known remaining task.

The final status update should distinguish the completed initial Wave 1 review from the outstanding confirming review.

---

## 7. Independent assessment of the operational model

### 7.1 Admission

**Assessment: Input and supplied admission are adequately specified. Root-state admission remains blocked.**

The revision correctly preserves the five responsibilities distributed across the existing code.

| Responsibility | Source evidence |
|---|---|
| Snapshot input and supplied values | `interpreterLoad.ts:191–217,239–243` |
| Bind checked snapshots into the environment | `transitionStep.ts:196–211` |
| Apply recorded predicates | `transitionStep.ts:320–326` |
| Check decoded form in compiled execution | `compileLower.ts:128–139` |
| Copy and admit the initial state | `transitionStep.ts:214–223` |

The remaining admission blocker is the distinction between a non-empty owner list and a root admission capability.

### 7.2 Guard

**Assessment: Adequate.**

The guard is a gate over the admitted environment. Its continuing frame can express symbolic narrowing. Standalone guard judgment and standalone state checking remain separate operations.

The distinction is compatible with the original stage ordering at `transitionStep.ts:225–229`.

### 7.3 Value evaluation and emit scopes

**Assessment: Adequate.**

The revision correctly represents the reference's delayed evaluation behavior.

`transitionStep.ts:230–257`:

1. Evaluates all write values.
2. Evaluates each emit condition.
3. Skips fields unless enabled.
4. Evaluates enabled fields in order.
5. Settles the first pending refusal.
6. Preserves nested child refusal provenance.

The three-way emit split correctly accounts for a refusing condition while allowing subsequent evaluations before settlement.

The explicit join fixes the Round 2 concern about a conditional emit permanently narrowing the remainder of the execution.

### 7.4 Ordered writes

**Assessment: Partially adequate.**

The important original-state/current-state distinction is preserved.

| Operation | Required state |
|---|---|
| Variant | Immutable pre-step state |
| Inside option | Current working state |
| Missing parent | Current working state |
| Hold | Destination in current working state |
| Mutate | Current working state |
| Written | Final candidate and applicable owners |

This agrees with `transitionStep.ts:385–417`.

The remaining issues are impossible-write classification and change semantics.

### 7.5 Completion

**Assessment: Correct general structure, pending integration.**

Deferring callbacks until final success preserves the reference behavior.

The instrumented completion is sufficiently expressive for comparing public readers, provided it reuses Item 75's authoritative occurrence representation and resolves the stored-change discrepancy.

---

## 8. Soundness argument

### 8.1 Theorem 1A — Exact simulation

**Accepted in principle.**

The structural induction is appropriate for a finite phased plan with finite scoped field bodies.

The revised invariant tracks both live configurations and accumulated terminal outcomes. Exact partitioning is now required by the local premises.

The remaining mathematical cleanup is to define the initialization and admission prefixes precisely.

### 8.2 Theorem 1B — Sound over-approximation

**Accepted.**

This is the strongest improvement in Round 3.

Given a concrete execution that refuses at a gate, an abstract successor may still represent that execution. The theorem now permits this overlap explicitly.

Safety follows from inclusion and the absence of represented bad outcomes. A candidate counterexample requires replay within the claimed domain.

The separate monotone-terminal obligation captures the original parent-assumption defect particularly well.

The implementation must still demonstrate that a recorded solver formula remains meaningful under its original reachability assumptions. Freezing an array of formulas is insufficient if the solver later interprets them under stronger global assertions.

The differential and mutation strategy should test that property directly.

### 8.3 Theorem 1C — Staged denotation

**Accepted in principle, with R3-M2.**

The revised formulation correctly relates runtime execution of generated code to execution by the plain algebra.

The five optimization premises explain how compiled early exit can preserve a first-refusal-only observation despite the reference performing later evaluations.

The remaining work concerns raw-call admission and the change-decision agreement in R3-H3.

### 8.4 Theorem 2 — Weaker claims

**Accepted.**

The six required statements for weaker claims are appropriate. In particular, the separation of observation, demand, variance, domain, standing and fallback prevents an abstract safety result from silently becoming an exact equivalence result.

The actual proof readers will still need their individual transfer arguments during the second half.

---

## 9. Seams and reader inventory

| Reader or concept | Existing source evidence | Round 3 assessment |
|---|---|---|
| Reference step | `transitionStep.ts:185–287,385–473` | Driver replacement is appropriate. Preserve admission, mutation refusal and observation semantics. |
| Compiled step | `compileLower.ts:160–179,195–284,298–378` | Two-pass staging correctly separates diagnostic order and execution order. Change semantics remain unresolved. |
| Loaded step | `interpreterLoad.ts:191–217,334–371` | Complete admission is specified. Root admission must follow Item 75's latest contract. |
| Abstract checker | `abstract/stepCheck.ts:176–212,668–715` | Existing per-write parent handling is represented by the proposed continuing frame. |
| Z3 transition prover | `prove/transition.ts:790–823,881–914,987–1011` | Guarded terminal accumulation can replace separate early-stage queries while preserving their reachability. |
| Emit contracts | `prove/implementsEmits.ts:134–181,251–265` | Shared successful-step and enabled-emit conditions are now explicitly required. |
| Mutant equivalence | `mutantEquivalenceGoals.ts:176–207,252–270` | Shared guarded write-safety obligations replace the independent loops. |
| Row patch | `machineEachFold.ts`, lowered row paths | The proposed subprogram includes emit precedence and mutation. Keep the keyed complexity gate. |
| SQL | DESIGN §§3, 7.3 and 10.1 | Narrower set-based semantics with tested correspondence is a defensible exception. |
| Stored equality | `storedSame.ts:25–60`, `pathStore.ts:193`, `loweredStep.ts:61–80` | Agreement comparison and mutation change detection require a precise common contract. |
| Refusal and occurrence | CONSTRUCTION lines 604–624 | Item 75 now owns the representation independently of the pipeline. |
| Seam census | `packages/metakit/docs/seams.md:181–195` | The note correctly acknowledges that imports alone cannot establish shared execution control. |

The removal inventory is substantially more complete than Round 2's. I found no remaining unrestricted data-only option for the four execution-modeling proof readers.

---

## 10. Dependencies and circularity

### 10.1 Item 75 → Item 76

**No inherent cycle remains.**

Item 75's newly landed revision explicitly makes the reference completion, occurrence records and claim classifiers independent of Item 76's probe.

That is the correct dependency direction.

Item 76 should consume the following products:

- Root admission and closed transition obligations.
- Executable transition eligibility.
- Sealed executable writes.
- Destination `WritePlan`.
- Absence decisions.
- Stage vocabulary.
- Completion and occurrence records.
- Claim classifiers.

The pipeline's outstanding reconciliation concerns duplicate representation and conflicting failure positions. It does not require Item 75 to depend on the pipeline.

### 10.2 Row 296 → Item 75 → Item 76

**No architectural cycle found.**

The intended ordering is sound:

1. Row 296 establishes logical values, recursive reads, union ambiguity and destination-storage requirements.
2. Item 75 constructs the executable destination capabilities and obligations.
3. Item 76 schedules and interprets those capabilities.

The distinction between stored state admission and whole-value union readability is correctly retained.

The current stored-change disagreement must be settled explicitly across these boundaries.

The pre-Row-296 probe exception in DESIGN §7.2 also needs to remain subordinate to the project's overall soundness sequence. It cannot independently grant production permission under a superseded logical-domain contract.

### 10.3 Independent specification step

**No cycle found, provided independence is preserved.**

Item 78(b) must continue deriving expected behavior independently.

Its expected order, refusal selection, and agreement observations must remain available if Item 76's experiment fails or is deferred.

At the reviewed commits, `packages/metakit/test/spec/` was absent from the committed tree. Its prerequisite therefore remains outstanding.

### 10.4 Step 0 and production permission

The separation of Gate 0, Gate 1 and Gate 2 resolves the original circular measurement problem.

Step 0 can produce evidence about replacement paths without requiring those paths to have already landed.

The remaining uncertainty concerns the decision rule applied to that evidence.

---

## 11. Additional adversarial acceptance cases

Retain all 22 cases in DESIGN §7.5. Add the following cases to the shared fixtures and mutation specifications.

| Case | Expected observation | Mutation to detect |
|---|---|---|
| Child-only admission | `MissingAdmission` | Accept any non-empty owner list |
| Root owner followed by additional owner | Root checked first, then additional owner | Check only the additional owner |
| Machine root accepts a state rejected by one arm | Machine admission succeeds, selected arm refuses | Infer machine admission from arm constraints |
| Missing parent and unsupported destination | Missing-parent refusal wins | Schedule every `Impossible` at `Variant` |
| Reached unsupported destination | Correct `Hold` occurrence or profile decline | Collapse every impossible case into variant failure |
| Fresh structurally equal stored record | Chosen identity and notification policy agrees across readers | Substitute identity equality for structural equality, or the reverse |
| Equal freshly constructed list | Same changed-target and identity agreement | Suppress or invent a stored change |
| Keyed row replacement | Chosen change policy with existing complexity preserved | Compare the entire keyed collection for every patch |
| Two writes' slots exchanged | Construction rejected | Permit same-kind slot substitution |
| Two emit scopes' fields exchanged | Construction rejected | Permit cross-scope slot access |
| Direct plan construction | Compile-time rejection | Remove the private constructor |
| Invalid raw compiled argument | Same admission refusal and occurrence as plain execution | Restrict agreement to already-admitted calls |
| Earlier failure followed by stronger solver constraint | Earlier terminal remains reachable | Interpret recorded terminals under later global assertions |
| Nested refusal projected through the public API | Internal occurrence retains nested provenance | Reconstruct provenance from public `Why` |

These are additions to the proposed acceptance matrix. I did not execute them.

---

## 12. Required before the next confirming review

### Design corrections

- [ ] Replace non-empty-owner eligibility with Item 75's required `RootAdmission` and closed obligation carrier.
- [ ] Consume the sealed `CompiledWrite` and distinguish runtime variant impossibility from unsupported destination storage.
- [ ] Decide stored mutation change, identity reuse and changed-target semantics together, including compatibility and keyed-operation cost.
- [ ] Reuse Item 75's authoritative completion, occurrence and classifier definitions.
- [ ] Strengthen the private plan and slot construction boundary or narrow the claimed static guarantees.
- [ ] Extend staged agreement to raw admission outcomes and define initialization prefixes.
- [ ] Resolve Gate 1's differential corpus and statistical acceptance rules.
- [ ] Update the workstream and seam records to reflect the adopted decision and current review status.

### Existing Gate 0 prerequisites

These remain independent of the design corrections:

- [ ] Complete the outstanding Wave 1 confirming soundness review.
- [ ] Settle and verify Row 296's logical-domain contract.
- [ ] Land Item 78(b)'s independent specification step and mutations.
- [ ] Complete the required review and prerequisite contracts of Item 75.
- [ ] Obtain a confirming pipeline review with zero unresolved High findings.

The bundle, runtime and generation evidence belongs to Gate 1. It is not a prerequisite for starting the experiment after Gate 0 passes.

---

## 13. Recommendation for Row 297

| Decision | Recommendation |
|---|---|
| **A — Phased plan and frame-threading driver** | Retain. Amend root admission, sealed executable writes, impossible-write timing and mutation observations. |
| **B — Staged compilation** | Retain. Clarify raw-call agreement and the lowered mutation-helper contract. |
| **C — Narrowed scope** | Adopt as written. |
| **D — Three-gate order** | Retain. Resolve Gate 1's corpus and statistical decision rules. |
| **E — Soundness argument** | Retain the revised theorem structure. Clarify initial configurations and staged admission coverage. |
| **F — Independent Wave 1 soundness work** | Retain. Refresh the distinction between the initial review, corrective work and outstanding confirmation. |

## Final verdict — Rework

Round 3 successfully repairs the most difficult conceptual defects in the previous proposal. The symbolic frame, guarded terminal accumulation, scoped emit joins and separation of exact, over-approximate and staged interpretations should survive the next revision.

The remaining High findings have concrete resolutions. Two follow directly from Item 75's newly landed contracts. The third requires a deliberate decision about observable stored changes and migration compatibility.

**Preserve the architecture and the two-half schedule. Keep Gate 0 closed until those three High findings are resolved.**