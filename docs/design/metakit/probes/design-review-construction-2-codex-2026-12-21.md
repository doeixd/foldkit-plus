# Independent design review — W12 item 75, Round 2

| | |
|---|---|
| **Reviewer** | Codex |
| **Date** | 2026-12-21 |
| **Note reviewed** | `docs/design/metakit-construction-DESIGN.md` |
| **Revision reviewed** | `791ef80ca` |
| **HEAD** | `6a4c4fede` |
| **Previous verdict** | Rework |
| **Verdict** | **Rework** |

## Executive summary

The revision substantially improves the design. It correctly separates admission caches, preserves total machine updates, distinguishes deferred null storage from admission, recognizes the limitations of TypeScript branding, and puts an independent specification ahead of consolidation.

I would adopt those decisions.

I would **not authorize implementation of the note as written**. Three central guarantees still fail under ordinary constructions, and the absence table can authorize an unsound proof. There are also integration conflicts with the already-decided equality design and an unresolved dependency on the step pipeline.

The strongest counterexamples are:

1. A declared absence does not guarantee that a Schema accepts that absence. An existing regression test demonstrates exactly this.
2. The proposed `PathRead` and `Absence` declarations have publicly callable constructors. The outer `PathNode` can still be reconstructed with inconsistent metadata.
3. The proposed `WritePlan` is a structural union. Nothing in its declaration prevents a caller from substituting a different plan on an executable write.
4. A checked-state phantom cannot justify removing runtime admission from non-stepping consumers. Several of those consumers read or persist the state without entering the step's `State` stage.
5. Row 296 removes storage construction from expression operators and introduces deep read-plan identity. Item 75 still describes the pre-296 ownership of both responsibilities.

These are design issues with concrete solutions. They do not require abandoning Row 293.

### Review scope and evidence

I reviewed the revised note and previous review in full, Decision 293, the relevant plan and review requirements, the seam map, relevant portions of the equality and pipeline designs, and the corresponding implementation paths.

I used an in-memory TypeScript 6.0.3 language-service probe with strict mode and `exactOptionalPropertyTypes: true`. I did not run `tsc`, change workspace files, run Vitest, or build bundles.

The shared working tree contains unrelated changes, including changes to the seam map and several readers. The design note itself has no committed difference between `791ef80ca` and the reviewed HEAD. Where the source has progressed since the note, I distinguish that from an outstanding design defect.

Runtime observations below are identified as existing regression tests, the note's recorded probes, or conclusions from source inspection. I could not independently rerun the Effect runtime probes because the sandbox denied access to the pinned Effect installation.

**Citation convention.** `DESIGN` means `docs/design/metakit-construction-DESIGN.md`. `EQUALITY` and `PIPELINE` mean the corresponding Row 296 and Row 297 design notes. `SEAMS` means `packages/metakit/docs/seams.md`. Source paths are relative to `packages/metakit/src/`. Test paths are relative to `packages/metakit/`.

---

# 1. Disposition of the first review

**Closed** means the revision resolves the original design objection. It does not mean the implementation or its tests already exist.

| ID | Disposition | Evidence and judgment |
|---|---|---|
| H1 — Forgeable checked state | **Partial** | DESIGN:22,42–81 correctly withdraws the absolute static guarantee. DESIGN:141,442–444 addresses `applyObserved`. However, DESIGN:135–139,165 still relies on runtime admission that some consumers do not perform. `Checked<unknown>` also accepts unchecked objects. |
| H2 — Legal states become unrepresentable | **Closed** | DESIGN:65–79,536–538. The distributive conditional and ECMAScript private member address nullish roots and ordinary property-name collisions. The stated scalar limitation is real and acceptable if the runtime boundary remains authoritative. |
| H3 — Shared admission caches | **Closed** | DESIGN:155–161,354. Separate owner-specific entries preserve the distinction demonstrated by P3. This matches `stepCheck.ts:189–201` and `loweredWrittenCheck.ts:215–224,236–260`. |
| H4 — Machine admission and throwing update | **Partial** | DESIGN:87–91,163–167 correctly keeps `update` total and preserves arm-local checks. The new rule admitting through owners shared by every arm has no precise definition and introduces additional machine invariants. |
| H5 — Missing doors and missing admission | **Partial** | DESIGN:83–85,121–142 substantially expands the inventory. Current `transitionAssemble.ts:83–87` and `interpreterLoad.ts:334` reject empty admission. Carried-only and projected definitions, recovery paths, and whole-state readers still need an explicit contract. |
| H6 — Storage versus guaranteed admission | **Partial** | DESIGN:192–209 correctly introduces `Undeclared`. DESIGN:242,300–318 incorrectly treats every declared form as guaranteed to fit. `test/abstract-policy-review-fixes.test.ts:225–252` disproves that proposition. |
| H7 — Coverage and stale write plans | **Partial** | DESIGN:213–223 introduces identity and impossibility and avoids spreading old derived fields. The current assembler also fixes the original spread at `transitionAssemble.ts:110–125`. The new executable write remains structurally replaceable. Several writers described here move elsewhere under Row 296. |
| H8 — Forgeable path and absence descriptors | **Open** | DESIGN:200–204,259–274. A private field stops a direct descriptor spread, but the proposed ambient classes expose public constructors. The outer path still independently carries its binder, root and set hooks. The storage maker remains selectable by a string. |
| H9 — Claim-specific refusal consequences | **Closed** | DESIGN:333–343 correctly separates reason, occurrence and consequence. The distinction agrees with `prove/migration.ts:243–246`, `prove/transition.ts:673–675` and `test/refusal-blame.test.ts:19–45`. The scheduling problem is separate, discussed below. |
| M1 — Ranking discarded information | **Closed** | DESIGN:338 and PIPELINE:81,100–103 establish provenance at execution time. This resolves the proposed reconstruction from `Refused`. The external projections still require explicit mapping. |
| M2 — Missing read-form consumers | **Partial** | DESIGN:249–288,381–394 incorporates the identified readers and changes `Node.key`. The proposed key and read representation remain shallow relative to EQUALITY:167. `Path.get` also needs an explicit refusal contract. |
| M3 — Tuple positions lost by `map` | **Closed** | DESIGN:322–331 retains the tuple and gives History an explicit group. This addresses the inference failure in `historyWire.ts:59–64`. |
| M4 — Tables insufficient to enforce execution | **Partial** | DESIGN:292–294 appropriately limits the tables and assigns execution to item 76. The proposed `WhyFields` projection still does not describe payload conversion or representation differences. The build order remains circular for provenance. |
| M5 — Codec contract | **Partial** | DESIGN:110–118 preserves encoded values and both service parameters, and retains History's codec. It does not settle how asynchronous or service-dependent admission relates to the synchronous whole-check contract, or how a decoded value retains the checked type through the actual Schema implementation. |
| M6 — Independent oracle prerequisite | **Closed** | DESIGN:294,366,405,466–468 explicitly puts item 78's independent laws and specification ahead of copy removal. This is the correct adoption of Row 294. |
| M7 — Estimate and migration scope | **Closed** | DESIGN:424,448–462 incorporates the earlier recount and separates the independent specification and generic pipeline. The arithmetic is consistent. The additional work identified below must be included when scheduling. |

**Total for the requested findings:** 7 Closed, 8 Partial, 1 Open.

The revision's statement that it accepted 17 findings and part of one accurately describes its stated intentions. It does not establish that every proposed remedy closes the corresponding defect.

### Previous Low findings

| ID | Disposition | Evidence |
|---|---|---|
| L1 — Stale descriptions | **Partial** | The revised descriptions correct the original historical errors. New source changes have since resolved P7, P9 and the completely empty admission cases. DESIGN:466,496 needs another refresh. |
| L2 — Census and migration coverage | **Partial** | DESIGN:424,430–446 preserves invalid-start tests and registers the census with the existing gate. The proposed checks still miss structurally reconstructed writes and paths, erased state types, and non-stepping consumers that trust checked values. |

---

# 2. Remaining High findings

## R2-H1. A declared absence is not a proof that the place accepts it

**Evidence:** DESIGN:203–209,242,300–318,374–376. `absenceShape.ts:136–173`, `abstract/fits.ts:184–193`, `prove/fits.ts:298–303`. `test/abstract-policy-review-fixes.test.ts:225–252`.

This is the most consequential remaining defect.

The revision correctly recognizes that `Unknown` and `Date` may both store a candidate null while disagreeing about its admission. However, it assumes that the alternative case, a declared absence, always establishes admission.

The existing suite contains the counterexample.

```ts
const SomeOnly = Schema.Option(Schema.Finite).check(
  Schema.makeFilter(opt => Option.isSome(opt), {
    title: 'mustBeSome',
  }),
)
```

A state containing `Option.some(1)` is valid. A transition writing logical `null` to that field produces an absence that violates the refinement.

The existing test requires both:

- The concrete step fails.
- `Abstract.checkTransition` does not prove `True`.

The same test file exercises `OptionFromNullOr` with a nullable input.

Yet the proposed table says:

| Declared form | Proposed verdict |
|---|---|
| `none` | `fits` |
| `null` | `fits` |
| `omitted` | `fits` |
| `undefined` | `fits` |

DESIGN:242 explicitly says that `fits` proves the write.

The Schema's shape can establish a representation. It cannot establish that every refinement accepts the represented value.

The current Abstract implementation demonstrates why both facts matter. After consulting `nullWrite`, it additionally calls `takesExactly` on the actual stored absence in `abstract/fits.ts:185–193`.

### Required change

Separate the finite storage decision from the evidence needed to prove admission.

The shared kernel should determine:

1. Which stored candidate a null produces, including preservation of an existing absence.
2. Whether the storage operation itself refuses.
3. Which Schema obligations remain on the resulting candidate.

The proof reader can establish fit only after discharging the applicable checks. Where a refinement or enclosing check cannot be represented, the result must remain undecided.

A guarantee established by a Schema-derived analysis may be cached. The four-form descriptor alone cannot manufacture it.

The independent oracle must cover at least:

- An `Option` restricted to `Some`.
- A nullable field whose refinement rejects null.
- An optional field whose enclosing struct requires its presence.
- A union admitting multiple absence representations with different restrictions.
- The existing `Unknown` and `Date` examples.
- The difference between writing a fresh absence and preserving an already-admitted absence.

**Severity: High.** Following the proposed `fits` interpretation could reintroduce a false proof already covered by the repository's tests.

---

## R2-H2. The revised path and absence types still admit direct construction

**Evidence:** DESIGN:192–209,255–286,435,444. `nodeTree.ts:29–72,265–268`, `nodeKey.ts:115–119`, `graph/resume.ts:148–149`.

The revision correctly observes that a private class member prevents a direct spread from preserving a nominal type.

Its proposed declaration nevertheless contains this shape:

```ts
export declare class PathRead {
  #made: true
  readonly segments: ReadonlyArray<string>
  // ...
}
```

There is no private constructor.

The same problem affects `Absence`.

### Counterexample A — Public construction

My strict language-service probe accepted both:

```ts
new PathRead()
new Absence()
```

These are ordinary typed calls. They require neither a cast nor a generic transformer.

A `declare class` describes a runtime value. If no constructor exists at runtime, the code compiles and fails when run. If the class is implemented with the ordinary implicit constructor, callers can construct an incomplete descriptor.

Either outcome contradicts the intended maker contract.

### Counterexample B — The binder and storage hooks are outside the protected unit

DESIGN:258 describes a read containing its binder. The actual `PathRead` declaration at lines 259–265 contains no binder.

The note instead retains `bound`, `set` and `root` on the structural outer `PathNode`.

Given an authentic path node, this remains structurally possible:

```ts
const changed: PathNode = {
  ...validPath,
  bound: anotherBinder,
}
```

The `read` object is genuine. Its interpretation has changed.

The same problem exists for `root` and the set hooks.

These fields affect real behavior:

- `nodeTree.ts:403–440` resolves bound reads against the environment.
- `nodeKey.ts:115–119` uses binder identity and binding depth.
- `graph/resume.ts:148–149` trusts the path's root Schema and anchoring.

The type of an outer structural getter also does not establish that it actually forwards to `read`. An object literal may implement the same property independently.

My reduced probe accepted a spread preserving `read` while replacing both `bound` and `segments`.

### Counterexample C — An authentic descriptor can still be reused incorrectly

Even after adding a private constructor, a caller can pair one authentic read with the unrelated outer metadata of another path unless the complete path is controlled.

That is the same class of defect as the original `Along` and `ast` separation.

### Required change

Make the complete executable path the controlled product.

It must bind:

- Segments and their read plan.
- Terminal Schema.
- Binder.
- Root and root anchoring.
- Applicable set hooks or their derived representation.
- The permitted storage source.

Keep a readable structural view if useful. Execution and rewriting should consume the controlled product.

Hide the value constructors or give the class actual private constructors. A public type can expose readable members without exposing a callable constructor.

The maker census is then a secondary control over internal construction, consistent with Decision 293 A.

**Severity: High.** The proposed type tests cannot establish the advertised guarantee against straightforward typed constructions.

---

## R2-H3. A required `WritePlan` does not establish that it belongs to its write

**Evidence:** DESIGN:213–223,237–243,434–435,444–446. `transitionShape.ts:32–37,114–132,220`, `transitionAssemble.ts:99–125`, `machineEachFold.ts:73–94`.

The new `WritePlan` union is an improvement over optional `holds` and `optionHold`. It makes the identity decision explicit.

However, every member of the union is structural:

```ts
type WritePlan =
  | { readonly _tag: 'Store' }
  | { readonly _tag: 'Hold'; readonly plan: HoldPlan }
  | { readonly _tag: 'Impossible'; readonly why: Unwritable }
```

The proposed executable write adds a required `plan` property. No binding mechanism between that plan, its target and its owning Schema is specified.

### Counterexample

My strict language-service probe accepted the reduced equivalent of:

```ts
const changed: TransitionWrite = {
  ...validWrite,
  plan: { _tag: 'Store' },
}
```

It also follows structurally that two authentic plans can be exchanged:

```ts
const changed = {
  ...optionWrite,
  plan: nullableWrite.plan,
}
```

Branding just the plan would still permit the second construction.

DESIGN:435 requires a negative test for a `TransitionWrite` containing a literal plan. The declaration in the note cannot deliver that test without another design decision.

### What has improved in current source

The original stale-plan reproduction is already addressed at HEAD. `transitionAssemble.ts:110–125` now explicitly reconstructs the write from `_tag`, `target`, `value` and freshly derived metadata.

That corrects the original instance.

It does not prevent another internal construction site from pairing the wrong plan and target, or a consumer from accepting reconstructed executable metadata.

### Required change

Distinguish two products:

- A public or inspectable `WriteEquation` containing no derived execution metadata.
- A controlled executable write constructed from that equation and its destination.

The controlled product should own target, variant selection, absence and conversion together. Its representation can remain inspectable, but an independently supplied plan must not be a valid way to construct executable input.

Every rebinding operation must return to the equation and reconstruct the product.

For `Impossible`, specify exactly whether it means:

- A target that is impossible in every variant, diagnosed at definition time.
- An operation that is unavailable in the selected runtime variant.
- A missing capability or unsupported destination.

Those cases have different failure timing and observable behavior.

**Severity: High.** The central Row 293 requirement for writes is still expressed as a builder convention.

---

## R2-H4. Some whole-state consumers would trust a forgeable phantom without performing admission

**Evidence:** DESIGN:19–22,69–81,123–142,159–167,349–364. `graph/reachable.ts:39–72`, `graph/resume.ts:123–159,192–221`, `historyBuild.ts:49–55,232–261`, `historyRecord.ts:68–87`, `journalOps.ts:136–143,206–230`, `temporalBfs.ts:100–120`.

I accept the revision's decision to retain the raw TEA state and narrow the guarantee of `Checked`.

That choice creates a necessary invariant:

> A consumer whose correctness requires admitted state must establish admission at runtime before it trusts that state.

The proposed door inventory does not consistently do this.

### Graph provides the clearest counterexample

`Graph.reachable` reads the supplied state through `Path.readAt` at `graph/reachable.ts:72`.

`Graph.resume`:

1. Consults policy with the supplied state at line 154.
2. Computes storage paths at line 158.
3. Computes reachability at line 159.
4. Projects state into bindings and the resume plan at lines 192–221.

Neither operation needs to execute a transition.

Changing the parameter to `Checked<S>` therefore does not give either reader the `State` stage described by DESIGN:165.

A generic modification of a previously checked state can pass the new signature and reach those operations.

### History and Journal

DESIGN:135 says History's own start checks go. DESIGN:360 separately says History consumes `check`.

Those statements need to be reconciled into an explicit runtime call.

`History.generated` currently validates the start before processing commands. A zero-command history is particularly important because it can complete without ever stepping.

`History.recording` stores its supplied start in the accumulator at `historyRecord.ts:86–87`.

`Journal.open` currently validates a start specifically, and `Journal.readHead` can obtain a stored head through a cast at `journalOps.ts:136–143`.

The successor design must identify which of these are:

- Admission boundaries.
- Already-admitted internal values.
- Decoded external values requiring admission.
- Projections that intentionally have their own Schema.

Removing `JournalInvalidStartError` without documenting the replacement failure channel is also an observable API change.

### The phantom has additional limits

The in-memory probe confirmed:

```ts
const unchecked: Checked<unknown> = { n: 0.5 }
```

This compiles. The conditional type resolves to `unknown` at that instantiation.

The same problem occurs through `any` and other sufficiently broad state types. This is especially relevant around loaded definitions and erased Schema accessors.

A subtype relationship between two definitions with different refinements also does not establish admission by the receiving definition.

### A related correction to the opaque-handle argument

DESIGN:56–58 says a forged opaque handle can only cause a throw.

An implementation with a private runtime payload can check the private brand before accessing it, or look up the handle in a private `WeakMap`. A forged value can produce a structured refusal.

The handle therefore does have a runtime authenticity advantage, even though its static type survives generic transformations.

I still consider the raw-state design reasonable because of its composability and identity advantages, provided that its runtime checks are complete.

### Required change

Add a column to the door inventory specifying the actual admission operation and its failure channel.

For every consumer, choose one:

1. It calls `check` and uses the returned admitted copy.
2. It enters an execution stage that performs the same operation before trusting the state.
3. It consumes an internal capability whose runtime authenticity can be established.
4. It expressly accepts partial or untrusted state and makes only the corresponding weaker claim.

The tests must include forged checked states passed to Graph, zero-command histories, Journal recovery and Temporal starts.

**Severity: High.** The revision's narrowed static guarantee is defensible only with complete runtime enforcement.

---

## R2-H5. Path identity and expression construction conflict with Row 296

**Evidence:** DESIGN:223,238–243,259–288,370–394,469. EQUALITY:53–59,137,167–175. `nodeKey.ts:115–119`, `nodeTree.ts:60–72`, `writeHoldsCodec.ts:110–126`.

Row 296 is ordered before item 75. It materially changes the design that item 75 will encounter.

Two explicit conflicts remain.

### A. Shallow read-form identity is insufficient

DESIGN:288 changes `Node.key` to include read forms that are not all storage.

EQUALITY:167 already identifies a stronger requirement. Two paths can have identical segments and identical shallow forms while their deep read plans differ.

For example, a whole-record path can end at either of these declared storage shapes:

- A record whose nested field is an `Option<number>`.
- A record whose nested field is an ordinary record or a nullable scalar.

Reading the containing record now converts storage recursively. The terminal shallow form alone cannot distinguish all of those conversions.

If `Node.key` treats those reads as one term, a prover or optimizer can infer reflexivity for expressions that do not read alike.

The seam map already identifies this family of risks at SEAMS:111,193.

### B. Item 75 gives storage responsibility back to expression constructors

DESIGN:223 and 370 say `Rec.make`, `Rec.with` and `Arr.with` read the executable write plan.

EQUALITY:53 explicitly removes storage construction from expression operators, including record construction, array operations, patch folds and partial evaluation.

Under the decided design:

- Expression construction produces logical values.
- The destination's write plan converts those values into their declared storage representation.

For a logical record containing an optional number, `Rec.make` should produce a number or null in that position. It should not decide that a destination requires an Effect `Option`, a plain Option, an omitted key or an undefined field.

Reintroducing those destination decisions in expression construction would recreate the congruence problem Row 296 is designed to remove.

### Required change

Write item 75 against the post-296 architecture.

- `PathRead` must carry or reference the deep logical read plan.
- Term identity must use the same read-plan fingerprint as `readsAlike`, including the appropriate binder and root interpretation.
- Storage transforms belong to destination writes and explicit storage boundaries.
- Remove obsolete expression-level hold responsibilities from the item 75 writer inventory.
- Retain the compatibility law for equivalent serialized forms and require a version change wherever the new identity affects stored answers.

Coordinate the recapture according to the actual implementation order. The fact that Row 296 is scheduled first makes simultaneous recapture an optimization that requires explicit coordination.

**Severity: High.** Implementing the current item 75 inventory literally after Row 296 would leave two incompatible answers to the ownership of storage conversion.

---

# 3. Medium findings

## R2-M1. A non-empty owner list is not necessarily root admission

**Evidence:** DESIGN:85–91,221–222,355. `transitionRecorded.ts:26–35`, `transitionAssemble.ts:44–63,83–87,99–114`, `interpreterLoad.ts:220–244,334`, `bundleLoadable.ts:68–83,131–133`.

At HEAD, the assembler rejects a missing state Schema only when the carried owner list is also empty.

That permits, structurally, a definition containing:

- No root Schema.
- One carried owner at `['child']`.
- No owner for the rest of the root state.

The child check can establish that `state.child` is valid. It cannot establish that the entire state is valid.

The loaded representation has a similar distinction between a non-empty list of checks and a check of the root.

The revised note calls for a root admission capability, which is the correct direction. Its type and construction are not specified sufficiently to prevent the weaker interpretation already present in the source.

### Required change

Represent root admission separately from additional obligations.

A root check of an explicitly projected state is legitimate. A check of one nested child is not a root check.

For a trusted loaded definition, have its maker establish the root admission invariant. An unchecked structural list must not be the proof.

Also address the projected transition in `graph/resume.ts:239–246`, which rebuilds a transition using a projected state Schema while preserving the original generic `State` through a cast. That representation needs a deliberate projected-state contract before checked results can claim the original full state.

---

## R2-M2. Machine admission introduces an undefined intersection of shared owners

**Evidence:** DESIGN:87–91,349,353. `machineMake.ts:947–962`, `machineRun.ts:83–100,162–175`, `machineEachFold.ts:671–718`.

The first review recommended that machine admission check the machine's root Schema. The revision adds owners shared by every arm.

This can be sound if those owners are deliberately machine invariants. It is currently underspecified.

Consider a machine whose only arm is restricted to even values of `a`. The root permits any integer.

Under a literal interpretation of “every arm shares,” that sole arm's owner is shared by every arm. The machine now rejects an odd start previously admitted by its root.

Adding one unrelated arm may remove the restriction from machine admission.

The issue extends to:

- Empty machines.
- Client-visible subsets of arms.
- Two owners at the same place with different refinements.
- Equivalent Schemas with different identities.
- A child selected by a row key at dispatch time.

### Required change

Prefer root-only machine admission.

If additional machine invariants are intended, construct them explicitly as machine obligations and require their preservation by every arm. Do not infer them from accidental overlap between arm metadata.

The agreement harness must distinguish successful machine admission from an individual arm's right to decline the state.

---

## R2-M3. The absence descriptor is not an immutable, page-compatible representation yet

**Evidence:** DESIGN:193–204,229–231,292,309–318. `loweredHold.ts:23–30,65,161–187,206–218`, `absenceWrite.ts:80–94`, `writeHoldsCodec.ts:110–126`.

The proposed descriptor contains:

```ts
readonly forms: ReadonlySet<AbsenceForm>
```

The current lowered representation carries a plain array of form names. A `ReadonlySet` introduces a distinct runtime representation and cannot be directly serialized by the existing JSON approach.

`ReadonlySet` is also a TypeScript read-only view. It does not guarantee immutable contents.

There are two additional problems.

### Effect-free leaf

DESIGN:193 describes an import-free leaf. DESIGN:315 proposes:

```ts
shownAs: (absence: Absence) => Option<AbsenceForm>
```

A function returning an actual Effect `Option` needs a runtime constructor somewhere. Type-only imports do not construct its result.

An implementation can keep the Effect dependency out of the page, but the note needs to say how.

### Storage preservation

`absenceWrite.ts:86–94` preserves a previous absence, including an Option whose held value reads as null.

The lowered direct Option branch separately preserves or reconstructs Options at `loweredHold.ts:206–218`.

The new `Held` classification and `"keep"` action must specify how those cases are recognized across both representations. Deleting only `absenceHeld` does not cover all such decisions.

### Required change

Use a compact immutable representation that can be derived from or printed into the existing wire representation. A small mask or immutable fixed record would suffice.

Keep the page's decision kernel free of runtime Effect imports. Project its result to Effect `Option` in the reference or witness adapter.

Include direct Option branches, `Some(null)` where admitted, missing keys and fresh writes in the independent hold-law matrix.

This is a design-level bundle risk. No bundle regression was measured in this review.

---

## R2-M4. Refusal provenance has a circular implementation dependency

**Evidence:** DESIGN:338–343,405–417,458,466–471. PIPELINE:45,81,100–103,332,345–349,482. `hostBatch.ts:336–343`, `transitionStep.ts:230–260,431–434,460–470`.

The conceptual separation between reason, occurrence and consequence is now correct.

The implementation sequence is not.

Item 75 says the occurrence and claim functions are built with item 76's pipeline.

Item 76 says its representative probe and first implementation follow item 75's tables and checked-state work. Its pre-gate implementation remains conditional on evidence from that probe.

The result is a dependency cycle if item 75 must close refusal consequences before item 76 is admitted.

There is a concrete representation issue behind the scheduling question. The current step distinguishes failure positions that the public refusal loses:

- An evaluated write value.
- An evaluated emit.
- A hold.
- A mutation.
- A nested evaluation.
- A final owner check.

`hostBatch.ts:339–343` currently maps `Invalid` to `Written`, including cases in which the reference encountered the problem earlier.

### Required change

Define an internal completion carrying provenance independently of the future generic driver.

The existing reference step can produce that completion first. The future driver can use the same completion type and claim functions.

Then state the projections explicitly:

| Projection | Required contract |
|---|---|
| Reference public `Refused` | Which details are retained and discarded |
| Lowered refusal | Plain representation and nested cause behavior |
| Host agreement | How stage, origin and place are compared |
| History wire | Which occurrence details are serializable |
| Abstract replay | Which provenance establishes the claim's counterexample |
| Temporal diagnosis | Which refusals constitute defects |

If the pipeline probe fails, item 75 must still have an implementable and independently testable refusal design.

---

## R2-M5. `WhyFields` needs payload mappings, not only tag-set projections

**Evidence:** DESIGN:337,409–415. `transitionStep.ts:35–67`, `loweredBase.ts:45–65,80–115`, `historyWire.ts:74–103,254–279`.

The proposed projection is described primarily as:

```ts
Exclude<keyof WhyFields, Unrecordable>
```

That identifies which reasons exist. It does not establish their payload contracts.

For example:

| Representation | `Evaluation` payload |
|---|---|
| Reference | The reference `Refusal` |
| Lowered | A different plain-runtime `Refusal` class, potentially with a nested cause |
| History wire | `reason` and `at`, without the entire runtime refusal |

Likewise, History converts origins and truncates places at redacted ancestors. Those operations have semantic meaning.

The existing History assertions already check tag coverage and stage coverage. They do not make the payload transformations a consequence of one definition.

### Required change

Parameterize the shared reason description over representation-specific payloads or define an exhaustive conversion table with typed projections.

Keep the reference runtime implementation and its Effect constructors out of the lowered import graph.

Tests must cover payload transformations, optional fields, nested provenance, redaction and unrecordable reasons. Adding a new field to an existing reason must be detectable where that field matters.

---

## R2-M6. `Path.get` needs an explicit refusal and logical-read contract

**Evidence:** DESIGN:249–251,286,385. `path.ts:266–316`, `heldRead.ts:15–50`, `ops/eval.ts`, EQUALITY:59,167.

The revision proposes reading `Path.get` through `heldAt` to align it with evaluation.

Currently `Path.get` returns `Option<A>`. The shared read machinery can also encounter an unsupported or unreadable value.

The original discrepancy involved an Effect Option at a `Schema.Unknown` place. The revision recognizes the discrepancy without specifying which result `Path.get` should return after the change.

There are three distinct outcomes:

1. The path is absent.
2. The path is present and reads a logical value.
3. The read is refused.

An `Option<A>` alone cannot distinguish absence from refusal.

Row 296 further changes the type of whole-record reads recursively. Passing `heldAt` through the existing return type does not establish compatibility with that deeper transformation.

### Required change

Specify the public result contract for `Path.get`, including behavior outside the admitted domain.

A refusal-aware result would preserve the necessary distinction. If the project retains an absence-only convenience function, define its admitted input domain and the behavior outside it explicitly.

The type and runtime agreement tests should include nested Options, sets, missing keys, plain Option-shaped records and the original `Schema.Unknown` counterexample.

---

## R2-M7. The signature and maker census is weaker than the guarantees it claims

**Evidence:** DESIGN:430–446. `transitionShape.ts:114–132`, `nodeTree.ts:65–72`, `compileHeld.ts:29–38`.

The new census is a substantial improvement over searching return types for `Checked`.

However, its proposed patterns still miss relevant classes:

- A state accessor erased to `unknown`.
- A generic helper returning an object that contains a checked state.
- A transformer returning an intersection containing a checked type variable.
- A spread of an executable write replacing an authentic plan.
- A spread of a path node replacing binder or root.
- An actual public constructor for a supposedly maker-only descriptor.
- A storage-only maker selected with an approved string for the wrong path.

The storage-source census is especially weak as a correctness mechanism. Counting calls by category does not establish that the `"term"` category is appropriate for a given call. One valid use can be replaced with an invalid one without changing the count.

### Required change

Use construction to prevent the direct cases first.

For example, the internal operation that constructs a storage read for a known logical term should receive that term or its typed source. The general-purpose constructor should not accept a caller-selected justification as its proof.

Retain a census for internal escape points that cannot be captured by the types, and add fixtures that demonstrate the census actually finds each prohibited shape.

---

## R2-M8. `checkedSchema` needs a defined contract for effectful checks

**Evidence:** DESIGN:95–118,484. `machineStart.ts:38–69`, `transitionStep.ts:55–62`, `historyRunner.ts:291–292,455–492`.

The proposed signature correctly preserves all four relevant codec parameters:

```ts
Schema.Codec<
  Checked<StateOf<X>>,
  EncodedOf<X>,
  DecodeServicesOf<X>,
  EncodeServicesOf<X>
>
```

That solves an important part of the original objection.

There remains a distinction between:

- Successfully decoding a value using an Effectful Schema.
- Establishing that the synchronous step can admit it.

A Schema may have a successful decoding operation while its whole check cannot finish synchronously. The step can report `Unavailable`.

The note proposes decode followed by `check`, so its intended behavior is plausible. It should explicitly say what a codec with such an admission check promises and how its structured Schema error preserves the refusal.

The planned tests currently name `NumberFromString` and round trips. Those do not exercise service-dependent or asynchronous checks.

### Required change

Specify and test:

- Separate decoding and encoding service requirements.
- A transformed Schema.
- A service-dependent decode.
- Admission returning `Unavailable`.
- A missing or excess field with strict decoding.
- A structured refusal retaining the correct issue path.
- A machine without a retained codec type.
- History's codec retaining its own wire semantics when followed by admission.

I would keep `checkedSchema` in the design, subject to these requirements.

---

# 4. Low findings

## R2-L1. The defect list has fallen behind the current source

**Evidence:** DESIGN:185–188,341,466,496,549–558.

The following changes are already visible at the reviewed HEAD:

| Recorded defect | Current source |
|---|---|
| P7 — stale rebinding through spread | `transitionAssemble.ts:110–125` reconstructs the equation and derived fields explicitly. |
| P9 — accessor start classified as `Invalid(Selection)` | `writtenStage.ts:65–101,157–159` distinguishes start failures from written-state failures. |
| P5 — an entirely empty assembly | `transitionAssemble.ts:83–87` rejects the absence of both a state Schema and carried owners. |
| P5 — completely empty loaded admission | `interpreterLoad.ts:247–250,334` returns `MissingAdmission`. `bundleLoadable.ts:74–83` also rejects an empty list. |

These changes should be recorded as implementation progress since the original probes.

Retain P5, P7 and P9 as regression evidence. Do not send an implementer to file or independently repair the same instances again.

The stronger root-admission question remains open.

---

## R2-L2. The proposed stage metadata still duplicates membership

**Evidence:** DESIGN:324–331. `writeStepOrder.ts:19–56`, `historyWire.ts:59–64`.

Preserving `StepOrder` is correct.

However:

```ts
const BeforeState =
  ['Input', 'Supplied'] as const satisfies ReadonlyArray<CheckingStage>
```

only proves that the listed elements are checking stages.

It does not establish that the list contains every checking stage before `State`, or that no stage after `State` appears in it.

An independent stage-order test can hold that relationship. Alternatively, derive the group from one tuple-preserving stage declaration.

This is an appropriate finite-map responsibility for item 75.

---

## R2-L3. The scalar example makes a claim its example does not establish

**Evidence:** DESIGN:79.

The sentence says that literal `5` passes a refined `Int` root statically and is refused at runtime.

A plain integer Schema accepts 5. A refinement rejecting 5 must be supplied for the example to demonstrate a refusal.

Use a non-integer for `Schema.Int` or name the additional refinement explicitly.

The associated statement that a scalar's whole check is one comparison is also too broad for arbitrary refinements.

---

# 5. Seams verification

The seam map requires actual kernel consumption, named refusal, a tracked independent implementation, or an explanation that a reader never encounters the concept. SEAMS:5–14,181–195.

The revised note follows this structure more closely than the first draft. Several of its proposed after-cells still describe a goal without establishing its implementation boundary.

## 5.1 Admission of a start

| Reader | Source evidence | Review |
|---|---|---|
| Reference step | `transitionStep.ts:214–223,269–280`, `writtenStage.ts:65–109` | Correct kernel to extract for `check`. Preserve refusal precedence and the admitted copy. |
| Reference marks | `stepCheck.ts:189–201` | Separate per-Schema entries are appropriate. |
| Compiled step | `loweredWrittenCheck.ts:215–224,236–260`, `compileHeld.ts:18–38` | Correctly separated. Preserve untrusted-index exclusion and representation differences. |
| Loaded bundle | `interpreterLoad.ts:220–244,334`, `bundleLoadable.ts:68–83,131–133` | Require root admission, not merely a non-empty list. |
| Machine dispatch | `machineRun.ts:83–100` | Selected-arm checks remain necessary. |
| Machine update | `machineRun.ts:162–175` | Retaining total behavior is correct. A refused update returns the supplied state unchanged. |
| Machine starts | `machineMake.ts:947–962`, `machineStart.ts:38–96` | Replace with the common admission operation. Define shared-owner semantics first. |
| History | `historyBuild.ts:49–55,232–261`, `historyRecord.ts:68–87` | Explicit runtime admission required, including zero-command histories. |
| History runner | `historyRunner.ts:455–492` | Preserve its codec, then check the decoded representation before returning it as admitted. |
| Journal | `journalOps.ts:136–143,206–230,385–426` | The note covers `open` incompletely and misses recovery and replay admission boundaries. |
| Temporal | `temporalBfs.ts:100–123` | Explicit starts and generated starts must have a defined route to admission. |
| Graph | `graph/reachable.ts:39–72`, `graph/resume.ts:123–159,239–246` | Parameter changes alone are insufficient. Projected state needs a separate contract. |
| `can` and affordances | SEAMS:59 | Correctly retained as partial-environment readers. |
| Abstract and Z3 | SEAMS:63–75 | `covers ⇒ check` needs to be qualified by which Schema and which additional owners are being checked. |

**Conclusion:** Adding admission as its own seam-map row is warranted. The proposed row is incomplete until the non-stepping consumers and projected definitions are covered.

## 5.2 Absence and storage

| Reader | Source evidence | Review |
|---|---|---|
| Shape analysis | `absenceShape.ts:136–173` | Correct source of forms and undeclared fallback. Does not establish refinement acceptance. |
| Reference hold | `absenceWrite.ts:80–94,124–159` | Good candidate for interpreting common storage decisions. Preserve existing held absences. |
| Lowered hold | `loweredHold.ts:23–30,161–187,206–218` | The mirror can move onto the kernel. Direct Option handling also needs coverage. |
| Abstract | `abstract/fits.ts:184–193` | Must retain the Schema check after determining the stored representation. |
| Z3 | `prove/fits.ts:298–303,347–364` | Must distinguish a storage decision from proof of all remaining obligations. |
| SQL | `sqlStatements.ts:1411–1425` | An undeclared deferred null requires a representable database check. Unsupported checks must decline by name. |
| Bundle and artifact | `bundleLoadable.ts:100–106`, `writeHoldsCodec.ts:110–126` | Retain derivation against receiver-owned information. Define the trusted producer separately from untrusted hydration. |
| Expression constructors | EQUALITY:53 | Remove destination storage decisions from expression construction. |
| History | SEAMS:22 | Retaining the stored-value codec is correct. |

**Conclusion:** The shared storage decision is worthwhile. The proof verdict cannot be inferred from the proposed descriptor alone.

## 5.3 Read forms and identity

| Reader | Source evidence | Review |
|---|---|---|
| Path construction | `nodeTree.ts:40–72,265–268` | Bind the entire path product. Hiding `Node.Path` alone is insufficient. |
| Path evaluation | `heldRead.ts:15–50`, `path.ts:266–316` | Reuse the logical read plan and define refusal behavior. |
| Rewrites | `nodeTree.ts:76–94`, `nodePaths.ts:109–155` | Rebuild through typed operations carrying the complete read plan. |
| Term identity | `nodeKey.ts:115–119`, EQUALITY:167 | Include the deep plan fingerprint. |
| Graph | `graph/reachable.ts:72`, `graph/resume.ts:148–159` | Separate stored phase reads and logical reads explicitly. Root identity must remain protected. |
| Abstract and prover | SEAMS:111,193 | The identified reflexivity and bare-path candidates require targeted migration and mutation tests. |
| Artifact claims | `artifactClaims.ts:253–285`, EQUALITY:167 | Preserve equivalent forms where allowed and verify the plan fingerprint where required. |
| History replay | `historyReplay.ts:247–254` | The reader must be classified separately from the History codec, which may genuinely never build paths. |
| Downstream Entity | `packages/entity/src/writeTransition.ts:72,129–132` | A published controlled maker is needed. Its ownership and import entry must be specified. |

**Conclusion:** The current after-cells describe shallow form propagation. Row 296 requires deep logical-read agreement.

## 5.4 Step stages

The note correctly recognizes that order and execution are different concepts.

`StepOrder`, `WriteOrder` and `CheckingStages` are already shared at `writeStepOrder.ts:19–56`.

The references to independent implementations at SEAMS:23,50–61,195 remain important. The most consequential are the each-row patch, lowered execution, loaded execution, Abstract and Z3.

Item 75 should own finite metadata. Item 76 should own the execution algorithm.

The current arrangement needs an explicitly named interim owner for provenance, because item 76 remains conditional.

## 5.5 Refusal

| Reader | Required common answer |
|---|---|
| Reference | Reason definition and occurrence captured at execution. |
| Lowered | Representation-specific payload projection, independent of Effect runtime imports. |
| Loaded and host | Explicit projection of occurrence to the host agreement protocol. |
| History | Wire payload conversion, redaction, rejected-stage classification and exclusions. |
| Abstract | The checked candidate and relevant Schema obligations, including nested provenance. |
| Z3 transition | Transition preservation claim with its domain obligations. |
| Z3 migration | Migration success claim with its distinct refusal consequences. |
| Temporal | Defect classification sharing the appropriate claim semantics. |
| SQL | Explicitly tracked separate ordering until the pipeline work covers it. |
| Residualize and judge | Preserve existing operand-refusal semantics through their existing kernel. |
| Machine update | Total fallback on every refusal. |

The revision's conceptual account is correct. Its proposed reason-tag projection does not yet implement all of these payload and occurrence relationships.

---

# 6. Type-system and inference review

## 6.1 Results of independent probes

The in-memory language-service probe used TypeScript 6.0.3, strict checking, ES2022 and `exactOptionalPropertyTypes: true`.

It exercised reduced versions of the proposed declarations. These results are evidence about those declarations, not an end-to-end compilation of an unimplemented API.

| Construction | Result |
|---|---|
| Direct spread of a checked object into its checked type | Rejected, TS2322 |
| `new PathRead()` with the proposed ambient class shape | **Accepted** |
| `new Absence()` with the proposed ambient class shape | **Accepted** |
| Path node spread replacing binder and segments while retaining genuine `read` | **Accepted** |
| Executable write spread replacing the plan with a literal `Store` | **Accepted** |
| Object literal assigned to `Checked<unknown>` | **Accepted** |
| Checked object assigned to a mutable structural view | **Accepted** |
| Explicit `undefined` assigned to an optional field declared without `\| undefined` | Rejected, TS2375 |

The last result confirms the exact-optional setting was effective.

In the current `nodeTree.ts:69–72`, several optional properties explicitly include `undefined`. Such declarations will continue to accept explicit `undefined` even under exact-optional checking. The redesigned constructors must deliberately decide which representation each field permits.

## 6.2 Inference requirements for the implementation

The existing proposed `NoInfer` direction is appropriate.

The implementation's composition tests should additionally establish:

- A union of definitions with compatible states.
- A union of definitions with incompatible states.
- An invariant accessor preventing the state argument from widening the definition.
- `Checked<unknown>` and all actual public paths that can erase a state to `unknown`.
- Checked states containing readonly arrays, tuples, optional fields and discriminated unions.
- A checked object nested inside an Effect Schema Model.
- A definition carrying a transformed codec and distinct service requirements.
- A projected state that cannot emerge as an admitted full state.
- A legitimate Effect Option state entering the in-process compiled reader.
- A plain compiled representation crossing to the reference reader.
- A checked state containing a field whose name collides with ordinary public members.
- A read descriptor and executable write reconstructed through an outer spread.

The state-mark probe in the note is useful, but it does not replace actual item 69 composition tests through the finished public entry points.

## 6.3 Correct-by-construction assessment

| Guarantee | Appropriate enforcement |
|---|---|
| A literal object does not accidentally enter a checked door | Phantom marker and negative type tests |
| A state satisfies the receiving definition's Schema | Runtime admission and owner-specific facts |
| A write's plan belongs to its destination | Controlled executable write construction |
| A read's binder, root and conversion belong together | Controlled complete path construction |
| An absence derives from a Schema | Controlled descriptor maker or validated decoding |
| A proof establishes Schema admission | Evidence for the actual stored candidate and remaining checks |
| A refusal is classified in the right context | Typed occurrence and claim-specific functions |
| All readers follow execution order | Shared driver, or explicitly tracked independent implementations with oracle tests |

This division respects TypeScript's actual capabilities and the project's preference for eliminating invalid construction paths before adding checks.

---

# 7. Effect, tree-shaking and performance

## Effect integration

The raw checked-state phantom has a meaningful advantage. It does not add an enumerable field or runtime wrapper to the state, and therefore does not independently change Effect equality, hashing or encoding.

Keep that property.

Do not use Effect equality or hashing as admission evidence. The runtime check cache should continue to rely on the identity of stable values and the exact admission contract.

The proposed codec should compose with Effect's existing service parameters and issue representation. The reference refusal representation should remain distinct from the plain runtime representation.

## Tree-shaking

The note proposes several leaves that are intended to be Effect-free. Before implementation, assign import boundaries to these responsibilities:

| Module responsibility | Permitted runtime dependencies |
|---|---|
| Absence decision | Plain data and small pure functions |
| Stage order and membership | Plain constants |
| Refusal shape | Type-only references or plain representation-neutral data |
| Admission cache machinery | Existing weak collections and established stable-value checks |
| Reference Schema admission | Effect Schema and reference whole-check code |
| Witness presentation | Reference-specific Option construction |
| Lowered storage interpretation | Plain runtime helpers, preserving keyed/unkeyed separation |

In particular, avoid making `checkedSchema`, Effect `Option` construction or reference refusal classes reachable from the compiled execution leaf through a shared module.

The current separation of `Plan` and `UnkeyedPlan` should remain. DESIGN:223 recognizes that requirement correctly.

## Performance

A runtime check at every trusting boundary does not require a full traversal at every call.

The current per-owner weak marks provide the appropriate optimization where their prerequisites hold. The implementation should establish:

- No-op identity remains unchanged.
- Untrusted keyed indexes do not enter admission caches.
- A mutable descendant cannot be hidden by considering only the outer object frozen.
- Schema-derived plans are built once.
- Whole-record reads do not reconstruct deep plans per evaluation.
- Emitted code does not acquire an unnecessary Effect runtime dependency.
- Provenance allocation does not impose unnecessary work on ordinary successful steps.

PIPELINE:332 already identifies an important limitation of the existing performance gates. A uniform slowdown can pass a test focused on growth with collection size.

An absolute comparison on representative steps should accompany the existing scaling budgets for this work.

---

# 8. Alignment with Rows 293, 296 and 297

| Decision | Assessment |
|---|---|
| **293 A — Types that eliminate bad constructions** | **Incomplete.** Checked states now have a deliberately weaker static guarantee. The executable write and complete path products remain structurally replaceable. |
| **293 B — Concepts as shared data** | **Direction adopted.** The finite storage decision belongs in a table. Schema admission evidence and execution precedence require richer inputs. |
| **293 C/D — One pipeline and specialization** | **Compatible in direction.** Item 75 needs a provenance implementation independent of the conditional generic driver. |
| **293 E/F — Rules gate** | **Compatible.** Register the additional checks in the existing gate after making direct invalid construction impossible. |
| **296 — Equality as a congruence** | **Conflict requiring revision.** Path identity needs deep plans. Expression constructors must produce logical values without rebuilding destination storage. |
| **297 — Step pipeline** | **Partial alignment.** The proposed occurrence information matches its provenance direction. The dependency order must allow item 75 to complete when the representative driver probe has not earned adoption. |

Decision 293 A explicitly says a checked state is branded so no other function makes one.

The revised note explicitly withdraws that guarantee.

The withdrawal is justified for the raw-state design, but the decision record must acknowledge the changed guarantee. Otherwise the design and the decision register will continue to prescribe different acceptance criteria.

I recommend recording the following narrower promise:

> Ordinary construction of an unchecked object is rejected at a checked-state argument. Every reader that depends on admission validates the state against its own contract or consumes runtime evidence of that admission. Generic TypeScript operations can preserve the static indication of admission without preserving its runtime validity.

This is precise enough to test and honest about the limitation.

---

# 9. Required before code starts

The following are design prerequisites for the item 75 implementation. Existing independent soundness repairs and specification work can proceed.

## 1. Correct the absence proof contract

Remove the unconditional implication from a declared form to a guaranteed fit.

Specify the storage candidate, residual Schema obligations and proof-reader behavior. Include the existing `SomeOnly` regression tests in the design's evidence and mutation plan.

## 2. Specify genuinely controlled path and write construction

Provide concrete TypeScript declarations establishing that:

- `new PathRead()` and `new Absence()` fail.
- A complete path cannot be reconstructed with a different binder, root or storage interpretation.
- A write cannot be reconstructed with a literal or exchanged plan.
- Rebinding always discards old derived metadata.
- Storage-only construction has an appropriate typed source.

Require negative tests for the outer products as well as the inner descriptors.

## 3. Complete the runtime admission inventory

For every whole-state consumer, name:

- Its admission contract.
- The exact operation establishing admission.
- Which copy or projection it consumes.
- Its failure channel.
- Whether an already-admitted value can be reused.

Include Graph, History without commands, Journal recovery, Temporal, projected definitions and loaded definitions.

## 4. Resolve root and machine admission

Require an actual root capability for every executable definition.

Choose root-only machine admission or explicitly declared machine invariants. Keep arm-local obligations at dispatch and preserve total `Machine.update`.

## 5. Rewrite the path and writer inventory against Row 296

Use deep read-plan identity. Remove expression-level destination storage responsibilities that Row 296 deletes.

Name the shared plan fingerprint and the checks ensuring agreement between term identity, optimization, proof and artifact claims.

## 6. Remove the provenance dependency cycle

Specify item 75's internal completion and projection contracts independently of item 76's representative probe.

Make the eventual generic driver consume that same contract.

## 7. Finish the Effect and emitted-runtime contracts

Resolve the immutable absence representation, Effect-free decision leaf, refusal payload mappings, codec service behavior and `Path.get` refusal channel.

## 8. Update the seam table and decision record

Add the admission row with every existing column accounted for. Include projected states and the downstream readers. Mark remaining independent implementations honestly.

Record the weaker checked-state guarantee in Decision 293 or in an explicitly linked amendment.

## 9. Retain the independent verification order

Keep the repository's recorded sequence:

1. Row 296 and its independent confirmation.
2. Item 78's independent specification and relevant laws.
3. Item 75's revised construction and tables.
4. Item 76's representative probe and conditional implementation.

No copy should be removed before the independent oracle covers the behavior for which that copy currently provides independent evidence.

---

# 10. Final judgment

**Verdict: Rework.**

The revision has resolved several important first-round objections, particularly cache separation, total machine updates, refusal occurrence, tuple preservation and independent verification.

The remaining blockers are substantive:

- The absence table can justify an incorrect proof.
- The proposed path and write types do not enforce their advertised construction boundaries.
- Whole-state readers can trust values whose static mark does not establish runtime admission.
- The design still assigns responsibilities that Row 296 has already moved.

I would retain the revised overall architecture and require a focused third revision addressing those boundaries. The next confirming review should be able to judge concrete controlled-product declarations, a completed admission inventory, and storage and provenance contracts that agree with Rows 296 and 297.

**No workspace files were modified.**