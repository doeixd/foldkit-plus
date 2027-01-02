# W12 item 39 probe results

The three claims [the successor sketch](../../successor-SKETCH.md) made from a quick read of the source, each probed. Measured at `936ceca60`, Node v26.5.0, win32 x64, AMD Ryzen 7 6800U (16 logical processors, 27.8 GB), with other agents building in the same machine, so timings are noisy to about 20 percent and the shape is what to read. Nothing under any `src/` changed. Sources are in `packages/metakit/.r39/` (uncommitted): `common.ts` (the cart's state and transitions), `p1.ts`, `p1b.ts`, `p1c.ts`, `p1d.ts`, `p2.ts`, `p2-types.ts`, `prof.ts`, and the outputs `out-p1.txt`, `out-p1-100k.txt`, `out-p1c.txt`, `out-p1d.txt`, `out-p2.txt`.

## Method that matters: bundle the probe, do not run it through `tsx`

Run through `npx tsx` the same step took 28 ms at 1,000 rows, 312 ms at 10,000 and 2.7 s at 100,000, which is 6 to 7 times the figures below. `tsx` compiles with esbuild's `keepNames`, which wraps every closure in a `__name` call, and the evaluator makes closures per element (a profile under `tsx` put 23 percent of the time in `__name`). Every number below is from the probe bundled by `esbuild --bundle --platform=node --format=esm --external:effect` (no `keepNames`), run with `node`, and the profile too. Anyone who measures a step through `tsx` or a watch mode will overstate it several times over; the shipped build (`tsdown`) has no such wrapper.

Timing: each operation is called with 5 warm-up calls, then timed one call at a time, median of 21 calls (7 at 100,000 rows; 5 for the repeated 100,000 runs). The state is the cart's: `{ total: Int, lines: Array<{ id, name, price, qty: 1..99, stock }> }`, `n` lines, ids `id0`..`id{n-1}`. Transitions are the cart example's (`examples/metakit/src/cart/index.ts`): `SetQty = patch(state.lines, input.id, () => ({ qty: input.qty }))`; `Add` adds a guard that reads the row, `Arr.any(state.lines, row => row.id == input.id and row.qty < row.stock)`, and patches `qty + 1`; `Remove`, `Insert`; and `Bump` writes one scalar beside the list (the control). `Transition.step` unless the row says `observed` (`Machine.stepObserved`). The row written is the middle one unless named.

## Probe 1: what a step costs on a large keyed list (the successor's G4)

**Question.** The sketch read a keyed write as a fold over the whole list (`patchFold`) and said that if so no renderer can make one row of 100,000 cheap. Is a step linear in the list, and where does the cost go?

**Numbers** (microseconds per step; the sketch's G4 asks for 100,000 rows within 2x of 1,000):

| operation | 10 | 1,000 | 10,000 | 100,000 | 100,000 / 1,000 |
| --- | --- | --- | --- | --- | --- |
| `SetQty` mid row | 205 | 4,416 | 36,830 | 347,000 to 477,000 | about 80 to 108 |
| `SetQty` first row | 148 | 3,838 | 36,866 | 379,109 | 99 |
| `SetQty` last row | 109 | 3,684 | 38,682 | 294,309 | 80 |
| `SetQty` observed (`stepObserved`) | 111 | 3,363 | 42,219 | 254,000 to 406,000 | 75 to 121 |
| `Add` (guard `any` over the list, then patch) | 163 | 6,447 | 63,760 | 662,603 | 103 |
| `Remove` | 80 | 4,426 | 57,398 | 655,302 | 148 |
| `Insert` (a new id) | 73 | 3,419 | 41,723 | 401,146 | 117 |
| `Bump` (a scalar, list untouched) | 10 | 7 | 5 | 8 to 10 | 1 |
| plain JS: `list.map`, one row replaced | 1 | 32 | 349 | 4,727 | 149 |
| plain JS: `findIndex` + `slice` + replace | 1 | 24 | 164 | 2,698 | 112 |
| plain JS: `slice` alone | 0.2 | 1.5 | 12.7 | 320 | 213 |

**Reading.** A keyed write is linear in the list, with no early exit: the first, middle and last rows cost the same, because `patch` replaces every row whose key matches and so tests every row. The ratio of 100,000 rows to 1,000 is 75 to 150, against a gate of 2: **G4 fails by roughly 40 to 75 times.** The cost is 3.5 to 4.5 microseconds per row, about 350 to 470 ms at 100,000 rows, and about 25 frames at 60 Hz. `Add` is the worst (a second scan for the guard, half a list on average, then the patch). A write that does not touch the list is constant (`Bump`, 5 to 10 microseconds at every size), so nothing else in a step grows with the state's size: admission, the guard on a scalar, the record checks of item 41 and `pathStore`'s `storeAt` along a short spine are all flat.

**G1's other half, rows read.** With a counter on each row's fields (`p1d.ts`), one `SetQty` on 1,000 rows reads `id` 1,001 times, `qty` twice and every other field three times in all: **a keyed write reads every row's key.** `Add` reads `id` 1,502 times at 1,000 rows (a half-list scan for the guard, then the whole list). The G1 requirement "1 row read, 0 sibling evaluations" fails as built: there are N sibling key evaluations per write. (The `qty` and other reads are the one row's own, so the row's data is read once; what is not once is the key.)

**Where the cost goes.** `--cpu-prof` of 120 `SetQty` steps at 10,000 rows (bundled), inclusive time of `evaluateStep`: 99.2 percent is `evalNode` of the write's `Rows` node (the `patch` fold, `patchFold` at `src/ops/folds.ts:251`), and 93.7 percent of that is `where`, the per-element key test, evaluated by `answersBy` (`src/ops/rows.ts:102`) for every index from `indicesOf` (rows.ts:92). Inside a `where` call: the `eq.is` call 65 percent, of which the operand reads `readSegments` 21 percent (the key of the row, and `input.id`, which is read again for every row though it does not depend on the row) and `refusedForEquality` 13 percent (`src/ops/eq.ts:38`, a well-formedness screen of both operands each time); `withEach` (rows.ts:13, a spread copy of the whole environment `{ state, input, supplied }` per element) and the per-element `Map` of environments in `answersBy` are the rest of the allocation (about 6 percent of the time in the collector). So the step is a tree interpreter running the key comparison once per row. Admission (`admits`), `variantRefusal` and `storeAt` do not show.

**Is the interpretation the whole story?** No, and the plain-JS rows say so. Removing every interpretive cost (a hand-lowered `findIndex` + `slice`, what item 13's lowered step would write) is about 140 times faster than the interpreter at 100,000 rows (2.7 ms against 380 ms) and **still linear: 112 times from 1,000 to 100,000**. The array itself: `slice` of 100,000 rows is 320 microseconds, 213 times a slice of 1,000. So even with a free predicate an immutable plain array costs O(N) per write, in the copy as well as in the search. `storeAt` (`src/pathStore.ts:39`) copies the spine and `[...current]`s the list, and `patchFold` builds a new array `out` of every element when it changes one: two O(N) copies on top of the scan.

**What would make it constant** (measured as a floor in `p1c.ts`, plain code and not MetaKit's; microseconds per write):

| rows | flat array + a carried key index (lookup O(1), `slice` O(N)) | 32-way persistent vector + carried index (path copy) | Effect `HashMap.set` (keyed, unordered) |
| --- | --- | --- | --- |
| 10 | 0.31 | 0.32 (depth 1) | 3.10 |
| 1,000 | 1.66 | 1.15 (depth 2) | 2.79 |
| 10,000 | 10.86 | 0.31 (depth 3) | 0.80 |
| 100,000 | 167.37 | 0.45 (depth 4) | 0.80 |

Two things are needed together, and each alone fails G4. (1) **Find the row without a scan**: the key index (key to position) carried with the list, since an index rebuilt per step is itself O(N). The code that decides this is `wayOf`'s `patch` case (`src/transitionWay.ts`: it already recovers `key` and the key's value node from a write) and `patchFold`; a lowered step could evaluate the value once and ask the index. The interpreter's version (hoist the closed `input.id` read out of the per-row loop, skip `withEach`'s spread when the body reads only the element) removes a large constant (perhaps half, not measured) and stays linear, so it is worth doing and does not meet the gate. (2) **Replace the row without copying the list**: a persistent sequence. A flat array with a perfect index is still 100 times from 1,000 to 100,000 (167 against 1.66 microseconds, 100x); a 32-way persistent vector is 0.4x, a constant, and Effect's `HashMap` is constant for an unordered keyed collection.

**What it means for the successor's gates.**

- **G4 (flat step) fails today, and cannot pass on a plain array whatever the renderer or the lowering does.** The first gate the successor can fail from below the view layer is already failing in the step. The decision item 39(d) names is therefore real: either MetaKit says a keyed list may be held in an indexed, persistent form whose encoded form is the array, or the runtime holds the index and a lowered step uses it. The measurement says the held form must be persistent as well as indexed; a runtime that holds only a key index (a `Map` beside a plain array) still copies the array and is 100 times, not 2 times, at the gate's sizes. It is the larger change (the state value is no longer a JS array in memory), and the part to design first is what `Schema.Array` of a keyed Line decodes to and how `Path` reads and `storeAt` write it.
- **G1 (count) fails on "0 sibling evaluations"**: a keyed write evaluates the key on every row. It passes on "1 row read" for the row's data only if the index answers the lookup. Both go with the same change.
- **G10 (same on resume)** inherits G1 and G4: a resumed page steps the same code.
- The frame budget framing: at 1,000 rows today's step is 3.5 to 6.5 ms, over a third of a 16 ms frame before any view work, and the sketch's own upstream comparison point is 0.7 to 1.1 ms an update at 1,000 rows. Even at 1,000 rows the step alone loses to that figure by 3 to 6 times. G12 will show this before G4 is run in the successor.
- **Not tested:** a step through `Machine.each` and `Machine.lift` (a lifted keyed row); a list declared with `Arr.uniqueBy` (now `Arr.keyed`, item 42) (the declared key goes the same `patch` path and `patchFold` does not consult it); the state held in a decoded `Schema` class; memory.

## Probe 2: `Machine.intent` cannot take expressions

**Claim.** `Machine.intent(arm)` gives `message(input)` over plain values and `can(partial)` as a function that returns a verdict, so a view built once cannot bind either.

**Method.** `p2.ts` runs it (`npx tsx`, no timing) and `p2-types.ts` is checked with `tsc -p .r39/tsconfig.json` (the checker reports no error, and a deliberate `const bad: number = 'x'` added to a copy of the file reports TS2322, so the file is checked). Source: `src/can.ts:60-79`.

**Result.** Confirmed, with one sharper finding.

- `it.message({ id: 'id1' })` gives `{ _tag: 'Add', input: { id: 'id1' } }`. `message`'s parameter is `InputOf<Arm>`, so `it.message({ id: Num.add(1, 1) })` is a type error (`@ts-expect-error` holds); `it.can({ input: { id: <Expr> } })` is a type error likewise, because `PartialEnv` is the value's own shape (`src/expr.ts:233`).
- The message Schema is `Schema.TaggedStruct(arm.name, { input: Schema.Unknown })` (can.ts:70), so **the run-time check of a message is none**: with the type cast away, `message({ id: <Expr> })` builds a message that holds the expression node as the input, and nothing refuses it. A message built over expressions would be accepted and dispatched later as an input the step then refuses with `Why.Input`.
- `can(partial)` returns a `Verdict` (`True`, `False`, `Unknown`), computed now by `judgeNode` over the guard; `can` with no input gives `Unknown`, and nothing in the result is an expression a view can read or bind (`verdict.node` is undefined). `Machine.affordances` is the same over every tag of a machine and the same shape.
- The machine has no `state` member and no transition members: `m.state` is a type error and the transitions are under `m.transitions`; the intent has no `for`.

What is missing is what part (a) says: a value carrying the transition and its input as expressions over another environment, and the guard as an expression with the input filled in (the negated guard for a disabled control). The pieces that exist are `judgeNode` on the guard and `Expr`/`Node` substitution (item 23).

## Probe 3: no other item defines an intent value or a keyed input

**Method.** Read for `intent`, `keyed`, `.for(`, "row handle" and "key of" across `docs/design/metakit/` (the plan's map, every workstream index and W12 item, the ledger and the decisions) and `packages/metakit/src`.

**Result.** Confirmed.

- **Intent.** The word is in item 5 only ("a per-phase vocabulary of available intents", for typestate, not started) and in `Machine.intent`/`affordances` in the source. No item gives an intent as a value with reads of its own or a bindable guard. Item 23 has the substitution that part (a) needs.
- **Keyed input.** Item 30(c) built `Arr.uniqueBy` (now `Arr.keyed`, item 42), `Arr.byKey` and keyed writes that read the declared key (`7585b2d93`), so a write by key exists. Item 6 has absence semantics for "keyed focus" (not started). Neither declares a transition input as a key of a declared keyed list that hands the builder the row, and neither makes a missing row a refusal by that declaration.
- **A naming difference to fix in the sketch**: the sketch writes `Arr.keyed(Line, line => line.id)`; the built name was `Arr.uniqueBy` (now `Arr.keyed`, item 42), with the key as a field name (`src/ops/arrKeyed.ts`).
- **Item 39(d) has a second owner it does not name.** Item 24(b)'s "a keyed map" and the maintained operators are where an index kept up to date by deltas would live in a derived view; the held form of the state itself is the new design, and it touches `Schema.Array` and `Path` (item 30 and item 6), which were written for arrays.

## What to change in the plan's documents

- Item 39(d): the decision is no longer "measure first". The measurement is in: linear, 75 to 150 times from 1,000 to 100,000 rows, and a key index alone does not meet G4. The held form must be persistent and indexed.
- The sketch's "What is against the design": "the keyed write is linear in the list today" is now measured, with the per-row cost (3.5 to 4.5 microseconds), and the gate G4's threshold is not what a plain array can reach.
- A trap worth recording in `docs/agents/traps-tooling-vitest-mutate.md` or the performance traps: a timing taken through `tsx` is several times too high for the evaluator (`keepNames` wraps its per-element closures); bundle with esbuild first.
