# Outside Reader Review — Artifact loadables

**Verdict: changes required.** I found two High, two Medium and one Low issue by source inspection. The most consequential is that a transition can lose admission obligations as it crosses the loadable boundary.

This was a read-only review. I made no repository changes. The local Effect dependency was inaccessible, so the failing scenarios below are source-derived reproductions, not independently executed test results.

## Findings

| Severity | Finding | Principal location |
|---|---|---|
| **High** | Recorded admission obligations disappear during re-encoding | `bundleLoadable.ts:68–95` |
| **High** | Decoder validates and constructs admission from different observations of `env` | `bundleLoadable.ts:116–134` |
| **Medium** | Loading retains mutable references to admission descriptors | `interpreterLoad.ts:346–364` |
| **Medium** | Encoder accepts emit counts the decoder refuses | `bundle.ts:110–115` |
| **Low** | Wire snapshot traverses shared objects repeatedly | `artifactWire.ts:62–180` |

All paths below are relative to `packages/metakit/src/` unless otherwise stated.

---

## H1 — Recorded admission obligations disappear during re-encoding

**Severity: High · Row 298 · Transform composition**

**Locations**

- `transitionAssemble.ts:108–119,149–179,256–268`
- `bundleLoadable.ts:68–95,129–134`
- `bundle.ts:219–230`
- `transitionHash.ts:93–104,152–160`
- `loadableStore.ts:403–424`

### Root cause

`Transition.assemble` correctly composes live Schema admission with previously recorded admission.

For input and supplied values, the composed checks live in `keeps.input` and `keeps.supplied`. However, `checkOfSchema` selects the live Schema's check whenever a live Schema exists.

`encodeLoadable` subsequently serializes only:

```ts
transition.accepts.input
transition.accepts.supplied
```

The composed whole checks are lost.

State has a related problem. The build-time definition serializes all owners, but `decodeLoadable` reconstructs exactly one owner from `env.state`. The bundle has no representation of additional recorded state obligations.

### Minimal failing scenario

1. Create a transition whose input requires a positive integer.
2. Encode and load it.
3. Reassemble the loaded transition with a live input Schema accepting every integer, preserving its genuine recorded admission.
4. Give it live state and supplied Schemas so it is eligible for encoding.
5. Encode and load the resulting transition again.
6. Step both transitions with input `{ v: -1 }`.

| Reader | Expected from source |
|---|---|
| Reassembled reference | `Input` refusal through the recorded check |
| Re-encoded build definition | Accepts the weaker input |
| Received bundle reconstructed against the live Schemas | Accepts the weaker input |

The analogous state scenario uses a recorded positive-integer state field and a subsequently attached unrestricted integer Schema. The received bundle loses the additional recorded owner.

### Cross-family consequence

`transitionHash.ts` represents live and carried Schemas in the executable payload. Recorded-only obligations are absent from that representation.

`loadableStore.ts:403–424` keys the generated module by that executable fingerprint. Consequently, transitions with different recorded admission obligations can have the same cache identity. The writer can reuse a module whose admission differs from the requested transition.

### Recommendation

Make executable admission one closed representation consumed by assembly, hashing, encoding, decoding and loading.

Until that representation exists, explicitly refuse encoding transitions whose recorded obligations cannot be faithfully represented. Checking that `keeps` is nonempty does not establish completeness.

This is the highest-priority finding.

---

## H2 — Decoder rereads the environment after validating it

**Severity: High · Rule 35 · Row 298**

**Locations**

- `bundleDecode.ts:298–305,382–386,418,486–489`
- `bundleLoadable.ts:116–134`

### Root cause

`decodeBundle` obtains the environment Schemas and validates the bundle against them.

After that succeeds, `decodeLoadable` independently reads:

```ts
checkOf(options.env.input)
checkOf(options.env.supplied)
checkOf(options.env.state)
```

These are fresh observations of caller-owned properties. A getter or proxy can return different Schemas on successive reads.

The profile is also reread when constructing the portable state check.

### Minimal failing scenario

Start with a valid bundle for a state containing a positive integer.

```ts
let reads = 0

const env = {
  get state() {
    return ++reads === 1 ? PositiveState : IntegerState
  },
  input: Input,
  supplied: Supplied,
}
```

Pass this environment to `Artifact.decodeLoadable`.

The bundle's carried interface is validated against `PositiveState`. The resulting loadable can receive its admission check from `IntegerState`.

A loaded step can consequently admit a negative starting state that the validated Schema refuses.

A second reproduction replaces the getter's second return with a throw. The exception occurs during construction of the admission records, outside the raw-wire snapshot's typed error handling.

### Recommendation

Snapshot and validate the complete decoder options once at ingress, including the individual environment Schema references. Use that identical snapshot for interface checking, slot derivation, admission construction and profile handling.

The decoder should return the validated environment evidence needed by the loadable constructor, eliminating the second observation.

---

## M1 — Loaded admission retains mutable descriptor references

**Severity: Medium · Rule 35 · Row 298**

**Locations**

- `interpreterLoad.ts:137–194,240–256,346–364`
- `transitionRecorded.ts:101–141,233–250`
- `valueCheck.ts:235–252`
- `checkOf.ts:104–110`

### Root cause

`Interpreter.load` freezes the owners array, owner records and copied paths. It retains each original `entry.check` reference.

The input and supplied acceptance checks are similarly retained by reference.

`recorded` freezes additional containers, but those containers continue to point at the same check objects. `portableCheck` validates portability and returns the existing check.

### Minimal failing scenario

1. Obtain a valid build-time loadable.
2. `structuredClone` it to obtain ordinary mutable data.
3. Load the definition.
4. Replace the contents of its root state check with an `Anything` check.
5. Step the already-loaded transition with an invalid starting state.

The loaded owner's check still references the mutated object. Its admission can change after loading.

A related case mutates a nested field check while keeping the root `Struct` descriptor intact.

### Trust assessment

`Interpreter.load` explicitly documents a trusted-definition boundary at `interpreterLoad.ts:328–340`. Directly giving it an invented `Anything` check is therefore not, by itself, a received-wire validation bypass.

The distinct concern is that **a previously constructed transition remains dependent on subsequent mutation of its source definition**. The surrounding snapshotting and freezing do not provide deep ownership.

### Recommendation

Construct owned, immutable portable descriptors through a single descriptor traversal. Apply that traversal to all retained admission checks and investigate the same aliasing class for loaded path segments, forms and variant requirements.

Avoid introducing a separate, partially overlapping admission representation.

---

## M2 — Encoder and decoder disagree on emit-count limits

**Severity: Medium · Functional correctness**

**Locations**

- `bundle.ts:110–115,147–165,227–248`
- `bundleDecode.ts:434–456`
- `artifactLimits.ts:15–17`
- `transitionHash.ts:61–76`

### Root cause

The encoder's `sealed` function applies `boundJson` and `measureTable`.

The decoder additionally bounds the number of slots, writes and emits independently against `profile.limits.maxNodes`.

An emit with no fields and no condition contributes no expression nodes. Many such emits can therefore fit within both the expression-table limit and the overall JSON traversal budget.

### Minimal failing scenario

Construct a transition containing:

- A constant true guard.
- No writes.
- 2,049 unconditional, fieldless emitted records.
- Ordinary portable state, input and supplied Schemas.

The default node limit is 2,048.

The encoder can construct a small expression table and a bundle below the JSON traversal budget. The decoder rejects the resulting bundle at `bundleDecode.ts:449–455` because its emit count exceeds the node limit.

This breaks the encoder's stated guarantee that its output satisfies decoder bounds.

### Recommendation

Unify the complete structural limit check and run it from both encoder and decoder. Include the independent slot, write, emit and interface-size limits.

Do not increase the limit to accommodate this case. That would leave the disagreement intact and conflict with Rule 43.

---

## L1 — Shared wire objects are traversed more than once

**Severity: Low · Rule 35**

**Locations**

- `artifactWire.ts:62–180`
- `bundleDecode.ts:419–430`

### Root cause

`boundJson` snapshots each occurrence encountered during traversal. It has no identity-based memoization for an object reachable through multiple paths.

The depth and value limits bound cyclic structures, but they do not establish read-once behavior for shared references.

### Minimal failing scenario

Construct two valid emit entries that share the same JavaScript object containing a counting getter for `tag`.

```ts
let reads = 0

const shared = {
  get tag() {
    reads++
    return 'Tick'
  },
  fields: [],
}
```

Use `[shared, shared]` as the raw bundle's emits array.

The traversal reads the getter twice. A getter returning different strings gives the two snapshot entries different values despite originating from the same object.

### Recommendation

Define the shared ingress traversal's policy for aliases. Either snapshot each object identity once and reuse its owned snapshot, or refuse non-tree inputs explicitly. Retain the current resource bounds when accounting for shared subtrees.

The practical severity is lower because ordinary JSON parsing does not create aliases.

---

## Wire and trust-boundary assessment

| Area | Assessment |
|---|---|
| Malformed bundle shape | `bundleDecode.ts:428–430` uses excess-property rejection. |
| Version | `artifactClaims.ts:127–162` and `bundleDecode.ts:419–427` coordinate the version observation and snapshot. |
| Throwing raw getters and descriptors | `artifactWire.ts:85–175` catches the principal traversal failures and produces typed decode errors. |
| Non-plain records | `artifactWire.ts:122–137` refuses them before Schema decoding. |
| Prototype-sensitive keys | `artifactWire.ts:171–176` uses property definition. `loadableWrite.ts:56` emits a computed `__proto__` key. |
| Cycles | Resource limits bound traversal. Shared-reference read-once remains unresolved. |
| Lone surrogates | Profile literal checks exist in `languageReadiness.ts:99–114`. |
| Negative zero | Literal portability checks exist in `languageReadiness.ts:136–140` and `artifactWire.ts:224`. |
| Forged write absence | `bundleDecode.ts:343–366` rederives and compares it. |
| Forged write requirements | `bundleDecode.ts:367–377` compares the claims with requirements derived from the environment. |
| Forged slots | `bundleDecode.ts:490–498` compares the slot table with the derived table. |
| Empty `keeps` | Explicitly refused by `bundleLoadable.ts:74–88` and `interpreterLoad.ts:346–355`. |
| Weakened nonempty `keeps` | Trusted by direct `load`. Received definitions reconstruct admission, subject to H1 and H2. |
| Executable metadata | Build-time portability excludes `Tested` checks. The source writer explicitly handles values outside JSON's literal vocabulary. |

Two distinctions matter here.

First, the supported received-wire round trip uses the **inner bundle**:

```ts
const written = await run(Artifact.encodeLoadable(t, { profile }))

const received = await run(
  Artifact.decodeLoadable(
    JSON.parse(JSON.stringify(written.bundle)),
    { env, profile },
  ),
)

const loaded = Result.getOrThrow(
  Interpreter.load(received, operators),
)
```

Serializing the entire `Loadable` is a different operation. Its admission records can contain values that JSON cannot preserve. `loadableWrite.ts:64–124` deliberately uses JavaScript literal generation for build output.

Second, a content fingerprint establishes correspondence with the encoded content. Application-level trust in the definition's origin remains a separate concern.

## Reader agreement and seams

| Concept | Review result |
|---|---|
| Input and supplied admission | **H1, H2** can weaken checks. |
| Starting state and candidate state | **H1, H2, M1** affect admission. |
| Guard and GuardRefused | Loaded definitions return to the ordinary transition execution path. No independent discrepancy identified. |
| Evaluation | Operator binding resolves the provided operator descriptors. No additional discrepancy established. |
| Unwritable | Loaded writes reconstruct variant requirements and absence holds. |
| Invalid | Uses the lowered written-stage machinery and converts its refusal into the reference representation. Admission integrity remains important. |
| Unreadable | Explicit translation exists in `interpreterLoad.ts:114–135,191–216`. Existing proxy tests cover important cases. |
| Unavailable | Explicit state-stage translation exists. Full input and supplied agreement remains unverified. |
| Emits | Reconstructed from the bundle. M2 prevents some valid encoded definitions from reaching execution. |
| Ensures | Intentionally excluded from executable bundles. `bundle.ts:186–190` and `transitionHash.ts:188–191` document this. Loaded definitions do not preserve the complete contract. |
| Absence and holds | Uses `absenceOf` and `heldAbsence`, consistent with `docs/seams.md:22`. |
| Equality | No new independent value-equality implementation identified in the seven requested modules. |
| Read forms | Path forms are carried into the loaded node and checked during bundle decoding. |
| Stage ordering | `docs/seams.md:23` already records an own-copy cell in `interpreterLoad.ts`. The admission adapter remains a divergence risk. |

### Machine composition

`machineEach.ts:230–260,302–303` explicitly retains row owners and recorded admission. `machineTypes.ts:257–274` handles rebinding a machine's state Schema.

These mechanisms make H1 particularly relevant. A transform can preserve admission correctly in memory and subsequently lose it when the transformed transition is exported.

The existing `test/soundness-920-921-923.test.ts:496–594` exercises dispatch over loaded arms. I would extend that coverage through:

- Load → machine binding → re-encode → load.
- Load → lift → re-encode → load.
- Load → each → selection with an invalid child value.
- Load → states → state-specific dispatch with conflicting live and recorded checks.

Where a transform cannot be represented by the bundle profile, the expected outcome should be a named refusal.

## Recommended regression order

1. **Recorded admission conservation.** Use stronger recorded checks alongside weaker live Schemas. Compare reference, generated builder output, received output and cache identity.
2. **Environment snapshotting.** Use alternating and throwing getters for every Schema and profile property.
3. **Definition ownership.** Mutate nested check descriptors after loading and verify that the loaded transition's behavior remains unchanged.
4. **Structural bounds.** Exercise 2,047, 2,048 and 2,049 fieldless emits.
5. **Shared ingress identity.** Exercise aliased objects, changing getters, throwing descriptors and cycles.
6. **Cross-family conformance.** Compare outcomes, refusal tags, origins, paths, emitted records and state identity through dispatch, lift, each and states.

Each regression should have a mutation that removes the relevant protection and demonstrates failure.

## Final assessment

The central defect is **admission conservation across representation changes**. The current implementation can preserve an obligation during execution and transformation while omitting it from serialization or executable identity.

I would keep Outside Reader Review #4 open until H1 and H2 have executable regressions and fixes. M1 and M2 should be resolved before claiming complete loadable round-trip agreement.

I found no justification for raising a limit, weakening a guard or adding a compatibility exception under Rule 43. The appropriate fixes belong in the shared admission representation and ingress traversal.

**Verification limitation:** the review inspected the working-tree source, relevant test fixtures and seam documentation. The Node probe stopped during dependency resolution because the sandbox denied access to the installed Effect package. I did not execute Vitest, mutations or the full cross-family agreement matrix.