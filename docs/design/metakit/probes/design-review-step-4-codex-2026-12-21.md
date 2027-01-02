# Verdict — Rework

**Round 4 does not cleanly close all seven Round 3 findings.** The architecture is substantially improved, but Item 76 and Decision 297 still describe a different executable contract from Item 75 Round 4. The disagreement reaches the execution semantics, proof obligations, and mandatory acceptance tests.

**Gate 0 remains closed.** I would retain the phased plan and driver architecture and require a focused contract reconciliation before another confirming review.

## 1. Round 3 disposition

| Finding | Round 4 assessment |
|---|---|
| R3-H1 — Root admission and obligation carrier | **Substantially closed.** Root eligibility is correct. Intermediate carrier terminology needs correction. |
| R3-H2 — Sealed writes, impossibility timing, absence | **Open — High.** Absence is corrected, but the executable write algebra contradicts Item 75. |
| R3-H3 — Mutation change and stored equality | **Partially closed — High.** The four decisions are explicit, but the compiled identity equivalence has a counterexample. |
| R3-M1 — Construction boundaries and completion ownership | **Partially closed — Medium.** Slot ownership improves. Runtime construction and authoritative occurrence/completion contracts remain unresolved. |
| R3-M2 — Phase-indexed denotation and early exit | **Closed at design level**, subject to the corrected mutation premise. |
| R3-M3 — Differential corpus, statistics and ordering | **Substantially closed.** The acceptance protocol is clear, but its corpus contains impossible fixtures. |
| R3-L1 — Companion records | **Partially closed — Low.** Wave 1 status is corrected. Workstream and seam-map corrections remain outstanding. |

## 2. Remaining findings

### R4-H1 — Two incompatible executable write algebras

**Severity** High  
**Structural class** Competing representations of one kernel concept, Rule 47 and Row 298.

Item 75 §4.4 is explicit. Item 76 still implements the contract from an earlier revision.

| Contract | Item 75 Round 4 | Item 76 Round 4 |
|---|---|---|
| Executable write | `BoundWrite` | `CompiledWrite` |
| Scheduling wrapper | `BoundWriteStep` | `ScheduledWrite` |
| Equation access | `write.equation.value` | `w.write.value` |
| Executable impossibility | `UnwritableVariant` only | `UnwritableVariant` and `UnsupportedDestination` |
| Impossibility timing | Every executable `Impossible` refuses at `Variant` | Some refuse at `Hold` |
| Unsupported profile | Build-time refusal | Build-time or runtime refusal |

Evidence in [Item 75 §§2.3 and 4.4](docs/design/metakit-construction-DESIGN.md#L361), particularly lines 397–427 and 738–743, contradicts [Item 76 §§2.1–2.2](docs/design/metakit-step-pipeline-DESIGN.md#L126), lines 370–371, 637, 665, 685 and 740–741, together with Decision 297 A and its Seams section.

This is more than naming drift. Under Item 75, no legitimate builder can produce the executable `Impossible(UnsupportedDestination)` required by Item 76 acceptance cases 26 and 27.

The current source supports Item 75's variant timing. [`writeStepChecks.ts`](packages/metakit/src/writeStepChecks.ts#L31) returns the failed variant walk's detail at the variant check.

**Required correction**

- Adopt `BoundWrite` and its actual `equation`, `variant` and `plan` members throughout.
- Settle one scheduling-wrapper name across both notes.
- Remove executable `UnsupportedDestination` from the driver, theorem, reader obligations, Decision 297 and acceptance corpus.
- Replace cases 26–27 with executable variant precedence and profile rejection before execution.
- Retain a separate `MissingParent` versus genuinely reachable `Hold` refusal test.

The `nullStorageDisposition` correction itself passes. Both designs separate storage disposition from residual field and enclosing Schema obligations.

### R4-H2 — The compiled change predicate is not universally equivalent

**Severity** High  
**Structural class** Semantic disagreement between interpreters at the mutation boundary.

Item 76 §2.3 now makes the four necessary decisions explicitly.

1. `sameStored` establishes stored agreement across readers.
2. `!Object.is(working, working')` determines mutation change.
3. Unchanged working state and `standsAsGiven` govern identity reuse.
4. Changed targets and deferred notices follow individual mutation decisions.

This resolves the conceptual ambiguity from Round 3 and avoids recursive comparison on keyed patches.

However, [§4.2](docs/design/metakit-step-pipeline-DESIGN.md#L486) and §5.4 claim that lowered `n !== s` agrees identically with `!Object.is` under the reference-preservation contract.

For a scalar whole-state replacement from `-0` to `0`, the predicates disagree.

| Observation | Result |
|---|---|
| `!Object.is(-0, 0)` | `true` |
| `0 !== -0` | `false` |

[`loweredStep.ts:61–64`](packages/metakit/src/loweredStep.ts#L61) explicitly handles whole-state writes using `Object.is`. [`compileLower.ts:281–283`](packages/metakit/src/compileLower.ts#L281) subsequently guards both recording the changed target and installing the resulting state with `!==`.

[`Transition.make`](packages/metakit/src/transitionMake.ts#L191) accepts a state Schema bounded by `Schema.Top`. The design supplies no object-root restriction establishing equivalence for every admitted compiled transition.

**Required correction**

Establish the actual admitted domain of whole-state writes. If scalar roots are admitted, make the emitted comparison agree with `Object.is` and explicitly reconcile that correction with the byte-identical migration gate. Otherwise, establish the exclusion at the construction or lowering boundary and prove it.

Include scalar-root signed-zero replacement in the differential corpus alongside nested signed-zero, fresh equal records and lists, keyed replacements, nested options and omission.

The JavaScript predicate counterexample is confirmed. End-to-end reachability through the current compiler remains unexecuted.

### R4-M1 — Occurrence provenance and completion ownership still disagree

**Severity** Medium  
**Structural class** Duplicated observation schema and missing authoritative owner.

[Item 75 §4.3](docs/design/metakit-construction-DESIGN.md#L665) defines the following discriminated site contract.

| Stage | Required site fields |
|---|---|
| `Input`, `Supplied`, `Guard` | `stage` |
| `State`, `Written` | `stage`, `ownerIndex` |
| `WriteValues` | `stage`, `writeIndex` |
| `EmitValues` condition | `stage`, `emitIndex`, `part: 'when'` |
| `EmitValues` field | `stage`, `emitIndex`, `part: 'field'`, `fieldIndex` |
| `Writes` | `stage`, `writeIndex`, `writeStep` |

The surrounding `RefusalOccurrence` contains `reason`, `site`, `at`, `origin`, `nestedProvenance` and `detail`.

[Item 76 §2.7](docs/design/metakit-step-pipeline-DESIGN.md#L394) instead describes top-level `stage`, `nested`, additional `exprSite` discriminants and an optional emit `fieldIndex`. Case 36 repeats `nested`.

Those shapes are incompatible. In particular, an optional `fieldIndex` loses the construction guarantee that every emit-field refusal identifies its field.

There is another ownership problem. Item 76 repeatedly attributes `StepCompletion` to Item 75, including its concrete `Done(state, emitted, changed, notices, noop)` shape. I found **no `StepCompletion` definition or mention in the current Item 75 design**, or in `packages/metakit/src`.

**Required correction**

Consume the exact `OccurrenceSite` union and `nestedProvenance`. Remove the independent `exprSite` vocabulary unless Item 75 explicitly adopts it. Establish one actual owner and definition for `StepCompletion`, including the relationship between its refusal, occurrence and successful observations.

### R4-M2 — Private constructors do not complete the hostile-JavaScript boundary

**Severity** Medium  
**Structural class** Static construction restriction mistaken for runtime authenticity.

[Item 76 §2.1](docs/design/metakit-step-pipeline-DESIGN.md#L49) improves the static boundary with private constructors, private brands, frozen internals, producer-owned slots and scoped emit bindings.

The remaining problem is the runtime argument in §2.9. TypeScript erases `private constructor()` restrictions. An accessible emitted JavaScript class constructor initializes its own `#brand` when invoked. A genuine private brand establishes instance construction, but does not independently establish authorized construction.

The sketch declares exported classes and supplies no runtime construction authority. Case 33 only promises compile-time rejection.

**Required correction**

Specify an inaccessible construction authority or equivalent runtime-enforced factory boundary. Require runtime tests covering direct JavaScript construction, copied products and substitution of authentic products from unrelated plans. Keep the existing static negative tests.

This finding applies equally to any relied-upon Item 75 construction guarantee implemented solely through erased constructor privacy.

### R4-L1 — Companion records remain stale

**Severity** Low  
**Structural class** Decision and inventory synchronization drift.

The Wave 1 distinction now reads correctly. The initial review and landed fixes are separated from the outstanding confirming review.

Two previously identified records remain stale.

- [`item-76.md:13`](docs/design/metakit/workstreams/W12/item-76.md#L13) still describes specialization through generic-step `residualize`.
- [`seams.md:195`](packages/metakit/docs/seams.md#L195) still describes the machine door as an independent stage walker. The subsidiary proof readers remain absent from that classification.

The design acknowledges these as approval-commit work. That is a reasonable schedule, but the disposition table should call them tracked rather than closed.

## 3. Confirmed improvements

**Root admission.** The mandatory `at: []` owner, child-only rejection, root-first placement and machine-versus-arm distinction answer the original counterexample. Item 76 should additionally use Item 75's precise distinction between executable `TransitionObligations` and intermediate `PartialObligations`.

**Staged denotation.** Sections 5.1 and 5.4 now account for raw calls, failed admission prefixes, admitted execution and compilation diagnostics. The six early-exit premises cover purity, modeled termination, completed snapshots, evaluation order, first-refusal observability and nested refusal preservation. They are appropriately stated as sufficient conditions.

**Gate ordering.** Gate 0 requires Row 296, independent specification coverage, Item 75 adoption and contracts, Wave 1 confirmation and pipeline approval. Gate 1 uses a representative probe corpus. Gate 2 requires the full lowering suite and examples before deletion.

**Statistical acceptance.** The immutable baseline, interleaved sampling, binding median limits, diagnostic p95 threshold and IQR inconclusive rule address R3-M3's statistical ambiguity. The remaining corpus defect follows from R4-H1.

## 4. Row 298 and Rule 47

| Mandatory adversarial question | Assessment |
|---|---|
| Forgery and hostile JavaScript | **Partial.** Admission and snapshot requirements improve. Constructor authority remains unspecified. |
| Transform composition | **Partial.** Root admission and producer ownership improve. Executable write and intermediate obligation contracts need alignment. |
| Zero new own-copy seams | **Fail.** The competing impossibility and occurrence contracts introduce independent semantic answers. |
| Wire surface | **Pass at design level.** Pure data claims and receiver-derived plans preserve the intended boundary. |

The expanded Seams section is useful, particularly its explicit inclusion of subsidiary proof readers and SQL correspondence. Its claimed zero-duplication result depends on resolving R4-H1 and R4-M1.

## 5. Verification performed

**Static inspection**

- Reviewed Round 3 findings and acceptance requirements against the revised pipeline and Decision 297.
- Compared Item 75's sealed products, executable impossibility timing, absence policy and occurrence union.
- Inspected the relevant transition, mutation, lowered execution and compilation source paths.
- Checked the workstream and current seam-map classifications against Rule 47 and Row 298.

**Executed checks**

- Read-only repository status, source searches and document comparisons.
- JavaScript evaluation confirming the signed-zero predicate disagreement.

No TypeScript compilation, Vitest, mutation suite, benchmark, bundler, compiled-transition differential or Gate 0/1 experiment was run. No files were modified.

## Recommendation

Retain the architecture. Reconcile Item 75 and Item 76 against one authoritative executable contract, resolve the scalar-root identity counterexample, and strengthen runtime construction authority. Update Decision 297 and the acceptance matrix in the same revision.

**Final verdict — Rework. Two High, two Medium and one Low findings remain.**