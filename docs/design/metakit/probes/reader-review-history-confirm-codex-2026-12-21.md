# Findings (fix required)

**Commit `8c4b4b48d` is not ready for soundness sign-off.** The fixes substantially improve the codec, but the hostile-JavaScript boundary, write validation, verification immutability, and wire compatibility still have material gaps.

I found **5 Highs, 3 Mediums, and 2 Lows** through static inspection. Runtime confirmation was blocked by dependency access permissions, so these counts describe review findings, not executed reproductions.

## High findings

### H1 — Encode still permits defects and repeated reads

**Class:** Row 298 / Rule 35 — incomplete ingress snapshot.

[historyEncode.ts:140–190](packages/metakit/src/historyEncode.ts#L140), [206–217](packages/metakit/src/historyEncode.ts#L206), [304–454](packages/metakit/src/historyEncode.ts#L304)

The initial `try` reads `_tag`, `format`, `mode`, and `start`. Subsequent processing continues reading the original history.

- `Match.valueTags(history, ...)` reads the discriminant again.
- Every variant reads `h.mode` and `h.format` again.
- `h.entries`, invariants, expectations and command properties are accessed outside the initial exception boundary.
- `cmd.arm` is read separately for lookup, authorization, serialization and outcome handling.

A throwing `entries` getter can therefore produce an Effect defect. A changing `mode` getter can make authorization use one mode and serialization emit another.

The regression at [soundness-history-review.test.ts:684](packages/metakit/test/soundness-history-review.test.ts#L684) exercises throwing getters **inside Raw payloads**, leaving the enclosing history unchecked.

**Required fix:** Snapshot the complete input once through a schema-aware ingress boundary. All authorization, validation, encoding and hashing must consume that snapshot.

### H2 — Verification restoration makes the certificate history mutable

**Class:** Row 298 — representation transforms discard an existing guarantee.

[historyRecord.ts:479–561](packages/metakit/src/historyRecord.ts#L479), [historyVerify.ts:77–81](packages/metakit/src/historyVerify.ts#L77), [historyTypes.ts:291–301](packages/metakit/src/historyTypes.ts#L291)

`verifySegment` now calls `restoreSnapshottedHistory` after `snapshotHistory`.

The original snapshot freezes its reconstructed records and arrays. Restoration subsequently creates ordinary mutable objects and arrays using spreads and `.map()` whenever state or arm schemas contain a restorable declaration.

`brandVerified` freezes the certificate's outer object and retains the restored history by reference.

Consequently, a history involving `BigDecimal` or `Schema.Class` can acquire mutable entries after verification. The stored hash remains unchanged when those entries are modified.

**Required fix:** Integrate schema-aware restoration into the immutable snapshot constructor. Test mutation of the resulting certificate's history, entries, commands and writes.

### H3 — Keyed writes lack domain-key and row-key validation

**Class:** H6 — incomplete write-place validation.

[historyFlow.ts:153–170](packages/metakit/src/historyFlow.ts#L153), [244–273](packages/metakit/src/historyFlow.ts#L244), [historyCodec.ts:53–103](packages/metakit/src/historyCodec.ts#L53), [transitionObserveSchema.ts:95–100](packages/metakit/src/transitionObserveSchema.ts#L95)

The new validation checks the declared key **field**, but `ObservedKey.value` is accepted through the generic `KeyJson` schema.

I found no corresponding validation that:

- The supplied key conforms to the declared key's domain.
- A `keyed-insert` row's actual key equals the accompanying observed key.
- A keyed-field operation preserves the collection's key identity.

For example, an integer-keyed collection can receive an observed removal whose key value is a string. A keyed insertion can carry a valid row whose ID differs from the operation's ID.

**Required fix:** Resolve a typed keyed-write descriptor once, and use the collection's existing key codec and identity rules for every keyed variant.

### H4 — Union write resolution silently chooses one field schema

**Class:** H6/H8 — lossy schema traversal.

[historyEscape.ts:71–110](packages/metakit/src/historyEscape.ts#L71), [historyFlow.ts:176–218](packages/metakit/src/historyFlow.ts#L176)

`pickUnionField` returns one matching non-redacted branch. It discards the other matching schemas.

For a union containing these two variants:

```ts
Schema.Struct({ kind: Schema.Literal('A'), value: Schema.String })
Schema.Struct({ kind: Schema.Literal('B'), value: Schema.Int })
```

Resolving the `value` write path selects `Schema.String` when the first variant comes first. An honest numeric write for variant B can consequently fail validation.

`childElementAst` preserves multiple element alternatives, while `childFieldAst` collapses them. This is a remaining disagreement between sibling traversal operations.

**Required fix:** Preserve the applicable alternatives through path resolution, including their redaction obligations. Test both union orders, nested fields, optional fields and keyed rows.

### H5 — The wire-version exception makes an unsupported compatibility claim

**Class:** Rule 43 — version guard exception without established compatibility.

[test/version-keys.table.ts:988–994](packages/metakit/test/version-keys.table.ts#L988), [historyRedact.ts:345–366](packages/metakit/src/historyRedact.ts#L345)

The new version-table entry claims every history written by the old encoder decodes to the same entries and hashes identically. Its explanation says non-finite numbers previously encoded as `null`.

The original review's H5 evidence establishes that the previous Effect number codec also used `"NaN"`, `"Infinity"` and `"-Infinity"` strings. The replacement wire schema accepts finite numbers and structured non-finite tokens.

Old number-only histories containing those strings therefore need explicit compatibility treatment. Number/string unions introduce an additional ambiguity that cannot be resolved through an unconditional conversion.

**Required fix:** Exercise frozen fixtures generated by the parent commit against the new decoder and hasher. Establish an honest compatibility policy or version the changed format. The current `unchanged` justification is insufficient.

## Medium findings

| Finding | Structural cause | Evidence |
|---|---|---|
| **M1 — Whole-value validation is disabled too broadly** | Guard exceptions applied to entire schema trees | [historySchema.ts:141–182](packages/metakit/src/historySchema.ts#L141) disables `checkOfType` and `holdsOnlyDeclared` whenever a raw `ReadonlySet` occurs anywhere. Write codecs also pass `strict = false`. Unrelated sibling fields lose those checks. |
| **M2 — Raw encoding retains non-plain executable objects** | Incomplete JSON boundary | [historyEscape.ts:283](packages/metakit/src/historyEscape.ts#L283) returns non-plain objects unchanged. [historyEncode.ts:40–95](packages/metakit/src/historyEncode.ts#L40) preserves some original objects and prototypes. Inherited `toJSON` behavior can survive into final serialization. |
| **M3 — Restoration omits emitted values** | Duplicate, incomplete representation traversal | [historyRecord.ts:502–553](packages/metakit/src/historyRecord.ts#L502) restores writes and command data, but leaves admitted outcome emissions and `Expect.admitted` emissions untouched. The existing snapshot plain-clones Class and BigDecimal values, so these cases require additional fidelity coverage. |

## Low findings

- **L1 — A second schema path remains.** [historySchema.ts:535–555](packages/metakit/src/historySchema.ts#L535) retains mutable builder registration and a fallback returning the raw machine schema through a cast. The public `History.schema` export uses the unified implementation, but internal callers still depend on module initialization order. Remove the fallback or establish that no answering reader can reach it.

- **L2 — Restoration can silently fall back.** [historyRecord.ts:388–407](packages/metakit/src/historyRecord.ts#L388) catches failed Class reconstruction and returns the plain fallback. This obscures the original failure and allows a value with lost runtime identity to continue through verification.

## Original finding disposition

### Highs

| Original | Disposition | Assessment |
|---|---|---|
| H1 | Partial | Public schema delegates to the shared codec. Internal fallback and encode ingress remain. |
| H2 | Addressed statically | Keyed decoding invokes the genuine builder and handles refusal. |
| H3 | Partial | Per-AST write codecs added. Snapshot restoration introduces separate fidelity and immutability problems. |
| H4 | Partial | Shared emitted-list codecs are present. Verification restoration misses emitted declarations. |
| H5 | Partial | Typed tokens address string collisions for new data. Legacy compatibility remains unresolved. |
| H6 | Open | Key identity and union target validation remain incomplete. |
| H7 | Addressed statically | Portable finite checks cover generated metadata, including negative zero. |
| H8 | Partial | Option traversal and internal `value` rejection improved. Union field selection remains lossy. |
| H9 | Open | Payload guards improved. Whole-history getters, repeated reads and executable non-plain objects remain. |
| H10 | Partial | Decode refuses redacted expressions and verification checks invariant taint. Encode still accepts those expressions, and post-predicate evaluation needs equivalent taint coverage. |

### Mediums and Lows

| Original | Disposition |
|---|---|
| M1 | Partial — whole-value checking has broad exclusions. |
| M2 | Addressed for the tested ordinary Raw `Redacted` case. |
| M3 | Addressed statically — recorded arm and refusal checks added. |
| M4 | Addressed statically — witness arm and refusal-place checks added. |
| M5 | Partial — substantial consolidation, with remaining parallel traversal and restoration logic. |
| M6 | Addressed statically — emitted-schema construction errors propagate. |
| M7 | Addressed statically — generated metadata and unknown-arm errors improved. |
| L1 | Addressed — original unused exports removed. |
| L2 | Documentation follow-up remains outside the code-level fixes. |
| L3 | Boundary fixtures added. The inventory correction remains outstanding. |
| L4 | Addressed statically — structured comparisons use canonical or field-aware equality. |

## Rule 43 assessment

**I would withhold Rule 43 approval.**

The two downward ratchets are legitimate:

- [value-printers-census.test.ts](packages/metakit/test/value-printers-census.test.ts) removes `historyRecord.ts` from the independent replacer list.
- [seams.md](packages/metakit/docs/seams.md) removes the corresponding independent implementation.

`historyRecord.ts` now imports the shared sanitizer. I found no raised numerical census, budget or ceiling in those changes.

The remaining concerns are:

1. The history version-key exception claims compatibility that the changed numeric wire representation does not establish.
2. Whole-value validation is conditionally disabled for complete schema trees.
3. The raw-schema fallback preserves a parallel path through a type assertion.
4. Restoration reconstructs values after the immutable snapshot boundary and loses its guarantees.

Adding a cast alone does not establish a Rule 43 violation. Here, the concern is where the assertion or exception allows an unestablished runtime guarantee to pass through.

## Verification record

**Executed**

- Inspected the pinned commit, parent diff, changed-file statistics and requested source files.
- Reviewed the original reader-review findings, relevant plan rules, Row 298, regression tests and neighboring snapshot, certificate and observed-write implementations.
- Compared the requested History source files against the working checkout to avoid attributing later changes to the reviewed commit.

**Blocked**

- A direct Node/tsx runtime probe failed because the installed Effect dependency was inaccessible in the read-only environment.
- I did not independently execute Vitest, mutations, typechecking or the repository gates.
- The commit's reported 22/22 killed mutations remain author-reported evidence.

No files, index entries, branches or commits were changed.

**Recommendation:** Keep the review open. Resolve the five High findings and add executable regression coverage for each before requesting another confirming review.