# Joint Round 5 confirming review — `868c826c5`

| Design | Verdict | High | Medium | Low |
|---|---|---:|---:|---:|
| **W12 item 75 — Construction** | **Adopt with changes** | 1 | 1 | 0 |
| **W12 item 76 — Step pipeline** | **Adopt with changes** | 0 | 1 | 1 |

**The two designs now agree on their executable contract.** The Round 4 disagreement over refusal ordering is resolved, and the scalar-root correction is sound. I would retain the proposed architecture.

I would withhold unconditional `Adopt` pending the findings below. Item 75's remaining High also prevents Item 76 from satisfying its Gate 0 prerequisites.

## 1. Round 4 disposition

### W12 item 75

| Round 4 finding | Round 5 assessment |
|---|---|
| H1 — Executable refusal order | **Closed** |
| H2 — Runtime construction authority | **Partially closed.** Constructor recovery is fixed. Mutable prototype behavior remains. |
| H3 — Journal persistence and recovery | **Partially closed.** Recovery and the installed-boundary law are specified. Persistence coverage remains incomplete. |
| M1 — Shared representations | **Closed** |
| M2 — Payload-policy coverage and occurrence exactness | **Closed at design level** |
| L1 — Source-progress provenance | **Closed** |

### W12 item 76

| Round 4 finding | Round 5 assessment |
|---|---|
| H1 — Incompatible executable write algebras | **Closed** |
| H2 — Scalar-root mutation predicate | **Closed at design level** |
| M1 — Occurrence provenance and completion ownership | **Closed** |
| M2 — Runtime construction authority | **Partially closed.** The authority mechanism is sound, but the cross-class ownership check needs correction. |
| L1 — Companion records | **Correctly tracked, still outstanding** |

## 2. Remaining findings

### R5-H1 — Journal persistence admission does not cover every head producer

**Item 75 · High · Structural class — Incomplete representation-boundary coverage**

Evidence from [construction §1.6](docs/design/metakit-construction-DESIGN.md#L288), [journalOps.ts:297–331](packages/metakit/src/journalOps.ts#L297), [journalVerify.ts:333–387](packages/metakit/src/journalVerify.ts#L333) and [historyWitness.ts:74–115](packages/metakit/src/historyWitness.ts#L74).

Round 5 establishes the right relationship between live admission, normalized persistence and recovered admission. It also introduces the requested installed-boundary equation.

However, the persistence inventory omits a significant producer of persisted heads.

`journalOps.ts:297` derives `nextHead` by normalizing `stepped.recording.state`. Both `ExtendHead` and `ExtendAndCheckpoint` subsequently commit that result. The design discusses `append` and `appendRaw` as recovery consumers, but does not explicitly route their newly produced heads through the proposed persisted-state admission operation.

This matters for precisely the refinement counterexample the design recognizes. A live state containing a secret can satisfy a refinement that rejects its scrubbed absent representation. An append could admit the live result, commit the normalized head, and leave the next recovery unable to admit it.

Two further details need precision.

- **Verification target.** `journalVerify.ts:379–382` compares the reconstructed installed state with `seg.recorded.start`. `Journal.verify` passes segments to `verifySegments` and does not pass `snapshot.headState`. The design's promise to verify the committed head needs to distinguish segment-boundary agreement from cached-head agreement.
- **Persistence equivalence.** `sameInMemoryRedacted` and `sameStored` are different predicates. The former returns `true` for ordinary primitive leaves and relies on the accompanying wire comparison. The design's `sameInMemoryRedacted / sameStored` wording leaves two possible definitions of the agreement law.

**Required amendment**

Define one persistence operation and one precise journal equivalence predicate. Every producer of a persisted head must consume that operation, including ordinary append, raw append and automatic checkpointing.

Specify separately the evidence for installed-boundary agreement and any promised agreement with the store's cached head.

Extend the acceptance matrix with these mutations.

1. An append produces an admitted live state whose normalized form violates a refinement.
2. Sanitization changes a non-redacted field while both states remain individually admissible.
3. An installed segment start agrees with its boundary writes while the independently stored head disagrees, if cached-head verification remains part of the claim.

This preserves the Round 5 architecture and removes an entire class of persistence omissions.

### R5-M1 — Authentic frozen products can still expose mutable behavior

**Item 75 · Medium · Structural class — Incomplete runtime immutability boundary**

Evidence from [construction §2.3](docs/design/metakit-construction-DESIGN.md#L402), [§3.4](docs/design/metakit-construction-DESIGN.md#L639) and [compileLower.ts:198–268](packages/metakit/src/compileLower.ts#L198).

The `SEAL` correction works for recovered constructors. The explicit `RootAdmission` check also correctly refuses an authentic child obligation in the root position.

There is a separate hostile-JavaScript problem with the proposed `BoundWrite` representation. It exposes `target` and `value` through prototype getters. Freezing the instance leaves its prototype mutable.

A caller holding an authentic instance can perform the following operation.

```js
Object.defineProperty(Object.getPrototypeOf(write), "target", {
  get() {
    return anotherTarget
  }
})
```

The instance remains frozen and passes its private-brand check. Its `equation.target` and its externally observed `target` can now disagree.

This matters because existing readers such as `compileLower.ts` consume `write.target` and `write.value`, while the planned driver explicitly consumes `write.equation`. The resulting divergence crosses the very seam the sealed representation is intended to eliminate.

The displayed `WritePlan` and `BoundWrite` constructors also assign `kind` and `variant` directly. The prose requires defensive nested freezing, but these examples need to establish where those inputs become immutable.

**Required amendment**

Protect behavior-bearing prototypes before publishing instances, or remove the overridable getters and have every reader consume the canonical frozen equation directly. Apply the same rule to every sealed product exposing trusted prototype behavior.

Add prototype-descriptor replacement to the hostile-JavaScript matrix alongside constructor recovery and alias mutation.

### R5-M2 — The illustrated cross-plan private-field check cannot execute as written

**Item 76 · Medium · Structural class — Runtime identity ownership and JavaScript lexical encapsulation**

Evidence from [step pipeline §2.1](docs/design/metakit-step-pipeline-DESIGN.md#L45), particularly the slot declarations and the ownership assertions.

The intended per-plan identity mechanism is sound. The illustrated implementation describes a helper checking:

```js
slot.#planId === plan.#planId
```

But `WriteSlotRef`, `EmitFieldSlotRef`, `BoundWriteStep`, `EmitFieldBinding` and `StepPlan` each declare their own private `#planId`. Identically spelled private names belonging to different classes have different identities.

A module-level helper cannot access those private names. A helper inside the slot class resolves both references to the slot class's private name, causing access on the plan to throw.

I reproduced this behavior in Node.

There is also a smaller completeness issue. The emit-field constructor invariant explicitly checks the parent emit index and plan identity, but omits equality between the slot's field index and its binding's field index.

**Required amendment**

Specify a realizable ownership protocol. Each declaring class can install a module-private checking closure from its lexical class scope. The private builder can supply the expected plan identity to those checks without exposing it publicly.

Require all three identity coordinates where applicable.

| Product | Required checks |
|---|---|
| Write slot | Plan identity and write index |
| Emit-field slot | Plan identity, emit index and field index |
| Scheduled product | Authentic bound product and matching producer-owned slot |

Case 39 should include successful same-plan consumption and rejection of two swapped fields within one emit. A check that throws for every input would otherwise satisfy negative tests alone.

### R5-L1 — Companion records remain pending

**Item 76 · Low · Structural class — Decision and seam-inventory synchronization**

The Round 5 disposition is accurate. The records are explicitly tracked for the approval commit.

The pinned tree still contains:

- [W12 item-76.md:13](docs/design/metakit/workstreams/W12/item-76.md#L13), describing generic-step `residualize`.
- [seams.md:194](packages/metakit/docs/seams.md#L194), describing the lowered machine door as an independent walker.
- An incomplete stage-copy inventory for `prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts`.

I accept the proposed approval-commit scheduling. Retain these as outstanding until the files actually change.

## 3. Shared executable contract

**Confirmed.** I find no remaining substantive disagreement between [Item 75 §4.4](docs/design/metakit-construction-DESIGN.md#L802), [Item 76 §§2.1–2.7](docs/design/metakit-step-pipeline-DESIGN.md#L45) and decisions [293](docs/design/metakit/decisions/293.md) and [297](docs/design/metakit/decisions/297.md) on the requested vocabulary.

| Contract | Round 5 result |
|---|---|
| `BoundWrite` | Agreed. Sealed equation, variant and plan. |
| `BoundWriteStep` | Agreed. Producer-owned scheduling wrapper. |
| `StepCompletion<S, E>` | Agreed. One authoritative declaration owned by Item 75. |
| `WriteNotice<S>` | Agreed. `writeIndex`, `target`, `before`, `after`. |
| `RefusalOccurrence` | Agreed. One authoritative occurrence representation. |
| `OccurrenceSite` | Agreed. Closed `Site.*` construction. |
| `EmitField` | Agreed. `emitIndex` and `fieldIndex` are mandatory. |
| `nestedProvenance` | Agreed. Recursive occurrence provenance. |
| `TransitionObligations` | Agreed. Executable carrier with authentic root admission. |
| `PartialObligations` | Agreed. Intermediate carrier without executable root guarantees. |
| Executable `Impossible` | Agreed. Sole reason is `UnwritableVariant`. |
| Unsupported profile | Agreed. Build-time refusal before execution. |

### Refusal ordering

The split between Cases 26, 27 and 37 resolves the Round 4 High.

| Case | Expected winner | Assessment |
|---|---|---|
| 26 — Impossible variant and missing parent | `Variant` | Correct |
| 27 — Unsupported build profile | Build refusal | Correct |
| 37 — Missing parent and otherwise failing hold | `MissingParent` | Correct |

The variant-first behavior agrees with [writeStepChecks.ts](packages/metakit/src/writeStepChecks.ts#L31), where a failed variant calculation returns its failure immediately.

There is no remaining competing executable `UnsupportedDestination` interpretation.

## 4. Scalar-root signed zero and NaN

**Confirmed at design level.**

The proposed predicate correctly handles the two JavaScript numeric exceptions to strict inequality.

| Replacement | `n !== s` | `!Object.is(n, s)` | Required change |
|---|---:|---:|---|
| `-0 → 0` | false | true | Yes |
| `0 → -0` | false | true | Yes |
| `NaN → NaN` | true | false | No |
| Same object reference | false | false | No |
| Fresh equal object | true | true | Yes |

The design correctly distinguishes mutation identity from cross-reader stored-value equality.

[loweredStep.ts:61–64](packages/metakit/src/loweredStep.ts#L61) already uses `Object.is` for whole-state replacement. [compileLower.ts:281](packages/metakit/src/compileLower.ts#L281) still emits strict inequality around both changed-target recording and state installation.

The proposed condition is conservative and sound:

- Emit `!Object.is(n, s)` for whole-state writes or roots that may admit non-objects.
- Retain strict inequality where both working values are provably objects.
- Treat an inability to prove object-only admission conservatively.

[Gate 0](docs/design/metakit-step-pipeline-DESIGN.md#L698) explicitly requires the correction and version-key change before the vertical probe. Gate 1 then compares against the repaired baseline. This resolves the previous conflict with byte-identical migration.

The source correction remains to be implemented and tested. This documentation-only commit does not claim to land it.

## 5. Payload policies and occurrence exactness

**Round 4 M2 is closed at design level.**

[Construction §4.3](docs/design/metakit-construction-DESIGN.md#L715) now addresses all three requested corrections.

- `PayloadKeysOf<ExactEmpty>` normalizes to `never`.
- The mapped `VerifyAllPolicies` contract requires coverage for every applicable variant, with a proposed projection-module census.
- Required-field discrimination is explicitly distinguished from exact runtime object construction.

The runtime excess-property check and serialized-output tests remain necessary. The mapped policy establishes field classification, while execution tests establish what the projections actually emit.

The construction note's dated source baseline at `260c00785` also resolves its prior provenance finding. I found no committed `packages/metakit/src` differences between that baseline and `868c826c5`.

## 6. Row 298 adversarial questions and Rule 47

| Required question | Assessment |
|---|---|
| Forgery and hostile JavaScript | **Partial.** `SEAL`, private brands and root invariants resolve the original constructor-recovery defect. R5-M1 and R5-M2 remain. |
| Transform composition | **Pass at design level.** Closed executable and partial obligations, rebinding equations and preserving additional owners form a coherent algebra. |
| Seam duplication | **Partial.** Shared executable contracts are reconciled. Journal persistence needs complete producer coverage, and the companion seam inventory remains pending. |
| Wire surface | **Pass at design level.** Portable claims remain data, executable storage metadata stays outside the wire, and projection policies are explicit. |

Both designs contain substantive Seams sections, and both decision rows point to their corresponding reader inventories and agreement obligations.

I found no reason to reopen the core choice of one obligation algebra, one bound-write representation or one step driver. The remaining work concerns enforcing those choices consistently at the runtime and persistence boundaries.

## 7. Verification performed

### Static inspection

I inspected the four requested documents, both Round 4 reviews, the MetaKit plan and Rule 47, decision 298, the committed seam inventory and relevant source paths covering admission, execution, lowering, journal persistence, verification, redaction and refusal representations.

The review was pinned to `868c826c544af820df1097c119cf7f796682df4a`. The shared worktree contained unrelated modifications. I excluded those modifications from the reviewed baseline.

### Executed checks

| Check | Result |
|---|---|
| `git diff --check 868c826c5^ 868c826c5` | Passed |
| Committed source comparison against `260c00785` | No source differences |
| Standalone Node constructor recovery with an unrecognized token | Rejected |
| Standalone Node prototype-only object, spread, assignment and structured clone | Rejected by private-brand validation |
| Standalone Node authentic slot with unrelated expected identity | Rejected |
| Standalone Node same-identity slot | Accepted |
| Cross-class private-field comparison | Reproduced `TypeError` |
| Frozen authentic instance with replaced prototype getter | Reproduced divergent trusted values |
| Signed-zero and NaN predicates | Confirmed both counterexamples |

The Node checks used independent minimal runtime models. I did not execute the documents' reported 13-assertion probe, `tsrs`, repository tests, mutation suites or an end-to-end compiled transition. Their reported results remain author-supplied evidence.

No files were changed, staged, committed or pushed.

## 8. Final recommendation

**Item 75 — Adopt with changes.** Complete the journal persistence kernel and its producer inventory, define exact verification targets and equivalence, and close the mutable-prototype boundary.

**Item 76 — Adopt with changes.** Retain the reconciled execution contract and scalar-root correction. Specify a realizable cross-class ownership protocol, including same-emit field identity, and finish the tracked companion updates.

A focused confirming pass over these amendments should suffice. I do not recommend another architectural redesign.