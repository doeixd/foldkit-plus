import { Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const rows = Schema.Array(
  Schema.Struct({ a: Schema.optionalKey(Schema.Int), note: Schema.Option(Schema.Int) }),
)
const state = Schema.Struct({ n: Schema.Int, at: Schema.NullOr(Schema.Int), rows })
const Moved = Schema.TaggedStruct('Moved', {
  at: Schema.UndefinedOr(Schema.Int),
  note: Schema.Option(Schema.Int),
  spare: Schema.optionalKey(Schema.Int),
  rows,
})
const input = Schema.Struct({})
const placed = Transition.contract({ state, input })
  .emits(Moved)
  .implement({
    apply: ({ state }) => [Transition.set(state.n, 1)],
    emits: ({ state }) => [
      Transition.emit('Moved', { at: state.at, note: state.at, spare: state.at, rows: state.rows }),
    ],
  })
const logical = Transition.make({
  state,
  input,
  apply: ({ state }) => [Transition.set(state.n, 1)],
  emits: ({ state }) => [Transition.emit('Moved', { at: state.at, rows: state.rows })],
})
const machine = Machine.make({ state, transitions: { Move: placed } })
const items = [{ note: Option.none<number>() }, { note: Option.some(2), a: 1 }]
const absent = { _tag: 'Moved', at: undefined, note: Option.none(), rows: items }
const read = {
  _tag: 'Moved',
  at: null,
  rows: [
    { note: null, a: null },
    { note: 2, a: 1 },
  ],
}

it('decodes stepped values even where the field codec reads text', () => {
  const Amount = Schema.Struct({ amount: Schema.NumberFromString })
  const Seen = Schema.TaggedStruct('Seen', { amount: Schema.NumberFromString })
  const base = Transition.contract({ state, input: Amount })
  const send = {
    apply: () => [],
    emits: ({
      input,
    }: Transition.TransitionPaths<
      typeof state.Type,
      typeof Amount.Type,
      Transition.NoSupplied
    >) => [Transition.emit('Seen', { amount: input.amount })],
  }
  for (const step of [base.implement(send), base.emits(Seen).implement(send)]) {
    const record = Result.getOrThrow(
      Transition.step(step, { n: 0, at: null, rows: [] }, { amount: 3 }),
    ).emitted[0]
    expect(record).toStrictEqual({ _tag: 'Seen', amount: 3 })
    const schema = Machine.records(step)
    expect(Schema.decodeUnknownSync(schema)(record)).toStrictEqual(record)
    expect(Schema.decodeUnknownSync(schema.cases.Seen)(record)).toStrictEqual(record)
  }
})

it('keeps both declared and logical shapes under a shared emitted tag', () => {
  const Logical = Machine.records(logical)
  const mixed = Transition.assemble<
    typeof state.Type,
    typeof input.Type,
    typeof Moved.Type | typeof Logical.Type
  >({ ...placed, emits: [...placed.emits, ...logical.emits] })
  const schema = Machine.records(mixed)
  for (const record of [absent, read]) {
    expect(Schema.is(schema)(record)).toBe(true)
    expect(Schema.is(schema.cases.Moved)(record)).toBe(true)
  }
  expect(Schema.is(Logical)(absent)).toBe(false)
  expect(Schema.is(Machine.records(placed))(read)).toBe(false)
})

it('compares a declared negative zero as stored even where the step reads zero', async () => {
  const history = History.author(machine, { n: 0, at: 0, rows: items })
    .send(
      machine.transitions.Move,
      {},
      History.Expect.admitted({
        emitted: [{ _tag: 'Moved', at: -0, spare: 0, note: Option.some(0), rows: items }],
      }),
    )
    .done()
  const text = await Effect.runPromise(History.encode(machine, history))
  const held = await Effect.runPromise(
    History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }),
  )
  const replay = await Effect.runPromise(History.verify(machine, held, History.runner))
  expect(replay.run).toMatchObject({ _tag: 'Differs', fields: [{ _tag: 'Emitted', index: 0 }] })
})

it.each([
  [null, absent],
  [3, { _tag: 'Moved', at: 3, note: Option.some(3), spare: 3, rows: items }],
] as const)(
  'round-trips the stored record with at = %s through a verified history',
  async (at, record) => {
    const begun = Result.getOrThrow(History.recording(machine, { n: 0, at, rows: items }))
    const { recording } = Result.getOrThrow(History.record(begun, { _tag: 'Move', input: {} }))
    const text = await Effect.runPromise(
      History.encode(machine, await Effect.runPromise(History.finish(recording))),
    )
    const held = await Effect.runPromise(
      History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }),
    )
    if (held._tag !== 'Recorded') throw new Error('expected a recorded history')
    const { outcome } = held.entries[0]!
    if (outcome._tag !== 'Admitted') throw new Error('expected Move to be admitted')
    expect(outcome.emitted).toStrictEqual([record])
    const replay = await Effect.runPromise(History.verify(machine, held, History.runner))
    expect(replay.run).toMatchObject({ _tag: 'Agreed', fidelity: 'full', compared: 1 })
  },
)
