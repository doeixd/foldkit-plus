import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { specStep } from './support/specStep.js'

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

it('retains the identity of a symbol accessor on a record and a class', () => {
  const first = Symbol('n')
  const second = Symbol('n')
  const fields = { [first]: Schema.Int, [second]: Schema.Int }
  class Row extends Schema.Class<Row>('SnapshotSymbols')(fields) {}
  const values = { [first]: 1, [second]: 2 }
  for (const [state, row] of [
    [Schema.Struct(fields), values],
    [Row, new Row(values)],
  ] as const) {
    const step = Transition.make({ state, input: Schema.Struct({}), apply: () => [] })
    let reads = 0
    Object.defineProperty(row, second, { get: () => ++reads })
    const why = { _tag: 'State', at: [{ _tag: 'Field', name: second }] }
    expect(Transition.step(step, row, {})).toMatchObject({ failure: { why } })
    expect(specStep(step, row, {}, {})).toEqual(Result.fail(why))
    expect(reads).toBe(0)
  }
})

it('orders failed text fields before symbols and retains the first failing symbol', () => {
  const first = Symbol('z')
  const second = Symbol('a')
  const state = Schema.Struct({ [first]: Schema.Int, [second]: Schema.Int, z: Schema.Int })
  const step = Transition.make({ state, input: Schema.Struct({}), apply: () => [] })
  for (const [z, name] of [
    [1.5, 'z'],
    [1, first],
  ] as const) {
    const row = { [first]: 1.5, [second]: 1.5, z }
    const why = { _tag: 'State', at: [{ _tag: 'Field', name }] }
    expect(Transition.step(step, row, {})).toMatchObject({ failure: { why } })
    expect(specStep(step, row, {}, {})).toEqual(Result.fail(why))
  }
})

it('distinguishes shared input from an equal fresh record when writing it back', () => {
  const container = Schema.Struct({ row: item })
  const assign = Transition.make({
    state: container,
    input: container,
    apply: ({ state, input }) => [Transition.set(state.row, input.row)],
  })
  const state = { row: { n: 1 } }
  for (const row of [state.row, { n: 1 }]) {
    for (const after of [
      Result.getOrThrow(Transition.step(assign, state, { row })).state,
      Result.getOrThrow(specStep(assign, state, { row }, {})).state,
    ]) {
      expect(after === state).toBe(row === state.row)
      expect(after).toStrictEqual(state)
    }
  }
})

it('admits a data payload on the genuine Some prototype and snapshots the payload', () => {
  const container = Schema.Struct({ some: Schema.Option(Schema.Int), n: Schema.Int })
  const write = Transition.make({
    state: container,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
  const some: Option.Option<number> = Object.create(Object.getPrototypeOf(Option.some(0)), {
    value: { value: 7 },
  })
  const state = { n: 0, some }
  for (const after of [
    Result.getOrThrow(Transition.step(write, state, {})).state,
    Result.getOrThrow(specStep(write, state, {}, {})).state,
  ]) {
    if (!Schema.is(container)(after)) throw new Error('expected a stored Option')
    expect(after.some).not.toBe(some)
    expect(Option.getOrThrow(after.some)).toBe(7)
    expect(Object.keys(after.some)).toEqual(['value'])
  }
})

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
