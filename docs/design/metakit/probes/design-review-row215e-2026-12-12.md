# Fifth fresh design review of revised row 215 · 2026-12-12

## Highs

**All five Highs require changes to [row 215](../decisions/215.md) before [item 66](../workstreams/W12/item-66.md) starts.** A step can change what a filter sees without writing the field it reads. A proof can mistake what the filter saw for what the next step will read. Both errors can hide an invalid state. The row must also say when to recheck unselected rows, what replay installs and how a synchronous step handles an asynchronous validator.

I reviewed the revision at `7b2611b30`. Source references below start at `packages/metakit/src/`, Effect references at `node_modules/effect/src/` inside that package. I ran the local, uncommitted probes from `packages/metakit` with `npx tsx .rreview-215e/<name>.ts`. They exercise Effect 4.2.0 and the existing readers. The proposed stage has no implementation yet.

### H1. Trace a filter's reads back through every operation that produced its view

G.2 (215:184–188, item 66:78) lets the checker skip a parent rule when its reads miss every write and its context stays the same. It counts a read through a union as reading the entire union. Other parsers can also change what the parent sees.

In `view.ts` a synchronous `Schema.declareConstructor` parses a pair of integers and returns the pair with `y = min(x, y)`. A rule on the enclosing struct requires `child.y > 0`. From `{x:1,y:1}`, the step writes only `child.x = 0`.

- The stored child is `{x:0,y:1}`. The declaration accepts it. The parsed child is `{x:0,y:0}`.
- The rule's role, evaluator, bindings and presence of `y` are unchanged. There is no union. `Graph.disjoint` returned true for `child.y` and `child.x`. The rule on storage returned true. `Schema.is` on the parent went from true to false.

The checker can skip the parent because it sees a write to `x` and a read of `y`. Effect runs a declaration on the type side and passes its output to the parent (`SchemaParser.ts:139–184`, `SchemaAST.ts:820–838`, `internal/schema/interpreter.ts:157–209`). A boolean test of the child cannot supply that output.

The same probe appended at `xs[1]` to a tuple with rest elements declaring `x` and a final element declaring `x,y`. The stored `xs[0]` kept both fields. Its view lost `y`. The root rule reading `xs[0].y` failed despite disjoint paths. Length determines the parser at index zero (`SchemaAST.ts:2455–2474`). G.1 catches the element's changed role. G.2 must also protect the root rule.

**Change G.2 and the footprint law.** For each read, include dependencies of the projection itself, including tuple position, length, and any declaration that can compute a new value. Where these are unknown, depend on the entire input of that projection or keep the enclosing filter whole. Apply this before skipping checks, slicing for resume or claiming disjointness (`footprint.ts:460–468`). Test both cases with skips enabled.

### H2. Keep assumptions about parsed values separate from facts about stored paths

A and B (215:98–107) distinguish the state Schema a machine guarantees on entry (bound) from extra Schemas its arms bring along (carried). Even a bound filter can say something false about storage. The requirement to reproduce the final check tree also needs to cover **premises used before the tree runs**, including specialization.

In `facts.ts`, `child` first tries a struct declaring only integer `x`, then one declaring integer `x,y`. A root rule requires `Opt.isNone(child.y)` and `z` must be positive. Starting at `{child:{x:0},z:1}`, a whole-child write installs the plain input `{x:1,y:7}`. Both fields are own enumerable data. The first member projects away `y`.

- `Schema.is` returned true. Evaluating the extracted rule on storage returned false. `Abstract.checkInvariant` and `Abstract.facts(...).decide` returned `True`.
- A second step sets `z` to 1 if the stored path reads as absent, otherwise 0. It wrote 0. `Schema.is` returned false. **Both `Abstract.checkTransition` and `Prove.transition` returned `True` with zone evidence.**

The extraction prefixes a path (`exprRules.ts:188–198`). The abstract checker assumes that term on state, input and supplied values (`abstract/stepCheck.ts:43–47,81–94,133–149`, `abstract/factSource.ts:283–310`). Its proof can return before the solver runs (`prove/transition.ts:327–336`). The solver independently adds the same premises (`prove/solve.ts:442–449`). G.5's exact cache key can faithfully preserve this wrong answer.

**Require a proof that every imported fact holds on the representation its consumer reads.** Carry the projection with the premise, prove the path reads identically, or drop the premise. Keep the goal or return `Unknown` where it cannot be modelled. Apply this to `rulesOfExact`, facts, specialization, change plans and both proof paths. Generate sequences where one accepted step supplies the next proof's input. Require that this second step refuses and that no proof discharges it.

### H3. Let the parser determine which rows still need checks

C (215:109–116) gives patched lists only container checks followed by selected rows. It reserves all rows for whole-list writes. G.1 requires checks to run again if the role changes. A patch can change the role of an **unselected** row.

In `rows.ts`, the first member of a union requires `gate < 1` and integer row values. The second requires positive `gate` and positive row values. Start with gate 0 and rows `(id,y) = (1,0),(2,0)`. Set gate to 1 and patch only row 1 to 4. The selected row passed. Row 2 was the identical object and failed the new check. Whole-state validity went from true to false. Starting row 2 at 1 instead gave true both times.

The union cannot choose its member until it checks those rows. A parent filter may also have **no view to run on**. With a positive row check and a parent filter requiring the first value to equal 1, `rows.ts` counted one parent call for 2 and zero for 0. Effect only runs the filter on success (`internal/schema/interpreter.ts:187–209`). Item 66:139 cannot give a blocked parent priority over its failed prerequisite.

**Use C to rank failures after prerequisites run.** Evaluate the tree in dependency order. Discard the failures of rejected alternatives when another member wins. The machine's list Schema applies to every row. Skip an untouched row only with evidence such as G.1's same object, same active Schema and unchanged views. A child machine's additional Schema applies only to rows it selected.

Test both controls above and retain parent priority for an independent failure, such as a carried child failing after the bound rows passed. A stable role still allows one-row work. A role change may require a scan.

### H4. Decode the observation without projecting away the state it restores

F includes replay among entries that decode and install the output (215:139–153). Item 66:131 requires replay to reject a value that fails after type-side decoding. H instead restores the edits and checks the resulting candidate (215:237–253). Those operations can disagree **on the original base**.

In `replay.ts` a `oneOf` first requires positive `x`, then integer `x` with optional positive `y`. From `{x:0,y:1}`, a whole-child write of `{x:1,y:0}` succeeded. Only the first member accepted. JSON replay restored exactly that valid child. Type-side decoding returned `{x:1}`. Both members now accepted, so the union rejected it. With ordinary ordered alternatives the same kind of decode silently lost a stored `y:1`.

**Separate the wire decoder from the state parser.** Decode the batch and restore held forms losslessly. Check that exact candidate without installing its projected view. Preserve the same-base replay law (`transitionObserve.ts:283–305,347–355`, `loweredObserved.ts:563–581`). Keep F's check on outputs of actual state decoders. Split item 66:131 accordingly. Test exact restored values as well as acceptance and keep H's physical edits for other bases. If a state cannot round-trip through a checkpoint, decline that codec or explicitly strengthen the contract and list the extra refusals.

### H5. Define when a whole-Schema check can run synchronously

A.3 and D (215:85,126,410) rely on a whole-Schema test as the universal fallback. Effect's guard can throw even on a declaration with no required service. `Transition.make` accepts `Schema.Top` (`transitionMake.ts:220–230`).

In `sync.ts` an integer declaration returns immediately for 0 and waits one millisecond for 1. The start `{x:0}` passed. A step set `x = 1`. Effect's asynchronous type-side decode succeeded with `{x:1}`. Both `Schema.is` and `admits(checkOf(...))` threw `Type guard adapter can only return false for schema issues`. Even `decodeUnknownResult` threw. Effect documents this boundary in `SchemaParser.ts:125–172`.

**State the domain of the oracle.** Require pure, synchronous, total type-side checks and an available representation test. Decline unsupported validators by name, at binding when known and with a typed failure if discovered at execution. Keep that failure distinct from a Schema mismatch. Never try the next union member on an unavailable check. Apply the rule to entry, input, supplied values and replay as well. This narrows supported declarations and may add a refusal case. No asynchronous step is needed.

## Mediums

### M1. Specify representation for declarations and overlapping records

`forms.ts` found that a genuine `Schema.Class` instance with a hidden required field in its nested struct passed `Schema.is` and type-side decoding returned the identical instance. A plain lookalike failed. The class declaration checks instance or class identity (`Schema.ts:17465–17485`). A custom declaration may expose no structural parameters. A declared set of structs also accepted an element with a hidden field (`ops/set.ts:30–35`). F (215:154–163) needs a boundary for these cases.

Specify which declarations are opaque, which expose a representation check, and which must decline. Check the stored children of known containers, including sets. Follow suspended nodes lazily. A retained Schema node by itself cannot reveal what an arbitrary callback validated.

A record can have several obligations at one key. In `forms.ts` a fixed integer field of 0 failed a positive string-index check. A fixed struct retained its extra declared field while a dynamic sibling lost that field in the view. Effect checks matching indexes as well as declared properties and preserves the declared output (`SchemaAST.ts:2955–2975,3070–3109`). Model all applicable roles or keep the record whole. Include enumerability in role evidence for dynamic keys (`SchemaAST.ts:2640–2665`).

### M2. Finish the refusal order and migration list

- I (215:266–287) orders siblings and new rows. Define `at` when no alternative matches, when two match a `oneOf`, and when a role change invalidates an untouched sibling. Use the union node for ambiguity and attribute the last case to the first write that changes the role. Keep keys out of formatted reasons and public guard diagnostics (`guardExplain.ts:425–460`).
- Bind the ordered plan into executable identity separately from the order-insensitive Schema interface (`schemaInterface.ts:209–227,276–282`). Test swapped declarations with two failures. Include the effect on `Machine.attach`, which sends an existing start back through construction, and on explicit walk starts (`machineMake.ts:1260–1265`, `machineStart.ts:29–49`). Avoid a second projection of an already installed start.
- Item 66:125 should name the actual execution route. `Interpreter.prepare` takes an expression (`interpreterPrepare.ts:204–211`). The memory backend calls `Transition.step` (`interpreterBackend.ts:180–195`). The lowered success carries changed paths (`loweredBase.ts:45–52`), while replay now needs an atomic batch. State which producer supplies that batch and test the pair.

## What holds

**Keep one plan per binding.** The best design is to keep the parser's choice, its output and the storage dependencies of that output together. Bind the structure once and instantiate only the occurrences needed at execution. Choose alternatives on parser success alone, then check storage under that choice. In `forms.ts` both a struct and `Unknown` accepted a hidden-field object. Ordered choice took the struct, while `oneOf` failed. A representation failure must never rescue either by switching branches (`SchemaAST.ts:3922–3947`).

Other controls in `forms.ts` agreed with Effect. Type-side `NumberFromString` accepted the number and rejected its string. `optional` accepted present `undefined`, `optionalKey(Int)` rejected it and accepted absence. Branding retained the struct. A recursive parse exposed the hidden child in its output. Inspect the original for representation. Effect projects type-side ASTs recursively (`SchemaAST.ts:4785–4818`).

**Fourth review.** H1's union projection and H3's tuple and inactive-member examples are addressed by A and G (215:65–95,174–189). H2's start check and H4's physical replay coverage are addressed by F and H (215:146–153,244–252). The new cases above concern other dependencies, premises, scheduling and the replay decoder. M1's sibling and new-row ties are settled subject to H3. M2's raw lift has carried checks without bound assumptions. M3's root and child selections, separate edits and batch, empty plan identity and public admission checks are covered (215:58–63,95,251,328).

**Readers and refusal order**

- C belongs after all writes. In `parent.ts`, starting at `(0,0)` under `x <= y`, setting `x=2` then `y=3` gave validity `true,false,true`. Ending at 1 gave `true,false,false`. Buffer callbacks until success (`transitionStep.ts:92–143`). Keep [§6](../../../../packages/metakit/docs/semantics.md#6-a-step)'s evaluation and `Unwritable` failures first. `Invalid({origin,at})` explains a selection with no target. Dispatch fails and update keeps state with no emits (`machineRun.ts:109–125,153–170`).
- Bind through compose and attach (`machineMake.ts:963–974,1209–1214,1260–1265`). Preserve owners through both lift branches, state entry and phase rewrites (`transitionLift.ts:203–241`, `machineMakeStates.ts:271–290,484–518`, `machinePhases.ts:302–337`). Collect emit-only selections at the guard. The recursive `steppedField` call must return a candidate without running the final stage early (`machineEach.ts:291–325,337–375`, `machineEachFold.ts:449–478`).
- Compile has a final temporary before success (`compileLower.ts:322–371`). Retain named declines for unsupported checks (`compileCheck.ts:87–130`). SQL needs simultaneous substitution and positive `IS TRUE` checks, including parent rules or a decline on the keyed route (`sqlStatements.ts:570–630,762–829`, `sqlKeyed.ts:244–279`). Compare rows and refusal coverage per [row 200 E](../decisions/200.md).
- Re-derivation at binding covers omitted bundle checks (`bundleDecode.ts:283–323`, `interpreterLoad.ts:127–149`). The [bytes-only host](../../../../packages/metakit/docs/bundles.md#what-decoding-checks) needs presence and every validation slot or a decline. Its current reconstruction and return are in `test/corpus/replay.ts:134–151,215–233` under the package. Publish kept deltas only on success. Change plans depend on sound reads and assumptions (`keptDelta.ts:359–409`, `changePlan.ts:51–72`).
- G.3's implication across all interpretations or actual active evidence is sufficient. G.4 requires entailment on the final held value. Integer-or-null alone proves neither presence nor non-null (`passes/shape.ts:364–429`). G.5 needs H2 plus its full subject and recheck after rewrites (`prove/evidence.ts:31–56`). Keep invalidity separate from broken postconditions, including row proofs, witness replay and per-arm reporting (`prove/patchRows.ts:86–127`, `prove/transition.ts:530–592`, `prove/machine.ts:131–155`). Foreign calls already decline in `prove/lowerNode.ts:56–59`.

**Cost and corpus.** In `cost.ts`, seven warmed batches of `admits` gave medians of 6 ns for an integer, 170 ns for a four-field row, 167 µs for 1,000 keyed rows and 17.7 ms for 100,000. The scale in 215:298–303 is plausible. This measures only admission. The 1.1× gate remains open. Count nested holds and view construction too (`writeHolds.ts:307–349`, `ops/arrKeyed.ts:314–330`).

The same probe counted 399 cases, 7,311 vectors and 115 transition calls in `test/fixtures/safe-int-k3.corpus.json`. All 40 destination values across 39 successes passed the checks from `test/corpus/rules.ts:23–28,50–133`. The other 76 calls stopped earlier. Existing answers can stand. Regenerate bytes, hashes and coverage, including the new refusal (`conformanceVectors.ts:39–47,179–191`).

The changes fit item 66's four parts. They reach the plan and scheduler, fact extraction and proof readers, and replay's codec and tests. They preserve the transition authoring API. Add H1–H5 to the generated checks, including the cases where a validator must decline.
