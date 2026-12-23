/**
 * The bytes of an encoded history, pinned: an authored and a recorded one,
 * with every kind of command and outcome. Stored histories and their hashes
 * are these bytes, so a change here is a new format, never a refactor.
 */
import { createHash } from 'node:crypto'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import { decodeRecordedEntry } from '../src/historyEntryDecode.js'
import { decodeState } from '../src/historyValueCodec.js'
import { encodeRecordedEntry, encodeState } from '../src/historyEntryEncode.js'
import * as Machine from '../src/machine.js'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'

const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const State = Schema.Struct({
  count: Schema.Number,
  at: Schema.Date,
  note: Schema.optionalKey(Schema.String),
  secret: Schema.Option(Schema.Redacted(Schema.String)),
  rows: Arr.keyed(Row, r => r.id),
})

const machine = Machine.make({
  state: State,
  transitions: {
    Add: Transition.make({
      state: State,
      input: Schema.Struct({ by: Schema.Number }),
      when: ({ input }) => Ord.lte(input.by, 10),
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
      emits: ({ input }) => [Transition.emit('Added', { by: input.by })],
    }),
    Hide: Transition.make({
      state: State,
      input: Schema.Struct({ secret: Schema.Option(Schema.Redacted(Schema.String)) }),
      apply: ({ state, input }) => [Transition.set(state.secret, input.secret)],
    }),
    Note: Transition.make({
      state: State,
      input: Schema.Struct({ note: Schema.String, at: Schema.Date }),
      apply: ({ state, input }) => [
        Transition.set(state.note, input.note),
        Transition.set(state.at, input.at),
      ],
    }),
    Put: Transition.make({
      state: State,
      input: Schema.Struct({ rows: Arr.keyed(Row, r => r.id) }),
      apply: ({ state, input }) => [Transition.set(state.rows, input.rows)],
    }),
  },
})

const rowsOf = (rows: ReadonlyArray<typeof Row.Type>) =>
  Schema.decodeUnknownSync(State.fields.rows)(rows)

const start = {
  count: -0,
  at: new Date(0),
  secret: Option.some(Redacted.make('first')),
  rows: rowsOf([{ id: 'a', qty: 1 }]),
}

const messages: ReadonlyArray<unknown> = [
  { _tag: 'Add', input: { by: 2.5 } },
  { _tag: 'Add', input: { by: 11 } },
  { _tag: 'Add', input: { by: 'two' } },
  { _tag: 'Gone', input: {} },
  { _tag: 'Hide', input: { secret: Option.some(Redacted.make('second')) } },
  { _tag: 'Note', input: { note: 'a line', at: new Date(1000) } },
  {
    _tag: 'Put',
    input: {
      rows: rowsOf([
        { id: 'b', qty: 2 },
        { id: 'a', qty: 3 },
      ]),
    },
  },
]

const recorded = () => {
  let rec = Result.getOrThrow(History.recording(machine, start))
  for (const message of messages) rec = Result.getOrThrow(History.record(rec, message)).recording
  return Effect.runSync(History.finish(rec))
}

const authored = () =>
  History.author(machine, start)
    .invariant(state => Ord.lte(state.count, 10))
    .send(
      machine.transitions.Add,
      { by: 1 },
      History.Expect.admitted(({ next }) => Eq.is(next.count, 1)),
    )
    .send(machine.transitions.Add, { by: 20 }, History.Expect.refused(History.WhyWire.cases.Guard))
    .done()

const digestOf = (text: string) => createHash('sha256').update(text).digest('hex')

describe('the bytes of an encoded history', () => {
  it('of a recorded one', () => {
    const text = Effect.runSync(History.encode(machine, recorded()))
    expect(text).not.toContain('second')
    expect([text.length, digestOf(text)]).toEqual([
      2186,
      '05558aa5ed0c26102d1f081359123085d9cfad8cf85ef22f30ca24aa536f2c7d',
    ])
  })

  it('of an authored one', () => {
    const text = Effect.runSync(History.encode(machine, authored()))
    expect([text.length, digestOf(text)]).toEqual([
      990,
      '53d23597f019ec6cfc8a8e377c0e63bd3eddbee7eb1e6cc676b52d360a91f791',
    ])
  })

  describe('whose expression another codec version wrote is refused, and says what to do', () => {
    const limits = { maxBytes: 100_000, maxDepth: 64 }
    const VERSION = '"codecVersion":4'
    const atMostTen = authored().invariants[0]!
    const broken = () =>
      Effect.runSync(
        History.witnessTrace(
          machine,
          start,
          [6, 6].map(by => ({
            _tag: 'Sent' as const,
            arm: 'Add' as const,
            input: { by },
            supplied: {},
          })),
          { _tag: 'Predicate', expr: atMostTen },
        ),
      )
    // Every place a history's text holds an expression in, in the order it is written.
    it.each([
      ['an authored one, in an invariant', authored, 1, 2],
      ['an authored one, in what an entry expects', authored, 2, 2],
      ['a witness, in the predicate it breaks', broken, 1, 1],
    ] as const)('%s', (_name, make, at, places) => {
      const text = Effect.runSync(History.encode(machine, make()))
      expect(Effect.runSync(History.decode(machine, text, limits))._tag).toBe(make()._tag)
      const parts = text.split(VERSION)
      expect(parts).toHaveLength(places + 1)
      const older = [parts.slice(0, at), parts.slice(at)]
        .map(each => each.join(VERSION))
        .join('"codecVersion":3')
      const refused = Effect.runSync(Effect.flip(History.decode(machine, older, limits)))
      expect(refused).toMatchObject({ _tag: 'HistoryDecodeError', phase: 'expr' })
      expect(refused.message).toContain('unsupported codecVersion 3; expected 4')
      expect(refused.message).toContain('or the history that holds it, again')
    })

    it('and a recorded one holds none', () => {
      expect(Effect.runSync(History.encode(machine, recorded()))).not.toContain('codecVersion')
    })
  })

  it('and of a recorded one decoded, whose secrets are then absent', () => {
    const text = Effect.runSync(History.encode(machine, recorded()))
    const back = Effect.runSync(History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }))
    const again = Effect.runSync(History.encode(machine, back))
    expect(again).not.toContain('metakit/Redacted')
    expect([again.length, digestOf(again)]).toEqual([
      2081,
      '44477f3a43ac399e9e42d4d1b3faafdb7a8b39c70c89095f346b7671c50f2abe',
    ])
    expect(back._tag === 'Recorded' ? back.entries.map(e => e.outcome._tag) : []).toEqual([
      'Admitted',
      'Refused',
      'Refused',
      'Refused',
      'Admitted',
      'Admitted',
      'Admitted',
    ])
  })

  it('are the bytes its start and each entry give by themselves, and read back alike', () => {
    const history = recorded()
    const text = Effect.runSync(History.encode(machine, history))
    const wire = JSON.parse(text)
    const back = Effect.runSync(History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }))
    if (back._tag !== 'Recorded') throw new Error('a recorded history decodes as one')
    expect(Effect.runSync(encodeState(State, history.start))).toEqual(wire.start)
    expect(Effect.runSync(decodeState(State, wire.start))).toEqual(back.start)
    history.entries.forEach((entry, i) => {
      const one = Effect.runSync(encodeRecordedEntry(machine, 'host', entry, i))
      expect(one).toEqual(wire.entries[i])
      expect(Effect.runSync(decodeRecordedEntry(machine, 'host', one, i))).toEqual(back.entries[i])
    })
  })
})
