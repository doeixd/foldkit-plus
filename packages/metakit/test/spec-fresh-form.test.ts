import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten } from './spec/held.js'
import { specStep } from './spec/step.js'
import { NotSpecified } from './spec/values.js'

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

const nullable = Schema.NullOr(int)
const slot = Schema.Option(nullable)
const pair = Transition.contract({
  state: Schema.Struct({}),
  input: Schema.Struct({ a: nullable, z: nullable }),
})
const bothNull = { a: null, z: null }

for (const [declaration, at, schema] of [
  ['az', 'write', Schema.TaggedStruct('Sent', { a: int, z: slot })],
  ['za', 'write', Schema.TaggedStruct('Sent', { z: slot, a: int })],
  ['az', 'write of null', Schema.TaggedStruct('Sent', { a: slot, z: int })],
  ['za', 'write of null', Schema.TaggedStruct('Sent', { z: int, a: slot })],
  [
    'indexed a',
    'write of null',
    Schema.StructWithRest(Schema.TaggedStruct('Sent', { z: int }), [
      Schema.Record(Schema.String.check(Schema.isPattern(/^a$/)), slot),
    ]),
  ],
  [
    'indexed z',
    'write',
    Schema.StructWithRest(Schema.TaggedStruct('Sent', { a: int }), [
      Schema.Record(Schema.String.check(Schema.isPattern(/^z$/)), slot),
    ]),
  ],
] as const) {
  const indexed = declaration.startsWith('indexed')
  for (const order of ['az', 'za']) {
    const send = pair.emits(schema).implement({
      apply: () => [],
      // @ts-expect-error One nullable input targets an Int. Exercise the refusal a JS caller sees.
      emits: ({ input: { a, z } }) => [
        Transition.emit('Sent', order === 'az' ? { a, z } : { z, a }),
      ],
    })
    const label = `declared ${declaration}, supplied ${order}, a fails at ${at}`
    it(`reports the placement failure at a (${label})`, () => {
      const why = { _tag: 'Evaluation', refusal: { reason: 'ill-typed', at } }
      expect.soft(Transition.step(send, {}, bothNull)).toMatchObject({ failure: { why } })
      expect.soft(specStep(send, {}, bothNull, {})).toMatchObject({ failure: why })
      if (indexed) {
        expect(() => Compile.transition(send)).toThrow(
          'an emitted record whose whole check has no plain form',
        )
      } else {
        expect(Compile.transition(send)({}, bothNull)).toMatchObject({ ok: false, why })
      }
    })

    it(`keeps construction order after converting a field (${label})`, () => {
      const given = { a: 1, z: 2 }
      const expected = at === 'write' ? { a: 1, z: Option.some(2) } : { a: Option.some(1), z: 2 }
      const check = (emitted: ReadonlyArray<unknown>) => {
        expect(emitted).toStrictEqual([{ _tag: 'Sent', ...expected }])
        expect(Object.keys(emitted[0]!)).toEqual(['_tag', ...order])
      }
      check(Result.getOrThrow(Transition.step(send, {}, given)).emitted)
      check(Result.getOrThrow(specStep(send, {}, given, {})).emitted)
      if (indexed) return
      const compiled = Compile.transition(send)({}, given)
      if (!compiled.ok) throw compiled.why
      check(compiled.emitted)
    })
  }
}

it('declines a symbol tie only when the competing refusals differ and no text key wins', () => {
  const first = Symbol('key')
  const second = Symbol('key')
  const both = { [first]: null, [second]: null }
  const conflict = { [first]: int, [second]: slot }
  expect(() => holdWritten([Schema.Struct(conflict).ast], both)).toThrow(NotSpecified)
  expect(holdWritten([Schema.Struct({ [first]: int, [second]: int }).ast], both)).toEqual(
    Result.fail('no absence'),
  )
  expect(holdWritten([Schema.Struct({ ...conflict, a: int }).ast], { ...both, a: null })).toEqual(
    Result.fail('no absence'),
  )
})
