# Findings (fix required)

**Commit `5dd428257` does not pass the confirming soundness review.** I found two High-severity issues, three Medium-severity issues, and one Low-severity issue. The original fixes address many reported cases, but the broader agreement guarantee remains open.

The review was read-only. I inspected the committed source and diff, including all 17 requested files, the original review, relevant reference implementations, mutation changes, and Row 298.

## 1. Remaining findings

| ID | Severity | Structural root cause | Affected execution |
|---|---|---|---|
| F1 | **High** | Evaluation and holding stages interleaved | In-process and printed |
| F2 | **High** | Host Option representation inferred from existing values | In-process |
| F3 | Medium | Asymmetric traversal of held representations | In-process and printed |
| F4 | Medium | Mutable platform methods used during evaluation | In-process and printed |
| F5 | Medium | Literal ingress reads caller properties repeatedly | Compilation and printing |
| F6 | Low | Inaccurate version-guard justification | Maintenance |

### F1 — High — `rows.patch` can report the wrong refusal

**Locations:** [compileRows.ts:317–355](packages/metakit/src/compileRows.ts#L317), [ops/folds.ts:451–457](packages/metakit/src/ops/folds.ts#L451)

Reference execution evaluates every patch expression for a row before applying its field holds.

The compiler generates an array whose individual expressions already apply their respective holds. JavaScript evaluates those expressions from left to right, allowing an earlier hold to refuse before a later expression is evaluated.

A distinguishing case is a patch containing both of these fields, in order:

1. A keyed-list field receiving duplicate keys.
2. A numeric field whose expression refuses because of an infinite operand.

The reference reaches the numeric evaluation refusal first. The lowered execution can report `duplicate-key` first.

**Executed evidence:** An isolated invocation of the lowered `patch` helper using the generated evaluation ordering returned `duplicate-key` at `keyed`.

**Required fix:** Separate evaluation of all patch values from application of all field holds. Reuse that ordering across the generated readers. Add a differential test where both stages can independently refuse.

This is the same structural class as H8, in a sibling operation.

### F2 — High — Fresh Option writes can produce plain objects in host mode

**Locations:** [loweredHold.ts:105–127](packages/metakit/src/loweredHold.ts#L105), [loweredHold.ts:248](packages/metakit/src/loweredHold.ts#L248), [writeHolds.ts:305–315](packages/metakit/src/writeHolds.ts#L305)

The host implementation chooses the output representation using:

```ts
const preferEffect = prevIsEffect || valueIsEffect
```

When a declared Option field is absent and a scalar is written into it, both conditions are false. The lowered host constructs a plain `{ _tag: 'Some', value }`.

The reference constructs `Option.some(kept)`.

This also matters when constructing fresh nested records and rows without a previous Option from which to infer the representation.

**Executed evidence:** An isolated `hostHold` invocation with an absent field and scalar `5` returned:

```ts
{ _tag: 'Some', value: 5 }
```

The original H1 tests exercise existing Effect Options, including an existing `Option.none()`. They do not establish the equivalent result for a previously absent field receiving a non-null scalar.

**Required fix:** Make the representation policy explicit at the host/page boundary. Test fresh construction, omitted fields, inserted rows, replacement rows, and nested records. Check actual Option identity and recognition before any normalization.

The full transition-level reproduction remains unexecuted because of the dependency restriction described below.

### F3 — Medium — `putOwned` loses keyed-table semantics

**Location:** [loweredPlaces.ts:180–215](packages/metakit/src/loweredPlaces.ts#L180)

`putOwned` understands a keyed table when reading the child:

```ts
const child = isTable(state) ? tableRow(state, head) : priorAt(state, head)
```

It then delegates reconstruction to `withOwn`, which handles arrays and ordinary objects. There is no corresponding keyed-table replacement.

**Executed evidence:** I constructed a lowered keyed table containing `{ id: 'x', n: 1 }` and replaced the carried row through `putOwned`.

| Observation | Result |
|---|---|
| Direct numeric property after replacement | `{ id: 'x', n: 2 }` |
| `ownedAt` reading the same location | `{ id: 'x', n: 1 }` |
| Reconstructed table's `toArray` | `undefined` |

The reconstructed object disagrees with its own keyed representation.

M5 fixes Option-aware reconstruction and keyed tag traversal independently. Their composition remains incomplete.

I classify this as Medium because I confirmed the helper-level defect without establishing a public transition that reaches the problematic reconstruction branch.

**Required fix:** Share one representation-aware traversal and reconstruction mechanism for Options, keyed tables, arrays and records. Exercise read-after-write agreement through the actual owner pipeline.

### F4 — Medium — Prototype tampering can change operand validation

**Locations:** [loweredOps.ts:88](packages/metakit/src/loweredOps.ts#L88), [loweredOps.ts:148](packages/metakit/src/loweredOps.ts#L148), [loweredStructured.ts:55–65](packages/metakit/src/loweredStructured.ts#L55)

H10 replaces `find` with `findIndex`, correcting the undefined-sentinel defect. The new checks still dispatch through mutable array prototype methods.

**Executed evidence:** Temporarily replacing `Array.prototype.findIndex` with a function returning `-1` caused lowered addition of `'x'` and `2` to return `'x2'`. The original method was restored immediately in the isolated process.

The reference arithmetic implementation uses `find`, so this particular mutation affects the two implementations differently.

Structured move validation also directly consults `Number.isFinite`, `Number.isInteger`, and `Number.isSafeInteger`. The commit's general claim of platform-captured numeric screening is consequently too broad.

**Required fix:** Use captured intrinsics or indexed loops consistently in the relevant shared kernels. Include prototype mutation after module initialization in differential tests.

### F5 — Medium — Literal normalization violates read-once ingress

**Location:** [compileHeld.ts:55–82](packages/metakit/src/compileHeld.ts#L55)

Both array and record normalization read the same caller property multiple times:

```ts
const next = plainLiteral(value[key], seen)
if (next !== value[key]) {
  out ??= { ...value }
```

An accessor can supply different values during recursion, comparison and copying. A proxy can also distinguish these operations. Subsequent printing can read the original object again.

The sparse-array fix preserves holes, but it does not establish a stable literal snapshot. `loadableWrite.literal` also recursively traverses objects without cycle detection, while `printModulePass` translates only `UnprintableLiteralError`.

**Evidence:** Static inspection. I did not establish which hostile literal shapes survive every earlier public construction boundary.

**Required fix:** Establish one validated literal snapshot at ingress. Have lowering and printing consume it. Refuse unsupported cycles and accessor-backed literals through the named lowering error.

### F6 — Low — Version-key exemption describes the wrong change scope

**Location:** [version-keys.table.ts:339](packages/metakit/test/version-keys.table.ts#L339)

The new prover fingerprint exemption says the changes are confined to `lowered*.ts`. The commit also changes `compileNode.ts`, `compileRows.ts`, `compileHeld.ts`, `compileJsPipeline.ts`, `compileStep.ts`, and `loadableWrite.ts`.

The conclusion about solver encodings may be correct. The recorded justification is factually inaccurate and should identify why the actual changed dependencies preserve the solver contract.

## 2. Original finding disposition

These dispositions distinguish the original exhibited case from closure of its structural class.

| Original | Disposition | Assessment |
|---|---|---|
| H1 | **Open** | Existing Effect Options handled better. Fresh Option construction remains exposed under F2. |
| H2 | Partial | Host copy guide now reaches `keptRow`. Fresh nested Option writes remain relevant. |
| H3 | **Partial** | Correct hold-plan selection restored. Refusal ordering remains exposed under F1. |
| H4 | Addressed | `put` defines an own property for patched fields. |
| H5 | Addressed | Canonical normalization uses safe own-property construction. |
| H6 | Addressed for reported case | Writer plan and previous row are supplied to structured replacement. |
| H7 | Addressed for reported case | Key screening and index validation precede null-list short-circuiting. |
| H8 | Partial | Ordinary generated append holds are guarded. The broader stage-order class remains open. |
| H9 | Addressed | Failed JSON and text rendering have a final fallback. |
| H10 | Partial | Literal normalization and undefined detection improved. F4 remains. |
| H11 | Addressed for reported case | Storage reads explicitly unwrap Effect Options. |
| M1 | Partial | Plain-object descriptor probes bypassed. This does not prove general hostile-input parity. |
| M2 | Addressed | Whole-state `ABSENT` explicitly refuses. |
| M3 | Partial | Sparse literals and ordinary unsupported literal errors addressed. F5 remains. |
| M4 | Addressed for reported case | Three-element field specifications and omission are supported. |
| M5 | **Partial** | Option reconstruction and keyed tag reads improved. Keyed reconstruction remains defective under F3. |

“Addressed” here means supported by the source and regression-test inspection. It does not represent a successful independent rerun of the full suite.

## 3. Hostile-input assessment

| Input or representation | Assessment |
|---|---|
| Getters and proxies | Residual read-once concerns in literal normalization. |
| Prototype tampering | **Confirmed lowered-helper divergence** under F4. |
| Non-finite numbers | Ordinary screening improved. Competing refusal order remains problematic. |
| `-0` | Explicit literal normalization matches the intended reference behavior. |
| Lone surrogates | No new discrepancy established. Independent differential coverage remains unverified. |
| NUL | Recursive screening present. No new discrepancy established. |
| Held Keyed | **Confirmed reconstruction failure** under F3. |
| Held Set | Own `__proto__` normalization corrected. Broader combinations unverified. |
| Held Option | Fresh host construction remains exposed under F2. |
| Absent ancestors | No general closure established. Representation-aware reconstruction and fresh-field handling require additional coverage. |
| Printed `Compile.source` | Shares the generated ordering defect. Full printed-module execution was blocked. |

The documented distinction between host Effect Options and printed plain Options is legitimate. An agreement test should normalize the two representations only after separately checking the appropriate representation contract.

## 4. Rule 43 and Row 298

**I cannot certify clean Rule 43 compliance.**

I found no evidence of a raised performance budget, relaxed census ceiling, removed test suite, or newly declared surviving mutation. The existing mutation-spec edits appear primarily to re-anchor changed implementation text.

Three concerns remain:

- **New cast:** [loweredOps.ts:234](packages/metakit/src/loweredOps.ts#L234) asserts a field tuple after runtime validation. A narrowing predicate would preserve the proof without the new assertion. I found no evidence that the cast was specifically introduced to bypass a failing gate.
- **Parallel semantic implementations:** Host-specific Option construction and independently generated field holding leave multiple places responsible for the same semantics. F1 and F2 demonstrate why Row 298 matters here.
- **Version guard:** The prover exemption needs an accurate dependency justification, as described in F6.

The commit also changes the structured `setAt` callback to receive the previous row while retaining `metakit/lowered-structured@1`. That contract deserves an explicit compatibility check against previously generated modules and runtime combinations.

## 5. Verification performed

### Executed successfully

- Inspected commit `5dd428257eb98b81f376f2e1b38ed338d7ae7e05` and its parent diff.
- Compared the requested compiler and runtime sources against the current workspace. The outstanding source differences were in unrelated history/redaction files.
- Executed isolated Node/TSX probes against the unchanged lowered runtime for:
  - Fresh host Option construction.
  - Competing patch refusals.
  - Keyed owner reconstruction and subsequent reads.
  - Prototype-tampered numeric operand validation.
- Inspected the regression tests, mutation re-anchors, version-key changes, original review, Rule 43, and Row 298.

### Not executed

The sandbox denied access to Effect's installed `package.json`, preventing import of `compile.ts` for end-to-end differential execution. The regression suite also creates temporary printed modules on disk, which conflicts with the read-only environment.

Consequently, I did not independently verify:

- The 21 regression tests.
- The claimed 23 killed mutations.
- Full `Transition.step` versus `Compile.transition` comparisons.
- Full `Machine.dispatch` versus `Compile.machine` comparisons.
- Imported printed-module behavior.
- Typecheck, census, or repository-wide gates.

No workspace files were modified.

## Final verdict

**Findings (fix required).** The commit contains substantial corrections, but it does not establish closure of all 11 Highs and five Mediums across both execution environments.

The immediate priorities are F1's evaluation ordering and F2's fresh Option construction. The confirming review should remain open until those cases have end-to-end differential tests covering reference, host, and printed execution, followed by another independent review of the remaining representation and hostile-input seams.