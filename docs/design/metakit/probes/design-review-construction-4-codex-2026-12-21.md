# Verdict — Adopt with changes

**Round 4 does not clear the implementation gate.** The construction design has substantially improved, but the two Round 4 documents still prescribe incompatible executable semantics. Runtime authenticity and journal persistence also retain structural gaps.

I found **3 High, 2 Medium and 1 Low** remaining findings. The overall architecture should stand.

Reviewed against working-tree HEAD `b2f8f82e3`, including the current shared-tree source changes.

## 1. Round 3 amendment disposition

| Amendment | Verdict | Remaining concern |
|---|---|---|
| R3-H1 — Closed intermediate obligation algebra | Partial | Sealed intermediate representations are specified, but runtime construction authority remains forgeable. |
| R3-H2 — Whole-state inventory and persistence | Partial | Inventory substantially complete. Persisted-to-live recovery and installed-write agreement remain underspecified. |
| R3-H3 — Shared Item 75/76 contract | **Open** | Direct contradictions in refusal timing, representation names and provenance. |
| R3-M1 — Runtime ownership | **Open** | Private-slot membership does not establish authorized construction. |
| R3-M2–M5 — Type-level contracts | Partial | Binder, path-mode and codec designs improved. Payload policy enforcement needs one correction. |
| R3-L1–L3 — Precision and fingerprint law | Partial | Fingerprint direction corrected. Occurrence exactness is overstated, and source-status observations have aged. |

## 2. Remaining findings

### R4-H1 — Item 75 and Item 76 still disagree on executable refusal order

**Severity — High**  
**Root-cause class — Competing semantic specifications, Rule 47**

Evidence from [construction §2.3](docs/design/metakit-construction-DESIGN.md#L423), [construction §4.4](docs/design/metakit-construction-DESIGN.md#L732), [pipeline §2.1](docs/design/metakit-step-pipeline-DESIGN.md#L129) and [pipeline §7.5](docs/design/metakit-step-pipeline-DESIGN.md#L740).

Item 75 explicitly states that every executable `Impossible` refuses at `Variant` and zero such refusals occur at `Hold`.

Item 76 explicitly requires `Impossible(UnsupportedDestination)` at `Hold`, unless declined by the build profile.

The conflict is observable.

| Scenario | Item 75 | Item 76 |
|---|---|---|
| Unsupported destination with missing parent | No executable unsupported-destination case | `MissingParent` wins |
| Unsupported destination with present parents | Build/profile refusal | Runtime `Hold` refusal permitted |
| Impossible union variant | `Variant` | `Variant` |

Item 76's adversarial cases 26 and 27 explicitly require behavior that Item 75 excludes.

**Required amendment:** Establish whether `UnsupportedDestination` can exist in an executable definition. If it can, retain its separate reason and `Hold` timing. If it cannot, establish that invariant across reference construction, loading and lowering, then remove the contradictory pipeline cases. Both documents must consume the same decision.

### R4-H2 — Runtime private brands establish membership without establishing construction authority

**Severity — High**  
**Root-cause class — Forgery and hostile-JavaScript boundary, Row 298**

Evidence from [construction §1.4](docs/design/metakit-construction-DESIGN.md#L100), [§3.1](docs/design/metakit-construction-DESIGN.md#L451), [§3.4](docs/design/metakit-construction-DESIGN.md#L585) and [decision 293](docs/design/metakit/decisions/293.md).

The new defensive snapshots and private-slot checks are valuable. The remaining problem is the claim that type-only barrel exports keep constructors unavailable to JavaScript callers.

An instance of an ordinary JavaScript class exposes its constructor through its prototype. TypeScript's private constructor restriction is erased. Calling the recovered constructor creates an instance with genuine private slots.

I confirmed this behavior with a standalone JavaScript probe modeling the documented `Binder` declaration. The private-membership predicate accepted the independently constructed instance.

The affected design class includes `Binder`, `RootAdmission`, `OwnedObligation`, `TransitionPart`, `BoundWrite`, executable transitions and `Recording`.

For example, `RootAdmission` currently specifies a constructor accepting an `OwnedObligation` without establishing `at.length === 0` inside that constructor. A private-slot check alone cannot establish that invariant.

**Required amendment:** Specify an actual runtime construction capability or equivalent maker-owned identity mechanism for every controlled product. Ensure unauthorized constructor invocation cannot produce an accepted product. Extend the hostile-JS matrix beyond spread, cloning and alias mutation to cover constructor recovery.

This finding also prevents unconditional closure of R3-H1 and R3-M3.

### R4-H3 — Journal persistence still lacks a complete recovery and replay agreement contract

**Severity — High**  
**Root-cause class — Representation boundary and independently reconstructed state**

Evidence from [construction §1.6](docs/design/metakit-construction-DESIGN.md#L257), [journalOps.ts](packages/metakit/src/journalOps.ts#L385), [journalVerify.ts](packages/metakit/src/journalVerify.ts#L351) and [journalRedactNormalize.ts](packages/metakit/src/journalRedactNormalize.ts#L1).

Round 4 correctly removes the proposed second independent reconstruction of the committed head. It also distinguishes live admission from persisted-state validation.

Two obligations remain.

**Recovery.** The design permits persisted markers or normalized absence while acknowledging that persisted values differ from live `Redacted` values. The recovery row subsequently promises an admitted live state without specifying the conversion that establishes it.

The existing source explicitly normalizes wire markers to Schema-valid absent values. The design needs to identify exactly which normalized representation is persisted, which is accepted by live admission and when recovery refuses.

**Installed-write agreement.** `Journal.install` commits both a persisted head and sanitized boundary writes. `Journal.verify` independently reconstructs the boundary from those writes. Validating the committed head alone does not establish that reconstruction agrees with it.

The missing law is:

```text
persist(admit(applyObserved(liveBefore, writes)))
  ≡
normalize(applyObserved(persistedBefore, sanitize(writes)))
```

Equality must use the journal's defined persistence equivalence, with writes snapshotted once at ingress.

**Required amendment:** Define the recovery conversion and require the installed-boundary agreement law. Add a mutation where both reconstructed states satisfy their respective schemas but disagree in a non-redacted field. Verification must detect the divergence.

### R4-M1 — The shared write and refusal representations remain inconsistent

**Severity — Medium**  
**Root-cause class — Parallel representation and seam drift**

Evidence from [construction §4.3–4.4](docs/design/metakit-construction-DESIGN.md#L655), [pipeline §2.1](docs/design/metakit-step-pipeline-DESIGN.md#L91) and [pipeline §2.7](docs/design/metakit-step-pipeline-DESIGN.md#L390).

| Contract | Item 75 Round 4 | Item 76 Round 4 |
|---|---|---|
| Bound write | `BoundWrite` | `CompiledWrite` |
| Scheduled wrapper | `BoundWriteStep` | `ScheduledWrite` |
| Nested provenance | `nestedProvenance` | `nested` |
| Stage | `site.stage` | Described as `stage` |
| Expression provenance | Discriminated `site.part` and stage | `exprSite` |
| Completion | No concrete `StepCompletion` declaration in the reviewed construction note | Claims Item 75 owns its authoritative definition |

Some differences could be reconciled as naming changes. The documents currently claim verbatim agreement, and the expression-site representations differ structurally.

**Required amendment:** Publish the shared declarations in one authoritative section, including `StepCompletion`. Have Item 76 reference those declarations directly. Remove its competing field inventory and update its examples, seam tables and adversarial matrix.

### R4-M2 — Payload-policy coverage and occurrence exactness are overstated

**Severity — Medium**  
**Root-cause class — Type-level guarantees exceeding structural TypeScript enforcement**

Evidence from [construction §4.3](docs/design/metakit-construction-DESIGN.md#L655).

The `IsValidVariantPolicy` partition is a meaningful improvement. Two details remain.

- `ExactEmpty = Readonly<Record<PropertyKey, never>>` rejects populated payloads, but its `keyof` is `PropertyKey`. It cannot simultaneously serve as a zero-key source representation for the proposed `keyof Src` partition without explicit normalization.
- A discriminated `OccurrenceSite` requires the appropriate mandatory fields, but ordinary structural assignment through a variable can retain additional fields. The claim that a guard site carrying a write substage is categorically a compile error is too strong.

The payload partition also needs an explicit connection to every applicable projection. A standalone assertion demonstrating `Unwritable` coverage does not establish that every projection instantiates the policy.

**Required amendment:** Define normalized payload keys for empty variants, require policy coverage through a mapped projection contract or exhaustive assertion census, and distinguish required-field discrimination from exact-object enforcement. Retain serialized-output checks.

### R4-L1 — Source-progress wording needs a dated baseline

**Severity — Low**  
**Root-cause class — Documentation provenance**

[Construction §1.1](docs/design/metakit-construction-DESIGN.md#L29) substantially resolves R3-L1 by naming historical commits.

However, the description of `transitionAssemble.ts` as containing uncommitted interim work has aged. The reviewed HEAD contains subsequent committed changes to that file, with its latest affecting commit reported as `87f2a7372`.

Label the working-tree observation with its historical baseline or refresh the table against the current committed implementation.

## 3. Item 75 §4.4 alignment verdict

Of the six expressly enumerated shared contracts, **two are aligned and four remain unresolved**.

| Shared contract | Result |
|---|---|
| Root admission at `at: []` | **Aligned** |
| Absence disposition and residual Schema obligations | **Aligned** |
| Impossibility timing | **Contradiction** |
| Bound write and scheduling representation | **Mismatch** |
| Nested provenance field | **Mismatch** |
| Occurrence site and expression indices | **Partial agreement** |

The root-placement and absence repairs should stand. In particular, neither reader should recover the former `fits` shortcut.

## 4. Row 298 adversarial review and Rule 47

| Fixed question | Verdict | Reason |
|---|---|---|
| Forgery and hostile JS | **Fail** | Runtime constructor authority remains unestablished. |
| Transform composition | **Partial** | Intermediate obligations and codec preservation are substantially specified. Authenticity remains a prerequisite. |
| Seam duplication | **Fail** | The two designs still assign incompatible meanings to executable impossibility and refusal provenance. |
| Wire surface | **Partial** | Pure-data ownership and receiver verification are appropriate. Journal representation agreement and payload-policy completeness remain open. |

The proposed five-seam organization should remain. Its reader coverage is substantially improved, including the distinction between shared metadata and execution copies owned by Item 76.

The claim of zero new independent semantic copies is premature while the two specifications disagree.

## 5. Amendments confirmed as sound

The following changes adequately address their Round 3 concerns at design level.

- Distinct executable, intermediate and projected transition representations.
- Separation of live `Check` from `PortableCheck`.
- Root-only machine admission with additional arm-local obligations.
- Explicitly unverified History and Journal replay results.
- Mode-preserving `Path` signatures and separate logical and storage reads.
- Retained live codec capability and separate encoding and decoding service extraction.
- Row 296's one-way fingerprint compatibility law, consistent with [the equality design](docs/design/metakit-equality-congruence-DESIGN.md#L167).
- Decision 293 C and D remaining conditional on Row 297's representative probe.

## 6. Verification performed

**Static inspection**

- Reviewed the Round 3 findings and Round 4 construction and pipeline contracts.
- Inspected decision 293, Row 298, the MetaKit plan, the equality fingerprint law and relevant seam-map material.
- Compared the proposed contracts with relevant transition, journal, verification and redaction source.
- Checked Git status, current HEAD and relevant source history.

**Executed behavioral check**

- Ran an isolated JavaScript private-brand and constructor-recovery probe. It confirmed that the documented private-membership pattern accepts an independently constructed instance.

**Not executed**

- Repository typechecks, Vitest, mutations, builds or CI.
- The design's external `tsrs` scratch probes. The reported 44 negative assertions were not independently reproduced.

No files were modified. No `tsc` invocation was performed.

## 7. Final recommendation

Retain the architecture and make one focused amendment covering R4-H1–H3 and R4-M1–M2. Correct the historical source-status wording alongside it.

The next confirming review should require a single executable-contract comparison, runtime construction-authority evidence, and the journal persistence agreement law.

**Final verdict — Adopt with changes. Item 75's implementation gate remains closed.**