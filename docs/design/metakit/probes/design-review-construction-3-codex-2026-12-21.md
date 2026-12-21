# W12 Item 75 — Round 3 confirming design review

| | |
|---|---|
| **Reviewer** | Codex |
| **Date** | 2026-12-21 |
| **Note reviewed** | `docs/design/metakit-construction-DESIGN.md` |
| **Decision reviewed** | `docs/design/metakit/decisions/293.md` |
| **Revision reviewed** | `e653971e0` |
| **HEAD** | `e653971e0` |
| **Previous verdict** | Rework |
| **Verdict** | **Adopt with changes** |

## 1. Executive summary

Round 3 resolves the principal architectural objections from Round 2. The separation of absence storage from proof of admission is sound. The sealed executable products substantially improve construction safety. Root-only machine admission has a precise meaning. The revised design also removes the dependency cycle with Item 76 and correctly assigns expression construction to Row 296.

I would adopt those decisions and retain the proposed overall architecture.

**I would require a focused amendment before authorizing implementation.** Three remaining High findings concern the closed transition algebra, runtime admission coverage, and agreement with Item 76. They can be resolved within the proposed architecture.

The most important remaining counterexamples are:

1. `TransitionPart` is structural and exposes its carried obligations. A caller can discard those obligations before placement into an executable machine.
2. `Journal.install` validates one state and persists a separately reconstructed state. Other History and Journal replay paths are absent from the purportedly complete admission inventory.
3. Item 75 and Item 76 disagree about when an impossible write refuses. Item 76 also retains the obsolete `nullVerdict` contract and weaker loaded-admission condition.

### Disposition summary

| Category | Closed | Partial | Open |
|---|---:|---:|---:|
| Round 2 High | 3 | 2 | 0 |
| Round 2 Medium | 5 | 3 | 0 |
| Round 2 Low | 3 | 0 | 0 |
| **All Round 2 findings** | **11** | **5** | **0** |
| §9 prerequisites | 5 | 4 | 0 |

There is sufficient progress to avoid another wholesale rework. The remaining changes concern enforceability and agreement between otherwise sound decisions.

### Evidence and scope

I reviewed the Round 3 construction note and amended Decision 293, the Round 2 findings and prerequisites, relevant sections of the equality and step-pipeline designs, Decision 298, the seam map, and the corresponding implementation paths.

The shared working tree contains substantial uncommitted changes, including changes to transition assembly and the seam map. I used committed source at `e653971e0` when distinguishing existing implementation behavior from proposed behavior.

I did not run `tsc`, modify workspace files, run tests, or independently reproduce the note's `tsrs` declaration probe. The type judgments below are based on declaration inspection and the reported probe results. Existing regression tests are identified as source evidence, without claiming a fresh execution.

**Citation convention.** `DESIGN` denotes the construction design note. `EQUALITY` and `PIPELINE` denote the Row 296 and Row 297 design notes. Source paths are relative to `packages/metakit/src/` unless otherwise specified.

---

## 2. Complete Round 2 disposition

Closed means the design resolves the previous objection. It does not imply that implementation and verification have already occurred.

### 2.1 High findings

| ID | Disposition | Evidence and judgment |
|---|---|---|
| **R2-H1** — Declared absence does not prove fit | **Closed** | DESIGN §§2.1, 4.1, 5.2, 6.2–6.3. The descriptor decides storage only. Proof requires residual field and enclosing obligations for every reachable candidate. Unrepresented obligations yield `Unknown`. This addresses both existing `SomeOnly` regressions in `test/abstract-policy-review-fixes.test.ts:225–252`. |
| **R2-H2** — Public path and absence construction | **Closed** | DESIGN §§2.2, 3.2, 6.2. Explicit private constructors and ECMAScript private members prevent direct construction, subclassing, literal construction and concrete outer spreads. Binder, root and read plan move inside the protected product. Runtime authenticity and storage-source qualifications remain separate findings below. |
| **R2-H3** — Replaceable executable write plans | **Partial** | DESIGN §2.3 correctly separates `WriteEquation`, `WritePlan` and `CompiledWrite`. Literal and exchanged plans cannot produce a concrete `CompiledWrite` through ordinary spreads. Rebinding reconstructs derived metadata. However, `UnsupportedDestination` refusal timing conflicts with PIPELINE:119, and the executable product retains mutable structural inputs without a complete snapshot contract. |
| **R2-H4** — Whole-state readers trust a forgeable phantom | **Partial** | DESIGN §§1.2–1.7, 5.1. Graph, zero-command History, recording, runner, Journal recovery and Temporal now have explicit runtime admission operations. History replay and cut, Journal replay, verification and migration remain insufficiently classified. `journalOps.ts:399–425` checks one state and persists another. |
| **R2-H5** — Path identity and writer ownership conflict with Row 296 | **Closed** | DESIGN §§2.4, 3.2–3.4, 5.3. Destination-only storage reconstruction, deep plans, shared fingerprints and expression-level hold removal agree with EQUALITY:49–59,136–137,167. The downstream Entity migration is explicitly covered. A narrower fingerprint compatibility clarification remains advisable. |

### 2.2 Medium findings

| ID | Disposition | Evidence and judgment |
|---|---|---|
| **R2-M1** — Non-empty owners do not establish root admission | **Partial** | DESIGN §§1.3–1.4 requires `RootAdmission` at `[]` and separates projected definitions. This fixes the intended invariant. Structural `TransitionPart` permits obligation removal, while PIPELINE:117 still describes rejection only of empty `keeps`. See R3-H1 and R3-H3. |
| **R2-M2** — Undefined machine-owner intersection | **Closed** | DESIGN §1.3 explicitly chooses `machine.stateSchema` alone for machine admission. Arm-local owners remain at dispatch. Empty machines, client subsets, differing refinements and row-dependent obligations now have a consistent interpretation. Total `Machine.update` is preserved. |
| **R2-M3** — Mutable absence representation and Effect dependencies | **Closed** | DESIGN §§2.2, 4.1, 4.4. Frozen numeric bitmask, plain storage decisions and `shownAsForm` eliminate the mutable `ReadonlySet` and Effect runtime dependency. Both the general absence branch and direct Option branch are covered, including `Some(null)`. |
| **R2-M4** — Circular provenance dependency | **Closed** | DESIGN §§4.3, 6.5 assigns occurrence production to the existing reference step before Item 76. PIPELINE:25–28,373–405 consumes that occurrence. The dependency direction is now correct. Remaining field-level inconsistencies are addressed separately. |
| **R2-M5** — Refusal projections check tags without payloads | **Partial** | DESIGN §4.3 introduces parameterized payloads and explicit projection contracts. This is a significant improvement. `ProjectWhy` does not guarantee that adding a source payload field forces every affected projection to acknowledge it. The claimed exhaustive field-level guarantee exceeds what the declaration establishes. |
| **R2-M6** — `Path.get` lacks refusal and logical-read contract | **Closed** | DESIGN §3.4 distinguishes missing, present and refused reads. Schema-directed reads share the deep plan, `getResult` exposes refusal, and `get` throws a structured error on refusal. Explicit storage reads agree with EQUALITY:51. The published type still needs the representation distinction described in R3-M4. |
| **R2-M7** — Weak signature and maker census | **Partial** | DESIGN §§3.2, 6.2–6.3 covers nested accessors, erased inputs, generic transformers and private makers. The existing `Binder` remains structural ( `nodeTree.ts:22–27` ), and the census omits structural `TransitionPart` reconstruction and several obligation-bearing paths required by Row 298. |
| **R2-M8** — Effectful `checkedSchema` contract | **Closed** | DESIGN §1.5 distinguishes decoding from synchronous admission, preserves separate service parameters, specifies structured `Unavailable` failures and retains History's wire codec. The tests cover transformed codecs, service-dependent decoding and strict excess-property handling. |

### 2.3 Low findings

| ID | Disposition | Evidence and judgment |
|---|---|---|
| **R2-L1** — Stale defect inventory | **Closed** | DESIGN §1.1 correctly recognizes the underlying empty-admission, stale-write and start-blame repairs. Some references describe uncommitted work as HEAD progress, documented separately in R3-L1. |
| **R2-L2** — Duplicated stage membership | **Closed** | DESIGN §4.2 derives the required tuple type by filtering the exact prefix before `State`. Bidirectional tuple equality detects missing, extra and reordered members. It preserves the positional information required by History. |
| **R2-L3** — Incorrect scalar example | **Closed** | DESIGN §1.2 correctly uses `0.5` against `Schema.Int` and `5` against `Schema.Int.check(Schema.isGreaterThan(10))`. The scalar limitation is accurately bounded. |

---

## 3. Round 2 §9 prerequisites

| Prerequisite | Disposition | Assessment |
|---|---|---|
| **§9.1** Correct the absence proof contract | **Closed** | Storage candidates, residual obligations, fresh versus preserved representations, `SomeOnly` regressions and mutations are specified. |
| **§9.2** Specify genuinely controlled path and write construction | **Partial** | The concrete sealed classes close the direct construction examples. Runtime aliasing, structural `TransitionPart`, and authenticity of certain storage-source witnesses still require treatment. |
| **§9.3** Complete runtime admission inventory | **Partial** | Every consumer expressly named in the prerequisite has a proposed admission operation. Additional replay, migration and persistence paths remain unclassified. |
| **§9.4** Resolve root and machine admission | **Partial** | Root-only machine admission and mandatory root capability are correct. The structural part and the weaker Item 76 loaded condition prevent a complete cross-design guarantee. |
| **§9.5** Rewrite path and writer inventory against Row 296 | **Closed** | Deep plan identity and destination-only storage are assigned to the proper owners. |
| **§9.6** Remove provenance dependency cycle | **Closed** | Item 75 produces provenance independently. Item 76 consumes it. The probe can fail without preventing Item 75 from producing its own completion. |
| **§9.7** Finish Effect and emitted-runtime contracts | **Partial** | Absence representation, Effect-free boundaries, codec behavior and refusal-aware path reads are substantially complete. Exhaustive payload migration and a few representation-level contracts remain under-specified. |
| **§9.8** Update seam table and decision record | **Closed** | DESIGN §5 accounts for all 13 existing reader columns across the five relevant concepts. Projected states and downstream readers are included. Decision 293 records the narrower checked-state guarantee. |
| **§9.9** Retain independent verification order | **Closed** | DESIGN §6.5 preserves Row 296 → Item 78 → Item 75 → Item 76, with independent coverage before removing copies. |

---

## 4. Specific confirmation questions

### 4.1 Does the absence proof contract eliminate the `SomeOnly` unsoundness?

**Yes, at the design level.**

The previous design conflated a declared storage representation with Schema admission.

Round 3 correctly separates three questions.

| Question | Authority |
|---|---|
| What candidate does writing logical `null` produce? | `nullStores(absence, held)` |
| Does the storage operation itself refuse? | `nullStorageDisposition(absence)` |
| Does the candidate satisfy the complete state contract? | Field, enclosing and carried-owner obligations |

For the existing regression:

```ts
const SomeOnly = Schema.Option(Schema.Finite).check(
  Schema.makeFilter(opt => Option.isSome(opt)),
)
```

A fresh logical `null` selects `Option.none()`. The storage disposition is `declared`. The field refinement rejects the candidate.

A proof reader must establish that rejection or return `Unknown` when its representation cannot express the refinement. It cannot derive `True` from the declared absence.

The same reasoning covers:

- Nullable fields with refinements rejecting `null`.
- Optional fields constrained by enclosing struct filters.
- Multiple absence representations with different restrictions.
- Preserved `Some(null)` and fresh `None`.
- Opaque declarations such as `Date`.
- Carried owners imposing stricter checks than the destination's immediate field.

This agrees with the existing regression evidence and the behavior described in `absenceWrite.ts:80–94` and `loweredHold.ts:206–218`.

One implementation constraint remains important. A cached field-level proof must not discharge an enclosing cross-field constraint whose result depends on other state components. Such a constraint requires the corresponding symbolic context or an undecided result.

### 4.2 Do the sealed declarations prevent the listed constructions?

**Yes for the direct, concrete TypeScript constructions. No for an unconditional runtime authenticity guarantee.**

| Construction | Expected result under Round 3 |
|---|---|
| `new Absence(...)` | Rejected by private constructor |
| `new PathRead(...)` | Rejected |
| `new PathNode(...)` | Rejected |
| `new WritePlan(...)` | Rejected |
| `new CompiledWrite(...)` | Rejected |
| `new ExecutableTransition(...)` | Rejected |
| Subclassing the sealed classes | Rejected by private constructors |
| Literal `WritePlan` | Rejected by private member |
| `{ ...validAbsence, mask: 1 }` assigned to `Absence` | Rejected |
| `{ ...optionWrite, plan: literal }` assigned to `CompiledWrite` | Rejected |
| `{ ...optionWrite, plan: nullableWrite.plan }` assigned to `CompiledWrite` | Rejected |
| `{ ...path, bound: otherBinder }` assigned to `PathNode` | Rejected |
| `{ ...path, root: otherRoot }` assigned to `PathNode` | Rejected |
| `{ ...path, read: otherPath.read }` assigned to `PathNode` | Rejected |
| `{ ...t, when }` assigned to `ExecutableTransition` | Rejected |
| `{ ...part, shiftedOwners: [] }` assigned to `TransitionPart` | **Accepted by the proposed declaration** |
| Generic spread preserving a type parameter | **Can preserve the apparent static type** |
| Mutation through an alias of a nested structural input | **Not prevented by shallow freezing** |

Some of the path and write spreads also lose prototype getters. Negative tests should isolate the private-member guarantee by supplying all required public properties. Otherwise, a test can remain green after someone accidentally removes the brand.

The same applies to `{ ...validTransition, when: false }`. A boolean literal is already incompatible with the expression type. The decisive fixture must substitute a valid guard expression of the correct environment type.

### 4.3 Is the whole-state admission inventory complete?

**No.** Its core entries are substantially improved, but the claim of completeness is premature.

| Consumer | Assessment |
|---|---|
| `Graph.reachable` | Correctly requires admission before reading the phase. |
| `Graph.resume` | Correctly requires admission before policy, reachability, specialization and projection. |
| `Graph.holding` | Correctly distinguishes projected state. The projection's runtime evidence and loaded-owner handling need further specification. |
| `History.generated` | Correctly handles the zero-command case. |
| `History.recording` | Correctly admits the starting state. |
| `History.record` | Selected-arm admission is appropriate. Forged or reconstructed recordings still need a documented trust boundary. |
| `History.runner` | Correctly keeps wire decoding and machine admission separate. |
| `History.replay`, `cut`, snapshot handling | Missing explicit classification. |
| `Journal.open` | Correctly introduces machine admission. The relationship between admission and subsequent normalization needs definition. |
| `Journal.readHead` | Correctly removes reliance on the raw cached-state cast. |
| `Journal.install` | The proposed contract does not account for the second reconstruction used for persistence. |
| Journal replay, verification and migration | Missing explicit classification. |
| Temporal explicit and generated starts | Correctly require admission through the machine root. |
| Loaded transitions | Root requirement is correct, subject to coordination with Item 76. |
| Compiled transitions | Separate portable admission marks are appropriate. |

The inventory should also distinguish consumers which intentionally reproduce stored observations without claiming that the result has been admitted. Such operations can remain available with an explicitly weaker result type.

### 4.4 Are there remaining circular dependencies or Row 296 conflicts?

**The provenance dependency cycle is removed.**

The revised order is coherent:

```text
Row 296 logical domain
        ↓
Item 78 independent specification
        ↓
Item 75 construction and provenance
        ↓
Item 76 representative probe and conditional driver
```

Item 75 can implement its occurrence record using the existing reference step. No Item 76 execution driver is required for that work.

**The principal Row 296 conflicts are also resolved.** The design now correctly gives expression constructors logical values and assigns storage reconstruction to destination writes. The deep read-plan fingerprint is shared by term identity, optimization, proof and artifact verification.

The remaining conflict is primarily with the concrete contracts written in the Round 3 Item 76 note. Those documents require a coordinated amendment.

---

## 5. Remaining and new High findings

### R3-H1 — The closed obligation algebra still admits structural obligation removal

**Severity — High**

**Evidence** — DESIGN §§1.3–1.4, 6.3. Decision 298, closed representation and transition-algebra census. `transitionAssemble.ts:83–125`, `transitionShape.ts:203–228`.

The executable transition is sealed. The intermediate transition is not.

The proposed declaration contains:

```ts
export interface TransitionPart<State, Input, Emit, Supplied, InputServices> {
  readonly _tag: 'TransitionPart'
  readonly shiftedOwners: ReadonlyArray<OwnedObligation>
  // ...
}
```

A caller holding an authentic part can construct:

```ts
const weakened: typeof part = {
  ...part,
  shiftedOwners: [],
}
```

The resulting object retains the original input, supplied checks, guard, writes and emits. It removes the shifted child obligations.

The proposed `withStateSchema` and `Machine.make` accept a `TransitionPart`. They can therefore place the weakened part beneath an authentic machine root and produce an executable transition that has lost the child's stricter admission contract.

An outer root checking `Number` cannot recover a discarded child `Int` check.

This is the same failure class Row 298 is intended to eliminate. The representation has moved the opening to the intermediate product.

There is a related problem with the carrier's fields:

```ts
readonly check: Check
readonly stage: WrittenStage
readonly liveSchema: Option.Option<Schema.Top>
```

These are multiple representations of an obligation. The enclosing class establishes a potential ownership boundary, but the design must explain how their agreement is constructed and maintained.

In particular, `valueCheck.ts:148–151` distinguishes `Check`, which can contain a test function, from `PortableCheck`, which cannot. Describing every `Check` as a portable predicate is inaccurate.

#### Required amendment

1. Make `TransitionPart` a sealed, non-executable product carrying an authentic closed obligation carrier.
2. Distinguish raw equations, which intentionally have no derived obligations, from parts derived from existing transitions.
3. Establish an internal constructor for each obligation that derives its executable and portable representations together, with an explicit refusal when portability is unavailable.
4. Snapshot and protect the nested obligation arrays and descriptors at ingress.
5. Extend `census:transition-algebra` to cover intermediate parts and all Row 298 transforms, including composition, migration and History upcasting.

Add negative fixtures for:

- Removing shifted owners from a part.
- Substituting another part's input or supplied obligations.
- Replacing one owner with a permissive authentic owner.
- Passing a reconstructed part through machine placement.
- Losing a loaded-only child check during nested placement.

The resulting invariant should hold through every intermediate as well as every executable product.

---

### R3-H2 — Admission does not necessarily cover the value ultimately persisted or returned

**Severity — High**

**Evidence** — DESIGN §§1.6, 5.1. `journalOps.ts:124–143,399–425`, `historyReplay.ts:44–85,372–376`, `journalReplay.ts:65,133–143`, `journalMigrate.ts:62–96,157`, `journalVerify.ts:198–209,322–379`.

`Journal.install` provides the clearest concrete case.

The current implementation:

1. Applies the incoming observed writes.
2. Checks the resulting state.
3. Sanitizes the writes.
4. Applies the sanitized writes again.
5. Normalizes redacted markers.
6. Persists the second result.

The design describes replacing the check in step 2 with `Machine.check`.

However, the state ultimately committed is produced by steps 3–5:

```ts
const sanitizedWrites = sanitizeObservedWrites(ast, writes)
const nextHead = normalizeRedactedMarkers(
  applyObserved(state, sanitizedWrites, { plan }),
  ast,
)
```

An admission result for the first reconstruction does not establish admission of the second reconstruction. This requires an explicit preservation guarantee for the transformations or admission of the actual final value under its intended contract.

The distinction matters particularly for redaction. A normalized persistence representation may deliberately differ from a live machine state. Applying the live Schema indiscriminately to the wire representation could itself be incorrect.

The absent replay paths have the same underlying question:

- `History.replay` starts from `history.start` and can return without stepping.
- `History.cut` can expose a prefix whose state was reconstructed by observed writes.
- `Journal.replay` reconstructs from stored segments.
- Journal verification and migration independently reconstruct states and normalize markers.
- A recorded value can be structurally reconstructed outside the proposed original admission operation.

#### Required amendment

Extend §1.6 with explicit rows for these consumers. For each state representation, identify:

| Required fact | Meaning |
|---|---|
| Representation | Live state, projected state, stored observation or redacted persistence form |
| Authority | Machine root, projected Schema, wire contract or intentionally absent admission |
| Admission point | Exact operation applied to the final value |
| Result | Admitted state or explicitly unverified representation |
| Failure | Structured channel exposed to the caller |
| Reuse | Evidence that survives the intervening transformations |

For `Journal.install`, either persist the admitted result directly or prove the conversion to the stored representation and validate that representation at its own boundary.

This amendment should include mutations exercising a divergent sanitized reconstruction and zero-entry replay.

---

### R3-H3 — Item 75 and Item 76 prescribe different executable semantics

**Severity — High**

**Evidence** — DESIGN §§1.3–1.4, 2.3, 4.1, 4.3. PIPELINE:117–130,350,373–405,637,796.

The dependency direction is repaired. The contracts consumed across that dependency are still inconsistent.

| Concept | Item 75 Round 3 | Item 76 Round 3 |
|---|---|---|
| Loaded admission | Actual root owner at `at: []` | Describes rejecting `keeps.length === 0` |
| Absence result | `declared`, `deferred`, `refused` storage disposition | Still references `nullVerdict`, including `fits` |
| Unsupported destination | May produce `Impossible` and refuse at `Hold` | Every `Impossible` is scheduled at `Variant` |
| Bound write | `CompiledWrite` | `BoundWrite` / `BoundWriteStep` |
| Nested provenance | `nested` | References `nestedProvenance` |
| Emit provenance | `exprSite`, without explicit emit/field indices | Requires exact write, emit and field indices |

The refusal-timing disagreement is observable.

A write can encounter an unsupported destination and a structural failure such as a missing parent. Scheduling its failure at `Variant` produces a different first refusal from scheduling it at `Hold`.

A fresh implementation could follow either document faithfully and disagree with the other.

The retained `fits` language is also significant. Item 76's symbolic reader must not recover the unsound proof shortcut removed by Item 75.

#### Required amendment

Publish one shared contract across the two notes.

- Require placement at `[]` in both loaded-entry descriptions.
- Replace `nullVerdict` with the storage disposition and explicit residual Schema obligations.
- Give each impossibility reason an unambiguous execution stage.
- Distinguish build-profile refusal from executable write refusal.
- Establish the relationship between `CompiledWrite` and the pipeline's scheduled write type.
- Use the same occurrence type and field names, including emit and field positions.

Both documents should reference the same declarations or a single authoritative contract section.

---

## 6. Remaining Medium findings

### R3-M1 — Private constructors and shallow freezing do not establish runtime authenticity

**Severity — Medium**

**Evidence** — DESIGN §§1.2, 1.4, 2.2–2.3, 3.2, 6.3. Decision 298.

The note correctly identifies that generic operations can preserve the apparent type of a checked state. The same TypeScript behavior applies to its other branded products.

For example:

```ts
function replacePlan<W extends { readonly plan: WritePlan }>(
  write: W,
  plan: WritePlan,
) {
  return { ...write, plan }
}
```

Generic spread inference can retain `W` in the resulting intersection. The runtime object produced by spreading lacks the original ECMAScript private slot.

Separately, the proposed constructor stores a caller-owned equation:

```ts
this.equation = equation
this.plan = plan
Object.freeze(this)
```

Freezing `this` does not freeze `equation`, its `target` array, or an object reachable through the equation.

A mutable alias can therefore change the target after binding, leaving the previously derived plan associated with the new target.

TypeScript's `private constructor` is also a compile-time access restriction. It does not by itself establish a runtime capability against JavaScript callers.

#### Required amendment

Specify the runtime boundary for every executable product:

- Which authorized maker snapshots each input.
- Which nested data is owned and immutable.
- Which readers verify authentic private membership or equivalent evidence.
- How invalid products are refused.
- How constructor capabilities remain unavailable to external callers.

Generic spread, `Object.assign`, `structuredClone`, mutable target aliases and reconstructed nested descriptors belong in the hostile-JavaScript regression matrix.

The explicit limitation already adopted for `Checked<S>` is a useful model for documenting these guarantees accurately.

---

### R3-M2 — `ProjectWhy` is exhaustive over reasons, but does not enforce every payload decision

**Severity — Medium**

**Evidence** — DESIGN §4.3. `transitionStep.ts:43–67`, `historyWire.ts:74–103`.

The new projection table is an improvement over a tag-set comparison. It requires a handler for each included reason and assigns each handler an input and output type.

Its stronger claim is inaccurate:

> Adding a reason or adding a field to any shared variant in `WhyFieldsFor` fails compilation in every projection table until mapped or explicitly dropped.

Consider a representation-specific field added to reference `Unwritable`:

```ts
type ReferenceUnwritable = {
  readonly target: ReadonlyArray<string>
  readonly detail: string
  readonly diagnosticCode: string
}
```

An existing wire mapper returning only `{ target }` remains a valid function. Nothing in `ProjectWhy` requires the mapper to acknowledge `diagnosticCode`.

Likewise, the TypeScript type `{}` is not an exact empty object shape. A handler returning an object with additional properties can satisfy a structurally compatible target.

This matters for History, which deliberately discards prose, runtime causes and potentially sensitive information.

#### Required amendment

For each representation-specific payload, define which fields are:

- Preserved.
- Transformed.
- Intentionally discarded.
- Redacted.

Require the union of those field sets to cover the source keys, with disjointness where the mapping requires it.

Retain the target Schema checks and add an actual serialized-output test ensuring that discarded properties do not survive.

A mutation adding a new reference-only field should fail the corresponding policy check.

---

### R3-M3 — The storage-origin capability is weaker than advertised

**Severity — Medium**

**Evidence** — DESIGN §§3.2–3.3, 6.3. `nodeTree.ts:22–27`.

The proposed private tokens improve the loaded, opaque and environment-root makers.

The existing Binder is:

```ts
export interface Binder {
  readonly slot: symbol
}

export const binder = (): Binder => ({
  slot: Symbol('element'),
})
```

Therefore:

```ts
const arbitraryBinder: Binder = {
  slot: Symbol(),
}
```

is structurally valid.

Requiring `Binder` does not establish that the binder came from `Node.binder()` or that the requested segments describe the element bound in the current scope.

Even a genuinely created binder does not, by itself, justify an arbitrary storage interpretation.

#### Required amendment

Either:

- Make binder creation and its associated element representation an authentic controlled product, or
- Express the weaker guarantee honestly and require scope validation when constructing the bound term.

The maker should receive the relevant typed element source, or equivalent evidence that connects the binder, segments and read interpretation.

The census should include a wrong-scope binder and a legitimate binder paired with an unrelated source.

---

### R3-M4 — `Path.get` needs a published type distinction between logical and storage reads

**Severity — Medium**

**Evidence** — DESIGN §3.4. EQUALITY:49–51,136. `path.ts:73–81`.

The runtime semantics are appropriately separated. The proposed public signatures have not yet established how callers recover that distinction statically.

The existing path type carries its AST as:

```ts
readonly ast: Option.Option<SchemaAST.AST>
```

A single `Path<Env, A>` can therefore represent a Schema-directed path or a storage path.

For an Effect Option field, the two reads can produce genuinely different types:

| Read | Result when present |
|---|---|
| Logical read | `number` or `null` |
| Storage read | `Option.Option<number>` |

The declaration for `getResult` always refers to `LogicalOf<A>`, while the prose retains raw storage behavior for Schema-free `Path.get`.

A caller given an erased `Path<Env, A>` cannot infer which interpretation applies using the proposed declaration alone.

#### Required amendment

Define the public type relationship between Schema-directed paths and storage paths.

Possible designs include distinct controlled path types, a retained representation parameter, or separate operations whose accepted inputs establish the interpretation.

Include composition tests for:

- A Schema-free path into an Option field.
- The corresponding Schema-directed path.
- A path passed through a generic helper.
- Missing versus present-null values.
- The ambiguity and unsupported-value refusals already specified.

The implementation should retain the Row 296 storage API and logical term distinction.

---

### R3-M5 — The checked codec and executable transition types need a concrete connection

**Severity — Medium**

**Evidence** — DESIGN §§1.4–1.5, 6.2. `transitionShape.ts:203–228`.

`checkedSchema` is specified using:

```ts
X extends ExecutableTransition.Top & HasStateCodec
```

The proposed executable definition does not visibly retain the state codec's encoded type and separate decoding and encoding service parameters.

`OwnedObligation.liveSchema` is an `Option<Schema.Top>`, which erases those details. The proposed `ExecutableTransition` type parameters include `InputServices`, but do not show corresponding state codec information.

The intended runtime semantics are sound. The representation connecting those semantics to the promised inferred codec type remains unspecified.

#### Required amendment

Define the retained codec capability on eligible executable definitions and show how it survives:

- Live construction.
- Placement under a new root.
- Projection.
- Loading without a live codec.
- Machine construction after Item 69 step 4.

Include the definition of `HasStateCodec` and the type extraction used by `EncodedOf`, `DecodeServicesOf` and `EncodeServicesOf`.

This is a requirement for the promised inference and service preservation, particularly when a transformation changes the root Schema.

---

## 7. Low findings

### R3-L1 — The source-status table mixes committed and uncommitted progress

**Severity — Low**

**Evidence** — DESIGN §1.1 and `git show HEAD:packages/metakit/src/transitionAssemble.ts`.

The source at `e653971e0` contains the empty-assembly guard at lines 83–87 and explicit write reconstruction at lines 110–125.

The note cites later line ranges and describes `writeTargetsProblem`, `withGuard` and `preserveAdmission` as landed HEAD behavior.

Those changes appear in the shared working tree, while they are absent from the committed version of `transitionAssemble.ts` I inspected.

Record the applicable commit for each source-progress claim, or mark the claims as observed working-tree progress. This avoids treating another session's uncommitted repair as a durable prerequisite.

### R3-L2 — Fingerprint compatibility should retain Row 296's implication direction

**Severity — Low**

**Evidence** — DESIGN §3.3. EQUALITY:167.

Row 296 establishes a compatibility law under which equal serialized read descriptions must derive equal plan fingerprints, with the fingerprint joining the hash and decoder checks wherever the existing representation is insufficient.

DESIGN §3.3 describes an `iff` relationship.

The converse needs independent justification. Distinct accepted serialized forms may legitimately derive the same logical read plan, especially where equivalent forms are permitted at exact positions.

Use the Row 296 compatibility law directly. Require the converse only if the design deliberately chooses a canonical serialized representation and proves its uniqueness.

### R3-L3 — The occurrence record should make invalid combinations harder to construct

**Severity — Low**

**Evidence** — DESIGN §4.3. PIPELINE:373–405.

The occurrence interface allows independent optional values for stage, write index, write substage, owner and expression site.

That admits combinations such as a guard-stage refusal carrying a write substage or a `Written` owner failure without an owner index.

Consider a discriminated occurrence-site union that gives each stage the fields required for that stage. This would strengthen the construction principle already applied elsewhere and make the Item 76 integration easier to verify.

---

## 8. Seams and cross-design agreement

### 8.1 Seam-map coverage

The Round 3 note's five-row treatment is substantially stronger than Round 2's.

| Concept | Assessment |
|---|---|
| Admission of a start and transition obligations | Correct new seam. Extend its non-column inventory with replay, verification, migration and intermediate obligation-bearing products. |
| Absence and the hold of a written null | Correct separation of storage from proof. SQL and symbolic readers must retain residual obligations. |
| Read forms and deep read-plan identity | Correct ownership under Row 296. Retain the fingerprint compatibility law and specify the public storage-path type. |
| Step stages and order | Correct finite metadata ownership. Independent execution copies remain visibly assigned to Item 76. |
| Refusal and order | Correct ownership of occurrence production and claim functions. Field-level projection enforcement remains incomplete. |

The note accounts for the existing 13 reader columns, including Drizzle, artifact decoding, History and printers. It also correctly avoids pretending that Item 75 removes the execution-algorithm copies assigned to Item 76.

These are proposed seam changes. The committed seam map has not yet incorporated the new admission row.

### 8.2 Decision 293

**The amended checked-state guarantee should stand.**

It accurately acknowledges that ordinary literal construction can be rejected statically while generic TypeScript operations can preserve apparent admission without preserving its runtime validity.

The decision should apply the same precision to its claims about controlled products. In particular, closed transition obligations must include intermediate products and their nested inputs.

Sections C and D should also remain explicitly subject to Row 297's representative probe and conditional adoption. The current wording reads more definitively than the later pipeline design permits.

### 8.3 Decision 298

The proposed closed module is the correct architectural response to the obligation-loss defects.

Full alignment requires the following additional coverage:

- `TransitionPart` construction.
- Machine composition.
- History upcasting.
- Migration.
- Projection of loaded owners.
- Nested mutation and reconstruction through caller-owned aliases.
- Runtime authenticity of executable definitions arriving from JavaScript.

A census that covers only direct executable-transition construction and spreads into `assemble` will miss some of these.

---

## 9. Required changes before implementation

I recommend one focused amendment covering the following six items.

| Priority | Required change | Confirmation criterion |
|---|---|---|
| **1** | Close the intermediate transition algebra | A derived part cannot lose or exchange obligations through ordinary construction, and runtime validity is established before placement. |
| **2** | Complete the whole-state inventory | Every live, projected, replayed, normalized and persisted state has a defined admission contract or an explicitly weaker result. |
| **3** | Reconcile the Item 75 and Item 76 contracts | Both notes agree on root placement, absence disposition, impossibility timing, bound writes and complete occurrence fields. |
| **4** | Specify runtime product ownership | Executable products snapshot nested inputs and establish authenticity at trusting boundaries. |
| **5** | Complete type-level representation contracts | Payload field policies, storage-origin witnesses, path read representations and retained codec capabilities have concrete declarations and negative fixtures. |
| **6** | Correct documentation precision | Separate committed progress from working-tree changes and retain Row 296's actual fingerprint law. |

The existing independent verification order should remain unchanged.

The amendment does not require a new architecture, a different checked-state representation, another machine-invariant policy, or a new step-pipeline experiment.

---

## 10. Final judgment

**Verdict — Adopt with changes.**

Round 3 has established a sound direction for Item 75. In particular, I endorse:

- The narrower and honest `Checked<S>` guarantee.
- Root-only machine admission with arm-local obligations.
- Total `Machine.update`.
- Storage decisions separated from residual Schema proof.
- Sealed executable writes and complete path products.
- Destination-only storage reconstruction under Row 296.
- Pipeline-independent refusal provenance.
- Independent verification before removing semantic copies.

The remaining blockers concern whether those decisions survive composition, persistence and consumption by the future step driver.

Decision 298 requires a fresh Codex **Adopt** verdict before Item 75 implementation begins. This review therefore **does not clear that gate**. A targeted confirming review of the amendments above should be sufficient.

**No workspace files were modified. No `tsc` invocation was performed.**