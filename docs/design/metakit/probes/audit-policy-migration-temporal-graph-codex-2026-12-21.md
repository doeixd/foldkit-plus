# W12 item 80(d) — Cross-family soundness audit

**10 findings — 5 High, 4 Medium, 1 Low.** The most consequential defects concern policy weakening during composition, authorization against mutable state, and recorded histories whose commands disagree with their observed effects.

Audited the working tree at `13c1ae8e7`, including existing uncommitted changes. No files were modified.

**Verification limitation.** The sandbox denied access to the installed Effect package, preventing full MetaKit runtime tests. I confirmed the relevant JavaScript behavior through isolated probes and traced the remaining findings through source. The reproductions below distinguish those forms of evidence.

All source paths are relative to `packages/metakit/src/`.

## Class A — Prototype-sensitive representation construction

### A1. High — Policy composition silently removes an always-applying restriction

**Locations**

- [policyCompose.ts:244–254](packages/metakit/src/policyCompose.ts#L244)
- [policyCompose.ts:345–354](packages/metakit/src/policyCompose.ts#L345)
- [policyMake.ts:394–415](packages/metakit/src/policyMake.ts#L394)

Both `compose` and `restrict` reconstruct always-applying rules by assigning caller-defined names into ordinary `{}` objects.

An own property named `__proto__` invokes the inherited prototype setter during reconstruction. The subsequent `Object.entries` enumeration omits the restriction entirely.

**Minimal reproduction**

Construct a policy with these rules:

```ts
always: () => ({
  ['__proto__']: Expr.lit(false),
}),
rules: () => ({
  read: Expr.lit(true),
}),
```

The original policy denies `read`. Calling `Policy.restrict(policy, {})` reconstructs the policy without the false restriction. The resulting rule allows access.

`Policy.compose` has the same fault.

**Evidence:** Isolated JavaScript probe confirmed that the reconstruction produces zero own entries and changes the accumulator's prototype.

**Class-level fix:** Use prototype-independent construction for every named definition table. Preserve restrictions through one closed policy constructor and test that restriction can never turn a denial into an allowance.

---

### A2. High — History can silently omit an executed transition's compatibility pin

**Locations**

- [machineTypes.ts:133–138](packages/metakit/src/machineTypes.ts#L133)
- [historyRecord.ts:318–340](packages/metakit/src/historyRecord.ts#L318)
- [historyEncode.ts:128–132](packages/metakit/src/historyEncode.ts#L128)
- [historyMigrate.ts:103–127](packages/metakit/src/historyMigrate.ts#L103)
- [historyMigrate.ts:163–170](packages/metakit/src/historyMigrate.ts#L163)

Machine construction preserves computed property names through `Object.fromEntries`. History pin construction subsequently assigns those names into ordinary objects. Migration derives its expected arm set from the recorded pin keys.

**Minimal reproduction**

1. Define a transition named `['__proto__']`.
2. Execute it and finish the recording.
3. Inspect `Object.keys(segment.pins.arms)`.
4. Change that transition's implementation while retaining the state schema.
5. Cross the original segment using the changed source machine.

The transition's pin disappears during construction. Migration consequently has no corresponding arm fingerprint to compare.

Foreign identity construction at `historyRecord.ts:340` has the same representation defect.

**Evidence:** Source-traced, supported by the prototype-assignment probe from A1.

**Class-level fix:** Preserve every pin through prototype-independent tables. Derive required arm coverage independently from recorded commands and compare the required and recorded domains before migration.

---

### A3. Medium — `Policy.restrict` reads inherited properties as extra restrictions

**Locations**

- [policyCompose.ts:371–391](packages/metakit/src/policyCompose.ts#L371)

The implementation validates extra rules using `Object.entries`, then retrieves them using unrestricted `extraRules[k]`.

**Minimal reproduction**

Define a policy with an ordinary rule named `constructor` or `toString`, then call:

```ts
Policy.restrict(policy, {})
```

The empty extra-rules object inherits a function under that name. The implementation treats it as an expression and constructs a conjunction containing `undefined` from `extra.node`.

A rule named `__proto__` additionally encounters the assignment defect at line 391.

**Evidence:** Source-traced.

**Class-level fix:** Use the same own-entry representation for validation, lookup and reconstruction.

## Class B — Decisions made from multiple observations of caller-owned values

### B1. High — Graph resume can authorize one value and return another

**Locations**

- [graph/resume.ts:145–159](packages/metakit/src/graph/resume.ts#L145)
- [graph/resume.ts:187–202](packages/metakit/src/graph/resume.ts#L187)
- [graph/resume.ts:218–221](packages/metakit/src/graph/resume.ts#L218)
- [graph/slice.ts:15–38](packages/metakit/src/graph/slice.ts#L15)
- [graph/slice.ts:45–59](packages/metakit/src/graph/slice.ts#L45)

`resume` evaluates grants against the supplied state, then independently traverses and projects that same caller-owned state. Its authorization decision and returned payload do not share an immutable observation.

**Minimal reproduction**

Use a state schema containing `secret: Schema.String`, a transition that reads `secret`, and a grant whose rule is `row.secret === 'public'`.

```ts
let reads = 0

const state = {
  get secret() {
    return ++reads === 1 ? 'public' : 'PRIVATE'
  },
}
```

The grant can observe `public`, while projection reads `PRIVATE`.

The same issue exists across multiple grant evaluations when the principal changes between reads. Binding definitions are also independently enumerated and retrieved at lines 140, 167 and 187.

**Evidence:** Source-traced. Full execution depends on the installed expression evaluator, which the sandbox prevented loading.

**Class-level fix:** Snapshot and validate state, principal and binding definitions once. Authorization, reachability, specialization and final projection should consume that same snapshot.

---

### B2. High — History records a different command from the transition it executes

**Locations**

- [loweredStep.ts:266–302](packages/metakit/src/loweredStep.ts#L266)
- [historyRecord.ts:95–110](packages/metakit/src/historyRecord.ts#L95)
- [historyRecord.ts:152–175](packages/metakit/src/historyRecord.ts#L152)
- [historyRecord.ts:198–239](packages/metakit/src/historyRecord.ts#L198)
- [historyMigrate.ts:79–96](packages/metakit/src/historyMigrate.ts#L79)

Dispatch selects the transition through an own-data-property read. Recording independently retrieves `_tag` through `Reflect.get`.

Those operations can observe different values, even without a getter.

**Minimal reproduction**

Define arms `A` and `B` with matching input schemas and different state writes.

```ts
const message = new Proxy(
  { _tag: 'A', input: {} },
  {
    get(target, key, receiver) {
      return key === '_tag'
        ? 'B'
        : Reflect.get(target, key, receiver)
    },
  },
)
```

The own descriptor identifies `A`. The subsequent ordinary property read identifies `B`. The recorded command names `B`, while the recorded writes come from `A`.

`replaySegment` subsequently applies those observed writes without reconstructing the original dispatch.

There is also a non-proxy variant. Dispatch accepts numeric tags through `asText`, whereas `readMessageTag` accepts only strings. A numeric tag `1` can execute arm `"1"` and be recorded as `""`.

**Evidence:** Source-traced. The two tag readers explicitly implement different semantics.

**Class-level fix:** Make successful dispatch carry its canonical arm name alongside the resolved arm and input. Recording must consume that result directly. Rejected-command metadata must similarly come from the original dispatch observation.

---

### B3. Medium — Graph reachability validates one sequence and consumes another

**Locations**

- [graph/reachable.ts:51–59](packages/metakit/src/graph/reachable.ts#L51)
- [graph/reachable.ts:117–123](packages/metakit/src/graph/reachable.ts#L117)

Messages and replies are checked with `forEach`, then consumed through iteration. JavaScript arrays can expose different sequences through those operations.

**Minimal reproduction**

```ts
const messages = [machine.transitions.Change]

messages[Symbol.iterator] = function* () {
  yield otherMachine.transitions.Private
}
```

Membership validation examines `Change`. Candidate construction receives `Private`.

An iterator yielding nothing instead causes a declared message to disappear from reachability.

**Evidence:** An isolated probe using the source's validation and candidate-construction statements returned the foreign candidate after membership validation succeeded.

**Class-level fix:** Materialize each source sequence once through checked array ingress. Validate and traverse the resulting stable sequence.

---

### B4. Medium — Temporal exploration can report exhaustive coverage after silently truncating starts

**Locations**

- [temporalBfs.ts:100–120](packages/metakit/src/temporalBfs.ts#L100)
- [temporalBfs.ts:156–158](packages/metakit/src/temporalBfs.ts#L156)
- [temporalBfs.ts:595](packages/metakit/src/temporalBfs.ts#L595)
- [temporalExplore.ts:143–162](packages/metakit/src/temporalExplore.ts#L143)

`prepareExploration` independently reads `options.from` for exclusivity, presence, length, slicing and exhaustiveness.

**Minimal reproduction**

```ts
let reads = 0

const options = {
  bounds: { maxStarts: 1 },
  get from() {
    return ++reads <= 4 ? [1, 2] : [1]
  },
}
```

Use a machine where state `2` alone satisfies the reachability target and expansion from `1` terminates.

The exploration visits only `1`, yet the fifth read tells it that no starts were excluded.

**Isolated probe result**

```text
{ n: 5, starts: [ 1 ], startsExhaustive: true }
```

This can produce `Unreached` with misleading exhaustion metadata.

`options.arms` also has independent presence and consumption reads at lines 156–158.

**Class-level fix:** Normalize exploration options once. Derive selected starts, truncation and reported coverage from the same captured collection.

---

### B5. Medium — Migration command upcasting reads input and supplied values twice

**Locations**

- [historyMigrate.ts:349–360](packages/metakit/src/historyMigrate.ts#L349)
- [historyMigrate.ts:364–375](packages/metakit/src/historyMigrate.ts#L364)
- [historyMigrate.ts:192](packages/metakit/src/historyMigrate.ts#L192)
- [historyMigrate.ts:247–254](packages/metakit/src/historyMigrate.ts#L247)

`upcastCommand` initially assigns `command.input` and `command.supplied`, then reads them again when applying their schema checks.

`crossSegment` independently reads `options.foreign` for its presence check and subsequent value. This diverges from the existing `readForeignOnce` boundary used by upcasting.

**Minimal reproduction**

Supply a schema-backed arm and a command whose input accessor returns a valid input once and throws on subsequent access.

```ts
let reads = 0

const command = {
  _tag: 'Sent',
  arm: 'Change',
  get input() {
    if (++reads > 1) throw new Error('second read')
    return { amount: 1 }
  },
  supplied: {},
}
```

The second access occurs while evaluating the arguments to `checkPart`, before the checker can translate the failure into `UpcastRefused`.

**Evidence:** Source-traced.

**Class-level fix:** Capture command fields through one guarded ingress operation, then pass only captured values to schema checks. Reuse the foreign-option reader throughout migration.

---

### B6. Low — Query readiness can throw before returning its structured result

**Locations**

- [graph/readiness.ts:23–41](packages/metakit/src/graph/readiness.ts#L23)
- [graph/readiness.ts:276–302](packages/metakit/src/graph/readiness.ts#L276)
- [graph/readiness.ts:310–315](packages/metakit/src/graph/readiness.ts#L310)

The symbol preflight walks `Object.entries` and `Object.values` directly. Residualization and missing-parameter detection subsequently read the original environment again.

**Minimal reproduction**

```ts
const partial = {
  get unused() {
    throw new Error('unreadable')
  },
}
```

Even a predicate independent of `unused` can throw during the symbol preflight. No structured readiness result is returned.

The optional `prepare` callback also has separate presence and invocation reads.

**Evidence:** Source-traced.

**Class-level fix:** Use one guarded observation of the partial environment for symbol detection, residualization and readiness determination.

## Class C — Mutable authoritative representations

### C1. High — A policy rule can be replaced after identity validation

**Locations**

- [ops/core.ts:91–96](packages/metakit/src/ops/core.ts#L91)
- [policyMake.ts:140–147](packages/metakit/src/policyMake.ts#L140)
- [policyMake.ts:394–418](packages/metakit/src/policyMake.ts#L394)
- [policyMake.ts:420–439](packages/metakit/src/policyMake.ts#L420)
- [policyRun.ts:57–76](packages/metakit/src/policyRun.ts#L57)
- [policyCompose.ts:257–272](packages/metakit/src/policyCompose.ts#L257)

The container of ordinary rules is frozen, but the rule expression objects inside it remain writable. Always-applying rule expressions receive a separate freeze.

`ruleOf` validates membership by identity and subsequently returns the mutable rule. Composition separately retains the original raw nodes in a `WeakMap`.

**Minimal reproduction in JavaScript**

```js
const rule = policy.rules.read

Reflect.set(rule, 'node', Expr.lit(true).node)

Policy.allow(policy, rule, env)
```

A previously denying rule can now evaluate as true, including when its original effective node contained an always-applying denial.

Reconstructing the policy through composition can restore the original denial because composition reads the separately retained raw representation.

**Evidence:** Source-traced. `wrap` creates an ordinary writable `node` property and ordinary policy rules receive no corresponding freeze.

**Class-level fix:** Make the authoritative expression graph immutable at construction. Have evaluation, composition, hashing and explanation derive their meaning from that same protected representation.

## Seam assessment

| Concept | Divergence | Findings |
|---|---|---|
| Definition names and membership | Own-property construction versus inherited lookup and assignment | A1–A3 |
| Policy obligations | Effective rule objects versus retained raw expressions | C1 |
| Authorization and projection | Independent observations of state and principal | B1 |
| Message identity | Descriptor-based dispatch versus ordinary property access | B2 |
| Reachability | Membership validation versus iterator consumption | B3 |
| Exploration completeness | Selected starts versus separately measured starts | B4 |
| Admission and refusal | Guarded schema admission versus unguarded outer reads | B5–B6 |

These are predominantly Rule 35 and Row 298 failures. B2 and C1 additionally demonstrate why Rule 47 needs agreement across readers of a concept.

## Recommended repair order

1. **Policy enforcement:** A1, A3 and C1. Establish immutable policy construction and prototype-independent named tables.
2. **History integrity:** A2 and B2. Carry canonical dispatch identity into recording and independently establish pin coverage.
3. **Graph authorization:** B1 and B3. Authorize and project one captured state using validated source collections.
4. **Public ingress:** B4–B6. Consolidate options, command and partial-environment traversal.

Each repair should have generated conformance cases covering computed `__proto__`, `constructor`, `toString`, accessors, descriptor traps, divergent iterators and second-read throws.

## Coverage limitations

I did not establish additional confirmed defects in compiled migration guard handling, Temporal shrink preservation, redaction marker traversal, or schema-less transition handling. Their absence from the findings is **not a soundness clearance**. End-to-end checks for those crossings, along with equality behavior for lone surrogates, negative zero, cyclic values and non-enumerable fields, remain incomplete.

The audit should therefore remain open for runtime verification before W12 item 80(d) is marked complete.