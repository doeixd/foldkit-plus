import { Rec, Transition } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten } from './spec/held.js'
import { specStep } from './support/specStep.js'

const nullable = Schema.NullOr(Schema.Int)
const slot = Schema.Option(nullable)
const row = Schema.Struct({ n: slot })
const input = Schema.Struct({ z: nullable })
const base = Transition.contract({ state: Schema.Struct({ to: row }), input })

it.each([
  ['null', slot],
  ['undefined', Schema.Option(Schema.UndefinedOr(Schema.Int))],
  ['another Option', Schema.Option(Schema.Option(Schema.Int))],
  ['null beside the Option', Schema.NullOr(slot)],
] as const)('a new list row cannot choose between None and %s', (_, field) => {
  const rows = Schema.Array(Schema.Struct({ n: field }))
  expect(holdWritten([rows.ast], [{ n: null }])).toEqual(Result.fail('ambiguous absence'))
})

it('an open payload does not spell a second absence', () => {
  for (const payload of [Schema.Int, Schema.Unknown, Schema.Json]) {
    expect(holdWritten([Schema.Option(payload).ast], null)).toEqual(
      Result.succeed(Option.some(Option.none())),
    )
  }
})

it('a constructed null refuses at the write even over an existing absence', () => {
  const change = base.implement({
    apply: ({ state, input }) => [Transition.set(state.to, Rec.make(row, { n: input.z }))],
  })
  for (const n of [Option.none(), Option.some(null), Option.some(1)]) {
    const start = { to: { n } }
    const refusal = { reason: 'ill-typed', at: 'write of null to "to"' }
    expect(Transition.step(change, start, { z: null })).toMatchObject({
      failure: { why: { _tag: 'Evaluation', refusal } },
    })
    expect(specStep(change, start, { z: null }, {})).toMatchObject({
      failure: { _tag: 'Evaluation', refusal: { _tag: 'Named', ...refusal } },
    })
    expect(Result.getOrThrow(specStep(change, start, { z: 3 }, {})).state).toStrictEqual({
      to: { n: Option.some(3) },
    })
  }
})

it('a declared emit places a constructed null before checking the record', () => {
  const send = base.emits(Schema.TaggedStruct('Sent', { to: row })).implement({
    apply: () => [],
    emits: ({ input }) => [Transition.emit('Sent', { to: Rec.make(row, { n: input.z }) })],
  })
  const start = { to: { n: Option.none() } }
  const refusal = { reason: 'ill-typed', at: 'write of null' }
  expect(Transition.step(send, start, { z: null })).toMatchObject({
    failure: { why: { _tag: 'Evaluation', refusal } },
  })
  expect(specStep(send, start, { z: null }, {})).toMatchObject({
    failure: { _tag: 'Evaluation', refusal: { _tag: 'Named', ...refusal } },
  })
})
