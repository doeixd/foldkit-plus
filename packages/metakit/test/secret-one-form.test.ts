/**
 * A secret in a live value is a `Redacted`, with its content or without it, and
 * nothing else is one: not a record that spells the marker, nor the exported
 * `REDACTED_MARKER` itself. What a history writes can be read back, or is refused
 * when it is written, and a refusal shows no value and no key that is data.
 *
 * `pnpm mutate packages/metakit/test/secret-one-form.mutations.ts`.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import { encodeState, encodeWriteWire } from '../src/historyEntryEncode.js'
import { escapeWireValue } from '../src/historyEscape.js'
import { buildHistoryValueCodec } from '../src/historyRedact.js'
import { misplacedSecret } from '../src/historySecretsWritten.js'
import { decodeWriteWire } from '../src/historyValueCodec.js'
import { isStandIn } from '../src/redactedStandIn.js'
import type { ObservedWrite } from '../src/transitionObserveSchema.js'

const SENTINEL = 'S3NTINEL'
const ID = 'metakit/Redacted'
const LIMITS = { maxBytes: 1_000_000, maxDepth: 200 } as const
const run = Effect.runPromise
const Red = Schema.Redacted(Schema.String)
const live = () => Redacted.make(SENTINEL)
const Tagged = Schema.Struct({ _id: Schema.String })
const Counter = Schema.Struct({ n: Schema.Int })
const counter = Machine.make({
  state: Counter,
  transitions: {
    Add: Transition.make({
      state: Counter,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    }),
  },
})

/** Data that spells each envelope a history writes. */
const envelopes = [
  { _id: ID },
  { _id: 'metakit/Undefined' },
  { _id: 'metakit/NonFinite', value: 'NaN' },
  { _id: 'metakit/Escape', value: { _id: ID } },
  { _id: 'metakit/Escape', value: { _id: 'metakit/Undefined' } },
]
const Data = Schema.Union([
  Schema.Struct({ _id: Schema.String, value: Schema.Union([Schema.String, Tagged]) }),
  Tagged,
])

const throughText = (at: Schema.Top, value: unknown) => {
  const { ast } = Schema.Struct({ at })
  const wire = encodeWriteWire(ast, { kind: 'path', path: ['at'], value })
  const text = JSON.stringify(wire)
  const read: ObservedWrite = JSON.parse(text)
  return { text, read: Result.map(decodeWriteWire(ast, read), w => ('value' in w ? w.value : w)) }
}

describe('data is no secret, however it is spelled', () => {
  const Held = Schema.Struct({ held: Schema.Union([Schema.NullOr(Red), Tagged]) })
  const machine = Machine.make({
    state: Held,
    transitions: {
      Take: Transition.make({ state: Held, input: Held, apply: () => [] }),
    },
  })

  it('the exported marker, in a write a caller authored', async () => {
    const authored = History.author(machine, { held: null })
      .send(
        machine.transitions.Take,
        { held: History.REDACTED_MARKER },
        History.Expect.exact({
          _tag: 'Admitted',
          writes: [{ kind: 'path', path: ['held'], value: History.REDACTED_MARKER }],
          emitted: [],
        }),
      )
      .done()
    const read = await run(
      Effect.flatMap(History.encode(machine, authored), text =>
        History.decode(machine, text, LIMITS),
      ),
    )
    expect(read.entries).toMatchObject([
      {
        command: { input: { held: { _id: ID } } },
        expect: { outcome: { writes: [{ value: { _id: ID } }] } },
      },
    ])
  })

  it('a command that spells the marker is run again, not passed over as one that held a secret', async () => {
    const begun = Result.getOrThrow(History.recording(machine, { held: { _id: ID } }))
    const { recording } = Result.getOrThrow(
      History.record(begun, { _tag: 'Take', input: { held: { _id: ID } } }),
    )
    const checked = await run(
      Effect.flatMap(History.finish(recording), history =>
        History.verify(machine, history, History.runner),
      ),
    )
    expect(checked.run._tag).toBe('Agreed')
  })

  it.each(envelopes)('%j, written by a step that writes a secret too', async data => {
    const State = Schema.Struct({ pin: Schema.NullOr(Red), data: Schema.NullOr(Data) })
    const both = Machine.make({
      state: State,
      transitions: {
        Put: Transition.make({
          state: State,
          input: State,
          apply: ({ state, input }) => [
            Transition.set(state.pin, input.pin),
            Transition.set(state.data, input.data),
          ],
        }),
      },
    })
    const writesOf = async (pin: Redacted.Redacted | null) => {
      const begun = Result.getOrThrow(History.recording(both, { pin: null, data: null }))
      const { recording } = Result.getOrThrow(
        History.record(begun, { _tag: 'Put', input: { pin, data } }),
      )
      const recorded = recording.entries[0]!.outcome
      const text = await run(
        Effect.flatMap(History.finish(recording), history => History.encode(both, history)),
      )
      expect(text).not.toContain(SENTINEL)
      const read = await run(History.decode(both, text, LIMITS))
      return { recorded, read }
    }
    const plain = await writesOf(null)
    const secret = await writesOf(live())
    // The step that writes no secret records the write one way, live and read back.
    expect(plain.read.entries).toMatchObject([{ outcome: plain.recorded }])
    if (plain.recorded._tag !== 'Admitted') throw new Error('the step was refused')
    const [write] = plain.recorded.writes
    if (secret.recorded._tag !== 'Admitted') throw new Error('the step was refused')
    const [pin] = secret.recorded.writes
    expect(pin !== undefined && 'value' in pin && isStandIn(pin.value)).toBe(true)
    expect(secret.recorded).toMatchObject({ writes: [{ path: ['pin'] }, write] })
    // Read back, the write says the same of the secret as the one that was recorded.
    expect(secret.read.entries).toMatchObject([{ outcome: { writes: secret.recorded.writes } }])
    expect(Redacted.isRedacted(pin !== undefined && 'value' in pin && pin.value)).toBe(true)
  })

  it('a getter is read once, so what is escaped is what is written', () => {
    let reads = 0
    const wire = escapeWireValue({
      get _id() {
        reads += 1
        return reads === 1 ? ID : 'ok'
      },
    })
    expect(wire).toEqual({ _id: 'metakit/Escape', value: { _id: ID } })
    expect(reads).toBe(1)
  })
})

describe('what is written can be read back', () => {
  const inUnion = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('A'), pin: Schema.optionalKey(Red) }),
    Schema.Struct({ _tag: Schema.Literal('B'), pin: Schema.String }),
  ])

  it.each([
    ['itself', Schema.Struct({ pin: Schema.optionalKey(Red) }), ['pin']],
    ['in a union', Schema.Struct({ box: inUnion }), ['box', 'pin']],
    [
      'under a Suspend',
      Schema.Struct({ pin: Schema.optionalKey(Schema.suspend(() => Red)) }),
      ['pin'],
    ],
  ] as const)('a write that is a secret whose key may be left out, %s', (_, { ast }, path) => {
    const wire = encodeWriteWire(ast, { kind: 'path', path, value: live() })
    expect(wire).toEqual({ kind: 'path', path, value: { _id: ID } })
    const text: ObservedWrite = JSON.parse(JSON.stringify(wire))
    const read = Result.getOrThrow(decodeWriteWire(ast, text))
    expect('value' in read && isStandIn(read.value)).toBe(true)
    expect(encodeWriteWire(ast, read)).toEqual(wire)
  })

  it('data beside such a secret in a union is read as itself', () => {
    const { ast } = Schema.Struct({ box: inUnion })
    const wire = encodeWriteWire(ast, { kind: 'path', path: ['box', 'pin'], value: 'text' })
    expect(wire).toMatchObject({ value: 'text' })
  })

  it.each([
    [
      'two members of a oneOf take it',
      Schema.Union([Schema.Option(Red), Schema.Option(Tagged)], { mode: 'oneOf' }),
    ],
    ['a check refuses it', Schema.Option(Red).check(Schema.makeFilter(Option.isSome))],
  ])('a secret whose absence is no value, since %s, is refused in a write', (_, at) => {
    const written = Result.try(() => throughText(at, Option.some(live())))
    expect(Result.isFailure(written)).toBe(true)
    expect(String(written)).not.toContain(SENTINEL)
  })

  it('a secret in a record no Schema reads is refused, wherever it is', () => {
    for (const value of [live(), { pin: live() }, [Option.some(live())]]) {
      expect(() => escapeWireValue(value)).toThrow('a secret no Schema declares')
    }
    expect(escapeWireValue({ a: Option.some(1), b: Option.none() })).toEqual({
      a: { _tag: 'Some', value: 1 },
      b: { _tag: 'None' },
    })
  })

  it.each([
    ['a record', Schema.Record(Schema.Symbol, Schema.String)],
    ['a record of either', Schema.Record(Schema.Union([Schema.String, Schema.Symbol]), Schema.Int)],
    ['a field', Schema.Struct({ [Symbol.for('k')]: Schema.String })],
  ])('%s under a symbol has no codec', (_, schema) => {
    const built = buildHistoryValueCodec(schema, 'state')
    expect(Result.isFailure(built) && built.failure.reason).toBe('symbol-key')
  })

  it('a value under a symbol is refused, not left out', async () => {
    const message = { a: 1, [Symbol.for('k')]: 'lost' }
    expect(() => escapeWireValue(message)).toThrow('a symbol key')
    const start = { n: 0, [Symbol.for('k')]: 'lost' }
    const written = await run(
      Effect.result(History.encode(counter, History.author(counter, start).done())),
    )
    expect(Result.isFailure(written)).toBe(true)
    expect(Result.isFailure(await run(Effect.result(encodeState(Counter, start))))).toBe(true)
  })
})

describe('a refusal shows no value and no key that is data', () => {
  it('a key that spells a field declared elsewhere is not shown', () => {
    const { ast } = Schema.Struct({
      email: Schema.String,
      byUser: Schema.Record(Schema.String, Schema.Option(Red)),
    })
    const held = { email: 'x', byUser: { email: Option.some(live()) } }
    const wire = { email: 'x', byUser: { email: { _tag: 'Some', value: 'x' } } }
    expect(misplacedSecret(held, wire, ast)).toEqual(Option.some('byUser.*.value'))
  })

  it('a secret is not taken for the value under the symbol of its name', () => {
    const { ast } = Schema.Struct({ 'Symbol(k)': Schema.NullOr(Red) })
    const held = { 'Symbol(k)': live(), [Symbol.for('k')]: 'plain' }
    expect(misplacedSecret(held, { 'Symbol(k)': 'plain' }, ast)).toEqual(Option.some('Symbol(k)'))
  })

  it('an unknown envelope is refused without its name, and a write place without its keys', async () => {
    const authored = History.author(counter, { n: 0 })
      .sendRaw({ message: { a: 1 } }, History.Expect.refused('UnknownMessage'))
      .send(
        counter.transitions.Add,
        {},
        History.Expect.exact({
          _tag: 'Admitted',
          writes: [{ kind: 'path', path: ['n'], value: 1 }],
          emitted: [],
        }),
      )
      .done()
    const text = await run(History.encode(counter, authored))
    for (const [from, to] of [
      ['{"a":1}', '{"_id":"metakit/S3NTINEL"}'],
      ['"path":["n"]', '"path":["S3NTINEL"]'],
    ] as const) {
      expect(text).toContain(from)
      const refused = await run(
        Effect.flip(History.decode(counter, text.replace(from, to), LIMITS)),
      )
      expect(refused.detail).toMatch(/envelope|write place/)
      expect(String(refused)).not.toContain(SENTINEL)
    }
  })

  it.each([
    ['a map', Schema.ReadonlyMap(Schema.Unknown, Schema.String)],
    ['a map in a map', Schema.ReadonlyMap(Schema.ReadonlyMap(Schema.Any, Schema.Int), Schema.Int)],
  ])('%s whose key could hold a secret has no codec', (_, schema) => {
    const built = buildHistoryValueCodec(schema, 'state')
    expect(Result.isFailure(built) && built.failure.reason).toBe('unguarded-dynamic')
  })
})
