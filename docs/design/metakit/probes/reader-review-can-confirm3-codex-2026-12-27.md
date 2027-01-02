# An Opaque guard can disable a step that succeeds

**Keep the review open. One High.** Codex, 2026-12-27, `2acc5f3cc4122edba17ecef30b0a63ec568d4f37`. I checked the [second confirmation](./reader-review-can-confirm2-codex-2026-12-21.md) after `29d60cc95` for [item 80 (c)](../workstreams/W12/item-80.md). The old examples passed or reached an explicit refusal. A new case disagreed in both directions on plain data.

## High — The same list looks frozen only inside the step

I ran this body in a temporary Vitest file under `packages/metakit/test`.

```ts
import { Expr, Transition } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import * as Machine from '@doeixd/metakit/machine'
import { Schema } from 'effect'
import { it } from 'vitest'

it('minimal reproduction', () => {
  const State = Schema.Struct({ n: Schema.Array(Schema.Int) })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: ({ state }) =>
      Expr.opaque({ name: 'frozen', reads: [state.n] }, env => Object.isFrozen(env.state.n)),
    apply: () => [],
  })
  const M = Machine.make({ state: State, transitions: { T } })
  const state = { n: [1] }
  const env = { state, input: {}, supplied: {} }
  console.log(covers(State)(state), Transition.can(T, env), Machine.intent(M.transitions.T).can(env),
    Machine.affordances(M, state), Transition.step(T, state, {}))
})
```

`covers` returned true. Both verdicts were `False` with no witness. Only `disabled` contained `T`. The step succeeded with unchanged state and no emissions. The predicate reads exactly the declared list, makes no changes and depends on no external state.

I also ran each predicate with the caller's list and enclosing record frozen. The answers stayed the same. In this table, both verdicts and the affordance agreed with `Expr.evalResult` in every row.

| Predicate on the declared list | Both verdicts | Affordance | Step |
| --- | --- | --- | --- |
| `Object.isFrozen` | False | disabled | success |
| `Object.isExtensible` | True | available | Guard |
| Index 0 is configurable | True | available | Guard |
| Length is writable | True | available | Guard |

For the first row, `Expr.judge` also answered `False`, evaluation after `Expr.residualize` gave false and `Transition.refusal` said refused. Checking only against expression evaluation would miss the disagreement. The [inventory](../../../../packages/metakit/docs/inventory.md) requires comparison with the step at its guard.

### Where the answers separate

This is one class under rules 35 and 47. Readers give caller code observably different representations of the same value. The [semantics](../../../../packages/metakit/docs/semantics.md) say plain data handed to a function is frozen. The [seam](../../../../packages/metakit/docs/seams.md) for handing values to functions includes a deciding reader's view.

- `src/can.ts` sends all three questions through `canWith` and `judgeNode`. The judge and residualizer call `runOpaque` in view mode (`ops/judge.ts:362`, `ops/residualize.ts:468`). Expression evaluation selects that mode too (`exprRead.ts:51`). Admission and explanation share the judge (`guardExplain.ts`).
- The view in `callerView.ts` uses an extensible proxy target. It reports configurable own fields and the fresh array's writable length. Blocking writes leaves those observations intact. `handedOver.ts:141–171` passes a view through.
- `transitionRun.ts:59` uses `evaluateWith`. The held branch in `ops/eval.ts:124–142` runs the wrapped function on held data. `node.ts:37–45` wraps it with `handed`, which freezes ordinary copies.

The same split appeared with a record's frozen status and its field's configurability. Those exploratory predicates observed the parent of the named field. The list above isolates the issue with an exact declared read.

The remaining work is to give opaque code one observable representation wherever a reader decides. Preserve lazy access to unknown fields and one traversal across arms. Add the list and record cases to the guard agreement tests with both predicate polarities. Recheck evaluation, residualization and diagnostics against the step. Changing the classification in `can.ts` alone would leave the other answers wrong.

## What became of the earlier cases

- **Class instance and admission.** A class with own `n = 1` and a proxy reporting 2 on property access gave false for `n === 2` in evaluation and both verdicts. The arm was disabled. The step refused as unreadable outside `covers`. The existing tests also checked one descriptor read each for class input and supplied values.
- **Enumeration.** Throwing enumeration with a catch returning true yielded an unsupported path refusal, two negative verdicts and a disabled arm. A hidden own field stayed out of enumeration. Neither fixture passed `covers`. After a caught attempt to prevent extensions, the own field remained visible and the step passed.
- **Rewrite and callback results.** A copy of the trusted policy with a three-field rewrite and an incomplete `WrongOperation` diagnostic gave two `Unknown` verdicts naming `options.rewritePolicy` and a pending arm. No callback ran. `optionReads.ts` requires authentic policies and tables, so this case no longer reaches reconstruction of a callback result. The focused tests covered genuine policies, copied tables and a throwing result enumeration.
- **[Row 267 H](../decisions/267.md).** Under `Schema.Unknown`, an undeclared `Option.some(4)` beside an extra key and a list containing that Option both passed `Schema.is` and failed `covers`. Testing the stored Some in opaque code gave true, available and step success for both. The guard and readiness suites now draw partial keyed lists under an Option in dedicated loops using `support/partialKeyedCases.ts`.
- **Controls.** A null-prototype state, negative zero and a lone surrogate under Unknown all passed `covers`. Predicates checking those properties gave true, available and step success.

## Checks

I wrote the probes before execution. Each run used `mirror({ root: process.cwd(), env: process.env, tree: head })` from `scripts/rules-tree.mjs` with the commit above. I ran these commands at the mirror root, then released its lock.

```text
pnpm exec vitest run packages/metakit/test/soundness-opaque-view.test.ts packages/metakit/test/soundness-can-review.test.ts packages/metakit/test/guard-conformance.test.ts packages/metakit/test/readiness-conformance.test.ts
pnpm exec vitest run --silent=false packages/metakit/test/can-options.test.ts packages/metakit/test/handed-over.test.ts
pnpm exec vitest run --silent=false packages/metakit/test/can-confirm3-1227.test.ts
```

The first two commands passed 53 tests across four files and 28 across two. The last ran two temporary logging probes. Their printed results above determine the finding. This review covers functional outputs only.
