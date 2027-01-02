# Soundness pass: kept collections and change plans (fresh, after fixes)

- **Date:** 2026-12-12
- **Commit read:** `61663558d` (working tree; other agents were editing elsewhere in the tree meanwhile)
- **Reviewer:** Claude
- **Kind:** soundness review (`docs/design/metakit/reviews.md`)
- **Area:** `@doeixd/metakit/kept` (`101e824f6`, `e6e027aa4`) and `@doeixd/metakit/change` (`06acc4c85`), against `semantics.md` §8 and rows 195, 197 to 199, 202, 205, 217 and 218
- **Probes:** `packages/metakit/.rsound-kept/` (`probe-1-join-move-add.ts`, `probe-2-ops-fuzz.ts`, `probe-3-join-fuzz.ts`, `probe-4-join-option.ts`, `probe-5-structured-key.ts`, `probe-6-observed-order.ts`, `probe-7-change-fuzz.ts`, `probe-8-change-scalar.ts`)
- **Cases:** about 990,000 (see "What held")
- **Result:** **2 Highs**

The earlier reports (`soundness-machine4-2026-12-11.md`, `review-item3-2026-12-07.md`, `soundness-footprints*`) were read only for what they had found. Their probes were not replayed. This pass used commits of several row changes at once, which the repository's law tests (`kept-laws.test.ts`, one change per step) do not draw, and an independent reference written from §8, not only `evaluate*`.

## Highs

### H1. A join's change does not give its new output when one commit moves a parent and adds another

- **Claim:** §8, clause 3: "The change an operator gives, applied to its last output, is its new output, in order."
- **Minimal counterexample** (`probe-1-join-move-add.ts`): `Kept.join(Rel)` over parents `[A, B, C]` and no children. In one commit the parents become `[C, D, A, B]`. `diffTables` gives `Moved C → 0`, `Added D at 1`. `Kept.stepJoin` holds the right output, `[C, D, A, B]`, which `evaluateJoin` agrees with. The deltas it gives are `[Added D at 1, Moved C → 0]`. Applying them to `[A, B, C]` gives `[C, A, D, B]`.
- **How often:** the generated join search (`probe-3-join-fuzz.ts`, seeds 1 to 4 and 7) met it on about 1.2% of commits: 1,400 of 106,400 cases, across single and composite keys, with and without a fold. Kept output, kept state (clause 2) and the SQL reading all held on every case. Only the change is wrong.
- **Cause:** `packages/metakit/src/keptJoin.ts:300-347`. The output's deltas are given in three groups: removals (`:302`), then the touched parents' adds and updates (`:327`), then every move (`:340-346`). An add's `at` is read from the output after the moves already happened (the first loop moves the output at once, `moveAuxKey`), but the move is given after the add. A consumer replaying the deltas therefore inserts the added row into a list where the moved row is still in its old place.
- **Recommended fix:** Give the adds and moves in one pass over the final output, against a working copy of the previous output with the removals applied, as `diffTables` does (`keptDelta.ts:185-207`): at each final rank, add the row if it is new, otherwise give a move wherever its rank in the working copy differs. Walk only the ranks from the least touched or moved rank upward if that cost matters. Add a case to `kept-laws.test.ts`'s join test that changes more than one parent in a commit; its parents now change by one `traceStep` action at a time, which never meets this.
- **Fixed in** `1b51f3ee6`: `diffTables`' walk is now `placeGiving` and `removeGiving` in `keptDelta.ts`, and `stepJoin` gives its change through them, walking only the ranks its commit's parents reach in the last or the new output. No other operator had the bug: `filter`, `map`, `sort`, `group` and `distinct` each give their change one input delta at a time. `kept-laws.test.ts` now draws commits of one to four changes for every operator, fold, pipeline and the join, holds collection pipelines to clause 3, and adds the counterexample with a hand-written commit beside it; `test/soundness-kept.mutations.ts` holds the mutations. Probes 1 and 3 (seeds 1 and 2) hold.

### H2. A join over a key held as an `Option` refuses, where every other reader reads its value

- **Claim:** §8: "`join` pairs a child with a parent where every part of the relation's key is equal, ... A key with a null part pairs with nothing, as SQL's equality does." The kept collection should agree with the reading of the same rows everywhere else in the language.
- **Minimal counterexample** (`probe-4-join-option.ts`):
  ```ts
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({ id: Schema.String, parentId: Schema.Option(Schema.String) })
  const Rel = Relation.define({ name: 'opt', parent: Parent, child: Child, foreignKey: c => c.parentId })
  Kept.evaluateJoin(Kept.join(Rel), [['p1', { id: 'p1' }]], [
    ['c1', { id: 'c1', parentId: Option.some('p1') }],
    ['c2', { id: 'c2', parentId: Option.none() }],
  ])
  // => Refused: ill-typed, "expected a scalar join key, got object"
  ```
  `Relation.define` accepts the field. A keyed list holds a `Schema.Option` field as an Effect `Option`, which is how these rows reach the join. The same rows through `Kept.distinct(Child, c => c.parentId)` give `[null, "p1"]`: the row-term readers read `Some("p1")` as `"p1"` and `None` as null. SQL reads the column as nullable. So the join should pair `c1` with `p1` and leave `c2` unpaired. Instead it refuses the whole join, and `stepJoin` keeps that refusal.
- **Cause:** `packages/metakit/src/keptJoinState.ts:16-20` and `:43-44`. `readJoinPart` reads the raw field (`readField`) and does not read it through `readable` (`src/path.ts`), as a `Path` read in `evalRowTerm` does. An `Option` falls through to `Node.illTyped` (`:57`). An `optionalKey` field left out reads as null and is right (also in probe 4).
- **Recommended fix:** In `readJoinPart`, read the field through `readable`, so that `Some(x)` is `x` and `None` is null, before the null and screen checks. Otherwise refuse an `Option` key field when the join is defined (`Kept.join`, or `Relation.define`), not on every read. Add an `Option` key part to the composite join test.
- **Fixed in** `c8b90687e`: `readJoinPart` reads each part through `readSegments` (`ops/eval.ts`), the reader a path in a row term uses, so `Kept.join` reads a key as `distinct`, `group` and `sort` read theirs. `kept-row205.test.ts` joins by a composite and a single key holding an `Option`, through `evaluateJoin`, `initJoin` and `stepJoin`, beside `distinct` over the same field. Probe 4 pairs `c1` with `p1` and leaves `c2` unpaired.

## What held

Every count is the number of comparisons. Each one compared kept output against recomputation, and, where noted, kept state against a fresh init (clause 2) and the change against the output (clause 3).

- **Operators, folds and pipelines over scalar keys** (`probe-2-ops-fuzz.ts`; seeds 1, 2 and 3 with 60 traces of 40 commits each, and seed 7 with 6 traces of 1,500 commits with moves aimed at one place, so order keys are renumbered again and again): **453,600 cases, 0 failures.**
  - Each commit carried 1 to 5 actions: insert (including a removed key coming back), remove, update, an update that leaves every value as it was, a one-field update, move, emptying the list and refilling it.
  - Rows held `null`, `-0`, `±MAX_SAFE_INTEGER`, 2.5, and rarely NaN and Infinity. Text held NUL, lone surrogates, U+FFFD, astral and private-use code points. Keys included `""`, astral and private-use text.
  - The operators were `filter` (×2), `map`, `sort` (four clause sets, with and without `limit`, `limit: 0`, `desc`, `nulls: 'first'`), `group` (bucketed, and with `count`, `sum` and `min`), and `distinct` (number, text, boolean and record projections). Each was compared with `evaluateOperator`, with a reference written from §8 (orders, ties by key code point, refusal first in source order, distinct by screened value), and for clauses 2 and 3.
  - The folds were `sum`, `sum where`, `count`, `count where`, `min`, `max where`, `any` and `every`. Each was compared with `evaluateFold` and with `Expr.eval` of the same `Arr` fold over the rows.
  - The pipelines were five, three operators deep, including a `pipeFold` after `sort` with `limit: 0`.
  - One false alarm was ruled out: `diffTables` gives no update for a field that changes from `0` to `-0` (`Equal.equals`), so a kept row can hold `0` where the fresh one holds `-0`. The language reads these as one value (`num.add`, the screens), so this is not a finding.
- **Joins** (`probe-3-join-fuzz.ts`; seeds 1 to 4, plus seed 7 with hot moves): **106,400 cases.**
  - The joins had single and composite keys, with and without `sum` and `min` folds. Parents and children changed in the same commit.
  - Key parts were null, `0`/`-0`, `1`/`"1"`/`true`, `"a"`, `""`, a lone surrogate against U+FFFD, `MAX_SAFE_INTEGER`, NaN and NUL text.
  - Kept output equalled `evaluateJoin`, and clause 2 held, on every case. Pairing equalled a SQL-equality reference on every case: every part equal, a number never text, `-0 = 0`, a null part matching nothing, NaN and NUL refusing before a null part decides, text compared after the language's screen. `Eq.is("\uD800", "�")` is `true`, so joining these two is the language's own equality.
  - Clause 3 failed only as H1.
- **Structured keys** (`probe-5-structured-key.ts`; seeds 1 to 3): **97,200 cases, 0 failures.**
  - The lists were keyed by `Key.by` as a tuple `[tenant, bin]`, a struct, and a reversed tuple `[bin, tenant]`. Bins were `0`, `-0`, `±1`, `2`, `9`, `10` and `±MAX_SAFE_INTEGER`. Tenants were `""`, `"a"`, `"ab"`, `"Z"`, astral, private use and U+FFFD.
  - Commits of 1 to 4 actions changed the lists, including clearing them.
  - `sort` with `key` (ties part by part, never by encoded text: `[x, 10]` after `[x, 9]`, and `-MAX` first), `sort` desc with `limit`, `filter`, `distinct` of each part, and `group` with `count` each equalled `evaluateOperator`, a reference written from `Key.order`'s documented order, and clause 2.
- **Change plans over folds** (`probe-7-change-fuzz.ts`; seeds 1 to 4): **177,871 steps where a plan claimed a value, 0 failures.** By action: Keep Footprints 118,091, Update Rows 53,760, Keep Permutation 3,882, KeepWhile 336.
  - Values were every fold `Kept.fromExpr` keeps, over `$.lines` or `$.cart.items` (a list in a struct), through 0 to 3 `keep`s.
  - Row terms read the row; `state.k`; another list (`Arr.count($.other)`, `Arr.sum($.other, …)`); their own list through a fold (`Arr.min($.lines, …)`, `Arr.count($.lines)`); a nullable field; or `big * big` past the safe range, which refuses.
  - Transitions were one or two writes chosen from 45. Each list had patch (also to an equal value), key rename, a nullable write, patchWhere, removeWhere, remove, append, insert, move to a drawn index and to 0 (including past the end), `set(list, keep(list, …))` and `set(list, keep(list, true))`. There were also scalar and parent-struct writes.
  - Each plan was followed by `Change.next` with the keeper the doc names (`Kept.fromExpr` + `Kept.deltasFromObserved`) and compared with `Expr.eval` after the step, refusal reason and place included.
  - Every fold whose row terms read what the step writes outside the row was given `Evaluate`: the `06acc4c85` fix held.
- **Change plans over scalar terms** (`probe-8-change-scalar.ts`; seeds 1 and 2): **154,682 steps, 0 failures.** By action: Keep Footprints 116,471, Update Term 15,170, Keep Linear 11,220, Keep Parts 4,968, KeepWhile 4,022, Update Rows 4,684, Keep Rows 134.
  - The menu had 12 write groups under 5 guards: a transfer between keyed rows held apart, `x - d + d`, negation, `huge ± d` at `±MAX_SAFE_INTEGER`, nullable writes, a boolean flip and `k := k`.
  - The values were 23: sums and differences, a scaled sum, thresholds, parity, an `Option` field read with `getOrElse`, nullable arithmetic, `k * k`, `k - k`, and a fold beside a scalar.
  - The never-admitted guard admitted no step.
- **Probe 6** (`probe-6-observed-order.ts`) looked for a step whose single commit both appends and removes in the list, so that `deltasFromObserved`'s fast path would place the appended row before rows that are removed later. `Transition.make` refuses two writes to one list ("duplicate write target"). A whole-list write is observed as a `path` write and takes `diffTables`. So no transition reaches that order, and there is no finding.
- **Stored decider proofs:** read only, not run against Z3 (`prove/change.ts`, `prove/evidence.ts`, `proofKey.ts`). The key covers the claim `If(given, is(before, after), true)` by its hash, the Schemas of `state`, `input` and `supplied`, the solver's name, encoding and version, the prover's version and `EVALUATION_VERSION`. Only a `True` is kept. No question was found whose proof is read back under a key that a different claim also produces. A foreign operation on either side is not lowered, so it is never `True` and never stored.

## Not covered

- `Keep Decided` and `NeverAdmitted` from a live decider (no Z3 run in this pass). `item3-soundness.test.ts` covers both.
- `Kept.reduce` and `fallback`.
- `markUnknown` and resumable pipelines.
