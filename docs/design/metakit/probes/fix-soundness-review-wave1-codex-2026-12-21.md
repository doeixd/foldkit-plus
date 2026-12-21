# MetaKit Wave 1 — Independent fix & soundness review

| | |
|---|---|
| Reviewer | Codex — independent other-family review |
| Date | 2026-12-21 |
| Commits reviewed | `195b561e1`, `803b76be5`, `59fc18e7d`, `2cb4d0c89`, `6a4c4fede` |
| Review baseline | `6a4c4feded6b6d360c669eb1b51b2b4bed85ed5a` |
| HEAD at completion | `9287abcc1c58d2459efda5782242839485752e78` |
| **Verdict** | **Findings (fix required)** |

The fixes address the original examples, and several are good improvements by construction. However, **the admission and write-ordering classes remain open**. In particular, public reassembly can construct a transition whose concrete result contradicts a proved postcondition, and machine composition can discard admission checks recovered by the new loader.

The shared branch advanced during review. The additional commit concerns #912 and changes the abstract checker and replay. I have kept the five requested commits as the review baseline.

**Verification limitation.** This is a static source and control-flow review. I inspected the commit diffs, source, regression tests, mutation changes, issue descriptions and review guidance. An in-memory Node probe could not import the sandboxed Effect installation. I therefore distinguish source-derived counterexamples from executed reproductions. I ran no `tsc`, made no workspace changes and did not rerun the mutation or CI suites.

## 1. Findings summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| H1 | **High** | #922, #920 | `Transition.assemble` accepts overlapping writes that invalidate the checkers' post-state substitution. |
| H2 | **High** | #921, #923 | `Machine.each` loses loaded input and supplied admission. |
| H3 | **High** | #921, #923 | Declared-state placement through `insideState` discards loaded admission again. |
| H4 | **High** | #921, #923 | Binding or lifting a loaded transition can replace its original state ownership checks. |
| M1 | Medium | #921 | The empty-owner check and owner construction read the definition separately. |
| M2 | Medium | #922 | The per-write stage model remains duplicated across independent readers. |
| M3 | Medium | Rule 43 | Five size ceilings were raised with aggregate measurements, without sufficient per-change attribution in the reviewed diff. |
| L1 | Low | #921 | Several comments still describe the former unchecked loaded-step behavior. |

## 2. High-severity findings

### H1 — Public reassembly admits writes for which the checker proves the wrong post-state

**Affected files**

- `packages/metakit/src/transition.ts:47`
- `packages/metakit/src/transitionMake.ts:179–210,276`
- `packages/metakit/src/transitionAssemble.ts:83–127`
- `packages/metakit/src/transitionStep.ts:258–265`
- `packages/metakit/src/abstract/afterWrites.ts:158–210`
- `packages/metakit/src/abstract/check.ts:67–89`
- `packages/metakit/src/prove/transition.ts:875,913–914`

**Class.** Construction admits a definition outside the domain assumed by its semantic readers.

`Transition.make` correctly checks that no two write targets overlap. `Transition.contract` and bundle decoding also use the shared `writeTargetsProblem` check.

`Transition.assemble` is publicly exported. It rebuilds the variant and hold metadata, but never performs that target check.

This matters because the step and the post-state substitution use opposite effective ordering for repeated targets.

| Reader | Behavior |
|---|---|
| `transitionStep.ts:258–265` | Applies all writes in order. The last write wins. |
| `abstract/afterWrites.ts:166–176` | Returns the first matching write. |
| `abstract/afterWrites.ts:224–230` | Correctly searches backwards for a prior parent write. |
| `abstract/check.ts:71–72` | Uses the first-match substitution for `next`. |
| `prove/transition.ts:875` | Uses the same substitution for postconditions. |

#### Counterexample

Construct two individually valid transitions over `Schema.Struct({ x: Schema.Int })`, both with empty input and unconditional guards.

- Transition A writes `x = 1`.
- Transition B writes `x = 2`.

Reassemble their equations through the public API.

```ts
const combined = Transition.assemble({
  ...a,
  writes: [...a.writes, ...b.writes],
})
```

Use the starting state `{ x: 0 }` and input `{}`.

The concrete step applies both equations and leaves `{ x: 2 }`.

Now check the goal `next.x === 1`.

The checker substitutes the first matching write into `next.x`. The resulting goal is `1 === 1`. Both writes are individually valid integers, and neither has a parent precondition.

**The source trace yields a false `True`.** The corresponding `ensures` expression is vulnerable to the same substitution in the solver.

The new backwards search in `parentValueAt` does not fix this. It makes parent reachability aware of earlier writes while final-state substitution retains its previous assumption of disjoint targets.

Parent-child targets have the same underlying construction defect. For example, assigning `r = { x: 1 }` and subsequently assigning `r.x = 2` permits the first assignment to determine the projected final value.

#### Required fix

Move the existing overlap invariant to the shared construction boundary. Every publicly constructible transition should satisfy it before its write metadata is compiled.

Reuse `writeTargetsProblem`, extracting a dependency-neutral leaf if the current import graph prevents that.

Add regression cases for:

- Repeated targets.
- Parent followed by child.
- Child followed by parent.
- Root followed by a descendant.
- Overlapping equations assembled from independently valid transitions.
- A `checkGoal` or `ensures` claim that would otherwise become incorrectly `True`.

If ordered overlapping assignments are intentionally supported, the alternative is considerably larger. Every final-state reader must implement the same sequential update semantics. The existing `Transition.make` contract favors rejecting these definitions.

**Disposition — blocking.**

---

### H2 — `Machine.each` drops loaded input and supplied admission

**Affected files**

- `packages/metakit/src/interpreterLoad.ts:240–245,365–372`
- `packages/metakit/src/machineEachInput.ts:104–132`
- `packages/metakit/src/machineEach.ts:132,183–198,215–251,285–308`
- `packages/metakit/src/transitionAssemble.ts:33–35,48–50,105–109`

**Class.** Reconstructing admission from optional Schemas loses information carried independently of those Schemas.

A loaded transition intentionally has:

- `inputSchema = None`
- `suppliedSchema = None`
- `stateSchema = None`
- Actual admission in `accepts`, `keeps.input`, `keeps.supplied`, and `keeps.written`

The fix correctly recognizes this distinction in `withStateSchema` and `Transition.lift`.

`Machine.each` does not.

When `placedInputSchema` sees `inputSchema = None`, it constructs a struct containing only the row key. The lifted transition is then assembled with that new input Schema and the child's absent supplied Schema.

The result no longer has the child's original admission obligations.

#### Counterexample

Use a loaded child transition with:

- Row state `{ id: string, x: number }`.
- Input `{ amount: Int }`.
- Supplied `{ limit: Int }`.
- Guard `true`.
- A simple declarative assignment `x = 1`, independent of the input and supplied values.

Place it through `Machine.each` on a keyed list containing `{ id: "a", x: 0 }`.

| Input | Supplied | Required child outcome |
|---|---|---|
| `{ id: "a", amount: 1.5 }` | `{ limit: 1 }` | `Input` |
| `{ id: "a", amount: 1 }` | `{ limit: 1.5 }` | `Supplied` |
| `{ id: "a" }` | `{ limit: 1 }` | `Input` |

The reconstructed outer input checks the key. The reconstructed supplied admission accepts anything.

The simple declarative write is important. `machineEach.ts:183–198` has a fallback that calls `stepWith` for certain stepped fields. That fallback can incidentally recover child admission. Ordinary substituted writes need not enter it.

Consequently, admission can depend on which implementation the placement chooses for the write.

`Machine.each` also loses the read-once guarantee for supplied data when it reconstructs an absent supplied Schema without preserving the loaded whole check.

#### Required fix

Make placement transform the complete admission obligation.

For the keyed input, extend or project the child's recorded admission with the row key, including the existing nested-input behavior when the key collides with a child input field.

For supplied values, preserve the original recorded admission unchanged.

Add joint tests covering loaded children with:

- Flat and nested keyed inputs.
- Invalid unused fields.
- Missing fields.
- Invalid supplied values.
- Flipping nested supplied values.
- Substituted and fallback-stepped writes.

**Disposition — blocking.**

---

### H3 — Declared-state placement discards admission preserved by `Transition.lift`

**Affected files**

- `packages/metakit/src/machineMakeStates.ts:45–69,510–518`
- `packages/metakit/src/transitionLift.ts:274–291`
- `packages/metakit/src/transitionAssemble.ts:103–109`
- `packages/metakit/src/machineTypes.ts:293–309`

**Class.** A behavior-preserving transition transformation recompiles admission from incomplete source information.

The new `Transition.lift` code explicitly restores `accepts` and `keeps` where the original transition has no live input or supplied Schema.

However, declared-state placement subsequently passes the lifted transition through `insideState`.

`insideState` changes the guard by calling:

```ts
assemble({
  ...transition,
  when: /* state membership guard */,
})
```

`assemble` overwrites both `accepts` and `keeps`. Its replacement comes from the optional Schemas, so the loaded admission restored immediately before this operation disappears.

#### Counterexample

Use a loaded child whose input requires `{ amount: Int }` and whose guard and assignment do not otherwise consume `amount`.

Place the child under an active declared parent state.

Dispatch:

```ts
{ _tag: "ChildIncrement", input: { amount: 1.5 } }
```

The outer state satisfies the state-membership guard.

The child would refuse this input. The declared-state arm has lost the check and can execute the assignment.

The same trace applies to supplied admission.

#### Required fix

A guard-only transformation should preserve all existing admission and write metadata. There is no semantic reason for adding a state-membership predicate to reconstruct admission.

Introduce a single internal transformation for replacing a transition's guard while retaining its already-established obligations. Use that transformation for declared-state placement and scan every other guard-only reconstruction.

The regression should combine loading, lifting, declared-state placement, and dispatch in one fixture.

**Disposition — blocking.**

---

### H4 — Loaded state ownership is lost under Schema-bound lifting and binding

**Affected files**

- `packages/metakit/src/interpreterLoad.ts:221–245,365–372`
- `packages/metakit/src/transitionLift.ts:194–203,246–291`
- `packages/metakit/src/machineTypes.ts:264–309`
- `packages/metakit/src/transitionAssemble.ts:44–64`

**Class.** Original state ownership is represented in two forms, and reassembly preserves only one.

The loader stores state obligations in `keeps.owners` and `keeps.written`. It has neither a live state Schema nor live carried Schemas.

When lifting without an outer Schema, `transitionLift.ts:246–272` correctly shifts the existing recorded owners and written stage.

When an outer Schema is available, the code instead assembles from:

1. The outer state Schema.
2. The child's live `stateSchema`.
3. The child's live `carried` entries.

A loaded child contributes nothing to the latter two collections.

The subsequent restoration at lines 276–291 repairs input and supplied admission only. Its recorded state obligations are gone.

`withStateSchema` has the same problem when it binds a loaded arm to a machine Schema.

#### Counterexample

Use two compatible TypeScript state types with different runtime requirements.

- Loaded child state requires `{ x: Int }`.
- Outer state permits `{ child: { x: Number } }`.
- The child has an unconditional guard and an otherwise valid assignment or no-op.

Give the lifted arm:

```ts
{ child: { x: 1.5 } }
```

The standalone loaded child must refuse its starting state.

The Schema-bound lifted arm checks the broader outer Schema. The child's original integer check was neither carried nor shifted.

This can also affect `Written` admission when an assignment creates a value accepted by the outer Schema but rejected by the original child.

The distinction is observable even though TypeScript represents both `Int` and `Number` as `number`.

#### Required fix

Represent state ownership as an obligation that can survive both live-Schema and recorded-check construction.

Binding should add the machine's obligations. Lifting should relocate the child's obligations. Neither should silently replace existing obligations when their original Schema is unavailable.

The tests should use deliberately different runtime refinements with identical TypeScript types. Equivalent Schemas conceal this bug.

**Disposition — blocking.**

## 3. Medium-severity findings

### M1 — Empty-owner rejection checks a different read from owner construction

**Affected files**

- `packages/metakit/src/interpreterLoad.ts:334,368,371`
- `packages/metakit/src/transitionAssemble.ts:83–99,109`
- `packages/metakit/src/loweredWritten.ts:271–276,322`

`Interpreter.load` reads `definition.keeps` to check its length and subsequently reads it again to construct the written stage.

A changing definition can return one owner on its first read and an empty array on its second.

A minimal adversarial input is a valid loadable whose `keeps` property is replaced with this getter:

```ts
let reads = 0

get keeps() {
  return reads++ === 0 ? validOwners : []
}
```

The first read passes the guard. The second builds an empty owner collection. The lowered owner loop then performs no ownership checks.

There is a related two-read pattern for `definition.accepts`.

**Scope qualification.** `interpreterLoad.ts:35–43,320–325` explicitly documents that a loadable is trusted build output. This is therefore a defensive construction weakness, with lower severity than the ordinary machine-composition findings. It is not evidence that a normally encoded JSON bundle can install a getter.

Nevertheless, the new missing-admission invariant can be broken using an ordinary JavaScript object accepted by the API.

**Recommendation.** Construct the normalized owner collection once. Reject that collection if empty and pass the same collection to the written-stage constructor. Apply the same discipline to admission descriptors.

---

### M2 — The write-stage model still has independent implementations

**Affected files**

- `packages/metakit/src/abstract/stepCheck.ts:175–193,673–711`
- `packages/metakit/src/abstract/check.ts:67–89`
- `packages/metakit/src/prove/transition.ts:786–824,881–914,929–1016`
- `packages/metakit/src/prove/implementsEmits.ts:136–185`
- `packages/metakit/src/mutantEquivalenceGoals.ts:172–206`
- `packages/metakit/docs/seams.md:23,50–61`

The `parentValueAt` and `parentNotNull` extraction improves agreement. The staged solver is also a material improvement over globally assuming every write's preconditions.

The remaining problem is architectural. Each reader still decides independently:

- Which checks use the original state.
- Which checks use the state left by prior writes.
- Which failures count as `Invalid`.
- Which failures end reachability.
- Which obligations belong to successful completion.

`mutantEquivalenceGoals.ts:199–205`, for example, reads nullable parents directly from the original state. It does not use `parentValueAt`.

That particular reader asks a stronger question — whether differing writes can complete without refusal — so this observation alone does not establish another false `True` for valid disjoint writes. It does establish that the class has not been removed from all readers.

I would require a common declarative ordering of write obligations, with reader-specific interpretations for checking, proving, equivalence and emit verification.

The seam inventory already acknowledges independent stage implementations. It should explicitly include the contract-emits and mutant-equivalence readers and the tests establishing the different questions they answer.

---

### M3 — Size-ceiling changes require a Rule 43 disposition

**Affected file**

`scripts/test/metakitBudgets.test.ts:121–122,288–289,295–296,889–890,2229–2230`

Commit `59fc18e7d` raises five ceilings.

| Entry | Reported measurement | New ceiling |
|---|---:|---:|
| `.` | 126,510 | 127,150 |
| `./machine` | 120,858 | 121,470 |
| `./history` | 145,159 | 145,890 |
| `./compile/stored` | 81,221 | 81,630 |
| `keyedStep`, esbuild | 519,393 | 522,000 |

There is real attribution in the comments. The author names the changed modules, records measurements and applies approximately 0.5% headroom.

I would **not** characterize these as unexplained numerical increases.

However, Rule 43 explicitly calls for a design decision when a guard blocks a fix. The reviewed diff does not establish the corresponding decision or isolate individual module contributions to these increases.

That matters because the admission-preservation logic is duplicated in `machineTypes.ts` and `transitionLift.ts`, and the two additional composition failures above demonstrate that this duplication is already incomplete.

**Required disposition.** Consolidate the admission logic, remeasure the affected entries, and retain only the growth justified by the resulting design. Record the ceiling decision or reference its existing approval.

## 4. Low-severity finding

### L1 — Comments describe superseded loaded-step behavior

**Affected files**

- `packages/metakit/src/transitionStep.ts:215–216`
- `packages/metakit/src/writtenStage.ts:1–5`
- `packages/metakit/src/transitionRecorded.ts:74–80`

The comments still describe transitions loaded from records as having no state checks.

That is inconsistent with `interpreterLoad.ts:221–245`, which now installs an actual written stage backed by recorded owners.

The distinction matters during soundness review. An absent live Schema no longer implies absent admission.

Update the comments to describe recorded checks accurately, and identify which internal constructions, if any, may legitimately use `keepsNone`.

## 5. Per-fix assessment

### #919 — State-stage structural copy failures

**Assessment: Pass for the reviewed paths.**

Commit `803b76be5` corrects the original classification at the source.

| Path | Assessment |
|---|---|
| Reference unbound spine | `writtenStage.ts:60–68` reports `Why.State`. |
| Reference owner copy | `writtenStage.ts:85–94` distinguishes structural failure from unreadability. |
| Reference ownership replacement | `writtenStage.ts:150–160` selects the reason by stage. |
| Reference written validation | `writtenStage.ts:103–110` retains `Invalid` and origin attribution. |
| Lowered state copy | `loweredWritten.ts:279–317` retains the stage distinction. |
| Lowered owner validation | `loweredWritten.ts:93–109` selects `State` before constructing an invalid origin. |
| Loaded state copy | `interpreterLoad.ts:221–235` uses the corrected host stages. |
| Keyed child validation | `loweredWritten.ts:135–164` preserves `State` when relocating row failures. |

I did not identify a remaining path in those implementations that converts an ordinary structural starting-state failure into `Invalid(Selection)`.

I also did not identify a normal written-stage `Invalid` accidentally converted to `State`.

The changes to existing isolation and ownership tests appear consistent with the corrected semantic contract. The distinction between structural failure and `Unreadable` remains important and is retained.

**Rule 42:** adequately addressed within the reviewed runtime paths.

### #920 — Stale hold plans on reassembly

**Assessment: Original stale-hold defect fixed. Broader reconstruction class remains open.**

`transitionAssemble.ts:110–125` now constructs a write using its equation data and newly derived metadata. It no longer spreads arbitrary previously compiled write metadata.

That is the correct construction-level solution. It removes both stale `holds` and stale `optionHold`, including transitions moving between:

- Set and ordinary list storage.
- Option and required storage.
- Keyed and ordinary lists.
- A target with a compiled hold and a target with none.

The no-outer-Schema branch of `transitionLift.ts:259–270` deliberately relocates existing plans. That is appropriate when preserving the original storage ownership.

I found no direct recurrence of the original write-spread defect in the examined placement paths.

H1–H4 demonstrate the adjacent class: reassembly still lacks a complete invariant governing what must be recomputed, what must be carried, and what must be refused.

### #921 — Mandatory admission

**Assessment: Partial. Fix required.**

The following changes are correct:

- `transitionAssemble.ts:83–87` refuses an ordinary construction with neither a root Schema nor a carried owner.
- `interpreterLoad.ts:334` refuses an empty ordinary `keeps` array.
- `bundleLoadable.ts:74–88` refuses encoding an ownerless transition.
- `bundleLoadable.ts:129–135` obtains checks from the receiver's Schemas.
- `machineEach.ts:295–303` retains an explicit list owner when a root Schema is unavailable.
- `machineMake.ts:951–957` binds arms and validates an explicit machine start.

End-to-end closure is missing:

- H2 and H3 lose input and supplied obligations.
- H4 loses state obligations.
- M1 permits an unstable definition to defeat the empty-owner check.

`hostJs.ts:287–293` also merits explicit documentation. It supplies `Check.Anything()` when replaying a schema-less corpus. That is a legitimate universal domain only when the corpus contract really is schema-less. Its presence should not be counted as evidence of application-specific state validation.

### #923 — Read-once loaded input and supplied values

**Assessment: Direct fix sound by inspection. Composition remains incomplete.**

`interpreterLoad.ts:145–218,240–245` now installs copy-producing whole checks over `hostStages(effectOptions)`.

`transitionStep.ts:305–326` applies the predicate to the copied result, and lines 189–211 install that result into the subsequent evaluation environment.

This is important for the `Tested` case. `copyGuideOf` replacing a `Tested` leaf with `Anything` in the **copy guide** does not remove its admission predicate. The original check is still applied through `admits(check, read)`.

I found no independent violation in that direct sequence for ordinary portable nested records and lists.

`machineRun.ts:83–99` also uses the shared dispatch reader and passes its extracted values to the step.

The unresolved cases are the placement transformations in H2–H4. They remove the whole checks that provide the guarantee. Once that happens, direct expression evaluation can again see caller-owned data, particularly supplied values.

Missing regression combinations include:

- Loaded transition → `Machine.each` → dispatch.
- Loaded transition → declared state → dispatch.
- Loaded transition → broader machine state Schema.
- Nested proxy inside supplied data used by two equations.
- A malformed unused field.
- A loaded child under a parent with weaker runtime refinements.

### #922 and follow-up — Record-then-narrow write ordering

**Assessment: Important improvement, with a blocking construction hole.**

The ordering fix is directionally correct.

#### Abstract checker

`abstract/stepCheck.ts:175–193` records per-write parent conditions.

Its main loop checks obligations in write order. A later missing parent no longer globally excludes an earlier invalid hold.

`abstract/check.ts:79–89` separately computes reachability for successful-step postconditions. That question legitimately requires reaching the end of the write sequence.

#### Solver

`prove/transition.ts:427–447` reuses the nullability logic in `writtenFits`.

This is preferable to a second approximation of `mayBeNull`.

The sequential calls at `prove/transition.ts:987–1016` correctly preserve an earlier `Unknown`, return a demonstrated `False`, and avoid treating an impossible final stage as proof that an earlier hold could not fail.

I found no additional demonstrated false `True` for the ordinary disjoint examples covered by the regression suite.

#### Remaining issues

H1 invalidates the disjointness assumption at a public construction boundary.

M2 identifies sibling readers whose stage implementations are still independently maintained.

The existing tests in `soundness-922-924.test.ts:60–335` cover useful combinations of nullable parents, Options, variants, struct copies and arithmetic. They should be extended with construction-boundary tests and postcondition claims over assembled equations.

### #924 — Disabled emit replay

**Assessment: Pass.**

The strongest part of this fix is the decision to observe the concrete evaluator.

At the five-commit baseline:

- `abstract/replay.ts:346–365` watches the written-stage result.
- `abstract/replay.ts:366–378` records refusals returned by actual evaluation.
- `abstract/replay.ts:387–396` distinguishes a watched invalid output from an earlier value refusal.

The real execution loop at `transitionStep.ts:235–245` evaluates the condition first and skips disabled fields.

Consequently:

| Scenario | Replay behavior |
|---|---|
| Disabled emit contains a refusing field | Field evaluation is skipped. |
| Enabled emit contains a refusing field | The actual evaluator records the refusal. |
| Emit condition refuses | The evaluator observes the condition refusal. |
| Earlier evaluated child step refuses `Invalid` | `valueRefused` prevents attributing it to this transition's own hold. |
| This transition's written-stage check refuses | The watched candidate supplies provenance. |

I found no remaining separate disabled-emit evaluation in the reviewed replay path.

The new `#912` commit modifies this area after the review baseline. Its conditional-branch recovery deserves its own review and is outside this verdict.

### `storedSame` relocation and CI changes

**Assessment: Pass, with the separate budget qualification in M3.**

Commit `195b561e1` addresses the dependency class correctly.

`setHeld.ts:42–57` owns Set-specific comparison. `writeHoldsOf.ts` obtains that behavior from the declaration annotation. The generic hold module no longer needs an unconditional `storedSame` dependency.

This preserves the old equality behavior while changing feature reachability.

The explicit `absent.ts` additions to the published-build and lowering closure checks are also reasonable. The change identifies a concrete dependency leaf and retains the rest of the closure restrictions.

The two timeout increases have named workloads and an identified CI-load motivation:

- Generated lower-option cases, 20 seconds.
- Dashboard database startup and parity, 30 seconds.

The semantic assertions and workload counts remain in place. I would accept these as targeted timeout adjustments, subject to CI confirmation.

## 6. Rule 42 and Rule 43 audit

### Rule 42 — Remove the class

| Fix | Mechanism | Verdict |
|---|---|---|
| `storedSame` | Feature-specific behavior travels on its declaration | Pass |
| #919 | Correct stage-specific refusal construction | Pass |
| #920 | Reconstruct write metadata from equation data | Pass for stale holds |
| #921 | Reject absent checks at several boundaries | Partial |
| #923 | Reuse copy-producing host stages | Partial across composition |
| #922 | Per-write reachability and staged refutation | Partial |
| #924 | Observe the concrete evaluator | Pass |

The recurring defect is **loss of semantic obligations during transition reconstruction**.

There are currently two ways a transition can possess admission:

1. Live Schemas with derived checks.
2. Recorded checks without live Schemas.

Several transformations still treat the first representation as authoritative. Individual restoration patches have already been required in two modules, and the same problem remains observable in other transformations.

The stronger solution is a single reconstruction operation that explicitly preserves, replaces or relocates admission obligations.

### Rule 43 — Guard weakening

| Audit question | Result |
|---|---|
| Were semantic test assertions weakened to suppress failures? | No clear instance identified. |
| Were hold helpers copied to evade dependency guards? | The Set helper was moved to the appropriate feature module. |
| Were mutation anchors redirected to the new source? | Yes, consistently with the relocation and staging changes examined. |
| Were size ceilings raised? | Yes. Five in `59fc18e7d`. See M3. |
| Were test timeouts raised? | Yes. Two targeted, attributed increases. |
| Were types widened solely to make the fixes compile? | No demonstrated instance of that pattern. |
| Were guards replaced with casts? | No demonstrated instance establishing the original fixes through a cast. |
| Were parallel implementations introduced? | Admission-preservation logic is duplicated in machine binding and lifting. |
| Were sibling readers left behind? | Yes. Machine placement and alternate stage readers require follow-up. |
| Was an explicit permissive check introduced? | Yes, the schema-less corpus host uses `Check.Anything()`. Its scope should remain explicit. |

## 7. Seam and version-key alignment

### `packages/metakit/docs/seams.md`

The step-order row at line 23 accurately acknowledges that several runtime and proof readers still have independent implementations.

The review found additional obligations that deserve explicit coverage:

- Live and recorded admission equivalence.
- Admission preservation under binding, lifting and placement.
- Write-target disjointness as a prerequisite for post-state substitution.
- Contract emit verification.
- Mutant-equivalence write completion.

The current inventory identifies the read-once loader and the main step readers, but it does not adequately protect the composition boundary demonstrated by H2–H4.

### `packages/metakit/test/version-keys.table.ts`

The reviewed changes record the implementation movements and their expected semantic impact.

| Location | Assessment |
|---|---|
| `102,285,616,819` | Set helper relocation has a reasonable unchanged-answer explanation. |
| `291,486,622,825` | #919 distinguishes runtime refusal classification from stored artifacts. |
| `297,492,628,831` | Admission/reassembly entries explain the intended preservation of existing Schema-bound artifacts. |
| `299–307` | The prover key advances to `+prove@8 1`, followed by an unchanged-key explanation for the nullability/refutation adjustment. |
| `634` | The SQL unchanged-answer explanation is plausible for the identified abstract import. |

The initial prover-key advancement is appropriate given that an earlier `True` could be withdrawn.

The follow-up's unchanged-key explanation should be evaluated against the actual set of retained proof verdicts. I did not independently reproduce that set.

**H1 must receive an explicit version-key decision.** If the correction withdraws previously retained `True` verdicts for publicly assembled definitions, those verdicts cannot safely be reused under the same proof key.

Likewise, preserve the unchanged-lowering explanation only where regenerated admission obligations genuinely leave the stored lowering unchanged.

## 8. Required regression matrix

The following matrix would address the missing class coverage more effectively than another collection of isolated examples.

| Fixture | Reference | Loaded | Bound | Lifted | Each | Declared state | Abstract | Prove |
|---|---|---|---|---|---|---|---|---|
| Invalid unused input | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Invalid unused supplied | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Flipping nested input | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Flipping nested supplied | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Child state stricter than outer | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Child written state stricter than outer | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |
| Repeated target | Construction refusal | | | | | | ✓ | ✓ |
| Parent-child overlap | Construction refusal | | | | | | ✓ | ✓ |
| Early invalid hold, later missing parent | ✓ | ✓ | | | | | ✓ | ✓ |
| Conditional early hold | ✓ | ✓ | | | | | ✓ | ✓ |
| Disabled refusing emit | ✓ | ✓ | | | | | ✓ | |
| Enabled refusing emit | ✓ | ✓ | | | | | ✓ | |

Each admission fixture should include a valid control and a mutation removing precisely the obligation whose preservation it claims.

For checker fixtures, the strongest assertion is a concrete disagreement witness: a `True` claim must never coexist with an admitted concrete execution contradicting that claim.

## 9. Final recommendation

**Findings (fix required).**

I would accept the `storedSame`, #919 and #924 fixes individually. The original stale-hold correction in #920 is also sound by inspection.

I would keep the Wave 1 soundness gate open until:

1. **H1:** All public construction paths enforce the write-target invariant assumed by the checkers.
2. **H2–H4:** Loaded admission and state ownership survive every placement and binding transformation.
3. **M1:** Owner validation and construction use the same normalized collection.
4. **M2:** The sibling stage readers are covered by a shared semantic agreement matrix.
5. **M3:** The final size increases are remeasured and dispositioned under Rule 43.
6. The corresponding mutations, version-key checks and independent runtime reproductions pass.

The most consequential finding is H1 because it permits a concrete execution to contradict a proved postcondition. The most consequential design issue is the incomplete representation of admission across reconstruction, which is already recurring in multiple composition paths.