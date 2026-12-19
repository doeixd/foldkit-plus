# Fresh design review of revised row 215 · 2026-12-12

## Highs

**Six changes are needed before [item 66](../workstreams/W12/item-66.md) starts.** I reviewed [row 215](../decisions/215.md) as revised in `d1e1823d7`, with source at `06a83d6b5`. Paths below are relative to `packages/metakit`. The probes ran with `npx tsx` in `.rreview-215b/`. They exercise the existing primitives and counterexamples to the proposed rules. The new stage has yet to be built.

### H1. Separate what a bound arm may assume from what it must check

A conjoins the machine and child plans. G infers that an untouched rule already held by F. F gives that premise only for the bound state Schema. In `binding.ts` a machine with two integers starts at `(0, 0)`. Its arm was built under `y > 0` and writes `x = 1`. The machine accepts both states, the child accepts neither. The root rule is reached. `readers.ts` gives `Graph.disjoint = true` for its read of `y` against the write of `x`. There is no union, presence change or rebinding. All three tests in G pass. The reference must refuse at the root under A, while the lowering can succeed.

The same error can enter a proof. Today `Abstract.checkTransition(plain, arm)`, `Prove.transition(plain, arm)` and `Prove.transition(strict, arm)` all answer `True` in this probe. The first two miss the added goal and the third assumes a stronger starting state (`src/abstract/stepCheck.ts:501–544`, `src/prove/transition.ts:314–331,363,529–535`, `src/prove/patchRows.ts:86–125`). Hashing the conjunction cannot supply a missing goal.

Keep A. Derive assumptions from the actual outer state, admitted input and supplied values, and the guard. Generate obligations from **both** plans. Require evidence that the specific rule held before using G's unchanged-rule shortcut, including for an addressed no-op. Apply that distinction to Shape, specialization, change proofs and both provers. Keep the check or answer `Unknown` where evidence is missing. Item 66:57 must compare a refusal with all applicable obligations. A weaker outer `Schema.is` alone accepts this refused candidate.

### H2. Keep decoded storage closed under subtree replacement

F fixes the start. A write can put the same hazard straight back. In `storage.ts`, start with decoded `{p:{x:0,y:0}}` and set `p` from input with own enumerable `x = 1` and non-enumerable required `y = 3`. Input and target `admits` and state `Schema.is` all return true. The result retains the input object and `Object.keys(p)` gives only `x`. The next edit of `p.x` gives `{p:{x:2}}`, rejected by the Schema. Inherited `y` gives the same result. No ancestor filter or union is involved.

The first success already violates F's representation guarantee. Field readers see the value and a path copy loses it (`src/valueCheck.ts:186–192,230–242`, `src/compileCheck.ts:65–85`, `src/transitionStep.ts:94–103,230–249`, `src/pathStore.ts:133–153`). Require canonical storage recursively wherever a new subtree enters, including supplied, foreign and opaque results (`src/transitionOpaque.ts:131–172`). Either refuse a noncanonical candidate or store the canonical result before testing rules. Decoding the type side produced both keys in `pairs.ts`. Preserve legitimate no-op identity and limit work to introduced data. Test the two-step sequence in the reference and Compile.

### H3. Keep filters on the value their Schema checks

Two independent shortcuts discard an obligation or change its meaning.

- B.2 says an unchanged tag adds only its member's rules. In `binding.ts`, a tagged union of A and B has an anonymous filter rejecting `x = 2` on the union itself. Changing A's `x` from 0 to 2 leaves the tag fixed and the member valid. The union goes from valid to invalid. Tag selection discharges only the membership question. Keep checks attached to the union as well as the selected member (`src/exprRules.ts:289–326`, `src/checkOf.ts:73–76,161–164`, `src/variantWrite.ts:140–163`).
- D proposes applying the keyed fallback to an array. In `storage.ts` a filter attached to `Arr.keyed` rejects `rows.size === 2`. Comparing the held declaration's `Schema.is` with the extracted list Schema on `table.toArray()` gives true/true for one row and **false/true** for two. An array lacks the table's `size`. The length fixture masks this because the table also exposes length (`src/ops/arrKeyed.ts:314–346`, `src/pathSchema.ts:122–154`, `src/checkOf.ts:90–113`, `src/keyedTable.ts:372–379`).

Retain the owning Schema and representation of each check. Run declaration filters on the held table and array checks on rows. Fall back to the original declaration's predicate where separation is impossible. Readers unable to express it must decline.

### H4. Fix the evaluation environment of a refinement

D turns a Schema filter into a node. Exact `true` only means the same thing if that node runs with the Schema's evaluator. `src/exprRefine.ts:26–42` calls bare `evalNode`. The step can supply foreign implementations (`src/transitionRun.ts:54–62`, `src/ops/eval.ts:138–159`, `src/ops/foreignCall.ts:57–67`).

In `refine.ts`, a symbolic conditional accepts 0 and otherwise calls a declared integer-to-boolean operation. Start at 0, write 1 and supply an implementation accepting 1. On the candidate the bare evaluator refuses as unsupported, the step evaluator returns true and `Schema.is` returns false. A stage reusing the step evaluator silently admits an invalid state.

Specify Schema evaluation for rule nodes independently of the transition's operation table. Keep the original predicate where equivalence is unproved. Compile, SQL, hosts and provers must reproduce that meaning or decline the lowering or proof. Apply the same rule where the new `Check` variant reaches input and supplied checks.

### H5. Check both row contracts at the enclosing Written stage

H says to run the child's checks as the fold leaves a row and then check the list and above. That misses the outer element contract if the whole-list target check is optimized away. In `each.ts`, a child writes `n = 0` over 1. With a plain child and a list requiring positive `n`, parent/child validity is false/true. Reversing strictness gives true/false. Both must refuse.

Timing also matters. The patch is a right-hand side evaluated during outer `WriteValues` (`src/machineEach.ts:284–325,341–391`, `src/transitionStep.ts:109–135`). The same invalid edit with an overflowing emit produced `Evaluation` for an unsafe integer, and with a rekey to occupied key 2 it produced a duplicate-key refusal. Both precede `Invalid`. Raising it inside the fold can reverse that order. Contrary to B's compile-time claim, `src/machineEachFold.ts:339,359–402,446–477` asks `runsBefore` about two stages and switches exhaustively over **WriteOrder**. Adding `Written` to StepOrder cannot force this change there or in the direct patch (`src/ops/folds.ts:383–419`, `test/schedule-step.test.ts:32–35`).

Carry the affected positions or keys through both folds and direct patches. Resolve the stored rows after holds and rekeying. Run both sets of obligations at outer `Written`, including on the path through `steppedField`, then the collection and ancestors once. Limit the one-row law to proven unique selection. In `storage.ts`, `patchWhere` with a true predicate uses the patch fold and takes `(1,0),(8,2)` to `(1,1),(8,8)`. Only the second row violates `y < 5` (`src/transitionLists.ts:334–335,378–418`, `src/transitionPatch.ts:25–34`). Cover every match, including on ordinary arrays.

### H6. Require faithful restoration even on the exact replay base

H trusts a complete observation on its exact base. In `readers.ts` the original state has a nullable keyed list set to null. One successful observed write installs a table. Round-trip all writes through JSON and decode with `Schema.Array(Machine.ObservedWrite)`. On the identical original object, `Schema.is` gives true for the original result, false for default replay and true for replay with the state Schema. In `each.ts` lowered replay gives `Array` without the plan and `KeyedTable` with it. In-memory replay also passes before serialization.

Null provides no old table to restore from (`src/transitionObserve.ts:284–305,347–358`, `src/loweredObserved.ts:564–582,635–646`, `src/transitionObservePlan.ts:43–76,126–139`, `src/transitionObserveSchema.ts:79–118`). Trust requires known provenance, completeness, the exact base **and** preserved representation or a matching restoration plan for that Schema version. Require the plan when needed, or decode and validate at installation even on that base. Refuse an installation that cannot be restored.

## Mediums

### M1. Distinguish actual presence from a field that allows absence

H already permits a named decline. Specify when it is necessary. In `readers.ts`, decoded `{}` and `{x:undefined}` under `Schema.optional(Schema.Int)` read alike as null. Writing null leaves the former absent and valid, but gives the latter a present invalid null. Today's bundle has zero slots and SQLite emits `UPDATE "r" SET "x" = NULL WHERE ?` with parameter 1. Even an ordinary read slot plus a static optional flag cannot distinguish these inputs (`src/nodeText.ts:214–219`, `src/bundleSlots.ts:61–91,359–374`, `test/corpus/replay.ts:134–151,215–233`). Encode actual presence or decline wherever the binding cannot recover it. At load, validate the required contract, scope and references, including conjoined entries (`src/bundleDecode.ts:271–323`).

### M2. Complete the public refusal order and path type

Keep `Why.Invalid({ target, at })`. A legal write can break a parent rule. `Unwritable` answers an earlier structural question (§6). Specify a tie break for equal-depth ancestors, for example first reaching write then stable plan order across outer and child rules. Say where a failed descendant of a composite replacement points and which outer target owns a row error. Use distinguishable field, index and key segments. `Unwritable` has strings, while keys include numbers and structured values (`src/transitionStep.ts:24–50`, `src/transitionObserveSchema.ts:63–99`). Keep raw keys out of reason text and print “root” for `[]`. Correct B's return contract. `step` yields a failed Result and `Machine.update` keeps the original state (`src/transitionStep.ts:80,122–143`, `src/machineRun.ts:153–170`).

### M3. Exercise the same-target commutation laws

H rightly calls for checking the laws again. Include validation reads of the target itself. For `n` bounded to [0, 2], `pairs.ts` gets `Pairs.commutes = True` for +1 and −1. Simulating refusal by retaining the state on a failed post-check, the two orders from 0 finish at 0 and 1. Safe integer arithmetic proves too little (`src/transitionWrites.ts:115–133,170–195`, `src/transitionCommutes.ts:64–89`, `src/ops/ways.ts:80–89`). Walk unless the law covers both refusals.

### M4. Give the stage deletion mutation a reachable failure

H and item 66:91 promise that deleting the stage fails the test of a `True`. For a sound proof an invalid result is unreachable on its premises. Require a separate generated reference case with an invalid candidate and count its refusal. Also plant a wrong `True`, check for `Invalid`, and independently check the Schema and `ensures` on successes. Preserve both kinds of witness through solver replay, formatting and reproduction, distinguishing the public transition verdict from the machine report (`src/prove.ts:96–101`, `src/prove/transition.ts:556–590`, `src/prove/solve.ts:454–475`, `src/prove/witness.ts:260–291`, `src/prove/machine.ts:135–155`).

### M5. Complete the migration inventory

Add the required field on the exported transition shape and the recorded and loaded constructors (`src/transition.ts:45–60`, `src/transitionShape.ts:154–166`, `src/transitionRecorded.ts:62–70`, `src/interpreterLoad.ts:27–30,127–149`). Preserve arm identity on unchanged bindings for existing references (`src/machineTypes.ts:115–135`). Include replay's restoration requirement, the profile and hash domain under row 110, and more tests expecting invalid successes or a witness with an invalid after-state (`test/arr-keyed-patch.test.ts:86–90,183,253,295–296`, `test/prove-review.test.ts:277–280`).

## What holds

### The plan and the order

C and E cover rules spanning siblings when the rule runs once on the final stored parent. In `binding.ts` equality accepts `(0,0)` and `(1,1)` and rejects both intermediate states. Right-hand sides and emits still see the old state (`docs/semantics.md:331–340`). Keep row 220's single `Written` after `Writes` and buffer observations until it passes. Check after Option storage, set deduplication and keyed holds (`src/transitionAssemble.ts:37–61`, `src/writeHolds.ts:225–310,445–499`, `src/ops/set.ts:27–35`).

The best design keeps one ordered plan with typed references. Record each obligation's owner, evaluation scope and reaching writes. Keep the assumptions available at binding separate. Feed that plan the final candidate and the affected rows. Every reader can execute it, prove individual entries or decline. This preserves raw lifts with only their known checks, allows overlapping placements without deciding arbitrary Schema implication and needs no new caller option. The work still spans several dozen files in item 66's four parts. The extra changes concentrate in binding, patch results and restoration, with the compatibility costs in M5.

### Reader coverage and the [first review](./design-review-row215-2026-12-12.md)

- **Prior H1 partially closed.** A covers machine binding, raw and typed lifts, compose and attach (`src/machineTypes.ts:247–261`, `src/machineMake.ts:963–973,1194–1214,1250–1265`, `src/transitionLift.ts:182–241`). Keep that plan across state and phase rewrites (`src/machineMakeStates.ts:271–289,484–516`, `src/machinePhases.ts:290–334`). The ordinary and prepared execution routes share the step (`src/transitionRun.ts:36–73`, `src/machineRun.ts:82–93`, `src/interpreterBackend.ts:180–195`). The remaining issue is H1 above.
- **Prior H2 and H3 partially closed.** Stored presence, movable union membership, initial decoding and naming both patch folds are correct. H2, H3 and H5 above cover what remains.
- **Prior H4 partially closed.** G's Shape test is sufficient per implied predicate on the stored value. Integer-or-null cannot prove non-null, and bounds cannot prove evenness (`src/passes/shape.ts:360–374,396–422`). Compile must use final `s` with the right scope and retain its named refusals (`src/compileLower.ts:119–141,180–183,319–371`, `src/compileCheck.ts:86–88,129`). Recheck evidence after rewrites against the exact bound definition, assumptions, plan, prover and pipeline, under the separate proof key (`src/prove/evidence.ts:31–55`, `src/proofKey.ts:6–12`, `src/transitionHash.ts:96–135,171–184`). H1 defeats the unchanged-rule shortcut. H4 adds an evaluator constraint.
- **Prior H5 closed in design.** Include the reads and operators in footprints, pairs and resume, with unknown or private dependencies preventing local execution (`src/footprint.ts:273–301`, `src/graph/resume.ts:85–100,165–169`, `src/temporalObligations.ts:101–109`). Change plans consume differences and preservation facts. They supply no independent state writer. Publish changes only on success under row 146 (`src/changePlan.ts:51–72,113–121`, `src/prove/change.ts:58–77`). Add M3's fixture.
- **Prior H6 and H7 closed in design** for representable checks, subject to the shared plan corrections above. Independent target contracts and fresh node results address the host's old-state cache (`docs/bundles.md:135–137,183–186`). Simultaneous substitution, positive `IS TRUE`, guarded `CASE` and the common screen cover both SQL routes including Drizzle (`src/sqlStatements.ts:570–572,606–629,775–789,818–829`, `src/sqlKeyed.ts:249–290,308–355`, `src/drizzle.ts:369`). SQL owes row equality and refusal coverage. M1 identifies a case for the named decline.
- **Prior H8 closed for witnesses.** Refused invalid candidates and successful steps breaking `ensures` need distinct replays with supplied values. H1 and M4 concern proof scope and test reachability.
- **Prior M1 closed** by the required plan apart from optional holds. **Prior M2 partially closed** by I, with M2 above remaining. **Prior M3 partially closed** by buffering, with H6 above remaining. **Prior M4 largely closed** by the expanded migration and whole-stage gate, subject to M5 and measurement.

### Cost and corpus

In two runs of `counts.ts`, each taking the median of five warmed batches, integer admission took 4 ns, a four-field row 160–166 ns, 1,000 keyed rows 148–160 µs and 100,000 rows 15.45–15.87 ms. The row's scale is plausible. Its 7 ns and 214 ns are 0.04% and 1.26% of 17,051 ns. These are admission costs alone. I did not time the proposed stage or independently measure the three-conjunct evaluator. Count row visits and time the full path including nested holds (`src/writeHolds.ts:307–349`). Item 66's 1.1× gate remains unverified.

The recorded outcomes can stand. `test/fixtures/safe-int-k3.corpus.json` has 399 cases and 7,311 vectors. Six transition cases have 115 calls. The 39 successes write 19 safe counts, five frozen statuses, ten more safe counts, three Editing tags, one inner integer 2 and one combined Editing and 2. All fit their definitions (`test/corpus/rules.ts:23–28,49–67,79–132`). The other 76 stop before the new stage. The file still changes for contracts, hashes and new invalid cases.
