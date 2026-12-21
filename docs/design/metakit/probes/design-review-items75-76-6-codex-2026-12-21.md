## Round 6 verdicts

| W12 item | Verdict | Remaining findings |
|---|---|---|
| **75 — Correct by construction** | **Adopt with changes** | 1 Medium |
| **76 — One step pipeline** | **Adopt** | 1 previously tracked Low |

Reviewed committed HEAD `79c2f00305590399f57601ac59fb15b6ea562079` against Round 5 at `868c826c5`. The 12 shared-contract agreements remain intact. No outstanding High findings.

## 1. Round 5 findings

| Finding | Round 6 assessment |
|---|---|
| R5-H1 — Journal persistence | Substantively resolved. One narrower cache-representation issue remains. |
| R5-M1 — Prototype replacement | **Closed** |
| R5-M2 — Cross-class slot ownership | **Closed** |
| R5-L1 — Companion records | Appropriately tracked for the approval commit |

## 2. Static inspection

### Item 75 — R5-H1

The [construction design §1.6](docs/design/metakit-construction-DESIGN.md#L295) and [Decision 293](docs/design/metakit/decisions/293.md#L14) now agree on the persistence admission kernel.

| Producer or recovery path | Coverage |
|---|---|
| `Journal.open` | ✓ |
| `append` / `ExtendHead` | ✓ |
| `appendRaw` | ✓ |
| `ExtendAndCheckpoint` | ✓ |
| Explicit `checkpoint` | ✓ |
| `install` | ✓ |
| `migrate` | ✓ |
| `readHead` cached and replayed states | ✓ |

`journalPersistedEqual` is unambiguous. Both canonical encoded equality and `sameInMemoryRedacted` are mandatory, matching the existing comparison in [journalVerify.ts:380–382](packages/metakit/src/journalVerify.ts#L380).

The design correctly separates installed-segment agreement from independently cached-head agreement. `verifyDecoded` checks segment boundaries, while full-store `verify` additionally checks the cached head.

All three requested mutations are present.

| Mutation | Design entry |
|---|---|
| Admitted live append whose scrubbed state violates a refinement | [#14](docs/design/metakit-construction-DESIGN.md#L1036) |
| Sanitization changes an independently admissible non-redacted field | [#4](docs/design/metakit-construction-DESIGN.md#L1026) |
| Valid installed boundary with divergent cached head | [#15](docs/design/metakit-construction-DESIGN.md#L1037) |

### R6-M1 — Optional cached-head representation

**Severity — Medium**  
**Structural root-cause class — Representation mismatch at a validation boundary.**

[Construction design §1.6](docs/design/metakit-construction-DESIGN.md#L336) specifies `admitPersistedHead(machine, snapshot.headState)` during full-store verification.

However, [journalTypes.ts:144–145](packages/metakit/src/journalTypes.ts#L144) declares `headState` as `Option.Option<unknown>`, explicitly permitting `None` for a cold-loaded journal. Existing [readHead](packages/metakit/src/journalOps.ts#L137) recognizes that distinction.

The proposed expression passes the Option container to state admission. It also leaves legitimate cache absence unspecified.

**Required amendment**

- On `Some(head)`, admit `head` and compare it with the final verified normalized state.
- On `None`, retain successful segment verification without reporting a cached-head mismatch.
- Apply the same explicit unwrapping rule to recovery.
- Include a cold-store `None` fixture and a matching `Some(head)` positive fixture alongside mutation #15.

This is a localized contract correction. The persistence architecture stands.

### Item 75 — R5-M1

**Closed.** [§3.4](docs/design/metakit-construction-DESIGN.md#L677) establishes complementary protections.

- Static prototype freezing prevents descriptor replacement before publication.
- `BoundWrite` and `PathNode` expose canonical frozen own data without overridable getters.
- `freezeWritePlanKind` and `freezeVariantResult` explicitly cover nested mutable inputs.
- The hostile-JavaScript requirements include prototype-descriptor replacement.

Decision 293 preserves these obligations. The original frozen-instance/mutable-prototype divergence is addressed.

### Item 76 — R5-M2

**Closed.** The [lexical ownership protocol](docs/design/metakit-step-pipeline-DESIGN.md#L59) is realizable in JavaScript.

Each extractor accesses private fields inside its declaring class's lexical scope. Cross-class consumers compare extracted identities, avoiding the Round 5 private-field `TypeError`.

The protocol enforces both coordinate sets.

- Write slots require `(planId, writeIndex)`.
- Emit slots require `(planId, emitIndex, fieldIndex)`.

The binding and scope invariants reinforce consumer-side checks. [Case 39](docs/design/metakit-step-pipeline-DESIGN.md#L880) now requires successful same-plan consumption and rejection of authentic swapped fields within one emit. Its unconditional-throw mutation prevents a vacuous negative-only implementation.

[Decision 297](docs/design/metakit/decisions/297.md#L11) agrees.

### R5-L1 — Companion records

**Low — Documentation synchronization.** The approval-commit work is explicitly retained in [§12](docs/design/metakit-step-pipeline-DESIGN.md#L1013). No additional design amendment is needed.

## 3. Executed checks

| Check | Result |
|---|---|
| Committed Round 5 → Round 6 diff and whitespace inspection | Passed |
| Independent JavaScript same-plan write and emit consumption | Passed |
| Wrong write index and unrelated plan | Rejected |
| Wrong emit index and same-emit swapped field | Rejected |
| Cross-class object, spread and prototype-only impostor | Rejected |
| Frozen-prototype descriptor replacement | `TypeError` as intended |

The runtime checks used an independent minimal V8 model. Local Node execution was blocked by Volta directory permissions. I did not reproduce the authors' reported 21-assertion probe, execute repository tests, or run mutation suites. The mutation assessments above establish design coverage.

## 4. Recommendation

**Item 75 — Adopt with changes.** Resolve R6-M1 with the explicit optional-cache contract and positive fixtures. No architectural redesign is warranted.

**Item 76 — Adopt.** The remaining Round 5 ownership defect is resolved. Its existing dependency on Item 75 approval and the other Gate 0 prerequisites remains in force.

No files were changed, staged, committed or pushed.