# Soundness pass: the machine core, fourth (fresh, after fixes)

- **Date:** 2026-12-11
- **Commit read:** `83068e591` (working tree; two other agents were editing `src/compile*`, `src/passes/`, `src/ops/folds.ts`, `src/nodeTree.ts`, `src/machineEachFold.ts`, `src/prove/lowerRows.ts` meanwhile. Probe 7 waited until `compileLower.ts` imported again. Neither High is in those files.)
- **Reviewer:** Claude
- **Kind:** soundness review (`docs/design/metakit/reviews.md`)
- **Probes:** `packages/metakit/.rsound-machine4/` (`probe-1-rows-self-read.ts`, `probe-2-rows-minmax.ts`, `probe-3-paths-fuzz.ts`, `probe-4-change-fuzz.ts`, `probe-5-refusal-order.ts`, `probe-6-messages.ts`, `probe-7-choose-states.ts`, `probe-8-one-writer.ts`, `helpers.ts`)
- **Cases:** about 72,800 (see "What held")
- **Result:** **2 Highs**, 1 Medium

The earlier passes' probes were not replayed. This pass attacked the change-plans rework (row 199, `Change.next`) hardest, because no earlier machine pass covered it.

## Highs

### H1. `Update` by rows is planned for a fold whose body or `keep` predicate reads the list it folds, and `Change.next` then gives a stale value

- **Claim:** `Change.next(plan, …)` after a step gives what evaluating the value again after the step gives.
- **Minimal counterexample** (`probe-1-rows-self-read.ts`):
  ```ts
  const Item = Schema.Struct({ id: Schema.String, qty: between(0, 20) })
  const Items = Arr.keyed(Item, r => r.id)
  const State = Schema.Struct({ items: Items })
  const $ = Path.from(State)
  const value = Arr.count(Arr.keep($.items, r => Ord.gt(r.qty, Arr.min($.items, s => s.qty))))
  const bump = Transition.make({ state: State, input: Schema.Struct({ id: Schema.String }),
    apply: ({ state, input }) => [Transition.patch(state.items, input.id, r => ({ qty: Num.add(r.qty, 1) }))] })
  // before: items = [{a,1},{b,5}], input { id: 'a' }
  ```
  `Change.plan(bump, value, { facts })` is `Update(Rows)`. Following it with the keeper from `Kept.fromExpr(value)` and `Kept.deltasFromObserved` gives `2`. Evaluating again gives `1`: the minimum moved from 1 to 2, so row `b` and row `a` are measured against a new bar, but only row `a` changed. Insert and remove fail too. With `Arr.max($.items, r => Num.add(r.qty, Arr.count($.items)))` and `Transition.remove(state.items, 'a')`, following the plan gives 7 and evaluating again gives 6. There were 12 mismatches over 45 steps.
- **Cause:** `packages/metakit/src/changePlan.ts:482-497`. The delta branch takes `keptSource(derived)` (`changeRules.ts:169`) and checks only that every write which reaches the value is `rowWise` (`changeRules.ts:147`). It never checks that the fold's row body, its `where`, or the predicates of the `keep`s it unwinds read nothing of the list except through the binder. `Kept.fromExpr` (`keptMake.ts:346`) captures those terms as row terms. The keeper re-evaluates a row term only for the rows a delta names, so a term over the whole list goes stale.
- **Recommended fix:** In `keptSource` (or at the delta branch), refuse `Update(Rows)` when any captured term (the fold's `value` and `where`, and each unwound `keep`'s `where`) reads state that the step's writes reach: `!disjoint(writes, readsOf(term without its binder))`. A read of the folded list inside the body is the case found here. A read of any other written path is already excluded only because the planner requires every reaching write to be row-wise. Give the plan `Evaluate`.

### H2. `Update` by rows over `min`/`max`, followed by the keeper the doc names, gives an `Option` where evaluating gives a number or null

- **Claim:** as for H1. `Change.Next.rows` says that the value is "moved by the step's row changes of the list (a keeper from `Kept.fromExpr`)".
- **Minimal counterexample** (`probe-2-rows-minmax.ts`): `Arr.max($.items, r => r.qty)` under `Transition.remove(state.items, input.id)`, with items `[{a,qty 3},{b,qty 1}]` and input `{ id: 'a' }`. The plan is `Update(Rows)`. Following it gives `Option.some(1)`, and evaluating again gives `1`. On a list that empties, or where every body is null (`Arr.max($.items, r => r.n)`, removing `b`), following gives `Option.none()` and evaluating gives `null`. `Arr.min`, and `Arr.min(Arr.keep(…))`, behave the same way. All 18 min/max steps disagree.
- **Cause:** `keptFolds.ts:85-92` wraps the `Min` and `Max` outcomes in `Option.fromNullOr`, while `Expr.eval` of `rows.min`/`rows.max` gives `number | null`. `keptSource` (`changeRules.ts:190-196`) admits `min` and `max`, and `Change.next` (`change.ts:221-222`) returns whatever `rows` returns. The repository's own soundness test (`test/item3-soundness.test.ts`) generates no min/max value, so it never meets this.
- **Recommended fix:** Make the keeper give the value in the evaluator's form for a value `Kept.fromExpr` built from an `Expr` (unwrap with `Option.getOrNull` at `keptFolds.ts:87,91`, or in `fromExpr`'s fold pipeline). Otherwise drop `min`/`max` from `keptSource` until it does. Then add min/max values to `item3-soundness.test.ts`.

## Medium

- **The same child machine placed twice at one part is accepted.** `Machine.compose({ state: P, children: { A: Machine.lift($.h.c, child), B: Machine.lift($.h.c, child) } })` builds, so `AInc` and `BInc` both write `h.c`. `oneWriter` (`machineMake.ts:513-531`) removes duplicate placements with `samePlacement` (`machineMake.ts:182`), which compares the machine object, the path, the state and `each`. Two names placing the same machine at the same path are therefore one placement. Only that machine's transitions write the part, so its invariants hold. It is still two writers by name, which the "one part has one writer" error otherwise refuses (placing a different machine object at an overlapping path is refused). Recommended: also key a placement by the child's name, or refuse a second name for an equal placement.

## What held

- **Stepping paths** (`probe-3-paths-fuzz.ts`, seeds 20261211 and 77): 6,720 generated cases. The shapes were a struct-keyed list (`Key.by` over `[t, n]`), an untagged union with a shared field and a `Sets.of` field, Sets inside keyed rows, `Option` and `optionalKey` fields, `NaN`/`-0`/`MAX_SAFE_INTEGER` values, duplicate-key writes, `setAt` out of range, `patchWhere`/`removeWhere`/`move`, and guards that refuse or are null. Each case compared `Transition.step` with `Machine.dispatch`, `dispatchClient`, `update`, `stepObserved`, `intent`'s message, `lift` + `compose`, `attach`, `each`, each-inside-each, and a child of `Machine.states`. The comparison covered state, refusal tag, place and reason, and emitted records. There were 0 disagreements. `Machine.each` refused at build time 33 transitions that write under the untagged union, as documented.
- **Compile:** 1,320 of those cases lowered (`Compile.transition` and `Compile.machine`, in-process and from `Compile.source`), with 0 disagreements. Declared-set inputs and `arr.has` guards are unlowerable, as documented.
- **Observed replay:** 2,927 successful steps. `Machine.applyObserved` with live writes, then after JSON and the `ObservedWrite` decode, and `lowered/observed` after JSON, each rebuilt the stepped state, with 0 disagreements.
- **Change plans on new shapes** (`probe-4-change-fuzz.ts`): 60 transitions × 21 values (null, `Option` and `optionalKey` integers, `keep`-filtered folds, `any`/`every`/`count where`/nullable sums, thresholds over nullable sides, bodies reading `state.lim`). The writes were insert, `setAt`, `patchWhere`, `removeWhere`, a conditional `keep` of the list, and `move`. That gave 49,742 steps where a plan claimed something: `Keep` by footprints 38,375, `Update` by rows 10,729, `KeepWhile` 255, `Keep` by permutation 383. There were 0 disagreements once min/max were read through H2's unwrapping. No `Update` by term or `Keep` by linear form arose on these nullable shapes (`integral` refuses them), and those two are covered by `item3-soundness.test.ts`.
- **Refusal order** (`probe-5-refusal-order.ts`): the order documented in `semantics.md` §6 is Input, Supplied, Guard/GuardRefused, Evaluation (write values in order, then emits, and the fields of an emit whose `when` refused are not evaluated), then Unwritable. 12 cases tested it, including Unwritable together with a refusing emit, two refusing writes in both orders, and a guard that is not a boolean. Each ran through step, dispatch, dispatchClient, stepObserved, lift, each, states, `Compile.transition` and `Compile.source`: 108 outcomes, all in the documented order.
- **Named states and `choose`** (`probe-7-choose-states.ts`): 8 machines (with and without an outer `when`, `otherwise`, and a refusing alternative), 4 start states, and 81 inputs (`true`/`false`/`null` × 3, and `x ∈ {1, -1, NaN}`). That gave 16,096 comparisons against a reference (the first alternative that is exactly true; null falls through; a wrong state is refused) and across dispatch, dispatchClient, step, stepObserved + `applyObserved`, `Compile.machine` in-process and from source, and `each` over a lifted holder. There were 0 disagreements.
- **`Machine.messages`** (`probe-6-messages.ts`): answer and internal arms stay off the wire through `lift` + `compose`, through `each` over `compose(lift)`, and through nesting in `Machine.states`. `dispatchClient` refuses `RCSettled`/`RCTick` (`UnknownMessage`). A top-level `supplied` is refused when it is `undefined`, `null` or `{}`. `_tag` values `constructor` and `__proto__` are refused.
- **`Transition.refusal`:** for guards that branch on state (an `If` on `state.secret` choosing which input field to test, and `and`/`or` over `state.flag`), the report was identical for every state value and named no state place.
- **One writer** (`probe-8-one-writer.ts`): 22 cases, with 21 verdicts right. Writes inside or over the child, ancestor writes rebuilding the child from input, from another part or from a conditional, `replace`, and parent patch, `setAt` and append of non-start rows over `each` were all refused. A reset to start, an ancestor write copying the child, a literal of start, a sibling write, and remove and move over `each` were all accepted. The one wrong verdict is the Medium above.

## Fixed

- H1 in `06acc4c85`: `keptSource` returns the row terms the keeper asks of one row at a time (the fold's `where` and `value`, and each unwound `keep`'s `where`), and the planner gives `Evaluate` (`Reaches`, naming a fold that asks each row about what the step writes outside the row) where the footprint of any of them meets the step's writes. A term's footprint leaves out its own binder's reads, so what is left is what it reads outside the row. `item3-soundness.test.ts` draws folds that read their own list.
- H2 in `06acc4c85`: the min and max specs take `nullable`, which `Kept.fromExpr` sets, so the keeper gives a number or null as evaluation does; `Kept.min` and `Kept.max` keep their `Option`. `item3-soundness.test.ts` draws `min` and `max` values and no longer reads an `Option` as its value, which had hidden this, and `kept-collections.test.ts` no longer unwraps one.
- Medium in `356d4637a`: `Machine.compose` refuses a placement equal to one another child name already made, naming both children and the part.
