# W12 item 2 reader review, 2026-12-23 (Codex)

Scope: `Transition.footprint` and `Graph.disjoint` as recorded in [item 2](../workstreams/W12/item-02.md), including the keyed region refinement. Reviewed the agreement, footprint, region and soundness-footprints8 tests and mutations against the implementation and seams. Verdict: one new High correctness finding; one boundary omission; one already recorded admission-law omission. The High must be resolved before this reader can certify apartness.

## High — fresh region slice can capture a free path

`footprintApart.ts`, `chooseSliceName` and `apartRegions` (126, 202): region intersection creates a synthetic Schema slice using a name fresh only among the supplied fact assumptions. It then normalizes both predicates and substitutes their row binders into that same synthetic slice. An otherwise free path starting with that name is now read from the row. `keyedRegion.ts` permits predicates with outer environment reads; this is a supported typed composition. The existing collision-free test in `footprint-region.test.ts` (575–599) supplies facts for the pre-existing `__key` slice, which leaves the partial-facts case uncovered.

Reproduction, run from the repository root by piping the following file to `pnpm exec tsx --tsconfig packages/metakit/tsconfig.json -` in PowerShell:

```ts
import { Schema, Result } from 'effect'
import { Abstract } from './packages/metakit/src/abstract.ts'
import * as Transition from './packages/metakit/src/transition.ts'
import * as Graph from './packages/metakit/src/graph.ts'
import * as Arr from './packages/metakit/src/ops/arr.ts'
import * as Ord from './packages/metakit/src/ops/ord.ts'
import * as Path from './packages/metakit/src/path.ts'
import * as Expr from './packages/metakit/src/expr.ts'

const Row = Schema.Struct({ seq: Schema.Int, amount: Schema.Int })
const List = Arr.keyed(Row, each => each.seq)
const Rows = Schema.Struct({ rows: List })
const Cutoff = Schema.Struct({ seq: Schema.Int })
const shape = { state: Rows, __key: Cutoff }
const env = Path.forEnv(shape)
const change = Transition.make({
  state: Rows, input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.patchWhere(state.rows, row => Ord.lt(row.seq, 10), () => ({ amount: 99 })),
  ],
})
const term = Arr.sum(env.state.rows, row => row.amount, row => Ord.lt(row.seq, env.__key.seq))
const reads = Graph.readsOf(term, shape)
const writes = Transition.footprint(change).writes
const before = Schema.decodeUnknownSync(Rows)({ rows: [{ seq: 1, amount: 2 }] })
const after = Result.getOrThrow(Transition.step(change, before, {})).state
const facts = Abstract.facts({ state: Rows })
console.log(Graph.disjoint(writes, reads), Graph.apart(writes, reads))
console.log(Graph.disjoint(writes, reads, { facts }), Graph.apart(writes, reads, { facts }))
console.log(Expr.evalResult(term, { state: before, __key: { seq: 5 } }))
console.log(Expr.evalResult(term, { state: after, __key: { seq: 5 } }))
```

Observed no-facts result: false, Unknown (missing environment `__key.seq`). With facts restricted to the actual state Schema: true, True (Proved, zone). Both evaluations succeed and yield 2 and 99 respectively. The state satisfies the assumed facts throughout. The proof has replaced the independent threshold with the row's own sequence, producing an impossible comparison of a value with itself. This contradicts the disjoint read-value law.

Repair at the existing region comparison kernel. Allocate the synthetic slice against every free environment slice in both normalized predicates, including nested nodes and declared reads where admitted, as well as fact-source slices. Reuse the node traversal for this census. The textual name is necessary at the current FactSource.withSlice boundary, so its freshness must be maintained at that boundary. Keep a single substitution and proof pipeline for `apart` and `disjoint`. The regression should compare both the step's reference evaluation and the decision with partial facts; vary the free name through the synthetic naming sequence. Retain the existing occupied-fact-name case. Mutate the free-name exclusion to confirm the new case fails. Do not change the meaning of an outer read or weaken the proof tier.

## Boundary omission — structural descriptors are read repeatedly

`Transition.footprint` authenticates with `ownTransition`, memoizes the owned definition and freezes the returned place arrays and descriptor records. The public structural inputs to Graph's apartness kernel need the corresponding ingress discipline. In `footprintApart.ts` (346–355), `reads.may` is consulted for the Option branch and again for its value; fact options and descriptors are read across pairs. Root agreement is checked, but there is no single snapshot of these inputs. A caller-owned getter or a changing descriptor therefore has multiple observations. Rule 35 applies even when an accurate caller-declared bound remains a precondition of a structural input.

Prefer a shared immutable, validated place/footprint constructor with an explicit route for constructing conservative manual bounds, or one ingress snapshot for the public structural types. Use the same internal immutable descriptor with every consuming reader. This is a boundary omission from source inspection; no claim is made that ordinary descriptors returned by the library already violate the bound.

## Known omission — snapshot admission law (row 279)

A step's reference execution includes state Schema checks at the Written stage, while the footprint enumerates the guards, write operations, emits, input/supplied checks and variant/ancestor dependencies. The following successful steps individually can become inadmissible in succession despite apparent disjointness:

```ts
import { Schema, Result } from 'effect'
import * as Transition from './packages/metakit/src/transition.ts'
import * as Graph from './packages/metakit/src/graph.ts'

const State = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  .check(Schema.makeFilter(state => state.a <= state.b))
const SetA = Transition.make({
  state: State, input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, 2)],
})
const SetB = Transition.make({
  state: State, input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.b, 1)],
})
const a = Graph.ofState(Transition.footprint(SetA))
const b = Graph.ofState(Transition.footprint(SetB))
const start = { a: 0, b: 3 }
const afterB = Result.getOrThrow(Transition.step(SetB, start, {})).state
console.log(Graph.disjoint(b.writes, a.reads))
console.log(Transition.step(SetA, start, {})._tag)
console.log(Transition.step(SetA, afterB, {})._tag)
```

Observed true, Success, Failure. Both state-rooted footprints have empty must/may reads and an exact write to their respective field. The plan already records this separate law for snapshot apartness in row 279, so this is evidence for that obligation and is distinct from the new read-value counterexample. Preserve the distinction between a derived expression's dependencies and a step's admission reads: include Schema obligation dependencies from the existing owner/check representation at the admission seam, with unknown where an opaque check supplies no bound. `ensures` is a proof obligation; this probe concerns reference execution of the state Schema.

## Second review and repair

A fresh Codex pass found a second way for the synthetic name to capture a fact. An extension made with `withSlice` can be absent from the public assumptions. Given a private slice whose sequence is below 5, a patch to rows above 10 and a total over rows above 15 were reported apart. One row at 20 changed the total from 1 to 77.

The repair reserves the paths of both normalized predicates and the declared assumptions before binding the row. Only a source that accepts the new slice may contribute facts to the comparison. Both counterexamples run in `packages/metakit/test/footprint-region.test.ts`. Restoring the early use of facts or dropping the predicate scan fails its respective case. All 14 mutations in that spec were killed. The separate boundary and admission findings above remain open.

## Remaining reviewed seams and checks

- Both public decisions share the apartness kernel. Unknown reads are conservatively refused when there are writes, and a mixed root refuses rather than compares unrelated segment lists. `Graph.ofState` remains the single root conversion. The prior eighth footprint review's root-label issue is addressed by `readsOf`'s root/shape checks.
- Exact, wildcard and dynamic places use the existing place algebra. The string erasure used by conservative graph/index consumers deliberately loses keyed precision. No additional concrete disagreement was found in that path or the keyed membership/order write classifications.
- The region failure composes only public constructors and authentic footprints. The reference transition and expression evaluation are independent of the proof. It needs no casts, custom operations, wire change, structural forgery, or fabricated fact.
- Source census: `rg -n 'chooseSliceName|apartRegions|bindToSlice|reads\.may' packages/metakit/src` and `rg -n '__key|withSlice' packages/metakit/test/footprint-region.test.ts`. `chooseSliceName` has one allocation site. Preserve that single seam.
- Ran both reference probes in one temporary tsx invocation; repeated after saving the partial-facts case. No tests, mutation suite, builds or typechecks were run as part of this reader-only review. Targeted regression and mutation remain for the repair bout.
