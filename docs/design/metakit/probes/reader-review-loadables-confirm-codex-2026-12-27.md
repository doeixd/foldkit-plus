# Loadable transitions after 2945778e1, 2026-12-27

**Keep the reader review open.** Codex compared the original transition to both loaded versions at `df488f4a3b97cc3033c43ff3bd80f8ed8aa4f6a8`. All three preserved the checked integer example. Both loaded versions committed writes that the original refused when a page table appeared inside an Unknown field.

## High — a loaded step admits a table the original refuses

Use `Language.safeIntK3`. Start with state `Schema.Struct({ n: Schema.Int })`, empty input and no supplied fields. The only write sets n to 2. Add an unused `x: Schema.Unknown` to one of input, state and supplied at a time. Start n at 1.

Make a page table with `Lowered.keyed('id', [{ id: 'x' }])`. Make a host list from the same rows with `Keyed.make` and `Arr.keyed` selecting id. For each of the three stages, give the same x to all three steps.

| x | Original step | Both loaded steps |
| --- | --- | --- |
| Page table | Unreadable at x | n becomes 2 |
| Effect Some holding a record with lines = [page table] | Unreadable at x.lines[0] | n becomes 2 |
| Record with lines = [host list, page table] | Unreadable at x.lines[1] | n becomes 2 |
| Host list alone or wrapped in the same Some | n becomes 2 | n becomes 2 |
| Effect Redacted | n becomes 2 | Unreadable at x |

The first three failures name the stage and give `an instance of KeyedTable, which no copy rebuilds`. The mixed list is my representation mismatch. It distinguishes the two lists even though they hold identical rows. Row 267 H's undeclared Option alone did not produce this failure. Some holding ordinary rows, a plain Some record, an array, a set, Date, negative zero, NUL and a lone surrogate all let the write through. These checks concern admission and the write to n, without comparing the carried x after success.

Redacted is a known page limitation. `loweredCopy.ts:239–240` explicitly refuses it and `loaded-beside-schemas.test.ts:304–323` records the input case. It accounts for three of the twelve differences in 58 comparisons. The table cases account for nine.

**Class and seams.** This is the [compiled step's divergence](reader-review-compile-confirm3-codex-2026-12-27.md) at the same copy boundary (rules 35 and 47). `wholeCheck.ts` uses `copyUnder` and `keyedList.ts` registers a copier for the host prototype. `Interpreter.load` constructs recorded admission through `keepsOf`. In `loadedStages.ts:171–242`, input and supplied call `host.taken` and state calls `host.copied`. Both reach the lowered guide, which accepts a local table via its reader (`loweredCopy.ts:238,270–272`). Agreement between build and receipt therefore misses the discrepancy.

Add the mixed pair to the shape table before repairing the shared rule for table admission under Unknown. Compare live, loaded, compiled and printed steps at all three stages. The [inventory](../../../../packages/metakit/docs/inventory.md) and [seams](../../../../packages/metakit/docs/seams.md) also identify abstract replay, the prover and SQL as readers of step checks. `abstract/replay.ts` calls `stepWith` and `sqlStatements.ts` uses the common stage order. I did not run those readers.

## Confirmation of the previous findings

I used `Transition.step` on the original definition as reference. For the build path I JSON-round-tripped the result of `Artifact.encodeLoadable`. For receipt I JSON-round-tripped its bundle and called `Artifact.decodeLoadable` with the original Schemas. Both paths used `Interpreter.load` with the core operators.

- **H1.** Require a positive non-slot integer pos in each of state, input and supplied. Reassemble each loaded version with ordinary Int instead. Both still refused negative input as Input. Re-encoding each returned BundleRefusedError with accepts refusals at input, supplied and state (`bundle.ts:350–362`). The focused test also distinguished executable hashes.
- **H2 and M1.** I replaced the decoder's state Schema after requesting the Effect and before running it. I emptied the build's owner, input, supplied and emit arrays after loading. The original checks and emitted record survived. `bundleLoadable.ts:118` captures options before the Effect runs. `interpreterLoad.ts:218–226` uses the listed checks and owners.
- **M2.** At 2,047 and 2,048 fieldless emits, both loaded steps preserved root identity, count and final tag. At 2,049 encoding and receipt both refused with ArtifactLimitError, nodes, limit 2,048 and actual 2,049.
- **L1.** A valid bundle of identical Tick emits with all entries sharing one object gave 2 and 2,048 Tick records respectively. Each run used a bundle originally encoded with that count. An initial attempt changing a two-emit bundle to 2,048 failed with BundleRefusedError and was discarded. The current wire reader uses `takeWire` through `artifactWire.ts`. This functional check establishes multiplicity only.

The checked transition adds by to n when by equals 2 and emits Done with the old n and by. Both direct stepping and machine dispatch agreed for success (4 to 6), false guard, bad starting state, bad input, bad supplied value, all three invalid (Input first), and safe-integer overflow at num.add. These give 14 comparisons, plus 42 Unknown cases and two successful emit counts.

## Execution

I used `scripts/rules-tree.mjs`'s mirror with the pinned commit tree, wrote the scratch probe before execution and ran both commands from the mirror root.

```sh
pnpm exec vitest run packages/metakit/test/interpreter-load.test.ts packages/metakit/test/soundness-loadables-review.test.ts -t "re-encoding|delayed|mutating source|emits at|loads with its operators|decoded and checked|writing null|refuses as State"
pnpm exec tsx --conditions=foldkit-plus:source packages/metakit/.confirm-load-df488.mts
```

Vitest reported two files passed, 11 tests passed and 18 skipped by the filter. The scratch command exited 0 and logged differences without asserting equality. This was functional confirmation only. No full suite, mutation run, type check or security assessment.
