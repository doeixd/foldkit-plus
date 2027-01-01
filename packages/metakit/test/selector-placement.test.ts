import { Rec, Transition } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const key = Schema.String.check(
  Schema.makeFilter(name => {
    if (name === 'bad') throw new Error('cannot select key')
    if (name === 'other') throw Symbol('selector defect')
    return name !== 'ignored'
  }),
)
const value = Schema.Int.check(
  Schema.makeFilter(n => {
    if (n === 2) throw new Error('cannot check value')
    return true
  }),
)
const nullable = Schema.NullOr(Schema.Int)

it.each([Option.none(), Option.some(null), Option.some(4)])(
  'preserves the carried form when a sibling check throws %#',
  n => {
    const field = Schema.Option(nullable)
    const change = Transition.make({
      state: Schema.Struct({ bag: Schema.Struct({ n: field, v: value }) }),
      input: Schema.Struct({ bag: Schema.Struct({ n: field, v: Schema.Int }) }),
      apply: ({ state, input }) => [Transition.set(state.bag, input.bag)],
    })
    const state = { bag: { n: Option.some(1), v: 1 } }
    const given = { bag: { n, v: 2 } }
    const why = { _tag: 'Unreadable', stage: 'Written', at: [] }
    expect(Transition.step(change, state, given)).toMatchObject({ failure: { why } })
    expect(specStep(change, state, given, {})).toMatchObject({
      failure: { ...why, thrown: new Error('cannot check value') },
    })
  },
)

const to = Schema.Struct({ n: Schema.Option(nullable) })
const input = Schema.Struct({ bag: Schema.Record(Schema.String, Schema.Int), z: nullable })
const start = { bag: {}, to: { n: Option.some(1) } }

// Both inputs are valid. Only the destination can reject the key or its value.
const replace = (check: 'key' | 'value', first: 'bag' | 'to') =>
  Transition.make({
    state: Schema.Struct({
      bag: check === 'key' ? Schema.Record(key, Schema.Int) : Schema.Record(Schema.String, value),
      to,
    }),
    input,
    apply: ({ state, input }) => {
      const bag = Transition.set(state.bag, input.bag)
      const slot = Transition.set(state.to, Rec.make(to, { n: input.z }))
      return first === 'bag' ? [bag, slot] : [slot, bag]
    },
  })

const byKey = replace('key', 'bag')
const selection = { _tag: 'Evaluation', refusal: { reason: 'failed', at: 'key selection' } }
const absence = {
  _tag: 'Evaluation',
  refusal: { reason: 'ill-typed', at: 'write of null to "to"' },
}

it.each(['bad', 'other'])('a throwing selector refuses the replacement of %s', name => {
  const given = { bag: { good: 1, [name]: 2 }, z: 3 }
  expect(Transition.step(byKey, start, given)).toMatchObject({ failure: { why: selection } })
  expect(specStep(byKey, start, given, {})).toMatchObject({ failure: selection })
})

it('an ordinary exclusion still drops only the unselected field', () => {
  const given = { bag: { ignored: 2, good: 1 }, z: 3 }
  const { state } = Result.getOrThrow(Transition.step(byKey, start, given))
  expect(state).toStrictEqual({ bag: { good: 1 }, to: { n: Option.some(3) } })
  expect(Result.getOrThrow(specStep(byKey, start, given, {})).state).toStrictEqual(state)
})

it.each([
  ['key', 'bag', selection],
  ['key', 'to', absence],
  ['value', 'bag', absence],
  ['value', 'to', absence],
] as const)('a %s defect competes with ambiguous null when %s is first', (check, first, why) => {
  const given = { bag: { bad: 2 }, z: null }
  const change = replace(check, first)
  expect(Transition.step(change, start, given)).toMatchObject({ failure: { why } })
  expect(specStep(change, start, given, {})).toMatchObject({ failure: why })
})

it('a value check unnecessary for placement waits for written-state validation', () => {
  const given = { bag: { bad: 2 }, z: 3 }
  const change = replace('value', 'bag')
  expect(specStep(change, start, given, {})).toMatchObject({
    failure: { _tag: 'Unreadable', stage: 'Written', at: [] },
  })
  expect(Transition.step(change, start, given)).toMatchObject({
    failure: { why: { _tag: 'Unreadable', stage: 'Written', at: [] } },
  })
})
