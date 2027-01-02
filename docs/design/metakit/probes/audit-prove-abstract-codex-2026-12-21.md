# MetaKit soundness review — Abstract, Prove and mutant equivalence

**Scope:** W12 item 80(d), including the step-stage models identified by `#906`  
**Reviewed revision:** `e401ba9ce`, with the existing working-tree changes present  
**Method:** Read-only source inspection and logical counterexamples

## 1. Executive summary

**Verdict: Keep the soundness review open.** The current implementation has substantially improved its treatment of ordered writes, but there are still discrepancies between the concrete transition, the symbolic models, and the evidence they produce.

The most consequential finding is in transition equivalence. Two transitions can have identical expressions and write targets while enforcing different state schemas. The equivalence check does not establish that their state obligations agree.

I also found a cache-consistency problem in `Prove.fn`, discrepancies in counterexample replay, and an incomplete inventory of the independent step models.

| Severity | Count | Principal concern |
|---|---:|---|
| High | 2 | Incorrect equivalence verdicts and proof-cache identity |
| Medium | 3 | Refutation provenance, witness accuracy, and mutant write modeling |
| Low | 1 | Missing seam-map coverage |

### Subsystem verdicts

| Subsystem | Assessment |
|---|---|
| `Abstract.checkTransition` | The ordered-parent fix is present. No new definitive false `True` established in the inspected paths. |
| `Abstract.checkGoal` | Uses ordered parent reachability and concrete replay. Further feature-crossing verification remains necessary. |
| `Prove.transition` | The early-hold staging fix is present. Refutation replay still differs from Abstract's interpretation of `Invalid`. |
| `Prove.fn` | Evidence identity can diverge from proof execution when options change across Effect construction and execution. |
| `Prove.machine` | Inherits transition replay and witness-reporting problems. |
| Mutant equivalence | **Unsound for transitions with different state obligations.** Its independent write-safety model also needs consolidation. |

The findings below distinguish source-derived counterexamples from findings that still require executable confirmation. I did not execute Z3 or Vitest, and this is not a completed hostile-JavaScript vulnerability assessment.

All source citations below are relative to `packages/metakit/src/` unless otherwise specified.

---

## 2. High-severity findings

### H1. Transition equivalence ignores the state schema and compares only the presence of written checks

**Classes:** 1, 2, 3 — false `True`, feature crossings, dropped obligations  
**Confidence:** High, source-derived counterexample

#### Evidence

- [mutantEquivalenceGoals.ts:119–150](packages/metakit/src/mutantEquivalenceGoals.ts#L119) — `sameTransitionSchemas`
- [mutantEquivalence.ts:166–193](packages/metakit/src/mutantEquivalence.ts#L166) — transition comparison and solver slices
- [mutantEquivalence.ts:270–307](packages/metakit/src/mutantEquivalence.ts#L270) — effective write equality
- [mutantEquivalence.ts:458–469](packages/metakit/src/mutantEquivalence.ts#L458) — final verdict
- [transitionAssemble.ts:144–182](packages/metakit/src/transitionAssemble.ts#L144) — construction of concrete obligations
- [transitionStep.ts:214–223](packages/metakit/src/transitionStep.ts#L214) and [268–282](packages/metakit/src/transitionStep.ts#L268) — concrete state and result checks

`sameTransitionSchemas` compares:

- Input schema ASTs.
- Supplied schema ASTs.
- Presence of `keeps.input`, `keeps.supplied` and `keeps.written`.
- Carried owners and their schemas.

Its parameter types do not even contain `stateSchema`.

The caller then builds one state slice using the external `stateSchema` argument. When both transitions write the same targets in the same order, the additional write-safety proof is skipped.

Consequently, the equality proof can establish equality of expressions without establishing equality of the transitions that execute them.

#### Minimal logical counterexample

Consider two transitions with the same decoded TypeScript state type.

| Property | Original | Mutant |
|---|---|---|
| State schema | `{ n: Number }` | `{ n: Int }` |
| Input | Empty struct | Empty struct |
| Guard | `true` | `true` |
| Write | `n := 0.5` | `n := 0.5` |
| Emits | None | None |
| Ensures | None | None |
| `keeps.written` | Present | Present |

Ask for equivalence under the external `{ n: Number }` schema.

For the admitted starting state `{ n: 0 }`, the concrete outcomes differ.

| Reader | Outcome |
|---|---|
| Original `Transition.step` | Success with `{ n: 0.5 }` |
| Mutant `Transition.step` | Refusal because the result fails the integer constraint |
| Equivalence obligations | Identical guard, identical RHS, identical target, identical effective value |

The solver receives no obligation distinguishing those written checks. The counterexample does not require floating-point rounding, nullable values, or a complicated expression.

The same structural omission applies to an arbitrary stricter refinement with an unchanged TypeScript type, such as an upper bound of zero versus an unrestricted number.

#### Why replay does not save it

[prove/refute.ts:132–170](packages/metakit/src/prove/refute.ts#L132) produces `True` from `Unsat`. Concrete replay occurs on a candidate refutation.

Here the difference was omitted from the question sent to the solver. There is no symbolic counterexample for replay to discover.

#### Additional affected cases

Presence-only comparison is also inadequate for:

- Different recorded input or supplied checks.
- Loaded transitions that retain checks without live schemas.
- Different written-owner obligations represented through recorded checks.
- Transitions with identical expression trees but different hold plans.

These extensions need individual executable fixtures. The state-schema counterexample already establishes the underlying omission.

#### Recommended fix

**Immediate:** Require equality of the complete executable admission and written obligations before proving equivalence. Return `Unknown` when that equality cannot be established.

Comparing `stateSchema` as an additional optional AST is necessary for the example above, but insufficient to close the class.

**Structural closure:** Give each transition one canonical obligation description that covers live and recorded checks, carried owners, write holds, and variant restrictions. Equivalence should consume that representation.

**W12 item 76:** Compare the two instantiated step plans, including their refusal outcomes, through the shared driver.

**Row 296:** Required for accurate value and storage-form equality, but equality improvements alone cannot restore a missing state check.

---

### H2. `Prove.fn` can execute under different facts from those used to construct its evidence key

**Classes:** 4, 5 — cache identity and evaluation consistency  
**Confidence:** High for the inconsistent snapshot, executable cache reproduction outstanding

#### Evidence

- [prove/fn.ts:56–75](packages/metakit/src/prove/fn.ts#L56) — construction of the proof subject
- [prove/fn.ts:216–219](packages/metakit/src/prove/fn.ts#L216) — execution-time fact processing
- [prove/fn.ts:235–242](packages/metakit/src/prove/fn.ts#L235) — solver invocation
- [prove/facts.ts:176–203](packages/metakit/src/prove/facts.ts#L176) — lazy fact fingerprinting
- [prove/evidence.ts:68–89](packages/metakit/src/prove/evidence.ts#L68) — key construction
- [prove/evidence.ts:99–136](packages/metakit/src/prove/evidence.ts#L99) — lookup and storage
- [proofKey.ts:6–9](packages/metakit/src/proofKey.ts#L6) — evaluator version dependency

`proveFn` constructs its `ProofSubject` eagerly. It determines whether facts exist and captures the supplied fact collection for fingerprinting.

Actual execution is deferred through:

```ts
Effect.suspend(() => proveFnNow(fn, options))
```

`proveFnNow` subsequently reads the options again.

This means the subject and the computation do not necessarily describe the same question.

#### Minimal logical counterexample

Take a function with:

- Parameter `x: Int`.
- Body `x`.
- Postcondition `result >= 0`.
- No declared precondition.

The unrestricted proposition is false at `x = -1`. The proposition under the additional assumption `x >= 0` is true.

Now consider a caller that reuses a configuration object:

1. Construct the proof Effect with no facts.
2. Update the configuration to include the assumption `x >= 0`.
3. Run the previously constructed Effect with an evidence store.
4. Request the unrestricted proof again.

The original proof subject omits `factAssumptions`. The deferred computation can see the additional assumption. The resulting conditional proof can therefore be stored under the subject constructed for the unrestricted question.

`StoredProof` retains assumption metadata, which helps diagnosis. However, the cache lookup itself does not verify that the recovered assumptions agree with the current proof request.

#### Sibling review

| Reader | Observation |
|---|---|
| [prove/fn.ts:61–71](packages/metakit/src/prove/fn.ts#L61) | Clear split between construction and deferred execution. |
| [prove/machine.ts:104–114](packages/metakit/src/prove/machine.ts#L104) | The proof subject and deferred transition proof also have separate reads of options. |
| [prove/change.ts:80–105](packages/metakit/src/prove/change.ts#L80) | Uses prefixed facts for both the question and the subject, which is closer to the required invariant. |
| [prove/facts.ts:176–203](packages/metakit/src/prove/facts.ts#L176) | The fingerprint Effect traverses the fact collection when executed. |

#### Recommended fix

Create a single immutable proof request before constructing either the cache subject or the solving Effect.

It should contain the resolved front pipeline, fact collection, timeout, schema slices and dependencies. Both the key builder and the solver must consume that same request.

Add an agreement test covering:

- Construction followed by configuration reuse.
- Repeated execution of the same Effect.
- Cold execution versus evidence reuse.
- Declared assumptions, trusted assumptions and whole-slot facts.
- Configuration with initially empty facts.

**Versioning:** Invalidate evidence produced under the affected implementation. The current reader is `+prove@8` at [prove/evidence.ts:33–36](packages/metakit/src/prove/evidence.ts#L33).

This fix can be completed independently of item 76 and Row 296.

---

## 3. Medium-severity findings

### M1. Prove counts every `Invalid` as a transition counterexample, while Abstract checks its provenance

**Classes:** 1, 3 — `#906`, replay and obligation ownership  
**Confidence:** High for the implementation discrepancy; public false-refutation fixture requires confirmation

#### Evidence

- [prove/transition.ts:946–969](packages/metakit/src/prove/transition.ts#L946)
- [abstract/replay.ts:400–457](packages/metakit/src/abstract/replay.ts#L400)
- [transitionStep.ts:251–257](packages/metakit/src/transitionStep.ts#L251)
- [transitionStep.ts:427–435](packages/metakit/src/transitionStep.ts#L427)
- [writtenStage.ts:103–109](packages/metakit/src/writtenStage.ts#L103)
- [writtenStage.ts:122–159](packages/metakit/src/writtenStage.ts#L122)

The Prove replay callback contains this decision:

```ts
if (stepped.failure.why._tag !== 'Invalid') return false
```

Every remaining failure is treated as a demonstrated counterexample.

Abstract performs a considerably more precise classification. It watches the current transition's written check, captures its rejected candidate, validates that candidate against the requested schema, and tracks refusals produced during expression evaluation.

#### Logical counterexample

Consider the following distinction:

- The requested preservation schema allows any number.
- A carried child owner requires an integer.
- A write leaves the child value at `0.5`.

The enclosing schema can admit the resulting candidate while a child owner rejects it.

There are now two distinct propositions:

1. The candidate violates the schema whose preservation was requested.
2. The transition violates one of its own additional obligations.

An `Invalid` establishes the second proposition. It does not independently establish the first.

A similar distinction occurs when evaluating a nested transition produces a refusal that is propagated by the enclosing step.

Abstract explicitly accounts for these cases at [abstract/replay.ts:448–457](packages/metakit/src/abstract/replay.ts#L448). Prove does not make the same distinction.

A solver candidate must still reach this callback for the discrepancy to become a public false refutation. I did not establish that reachability for every combination.

#### Recommended fix

Extract one concrete transition replay observer shared by both readers. Its result should identify:

- Whether value evaluation refused.
- Whether a hold failed and at which target.
- Whether the current result check failed.
- The actual candidate presented to that check.
- The requested schema and obligation that failed.
- Whether a successful step violated an explicit postcondition.

A refutation should be issued only when the observed failure discharges the corresponding proof obligation.

**Item 76** should eventually supply this observation from the common driver. Sharing replay now does not require waiting for it.

---

### M2. Witness reports can attribute an `ensures` failure to a state-schema check and omit supplied values

**Classes:** 1, 3 — replay fidelity and lost evidence  
**Confidence:** High, direct source-derived counterexample

#### Evidence

- [prove/transition.ts:962–969](packages/metakit/src/prove/transition.ts#L962)
- [prove/witness.ts:298–315](packages/metakit/src/prove/witness.ts#L298)
- [prove/witness.ts:318–350](packages/metakit/src/prove/witness.ts#L318)
- [prove/machine.ts:126](packages/metakit/src/prove/machine.ts#L126)
- [mutantReport.ts:131–134](packages/metakit/src/mutantReport.ts#L131)

The transition solver correctly considers both schema preservation and `ensures` when replaying a successful step.

However, its `Replay` representation retains only `before`, `input` and `after`.

The witness renderer reconstructs `violated` by evaluating state-schema refinements. If none fail, it supplies the fallback:

> a check of the state Schema that is no rule

It cannot recover an `ensures` failure from the information retained.

#### Minimal counterexample

| Component | Value |
|---|---|
| State schema | `{ n: Int }` |
| Initial state | `{ n: 0 }` |
| Guard | `true` |
| Write | `n := 1` |
| Ensures | `next.n === 0` |

Concrete execution succeeds with `{ n: 1 }`. The result satisfies the integer schema. The postcondition fails.

A correct proof reports `False` for the postcondition.

The current witness renderer can instead report an unidentified state-schema check. That describes a failure which did not occur.

#### Supplied-value crossing

For a transition that writes `supplied.amount`, the replay can be determined by the supplied value. The witness type has no field for that value. Its reproducer at [prove/witness.ts:348](packages/metakit/src/prove/witness.ts#L348) includes only the transition tag, initial state and input.

The reproducer consequently cannot reproduce every witness it describes.

There is an additional issue in `candidateOf`: if unchecked candidate reconstruction fails, it returns `before`. A failed reconstruction is then indistinguishable from an actual unchanged candidate.

#### Recommended fix

Represent the actual refutation as a discriminated result containing the complete environment and failed obligation.

At minimum, distinguish:

- Failed write hold.
- Failed written schema or owner check.
- Failed explicit postcondition.
- Successful result outside the requested external schema.
- Candidate unavailable.

Render the witness from this observation. Do not reconstruct the failed obligation from the resulting state.

This is an immediate reporting fix and does not depend on the equality redesign.

---

### M3. Mutant write safety checks parent presence against the original state

**Classes:** 1, 2, 4 — `#906`, ordered writes and a duplicated step model  
**Confidence:** High for the model discrepancy; general false `True` requires a constructible overlapping-write fixture

#### Evidence

- [mutantEquivalenceGoals.ts:186–206](packages/metakit/src/mutantEquivalenceGoals.ts#L186)
- [mutantEquivalenceGoals.ts:252–272](packages/metakit/src/mutantEquivalenceGoals.ts#L252)
- [abstract/stepCheck.ts:176–193](packages/metakit/src/abstract/stepCheck.ts#L176)
- [prove/transition.ts:813–823](packages/metakit/src/prove/transition.ts#L813)
- [prove/implementsEmits.ts:166–176](packages/metakit/src/prove/implementsEmits.ts#L166)
- [transitionStep.ts:366–415](packages/metakit/src/transitionStep.ts#L366)
- [writeStepChecks.ts:68–93](packages/metakit/src/writeStepChecks.ts#L68)

The concrete implementation checks variants against `before`, then checks `InsideOption` and `MissingParent` against the state left by preceding writes.

Both Abstract and Prove calculate the parent value through `parentValueAt` with the preceding write prefix.

`writeSafetyGoals` instead iterates over every target and constructs a direct non-null test of its original state path.

#### Logical counterexample to the parent predicate

Suppose a nullable parent `p` is initially present.

| Stage | State |
|---|---|
| Initial | `{ p: { n: 0 } }` |
| Write 1 | Replace `p` with `null` |
| Write 2 | Attempt to write `p.n` |

The parent predicate for the second write differs:

| Reader | Parent check |
|---|---|
| Concrete step | `p` is now absent, so refuse |
| Mutant goal | Original `p` is present, so the predicate succeeds |

The inverse example creates a parent and then writes within it. The concrete check can succeed while the mutant predicate fails.

These examples establish that the predicates are different. They do **not** independently establish a public unsound equivalence result because transition construction may prohibit particular overlapping targets, and other equivalence goals may reject the pair first.

#### Additional omission

The mutant helper independently implements:

- Variant membership.
- Tag preservation.
- Parent presence.
- Composite key freshness.
- Field fitness.
- Owner restrictions.
- Post-write state rules.

It does not visibly delegate to the complete early-hold staging logic in [prove/transition.ts:881–919](packages/metakit/src/prove/transition.ts#L881).

This makes it possible for an improvement to one proof reader to leave equivalence behind.

#### Recommended fix

Immediately share the calculation of write-specific structural preconditions and hold obligations between transition proof, emit-contract proof and mutant equivalence.

For equivalence, explicitly represent what must be established about refusal behavior under each fidelity mode. A safety proof and equality of refusal outcomes are separate propositions.

**Item 76** should eliminate the independent traversal entirely.

---

## 4. Low-severity finding

### L1. The seam map understates the number of independent step and equality readers

**Class:** 4 — seam duplication  
**Confidence:** High

The current step-stage row at [packages/metakit/docs/seams.md:23](packages/metakit/docs/seams.md#L23) identifies `abstract/stepCheck.ts`, `abstract/afterWrites.ts` and `prove/transition.ts`.

At least two additional implementations construct significant portions of step semantics:

- [prove/implementsEmits.ts:134–183](packages/metakit/src/prove/implementsEmits.ts#L134)
- [mutantEquivalenceGoals.ts:176–272](packages/metakit/src/mutantEquivalenceGoals.ts#L176)

The equality row identifies `prove/lowerOpsCore.ts`, but the underlying value comparison is implemented principally in [prove/lowerTerms.ts:111–141](packages/metakit/src/prove/lowerTerms.ts#L111).

The distinction matters when reviewing the impact of an equality or stage-order correction.

#### Recommended fix

Add the missing readers to the seam inventory, with their actual ownership:

- Readers that independently decide a semantic question.
- Readers that translate an existing answer.
- Readers that consume concrete replay.
- Readers that intentionally refuse unsupported cases.

A module that invokes a kernel for individual predicates can still own a separate ordering or combination of those predicates.

---

## 5. Step-stage agreement review

The concrete reference is [transitionStep.ts:184–284](packages/metakit/src/transitionStep.ts#L184), with the individual write operations at [371–424](packages/metakit/src/transitionStep.ts#L371).

| Stage | Concrete reference | Abstract | Prove | Mutant equivalence |
|---|---|---|---|---|
| Input | Recorded or live admission | Schema assumptions and replay | Schema slices and replay | Optional-schema comparison plus presence checks |
| Supplied | Admission before state | Schema assumptions and replay | Schema slices and replay | Same incomplete identity check |
| State | Copy and validate owners | Requested state schema | Requested state schema | External schema only |
| Guard | Evaluate after state admission | Assumed true | Given to solver | Separate guard-equivalence proof |
| Write values | Evaluate from original environment | `assumeEvaluated` | Symbolic expressions | Explicit definedness goals |
| Emit values | Evaluate before applying writes | Concrete replay covers them | Concrete replay covers them | Conditional emit comparison |
| Variant | Original state | Conservative modeling in inspected paths | Reconstructed from schema | Reconstructed from schema |
| Inside Option | Current state | Per-write parent analysis | Per-write parent analysis | Incomplete independent model |
| Missing parent | Current state | Earlier-write substitution | Earlier-write substitution | Original-state lookup |
| Hold | Per-write, before mutation | Checked before subsequent parent narrowing | Separate early-stage obligations | No shared early-stage traversal |
| Mutate | Sequentially apply writes | `afterWrites` | `afterWrites` and specialized rewrites | `afterWrites` |
| Written | Concrete owner checks | Schema fitness and post-goals | Schema fitness and post-goals | Additional safety goals only for differing write lists |
| No-op | Written stage can return the original state | Expression-level model | Expression-level model | Effective target comparison |
| Refutation | Typed refusal and origin | Detailed replay observer | Broad `Invalid` classification | Outcome comparison during replay |

### Important positive result — the earlier parent-hoisting fix is present

The specific defect where a later missing parent hides an earlier invalid hold appears to have been addressed in both principal readers.

Abstract:

- Builds per-write parent conditions at [abstract/stepCheck.ts:176–193](packages/metakit/src/abstract/stepCheck.ts#L176).
- Applies them immediately before checking each write at [673–713](packages/metakit/src/abstract/stepCheck.ts#L673).

Prove:

- Constructs prefix-scoped hold obligations at [prove/transition.ts:881–910](packages/metakit/src/prove/transition.ts#L881).
- Solves those obligations before the final written goals at [995–1010](packages/metakit/src/prove/transition.ts#L995).

The proper regression case remains:

1. An early write attempts to store null in a required field.
2. A later write has a missing parent.
3. The concrete result is the earlier `Invalid`.
4. The later parent assumption must never discharge that earlier obligation.

The principal implementations now exhibit that ordering in their source.

---

## 6. Feature-crossing review

These are the principal interactions inspected, including cases where the available evidence does not justify filing a new defect.

| Crossing | Source | Assessment |
|---|---|---|
| Composite keyed append | [prove/transition.ts:828–870](packages/metakit/src/prove/transition.ts#L828), [mutantEquivalenceGoals.ts:207–250](packages/metakit/src/mutantEquivalenceGoals.ts#L207) | Both enumerate structured key fields and combine equality across all fields. Duplicated implementation remains. |
| Earlier writes and nullable parents | [abstract/stepCheck.ts:176–193](packages/metakit/src/abstract/stepCheck.ts#L176), [prove/transition.ts:813–823](packages/metakit/src/prove/transition.ts#L813) | Prefix substitution present in the main readers. M3 applies to mutant safety goals. |
| Option parents | [writeStepChecks.ts:68–79](packages/metakit/src/writeStepChecks.ts#L68), [abstract/stepCheck.ts:185–190](packages/metakit/src/abstract/stepCheck.ts#L185) | Concrete check examines held values. Symbolic readers use schema information. Mixed storage alternatives require an agreement fixture. |
| Optional key, undefined and null | [absence.ts:40–70](packages/metakit/src/absence.ts#L40), [mutantEquivalence.ts:311–328](packages/metakit/src/mutantEquivalence.ts#L311) | Mutant equivalence explicitly declines several undefined and Option cases. This is a useful conservative restriction. |
| Set deduplication | [abstract/stepCheck.ts:158–172](packages/metakit/src/abstract/stepCheck.ts#L158), [mutantEquivalenceGoals.ts:152–169](packages/metakit/src/mutantEquivalenceGoals.ts#L152) | Shared distinctness predicate, separate write-descriptor construction. |
| Narrower child refinement | [prove/transition.ts:137–163](packages/metakit/src/prove/transition.ts#L137), [writtenStage.ts:122–159](packages/metakit/src/writtenStage.ts#L122) | Child scalar fitness is considered in copied structures. H1 and M1 concern the identity and ownership of additional checks. |
| Match narrowing | [abstract/matches.ts:8–74](packages/metakit/src/abstract/matches.ts#L8), [prove/transition.ts:351–365](packages/metakit/src/prove/transition.ts#L351) | Branch-aware paths exist. No new definitive mismatch established. |
| Rows and relation folds | [prove/lowerRows.ts:50–114](packages/metakit/src/prove/lowerRows.ts#L50) | Explicit refusal and whole-slot modeling exists. Nested-binder and storage-form combinations remain unverified. |
| Patched rows | [prove/patchRows.ts:107–139](packages/metakit/src/prove/patchRows.ts#L107), [160–191](packages/metakit/src/prove/patchRows.ts#L160) | Separates pre-existing row rules from post-patch obligations. |
| Requires and ensures | [prove/implements.ts:247–295](packages/metakit/src/prove/implements.ts#L247), [328–344](packages/metakit/src/prove/implements.ts#L328) | Explicit guard-refinement and narrowed postcondition views exist. |
| Loaded transitions | [transitionAssemble.ts:144–182](packages/metakit/src/transitionAssemble.ts#L144), [transitionRecorded.ts:117–175](packages/metakit/src/transitionRecorded.ts#L117) | Executable admission and written checks can outlive optional schema metadata. H1 directly concerns this representation split. |
| `Machine.each`, `Machine.states`, `Transition.lift` | Carried-owner and transition-reader paths | Full end-to-end agreement was not established. These remain required integration cases. |

### Distinguishing conservative approximations from unsoundness

Several potential discrepancies should **not** automatically be classified as false `True` defects.

For instance, a preservation proof may analyze additional inputs that a recorded admission check would exclude. This generally makes the proof harder. It can introduce `Unknown` or candidates that fail replay without proving an incorrect universal claim.

Likewise, a proof of successful-step preservation can omit an expression refusal when that omission merely enlarges the set of states examined.

The critical question is whether a reader excludes a concrete counterexample, assumes an obligation it should prove, or mistakes equality of computed values for equality of complete step behavior.

---

## 7. Seam inventory

Reference rows:

- [seams.md:22](packages/metakit/docs/seams.md#L22) — absence and written null
- [seams.md:23](packages/metakit/docs/seams.md#L23) — step stages
- [seams.md:25](packages/metakit/docs/seams.md#L25) — equality
- [seams.md:26](packages/metakit/docs/seams.md#L26) — read forms

| Concept | Observed reader | Recorded status | Review |
|---|---|---|---|
| Step ordering | `abstract/stepCheck.ts` | Own copy | Correctly recorded |
| Sequential substitution | `abstract/afterWrites.ts` | Own copy | Correctly recorded |
| Concrete replay | `abstract/replay.ts` | Consumes reference | Correctly recorded |
| Solver stage ordering | `prove/transition.ts` | Own copy | Correctly recorded |
| Emit-contract reachability | `prove/implementsEmits.ts:134–183` | Missing from step row | Add independent partial model |
| Mutant write safety | `mutantEquivalenceGoals.ts:176–272` | Missing from step row | Add independent model |
| Abstract absence | `abstract/fits.ts`, `abstract/stepCheck.ts` | Consumes `absenceOf` | Correctly recorded |
| Solver absence | `prove/shape.ts`, `prove/transition.ts` | Consumes `absenceOf` | Correctly recorded |
| Concrete write holds | `transitionStep.ts:401–414` | Reference semantics | Agreement target |
| Symbolic hold goals | `prove/transition.ts:454–655` | Only indirectly represented | Record the independent interpretation |
| Abstract equality | `abstract/opsDecide.ts` | Consumes `isOp` | Correctly recorded |
| Solver equality dispatch | `prove/lowerOpsCore.ts:22–38` | Own copy | Correctly recorded |
| Solver value equality | `prove/lowerTerms.ts:111–141` | Not individually named | Add implementation owner |
| Mutant literal identity | `mutantEquivalenceGoals.ts:62–117` | Not individually named | Document as stricter literal identity, distinct from runtime equality |
| Read forms | `abstract/afterWrites.ts:105` | Consumes `joinedReadForms` | Correctly recorded |
| Row substitution forms | `prove/patchRows.ts` | Consumes `formsInserted` | Correctly recorded |
| Counterexample classification | `abstract/replay.ts` and `prove/transition.ts` | Reference calls recorded | Classification itself is independently implemented |

The most important missing distinction is between **calling the reference step** and **interpreting its result**. Both replay implementations call concrete execution, yet M1 shows that they can assign different meanings to the same refusal.

---

## 8. Cache and version-key review

The main evidence infrastructure already includes several important dependencies.

| Dependency | Implementation | Assessment |
|---|---|---|
| Contract fingerprint | [prove/evidence.ts:73–81](packages/metakit/src/prove/evidence.ts#L73) | Present |
| Prover version | [prove/evidence.ts:33–36](packages/metakit/src/prove/evidence.ts#L33) | `+prove@8` |
| Solver name, encoding and version | [prove/evidence.ts:70–83](packages/metakit/src/prove/evidence.ts#L70) | Present |
| External schema fingerprint | [prove/evidence.ts:74–84](packages/metakit/src/prove/evidence.ts#L74) | Present when supplied |
| Front pipeline identity | [prove/evidence.ts:79–85](packages/metakit/src/prove/evidence.ts#L79) | Present |
| Evaluator version | [proofKey.ts:6–9](packages/metakit/src/proofKey.ts#L6) | Present |
| Explicit facts | [prove/facts.ts:176–203](packages/metakit/src/prove/facts.ts#L176) | Fingerprinted, subject to H2 |
| Only keeping `True` | [prove/evidence.ts:121–136](packages/metakit/src/prove/evidence.ts#L121) | Present |

I did not establish a missing evaluator-version dependency. The evaluator version is added by `proofKey`, even though it is not visible in the local `solverKey` construction.

The cache finding concerns consistency between the identity and the executed proof request. Adding another version component would not by itself close that class.

### Version recommendation

A correction that withdraws previously possible `True` verdicts should advance the prover reader version and update the version-key census together.

The existing version test is at [test/version-keys.test.ts:80](packages/metakit/test/version-keys.test.ts#L80).

---

## 9. Recommended closure plan

### Immediate corrections

| Priority | Work | Closure condition |
|---|---|---|
| P0 | H1 — compare complete transition obligations | Different executable admission or written checks cannot be silently treated as identical |
| P0 | H2 — derive key and proof from one request | Cold and cached proofs use identical assumptions |
| P1 | M1 — shared concrete replay observation | Abstract and Prove classify the same concrete failure identically |
| P1 | M2 — typed witness provenance | Every reported violation names the actual failed obligation |
| P1 | M3 — shared structural preconditions | All symbolic readers calculate parent reachability from the same write prefix |
| P2 | L1 — correct seam inventory | Every independent model has an explicit owner and agreement test |

### What belongs to Row 296

Row 296 should resolve the common value semantics for:

- Storage forms versus expression values.
- Equality under operators.
- Set and keyed representations.
- Option and record distinctions.
- Equality of solver values.
- The relationship between `same`, `sameAnswer` and symbolic equality.

H1, H2 and M2 do not need to wait for that work.

### What belongs to W12 item 76

The redesigned step pipeline should replace independent control-flow implementations with a single ordered plan covering:

1. Admission.
2. State ownership.
3. Guard.
4. Write-value collection.
5. Emit-value collection.
6. Refusal precedence.
7. Per-write structural checks.
8. Hold and mutation.
9. Written obligations.
10. No-op handling.
11. Observation of outcomes.

Until that pipeline exists, the immediate priority is to make the existing models agree on the counterexamples above.

### Required agreement fixtures

The following combinations would provide the highest-value regression coverage.

| Fixture | Required assertion |
|---|---|
| Same expression, different state refinement | Equivalence cannot return `True` when concrete outcomes differ |
| Same live schema, different recorded check | Full equivalence includes recorded behavior |
| Early null hold, later missing parent | Earlier `Invalid` remains observable |
| Earlier parent replacement, later descendant write | Parent reachability uses the preceding writes |
| Composite key with only its first component equal | Freshness checks the complete key |
| Lifted child with stricter integer constraint | Refutation identifies the correct owner |
| Successful step with false `ensures` | Witness names the postcondition |
| Supplied-dependent postcondition | Witness retains the supplied value |
| Optional key versus held undefined | Storage differences are accounted for under the selected fidelity |
| Set write followed by equality or count | Symbolic next-state observations agree with concrete storage |
| Nested Match inside a Rows fold | Binder substitution and refusal agree with evaluation |
| Deferred proof with reused configuration | Cache key and actual assumptions remain identical |

Each fixture should compare concrete execution with both readers where applicable. A solver `True` must be checked against the concrete admitted examples independently of the solver's replay path.

---

## 10. Executed read-only checks

| Check | Result |
|---|---|
| `git status --short` | Inspected existing shared-tree changes |
| `git rev-parse --short HEAD` | `e401ba9ce` |
| Source inventory | Enumerated the requested Abstract and Prove source families |
| Direction and design references | Consulted project direction, MetaKit plan, item 76 and Row 296 |
| Concrete step tracing | Inspected admission, guard, evaluation, writes, holds, result checks and refusal propagation |
| Abstract tracing | Inspected field collection, assumptions, parent narrowing, replay and post-write substitution |
| Prove tracing | Inspected transition construction, solver invocation, replay, evidence, equality and selected feature lowerings |
| Mutant tracing | Inspected equivalence entrypoints, schema comparison, effective writes and safety-goal construction |
| Seam comparison | Compared checked source paths against the current seam-map rows |
| Final scoped status | Existing modification to `packages/metakit/docs/seams.md` observed |
| Files changed by this review | None |

**Verification limits:** No executable reproduction, Vitest run, Z3 run, mutation run, typecheck, build, commit or push was performed. The source inspection was selective across the requested families, rather than a line-by-line certification of every module. Hostile-JavaScript vulnerability discovery and the full machine-composition matrix remain outside the completed checks.

## Final assessment

The record-then-narrow corrections in Abstract and Prove are real improvements. The remaining structural concern is that transition meaning is still distributed across optional schemas, executable checks, independently constructed solver goals and separately interpreted replay results.

**I would not close W12 item 80(d) or certify the `#906` prover copies as sound on this review.** H1 and H2 warrant immediate regression fixtures and correction. The replay discrepancies should be resolved before relying on generated witnesses as evidence that the solver and the concrete transition agree.