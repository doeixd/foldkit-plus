import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Num, Ord, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import { sampleCapped } from '../src/mutantSample.js'

describe('sampleCapped', () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ i, group: `g${i % 6}` }))
  const draw = (cap: number, seed: number) => sampleCapped(items, cap, seed, item => item.group)

  it('keeps every stratum once the cap allows one of each, in the original order', () => {
    const kept = draw(6, 3)
    expect(new Set(kept.map(item => item.group)).size).toBe(6)
    expect(kept.map(item => item.i)).toEqual([...kept.map(item => item.i)].sort((a, b) => a - b))
  })

  it('keeps the items whole when they fit, and cap items otherwise', () => {
    expect(draw(60, 1)).toBe(items)
    expect(draw(13, 1)).toHaveLength(13)
  })

  it('draws the same sample for a seed and another for another seed', () => {
    expect(draw(12, 5)).toEqual(draw(12, 5))
    expect(draw(12, 5)).not.toEqual(draw(12, 6))
  })
})

const State = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })) })
const Inc = Transition.make({
  state: State,
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state, input }) =>
    Bool.and(Ord.gt(input.by, 0), Ord.lte(Num.add(state.n, input.by), 10)),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
const Dec = Transition.make({
  state: State,
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state, input }) => Bool.and(Ord.gt(input.by, 0), Ord.gte(Num.sub(state.n, input.by), 0)),
  apply: ({ state, input }) => [Transition.set(state.n, Num.sub(state.n, input.by))],
})
const Reset = Transition.make({
  state: State,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.gt(state.n, 0),
  apply: ({ state }) => [Transition.set(state.n, Num.sub(state.n, state.n))],
})
const Counter = Machine.make({ state: State, start: { n: 0 }, transitions: { Inc, Dec, Reset } })

describe('mutantsOfMachine with a cap, on a machine of three arms', () => {
  const all = Conformance.mutantsOfMachine(Counter)
  const armKinds = (set: typeof all) =>
    new Set(
      set.mutants.map(m =>
        Conformance.MutantLocation.$is('MachineArm')(m.location)
          ? `${m.location.arm}/${m.kind}`
          : m.kind,
      ),
    )

  it('covers every arm and kind the whole run has', () => {
    const wanted = armKinds(all)
    expect(new Set([...wanted].map(entry => entry.split('/')[0]))).toEqual(
      new Set(['Inc', 'Dec', 'Reset']),
    )
    const capped = Conformance.mutantsOfMachine(Counter, { maxMutants: wanted.size })
    expect(armKinds(capped)).toEqual(wanted)
    expect(capped.truncated).toBe(true)
    expect(capped.mutants.length + capped.skippedByCap).toBe(all.mutants.length)
  })

  it('a run that fits is not capped and reports the seed it would draw with', () => {
    expect(all.truncated).toBe(false)
    expect(all.skippedByCap).toBe(0)
    expect(all.seed).toBe(1)
  })

  it('the report of a capped run says so, with the counts and the seed', async () => {
    const report = await Effect.runPromise(
      Conformance.checkMachineMutants(Counter, {
        histories: [],
        maxMutants: 5,
        seed: 9,
        prove: { checkEquivalence: false, refuteInvalidTransitions: false },
      }),
    )
    expect(report.summary.truncated).toBe(true)
    expect(report.summary.seed).toBe(9)
    expect(report.format()).toContain(
      `capped: kept 5 of ${5 + report.summary.skippedByCap} mutants, a sample drawn with seed 9`,
    )
  })
})
