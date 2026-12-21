# Findings (fix required)

Commit `e44205f89` makes substantial improvements, but I would **not sign off on the decoder as sound**. I found three remaining Highs, two Mediums, and one Low. One High was independently reproduced against the committed implementation.

The original review's individual reproductions receive considerably better coverage. The underlying failure classes are not all eliminated.

## 1. Remaining findings

### High — F1. Array proxies can still escape the typed error channel

**Class:** Rule 35 / Row 298 — incomplete hostile-JavaScript snapshot boundary.  
**Location:** `artifactWire.ts:89–108`  
**Status:** Independently reproduced.

`boundJson` protects the read of an array's `length` with `try/catch`, but trusts the returned value as a number. The subsequent loop performs JavaScript coercion outside that protection.

I executed the committed `boundJson` implementation in isolation with proxy-backed arrays.

| Proxy-reported length | Observed result |
|---|---|
| `Symbol()` | Thrown `TypeError` |
| Object with throwing `valueOf()` | Thrown exception |
| `-1` | Silently copied as an empty array |
| `0.5` | Silently copied as a one-element array |

The first two escape the intended `ArtifactDecodeError` channel. The latter two demonstrate that the snapshot accepts malformed array metadata.

All three public decoders share this boundary.

**Required fix:** Validate the captured length as a primitive, nonnegative safe integer before comparison or iteration. Apply the resource bound before traversing the array. Add proxy cases to the existing H11 regression and mutation coverage.

---

### High — F2. Result proof still accepts nullable branches for non-nullable results

**Class:** H2 — incomplete result-schema proof.  
**Location:** `artifactResult.ts:355–365`, `artifactKinds.ts` (`joinKinds`).  
**Status:** Static control-flow finding.

The result checker still contains:

```ts
Lit: ({ value }) => value === null || valueFits(value, target) === true,
```

Meanwhile, `joinKinds` discards a null branch when joining it with a concrete kind.

Consequently, the following expression has an apparent successful proof against `Schema.Int`:

```text
If(true, null, 1)
```

- Kind inference produces `number`.
- The null branch succeeds unconditionally.
- The integer branch succeeds.
- Evaluation selects null.

The same proof is used recursively through `If`, `Match` and several operand-returning operations.

The new H2 tests address required record fields through their write holds. They do not establish that the general result proof respects nullability.

**Required fix:** Make absence admission explicit in the result proof, including the distinction between a nullable expression and a field whose write plan refuses absence.

---

### High — F3. Element inference trusts list transformations without proving their inserted values

**Class:** H7/H9 — propagation of an unproved intermediate Schema.  
**Location:** `artifactResult.ts:107–185,286–287,372–404`; `ops/arrOps.ts:127–137`; `ops/arrAt.ts:38–50`.  
**Status:** Static control-flow finding.

`elementAstOf` follows the first argument of operations in `keepsList`, including `arr.append` and `arr.with`.

The result proof for `arr.at` then checks only that inferred element Schema. It does not establish that the intervening operation preserves it.

Consider a receiver with `xs: Schema.Array(Schema.Int)` and this wire expression:

```text
arr.at(arr.append(xs, "wrong"), 0)
```

For an empty `xs`, the potentially returned element is the appended string. The decoder's element proof follows `xs` and establishes `Int` without visiting the inserted value.

The direct `arr.append` result check does validate the inserted value. That check is skipped when `arr.at` consumes the transformed list.

The same structural issue reaches consumers of inferred fold-element Schemas. `Rows.patch` also inherits the source element Schema while its replacement expressions are only checked for field-name validity during rebuilding.

**Required fix:** Establish the element-preservation proof once, before a transformed list can supply an element Schema to another reader. Cover `arr.at`, folds, patches and nested list operations with composed negative tests.

---

### Medium — F4. Wrapper refinements can still disappear during result validation

**Class:** H2/H9 — inconsistent enforcement of Schema checks.  
**Location:** `artifactResult.ts:20–28,42–53,263–278`; `artifactKinds.ts:25–35`.  
**Status:** Static inspection.

The new `uncheckedListMembers` correctly refuses checked list wrappers. Other proof paths remain inconsistent.

- `acceptsAny` accepts `Unknown` and `Any` without inspecting their checks.
- `valueFits` descends into union members without first accounting for checks on the union itself.
- `openSuspend` reconstructs a changed union using `new SchemaAST.Union(types)`, dropping the original union's metadata and checks.

A useful regression would decode a literal that satisfies a union member while failing a refinement attached to the union.

This is the same structural class as H9. The current fix covers selected list operations while other readers still discard obligations.

---

### Medium — F5. Hold hydration can still fall back from receiver agreement to descriptor interpretation

**Class:** H1/H3/H4 — receiver authority and representation identity.  
**Location:** `artifactDecode.ts:300–411`; `writeHoldsCodec.ts:22–48,374–525`.  
**Status:** Static inspection, residual risk requiring a confirming runtime probe.

The new descriptor validator is a meaningful improvement. It checks allowed keys, optional flags, absence forms, duplicate fields and variant tags.

However, `hydrateHoldPlan` still permits the following sequence:

1. Validate a descriptor structurally.
2. Use an expected receiver plan if its descriptor agrees.
3. Otherwise hydrate the supplied descriptor independently.

The final `recordFits` check protects several root-result cases. Subexpressions and unconstrained targets do not necessarily receive that same proof.

Additionally, `descriptorKey` converts canonicalization failure into the shared key `''`. A failed canonicalization should never establish identity or agreement between two plans.

I did **not** reproduce a second concrete composite-key collision. The original H4 case has a credible fix and a targeted regression. The remaining concern is that structural validity and receiver agreement are still separate, with an executable fallback.

**Required fix:** Make failed canonicalization an explicit refusal. Establish which contexts permit independent hydration and require receiver agreement everywhere a decoded hold grants Schema-backed behavior.

---

### Low — F6. Several regression titles overstate executable coverage

**Class:** Tests must demonstrate the claimed behavior.  
**Location:** `soundness-artifact-decoder-review.test.ts:368–424,898–913`.

- H6 names both `decodeExpr` and `decodeBundle`, but the test exercises `decodeExpr`.
- M3 names both `decodeExpr` and `decodeForSchema`, but the test exercises `decodeExpr`.
- L4 tests the string-length floor without directly establishing the depth-boundary equivalence.
- H9 exercises several list transformations without covering every operation named in the original finding.

Shared implementations provide useful indirect coverage. The missing entry-point and composition cases matter because the bundle and expression reconstruction paths differ.

## 2. Original findings inventory

These assessments distinguish the original reproduction from closure of its broader class.

| ID | Assessment | Regression coverage |
|---|---|---|
| H1 | Partial — residual hold authority concern | Yes |
| H2 | Partial — general nullability proof remains unsound | Yes, record cases |
| H3 | Original case addressed | Yes |
| H4 | Original collision addressed | Yes |
| H5 | Coupled candidate validation appears correct | Yes |
| H6 | Raw narrowed forms restored | Partial, bundle missing |
| H7 | Partial — intermediate element proof remains incomplete | Yes, selected sources |
| H8 | Branch ordering corrected | Yes |
| H9 | Partial — direct checks improved, composition remains unsound | Partial |
| H10 | Bundle now runs `callsProblem` | Yes |
| H11 | **Open — proxy defect reproduced** | Partial |
| M1 | Ordinary non-plain examples addressed | Yes |
| M2 | Narrowing-aware label validation added | Yes |
| M3 | Suspend traversal improved, wrapper preservation incomplete | Partial |
| M4 | Winning candidate supplies `PathNode.set` | Yes |
| M5 | Named malformed descriptor cases addressed | Yes |
| M6 | Declared field and closed-struct checks added | Yes |
| L1 | Empty `requires` rejected | Yes |
| L2 | Documentation corrected | Documentation inspection |
| L3 | Unused export removed | Source inspection |
| L4 | Limits aligned in source | Partial |

**Answer to the first review question:** No. The commit addresses many original examples, but I cannot confirm clean closure of all 21 findings.

## 3. Rule 43 and Row 298 assessment

### No confirmed numerical guard weakening

I found no evidence of:

- Increased census allowances.
- Increased mutation budgets.
- Increased application-level node or depth ceilings.
- Deleted regression suites.
- Disabled pre-existing validation gates.

The `absence-boundary.test.ts` change removes an obsolete `SchemaAST.isOptional` allowance. That tightens the census.

The version-key table changes record new hashes with unchanged-version explanations. Those are visible acknowledgements of changed implementation inputs. I did not independently verify each downstream semantic-equivalence claim.

### Changes requiring scrutiny

| Change | Assessment |
|---|---|
| Bundle string floor of 80 and depth offset of `-3` | Intentional L4 alignment with expression decoding. No demonstrated budget evasion. |
| Existing mutation specifications rewritten | Generally consistent with changed implementation anchors. Mutation effectiveness remains unverified. |
| `PlainPortableRecord` declaration predicate | Claims the complete portable-record type after checking only plain-object identity. Downstream Schema decoding supplies additional validation, but the predicate itself overstates its proof. |
| Array length asserted through `ReadonlyArray<unknown>` | The assertion leaves an actual runtime assumption unchecked, demonstrated by F1. |
| Descriptor canonicalization fallback | Quiet failure can participate in identity comparisons, contrary to the project's guard guidance. |

**Rule 43 verdict:** No confirmed census or numerical-budget manipulation. I would withhold full compliance approval because of the unchecked runtime assumptions and incomplete proof paths.

**Row 298 verdict:** Partial compliance. Coupled path candidates and shared hold compatibility are improvements. The hostile-JavaScript boundary and preservation of intermediate Schema obligations remain incomplete.

## 4. Verification performed

### Executed

- Inspected the committed Git objects and parent diff for `e44205f89`.
- Reviewed all requested decoder modules and the regression test file, together with relevant supporting code, mutation changes and census changes.
- Ran `git diff --check` against the commit and its parent. No whitespace errors were reported.
- Executed the committed `boundJson` implementation in an isolated, in-memory Node.js harness and reproduced F1.

### Static inspection only

- Remaining soundness findings and closure assessments.
- Semantic effectiveness of the rewritten mutation specifications.
- Complete runtime agreement between expression and bundle reconstruction.

### Execution limitation

The workspace is read-only and contains unrelated changes from other sessions. I used committed source objects for the review. The installed Effect dependency was inaccessible under the filesystem permissions, preventing an end-to-end decoder run, Vitest execution and mutation verification.

No files, branches, commits or working-tree contents were changed.

## Final recommendation

**Findings (fix required).** Reopen H11 and the broader H2/H7/H9 soundness classes. Prioritize the shared ingress boundary and the result proof for composed expressions. Require independently executed regressions and mutation kills before confirming closure.