import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten } from './spec/held.js'
import { specStep } from './spec/step.js'

const int = Schema.Int
const maybe = Schema.Option(int)
const input = Schema.Struct({ n: int })
const base = Transition.contract({ state: Schema.Struct({}), input })

for (const [order, field] of [
  ['bare first', Schema.Union([int, maybe])],
  ['Option first', Schema.Union([maybe, int])],
] as const) {
  const send = base.emits(Schema.TaggedStruct('Sent', { value: field })).implement({
    apply: () => [],
    emits: ({ input }) => [Transition.emit('Sent', { value: input.n })],
  })
  it(`emits the bare value at a fresh place with both forms available (${order})`, () => {
    const given = { n: 1 }
    const expected = [{ _tag: 'Sent', value: 1 }]
    expect(Result.getOrThrow(Transition.step(send, {}, given)).emitted).toStrictEqual(expected)
    expect(Result.getOrThrow(specStep(send, {}, given, {})).emitted).toStrictEqual(expected)
  })

  it(`declines an ambiguous Option write at compilation (${order})`, () => {
    expect(() => Compile.transition(send)).toThrow(
      'a write to an ambiguous union holding an Option',
    )
  })

  it(`keeps a compatible stored form over the fresh default (${order})`, () => {
    const at = [field.ast]
    const wrapped = Option.some(1)
    expect(holdWritten(at, 1, Option.some(Option.none()))).toEqual(
      Result.succeed(Option.some(wrapped)),
    )
    expect(holdWritten(at, 1, Option.some(2))).toEqual(Result.succeed(Option.some(1)))
    expect(holdWritten(at, wrapped)).toEqual(Result.succeed(Option.some(wrapped)))
  })
}
