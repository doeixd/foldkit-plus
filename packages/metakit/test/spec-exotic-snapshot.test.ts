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

it.each(cases)('keeps a built-in ownKeys failure at its container %#', target => {
  const cause = new Error('ownKeys')
  const part = new Proxy(target, {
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
