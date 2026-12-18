# How to test a proof against a real execution

A transition can pass verification because its guard appears impossible. Start with a valid state where the guard holds and run the step. If the checker rules that state out, even a proof of `false` can succeed.

**Planned, 2026-12-16.** This is the proof work in [W12 item 67](./item-67.md), phases 0 and 4. It extends the [existing operator checks](../../../../../packages/metakit/src/conformanceLowerings.ts) to composed expressions and steps. [Row 271](../../decisions/271.md) was decided on 2026-12-18 and amended after its design review the same day: the model is an upper bound on the reference's outcomes, built by lowerers that read only their operands' terms. A third case joins the two below: a fact that contradicts the Schema, under which a `True` must be marked vacuous (`#857`). The tests use existing APIs.

## Start with the two ways to get a false proof

Use the [shared composition table](./item-69.md) and one reproducible seed per failing case. Keep the schema, expression, original input, assumptions and outcome together. Validate the input and assumptions independently of the solver. Use the reference evaluator and step to establish what actually happens. A refusal means evaluation failed. A successful evaluation can return null. An undecided proof (`Unknown`) makes no claim about either outcome.

1. **Try a conclusion the execution contradicts.** A goal that evaluates to false, null or a refusal cannot be proved true on that input. For a preservation claim, include a guard that holds and a write rejected by the state schema. Distinguish that violation from a guard that fails.
2. **Try to exclude a real case.** Use a predicate that evaluates to true as a premise and ask whether it implies false. Include the same predicate as a transition guard. A proof of impossibility fails the test. Pair it with a genuinely contradictory premise to check that unreachable cases still work.

In [#842](https://github.com/doeixd/foldkit-plus/issues/842), start with a list containing 1 and a nonnegative counter at zero. The guard asks whether `Sets.include` returns a present list after inserting 2⁵³. It does. The write of −1 then violates the counter’s bound. Reject any proof that the guard implies false or that this transition preserves the schema. Repeat with 1 in place of 2⁵³.

Run the abstract checker, the solver directly and the public proof pipeline separately. A correct early answer can hide a broken later tier. Replay each reported counterexample under the exact assumptions of that run. A witness outside those assumptions cannot refute the claim.

## Which cases must the generator reach?

Each row names a family to vary and one change that must make its test fail. Keep the reported input as a regression case alongside its generated neighbours.

| Cases | Vary together | Mutation to catch |
|---|---|---|
| [#820](https://github.com/doeixd/foldkit-plus/issues/820), [#821](https://github.com/doeixd/foldkit-plus/issues/821) | Generated names, nested paths, NUL in field names | Use the display name as a solver ID |
| [#824](https://github.com/doeixd/foldkit-plus/issues/824) | Empty, short and full arrays with impossible or narrow element bounds | Constrain an unused position |
| [#822](https://github.com/doeixd/foldkit-plus/issues/822), [#825](https://github.com/doeixd/foldkit-plus/issues/825) | Duplicates, null updates, order, text and integer sets across branches | Compare all lists by membership |
| [#823](https://github.com/doeixd/foldkit-plus/issues/823), [#834](https://github.com/doeixd/foldkit-plus/issues/834), [#835](https://github.com/doeixd/foldkit-plus/issues/835), [#842](https://github.com/doeixd/foldkit-plus/issues/842) | NaN, infinities and finite integers around 2⁵³ in literals, lists and optional unions | Drop a refusal or invent one |
| [#826](https://github.com/doeixd/foldkit-plus/issues/826) | Different tags with identical normalized text, in either order | Select the first colliding arm |
| [#836](https://github.com/doeixd/foldkit-plus/issues/836), [#840](https://github.com/doeixd/foldkit-plus/issues/840) | Set writes through tuple positions and array-or-set sources | Substitute the raw input for the stored result |
| [#838](https://github.com/doeixd/foldkit-plus/issues/838), [#841](https://github.com/doeixd/foldkit-plus/issues/841) | Null conditions, filtered options and parents with a plain variant | Check only the two boolean arms or exclude the plain parent |
| [#839](https://github.com/doeixd/foldkit-plus/issues/839) | Recursive schemas with finite values and shallow or constant goals | Descend again through an active schema edge |

Use the reference outcome to choose the assertion. Definition and termination cases have their own controls. Reject ambiguous tags at definition time and check both arms of a distinguishable pair. For recursion, check a constant and a shallow field on a finite value. Stop expanding at a repeated schema edge. Deeper unresolved reads may yield `Unknown`.

## When can the work close?

- **Phase 0.** Reproduce each failure on the affected revision. For every applicable family and tier, run at least one input that the schema admits and the reference shows contradicts the goal. This counts the input even when the tier returns `Unknown`. Separately require a nearby valid claim that the tier proves. Guard cases also need at least one satisfied premise. Record refusals, unsupported inputs and undecided answers separately. Apply [row 80](../../decisions/080.md) to limit undecided answers.
- **Phase 4.** Check the shared facts at each use, including post-write reads. Exercise the public pipeline with identical assumptions and with an extra fact that excludes the earlier witness. The added fact must prevent reuse of that witness. A different counterexample or an undecided result can still be correct.
- **Review.** Show that each listed mutation fails its check. Record seeds, counts, limits and the reviewed commit. Run separate reader reviews of the checker and solver, then a fresh cross-reader review against evaluation. Keep a failing family open even if another tier masks it.

For the other findings, [item 67](./item-67.md) covers prepared and incremental reads, [item 68](./item-68.md) covers identity, and [item 69](./item-69.md) covers tuple types and calendar intervals.
