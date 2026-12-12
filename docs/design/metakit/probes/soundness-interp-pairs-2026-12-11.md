# Interpreter and Pairs soundness, first pass, 2026-12-11

## The Highs

The review found 21 Highs against `6fb78bdb3`. File locations below are relative to `packages/metakit/src`. Each finding groups examples with the same cause. The reference is [the core semantics](../../../../packages/metakit/docs/semantics.md) and the [reader table](../../../../packages/metakit/docs/inventory.md#answering-readers).

### High 1. Counting an empty set refuses after preparation

A prepared expression should give the same value or refusal as `Expr.evalResult`. Declare `tags` with `Sets.of(Schema.String)` and supply an empty Set. The reference gives 0 for `Sets.count(tags)`. Run `Interpreter.prepare` on that expression. Both `evaluateSync` and `evaluate` refuse with `ill-typed` at `arr.count`. Reading the path alone returns the Set instead of the canonical array.

`interpreterPrepare.ts:50–52` unwraps an Option and normalizes numbers but skips set conversion. Finish every path with `readHeld` from `nodeText.ts:214–219`.

Fixed in 65f1a329d: a prepared path reads each step with evaluation's `readSegment` and its leaf with `readHeld`.

### High 2. A prepared path misses a keyed row

For a list `rows` keyed by `Key.by(r => [r.a, r.b])`, hold just `{a:1,b:0}` with `Keyed.make`. The path `Path.make(['rows','0','a'])` reads 1 in the reference and null in the plan.

`interpreterPrepare.ts:36–47` looks for an own property named `0`. Use the held-list branch of `ops/eval.ts:21–28`, which calls `rowAtSegment`, for each segment.

Fixed in 65f1a329d: the same shared `readSegment` indexes a held list's rows.

### High 3. A prepared list write accepts duplicate keys

Let `groups` be an array of keyed lists of integer IDs. Replace position 0 of an array containing one empty keyed list with `[{id:0},{id:0}]` using `Arr.with`. Alternatively, prepare the value expression of a `Transition.append` of those rows to empty `groups`. Both references refuse with `duplicate-key` at `keyed`. Both plans return an array containing the duplicates. A tuple key repeated twice gives the same discrepancy.

`interpreterPrepare.ts:113–123` calls `Node.apply` without the argument nodes. Use `applyCallOp` from `ops/eval.ts:109–117` so `arr.with` and `arr.append` rebuild and check the element using its Schema.

Fixed in 65f1a329d: every prepared core call goes through `applyCallOp` with its argument nodes.

### High 4. Prepared literals and opaque results preserve negative zero

`Expr.lit(-0)` and an `Expr.opaque` returning `-0` both evaluate to positive zero on an empty environment. Both prepared evaluators give negative zero, distinguishable by `Object.is`.

Apply `normalizeRead` at `interpreterPrepare.ts:95,170` as `ops/eval.ts:137,154` does after handling undefined.

Fixed in 65f1a329d: a literal and an `Opaque` result go through `valueOf`, which `evalNode` uses too.

### High 5. The same evidence key names plans with different answers

A plan's cache key must distinguish the implementations it actually calls. Let integer operation `g@1` be derived from `g(x) = f(x)`. Give only `g` the stable identity `g-js`. Keep its implementation fixed and bind primitive `f@1` first to add 1, then to add 2. The plans for `g(0)` return 1 and 2 with the same nonempty key.

Even a direct call `f(1)` with a fixed identity and implementation gives 2 on the default-named memory backend and `unsupported` at `f` with an empty allowlist on that backend. The keys coincide. This concerns the exposed key. The interpreter itself does not store prepared closures.

`interpreterPrepare.ts:207–221` uses the backend name and the operations listed by `languageReadiness.ts:212–213,320`. Follow derived dependencies and check the effective table after filtering. Return no key when any required implementation is missing or unidentified.

Fixed in 65f1a329d: the key names every foreign operation evaluation can run, following derived definitions, and is given only when each is in the backend's effective table and identified; its reader version is `EVALUATION_VERSION`.

### High 6. A private fold is labeled portable

Place a child with a no-write arm over rows keyed by integer `id` using `Machine.each`. Preparing that arm's guard reports `portable: true`. Encoding the same guard fails with `UnsupportedNodeError` for `Opaque`. The guard's fold runs the placement's own code.

`interpreterPrepare.ts:235` copies readiness. Make the Rows branch in `languageReadiness.ts:389` recognize an owned fold as nonportable, as `artifactTable.ts:281–285` does. Keep local hybrid evaluation.

Fixed in 65f1a329d: `readiness` calls a fold recorded by `ownFold` nonportable (and unsupported off the `js` target); the plan stays hybrid.

### High 7. A held collection fails its own wire round trip

Encode a count of `x` with `x` declared as a string set, or as a list of integer pairs keyed by one field or by both. Decode the JSON against the same Schema with integer result. All three fail with `ArtifactClaimError` at `x`. The string set's count instead decodes against a plain string array.

`artifactKinds.ts:20` returns the stored declaration at the leaf. The path encoded its array view. Resolve the claimed read using the same projection as `pathSchema.ts:207–218` before `artifactDecode.ts:286` checks it. Preserve the key and storage information needed by operations.

Fixed in 1edb7c8e0: the decoder resolves the declared Schema (`resolveRawSegments`) and reads it through `readerAst`, as `Path.from` does, so a set or keyed list is read as its list with the key on its check; the decoded path keeps the set's access (`readOf(raw).set`).

### High 8. A shared union field fails its own wire round trip

Give variants A and B the same `v: Schema.Int` under `x`. Encode `Num.add(x.v,1)` and decode against that same union. The receiver rejects the integer read at `x.v` because it constructed a union of two identical integers.

`artifactKinds.ts:29–40` collects both hits while `pathSchema.ts:91–109` shares the field. Use the same shared-field resolution on both sides, preserving nullability where a member lacks the field.

Fixed in 1edb7c8e0: `resolveRawSegments` keeps one of the members' Schemas where they are the same one, as `sharedAsts` does, and adds null where a member lacks the field. A bundle's slot over such a field is now an `int` slot on both sides.

### High 9. A fold over a filtered list loses its element Schema

On `xs: Schema.Array(Schema.Int)`, keep elements equal to 0 and ask whether any kept element equals 1. The expression encodes. Decoding with the same Schema and boolean result refuses the outer predicate's integer read at `$` with `ArtifactClaimError`. The receiver claims no element Schema.

`artifactDecode.ts:434–458,488` obtains the element only for a direct path. Derive it through list-preserving expressions such as `Arr.keep` before checking the bound reads.

Fixed in 1edb7c8e0: `listAstOf` (`artifactResult.ts`) follows `keep`, `patch`, `arr.with`, `arr.append`, `arr.move` and the set operations to the list they start from.

### High 10. The codec rejects an index the evaluator reads

The path in High 2 encodes, then fails to decode against its own Schema with `ArtifactDecodeError` in phase `scope` at `rows.0.a`. The reference reads 1.

`artifactKinds.ts:20–42` descends through objects and unions only. Resolve canonical index segments against the appropriate array or tuple element after projecting held lists.

Fixed in 1edb7c8e0: a canonical index (`ARRAY_INDEX`, now exported from `pathStore.ts`) resolves to a tuple's element, or to the rest element made nullable, since a read past the end is null.

### High 11. Decoding a path with no Schema changes a value into a refusal

Use High 3's replacement with a list path built by `Path.of()`. On the same valid environment the original expression returns the nested array. Its JSON carries `read: null`. Decoding against the keyed Schema succeeds, then evaluation refuses with `duplicate-key` at `keyed`.

`artifactClaims.ts:96` supplies the receiver's Schema, and `ops/arrIndex.ts:92–99` now applies a hold check absent from the original. The documented default for a missing read conflicts with round-trip agreement here. Require a carried Schema for operations whose result depends on it, or decline transport.

Fixed in 1edb7c8e0: a path carrying `read: null` is decoded with no Schema, as it was written, so a list write through it checks only what the original did; the receiver's Schema there is still required to exist and is read only by the result check of High 12. The example decodes against `Schema.Unknown` and keeps the duplicate; against the keyed list it is refused, since the original's value is not one of it.

### High 12. The decoded expression can return a value outside its result type

Decode the artifact of `Arr.at([1],0)` against an empty environment and `Schema.Boolean`. It succeeds and evaluates to 1. Even the single literal 2 decodes against `Schema.Literal(1)`, and an empty object against a struct requiring integer `x`.

`artifactDecode.ts:510–519` checks only the broad kind. `artifactKinds.ts:108,159,170` accepts an unknown kind and ignores narrower constraints. Check known values directly and require a sound result check for terms whose compatibility is undecided.

Fixed in 1edb7c8e0: `fitsResult` (`artifactResult.ts`) checks a literal against the result in reader form and proves any other term fits by its Schema, kind, checks and fields (a path, a list operation, `rec.make` field by field, a fold, and otherwise `nodeFitsForeignArg`); a term it cannot prove fails with `ArtifactDecodeError` phase `type`. `Schema.Unknown` and `Schema.Any` take anything.

### How to reproduce Highs 13–16

Start each case from a fresh safe-int-k3 transition bundle with state `{x: Schema.Int}`, empty input and supplied structs, unconditional guard and one write of 0 to `x`. Its nodes are literal true at index 0 and literal 0 at index 1. Recompute the fingerprint from the changed table and transition using `tableHashes` and `transitionBundleHash`. Round-trip the JSON through `Artifact.decodeLoadable`, then use `Interpreter.load` with no operators. Step from `{x:2}` with empty arguments.

### High 13. One bundle fingerprint accepts different input contracts

Replace the bundle's `input` interface with null. The same bundle decodes against both an empty input struct and one requiring an integer `v`. The first step writes 0 and the second refuses with `Input`. Substituting null for `supplied` instead produces the same difference with `Supplied`.

`bundleDecode.ts:278–279` uses the path exception in `artifactClaims.ts:96,123`. Require the complete input and supplied interfaces that the encoder always writes. A path's missing Schema exception must stay local to paths.

Fixed in 1edb7c8e0: `bundleDecode.ts`'s `checkInterface` refuses a `null` input or supplied interface with `ArtifactClaimError` at `$.input` or `$.supplied`.

### High 14. A loaded step writes the same target twice

Append a literal 1 at node 2 and a copy of the write with value index 2. Decoding succeeds and the later write wins, leaving `{x:1}`. Reversing the values would change the result of supposedly simultaneous writes. `Transition.make` rejects a repeated target.

`bundleDecode.ts:228–275` checks writes individually. Apply the duplicate and prefix checks of `transitionMake.ts:166–188` to the full target list before accepting the bundle.

Fixed in 1edb7c8e0: `writeTargetsProblem`, which `Transition.make` now uses too, refuses the bundle's targets with `ArtifactDecodeError` at `$.writes`.

### High 15. An emitted field replaces the record's tag

Add an emit with tag `Good` and fields `[["_tag",1]]`. The step emits `{"_tag":0}`. With fields `[["f",0],["f",1]]` the first value silently disappears.

`bundleDecode.ts:235–238` passes field pairs through. `transitionStep.ts:111–112` materializes them over the tag. Reject reserved and repeated field names at decode, matching the record constructor's guarantees.

Fixed in 1edb7c8e0: `emitFieldsProblem`, which `Transition.emit` and `Transition.make` now use too, refuses `_tag` and a name given twice with `ArtifactDecodeError` at `$.emits[i].fields`.

### High 16. The loaded expression can contradict its slot or guard

Change node 1 to the string `"x"` and leave the write declared integer. The bundle decodes and writes `{x:"x"}`, which fails the receiver's Schema. Separately, replacing the guard at node 0 with 1 loads a nonboolean guard that fails at runtime with `GuardRefused`, `ill-typed` at `transition guard`.

`bundleSlots.ts:272–296` gets the kind from the target. `bundleDecode.ts:228–275` never establishes that the value has that kind or that the guard is a predicate. Check the types of roots against their uses before loading, including emit conditions.

Fixed in 1edb7c8e0: `writeOf` refuses a value whose kind, each path read from its slot, is not its slot's (null only for a nullable slot), and `predicateRefusals` refuses a guard or emit condition that gives no boolean or null, with the new refusal reason `type`. Encoding and decoding both run them.

### High 17. A read of the whole environment disappears from Pairs

Use state `{x: Schema.Int}` with empty input and supplied structs. Let A have no writes and guard `Eq.is(Path.root(), {state:{x:0},input:{},supplied:{}})`. B unconditionally sets `x` to 1. Start each order at `{x:0}` and pass the first step's state to the second. In A/B both steps succeed. In B/A the guard refuses A. `Pairs.commutes` answers `True` and `Pairs.pairs` omits A/B.

Use that same predicate in an unconditional write setting `x` to 1 when true and 0 otherwise. `Pairs.idempotent` answers `True` but running it twice takes 0 to 1 to 0.

`transitionWrites.ts:130` and `footprint.ts:343–344` retain only paths starting with `state`. Map the empty environment path to the entire state in both projections. This also covers a declared root read on an opaque guard.

Fixed in dc038e927: `footprint.ts`'s move to the state and `stateReads` keep the empty path as a read of the whole state, so `Temporal.obligations`, `Pairs.pairs`, `commutes` and `idempotent` see it.

### High 18. The walk calls unequal outcomes equal

Make a machine `m` with `x` declared by `Sets.of(Schema.Literal('x'))`. Give both arms empty input structs and no supplied fields. A uses `Transition.include(state.x,'x')` and B uses `Transition.exclude(state.x,'x')`. `Pairs.walkPair(m,[m.transitions.A,m.transitions.B],{seed:1,runs:1})` draws the empty set and says `Held`. A/B leaves it empty and B/A leaves a singleton.

With `x` declared by `Schema.NullOr(Schema.Number)`, let A set it to NaN and B to null. From `{x:0}` or any other start, A/B leaves null and B/A leaves NaN. The walk again says `Held`.

`pairs.ts:136–142,321` compares JSON. Every Set prints as `{}` and NaN prints as null. Use a comparison preserving held values, numeric distinctions and missing keys for states, emitted records and refused steps. Keep diagnostic formatting separate.

Fixed in dc038e927: `pairsOutcome.ts` compares by `sameValue` (held lists, Options, `Object.is` on numbers, own keys, `Equal` for Sets), with emitted records and refused steps as bags; `show` formats separately. The `same-literal` rule uses `sameValue` too.

### High 19. Reporting a changed variant throws

Use a state union with variant A requiring integer `a` and B requiring integer `b`. Replace the whole state with A carrying 0 or B carrying 0. The two orders end in different variants for every start. With seed 1 and one run the walk throws a TypeError reading `length` instead of returning `Broken`.

`pairs.ts:205–214` passes the JSON of a missing field, undefined, to `clip`. Format absence explicitly before clipping. Compare own keys separately from field values.

Fixed in dc038e927: a field one side lacks shows as `<missing>`, and own keys are compared before values.

### High 20. Settlement runs without the requested operation

A writes `x = f(0)` and B writes `x = 0` on an integer state field. Give `Pairs.settle` the implementation `f(x) = x + 1`. With seed 1 and one run it records `Held` for A/B. Dispatch with the same table leaves 0 in A/B and 1 in B/A, independent of the starting integer.

`pairs.ts:387,400,414` forwards only the seed and run count. Dispatch at line 279 receives only supplied values, so A always refuses. Pass the effective foreign table into both orders of every walk, including checks of decided pairs.

Fixed in dc038e927: `walkPair` takes `foreign` and dispatches both orders with it; `settle` passes the caller's table to every walk, decided pairs' checks included.

### High 21. Distinct pairs collide in the evidence

Name three arms `a`, `a/a` and `a/a/a`, all setting the same integer field to 1. The first and third together and the middle paired with itself both become `a/a/a/a`. `Pairs.declare` throws that the name was listed twice.

`pairs.ts:97` and `temporalObligations.ts:152` join the two tags with a slash. Encode the ordered tuple unambiguously for evidence and retain the original tags for display.

Fixed in dc038e927: `Temporal.obligations` names a pair by its two tags with `~` and `/` escaped as JSON Pointer does, and `over` keeps the tags. `Pairs.declare` and `Pairs.settle` return an evidence key per pair over both contracts, the state Schema, the operation (with a walk's seed and runs) and `EVALUATION_VERSION`, through the `proofKey` the prover uses; none while a foreign table or rewrite policy is given.

## What held

The probes ran individually with `npx tsx` from `packages/metakit`. The local generators are `.rsound-interp/expressions.ts`, `.rsound-interp/transitions.ts` and `.rsound-interp/load.ts`. The two-file review commit excludes scratch probes. Seeds below use the unsigned 32-bit recurrence `s = 1664525 * s + 1013904223`. The focused counterexamples above are separate.

- **Expressions, seed 20261211.** 2,400 random terms (1,444 compiled and 956 hybrid), each on two Schema-valid environments. The probe used Node's `isDeepStrictEqual` on values or the refusal's reason, place and detail. Of 4,800 evaluations, 3,598 prepared answers matched and 1,202 differed. Effect and synchronous prepared evaluation agreed with each other on all 4,800. Ambient evaluation agreed with the reference on all 4,800, including 294 nulls and 1,132 refusals. Residuals evaluated on the completion agreed with `Expr.residualize` in 4,800 comparisons. All 2,492 judgments agreed with `Expr.judge`.
- The grammar combined arithmetic, comparisons, Kleene logic, conditional branches, matches, Option defaults, indexed paths, counts, list replacement and folds. It included empty lists, duplicate replacement keys, structured keys, shared union fields, missing optional keys, null, None, NaN, positive infinity, negative zero, both safe bounds, NUL and lone surrogates.
- **Steps and pairs, seed 12112026.** Each of 1,800 two-arm machines ran on three draws of a state and two inputs. Each draw ran two steps in each order. All 21,600 ambient steps matched `Transition.step` on state, emissions or refusal details. Of 14,516 successes, 2,673 emitted records and 4,739 no-ops preserved identity. The 7,084 refusals included 731 refused guards and 1,369 evaluation failures. Of 5,400 draws, placements appeared in 1,071 cases for `Machine.each` and 1,080 for `Machine.lift`. A draw could include both.
- Of 5,400 order comparisons, 226 distinguished the orders. All 4,368 called commuting and all 4,344 omitted as disjoint agreed on state, emissions and which steps refused. These groups overlap. All 3,779 successful first steps called idempotent repeated successfully with the same outcome. Another 1,450 refused on the first attempt. The search compared held rows and set contents directly. All 1,800 declared obligation lists matched `owed`.
- **Loading, seed 611212.** `prepare` accepts expressions. Steps were tested through `Interpreter.step` and by stepping loaded transitions. For 420 generated transitions and eight calls each, all 3,360 steps from build-time definitions and 3,360 from received bundles matched the original step. Per route there were 932 successes (483 with emits), 1,398 unmet guards, 232 refused guards, 437 evaluation refusals and 361 unwritable targets.
- **Focused controls.** All 144 step comparisons and 18 partial-reader cases across six backend and layer configurations agreed, including tracing, observation, foreign bindings and allowlists. Four policy decisions and two checked function calls agreed. A placed guard agreed for missing, present and duplicate IDs, the last using a deliberately invalid raw array.
- Unknown operation IDs, wrong codec and foreign versions, an unrecognized fold, a copied nonkernel fold descriptor, mismatched carried reads and concrete input or supplied interfaces were refused. So were changed slots, requirements, profile and fingerprint. A trusted load missing its operator gave `MissingOperator`. Incoming JSON went through the decoder before `load`, as its contract requires.
