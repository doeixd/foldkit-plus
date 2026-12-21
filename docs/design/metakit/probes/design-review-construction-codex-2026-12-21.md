# Design review: construction (Codex)

- Reviewer: Codex gpt-6.3-astra
- Date: 2026-12-21
- Note reviewed: docs/design/metakit-construction-DESIGN.md
- HEAD at review: 727f2237d

---

# Independent design review — W12 item 75

**Verdict: Rework.** Adopt the direction of row 293, but revise the representations, admission rules and table contracts before implementation. The proposed design does not yet make its three bad constructions impossible. Two proposed changes could introduce new soundness defects.

I reviewed the working tree at `727f2237d`, including the current seam map, decisions 288–295, the status report and item 69's phase-1 design. I ran read-only, in-memory probes against the current source and Effect 4.2.0. The type probes used the repository's TypeScript 6.0.3 language-service API with strict mode and `exactOptionalPropertyTypes`. I did not run `tsc`, modify files or run the full test suite.

Below, **DESIGN** means `docs/design/metakit-construction-DESIGN.md`. Source paths are relative to `packages/metakit/src/`.

## High severity

### H1. `Checked<S>` is forgeable through ordinary typed operations

**Evidence:** DESIGN:47–67, 146–152, 473–476. `transitionObserve.ts:317–326,382–393`, `loweredObserved.ts:572–576`. `node_modules/foldkit/dist/struct/index.d.ts:7–16`.

The proposed private-member intersection rejects a direct spread. It does not reject a generic spread.

I checked this against the proposed declaration:

```ts
function change<T extends Account>(account: T) {
  return { ...account, balance: -1 }
}

useChecked(change(checked))
```

This compiles without a cast. The inferred intersection retains `T`, including its private member.

| Operation | Probe result |
|---|---|
| Direct spread with changed balance | Rejected |
| Generic spread with changed balance | Accepted |
| `Object.assign({}, checked, { balance: -1 })` | Accepted |
| `structuredClone(checked)` | Accepted |
| `JSON.parse(JSON.stringify(checked))` | Accepted through `any` |
| `modifyFields(checked, …)` | Mark lost |
| `makeModifyFieldsFor<Account>()(checked, …)` | Mark retained despite modification |
| Replace a checked Model field with a direct spread | Rejected |
| Replace it with another checked result | Accepted |

There is an instance inside MetaKit itself. `Machine.applyObserved<State>` returns `State`, and its Schema check is optional. In a runtime probe I applied an observed write of `0.5` to a checked copy of `{ n: 1 }` whose Schema requires an integer. Replay returned `{ n: 0.5 }`. The reference step refused that result as `State`. The proposed type would preserve the mark through this operation.

The census in DESIGN:443–445 would miss a generic identity-preserving transformer because its declaration never mentions `Checked`.

**Recommendation:** Use an opaque checked-state handle with a private runtime payload and a read-only projection. Preserve identity by returning the original handle on a no-op. A Foldkit Model can hold that handle as a field.

If retaining the raw TEA state is essential, describe the intersection as an ergonomic indication of prior admission, and explicitly give up the unforgeability claim. Keep validation at every trusting boundary.

### H2. The intersection makes legal states unrepresentable

**Evidence:** DESIGN:53–64, 511. `transitionMake.ts:217–245`, `transitionStep.ts:214–224`.

`S & StateMark` eliminates `null` and `undefined`. It can also collapse to `never` when a legitimate field conflicts with the private member.

My type probe confirmed both failures. My runtime probe confirmed that the current API successfully constructs and steps transitions over all of these states:

- `Schema.Null`
- `Schema.Undefined`
- `Schema.NullOr(Schema.Int)` with a null start
- `Schema.Struct({ checkedState: Schema.String })`

T12, which exercises arithmetic on a number, does not establish support for the state domain.

An opaque handle solves this independently of the state's shape. A private symbol name alone would address the field collision while leaving the nullish cases unresolved.

### H3. Sharing reference and lowered admission marks is unsound

**Evidence:** DESIGN:75, 140–150. `compileHeld.ts:14–38`, `loweredWrittenCheck.ts:45–47,122–129,236–260`, `copyWalk.ts:184`, `stepCheck.ts:190–201,337–345`.

The reference and lowered checks have different accepted representations.

I compiled a transition over a record containing an integer and `Schema.Option(Schema.Int)`. The transition changed the integer, forcing a new result.

| Input's Option representation | Compiled result | Reference step on that result |
|---|---|---|
| Plain `{ _tag: 'Some', value: 3 }` | Success, frozen, registered in `made` | `State` refusal |
| Effect `Option.some(3)` | Success, frozen, registered in `made` | Success |

The proposed shared marks could cause the reference checker to accept the first object through its `known.has(value)` shortcut. `copyWalk` already reuses a value registered in `made`.

The lowered checker also excludes tables with untrusted indexes from its cache (`loweredWrittenCheck.ts:260,358–359`). A shared cache must preserve that restriction.

**Recommendation:** Keep admission marks specific to the check contract and representation. Share the cache machinery. Share entries only where the equivalence of the two admission predicates has been established. Test both directions, including Options, keyed tables, sets and nested forms.

### H4. Machine admission cannot guarantee admission by every arm

**Evidence:** DESIGN:89–97, 150–152, 484. `machineTypes.ts:257–290`, `machineRun.ts:83–100,162–175`, `machineEachFold.ts:692–708`. `test/machine-owner.test.ts:49–59`.

The proposed statement that a typed caller cannot reach a start-blamed refusal is false.

I built a machine with an integer state, an ordinary arm that writes `1`, and another arm whose own Schema requires an even integer. Starting at `2`:

1. The ordinary arm succeeded and returned `{ a: 1 }`.
2. `Machine.affordances` listed both arms as available.
3. Dispatching the even-only arm returned `State`.

This is a successful machine-produced state. No cast, mutation or wire input was involved.

Checking every arm's owners at machine admission would impose a new invariant on the entire machine. Preserving that invariant would also require every arm's successful output to satisfy every other arm's owners. Some machines would have an empty admissible domain. Row-dependent checks introduced by `Machine.each` further complicate that interpretation.

**Recommendation:** Machine admission checks the machine's root Schema. Transition admission checks that transition's owners. Dispatch checks the selected arm's additional obligations.

Keep `Machine.update` total. Retain `dispatch` as the structured refusal API. Do not throw merely because the refusal is classified as start-blamed. If the design needs a throwing API, its contract needs a separate decision.

### H5. The door inventory is incomplete, and some doors have no check to extract

**Evidence:** DESIGN:101–119, 443–445. `transition.ts:47,55–58`, `transitionRun.ts:47–60`, `transitionStep.ts:139–150,214–217,268–272`, `transitionAssemble.ts:37–64,74–82`.

Both `Transition.evaluateStep` and `Transition.stepWith` are publicly exported. Neither appears in the proposed inventory.

Other uncovered or misclassified sites include:

| Site | Required treatment |
|---|---|
| `History.recording` | Takes the actual start. `record` consumes the accumulator (`historyRecord.ts:48–87,198`). |
| `History.authorContract` | Separate start-taking constructor (`historyAuthor.ts:221–235`). |
| `History.witness` | Receives its start inside `input.before` (`historyBuild.ts:379–403`). |
| `Machine.startsOf` | Publicly exported and validates starts (`machine.ts:42`, `machineStart.ts:77–96`). |
| `Machine.applyObserved` and lowered replay | Can change a value while retaining its inferred state type. |
| `hostBatch` | Receives raw state and dispatches it (`hostBatch.ts:412–434`). |
| `compile/stored` | Returns stored module source, rather than a callable step (`compileStored.ts:1–18`). |

More fundamentally, `Transition.assemble` accepts parts with no root Schema and no owners. I constructed such a transition from existing parts. Its `keeps.written` was `None`, and it successfully stepped an invalid integer state. Both state stages explicitly skip the check in this case.

`Interpreter.load` also admits an empty `keeps` array structurally (`interpreterLoad.ts:44–51,162–170`).

**Recommendation:** Separate executable definitions from construction-time parts. Require a root admission capability on every executable definition, including a trusted loaded definition that has no runtime Schema object. Make the raw stepping implementation internal, or give every published entry point the same admission contract. Extend the census to nested parameters, callbacks, generic transformers and returned callable values.

### H6. The absence descriptor conflates storage with guaranteed admission

**Evidence:** DESIGN:189–192, 218, 279–304. `absence.ts:43–65`, `absenceShape.ts:159–173`, `abstract/fits.ts:185–193`, `prove/transition.ts:263–290`.

The existing distinction between `nullWrite` and `absentWrite` is significant.

I probed these cases:

| Schema | Current `absentWrite` | Current `nullWrite` | `Schema.is(schema)(null)` |
|---|---|---|---|
| `Schema.Unknown` | `null` | `refused` | true |
| `Schema.Date` | `null` | `refused` | false |
| `Schema.NullOr(Schema.Int)` | `null` | `fits` | true |
| `Schema.Int` | `refused` | `refused` | false |

The first two leave the final decision to the Schema. The proposed fifth form, `opaque`, makes both look like a successful null store. Defining `mayBeAbsent` as `forms.size > 0` would additionally change existing read-side behavior for declarations.

This matters to proof soundness. A stored candidate of `null` does not establish that a write fits.

**Recommendation:** Give the descriptor two distinct facts:

- The declared absence forms, preserving the existing four.
- The disposition when no declared form exists, including deferral to the whole check.

Derive the storage action, guaranteed-fit verdict, read-side absence and witness eligibility separately from that one descriptor. A symbolic reader must refuse or remain undecided where its evidence cannot settle a deferred check.

### H7. Required `plan` does not establish coverage of every write

**Evidence:** DESIGN:192, 208–218. `writeHoldsOf.ts:192–209,347–403`, `writeHoldRun.ts:85–104`, `transitionAssemble.ts:105–118`, `writeHolds.ts:273–316,614–633`.

There are several legitimate reasons the current writer has no `Absence` step:

- A nullable place can store a null unchanged.
- A direct Option place uses `HoldPlan.Option`.
- A recursive plan can terminate at an ancestor.
- A variant-specific target can have no applicable plan.
- A transition can lack a root Schema.

I confirmed that a normal transition writing null to `NullOr(Int)` has neither `holds` nor `optionHold` and succeeds.

I also reproduced a stale-plan problem through public `Transition.assemble`. Reassembling a write originally compiled for `Int` under a `NullOr(Int)` target retained the old `optionHold`, because assembly spreads the old write and adds no replacement when the new plan is absent. The rebound transition refused a null that a freshly constructed equivalent accepted.

**Recommendation:** Represent the identity action explicitly. Distinguish identity, checked conversion, structural impossibility and unavailable construction information. Rebuild executable writes from equations without copying derived metadata. One maker must bind the target, its Schema-derived storage decision and the executable hold together.

The new construction also has to cover `Path.set`, `Rec.make`, `Rec.with`, `Arr.with`, opaque writes, variant selection, each patches and both lowered plan families.

### H8. `Along` and `Absence` remain forgeable by spread

**Evidence:** DESIGN:178–184, 233–248, 266. `nodeTree.ts:65–73,267–268`, `path.ts:169–198`.

Both proposed interfaces use a unique-symbol property. Unlike a private class member, its type survives a spread.

My type probe accepted:

```ts
const broken: Along = {
  ...validAlong,
  segments: ['a'],
  forms: [],
}
```

It also accepted a spread replacing an authentic absence descriptor's forms with another set.

There is a second hole. A caller can associate an authentic `Along` with an unrelated `ast`, or choose `Along.storage` for a Schema-backed path. Correct length alone does not establish correct meaning.

**Recommendation:** Make the path node itself the product of a controlled constructor. Bind the read positions, terminal Schema, binder and relevant storage metadata together. Use immutable, privately constructed data and validate at trust boundaries. Avoid exposing independently replaceable `segments` and `along` fields.

Represent storage-only paths as an explicit construction case with a justified source. A general-purpose fallback would recreate the original defect under a required field.

### H9. Refusal classification needs the claim and the occurrence

**Evidence:** DESIGN:331–352. `prove/migration.ts:243–246`, `prove/transition.ts:673–675`, `abstract/replay.ts:350–406`, `test/refusal-blame.test.ts:19–45`.

**Yes, whether a refusal counts must depend on the claim.** The existing probe is decisive.

| Claim | `Evaluation` refusal |
|---|---|
| Migration succeeds on every admitted input | Counterexample |
| A successful transition preserves its Schema | No counterexample |

Even a claim-by-reason matrix is insufficient by itself. The Abstract replay distinguishes the checked candidate, its bound Schema and an `Invalid` propagated from a nested evaluation.

There is also an earlier classification problem. `writtenStage.ts:60–65,85–93` can emit an `Invalid(Selection)` during the state copy. I reproduced this with a getter-backed integer field. The draft's refusal table assigns `Invalid` exclusively to a write or `Written`, with definition blame.

**Recommendation:** Separate the information into three things:

1. The reason and its payload.
2. The occurrence, including stage, owner, write or evaluation position and nested provenance.
3. The consequence for a particular typed claim, including whether its domain and replay obligations were met.

The same reason can have different consequences for different claims without duplicating its definition.

## Medium severity

### M1. The proposed refusal ranking cannot be reconstructed from `Refused`

**Evidence:** DESIGN:350–352. `transitionStep.ts:43–65,230–260,448–471`, `writtenStage.ts:280–295`, `hostBatch.ts:325–353`.

`Evaluation` does not carry the index of its expression or identify whether it arose during a write value, emit, hold or mutation. An `Invalid` does not identify its owner index. `Origin.Write` is sometimes inferred afterward from the failed place.

`hostBatch` currently projects every `Invalid` to `Written`, and `Evaluation` carries no stage there. The reference also has a deletion refusal during mutation.

A function `rank(refused, step)` cannot recover information that has already been discarded.

Have the execution pipeline establish precedence when it observes a refusal. Retain the necessary provenance internally, and specify which projections deliberately omit it. Test competing failures, including nested row steps and multiple failing owners.

### M2. `Along` misses existing readers and rewrite sites

**Evidence:** `path.ts:272–316,494–513`, `nodePaths.ts:109–155`, `artifactClaims.ts:253–285`, `historyReplay.ts:247–254`, `packages/entity/src/writeTransition.ts:72,129–132`.

I reproduced a concrete disagreement using `Path.from(Schema.Struct({ v: Schema.Unknown })).v` with an Effect `Some(1)` at `v`.

- `Path.get` returned `Some(1)`, having unwrapped the held Option.
- `Expr.evalResult` refused the same read as `unsupported`.

The path carried `['exact', 'value']`. `Path.get` uses `readAt` and runtime shape rather than the per-position forms. This case is outside the admitted logical-value domain, which limits the claim, but it demonstrates that changing `PathNode` alone cannot make every reader interpret its forms.

Other required cases include rerooting while preserving storage form, binder reads, narrowing, prefixing, dependent packages constructing nodes, and `Opaque` environment reads.

The decoder also deliberately allows equivalent forms at an `exact` position. A strict derive-and-compare implementation must preserve that compatibility or explicitly revise the encoding contract.

Finally, `Node.key` currently ignores forms (`nodeKey.ts:93–119`), despite the comment in `nodeTree.ts:63`. The draft should resolve this against the equality work before promising unchanged identity semantics.

### M3. The stage table needs a tuple-preserving design

**Evidence:** DESIGN:311–327. `writeStepOrder.ts:19–56`, `historyWire.ts:54–64`.

`StepTable.map(row => row.stage)` loses the positional literal types used by the history wire's `StepOrder[0]` and `[1]`.

I reproduced the resulting type error in the in-memory TypeScript probe. Each indexed element becomes the union of all stages, including non-checking stages.

Preserve the ordered tuple through construction, or derive the history admission group from explicit stage metadata. Prefer the latter because it also removes the assumption that the first two positions always own that classification.

### M4. The tables do not yet constitute the single answer

**Evidence:** `packages/metakit/docs/seams.md:22–27,101–137`. DESIGN:325–352, 402–420.

The current map identifies several remaining independent implementations.

| Concept | Remaining readers requiring an explicit treatment |
|---|---|
| Null storage | `loweredHold.ts:161–187`, the direct Option branches and record/variant holding |
| Step stages | Each patches, lowered execution, Abstract checking, symbolic proof, loaded execution |
| Refusal | History projections, Temporal, Abstract replay, both proof claims, SQL refusal lowering |
| Read forms | Path access, SQL builders and rewrites, residualization, history snapshots, downstream node builders |

A list of stage names cannot enforce when a reader evaluates, stops, retains a candidate or propagates an inner refusal. Item 76 owns that larger pipeline.

`WhyFields` also needs representation parameters. The lowered `Why` excludes `Unobservable` (`loweredBase.ts:80–104`), and the history wire explicitly excludes it (`historyWire.ts:66–97`). The reference and lowered refusal classes have different runtime representations. Derive the applicable projections and assert their intended differences.

### M5. `checkedSchema` needs a real codec contract

**Evidence:** DESIGN:96, 134–138. `machineTypes.ts:234–241`, `transitionShape.ts:203–216`, `historyRunner.ts:285–292`.

The existing machine state Schema erases its encoded type and service requirements to `unknown`. A transition can have no state Schema at all. The proposed `Schema.Codec<Checked<StateOf<X>>, Encoded>` signature neither derives `Encoded` nor preserves decoding and encoding services.

The History runner also uses a purpose-built history value codec. Replacing it with the ordinary state Schema would lose part of the existing wire contract.

Include checked decoding for definitions that genuinely retain their codec. Preserve the encoded type and both service parameters, make refusals structured Schema failures, and test transformed Schemas and round trips. Other executable definitions should expose admission over their actual representation.

### M6. The proposed order misses an independent verification prerequisite

**Evidence:** `docs/design/metakit/decisions/294.md:11–17,25–26`, `docs/design/metakit/workstreams/W12/item-78.md:14–22`.

Row 294 requires an independent oracle before further consolidation. Item 78 explicitly places the specification step before item 75's tables. The current small-agreement suite has independent Schema laws (`test/small-agreement.test.ts:25–28`), but the specified `test/spec/` implementation is absent.

The draft currently relies too much on comparing consumers that will eventually share the same implementation. Swapping the priority of two absence forms could then make every consumer agree on the same wrong result.

Require independent expected outcomes for the hold law and independent execution-order tests before removing the existing copies. Compare the complete observable refusal, including origin and ordering information relevant to the claim.

### M7. The 10–11 day estimate is too low

**Evidence:** DESIGN:427–457, item 69 phase-1 design:297–331.

My recount of tracked TypeScript files found:

| Search | Current count |
|---|---:|
| `Node.Path(` in MetaKit source | 111 across 65 files |
| `Transition.step(` in MetaKit tests | 811 |
| `Transition.run(` | 311 |
| `Machine.dispatch(` | 224 |
| `Machine.update(` | 37 |
| `stepObserved(` | 209 |
| `History.author(` | 55 |
| MetaKit test files matching the principal execution API searches, including Compile | 252 |
| Matching MetaKit example files | 47 |
| Matching downstream files importing MetaKit | 29 |

These are textual counts, including possible comments and calls that will not need an edit. They establish the scale of the migration.

The draft's path-site count is accurate for its particular search. Its estimate omits the redesigned admission representation, cross-representation testing, codec typing, downstream path constructors, public replay APIs and current gate work.

My planning estimate, assuming item 69 supplies its `Top` infrastructure:

| Work | Engineering days |
|---|---:|
| Checked-state representation, doors and migration | 7–10 |
| Write construction and absence semantics | 3–5 |
| Path construction and read agreement | 3–5 |
| Stage, refusal and claim tables | 4–6 |
| Integration, mutations, budgets and review fixes | 3–4 |
| **Total** | **20–30** |

This excludes item 78's independent specification implementation and item 76's generic execution pipeline. The estimate is a judgment, not a measured implementation cost.

## Low severity

### L1. Several descriptions are now stale

| Draft assumption | Current source |
|---|---|
| Bundle writes carry `nullable` | `bundleSchema.ts:59–88` carries `PortableAbsence`. |
| Bundle codec v3 is pending | `artifactSchema.ts:12` already declares version 3. |
| Loaded steps have no state checks | `bundleLoadable.ts:68–81,114–120`, `interpreterLoad.ts:140–170` carry owner checks. |
| Loaded paths always have no forms | `interpreterLoad.ts:215–218`, `bundleDecode.ts:197–212` preserve and check forms. |
| Lowered absence lives in `loweredRows.ts` | `loweredHold.ts:23–69,161–187` owns the mirror and the `UnkeyedPlan` distinction. |
| Checking stages are duplicated | `writeStepOrder.ts:37–44` already supplies `CheckingStages`. |
| Evaluation reasons are duplicated | `refusalReasons.ts:9–21` already supplies the reason list. |
| The seam map is forthcoming | The map and its gate exist. |

The migration should extend these existing modules, avoiding a second table or an unnecessary format bump.

### L2. The census and migration plan need stronger proof of coverage

**Evidence:** DESIGN:433–446. `scripts/rules.mjs:218–221,250–278`, `test/version-keys.table.ts:1–16`.

The current gate already enforces type composition, absence boundaries, version keys and the seam map. Register the new checks there.

A maker census based on a return type containing `Checked` would flag legitimate consumers returning checked values, while missing generic transformers that preserve a mark accidentally. Check construction operations and public signature contracts separately.

Keep the existing invalid-start tests running through the real doors. Replacing them with tests of `check` alone would discard the regression coverage that found the original defect.

## Inference and call-site DX

The proposed consumer pattern is sound in direction:

```ts
<X extends Transition.Top>(
  transition: X,
  state: NoInfer<Checked<Transition.StateOf<X>>>,
  input: NoInfer<Transition.InputOf<X>>,
)
```

Retain item 69's non-distributive accessors and `parts` funnel. My isolated probe confirmed that an invariant state accessor admits a union whose members agree on their state and reduces incompatible states to `never`.

The call site should also use the existing typed arm reference, satisfying rule 22:

```ts
const withdraw = Machine.intent(AccountMachine.transitions.Withdraw)
const initial = Option.getOrThrow(AccountMachine.start)

const [next] = Machine.update(
  AccountMachine,
  initial,
  withdraw.message({ amount: 15 }),
)
```

This is the recommended call-site shape for the redesigned API, not a claim that the proposed checked API is already implemented.

The composition table should additionally cover nullable roots, private-name collisions, generic spreads, observed replay, checked Model fields, `makeModifyFieldsFor`, two equal TypeScript types with different refinements, multiple arms, loaded definitions, and both compiled representations.

**Effect Equal and Hash:** The phantom mark has no runtime property, so it introduces no equality or hash distinction. I confirmed that a plain cloned record and its original compare equal and hash alike despite only the original being frozen. Effect caches structural results (`node_modules/effect/src/Equal.ts:144–153`, `Hash.ts:98–99,142–144`). Equality and hashing cannot establish admission. If a handle is adopted, explicitly define how it compares, hashes and encodes its payload.

## Answers to the six open questions

| Question | Answer |
|---|---|
| **1. Should evaluating readers take `Checked`?** | **For whole-state readers, yes.** Require admission for `Graph.reachable` and `Graph.resume`. Preserve partial evaluation for `Transition.can`, `Machine.affordances` and `intent.can`. Their real parameters are partial environments (`can.ts:42–74,141–158`). A partial structural type also admits a complete object, so a stronger whole-state guarantee requires an explicit distinction between the two kinds of evidence. |
| **2. Which owners should `Machine.check` check?** | **The machine's root Schema.** Transition admission checks that transition's owners. The selected arm retains its extra obligations. A checked machine state can still produce `Why.State` at an arm, and `update` must account for that. |
| **3. Include `checkedSchema` in A?** | **Yes, for definitions carrying a usable codec.** Copying and freezing are reasonable parts of constructing an admitted value. Preserve codec services, transformed encodings, structured failures and the History wire's existing behavior. Loaded and emitted definitions need their representation-specific admission function. |
| **4. Introduce `UnplacedWrite`?** | **Use a non-executable definition containing the existing `WriteEquation` values.** Placement builds executable writes and their required plans. A second independently maintained write hierarchy is unnecessary. Preserve legitimate carried child obligations when binding the outer definition. |
| **5. Remove independent `write` from the descriptor?** | **Yes, once the descriptor is complete.** Four declared forms plus an explicit fallback disposition are sufficient for the null-storage decision. Preserve the distinction between storage and guaranteed admission. Derive the existing wire field and compare it during decoding. |
| **6. File the `omitsNull` drift?** | **No new filing is warranted from this observation.** The shipped source already uses `absentWrite` in `transitionReplace.ts:102`, `ops/recSchema.ts:340` and `machineEachSubstitute.ts:161`. `test/absence-readers.test.ts:252–292` exercises precisely the optional union case, and `test/absence-boundary.test.ts:725–743` guards the class. |

## Recommended implementation order

1. Revise the admission representation and executable-definition boundary. Resolve the machine-owner and compiled-representation counterexamples first.
2. Complete item 78's independent coverage for the concepts being consolidated.
3. Introduce the complete absence decision and executable write construction, preserving `UnkeyedPlan` and the existing bundle contract.
4. Introduce controlled path construction across the actual seam-map readers and downstream constructors.
5. Establish claim-specific refusal classification and occurrence provenance alongside item 76's pipeline.
6. Migrate the public doors with item 69 step 4, run the composition and mutation tables, and account for every affected version key and performance budget.

**Final judgment:** Row 293 is worth pursuing. The design should retain its single-source semantics, typed references and runtime validation. The private intersection, unconditional cache sharing, global refusal blame and incomplete write/path constructors need redesign before the note can serve as an implementation specification.

No files were changed.
