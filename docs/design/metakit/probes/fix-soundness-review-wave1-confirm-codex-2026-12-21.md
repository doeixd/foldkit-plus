# Findings (fix required)

**Three High findings remain.** Commit `87f2a7372` fixes the original straightforward examples, but does not close the admission and write-target classes under hostile JavaScript or transform composition.

Reviewed the six requested commits, the [original review](docs/design/metakit/probes/fix-soundness-review-wave1-codex-2026-12-21.md), and the relevant construction and execution paths at `87f2a7372`.

## 1. Confirmation of the original findings

Using your numbering, which reverses H2 and H3 from the original report.

| Finding | Verdict | Assessment |
|---|---|---|
| H1 — `Transition.assemble` | **Open** | Rejects ordinary overlapping writes, but validates different reads from those it installs. |
| H2 — `Machine.states` | Pass locally | `insideState` now preserves admission through `withGuard`. |
| H3 — `Machine.each` | **Open** | Loaded input and supplied checks improve, but row ownership depends on a changed write occurring. |
| H4 — `lift` / `withStateSchema` | **Partial** | Recorded owners survive ordinary binding and lifting, but subsequent public reassembly can discard them. |
| M1 — `Interpreter.load` | Pass for reported case | The empty-owner check and construction now consume the same normalized collection. |

## 2. Remaining High findings

### High 1 — Write validation and construction observe different values

**Class:** Rule 35 / Row 298 — unsnapshotted caller-owned construction data.

[transitionAssemble.ts:116–159](packages/metakit/src/transitionAssemble.ts#L116)

The new overlap check reads `parts.writes` at line 116. Construction reads it again through `...parts` at line 136 and explicitly at line 142. Individual write targets are also read repeatedly.

A caller can supply a getter equivalent to:

```ts
let reads = 0

const combined = Transition.assemble({
  ...a,
  get writes() {
    return ++reads === 1
      ? [writeX1, writeY2]
      : [writeX1, writeX2]
  },
})
```

Validation sees disjoint targets. The resulting transition contains duplicate targets.

This reopens the original concrete-versus-prover disagreement. The checker can substitute the first write while execution applies the last.

There is a second route through mutable target arrays. [transitionRecorded.ts:102–105](packages/metakit/src/transitionRecorded.ts#L102) freezes the enclosing writes array, but does not independently snapshot the equations and targets.

**Probe result:** Reproduced the differing-read construction using the committed implementation with isolated dependencies. The ordinary duplicate control threw, while the getter produced two `x` targets after three reads.

**Required fix:** Normalize equations and their target segments once into owned immutable data. Validate and compile that same representation. Avoid spreading the untrusted source back into the result.

### High 2 — Public assembly can construct a transition without state admission

**Class:** Row 298 — admission is checked separately from the representation that carries it.

[transitionAssemble.ts:65–92,111–142](packages/metakit/src/transitionAssemble.ts#L65)

The state-owner requirement has the same defect as the write-target check.

```ts
let reads = 0

const assembled = Transition.assemble({
  ...a,
  carried: [],
  get stateSchema() {
    return ++reads === 1
      ? Option.some(State)
      : Option.none()
  },
})
```

The initial requirement succeeds. Later reads see no state Schema. `keepsOf` consequently builds an empty owner collection and `Option.none()` for `written`.

Both state admission stages explicitly skip validation when `written` is absent:

- [transitionStep.ts:215–217](packages/metakit/src/transitionStep.ts#L215)
- [transitionStep.ts:268–272](packages/metakit/src/transitionStep.ts#L268)

**Probe result:** Reproduced six reads of `stateSchema`, yielding zero owners and absent written admission in the isolated construction probe.

There is also an ordinary composition problem without hostile getters:

1. Load a transition with stricter recorded state and input admission.
2. Bind it to a broader live machine Schema.
3. Pass that bound transition through `Transition.assemble({ ...bound })`.

The binding restores recorded admission through `preserveAdmission`. Public assembly subsequently regenerates admission from live Schemas alone, discarding recorded-only obligations.

[transitionPreserve.ts:79–134](packages/metakit/src/transitionPreserve.ts#L79) addresses selected reconstruction callers. It does not establish an invariant of the transition representation itself.

**Required fix:** Make owner admission a canonical construction requirement. Separate fresh construction from obligation-preserving reconstruction so ordinary reassembly cannot silently erase existing obligations.

### High 3 — `Machine.each` skips child state admission for unchanged rows

**Class:** Row 298 — state admission incorrectly depends on write execution and change detection.

Relevant locations:

- [machineEach.ts:224–232](packages/metakit/src/machineEach.ts#L224)
- [machineEach.ts:261–288](packages/metakit/src/machineEach.ts#L261)
- [machineEach.ts:314–317](packages/metakit/src/machineEach.ts#L314)
- [machineEachFold.ts:692–700](packages/metakit/src/machineEachFold.ts#L692)

The new `hasRecordedOwners` condition correctly prevents the optimization from discarding stricter recorded owners.

However, those owners are enforced through `keepingRows`, which belongs to the patch fold.

Two execution paths bypass it:

- A zero-write transition produces `writes: []`. Its row ownership fold is never installed.
- A patch returning the original source exits `keepingRows` immediately. Only changed rows undergo the child checks.

The final `preserveAdmission` call explicitly specifies `keepState: false`, so no independent child-state obligation remains at that boundary.

**Source-derived counterexample**

Reuse the existing stricter-child fixture from [soundness-wave1-codex.test.ts:565](packages/metakit/test/soundness-wave1-codex.test.ts#L565).

| Property | Value |
|---|---|
| Recorded child state | `{ id: String, x: Int }` |
| Parent row Schema | `{ id: String, x: Number }` |
| Addressed row | `{ id: 'a', x: 1.5 }` |
| Child guard | Unconditional |
| Child writes | Empty |
| Expected | `Why.State` |
| Existing execution path | No child state check |

An emit-only transition makes the consequence observable even when the state is unchanged.

Additionally, the child guard is evaluated before `keepingRows` checks the starting row. That creates a potential refusal-precedence disagreement with direct child execution.

**Required fix:** Represent admission of the addressed starting row independently of whether the patch changes it. Preserve the child’s written-state obligation separately and maintain the direct step’s stage ordering.

## 3. Medium and Low findings

| Severity | Finding | Structural class |
|---|---|---|
| Medium | `preserveAdmission` identifies recorded-only owners by slicing at `liveOwnerCount(source)`. Correctness depends on an implicit ordering relationship between separate collections. | Parallel representations |
| Medium | Composed written stages can include previously retained live checks again after successive bindings or lifts. The helper composes the entire previous written stage while selecting only the extra owner metadata. | Duplicated admission obligations |
| Medium | The regression suite lacks hostile construction getters, mutable targets, zero-write keyed children, unchanged patches and reassembly after binding. | Incomplete class coverage |
| Low | [transitionStep.ts:215,301–303](packages/metakit/src/transitionStep.ts#L215) still describes loaded transitions as unchecked or reading original values directly. | Stale semantic documentation |

The Medium findings concerning owner representation and duplicate execution are static design findings. I have not established a separate concrete incorrect verdict from those two mechanisms alone.

## 4. Rule 43 assessment

**No direct guard, census or budget weakening identified in `87f2a7372`.**

| Change | Assessment |
|---|---|
| Shared `writeTargetsProblem` relocation | Appropriate reuse of the existing invariant. |
| Existing mutation edits | Appear to retarget changed implementation anchors. |
| `valuesAndReaders.ts` | Registers the newly introduced module. |
| Version-key entries | Explicit unchanged-answer explanations supplied. |
| `9287abcc1` checker refusal ceiling | Tightened from 11 to 2. |
| `b4cc134e0` refusal expectations | Align with the intended `State` classification. |
| `8d81566e5` equality oracle | Establishes known discrepancies and a baseline. It does not establish that those discrepancies are resolved. |

I found no direct removal of a production admission guard to make the new tests pass.

However, two earlier review obligations remain unresolved by this commit set:

- **Original M2:** Cross-reader agreement for per-write stages still needs class-level confirmation. The sequential prover work is useful, but does not establish agreement across every reader.
- **Original M3:** The earlier size-ceiling increases still require their independent measurement and disposition. The six requested commits do not establish that disposition.

The unchanged prover-key rationale also needs reconsideration once High 1 is genuinely closed. The present construction boundary still admits the original disagreement class.

## 5. Required regression additions

These should become shared fixtures with targeted mutations.

| Fixture | Required result |
|---|---|
| Disjoint writes first read, duplicates subsequently | Refusal or stable disjoint snapshot |
| Target getter changes after validation | Stable validated target |
| Mutate target array after assembly | Transition remains unchanged |
| State Schema present first read, absent subsequently | Stable owner or construction refusal |
| Loaded → bound → assemble | Original admission survives or reconstruction explicitly refuses |
| Loaded → lift → states → assemble | Same admission obligations |
| Keyed child with zero writes and invalid starting row | `Why.State` |
| Keyed child with unchanged patch and invalid starting row | `Why.State` |
| Emit-only keyed child with invalid starting row | Refusal before emission |
| Invalid addressed row with refusing guard | Same refusal precedence as direct execution |

## 6. Verification scope

**Executed**

- Read-only Git inspection of the requested revisions and implementation paths.
- Isolated in-memory Node probes using the committed assembly and recording source with substituted Effect and Schema dependencies.
- Positive duplicate-target refusal control and both getter-based counterexamples.

**Static inspection only**

- Full transition execution, machine dispatch, solver agreement and keyed-row countermeasure analysis.
- Mutation, version-key and regression coverage review.

**Not executed**

- Vitest, mutation suites, prover, full typechecking or CI. The sandbox denied access to the installed Effect module. The isolated probes therefore confirm construction control flow, not complete end-to-end behavior.

No workspace files were modified.

## Final verdict

**Findings (fix required). Keep the Wave 1 soundness gate open.**

The central problem is that construction still validates caller-owned data separately from the data it installs, while composition preserves admission through selected repair helpers. Row 298 calls for those obligations to survive by construction.

The next fix should address both boundaries before another confirming review.