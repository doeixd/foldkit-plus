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
import { hashAny } from '../src/historyEncode.js'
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

/** `text` as format 1 has it: format 2 spells no value here another way, so only the header differs. */
const inFormat1 = (text: string) => {
  expect(text.split(`"${History.FORMAT}"`)).toHaveLength(2)
  return text.replace(`"${History.FORMAT}"`, '"metakit-history@1"')
}
/** The bytes of a history, held to those format 1 gave it. */
const pinned = (text: string) => [text.length, digestOf(inFormat1(text))]

describe('the bytes of an encoded history', () => {
  it('of a recorded one', () => {
    const text = Effect.runSync(History.encode(machine, recorded()))
    expect(text).not.toContain('second')
    expect(pinned(text)).toEqual([
      2186,
      '05558aa5ed0c26102d1f081359123085d9cfad8cf85ef22f30ca24aa536f2c7d',
    ])
  })

  it('of an authored one', () => {
    const text = Effect.runSync(History.encode(machine, authored()))
    expect(pinned(text)).toEqual([
      990,
      '06675115fc7969585a2eadbf290e414abced424c51eac0b64be78dead8d80875',
    ])
  })

  describe('whose expression another codec version wrote is refused, and says what to do', () => {
    const limits = { maxBytes: 100_000, maxDepth: 64 }
    const VERSION = '"codecVersion":5'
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
        .join('"codecVersion":4')
      const refused = Effect.runSync(Effect.flip(History.decode(machine, older, limits)))
      expect(refused).toMatchObject({ _tag: 'HistoryDecodeError', phase: 'expr' })
      expect(refused.message).toContain('unsupported codecVersion 4; expected 5')
      expect(refused.message).toContain('or the history that holds it, again')
    })

    it('and a recorded one holds none', () => {
      expect(Effect.runSync(History.encode(machine, recorded()))).not.toContain('codecVersion')
    })
  })

  it('and of a recorded one decoded, whose writes alone still say where a secret was', () => {
    const text = Effect.runSync(History.encode(machine, recorded()))
    const back = Effect.runSync(History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 }))
    const again = Effect.runSync(History.encode(machine, back))
    const secrets = (json: string) =>
      JSON.parse(json).entries.map((entry: object) =>
        Object.entries(entry).flatMap(([part, held]) =>
          JSON.stringify(held).includes('metakit/Redacted') ? [part] : [],
        ),
      )
    expect(secrets(again)).toEqual(
      secrets(text).map((parts: ReadonlyArray<string>) => parts.filter(part => part !== 'command')),
    )
    expect(secrets(again).flat()).toContain('outcome')
    expect(pinned(again)).toEqual([
      2116,
      '1c460e47e9bcfcca155026ee5ef30f713dcbaa56a29ae2473d0a52e095987f16',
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

  it.each([
    ['a recorded one', recorded],
    ['an authored one', authored],
  ] as const)(
    'of %s in format 1 are read and written as they were, with the hash they had',
    (_name, make) => {
      const limits = { maxBytes: 100_000, maxDepth: 64 }
      const text = Effect.runSync(History.encode(machine, make()))
      const old = inFormat1(text)
      const read = Effect.runSync(History.decode(machine, old, limits))
      const now = Effect.runSync(History.decode(machine, text, limits))
      expect(read.format).toBe('metakit-history@1')
      expect(read.start).toEqual(now.start)
      const again = Effect.runSync(History.encode(machine, read))
      expect(again).toBe(inFormat1(Effect.runSync(History.encode(machine, now))))
      expect(Effect.runSync(hashAny(machine, read))).not.toBe(Effect.runSync(hashAny(machine, now)))
    },
  )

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
