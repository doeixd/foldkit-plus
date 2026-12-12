# Design review of row 215 · 2026-12-12

## Highs — resolve these eight before code

A step can pass every check at the fields it writes and still leave an invalid state. Keep [row 215](../decisions/215.md)'s proposal to check the resulting state against its Schema after all writes and before returning success. Revise [item 66](../workstreams/W12/item-66.md) first. These findings concern the proposed guarantee. The probes ran on the existing code at `d0a7602c3` with `npx tsx` from `packages/metakit`. File references below are relative to that package.

### H1. Bind every arm to the state it actually updates

A machine can require `lo <= hi` while one of its transitions (an arm) was built for two unrestricted integers. From `{ lo: 0, hi: 1 }`, the arm produced `{ lo: 2, hi: 1 }`. Dispatch succeeded. The probe then found that the result passed the arm's Schema and failed the machine's. A second probe placed a child using a path allowing any integer where the parent required a positive one. Both `compose` and `attach` let the child change 1 to 0.

`src/machineMake.ts:963–973,1194–1214,1250–1265` funnels those arms through `src/machineTypes.ts:247–261`, which returns an arm unchanged if it already has **any** state Schema. Lifting moves a child transition into its parent. A path made of segments alone supplies no parent rules. A lift with a parent Schema rebuilds the writes from target and term alone (`src/transitionLift.ts:182–209,220–241`).

Bind the final machine Schema even for arms with a Schema. Preserve the child's obligations as row 175 requires. Reject incompatible placements at definition time. Require an outer Schema before stepping a raw lift with an outer guarantee. Carrying only the child's checks cannot establish it. This changes which placements and standalone lifts are runnable.

### H2. Validate structural changes on the path to the root

Take a union of two records, one with both integers below 5, the other with both above 5. From `(1,2)`, setting `x = 8` passed the combined field check but failed `Schema.is`. Setting both fields to `(8,9)` passed. Neither member needs a parent filter. Fixing the old member in advance would refuse the valid switch. For tagged members sharing `x`, writing 8 passed B (any integer) and failed A (below 5). The existing variant check allows the shared field (`src/variantWrite.ts:304–335`).

Even an ordinary struct can lose an untouched sibling. With required integers `x,y` and non-enumerable own `y = 3`, both `Schema.is` and `Machine.make` accepted the start. Changing `x` left only `{x:1}`. An inherited `y` gave the same result. Start validation returns the original, and the update copies enumerable own properties (`src/machineStart.ts:9–16`, `src/pathStore.ts:120–152`).

Check membership at the smallest enclosing union that cannot be distinguished safely. Preserve required siblings when copying, or enforce a canonical storage contract at **every** entry, including direct steps. Include key presence in the plan. For `optionalKey(Int)`, writing null to an absent key left it absent and valid, while writing null over 1 stored an invalid null (`src/transitionStep.ts:225–249`). Check the stored result, including deletion.

### H3. Carry row checks through both patch paths

Row 215 H mistakes a fallback for the normal path. The probe's one-field `Machine.each` arm became a single write to `items` with fold `patch`. Only `steppedField` invokes the child step. Substitution otherwise selects `patchFold` or `eachPatchFold`, which can write fields directly (`src/machineEach.ts:284–325,341–391`, `src/machineEachFold.ts:444–477`). Running a child check only in `stepWith` loses the child's failure location and can lose a stricter child rule.

Checking the entire outer target defeats the keyed budget. The probe counted 100,000 row visits for one validation. The hold can reuse the table in constant time, while `admits` walks its array (`src/writeHolds.ts:307–310`, `src/valueCheck.ts:195–213,243–246`). Worse, a one-row keyed value with a custom length-at-most-three filter gave `Schema.is = true`, `checkOf = Tested`, `admits = false`. The fallback tests the array AST against the held table (`src/pathSchema.ts:122–154`, `src/checkOf.ts:90–113`). Compile's check generator declines keyed lists and `Tested` (`src/compileCheck.ts:86–88,129`).

Keep the original declaration for fallback. Carry the changed rows and their identities from the actual write through both folds and direct patches. Validate final rows in child write order, then list and outer rules once. Prove unchanged rows reusable, including on rekey, insert and removal. Scan replacements and genuinely global filters when necessary. Lower that same plan or decline explicitly. Preserve earlier emit and hold failures.

### H4. Require a proof of the exact check being skipped

None of row 215 G's three shortcuts is sufficient as stated.

- **Shape.** A non-null integer 3 fits the range 0–10 and fails an evenness refinement. The node queries include integer-or-null and safe bounds. Neither excludes null or proves a refinement (`src/passes/shape.ts:360–374,407–415`). Discharge only the individual predicates implied for the final held value.
- **Disjointness.** Use a union whose first member requires `x < 5` and whose second requires `y > 0`. From `(1,0)`, write `x = 8`. The probe returned `disjoint = true` for the second rule's reads, yet validity went from true to false. That rule was already false. Require proof it held before, with unchanged applicability, bindings, presence and complete reads in the same root (`src/footprint.ts:453–468`).
- **Kept proof.** Both `Abstract.checkTransition` and `Prove.transition` answered `True` for the unrestricted pair and an arm built with `lo <= hi` that writes 2 over `(0,1)`. The separate Schema argument determines the goals (`src/abstract/stepCheck.ts:501–544`, `src/prove/transition.ts:314–331`). Such a proof cannot erase the arm's stricter check.

Use a versioned proof of the bound transition's exact obligations under the same assumptions and implementations. Resolve its proof key separately from the lowering's executable key. `Prove.machine` consults the proof store. `Prove.transition` calls the prover directly (`src/prove.ts:96–101`, `src/prove/machine.ts:137–146`, `src/prove/evidence.ts:38–55`, `src/artifactEvidence.ts:16–48`). Recompute applicability after rewrites. Missing evidence keeps the check.

### H5. Count validation reads wherever step outcomes matter

For `x <= y` starting at `(0,3)`, one arm sets `x = 2`, another sets `y = 1`. Today's `Pairs.commutes` returns `True`. Simulating the proposed refusal with `Schema.is` after each candidate left `(2,3)` in one order and `(0,1)` in the other. Each second step refused. The constant write's footprint reported no reads.

Add the rule's remaining pre-state dependencies to footprints, pair analysis and resume planning. The pair reader has its own read list (`src/transitionWrites.ts:115–133`, `src/transitionCommutes.ts:64–89`). Resume collects terms and authorized paths from `readingNodes`, footprints and targets (`src/transitionMake.ts:332–342`, `src/footprint.ts:273–301`, `src/graph/resume.ts:85–100,165–169`). A page writing only `x` needs `y` and the rule's operators. If those reads are private or unknown, decline local execution. Recheck commutation laws that assume writes cannot refuse.

### H6. Give the host a complete write contract and hash it

Setting an unread `x` to `'c'` produced identical bundles for a string and the literal set `'a' | 'b'`. Both had zero slots, the same text write and fingerprint `sha256:f676b15a…fbe4`. Only the string accepted the result. Also, a required integer under a nullable record produced `nullable: true` on the write. A present parent passes `requires` but its child still cannot store null. Slots describe reads. The encoder drops the target's literals and inherits ancestor nullability (`src/bundleSlots.ts:74–91,359–374`, `docs/bundles.md:111–119`).

Encode storage constraints, presence and variant selection independently of read slots. Include ordered rule roots and their scope. Evaluate them with all writes overlaid and fresh node results, since a node shared with the guard now has a different environment (`docs/bundles.md:135–137`). Validate against the receiver's Schema, restore checks in `Interpreter.load` and refuse unrepresentable cases. The loader builds schema-less writes directly (`src/bundleLoadable.ts:65–70,101–104`, `src/interpreterLoad.ts:127–149`).

Version the codec and executable hash even for writes without rule roots. The unrestricted and refined pair also shared executable hash `bc685490…c702` while their contract hashes differed (`src/transitionHash.ts:96–135,171–184`). Hash the ordered executable obligations, including each rule's identity. An anonymous test makes that definition unhashable.

### H7. Screen the independent keyed SQL update

An in-memory SQLite probe used a structured key `(1,2)` and a row rule `qty <= cap`. From `qty = 1, cap = 3`, `Sql.toKeyedUpdate` set 5. SQLite returned `changes: 1` and stored `qty = 5, cap = 3`. The resulting state failed its Schema.

That path builds its own assignments and refusal list. It checks scalar destinations and passes an empty set list to `updateGuard` (`src/sqlKeyed.ts:230–244,288–336`). Changing `lowerUpdate` alone misses it. Share the final-row screen across both routes or decline unsupported list and ancestor checks. Substitute all right-hand sides simultaneously. Treat a null or refused rule as failure. Guard unsafe expressions with `CASE`, as for variant checks (`src/sqlStatements.ts:784–789`). A nullable negation can slip through `NOT COALESCE(refused, FALSE)` (`src/sqlStatements.ts:600–602`).

### H8. Replay proof witnesses for both invalid candidates and broken postconditions

The probe wrote integer 0 while promising `next.x = 1`. The state was valid, the step succeeded and `Prove.machine` reported `REFUTED`. That witness must continue to replay as success. Conversely, today's replay discards every failed run, which would discard the new `Invalid` witness and turn a solver counterexample into `Unknown` (`src/prove/transition.ts:529–535,569–587`, `src/prove/solve.ts:471–475`).

Keep both proof obligations. Report either an `Invalid` refusal or a successful result violating `ensures`, retaining supplied values for reproduction. Update the witness type, formatter and reproducer, which expect an after-state and omit supplied values (`src/prove/witness.ts:260–291`, `src/prove/machine.ts:65–73`). Keep the independent validity check on successes alongside the no-`Invalid` law. Otherwise deleting the entire validation stage could pass that law.

## Mediums

### M1. Make validation a required part of the assembled transition

Use one ordered plan derived from the bound Schema and writes, with typed references to the writes that reach each check. Keep the hold plan optional. The scalar probe had neither `holds` nor `optionHold`. Putting a check only there misses it, and filling `holds` on every write would make ordinary SQL updates unsupported (`src/transitionAssemble.ts:37–61`, `src/transitionShape.ts:112–131`, `src/sqlStatements.ts:708–715`).

Put validation after `Writes` in `StepOrder`, outside the per-write `WriteOrder` (`src/writeStepOrder.ts:16–35`). Assemble once, deduplicate ancestors by place and applicable rule, and share that data with all readers. Check an Option in its stored form and a set after duplicate removal (`src/valueCheck.ts:248–250`, `src/ops/set.ts:27–35`). Keep Compile's explicit refusal of set writes until supported (`src/compileLower.ts:180–183`). Keep definition modules free of evaluator imports. Lower rule paths against the final temporary `s`, since ordinary Compile paths start at `state` (`src/compileLower.ts:119–135,319–365`). Only exact true passes, as in `src/exprRefine.ts:36–42`. Avoid using validity of the candidate as an assumption to simplify its own test.

### M2. Specify the first failure and its location

Keep `Why.Invalid({ target, at })`. Use readonly path segments as in `Unwritable` (`src/transitionStep.ts:24–50`). Define `[]` as root, `target` as the first listed write reaching the failed check and `at` as the failing place. Specify how a keyed row is identified after a rename and how child paths are qualified. Say “Writing lo would break the rule at the root” when lo itself is legal. Avoid exposing values.

Keep the existing order for input, supplied values, guard, evaluation and each write's checks. A nested step's failure still travels through its enclosing evaluation (`src/transitionStep.ts:122–132`). Then check all targets in order before ancestor rules. Test a bad leaf beside a later unwritable target, a refused emit and a failing parent. SQL returns a filtered update, so require equivalent rows and refusal coverage there. Requiring the first reason from SQL would change its API (`src/sqlStatements.ts:634–640,820–830`, row 200 E).

### M3. Specify when observed writes can be replayed

`stepObserved` collects tentative changes privately and returns them only on success (`src/transitionObserve.ts:183–219`). Public `stepWith` can call `onWrite` before a later refusal (`src/transition.ts:49–50`, `src/transitionStep.ts:129–143`). Buffer external notifications until success or explicitly restrict that callback to tentative observations.

Both replay implementations apply writes directly (`src/transitionObserve.ts:284–305,347–358`, `src/loweredObserved.ts:564–585`). Replaying the first of two writes gave an invalid prefix and replaying both gave a valid result. A genuine `lo = 1` change from `(0,1)` replayed onto `(0,0)` failed the invariant even with `{ schema }`. Trust complete observations only on their exact base. Check the rebuilt state at installation for other histories. The wire value check covers portability (`src/transitionObserveSchema.ts:79–88,117–132`).

### M4. Budget for the corpus migration and measure the full stage

The [corpus answers survive](#what-holds), though the file must be regenerated. Plan for several dozen files across four coordinated changes. Bind and validate writes, propagate their dependencies and lowerings, migrate portable identities and loaders, then update proofs and conformance. In addition to the breaks listed in the row, cover the public `Check` union (`src/transition.ts:45–60`), lowered `Why` and refusal conversion (`src/loweredBase.ts:28–40`, `src/loweredStep.ts:181–189`), profile outcomes and replay (`src/conformanceVectors.ts:41,185–191`, `test/corpus/replay.ts:215–233`), and the witness API. Replace tests that currently require invalid success (`test/soundness-prove.test.ts:46–62`).

Regenerate transition and dependent machine goldens and manifests, invalidate stale proofs and compiled artifacts, and review the corpus diff per rows 103 and 110 (`src/definitionHash.ts:203–214`, `src/toolingManifest.ts:266–271`, `src/sqlStoredCompile.ts:281–293`). Give old readers a version they will refuse. A new outcome also affects the profile contract.

The raw costs are plausible. Median of five warmed batches of `admits` alone gave 5 ns per integer, 165 ns per four-field row, 164 µs per 1,000 keyed rows and 16.4 ms per 100,000. Against the row's 17,051 ns step, its 7 ns leaf check costs 0.041% and its 214 ns row check costs 1.26%. Neither measures the full stage. Include traversal, rule evaluation, row selection and diagnostics in the 1.1× gate. The brief excluded builds, so I did not measure bundled step times or bytes.

## What holds

- **Row 215 C is right about timing.** All right-hand sides and emits read the old state. Run rules once on the final stored candidate before publishing anything (`docs/semantics.md:331–340`, `src/transitionStep.ts:109–143`). Use equality for the two-sided test. From `(0,0)` to `(1,1)` the probe gave `true, false, false, true` for old, first alone, second alone and both. For `lo <= hi`, failure of both single changes would require `hi₀ < lo₁ <= hi₁ < lo₀ <= hi₀`, which is impossible. Keep that example for order dependence.
- **The main route is shared.** Run, dispatch and update reach the step, and the interpreter backend delegates there. `prepare` prepares expressions (`src/transitionRun.ts:36–61,67–73`, `src/machineRun.ts:82–93,152–170`, `src/interpreterBackend.ts:180–195`, `src/interpreterPrepare.ts:1–38`). Named states write fields on a stay and whole variants on entry. Both go through transition construction. Placed children use lift or each (`src/machineMakeStates.ts:271–289,484–505`, `src/machinePhases.ts:290–338`). Check whole entries against the destination, including rebuilt Options, sets and keyed values. Retain earlier hold refusals (`src/writeHolds.ts:26–64`, `src/transitionStep.ts:182–193`).
- **Change plans make no separate write.** A preservation proof over guard-admitted candidates remains conservative when fewer steps succeed. Apply deltas and derive demand only on success, consistent with row 146. A guard verdict alone cannot authorize publication (`src/changePlan.ts:51–72,113–121`, `src/prove/change.ts:58–77`, `src/can.ts:16–27`). Ordinary SQL and Drizzle already share the update screen (`src/sqlPipeline.ts:174–176`, `src/drizzle.ts:370–380`).
- **The corpus keeps its answers but changes format.** The fixture probe found 399 cases and 7,311 calls. The six transition cases contributed 115 calls and 39 successes. In file order those successes wrote 19 safe counts, five frozen statuses, ten safe counts, three Editing tags, one inner 2 and one Editing plus 2. All fit the definitions (`test/corpus/rules.ts:23–28,49–67,79–132`). The other 76 stop before validation. The serialized file will change with the hashes, write contracts and new cases.

Recheck the revised row in a fresh design review before item 66 starts, as required by [the review process](../reviews.md#the-kinds).
