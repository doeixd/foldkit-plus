import { Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './spec/step.js'

const shape = Schema.Struct({ part: Schema.Unknown })
const change = Transition.make({
  state: shape,
  input: shape,
  supplied: shape.fields,
  apply: () => [],
})
const good = { part: 1 }
const cases = [new Date(1), /x/i, new Set([1])]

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
