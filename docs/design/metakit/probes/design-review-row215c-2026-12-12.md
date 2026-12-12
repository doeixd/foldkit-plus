# Third fresh design review of revised row 215 · 2026-12-12

## Highs

**Five changes are needed before [item 66](../workstreams/W12/item-66.md) starts.** A valid integer write can still leave an invalid tuple. A child can have a stricter sibling field that the plan never checks. Patches, replay and bundle loading can each lose information needed to decide which checks apply.

I reviewed [row 215](../decisions/215.md) at `e67b26d95`. Letters A–I refer to its sections. The proposed `Written` stage checks the final state after all writes. A reader is any implementation that executes, lowers or proves the step. The probes exercise today's readers and independent Schema predicates. For example, from `packages/metakit` I ran `npx tsx .rreview-215c/placement.ts`. The scratch probes are uncommitted. Each example below gives the inputs and observed results. Source paths below are relative to `packages/metakit/src/`.

### H1. Give every addressed child its full contract, including fields no write reaches

A correctly separates what the machine guarantees before a step from what its chosen transition (the arm) must establish afterwards. C builds the plan from checks reached by writes. B lists the targets, row patches and ancestor checks (215:36–67,79–89,98–118). That list misses a stricter check **on a sibling field**. G's limits on skipping checks cannot help if the plan never contained the check.

In `placement.ts` the machine accepts integer fields `id, x, y`. Its arm requires a positive integer for `y` on the field itself. The struct has no root checks. From `(x, y) = (0, 0)`, setting `x = 1` passes the field check on `x` and the machine Schema. The arm Schema rejects `y = 0`.

Under `Machine.each`, start with rows `(id, x, y) = (1, 0, 1), (2, 0, 0)`. Select key 1 and set its `x = 1`. Both rows satisfy the machine. Only the selected row owes the child's `y > 0`, so this must succeed. Change the first row's initial `y` to 0 and the same edit must refuse. A child with only an emit also selected key 1 and emitted `OK` with zero writes. No patch exists in that case (`machineEach.ts:328–391`), and section I's “first listed write” has no value.

Start with the full contract the child brings to its place in the parent. Remove a check only with a proof under G, for example when the parent already guarantees it and the writes preserve it. Record when an arm or row is selected independently of its edits. Include selections with no writes under A's addressed-place guarantee and give `Invalid` a typed origin for that case. When lifting a child, prefix both its selection and its checks with the child's path. The provers need the same goals, including `y > 0` under the loose premise. This costs a subtree check where no implication is known.

### H2. Check the structure rebuilt above a written leaf

B and F check the stored target and certain ancestors. An ordinary tuple has neither a filter nor a union. Its fixed positions are writable (`path.ts:361–376`). `replay.ts` started with a decoded empty tuple of two optional integer slots. The reference and the lowered `put` agreed on all three results.

| Slots set to 7 in order | Stored tuple field | Schema accepts |
| --- | --- | --- |
| 1 | `{"1":7}` | no |
| 0, 1 | `[7,7]` | yes |
| 1, 0 | `{"0":7,"1":7}` | no |

Each written leaf is an own integer. The parent exists, so the missing-parent check passes. An index greater than the array length falls through to an object spread (`writeStepChecks.ts:83–95`, `pathStore.ts:115–145`, `loweredStep.ts:22–40,50–72`). Even a generic test for plain decoded objects cannot tell that this object should be an array.

Require each path reconstruction to preserve the container's Schema structure or add a structural obligation on that ancestor. For tuples keep the array representation, apply sibling edits together and test final density, length and positions. Refuse slot 1 alone and accept both complete orders. Exercise the same law on deletion, lowered storage and replay. A check on the integer alone is insufficient even after all writes.

### H3. Keep exact child selections through rekeying and nested patches

A patch receipt records the rows selected by a patch and which ones changed. The final addresses become known after the write restores the stored representations (“holds”) and applies key changes. H requires the receipt to contain every match and difference. It also says to look up keys after rekeying, to check every row without a receipt, that receipts nest, and that `Rows` reads only receipts (215:183–194). Containment allows extra rows. A before-key may disappear or name another row. A diff cannot recover an addressed no-op.

In `receipt.ts` outer key 91 contains `(id, n)` rows `(9, 1), (2, 0)`. The list permits zero. A nested `Machine.each` child requires positive `n` and selects only 9. Its patch is below the outer write's root (`machineEach.ts:341–391`, `machineEachFold.ts:359–402,446–500`).

- Changing 9 to `(3, 4)` leaves child validity `[true, false]`. Checking every row against the child wrongly refuses.
- Changing 9 to `(3, 0)` leaves `[false, false]`. Skipping the child because 9 is gone misses the failure.
- Keeping `(9, 1)` records `[]`. Rekeying to occupied 2 gives `Evaluation`. A separate predicate patch swaps 9 and 2 without changing the key set.

Require exact selected occurrences per child, mapped from their before-address to the final stored address after holds, including nested selections and no-ops. Prove that every changed row is covered and that a row marked unchanged really is unchanged. It is safe to check every row against the list's own element Schema. It cannot recover a child's selection. Preserve that selection through evaluation or decline the route. Give `Rows` an explicit all-row case. For a patch, check the container in `Targets` and delegate element checks to `Rows`. Otherwise `Stored` can scan the entire list before the receipt is read, violating item 66:106,149.

### H4. Bind replay to the checks that produced the observation

H requires a hash of the recording Schema's restoration plan and then the entries reached by observed writes (215:226–234). That plan says how to rebuild held values (`transitionObservePlan.ts:44–76,126–139`). It cannot identify a lifted child's rules, or even distinguish many plain Schemas.

In `identities.ts` two children set `x = 1` on key 1 under the same outer list. Only one requires `x <= y`. Both succeed from `(0, 1)`. After JSON both observations are the same keyed field edit, with the same plan for `rows` keyed by `id`. Replaying onto `(0, 0)` starts valid for both. The result passes the outer Schema and just the plain child. Even checking the entire outer Schema misses this difference. Observations also omit unchanged writes (`transitionStep.ts:129–135`, `transitionObserve.ts:184–219`).

Replay can bypass earlier structural checks too. In `replay.ts` the optional record `p` requires both `x` and `y`. A direct write to `p.x` on `{}` fails. Replaying an authentic `p.x = 1` edit onto `{}` gives `{p:{x:1}}` in both readers, with restoration supplied. The integer passes and the record fails (`transitionObserve.ts:294–359`, `loweredObserved.ts:572–647`).

Record an atomic batch tied to both restoration and the bound transition's validation contract. Preserve the mapping to original writes, selections and receipts, including no-ops. Verify completeness, check destination structure and restore all edits before validating the final candidate. A partial batch needs its own validation or refusal. Require a matching local validator for nonportable checks or decline. Return a typed failure without installing anything. A proof about the original step cannot justify these edits on another base.

### H5. Check a loaded plan for completeness against the receiving contract

H and item 66:56–64,123 check that scopes, write indices, order and carried sources are valid. A legitimate weaker plan can satisfy every one of those tests. A hash computed from that plan also matches.

In `identities.ts`, `Artifact.decodeBundle` accepted an integer write `x = 1` made under a plain Schema against a receiver requiring `x <= y`. From `(0, 0)` the receiver rejects the result. In `rules.ts` a sender's string write of `'c'` decoded against a receiver restricted to `'a' | 'b'`. Neither probe edited the bytes. Today's decoder rederives kind, nullability, way and requirements (`bundleDecode.ts:283–323`, `bundleSlots.ts:344–375`). Adding serialized checks and validating only the entries present still misses an omitted parent rule.

Rederive the canonical bound obligations from the receiving Schema and writes and compare the entire contract, including literals, presence, checks, owners, reach, order and required slots. Resolve carried contracts against known source definitions or an independently expected contract identity. Decline when that binding cannot be established. A host with only bytes can promise the declared contract alone (`docs/bundles.md:171–188`). Keep that boundary explicit through `Interpreter.load` (`bundleLoadable.ts:75–103`, `interpreterLoad.ts:127–149`). Test two valid bundles against the wrong binding as well as malformed references.

## Mediums

### M1. Make evaluator identity operational for foreign rules

The [second review](./design-review-row215b-2026-12-12.md)'s H4 is closed for the reference. E fixes the evaluator at `Expr.refine`, shares it with the filter and requires other readers to reproduce it or decline. Keep that last requirement stronger than the individual examples in 215:143–147.

In `rules.ts` I used `evalNode` in a filter to model the proposed option (`exprRefine.ts:22–42`). Three tables all named `local` implement `allow@1`. All accept 0. With the first table the guard `allow(1)` passes and writes 1. On the same argument the three implementations return true, false and a refusal respectively. A solver identifying guard and rule by operation alone could prove `allow(1) ⇒ allow(1)` and erase a real refusal.

Capture the resolved bindings including derived dependencies (`operationImplementations.ts:103–124,152–197`). Preserve that evaluator through `Expr.rulesOfExact` (`exprRules.ts:18–56`). Scope each SQL lowering, host lookup, claim and solver symbol by evaluator as well as operation. Model null and refusal. Without a stable identity keep local execution and decline reuse or portability (`artifactEvidence.ts:33–47,61–78`). The current solver already declines foreign calls (`prove/lowerNode.ts:56–59`). Keep that safe answer until it can express the distinction.

### M2. Use the decoded-form predicate at entry and in the test oracle

F closes the previous H2 replacement case. In `rules.ts` both foreign and opaque writes retained an object with a non-enumerable required `y`. `Schema.is` accepted both. Item 66:81–82 therefore contradicts :93 if every `Invalid` must break a Schema. Independently check **Schema validity and decoded form** for each applicable contract. A decode alone also needs qualification. In `receipt.ts` decoding a struct's `Schema.Unknown` field retained that object by identity with only `x` enumerable. Check representation at ingress too, or specify which values are opaque leaves.

In `replay.ts` SQLite accepted an input with a hidden required sibling and emitted an update with parameters `[1,1]`. Apply F before specialization and stored statement lookup on both SQL routes (`sqlStatements.ts:581–630`, `sqlKeyed.ts:246–258`). The previous M1 presence distinction is correct. Decline whenever a binding collapses distinguishable states, including absent versus present null if both are allowed and the update depends on that distinction.

### M3. Finish the observable refusal order

Keep `Invalid({ target, at })` for write failures. `Unwritable` covers an earlier inability to write. A legal leaf can invalidate its parent. I fixes the previous M2's typed segments, composite location, redaction and ancestor ties (215:244–257). Define a total order for multiple failing rows, including nested ones, and multiple owners at the same target. Use original list position, the stored key in `at`, then stable owner and declaration order. Test keys 9 then 2 and two carried sources tied on one write. B:93 also conflates the APIs. `dispatch` returns a failed Result. Only `update` returns the old state on refusal (`machineRun.ts:71–93,109–125,153–170`).

### M4. Finish the migration list

The previous M5's named changes are present (215:333–359). Add the following consequences of this revision.

- Adding every target to `stateReads` also makes `Pairs.idempotent` walk for ordinary constant assignments (`transitionCommutes.ts:126–142`). Document the loss of precision or distinguish validation reads in its law.
- Item 66:87 promises a witness from `Abstract.checkTransition`, whose public result is `Verdict<never>` (`abstract/check.ts:107–111`). Change that type or assign the concrete witness to the solver alone. Distinguish the transition proof's current record from the per-arm machine report (`prove.ts:96–101`, `prove/solve.ts:55`, `prove/machine.ts:65–73,135–155`).
- Include rule extraction, the observation batch and both replay return contracts. Today `applyObserved` returns `State` directly (`transitionObserve.ts:294–305`). Account for nonportable validators and for old observations without selection data.

## What holds

### One plan and one final candidate

Keep the revised design. Derive one ordered plan at binding, with assumptions separate. Give it explicit selections and structural checks. Let execution supply the selected occurrences and their final addresses. Persist their association with the contract for replay. This extends the plan, fold result, observation format and loader within item 66(a–d). It adds work proportional to the selected occurrences and any unproved child contract. It requires no second user-authored rule language.

- **C and the step.** In `rules.ts` the parent equality rule on `(0,0), (1,0), (0,1), (1,1)` returned `true, false, false, true`. Run it once on the final parent. Preserve evaluation, emits and `WriteOrder` first, then buffer publication until `Written` succeeds (`transitionStep.ts:109–142,175–215`). The prepared interpreter shares this path (`transitionRun.ts:36–73`, `interpreterBackend.ts:180–195`).
- **Placement.** Rebinding every arm and shifting plans through lift, composition and attachment covers the places that reconstruct writes (`machineTypes.ts:247–261`, `transitionLift.ts:182–241`, `machineMake.ts:963–973,1194–1214,1250–1265`). Carry H1's selections through `Machine.states` entry, root replacement and phase rewrites too (`machineMakeStates.ts:271–289,484–516`, `machinePhases.ts:290–337`).
- **Previous H3 closes.** D checks union filters even with a fixed tag, resolves membership on the final value, and gives element, row-array and declaration checks their own representations (215:121–133). Previous H5's ordering is fixed. The fold may report while computing values, with outer `Written` handling validity after holds and duplicate keys (`machineEachFold.ts:339,359–402`, `ops/folds.ts:383–419`). H3 above concerns which occurrences survive that handoff.
- **Compile and SQL.** Lower against final `s`, declining unsupported forms (`compileLower.ts:119–141,179–190,319–371`, `compileCheck.ts:66–88,129`). Simultaneously substituting into both SQL screens, requiring `IS TRUE` and guarding unsafe terms with `CASE` preserves row coverage where representable (`sqlStatements.ts:731–789,818–829`, `sqlKeyed.ts:288–355`). Keyed updates must include the parent's rules or decline. SQL owes equal rows and refusal coverage.
- **Kept results.** Publish only successful changes. Kept deltas consume observed edits and change plans reason about preservation (`keptDelta.ts:359–409`, `changePlan.ts:51–72,113–121`). Neither needs another step. Include all checks' reads and operators in footprints and resume, including sibling fields from H1. Decline private or unknown dependencies (`footprint.ts:273–301`, `graph/resume.ts:85–100,165–169`). This also closes previous M3 for same-target commutation (`transitionWrites.ts:115–133`, `transitionCommutes.ts:64–89`).

### G and the provers

Once the plan is complete, a lowering can safely skip a check in three cases.

1. Shape implies only the particular predicate on the **final stored value**. Integer-or-null cannot prove presence, non-null or a decoded container. Bounds cannot prove evenness. Recompute from bound facts after placement (`passes/shape.ts:364–429`, `machineEach.ts:141–149`).
2. Footprint disjointness preserves a previously true bound rule only at the same active scope with unchanged bindings, membership, presence and evaluator (215:167–173). It proves nothing about a newly selected child. Unknown reads block the shortcut.
3. A kept proof needs the actual transition contract including guard and right-hand sides, as well as assumptions, ordered plan, evaluators, prover and pipeline. Setting 0 and setting 1 can have identical target checks. Retain the existing subject fingerprint and recheck after rewriting (`prove/evidence.ts:31–56`, `proofKey.ts:6–12`). Missing evidence keeps the check.

Prove absence of `Invalid` and `ensures` on successes separately. Use only the binding as the state premise, including for row proofs (`abstract/stepCheck.ts:501–547`, `prove/transition.ts:314–331,529–590`, `prove/patchRows.ts:86–125,151–182`). Keeping a replayed `Invalid` distinct from a successful `Broken` witness is correct (`prove/solve.ts:454–475`, `prove/witness.ts:260–291`). The counted invalid case and planted wrong `True` close previous M4's mutation gap (215:235–242). Apply M2's stronger oracle.

### Cost and corpus

`cost.ts` measured `admits` twice, each time taking the median of five warmed batches. An integer took 5–6 ns, a four-field row 177–201 ns, 1,000 keyed rows 166–188 µs and 100,000 rows 16.5–18.4 ms. These support the order of magnitude in 215:267–282. They establish neither the full stage time nor the 1.1× gate. Count visits through target checks, nested holds (`writeHolds.ts:307–349`), receipts and collection rules. Whole-list rules can still scan. Specify a supported lowered cart for item 66:150 or measure the named decline separately, since :52 declines keyed lists.

I counted 399 cases and 7,311 vectors in `test/fixtures/safe-int-k3.corpus.json`. The six transitions have 115 calls. All 39 successes (19, 5, 10, 3, 1, 1) passed the destination checks from `test/corpus/rules.ts:23–28,49–67,79–132`. The remaining calls stop earlier. The claim about existing answers holds. The bytes, hashes, codec and coverage change. For item 66:147 use a nullable expression that reaches a required target at runtime. A bare null literal can fail the bundle's type check first (`docs/bundles.md:181–184`).
