/** The temporal findings of the W12 item 80(d) audit: B4. */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'

describe('B4: single observation of exploration options in Temporal.reach / Temporal.explore', () => {
  const S = Schema.Struct({ n: Schema.Int })
  const machine = Machine.make({
    state: S,
    transitions: {
      Stay: Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: () => [],
      }),
    },
  })

  it('reads options.from once so truncating starts never falsely reports exhausted: true', async () => {
    let reads = 0
    const options = {
      bounds: { maxStarts: 1 },
      get from() {
        return ++reads <= 4 ? [{ n: 1 }, { n: 2 }] : [{ n: 1 }]
      },
    }
    const res = await Effect.runPromise(Temporal.reach(machine, s => Eq.is(s.n, 2), options))
    expect(reads).toBe(1)
    expect(res._tag).toBe('Unreached')
    expect(res.stats.exhausted).toBe(false)
    expect(res.stats.statesVisited).toBe(1)

    let exploreReads = 0
    const exploreOpts = {
      bounds: { maxStarts: 1 },
      get from() {
        return ++exploreReads === 1 ? [{ n: 1 }, { n: 2 }] : [{ n: 1 }]
      },
    }
    const exploreRes = await Effect.runPromise(Temporal.explore(machine, exploreOpts))
    expect(exploreReads).toBe(1)
    expect(exploreRes._tag).toBe('Unknown')
    expect(exploreRes.stats.exhausted).toBe(false)
    expect(exploreRes.stats.statesVisited).toBe(1)
  })

  it('reads options.arms once', async () => {
    let reads = 0
    const options = {
      from: [{ n: 1 }],
      get arms() {
        return ++reads === 1 ? [machine.transitions.Stay] : []
      },
    }
    const res = await Effect.runPromise(Temporal.explore(machine, options))
    expect(reads).toBe(1)
    expect(res._tag).toBe('Unknown')
    expect(res.stats.inputs.map(i => i.tag)).toEqual(['Stay'])
  })

  it('reads options.invariants once in Temporal.reach', async () => {
    let reads = 0
    const options = {
      from: [{ n: 1 }],
      get invariants() {
        return ++reads === 1 ? undefined : [() => Expr.lit(false)]
      },
    }
    const res = await Effect.runPromise(Temporal.reach(machine, s => Eq.is(s.n, 1), options))
    expect(reads).toBe(1)
    expect(res._tag).toBe('Reached')
  })
})
