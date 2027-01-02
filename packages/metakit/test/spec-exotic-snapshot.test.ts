import { Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const shape = Schema.Struct({ part: Schema.Unknown })
const change = Transition.make({
  state: shape,
  input: shape,
  supplied: shape.fields,
  apply: () => [],
})
const good = { part: 1 }
const cases = [new Date(1), /x/i, new Set([1]), new Map([[1, 2]])]

it.each(cases)('never reads an exotic proxy through get or has %#', target => {
  let reads = 0
  const trap = (): never => {
    reads++
    throw new Error('trap')
  }
  const bad = { part: new Proxy(target, { get: trap, has: trap }) }
  for (const [stage, state, input, supplied] of [
    ['Input', good, bad, good],
    ['Supplied', good, good, bad],
    ['State', bad, good, good],
  ] as const) {
    const why = { _tag: 'Unreadable', stage, at: [{ _tag: 'Field', name: 'part' }] }
    expect(Transition.step(change, state, input, supplied)).toMatchObject({ failure: { why } })
    expect(reads).toBe(0)
    expect(specStep(change, state, input, supplied)).toMatchObject({ failure: why })
    expect(reads).toBe(0)
  }
})

it.each([new Date(1), /x/i])('checks the internal slot before any extra field %#', target => {
  let scans = 0
  const part = new Proxy(Object.assign(target, { extra: true }), {
    ownKeys(value) {
      scans++
      return Reflect.ownKeys(value)
    },
  })
  const why = { _tag: 'Unreadable', stage: 'State', at: [{ _tag: 'Field', name: 'part' }] }
  const forged: object = Object.create(Object.getPrototypeOf(target), { extra: { value: 1 } })
  for (const value of [part, forged]) {
    const start = { part: value }
    expect(Transition.step(change, start, good, good)).toMatchObject({ failure: { why } })
    expect(specStep(change, start, good, good)).toMatchObject({ failure: why })
  }
  expect(scans).toBe(0)
})

it.each(['Map key', 'Map value', 'Set member'] as const)(
  'locates a hidden property inside a %s',
  kind => {
    const bad = Object.defineProperty({}, 'hidden', { value: 1 })
    const inKey = kind === 'Map key'
    const key = inKey ? bad : 3
    const part = kind === 'Set member' ? new Set([0, bad]) : new Map([[key, inKey ? 0 : bad]])
    const why = {
      _tag: 'State',
      at: [
        { _tag: 'Field', name: 'part' },
        kind === 'Set member' ? { _tag: 'Index', index: 1 } : { _tag: 'Key', key },
        { _tag: 'Key', key: 'hidden' },
      ],
    }
    const start = { part }
    expect(Transition.step(change, start, good, good)).toMatchObject({ failure: { why } })
    expect(specStep(change, start, good, good)).toMatchObject({ failure: why })
  },
)

it('rejects an extra map property before asking for entries', () => {
  const start = { part: new Proxy(Object.assign(new Map(), { extra: 1 }), {}) }
  const why = {
    _tag: 'State',
    at: [
      { _tag: 'Field', name: 'part' },
      { _tag: 'Key', key: 'extra' },
    ],
  }
  expect(Transition.step(change, start, good, good)).toMatchObject({ failure: { why } })
  expect(specStep(change, start, good, good)).toMatchObject({ failure: why })
})

it('captures map entries before copying keys and shares the copies with values', () => {
  const state = Schema.Struct({ part: Schema.Unknown, n: Schema.Int })
  const tick = Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })
  for (const run of ['native', 'spec']) {
    const part = new Map<object, object>()
    const first = new Proxy(
      { id: 1 },
      {
        ownKeys(target) {
          part.clear()
          return Reflect.ownKeys(target)
        },
      },
    )
    const second = { id: 2 }
    part.set(first, second)
    part.set(second, first)
    const start = { part, n: 0 }
    const after =
      run === 'native'
        ? Result.getOrThrow(Transition.step(tick, start, {})).state
        : Result.getOrThrow(specStep(tick, start, {}, {})).state
    if (!Schema.is(state)(after) || !(after.part instanceof Map)) throw new Error('expected a map')
    const entries = Array.from(after.part)
    expect(entries).toStrictEqual([
      [{ id: 1 }, { id: 2 }],
      [{ id: 2 }, { id: 1 }],
    ])
    expect(entries[0]![0]).not.toBe(first)
    expect(entries[1]![0]).not.toBe(second)
    expect(entries[0]![0]).toBe(entries[1]![1])
    expect(entries[1]![0]).toBe(entries[0]![1])
    expect(part.size).toBe(0)
  }
})

it('keeps a Set ownKeys failure at its container', () => {
  const cause = new Error('ownKeys')
  const part = new Proxy(new Set([1]), {
    ownKeys() {
      throw cause
    },
  })
  const why = { _tag: 'Unreadable', stage: 'Input', at: [{ _tag: 'Field', name: 'part' }] }
  expect(Transition.step(change, good, { part }, good)).toMatchObject({ failure: { why } })
  const result = specStep(change, good, { part }, good)
  expect(result).toMatchObject({ failure: why })
  if (!Result.isFailure(result) || result.failure._tag !== 'Unreadable')
    throw new Error('expected failed copy')
  expect(result.failure.thrown).toBe(cause)
})
