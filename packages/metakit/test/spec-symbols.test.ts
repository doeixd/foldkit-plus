import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { specStep } from './support/specStep.js'
import { snapshot, holdWritten, outOfForm, readWhole } from './spec/held.js'

const a = Symbol('slot')
const b = Symbol('slot')
const extra = Symbol('slot')

it('reads declared symbols by identity, including an absent field and a non-callable iterator', () => {
  const place = Schema.Struct({
    [a]: Schema.Option(Schema.String),
    [b]: Schema.optionalKey(Schema.Int),
    [Symbol.iterator]: Schema.Int,
  })
  const input = { [a]: Option.some('\ud800'), [extra]: 4, [Symbol.iterator]: 9 }
  const result = Result.getOrThrow(
    readWhole([place.ast], Result.getOrThrow(snapshot()(place, input))),
  )
  expect(Object.getOwnPropertyDescriptor(result, Symbol.iterator)?.value).toBe(9)
  expect(Object.getOwnPropertyDescriptor(result, a)?.value).toBe('\ufffd')
  expect(Object.getOwnPropertyDescriptor(result, b)?.value).toBeNull()
  expect(Object.getOwnPropertyDescriptor(result, extra)).toBeUndefined()
})

it('a union chooses and writes the member declaring the supplied symbol', () => {
  const place = [
    Schema.Union([
      Schema.Struct({ [a]: Schema.optionalKey(Schema.Int) }),
      Schema.Struct({ [b]: Schema.optionalKey(Schema.Option(Schema.Int)) }),
    ]).ast,
  ]
  const read = Result.getOrThrow(readWhole(place, { [b]: Option.some(3) }))
  expect(read).toStrictEqual({ [b]: 3 })
  expect(Result.getOrThrow(holdWritten(place, { [b]: 3, [extra]: 4 }))).toStrictEqual(
    Option.some({ [b]: Option.some(3) }),
  )
})

it('a whole self-copy repairs text under a symbol and reuses a normalized record', () => {
  const place = [Schema.Struct({ [a]: Schema.Option(Schema.String) }).ast]
  const copy = (value: unknown) => {
    const read = Result.getOrThrow(readWhole(place, value))
    return Option.getOrThrow(Result.getOrThrow(holdWritten(place, read, Option.some(value))))
  }
  const repaired = copy({ [a]: Option.some('\ud800') })
  expect(repaired).toStrictEqual({ [a]: Option.some('\ufffd') })
  expect(copy(repaired)).toBe(repaired)
})

it('changing a nested field retains symbol siblings at every level', () => {
  const state = Schema.Struct({
    [a]: Schema.Int,
    inner: Schema.Struct({ [b]: Schema.Option(Schema.Int), n: Schema.Int }),
  })
  const update = Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.inner.n, 7)],
  })
  const start = { [a]: 1, inner: { [b]: Option.some(2), n: 3 } }
  const after = Result.getOrThrow(specStep(update, start, {}, {}))
  expect(after.state).toStrictEqual({ [a]: 1, inner: { [b]: Option.some(2), n: 7 } })
})

it('checks declared form under a symbol even where a struct accepts an Option', () => {
  const state = Schema.Struct({ [a]: Schema.Struct({ n: Schema.optionalKey(Schema.Int) }) })
  const held = { [a]: Option.some(3) }
  expect(Schema.is(state)(held)).toBe(true)
  expect(Option.getOrThrow(outOfForm(state.ast, held))).toMatchObject([{ _tag: 'Field' }])
})
