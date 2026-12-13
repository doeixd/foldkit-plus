# Fourth fresh design review of revised row 215 · 2026-12-12

## Highs

**Revise row 215 and add these four cases to [item 66's test plan](../workstreams/W12/item-66.md) before implementation.** A parent rule can fail when the field it reads looks unchanged. Decoding can produce an invalid start. Reusing an object or finding the same check in a union can hide an obligation. Replay can change more fields than the original step.

The proposed `Written` stage checks the final state after all writes and before publishing anything. It must enforce both the machine's Schema and each selected transition's own Schema. Each must accept the value in its required representation (decoded form). For records, present fields must be own, enumerable data properties.

I reviewed [row 215](../decisions/215.md) at `03d5b43a6` against source at `225038855`. Letters refer to the row. Source paths start at `packages/metakit/src/`. I ran uncommitted probes from `packages/metakit` with `npx tsx .rreview-215d/projection.ts` and the other filenames below. They exercise today's code and Effect 4.2.0.

### H1. Preserve the value Effect passes to each filter

A, D and G.2 (215:44–55,80–87,119–124,254,312) need a rule for what a check actually reads. Effect can discard a field while parsing a child. The parent filter sees the parsed child. Evaluating the same expression on the stored candidate can give a different answer.

In `projection.ts` the first member of the `child` union accepts a positive integer `x` and declares only that field. The second declares integers `x,y`. The root uses `Expr.refine` with `Ord.gt` to require `child.y > 0`. MetaKit's comparison returns null for a missing operand and the filter accepts only true. From the decoded `{child:{x:0,y:1}}`, set only `child.x = 1`.

| Observation | Before | After |
|---|---|---|
| Stored child | `{x:0,y:1}` | `{x:1,y:1}` |
| Child parsed before the root rule | `{x:0,y:1}` | `{x:1}` |
| Extracted rule on storage | true | true |
| Rule on parsed value | true | null |
| Whole `Schema.is` | true | false |

After the write both members match. This union takes the first successful member, which strips `y` (Effect `SchemaAST.ts:490,3031–3049,3881–3919`). `Expr.refine` evaluates the input Effect hands its filter (`exprRefine.ts:28–42`).

`Graph.disjoint` returned true for the read `child.y` and write `child.x` (`footprint.ts:453–468`). No union lies **above** the root rule. The raw field stays present. Even checking the changed union whole succeeds. Its selected member changes **below** the rule.

Require equivalence of the filter's actual inputs, including projections along every read. Include their dependencies in footprints. Where that cannot be shown, run the enclosing filtered Schema as a unit, up to the root if necessary. Treat branch tests as alternatives, preserve member order and `oneOf` exclusivity, and run filters only after their prerequisites pass. SQL, Compile, bundles and provers must reproduce that behavior or decline.

**The fallback must also check decoded form.** Today's `Tested` stores only a boolean predicate (`checkOf.ts:73–76,145–164`, `valueCheck.ts:247–250`). In `scope.ts` both `Schema.is` and `admits` accepted a filtered struct whose nested required `n = 1` was non-enumerable. `Object.keys` on that nested record returned `[]`. Keep enough structure to check representation even inside an opaque test.

In `reuse.ts` only the union member requiring that hidden field matched. The other member treated the child as `Unknown` but required a different literal. Require decoded form under the same successful interpretation. Taking Schema acceptance from one member and representation from another would pass this value.

### H2. Validate the actual value installed at entry

F and item 66:54,65 assume keeping a successful decode plus a representation check establishes A's premise. In `parser.ts` a `oneOf` has two members. Both require integer `x`. Only the second declares optional `y`, which must be positive when present.

- `Schema.is` accepted `{x:1,y:0}`. Only the first member matched.
- Decoding through `Schema.toType` succeeded and returned `{x:1}`.
- Both members now match. `Schema.is` rejected that plain, enumerable result.

`reuse.ts` confirmed that `Machine.make` today retains the original value (`machineStart.ts:10–21`). Returning the decode's output as proposed would install the rejected one. A no-op could then skip the entire root under G.1. A generator starting only from valid states cannot find the broken entry.

Require the **retained output** to pass the bound Schema and decoded form before installation, or prove the decoder guarantees both. Reject this start and test the same case through checkpoint, storage and replay entry. Keep the type-side decode for an already typed start (`machineMake.ts:124–130`). Do not decode repeatedly until something passes.

### H3. Prove that the same check applies before reusing its result

G.1 and G.3 (215:118,125) both need evidence that a check actually held in the relevant context. Two cases in `reuse.ts` separate that evidence from identity.

1. **Same object, different tuple position rule.** A tuple has a repeated part requiring positive integer `n` and a final element allowing any integer `n`. Start with `[{n:0}]`. Replace the tuple from an input allowing any integer in both positions. Reuse the first object and append `{n:7}`. At index zero `Object.is` returned true. Whole-state validity went from true to false. The old tail is now in the repeated part (`valueCheck.ts:195–213`). Every object is in decoded form. No union changes.
2. **Same check node, inactive member.** The machine accepts either a strict struct requiring positive `y` or a loose struct allowing any integer `y`. Select a transition requiring the strict struct at `{x:0,y:0}` with no writes. The state stayed identical. The machine accepted it through the loose member alone (`[false,true]`). The strict member and transition shared the same check object. The transition still owes the failing positive check.

For G.1 require unchanged inputs as seen by the check, including H1's projections, and the same active Schema node, position semantics and presence on both sides. For G.3 a static omission requires implication for **all possible accepted values** at that place. A runtime shortcut can instead use evidence that the required check passed on this candidate. Keep the check when uncertain.

Test both examples with the shortcuts enabled. Item 66:142–147's changed-object mutation misses the first case.

### H4. Decide which checks replay can skip from the edits actually restored

H (215:165–181) restores a batch on another valid base and runs its contract. G.5 rules out old proof reuse. The same restriction must cover the original write footprint, unchanged flags and selected-row coverage.

In `replay.ts` the state requires `total = sum(rows.y)`. Each base has one row with `id=1,x=0`. On A, `total=y=0`. On B, `total=y=1`. A predicate patch sets `x=1` wherever `x=0`. Both bases and both direct steps passed. The recorded edit after JSON was a whole `rows` replacement with `[{id:1,x:1,y:0}]`. Replay on B left `total=1` and failed `Schema.is`.

The original footprint writes only `rows.*.x`. `Graph.disjoint` returned true against `total, rows.*.y` (`footprint.ts:194–217`). Yet `patchWhere` records the subtree and replay installs it (`transitionObserve.ts:141–168,347–355`). The original selection, contract identity and complete write mapping can all be correct.

Base every skip on the receiving state and **physical edits**. A restored snapshot writes its entire subtree. Check all bound rows there. For each selected child, resolve its original address on the receiving base, follow the edit through any rekey, and verify that the resulting row occupies the recorded final address. Repeat inside the matched parent for nested rows. Decline on a missing or ambiguous match.

Both `Machine.applyObserved` and the lowered `applyObserved` (`loweredObserved.ts:572–647`) produced the same mismatch. The lowered result failed decoding after JSON. Test an authentic complete batch across two bases in both readers and require refusal before publication. A change plan for the original patch cannot justify skipping an update after snapshot replay either (`changePlan.ts:52–72`).

## Mediums

### M1. Specify the first failure across places

I (215:194–207) orders rows and owners at one place. It leaves ties across places. Replace a struct in one write with two invalid sibling fields, or insert two failing rows in a whole-list replacement. The siblings have equal depth and write index. The new rows have no previous position. An opaque boolean test also supplies no deepest failing path.

Give each entry a stable traversal order, including sibling declaration order, list order for new rows and the opaque node's own path when no deeper evidence exists. Test that a parent rule in `Containers` precedes a deeper error in `Rows` under C. Compare the exact first refusal in imperative readers, beyond the boolean law in item 66:102–107 ([row 200 E](../decisions/200.md)).

### M2. Cover direct execution without a bound root

B leaves a raw lift unbound. A quantifies over bound transitions. In `reuse.ts`, lifting via `Path.of` and stepping directly produced `stateSchema: None` and `{c:{x:1,y:0}}` against a child requiring positive `y`. This is a public executable route (`transitionLift.ts:183–206,222–241`, `transitionRun.ts:35–41`).

Preserve all carried checks even without an outer owner, with no bound-state shortcuts. Promise only those checks until binding. Alternatively decline unbound execution explicitly and list that break. Add a direct raw-lift case beside the machine-bound ones.

### M3. Complete the public migration

- Define selection to include choosing an ordinary arm at the root and entering a lifted child. In `reuse.ts` the composed arm wrote only `c.x` and the child's Schema rejected `c.y`. No write reaches that sibling. Use `Selection` at `c` and at `[]` for the empty root arm.
- Include the producer's return type and the consumers of the current edit array. `stepObserved` returns `writes` (`transitionObserve.ts:184–219`), and `deltasFromObserved` consumes it (`keptDelta.ts:365–409`). Separate the edits used for deltas from the batch required for installation. Give an empty restoration plan a canonical identity (`transitionObservePlan.ts:126–139`).
- Align the input and supplied checks of `Transition.refusal` with F. It uses `admits` for those checks and reported `allowed` for H1's hidden field in `checks.ts` (`guardExplain.ts:424–461`). Keep this public answer limited to admission and guard diagnostics. Keep runtime keys out of its output and the human-readable reason.

## What holds

**Keep the contract-first design.** Build one plan with conditional entries at binding. At execution instantiate only active occurrences and prove each omission in that context. Use an enclosing `Tested` check wherever a split would change Effect's answer. This changes the plan data and its hash, entry validation and replay analysis within item 66(a–d). It may increase scans and named declines for complex Schemas. It adds no second authoring API.

**The third review's cases.** At the design level H1's sibling and emit-only obligations, H2's tuple density, H3's nested rekeys and no-ops, H4's contract identity and H5's receiver comparison are addressed (215:34–74,108–113,131–181). The new counterexamples above concern when those obligations hold or may be skipped. M1's evaluator identity, M2's SQL ingress and opaque leaves, M3's original-row and owner ties, and M4's proof witnesses and idempotence are addressed (215:86–105,182–207). The broader claims about entry, order and migration need the qualifications above.

**Reader checks**

- The reference and interpreter share the step (`transitionStep.ts:92–143`, `interpreterBackend.ts:180–195`). C is the right point for a parent requiring `x <= y`. In `checks.ts`, from `(0,0)`, writing `x=2` then `y=3` gave validity `true,false,true`. Ending with `y=1` gave `true,false,false`. Buffer callbacks through the final decision. Earlier evaluation failures and `Unwritable` retain priority ([§6](../../../../packages/metakit/docs/semantics.md#6-a-step)). `Invalid({origin, at})` covers more than a target alone. Dispatch fails and update keeps the old state (`machineRun.ts:109–125,153–170`).
- Compose and attach return through machine binding (`machineMake.ts:962–974,1209–1214,1260–1265`). Prefix carried owners and selections through lift and preserve the chosen branch through state entry and phase rewrites (`machineMakeStates.ts:484–521`, `machinePhases.ts:290–337`). For nested `each`, collect emit-only selections at the guard. There may be no patch. Defer validation even in the recursive `steppedField` route (`machineEach.ts:291–325,328–391`, `machineEachFold.ts:425–478`). Publish kept deltas only on success.
- Compile can check the final temporary before returning (`compileLower.ts:319–371`). Retain named declines for unsupported tests (`compileCheck.ts:87–130`). SQL needs the shared positive screen on the simultaneous result or a decline on both routes (`sqlStatements.ts:570–630`, `sqlKeyed.ts:244–258,345–359`). Receiver re-derivation closes the weaker-plan case (`bundleDecode.ts:283–323`, `interpreterLoad.ts:127–149`). The bytes-only host needs presence and all validation slots or a decline ([bundle contract](../../../../packages/metakit/docs/bundles.md#what-decoding-checks), `test/corpus/replay.ts:134–151,215–233` under the package).
- Shape is sufficient only for an entailed predicate on the final stored value. Integer-or-null alone proves neither presence nor non-null (`passes/shape.ts:364–429`). Keep G.5's full subject and recheck after rewrites (`prove/evidence.ts:31–56`). Both the abstract shortcut and solver must prove absence of `Invalid` under bound assumptions alone, separately from postconditions on success. Preserve `Unknown` on unsupported cases and replay both witness kinds (`prove/transition.ts:314–340,530–592`, `prove/patchRows.ts:86–125,151–180`, `prove/machine.ts:131–155`).

**Cost and corpus.** In `budget.ts`, medians of five warmed batches were 5 ns per integer, 172 ns per four-field row, 166 µs per 1,000 keyed rows and 15.4 ms per 100,000. The stated scale is plausible. These time `admits` alone. The 1.1× gate remains unmeasured. Count nested holds too. A row plan can already scan the list (`writeHolds.ts:307–349`).

The same probe counted 399 cases, 7,311 vectors and 115 transition calls in `test/fixtures/safe-int-k3.corpus.json`. All 39 successes (19, 5, 10, 3, 1, 1) passed their destination checks from `test/corpus/rules.ts:23–28,50–133`. The other calls stop earlier. Existing answers can stay. Bytes, hashes and coverage change. Add the counterexamples above to [item 66's law](../workstreams/W12/item-66.md) before relying on it.
