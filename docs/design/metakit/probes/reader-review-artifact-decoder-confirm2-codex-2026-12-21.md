# Verdict — NEEDS WORK

Commit `13c1ae8e7` materially improves the Artifact decoder, but **I would not mark the reader review closed**. Two High findings and one Medium finding remain, alongside a Low verification gap.

## 1. Remaining findings

### High — R2.1. Nullable paths still satisfy non-nullable result proofs

**Class** — F2, result-contract soundness.

**Locations**

- `packages/metakit/src/artifactResult.ts:133–142,334–342`
- `packages/metakit/src/passes/shapeKind.ts:85–100`
- `packages/metakit/src/artifactKinds.ts:118–140`

The new `allowNull` parameter correctly handles literal nulls and exclusively absent source schemas. However, `astFits` checks whether `present(sourceReader).length === 0`, then delegates to `astFitsTarget`.

That helper explicitly proves compatibility of **non-null values only**. A mixed nullable source therefore escapes the new check.

**Minimal failing scenario**

```ts
const Env = {
  row: Schema.Struct({ n: Schema.NullOr(Schema.Int) }),
}
```

Decode a path reading `row.n` with `result: Schema.Int`.

| Step | Outcome |
|---|---|
| Kind inference | `number` |
| `present(sourceReader)` | `[Int]` |
| `astFitsTarget` | Accepts the integer member |
| Runtime input | `{ row: { n: null } }` |
| Evaluated result | `null` |

The regression at `packages/metakit/test/soundness-artifact-decoder-review.test.ts:1328–1341` covers an exclusively null path. It misses this mixed nullable case.

The same gap propagates into element and field proofs using `astFits`.

**Required correction:** Establish source absence compatibility before projecting the source onto its present members. Apply the same obligation wherever the proof consumes an inferred Schema.

### High — R2.2. `arr.at` proves the element type without proving existence

**Class** — F2/F3, composed result soundness.

**Locations**

- `packages/metakit/src/artifactResult.ts:315–316,357–358`
- `packages/metakit/src/ops/arrAt.ts:43–49`
- `packages/metakit/src/artifactKinds.ts:168,225–227`

The decoder now checks whether transformations preserve their element Schema. However, `arr.at` establishes compatibility exclusively through `elementFits(first)`.

The runtime can return absence when the index is outside the list. The result proof never establishes that the index exists or that the target admits absence.

**Minimal failing scenario**

```text
Receiver: xs: Schema.Array(Schema.Int)
Expression: arr.at(xs, 0)
Expected result: Schema.Int
Runtime xs: []
```

The inferred element Schema is `Int`, so the result proof succeeds. Evaluation reads an absent element.

The same structural problem warrants checking `Rows.find` and `Rows.the` at `artifactResult.ts:452–457`, whose proofs likewise establish compatibility of a returned value without establishing its existence.

This is independent of whether an inserted element passed the new preservation check.

**Required correction:** Include operation-produced absence in the result proof. Element compatibility alone cannot establish a non-nullable result.

### Medium — R2.3. Checked suspended list schemas lose refinements during length-preserving operations

**Class** — F4, wrapper refinement preservation.

**Locations**

- `packages/metakit/src/artifactResultChecks.ts:15–28,61–86`
- `packages/metakit/src/artifactResult.ts:359–368,394–398`

`unwrapChecking` records whether any traversed wrapper contains checks, but returns only the innermost AST and a boolean.

`listMembers` subsequently uses:

```ts
(!checked || onlyLengthChecks(at.checks)) &&
  onlyLengthChecks(reader.checks)
```

When a refinement belongs to the suspended wrapper, both `at.checks` and `reader.checks` can be empty. `onlyLengthChecks(undefined)` returns true. The original refinement has disappeared from the decision.

**Minimal failing scenario**

```text
Source: Array(Int)
Target: Suspend(Array(Int)), checked to require first element > 0
Expression: arr.with(xs, 0, -1)
Runtime xs: [1]
Result: [-1]
```

The source and replacement satisfy the underlying array Schema. The resulting array violates the suspended refinement.

I independently reproduced the helper-level failure using the committed `unwrapChecking`, `onlyLengthChecks` and `listMembers` implementations in an isolated Node harness with minimal AST substitutes. A checked suspended wrapper returned one eligible list member.

This is a concrete defect in the new proof logic. Full Effect-backed decoder reproduction remains unverified.

**Required correction:** Preserve the checks themselves throughout unwrapping, or conservatively reject checked suspended wrappers where the proof cannot establish preservation.

### Low — R2.4. The recursive portable-record predicate still admits unstable values when used directly

**Class** — hostile-JavaScript boundary and predicate precision.

**Location:** `packages/metakit/src/artifactSchema.ts:133–174`

The recursive predicate establishes that each observed property value is portable. It returns the original object through `Schema.declare`, so a changing getter can invalidate that conclusion immediately.

**Minimal reproduction**

```ts
let reads = 0
const value = {
  get x() {
    return ++reads === 1 ? 1 : undefined
  },
}
```

I executed the committed predicate in isolation.

```text
predicate true
next read undefined
```

The public decoder's `boundJson` snapshot protects its normal ingress against this example. Consequently, I classify this as Low and distinguish it from a demonstrated public-decoder escape.

The declaration's standalone guarantee remains stronger than its implementation.

## 2. Round 1 closure assessment

The original Round 1 note labels the coverage finding F6 and discusses `PlainPortableRecord` separately. I assessed both.

| Finding | Assessment | Reason |
|---|---|---|
| F1 — hostile proxy array lengths | **Closed** | Primitive safe-integer validation and resource checking occur before traversal. Element reads remain protected. |
| F2 — non-nullable result proof | **Open** | Mixed nullable paths and operation-produced absence remain unproved. |
| F3 — composed element preservation | **Partially closed** | Insertions, replacements, unions and patches receive substantially better checks. Consumer absence and duplicated proof traversal remain concerns. |
| F4 — wrapper refinements | **Open** | Checked suspended lists can pass the length-preserving proof after losing their checks. |
| F5 — receiver-authority hydration | **Closed for inspected decoder path** | Missing receiver plans are rejected, mismatching descriptors fail, and failed canonicalization cannot establish equality. |
| F6 — regression coverage | **Substantially addressed** | H6, M3 and L4 now exercise the previously missing entry points or boundaries. New cases are still needed for the findings above. |
| Recursive portable-record predicate | **Partial** | Recursive value validation and cycle detection are present. Direct unstable getter inputs remain problematic. |

## 3. Rule 43 and seam assessment

**No confirmed numerical guard weakening.** I found no evidence in the inspected changes of raised budgets, census allowances, or decoder ceilings.

There are two structural issues relevant to the one-answer requirement.

### Parallel list-preservation proofs

`packages/metakit/src/artifactResult.ts:176–225,228–304` maintains separate `listAst` and `elementAst` traversals.

They share `callPreservesElement` and `patchPreservesElement`, which is an improvement. They still independently dispatch on list operations, handle `set.union` differently, and propagate transformed-source evidence separately.

`artifactDecode.ts:702–720` preferentially consumes one answer and falls back to the other. This creates a maintenance seam where future operations can acquire inconsistent proof semantics.

### Wrapper-check duplication

- `packages/metakit/src/artifactResultChecks.ts:31–48`
- `packages/metakit/src/writeHoldsJoin.ts:31–43`

`hasOuterWrapperCheck` and `hasWrapperChecks` independently traverse overlapping wrapper families. Their terminal behavior differs. The checked-suspension finding illustrates why wrapper obligations need a single representation and traversal, with consumers explicitly specifying which obligations they can discharge.

I would resolve these alongside R2.3 before granting Rule 43 and seam approval.

## 4. Verification performed

- Inspected the pinned Git commit, parent changes, Round 1 report, decoder implementation, supporting proof helpers and regression additions.
- Ran `git diff --check` against the commit and its parent. No whitespace errors were reported.
- Executed isolated, in-memory Node probes for the suspended-list helper and recursive portable-record predicate.
- Reviewed the additional H6, M3, L4 and F1–F5 regression coverage.

**Execution limitation:** The installed repository dependency `effect@4.2.0` returned `EPERM` when accessed. Full decoder execution, Vitest and mutation kills remain unverified. R2.1 and R2.2 are static control-flow findings.

The shared working tree contained unrelated changes, so I reviewed committed objects. No files, commits, branches or working-tree contents were changed.

## Final recommendation

**NEEDS WORK.** Keep the Artifact decoder reader review open. Prioritize the mixed-nullability proof, operation-produced absence, and suspended-wrapper preservation. Require regression tests and mutation kills for those cases before the next confirming review.