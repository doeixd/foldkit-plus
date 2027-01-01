import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Graph from '@doeixd/metakit/graph'

const N = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))

describe('public verdicts from universal facts', () => {
  it('declines to refute an unsettled expression over an empty Schema', () => {
    const Empty = Schema.Struct({ n: N }).pipe(Expr.refine($ => Eq.is(Num.mul($.n, 2), 7)))
    const $ = Path.from(Empty)
    const facts = Abstract.facts(Empty)
    expect(Verdict.isUnknown(Expr.judge(Ord.gt($.n, 100), {}, { facts }))).toBe(true)
    expect(
      Verdict.isFalse(
        Expr.judge(
          Expr.fromNode<typeof Empty.Type, false>(Path.nodeOf(Expr.lit(false))),
          {},
          { facts },
        ),
      ),
    ).toBe(true)
  })

  it('declines to report an overlap from contradictory facts about disjoint ranges', () => {
    const Row = Schema.Struct({ id: Schema.Int, value: Schema.Int })
    const State = Schema.Struct({ rows: Arr.keyed(Row, row => row.id) })
    const Input = Schema.Struct({
      n: N,
      id: Schema.Int.check(Schema.isBetween({ minimum: 25, maximum: 30 })),
    })
    const Empty = Input.pipe(Expr.refine($ => Bool.and(Ord.gt($.n, 8), Ord.lt($.n, 2))))
    const patch = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.patch(state.rows, input.id, () => ({ value: 1 }))],
    })
    const writes = Graph.ofState(Transition.footprint(patch)).writes
    const reads = Graph.readsOf(
      Arr.sum(
        Path.from(State).rows,
        row => row.value,
        row => Bool.and(Ord.gte(row.id, 10), Ord.lt(row.id, 20)),
      ),
      State,
    )
    expect(
      Verdict.isTrue(
        Graph.apart(writes, reads, { facts: Abstract.facts({ state: State, input: Input }) }),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(
        Graph.apart(writes, reads, { facts: Abstract.facts({ state: State, input: Empty }) }),
      ),
    ).toBe(true)
  })
})
