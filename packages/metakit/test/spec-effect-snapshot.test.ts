import { Transition } from '@doeixd/metakit'
import { BigDecimal, DateTime, Equal, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'
import { NotSpecified } from './spec/values.js'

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

it.each([
  ['some', '_tag'],
  ['none', Equal.symbol],
  ['decimal', 'constructor'],
  ['instant', 'epochMilliseconds'],
] as const)('refuses a prototype derived from %s without reading inherited slots', (field, key) => {
  const good = values()
  const start = { ...good, again: good, n: 0 }
  const original = good[field]
  let calls = 0
  const derived: object = Object.create(Object.getPrototypeOf(original), {
    [key]: { get: () => ++calls },
  })
  const bad = {
    ...good,
    [field]: Object.create(derived, Object.getOwnPropertyDescriptors(original)),
  }
  const at = [{ _tag: 'Field', name: field }]
  for (const [state, input, supplied, stage, path] of [
    [{ ...start, again: bad }, good, good, 'State', [{ _tag: 'Field', name: 'again' }, ...at]],
    [start, bad, good, 'Input', at],
    [start, good, bad, 'Supplied', at],
  ] as const) {
    const why = {
      _tag: 'Unreadable',
      stage,
      at: path,
      kind: 'an object of a kind no copy rebuilds',
    }
    expect(Transition.step(change, state, input, supplied)).toMatchObject({ failure: { why } })
    expect(specStep(change, state, input, supplied)).toMatchObject({ failure: why })
  }
  expect(calls).toBe(0)
})

it('refuses an exact copy of a Some prototype after one lookup of its parent', () => {
  const good = values()
  const start = { ...good, again: good, n: 0 }
  const source: object = Object.getPrototypeOf(good.some)
  const copy: object = Object.create(
    Object.getPrototypeOf(source),
    Object.getOwnPropertyDescriptors(source),
  )
  let reads = 0
  const proto = new Proxy(copy, {
    getPrototypeOf(value) {
      reads++
      return Reflect.getPrototypeOf(value)
    },
  })
  const input = {
    ...good,
    some: Object.create(proto, Object.getOwnPropertyDescriptors(good.some)),
  }
  const why = {
    _tag: 'Unreadable',
    stage: 'Input',
    at: [{ _tag: 'Field', name: 'some' }],
    kind: 'an object of a kind no copy rebuilds',
  }
  expect(Transition.step(change, start, input, good)).toMatchObject({ failure: { why } })
  expect(reads).toBe(1)
  reads = 0
  expect(specStep(change, start, input, good)).toMatchObject({ failure: why })
  expect(reads).toBe(1)
})

it('leaves a named subclass and a cyclic prototype outside the comparison', () => {
  const good = values()
  const start = { ...good, again: good, n: 0 }
  const named: object = Object.create(Object.getPrototypeOf(good.some), {
    constructor: { value: class Other {} },
  })
  let reads = 0
  const cycle: object = new Proxy(
    {},
    {
      getPrototypeOf() {
        if (++reads > 1) throw new Error('repeated prototype')
        return cycle
      },
    },
  )
  for (const proto of [named, cycle]) {
    const input = {
      ...good,
      some: Object.create(proto, Object.getOwnPropertyDescriptors(good.some)),
    }
    expect(() => specStep(change, start, input, good)).toThrow(NotSpecified)
  }
  expect(reads).toBe(1)
})

it('never asks an unknown prototype for an Effect marker', () => {
  const update = Transition.make({
    state: Schema.Struct({ field: Schema.Unknown }),
    input: Schema.Struct({}),
    apply: () => [],
  })
  let lookups = 0
  const proto = new Proxy(
    {},
    {
      has() {
        lookups++
        throw new Error('marker lookup')
      },
    },
  )
  const start = { field: Object.assign(Object.create(proto), { id: 1 }) }
  expect(Transition.step(update, start, {})).toMatchObject({
    failure: {
      why: { _tag: 'Unreadable', stage: 'State', at: [{ _tag: 'Field', name: 'field' }] },
    },
  })
  expect(() => specStep(update, start, {}, {})).toThrow(NotSpecified)
  expect(lookups).toBe(0)
})

it('leaves Error bookkeeping to the public class maker', () => {
  class Fault extends Schema.TaggedError<Fault>()('Fault', { id: Schema.Int }) {}
  const update = Transition.make({
    state: Schema.Struct({ field: Fault }),
    input: Schema.Struct({}),
    apply: () => [],
  })
  const start = { field: new Fault({ id: 1 }) }
  expect(Result.getOrThrow(Transition.step(update, start, {})).state.field).toBeInstanceOf(Fault)
  expect(() => specStep(update, start, {}, {})).toThrow(NotSpecified)
})

it('keeps a throwing prototype lookup at the Option', () => {
  const good = values()
  const start = { ...good, again: good, n: 0 }
  const cause = new Error('prototype')
  const proto = new Proxy(Object.create(Object.getPrototypeOf(good.some)), {
    getPrototypeOf() {
      throw cause
    },
  })
  const input = {
    ...good,
    some: Object.create(proto, Object.getOwnPropertyDescriptors(good.some)),
  }
  const why = { _tag: 'Unreadable', stage: 'Input', at: [{ _tag: 'Field', name: 'some' }] }
  expect(Transition.step(change, start, input, good)).toMatchObject({
    failure: { why: { ...why, kind: 'a value whose reading throws' } },
  })
  expect(specStep(change, start, input, good)).toMatchObject({ failure: { ...why, thrown: cause } })
})

it.each([
  ['some', 'getter', 'value', (read: () => number) => ({ get: read })],
  ['some', 'setter only', 'value', (write: () => number) => ({ set: write })],
  ['some', 'missing payload', 'value', () => undefined],
  ['some', 'own tag', '_tag', () => ({ value: 'Some' })],
  ['some', 'extra symbol', Symbol('extra'), () => ({ value: 1 })],
  ['some', 'own equality symbol', Equal.symbol, () => ({ value: 1 })],
  ['none', 'payload', 'value', () => ({ value: 1 })],
  ['none', 'extra key', 'extra', () => ({ value: 1 })],
] as const)(
  'refuses %s with %s at the Option, without invoking accessors',
  (field, _, key, make) => {
    let calls = 0
    const descriptor = make(() => ++calls)
    const good = values()
    const bad = values()
    // Effect shares its frozen None. Give the malformed instance its own properties.
    if (field === 'none') bad.none = Object.create(Object.getPrototypeOf(good.none))
    if (descriptor === undefined) Reflect.deleteProperty(bad[field], key)
    else Object.defineProperty(bad[field], key, descriptor)
    const start = { ...good, again: good, n: 0 }
    for (const [state, input, supplied, why] of [
      [
        { ...start, again: bad },
        good,
        good,
        {
          _tag: 'State',
          at: [
            { _tag: 'Field', name: 'again' },
            { _tag: 'Field', name: field },
          ],
        },
      ],
      [start, bad, good, { _tag: 'Input' }],
      [start, good, bad, { _tag: 'Supplied' }],
    ] as const) {
      expect(Transition.step(change, state, input, supplied)).toMatchObject({ failure: { why } })
      expect(specStep(change, state, input, supplied)).toMatchObject({ failure: why })
    }
    expect(calls).toBe(0)
  },
)

it('copies a hidden Some payload as the value of the Option', () => {
  const good = values()
  const some = Object.defineProperty(Option.some(7), 'value', { enumerable: false })
  const start = { ...good, some, again: good, n: 0 }
  for (const step of [Transition.step, specStep] as const) {
    expect(step(change, start, good, good)).toMatchObject({
      success: { state: { some: Option.some(7), n: 1 } },
    })
  }
})

it('takes one descriptor snapshot of each Effect value shared by all roots', () => {
  for (const step of [Transition.step, specStep] as const) {
    const prototypes = new Map<object, number>()
    const observe = <A extends object>(target: A) => {
      const seen = new Set<PropertyKey>()
      let lists = 0
      const fail = (): never => {
        throw new Error('unexpected get or has')
      }
      return new Proxy(target, {
        get: fail,
        has: fail,
        getPrototypeOf(value) {
          prototypes.set(value, (prototypes.get(value) ?? 0) + 1)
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
      expect(prototypes.get(raw[key]), key).toBe(1)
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
