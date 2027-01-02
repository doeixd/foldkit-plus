# Soundness review: footprints, seventh (fresh, after fixes) (`packages/metakit`)

- **Date:** 2026-12-06
- **Commit reviewed:** `56b795e90` (after the sixth pass's fixes, the third design review's H1/H4 fix `56a988e92`, SQL round 5 `5cdae86d5` and kept collections `3706efd9e`)
- **Reviewer:** Claude Sonnet 5.5 (the brief was written for Gemini 4 Neon; no source or test file was changed)
- **Probes:** `packages/metakit/.rsound-footprints7/` (`common.ts`, `perturb.ts`, `generic.ts`, `probe-01` to `probe-10`, `run-all.sh`, `results.txt`). The directory also holds files by another reviewer (`probe-01-targeted.ts`, `probe-02-deep-targeted.ts`, `probe-03-fuzz-...`); they are not counted here.
- **The one question:** is there an input on which a claim the code makes is false?
- **Verdict:** **1 High in footprints' own claims** (`Graph.disjoint`: the root convention of a place is not checked, and the design note prescribes the call that gets it wrong). **0 Highs in neighbouring code** (replay, `Compile`, `Pairs`, `Machine.each`, `Machine.states`). No algorithmic counterexample in about 4.58 million generated checks of the final sweep, once the two sides use one root.

---

## Highs in footprints' own claims

### H1: `Graph.disjoint(Transition.footprint(t).writes, Graph.readsOf(P))` answers `true` for a write that changes `P`, when `P` is an expression over the state

- **Claim:** `Graph.disjoint(writes, reads)` true implies stepping the write never changes the value of any term with those reads (`packages/metakit/src/footprint.ts:363`, "Whether the footprints prove that no write overlaps a read"). The change-plan notes say what to call: item 2 (`docs/design/metakit/workstreams/W12/item-02.md:68`) says step 1 of the decider "is `Graph.disjoint(Transition.footprint(t).writes, Graph.readsOf(P))`", and item 21 says `P` is "an expression over the state".
- **Minimal counterexample** (`.rsound-footprints7/probe-10-root-prefix.ts`):
  - `S = Schema.Struct({ n: Schema.Int, m: Schema.Int })`, `p = Path.from(S)`.
  - `T`: `Transition.set(state.n, Num.add(state.n, 1))`. `P = Num.add(p.n, 0)`.
  - `Transition.footprint(T).writes` is `{ must: [['state','n']], may: [] }`; `Graph.readsOf(P)` reads `['n']`.
  - `Graph.disjoint(Transition.footprint(T).writes, Graph.readsOf(P))` returns **`true`**. `P` is `1` before the step on `{ n: 1, m: 0 }` and `2` after.
  - `Graph.disjoint(Graph.ofState(Transition.footprint(T)).writes, Graph.readsOf(P))` returns `false` (right).
- **Cause:** a `Place` carries no root. `meet` (`footprint.ts:343`) compares segment by segment, so `['state','n']` and `['n']` differ at index 0 and are called apart. `Writes` and `Reads` are the same types whether rooted at `state` (as `Transition.footprint` returns them) or at the environment of `P` (as `Graph.readsOf(P)` returns them). Two conventions are already in the repository: `footprint.test.ts` and `machine-core-review.test.ts` read terms built with `Expr.in({ state: State }, ...)` against raw writes, and `footprint-agreement.test.ts` and `Graph.analyze` strip with `ofState` first. The note above prescribes the raw form for a `P` over the state, which is wrong. The same mix-up makes `Graph.writesOverlapReads(Graph.writePaths(rawWrites), Expr.reads(P))` and `Graph.access` answer `false` and `Untouched`.
- **Why it is a High for the gate:** the failure is a wrong *disjoint*, which a change plan reads as *preserved* and so leaves a stale value on screen, and it is the call item 3 will be written from. Nothing in the types, at run time or in a test refuses it.
- **Recommended fix:** make the root part of the value. Either brand the result of `ofState` (`StateWrites`) and have `disjoint` take `(footprint: Footprint, reads: Reads, root: 'state' | 'env')`, or give `disjoint` a typed `Footprint` plus the root of `reads` and strip internally, so a caller cannot pass a mixed pair. Until then correct item 2 line 68 to `Graph.disjoint(Graph.ofState(Transition.footprint(t)).writes, Graph.readsOf(P))` for a `P` over the state, and add a test that a rooted/unrooted mix does not return `true`. Size: one function, its three callers in tests and the two notes.

## Highs in neighbouring code (replay, `Compile`, `Pairs`, `Machine.each`)

None found.

---

## What held, and over how many cases

All counts are from the final sweep in `.rsound-footprints7/results.txt` (seeded, reproducible by seed) unless marked earlier. Every probe uses one root convention (`ofState` writes against reads of the state). The harness was shown able to fail: with `SABOTAGE=1` (every read deeper than two segments removed) probe 02 reports 102 failures on one seed.

1. **`Graph.readsOf` and `Expr.reads` cover what evaluation reads** (probe 01). Each expression, built from a grammar the earlier passes did not use, was evaluated on a schema-valid state and on a perturbation of it: a top-level field swapped for a donor's, a row's non-key field changed, a row removed, a row inserted, rows reordered, a nested keyed row changed, a record entry added, removed or changed, a grid cell or row changed, an `Option` field changed, a union variant swapped. Whenever the value or its refusal changed, both `Graph.readsOf` and `Expr.reads` had to meet the changed place. **1,696,600 perturbation checks** in the final sweep (7 seeds, 63,511 changed values) plus 357,350 in earlier runs: **0 failures**. The grammar: `keep` (a pin, a negated pin, a state-read pin, `and`/`if` pins), `Arr.with` (literal index), `arr.move`, conditionals and `match` choosing between lists, `Opt.getOrElse` over a list, nested folds, cross-list correlation (an inner fold's test reading the outer row), `find`, `byKey`, `any`, `every`, `count`, `sum`, `min`, `max`, `reduce`, `Rec.get`, `Sets.has`, whole-row `Eq.is`, record index signatures, nested unkeyed arrays, `Option`-wrapped structs and lists, and a union.
2. **`Transition.footprint` read coverage** (probes 02 and 03). For 74 transitions (every write kind: `set`, `add`, `combine`, `patch` by input, literal and state pin, `patchWhere` with cross-list and nested reads, `removeWhere`, `remove`, `insert`, `append`, `move`, `setAt`, whole-list `set` from a filter or `with`, `replace`, `include`, declared opaque, `lift`, `Machine.each` over a path, over an `Option` list, nested `each` inside `each`; guards, emits with `when`; writes under a record, an `Option` and a union), a step was run and then re-run on a state perturbed at a place no read meets, and the outcome (success or refusal text), the emitted records and the post state off the perturbed place had to be equal. **713,156 checks** over 17,760 steps (probe 02, 6 seeds, half with no declared sets). Over 27 arms of two `Machine.states` machines (a child `Machine.each` placement and a nested machine): **41,164 checks** over 8,100 steps (probe 03). Input places: **7,045 input perturbations** (a field no read covers never changed an outcome). Supplied places: **3,200 steps**; every supplied field is read by the supplied check, so no uncovered field exists (probe 05). **0 failures.**
3. **Write coverage.** On every successful step the changed places (a tree diff of the state before and after) had to meet a `must` or `may` write: **14,012 checks**. `Machine.stepObserved`'s writes (the path, and for a keyed field the row and field) had to meet the footprint's writes, and `Machine.applyObserved(before, writes, { schema })` had to rebuild the post state: **10,773 steps**. **0 failures.**
4. **`Graph.disjoint` directly** (probe 06). Each of 74 transitions against each of 400 generated expressions on 20 states, comparing the expression's value (refusals included) before and after the step whenever `disjoint` said `true`: **1,747,600 pairs, 1,301,221 of them answered `true`, 0 changed values.**
5. **Key literals** (probes 07 and 08). Lone surrogates (`'\uD800'` and `'\uD801'` name one key, and `Eq.is` agrees, so they are not called apart), `Int` against `"1"`, `1` against `1.0`, `-0` against `0`, `null`, a text key against a number, a boolean key, an `Option` key as `null`, as `"a"` and as `{ _tag: 'Some' }`, and the largest safe integer: **12 key shapes plus the surrogate pair, 0 wrongly apart** (a NUL in a key is refused at construction).
6. **`Pairs.commutes`** (probe 04). Of 71 transitions, every ordered pair: 12,244 pairs answered `True`, run in both orders on random states and inputs, comparing the final state, the set of emitted records and which of the two steps were refused: **342,832 runs, 0 differences.**
7. **`Compile.transition` against `Transition.step`** (probe 09). 42 of 74 transitions lower (the rest refuse with a clear `Unlowerable`, for example `arr.count`, `arr.move`, `arr.with`, declared sets and `Machine.each` patches with held fields). For the 42: the state, the emitted records, the refusal tag and reason, and the list of written targets agreed on **6,720 steps**, and every compiled write met the footprint: **0 failures.**

Counts of the final sweep: about **4,583,000 checks** (probe 01: 1,696,600; probes 02 and 03 reads: 754,320; probe 06: 1,747,600; probe 04: 342,832; write coverage and replay: 24,785; inputs: 7,045; compile: 6,720; supplied: 3,200).

## Not covered

- `Related` folds (rows attached with `withRows`): the attached rows live outside the state, so no state write can name them; only the read place (`<place>/<relation>`) was read, not run.
- Kept collections (`3706efd9e`): they do not touch `footprint.ts` or `footprintWalk.ts`; not attacked.
- A custom operation's claimed laws and `Expr.opaque` reads that understate what the term reads: the declared reads are a trusted bound by design.
