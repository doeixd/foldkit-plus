# Findings (fix required)

**2 Highs, 2 Mediums, 1 Low.** Keep the Wave 1 soundness gate open.

Reviewed commit `d071e5b50` against its parent, the [confirming review](docs/design/metakit/probes/fix-soundness-review-wave1-confirm-codex-2026-12-21.md), AGENTS.md, Row 298 and Rule 43.

The commit closes the original write-target counterexamples and improves ordinary admission composition substantially. The construction boundary and cross-reader agreement remain incomplete.

## 1. Confirmation of previous findings

| Finding | Verdict | Assessment |
|---|---|---|
| High 1 — Write-target snapshots | **Pass for reported cases** | Validation and construction consume stable, copied targets. |
| High 2 — State admission | **Partial** | The flipping Schema getter is fixed. Recorded stages remain caller-controlled. |
| Mediums 1–2 — Admission composition | **Partial** | Ordinary reassembly, binding and lifting preserve recorded obligations. The representation still permits inconsistent obligations. |
| High 3 — Starting-row admission | **Partial** | Direct evaluation checks both held and plain rows before the guard. Other readers bypass that check. |
| Low — Comments | **Partial** | The targeted production comments are corrected. One regression comment is inaccurate. |
| Section 5 fixtures | **10/10 present** | Static coverage confirmed. Execution remains unverified. |

## 2. Remaining High findings

### High 1 — Recorded admission retains an untrusted executable stage

**Class:** Rule 35 / Row 298 — validation and execution observe different caller-controlled values.

[transitionAssemble.ts:74–120](packages/metakit/src/transitionAssemble.ts#L74) · [transitionRecorded.ts:133](packages/metakit/src/transitionRecorded.ts#L133) · [transitionStep.ts:215–218](packages/metakit/src/transitionStep.ts#L215)

`snapshotRecorded` validates `written` using `isWrittenStage`, then retains the original object.

```ts
const written = entry.written
// ...
if (!isWrittenStage(written) || !Array.isArray(rawOwners)) return Option.none()
```

The resulting frozen record still references that object. Its `copy`, `check` and `under` properties can change after validation. `recorded()` also retains `parts.keeps` directly.

**Executed isolated probe result**

```text
same stage true
reads after snapshot 1
next copy bypass
reads 2
empty dropped true
```

The probe used the committed snapshot implementation with a flipping `copy` getter. Validation observed one function and subsequent invocation observed another.

There is a related structural problem. A nonempty owner collection and a callable written stage are accepted independently. Nothing establishes that the stage enforces those owners.

The empty-owner regression correctly refuses the ownerless case when no live owner exists. It does not establish the integrity of a nonempty recorded admission. With live owners present, malformed recorded state is silently discarded.

**Required fix:** Establish recorded admission through a closed construction boundary that ties executable stages to their validated obligations. Reject malformed supplied admission explicitly. Copying method references alone would address the getter symptom while leaving the forged-stage class open.

### High 2 — Starting-row admission has different meanings across readers

**Class:** Rules 32 and 47 / Row 298 — one semantic obligation implemented in only one reader.

[machineEachFold.ts:153–307](packages/metakit/src/machineEachFold.ts#L153) · [compileRows.ts:286–300](packages/metakit/src/compileRows.ts#L286) · [compileRows.ts:388–396](packages/metakit/src/compileRows.ts#L388)

The concrete `evaluate` implementation now checks the addressed row before evaluating `where.then`. Both collection paths do this correctly.

The same fold's `judge` implementation still evaluates the child guard directly at lines 255 and 302.

The compiler recognizes `EACH_GUARD_KEY` and lowers the guard using the key, matching condition and child expression. That representation carries no starting-row admission obligation.

| Reader | Starting-row admission |
|---|---|
| Held-list evaluation | Present |
| Plain-array evaluation | Present |
| Held-list partial judgment | Missing |
| Plain-array partial judgment | Missing |
| Specialized compiled guard lowering | Missing from the lowering shown |

A stricter child under a broader parent can therefore produce a concrete state refusal while another reader evaluates the child guard without establishing that admission.

The compiler finding is based on source inspection. I did not execute a compiled transition or establish which complete transition configurations its surrounding eligibility checks accept.

**Required fix:** Represent addressed-row admission as a semantic obligation available to every reader. Readers unable to represent it must explicitly decline or retain an unresolved result. Add agreement fixtures covering concrete evaluation, partial judgment and eligible compiled execution.

## 3. Medium findings

### Medium 1 — Parent admission optimization can outlive its justification

**Class:** Row 298 — a transform retains a decision after replacing its premise.

[machineEach.ts:230–245](packages/metakit/src/machineEach.ts#L230) · [machineEach.ts:291–319](packages/metakit/src/machineEach.ts#L291)

When `parentKeeps` is true, construction omits the child's row stage because the original parent Schema already checks it.

The resulting transition carries no recorded state obligation for that row. Public reassembly can subsequently replace its state Schema with a broader one while preserving the previously constructed guard and patch folds.

The original justification for omitting the child check then disappears.

The new fixtures already demonstrate reassembly with a replacement outer Schema, so this is a relevant composition boundary.

**Required fix:** Preserve the child obligation independently of the original parent's optimization, or re-establish the optimization whenever the owning Schema changes.

### Medium 2 — Changed rows receive duplicate starting checks

**Class:** Single-pipeline violation / repeated admission.

[machineEachFold.ts:125–150](packages/metakit/src/machineEachFold.ts#L125) · [machineEachFold.ts:727–740](packages/metakit/src/machineEachFold.ts#L727)

`checkStartingRow` calls `rowWritten.copy(row)` before the guard. For a changed row, `keepingRows` subsequently calls `written.copy(before)` again.

The second starting check remains from the previous implementation.

Consequently, the requested absence of duplicated live checks cannot be confirmed. The issue also affects recorded stages carried through the same path.

**Required fix:** Give starting admission one execution point and retain post-write validation separately. Add a counting fixture for a changed row.

## 4. Low finding

### Inaccurate regression description

[soundness-wave1-codex.test.ts:1538–1562](packages/metakit/test/soundness-wave1-codex.test.ts#L1538)

Fixture 10 describes division by zero and later names a result `validDivZero`. Its guard actually uses `Num.add` with `Number.MAX_SAFE_INTEGER`.

The production comments in `transitionShape.ts` and `transitionStep.ts` correctly describe loaded admission now.

## 5. Section 5 regression coverage

All ten requested fixtures exist in [soundness-wave1-codex.test.ts](packages/metakit/test/soundness-wave1-codex.test.ts).

| # | Fixture | Line | Static assessment |
|---|---|---:|---|
| 1 | Flipping writes collection | 1023 | Covered |
| 2 | Flipping target getter | 1048 | Covered |
| 3 | Post-assembly target mutation | 1092 | Covered |
| 4 | Flipping state Schema and empty owners | 1120 | Covered |
| 5 | Loaded → bound → assemble | 1178 | Covered |
| 6 | Loaded → lift → states → assemble | 1272 | Covered |
| 7 | Invalid row, zero writes | 1424 | Covered |
| 8 | Invalid row, unchanged patch | 1472 | Covered |
| 9 | Invalid row, emit-only | 1505 | Covered |
| 10 | Invalid row, refusing guard | 1538 | Covered |

The remaining findings require additional fixtures beyond those ten.

## 6. Rule 43 assessment

**No numerical budget, census or ceiling increase found in this commit.**

The diff removes `preserveAdmission` and `liveOwnerCount`. Existing mutation specifications were adapted to changed implementation anchors, and new targeted mutations were added.

Two qualifications prevent an unconditional Rule 43 sign-off.

- **Runtime shape casts.** `isWrittenStage` introduces three structural casts to inspect executable properties. The resulting guard does not establish the admission guarantee its caller relies on.
- **Version-key rationale.** Six unchanged-version entries were added in [version-keys.table.ts](packages/metakit/test/version-keys.table.ts). The cross-reader discrepancy and the assumption that parent-admitted states necessarily satisfy stricter child admission require reconsideration, particularly for Pairs and lowering.

I found no evidence of a raised limit or deliberately weakened assertion. I cannot certify mutation effectiveness from the diff alone.

## 7. Verification scope

**Executed**

- Read-only Git inspection of the pinned commit, parent diff and requested implementation files.
- Inspection of related compiler lowering, mutation specifications and version-key changes.
- `git diff --check` — clean.
- Isolated in-memory Node probe of the committed recorded-admission snapshot logic, confirming the retained-stage getter defect and empty-owner control.

**Static inspection only**

- Full transition execution and transform composition.
- Keyed-row evaluation and partial judgment.
- Compiler lowering and version-key implications.
- Regression fixture coverage.

**Not executed**

Vitest, mutation suites, typechecking, compiled execution, prover or CI. The read-only environment and available dependency resolution did not provide a verified pinned runtime for those checks. The commit's reported 23/23 mutation result was not independently reproduced.

No workspace files were modified.

## Final verdict

**Findings (fix required). Two Highs remain.**

The original write-target snapshot fix is sound for the reported cases. Recorded admission still lacks a closed, immutable construction boundary, and starting-row admission is absent from other readers of the guard.

Both are structural issues under Row 298. The next confirmation should establish those guarantees across construction, transformation and execution before closing Wave 1.