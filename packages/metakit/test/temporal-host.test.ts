import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Eq from '../src/ops/eq.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'

const plus = Operation.define({
  id: 'test.search.plus',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const state = Schema.Struct({ count: Schema.Int })
const input = Schema.Struct({})
const start = { count: 0 }
const clock = Machine.make({
  state,
  start,
  transitions: {
    Tick: Transition.make({
      state,
      input,
      apply: ({ state }) => [Transition.set(state.count, plus(state.count))],
    }),
    Guarded: Transition.make({
      state,
      input,
      when: ({ state }) => Eq.is(state.count, 1),
      apply: ({ state }) => [Transition.set(state.count, plus(state.count))],
    }),
    Checked: Transition.make({
      state,
      input,
      apply: () => [],
      ensures: ({ state, next }) => Eq.is(next.count, plus(state.count)),
    }),
  },
})

const host = (answer: (count: number) => number) =>
  History.foreignLayer(Operation.implementations('test', Operation.implement(plus, answer)), {
    'test.search.plus@1': Option.some('test'),
  })
const down = () => {
  throw new Error('private detail')
}
const ticking = { arms: [clock.transitions.Tick] }
const replayOnly = { ...ticking, bounds: { maxDepth: 0 } }
const replay = (count: number) =>
  Temporal.diagnose(
    clock,
    {
      entries: [
        {
          tag: 'Tick',
          status: 'refuted',
          witness: Option.some({ before: { count }, input: {}, after: { count: 1 }, violated: [] }),
        },
      ],
    },
    { arms: [] },
  )

const failed = (fault: string) => ({
  _tag: 'Failure',
  failure: {
    _tag: 'ImplementationError',
    faults: [{ operation: 'test.search.plus@1', fault }],
  },
})

it.each([
  ['explore', Effect.asVoid(Temporal.explore(clock, ticking))],
  ['reach', Effect.asVoid(Temporal.reach(clock, s => Eq.is(s.count, 1), ticking))],
  ['generate', Effect.asVoid(Temporal.generate(clock, { ...ticking, scenarios: 0 }))],
  [
    'random-walk probe',
    Effect.asVoid(
      Temporal.generate(clock, {
        ...replayOnly,
        scenarios: 1,
        maxLength: 1,
        refusedRatio: 0,
      }),
    ),
  ],
  ['diagnose', Effect.asVoid(Temporal.diagnose(clock, { entries: [] }, ticking))],
  ['ensures', Effect.asVoid(Temporal.explore(clock, { arms: [clock.transitions.Checked] }))],
  ['reached witness', Effect.asVoid(replay(0))],
  ['unreached witness', Effect.asVoid(replay(2))],
  [
    'candidate replay',
    Effect.asVoid(
      Temporal.diagnose(
        clock,
        {
          entries: [{ tag: 'Tick', status: 'refuted', witness: Option.none() }],
        },
        replayOnly,
      ),
    ),
  ],
] as const)('%s reports a throwing operation even if a later call succeeds', (_, search) => {
  let calls = 0
  const layer = host(n => (++calls === 1 ? down() : n + 1))
  expect(Effect.runSync(Effect.result(Effect.provide(search, layer)))).toMatchObject(
    failed('threw'),
  )
})

it('reports missing and ill-typed operations even when no step succeeds', () => {
  const search = Temporal.explore(clock, ticking)
  expect(Effect.runSync(Effect.result(search))).toMatchObject(failed('missing'))
  const fractional = host(() => 0.5)
  expect(Effect.runSync(Effect.result(Effect.provide(search, fractional)))).toMatchObject(
    failed('ill-typed'),
  )
})

it('keeps an ordinary guard refusal as an exhausted dead end without calling the host', () => {
  const search = Temporal.explore(clock, { arms: [clock.transitions.Guarded] })
  expect(Effect.runSync(Effect.provide(search, host(down)))).toMatchObject({
    _tag: 'Unknown',
    stats: { exhausted: true, deadEnds: [{ state: start }] },
  })
})
