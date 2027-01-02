import { Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, readWhole } from './spec/held.js'
import { specStep } from './support/specStep.js'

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

it('appends missing declarations after the supplied keys on a whole read', () => {
  const row = Schema.Struct({ a: int, m: Schema.optionalKey(int), z: int })
  const path = Path.from(Schema.Struct({ row })).row
  const given = { z: 2, a: 1 }
  for (const read of [
    Option.getOrThrow(Path.get(path, { row: given })),
    Result.getOrThrow(readWhole([row.ast], given)),
  ]) {
    expect(read).toStrictEqual({ z: 2, a: 1, m: null })
    expect(Object.keys(Object(read))).toEqual(['z', 'a', 'm'])
  }
})

const conflict = 'conflicting failures in symbol fields'

it('does not choose between two different reasons at the same write site', () => {
  const outer = Symbol('outer')
  const inner = Symbol('inner')
  const given = { [outer]: null, [inner]: { [outer]: null, [inner]: null } }
  const row = Schema.Struct({
    [outer]: int,
    [inner]: Schema.Struct({ [outer]: int, [inner]: slot }),
  })
  const send = Transition.contract({
    state: Schema.Struct({}),
    input: Schema.Struct({
      row: Schema.Struct({
        [outer]: nullable,
        [inner]: Schema.Struct({ [outer]: nullable, [inner]: nullable }),
      }),
    }),
  })
    .emits(Schema.TaggedStruct('Sent', { row }))
    .implement({
      apply: () => [],
      // @ts-expect-error Exercise two invalid placements from JS.
      emits: ({ input }) => [Transition.emit('Sent', { row: input.row })],
    })
  expect(holdWritten([row.ast], given)).toEqual(Result.fail('competing placements'))
  expect(Transition.step(send, {}, { row: given })).toMatchObject({
    failure: { why: { refusal: { at: 'write', detail: conflict } } },
  })
})

for (const [left, right] of [
  ['a', 'z'],
  ['z', 'a'],
  ['key', 'key'],
] as const) {
  const first = Symbol(left)
  const second = Symbol(right)
  const peer = Symbol('peer')
  const row = Schema.Struct({ [first]: nullable, [second]: nullable, [peer]: int, z: nullable })
  const emitRow = Transition.contract({ state: Schema.Struct({}), input: Schema.Struct({ row }) })
  const matching = Schema.Symbol.check(Schema.makeFilter(key => key === first))
  for (const [a, b, site] of [
    [int, int, 'write'],
    [slot, slot, 'write of null'],
    [int, slot, 'write'],
  ] as const) {
    for (const [order, target] of [
      ['forward', Schema.Struct({ [first]: a, [peer]: maybe, [second]: b, z: slot })],
      ['reverse', Schema.Struct({ [second]: b, [peer]: maybe, [first]: a, z: slot })],
      [
        'indexed',
        Schema.StructWithRest(Schema.Struct({ [second]: b, [peer]: maybe, z: slot }), [
          Schema.Record(matching, a),
        ]),
      ],
    ] as const) {
      const send = emitRow.emits(Schema.TaggedStruct('Sent', { row: target })).implement({
        apply: () => [],
        emits: ({ input }) => [Transition.emit('Sent', { row: input.row })],
      })
      const label = `${left}/${right}, ${a === b ? site : 'conflict'}, ${order}`
      it(`compares symbol failures after text, preserving successful peers (${label})`, () => {
        for (const reverseInput of [false, true]) {
          const given = (x: number | null, y: number | null, z: number | null) => ({
            row: reverseInput
              ? { [second]: y, [peer]: 9, [first]: x, z }
              : { [first]: x, [peer]: 9, [second]: y, z },
          })
          for (const [z, at] of [
            [1, site],
            [null, 'write of null'],
          ] as const) {
            const input = given(null, null, z)
            const why = { _tag: 'Evaluation', refusal: { reason: 'ill-typed', at } }
            const native = Transition.step(send, {}, input)
            expect.soft(native).toMatchObject({ failure: { why } })
            if (a !== b && z !== null)
              expect(native).toMatchObject({ failure: { why: { refusal: { detail: conflict } } } })
            expect.soft(specStep(send, {}, input, {})).toMatchObject({ failure: why })
          }
          const input = given(3, 4, 1)
          const expected = {
            [first]: a === int ? 3 : Option.some(3),
            [second]: b === int ? 4 : Option.some(4),
            [peer]: Option.some(9),
            z: Option.some(1),
          }
          for (const { emitted } of [
            Result.getOrThrow(Transition.step(send, {}, input)),
            Result.getOrThrow(specStep(send, {}, input, {})),
          ]) {
            expect(emitted).toStrictEqual([{ _tag: 'Sent', row: expected }])
            const stored = Object.getOwnPropertyDescriptor(emitted[0], 'row')?.value
            expect(Reflect.ownKeys(stored)).toEqual(Reflect.ownKeys(input.row))
          }
        }
      })
    }
  }
}
