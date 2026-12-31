import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { specStep } from './spec/step.js'

const item = Schema.Struct({ n: Schema.Int })
const shape = Schema.Struct({ list: Schema.Array(item) })
const change = Transition.make({
  state: shape,
  input: shape,
  supplied: shape.fields,
  apply: () => [],
})
const good = { list: [{ n: 1 }] }
const here = [
  { _tag: 'Field', name: 'list' },
  { _tag: 'Index', index: 0 },
]

it('reads a proxy shared by all three roots once, by descriptor', () => {
  const write = Transition.make({
    state: Schema.Struct({ ...shape.fields, changed: Schema.Boolean }),
    input: shape,
    supplied: shape.fields,
    apply: ({ state }) => [Transition.set(state.changed, true)],
  })
  for (const step of [Transition.step, specStep] as const) {
    const seen: string[] = []
    const row = new Proxy(
      { n: 2 },
      {
        getPrototypeOf(target) {
          seen.push('prototype')
          return Reflect.getPrototypeOf(target)
        },
        ownKeys(target) {
          seen.push('keys')
          return Reflect.ownKeys(target)
        },
        getOwnPropertyDescriptor(target, key) {
          seen.push(String(key))
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        get() {
          throw Error('get')
        },
        has() {
          throw Error('has')
        },
      },
    )
    const list = new Proxy([row], {
      get() {
        throw Error('array get')
      },
    })
    const answer = step(write, { list, changed: false }, { list: [row] }, { list: [row] })
    expect(answer).toMatchObject({ success: { state: { changed: true, list: [{ n: 2 }] } } })
    expect(seen).toEqual(['prototype', 'keys', 'n'])
  }
})

it.each(['Input', 'Supplied', 'State'] as const)(
  'preserves the stage and place of a failed %s snapshot',
  stage => {
    const cause = new Error('bad read')
    const fail = (): never => {
      throw cause
    }
    for (const traps of [
      { getPrototypeOf: fail },
      { ownKeys: fail },
      { getOwnPropertyDescriptor: fail },
    ]) {
      const bad = { list: [new Proxy({ n: 2 }, traps)] }
      const args = [
        stage === 'State' ? bad : good,
        stage === 'Input' ? bad : good,
        stage === 'Supplied' ? bad : good,
      ] as const
      const why = { _tag: 'Unreadable', stage, at: here }
      expect(Transition.step(change, ...args)).toMatchObject({ failure: { why } })
      const result = specStep(change, ...args)
      expect(result).toMatchObject({ failure: why })
      if (!Result.isFailure(result) || result.failure._tag !== 'Unreadable')
        throw new Error('expected a failed read')
      expect(result.failure.thrown).toBe(cause)
    }
  },
)

it('refuses an accessor at its field without calling it', () => {
  let reads = 0
  const bad = {
    list: [
      {
        get n() {
          reads++
          return 1
        },
      },
    ],
  }
  for (const [state, input, supplied, why] of [
    [bad, good, good, { _tag: 'State', at: [...here, { _tag: 'Field', name: 'n' }] }],
    [bad, bad, good, { _tag: 'Input' }],
    [bad, good, bad, { _tag: 'Supplied' }],
  ] as const) {
    expect(Transition.step(change, state, input, supplied)).toMatchObject({ failure: { why } })
    expect(specStep(change, state, input, supplied)).toEqual(Result.fail(why))
  }
  expect(reads).toBe(0)
})
