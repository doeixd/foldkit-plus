import { Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const swap = Transition.make({
  state: Schema.Struct({ a: Schema.Int, b: Schema.Int }),
  input: Schema.Struct({ allowed: Schema.Boolean }),
  when: ({ input }) => input.allowed,
  apply: ({ state }) => [Transition.set(state.a, state.b), Transition.set(state.b, state.a)],
})
const start = { a: 1, b: 2 }

it('refuses a proxy of a transition before reading any of its fields', () => {
  const proxy = new Proxy(swap, {
    get() {
      throw new Error('read a forged transition')
    },
  })
  expect(() => specStep(proxy, start, { allowed: true }, {})).toThrow(
    'expected a MetaKit transition',
  )
})

it('hands the guard and each target with its own write to the specification', () => {
  const run = (allowed: boolean) => specStep(swap, start, { allowed }, {})
  expect(Result.getOrThrow(Result.flip(run(false)))).toEqual({ _tag: 'Guard', answer: false })
  expect(Result.getOrThrow(run(true)).state).toEqual({ a: 2, b: 1 })
})
