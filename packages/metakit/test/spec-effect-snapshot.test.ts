import { Transition } from '@doeixd/metakit'
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './spec/step.js'

const part = Schema.Struct({
  some: Schema.Option(Schema.Int),
  none: Schema.Option(Schema.Int),
  decimal: Schema.BigDecimal,
  instant: Schema.DateTimeUtc,
})
const model = Schema.Struct({ ...part.fields, again: part, n: Schema.Int })
const change = Transition.make({
  state: model,
  input: part,
  supplied: part.fields,
  apply: ({ state }) => [Transition.set(state.n, 1)],
})
const values = () => ({
  some: Option.some(5),
  none: Option.none<number>(),
  decimal: BigDecimal.make(120n, 2),
  instant: DateTime.makeUnsafe(37),
})

it('takes one descriptor snapshot of each Effect value shared by all roots', () => {
  for (const step of [Transition.step, specStep] as const) {
    const observe = <A extends object>(target: A) => {
      const seen = new Set<PropertyKey>()
      let prototypes = 0
      let lists = 0
      const fail = (): never => {
        throw new Error('unexpected get or has')
      }
      return new Proxy(target, {
        get: fail,
        has: fail,
        getPrototypeOf(value) {
          if (++prototypes > 1) throw new Error('repeated prototype')
          return Reflect.getPrototypeOf(value)
        },
        ownKeys(value) {
          if (++lists > 1) throw new Error('repeated keys')
          return Reflect.ownKeys(value)
        },
        getOwnPropertyDescriptor(value, key) {
          if (seen.has(key)) throw new Error('repeated descriptor')
          seen.add(key)
          return Reflect.getOwnPropertyDescriptor(value, key)
        },
      })
    }
    const raw = values()
    const input = {
      some: observe(raw.some),
      none: observe(raw.none),
      decimal: observe(raw.decimal),
      instant: observe(raw.instant),
    }
    const result = step(change, { ...input, again: input, n: 0 }, input, input)
    if (!('success' in result)) throw new Error('shared Effect value refused')
    const state = result.success.state
    if (!Schema.is(model)(state)) throw new Error('wrong stored form')
    expect(state.some).toEqual(Option.some(5))
    expect(state.none).toEqual(Option.none())
    expect(state.decimal.value).toBe(120n)
    expect(state.decimal.scale).toBe(2)
    expect(state.instant.epochMilliseconds).toBe(37)
    for (const key of ['some', 'none', 'decimal', 'instant'] as const) {
      expect(state[key]).toBe(state.again[key])
      expect(Object.is(state[key], input[key])).toBe(false)
    }
  }
})

it.each([
  ['some', 'value'],
  ['none', 'ownKeys'],
  ['decimal', 'scale'],
  ['instant', 'epochMilliseconds'],
] as const)('keeps the original failure while observing %s', (field, key) => {
  const cause = new Error('snapshot')
  const input = values()
  const bad = new Proxy(input[field], {
    ownKeys(value) {
      if (key === 'ownKeys') throw cause
      return Reflect.ownKeys(value)
    },
    getOwnPropertyDescriptor(value, name) {
      if (name === key) throw cause
      return Reflect.getOwnPropertyDescriptor(value, name)
    },
  })
  const start = { ...input, again: input, n: 0 }
  const given = { ...input, [field]: bad }
  const why = { _tag: 'Unreadable', stage: 'Input', at: [{ _tag: 'Field', name: field }] }
  expect(Transition.step(change, start, given, input)).toMatchObject({ failure: { why } })
  const result = specStep(change, start, given, input)
  expect(result).toMatchObject({ failure: why })
  if (!Result.isFailure(result) || result.failure._tag !== 'Unreadable')
    throw new Error('expected a failed copy')
  expect(result.failure.thrown).toBe(cause)
})
