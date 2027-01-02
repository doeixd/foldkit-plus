/**
 * JSON has one `null` for a null and an `undefined`. A place that takes both keeps them apart
 * in the text of a history and of a journal, and a text written before means what it meant.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { buildHistoryValueCodec } from '../src/historyRedact.js'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const LIMITS = { maxBytes: 100_000, maxDepth: 64 }
const NULL = { _id: 'metakit/Null' }
const UNDEFINED = { _id: 'metakit/Undefined' }
const X = Schema.String
const Secret = Schema.Redacted(Schema.String)

/** The codec of `value` under a key. */
const codecOf = (value: Schema.Top) =>
  Result.getOrThrow(buildHistoryValueCodec(Schema.Struct({ v: value }), ''))
const written = (value: Schema.Top, held: unknown) =>
  Schema.encodeUnknownSync(codecOf(value))({ v: held })
const read = (value: Schema.Top, wire: unknown) =>
  Schema.decodeUnknownResult(codecOf(value))({ v: wire })

interface Node {
  readonly next: Node | null | undefined
}
const Recursive: Schema.Codec<Node> = Schema.Struct({
  next: Schema.NullOr(Schema.UndefinedOr(Schema.suspend(() => Recursive))),
})

/** Each Schema, and what a bare `null` was always read as under it. */
const unions: ReadonlyArray<readonly [string, Schema.Top, null | undefined]> = [
  ['null first', Schema.Union([Schema.Null, Schema.Undefined, X]), null],
  ['undefined first', Schema.Union([Schema.Undefined, Schema.Null, X]), undefined],
  ['undefined first, inside', Schema.NullOr(Schema.UndefinedOr(X)), undefined],
  ['null first, inside', Schema.UndefinedOr(Schema.NullOr(X)), null],
  [
    'a union inside that takes both, the other way round',
    Schema.Union([Schema.Null, Schema.Union([Schema.Undefined, Schema.Null, X])]),
    null,
  ],
  [
    'suspended',
    Schema.Union([Schema.Undefined, Schema.suspend(() => Schema.NullOr(X))]),
    undefined,
  ],
  ['void', Schema.NullOr(Schema.Void), undefined],
  ['beside a secret', Schema.UndefinedOr(Schema.NullOr(Secret)), null],
  [
    'a member whose check refuses the first',
    Schema.Union([
      Schema.UndefinedOr(X).check(Schema.makeFilter(u => u !== undefined)),
      Schema.Null,
      Schema.Undefined,
    ]),
    null,
  ],
]

describe('a place that takes a null and an undefined', () => {
  it.each(unions)(
    'gives each back, and writes the one a null always meant bare: %s',
    (_, S, bare) => {
      for (const held of [null, undefined]) {
        const wire = written(S, held)
        const form = held === bare ? null : held === null ? NULL : UNDEFINED
        expect(wire).toEqual({ v: form })
        expect(Result.getOrThrow(read(S, form))).toStrictEqual({ v: held })
      }
    },
  )

  it.each(unions)(
    'has one text for each: the envelope of the bare one is refused: %s',
    (_, S, bare) => {
      expect(Result.isFailure(read(S, bare === null ? NULL : UNDEFINED))).toBe(true)
    },
  )

  it('writes both as envelopes where a bare null was read as neither', () => {
    const S = Schema.Union([Schema.Null, Schema.Undefined, X], { mode: 'oneOf' })
    for (const [held, form] of [
      [null, NULL],
      [undefined, UNDEFINED],
    ] as const) {
      expect(written(S, held)).toEqual({ v: form })
      expect(Result.getOrThrow(read(S, form))).toStrictEqual({ v: held })
    }
    expect(Result.isFailure(read(S, null))).toBe(true)
  })

  it.each([
    ['a null only', Schema.NullOr(X)],
    ['an undefined only', Schema.UndefinedOr(X)],
    ['neither', X],
    ['any record', Schema.Struct({})],
  ])('is the only one an envelope is read at: %s', (_, S) => {
    for (const wire of [NULL, UNDEFINED]) expect(Result.isFailure(read(S, wire))).toBe(true)
  })

  it.each([
    ['optionalKey', Schema.optionalKey(Schema.NullOr(Schema.UndefinedOr(X)))],
    ['optional', Schema.optional(Schema.NullOr(X))],
  ])('is not a key left out: %s', (_, S) => {
    const codec = codecOf(S)
    const held = [{}, { v: undefined }, { v: null }]
    const texts = held.map(each => JSON.stringify(Schema.encodeUnknownSync(codec)(each)))
    expect(new Set(texts).size).toBe(3)
    for (const [i, text] of texts.entries()) {
      expect(Schema.decodeUnknownSync(codec)(JSON.parse(text))).toStrictEqual(held[i])
    }
  })

  it('may be in an Option, a list, a map and a Schema that holds itself', () => {
    const Both = Schema.NullOr(Schema.UndefinedOr(X))
    const both = [null, undefined, 'a']
    for (const [S, held] of [
      [Schema.Array(Both), both],
      [
        Schema.ReadonlyMap(X, Both),
        new Map([
          ['a', null],
          ['b', undefined],
        ]),
      ],
      [Schema.Option(Both), Option.some(null)],
      [Schema.Option(Both), Option.some(undefined)],
      [Recursive, { next: { next: null } }],
      [Recursive, { next: { next: undefined } }],
    ] as const) {
      expect(Schema.decodeUnknownSync(codecOf(S))(written(S, held))).toStrictEqual({ v: held })
    }
  })

  it('leaves data that spells an envelope as data', () => {
    const S = Schema.Union([Schema.Undefined, Schema.Null, Schema.Struct({ _id: X })])
    for (const held of [NULL, UNDEFINED]) {
      const wire = written(S, held)
      expect(wire).not.toEqual({ v: held })
      expect(Schema.decodeUnknownSync(codecOf(S))(wire)).toStrictEqual({ v: held })
    }
  })

  it('hides a secret beside them, and reads it back as its absence', () => {
    const S = Schema.UndefinedOr(Schema.NullOr(Secret))
    const wire = written(S, Redacted.make('S3NTINEL'))
    expect(JSON.stringify(wire)).not.toContain('S3NTINEL')
    expect(Schema.decodeUnknownSync(codecOf(S))(wire)).toStrictEqual({ v: null })
  })

  it('refuses an envelope with another key, and one no Schema reads', () => {
    expect(Result.isFailure(read(Schema.NullOr(Schema.UndefinedOr(X)), { ...NULL, a: 1 }))).toBe(
      true,
    )
  })
})

describe('the text of a history and of a journal', () => {
  const Both = Schema.NullOr(Schema.UndefinedOr(X))
  // A step reads an `undefined` it reads alone as null, so what it writes whole holds one.
  const Part = Schema.Struct({ v: Both })
  const State = Schema.Struct({ part: Part, w: Both })
  const machine = Machine.make({
    state: State,
    transitions: {
      Put: Transition.make({
        state: State,
        input: Schema.Struct({ part: Part }),
        apply: ({ state, input }) => [Transition.set(state.part, input.part)],
        emits: ({ input }) => [Transition.emit('Put', { part: input.part })],
      }),
    },
  })

  it.each([null, undefined])(
    'a history gives back %s in its start, its command and its state',
    async v => {
      const begun = Result.getOrThrow(History.recording(machine, { part: { v: 'a' }, w: v }))
      const { recording } = Result.getOrThrow(
        History.record(begun, { _tag: 'Put', input: { part: { v } } }),
      )
      const history = await Effect.runPromise(History.finish(recording))
      const text = await Effect.runPromise(History.encode(machine, history))
      const back = await Effect.runPromise(History.decode(machine, text, LIMITS))
      expect(back.start).toStrictEqual({ part: { v: 'a' }, w: v })
      expect(back.entries[0]!.command).toMatchObject({ input: { part: { v } } })
      const verification = await Effect.runPromise(History.verify(machine, back, History.runner))
      expect(verification.run._tag).toBe('Agreed')
      expect(History.passed(verification)).toBe(true)
    },
  )

  it.each([null, undefined])('a journal takes %s and gives it back from its store', async v => {
    const s = Journal.stream('both')
    const head = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Journal.makeMemoryStore
        return yield* Effect.gen(function* () {
          yield* Journal.open(s, machine, { part: { v: 'a' }, w: v })
          yield* Journal.append(s, machine, { _tag: 'Put', input: { part: { v } } })
          const journal = yield* Journal.verify(s, machine, {
            budget: { steps: 10, evaluations: 100 },
          })
          expect(journal.segments.map(({ verification }) => verification.run._tag)).toEqual([
            'Agreed',
          ])
          return yield* Journal.replay(s, { schema: State })
        }).pipe(Effect.provideService(Journal.JournalStore, store))
      }),
    )
    expect(head.state).toStrictEqual({ part: { v }, w: v })
  })
})
