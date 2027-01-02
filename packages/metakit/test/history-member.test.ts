/**
 * Two members of a union may write one text: a set and a list, a date and its
 * text. A history and a journal say which wrote it, in the start, a write and a
 * command, and refuse an older text that does not.
 */
import { BigDecimal, Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import { rawArm } from '../src/historyRawArm.js'
import { liveDifference } from '../src/journalSame.js'
import { asInternal } from '../src/machineTypes.js'

const limits = { maxBytes: 1_000_000, maxDepth: 64 }
const budget = { steps: 100, evaluations: 10_000 }

const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
const rows = Arr.keyed(Row, row => row.id)
const when = new Date(86_400_000)

/** A union, and values of its members that share a text. */
const unions = {
  'a set beside a list': [
    Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)]),
    [new Set([1, 2]), [1, 2], new Set(), []],
  ],
  'a list beside a set': [
    Schema.Union([Schema.Array(Schema.Int), Sets.of(Schema.Int)]),
    [new Set([1, 2]), [1, 2]],
  ],
  'a set of dates and texts beside a list of texts': [
    Schema.Union([
      Sets.of(Schema.Union([Schema.Date, Schema.String])),
      Schema.Array(Schema.String),
    ]),
    [new Set([when]), new Set([when.toISOString()]), [when.toISOString()], new Set([when, 'a'])],
  ],
  'a date beside a text': [
    Schema.Union([Schema.Date, Schema.String]),
    [when, when.toISOString(), 'a'],
  ],
  'a text beside a date': [Schema.Union([Schema.String, Schema.Date]), [when, when.toISOString()]],
  'a decimal beside a text': [
    Schema.Union([Schema.BigDecimal, Schema.String]),
    [BigDecimal.fromStringUnsafe('1.5'), '1.5'],
  ],
  'a null beside a union': [
    Schema.NullOr(Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)])),
    [null, new Set([1]), [1]],
  ],
  'a union in a union': [
    Schema.Union([
      Schema.String,
      Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)]),
      Schema.Date,
    ]),
    [new Set([1]), [1], 'a', new Date(0), new Date(0).toISOString()],
  ],
  'one of exactly one member': [
    Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)], { mode: 'oneOf' }),
    [new Set([1]), [1]],
  ],
  'beside a null and an undefined': [
    Schema.Union([Schema.Null, Schema.Undefined, Sets.of(Schema.Int), Schema.Array(Schema.Int)]),
    [null, undefined, new Set([1]), [1]],
  ],
  'a list beside a keyed list': [
    Schema.Union([Schema.Array(Row), rows]),
    [Schema.decodeUnknownSync(rows)([{ id: 1, n: 1 }]), [{ id: 1, n: 1 }]],
  ],
  'a keyed list beside a list': [
    Schema.Union([rows, Schema.Array(Row)]),
    [Schema.decodeUnknownSync(rows)([{ id: 1, n: 1 }]), [{ id: 1, n: 1 }]],
  ],
} as const satisfies Record<string, readonly [Schema.Top, ReadonlyArray<unknown>]>

/** Reads back what `encode` wrote of `history`, and holds the two to one value and one text. */
const throughText = <M extends History.AnyMachine>(machine: M, history: History.Recorded<M>) => {
  const text = Effect.runSync(History.encode(machine, history))
  const back = Effect.runSync(History.decode(machine, text, limits))
  if (back._tag !== 'Recorded') throw new Error(back._tag)
  expect(liveDifference(back.start, history.start)).toEqual(Option.none())
  expect(liveDifference(back.entries, history.entries)).toEqual(Option.none())
  expect(Effect.runSync(History.encode(machine, back))).toBe(text)
  const checked = Effect.runSync(History.verify(machine, back, History.runner, { budget }))
  expect(History.passed(checked)).toBe(true)
}

describe.each(Object.entries(unions))('%s', (_, [union, values]) => {
  // cast: each row gives its own union the values of its members
  const member = union as Schema.Codec<unknown>
  // A step that moves a record keeps the record it moved.
  const Held = Schema.Struct({ s: member })
  const State = Schema.Struct({ u: Held, v: Schema.Array(Held), z: Schema.Int })
  const Give = Transition.make({
    state: State,
    input: Schema.Struct({ given: Held }),
    apply: ({ state, input }) => [
      Transition.append(state.v, state.u),
      Transition.set(state.u, input.given),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { Give } })

  it('is replayed, written and read back as the member it was', () => {
    for (const from of values)
      for (const given of values) {
        const start = { u: { s: from }, v: [], z: 0 }
        const begun = Result.getOrThrow(History.recording(machine, start))
        const { recording, result } = Result.getOrThrow(
          History.record(begun, { _tag: 'Give', input: { given: { s: given } } }),
        )
        // A null written over a value that holds nothing leaves the form it held.
        const stands = given === null && from === undefined ? from : given
        const after = { u: { s: stands }, v: [{ s: from }], z: 0 }
        expect(liveDifference(Result.getOrThrow(result).state, after)).toEqual(Option.none())
        const history = Effect.runSync(History.finish(recording))
        const replayed = Result.getOrThrow(History.replay(machine, history))
        expect(liveDifference(replayed, after)).toEqual(Option.none())
        throughText(machine, history)
      }
  })
})

const SetOrList = Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.Int)])
/** A machine whose state holds a record of `fields`, and a history of it with no step. */
const Tick = <const F extends Schema.Struct.Fields>(fields: F) => {
  const State = Schema.Struct({ held: Schema.Struct(fields), z: Schema.Int })
  const machine = Machine.make({
    state: State,
    transitions: {
      Tick: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.z, 2)],
      }),
    },
  })
  const written = (held: (typeof State.Type)['held']) =>
    Effect.runSync(History.finish(Result.getOrThrow(History.recording(machine, { held, z: 1 }))))
  return { machine, written }
}

/** A Schema that holds itself, with a union of a set and a list at each depth. */
interface Tree {
  readonly s: ReadonlySet<number> | ReadonlyArray<number>
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  s: SetOrList,
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})
const tree = (depth: number): Tree => ({
  s: depth % 2 === 0 ? new Set([depth]) : [depth],
  kids: depth === 0 ? [] : [tree(depth - 1), tree(depth - 1)],
})

describe('the start of a history', () => {
  const both = Tick({ s: SetOrList })

  it('says the member at every depth of a Schema that holds itself', () => {
    const { machine, written } = Tick({ tree: Tree })
    throughText(machine, written({ tree: tree(5) }))
  })

  it('says a member whose own union says one', () => {
    const { machine, written } = Tick({
      u: Schema.Union([
        Schema.Struct({ u: SetOrList }),
        Schema.Struct({ u: Schema.Array(Schema.Int), w: Schema.optionalKey(Schema.Int) }),
      ]),
    })
    for (const u of [{ u: new Set([1]) }, { u: [1] }, { u: [1], w: 1 }])
      throughText(machine, written({ u }))
  })

  it('says the member of the one union beside a null once', () => {
    const { machine, written } = Tick({ s: Schema.NullOr(SetOrList) })
    const text = Effect.runSync(History.encode(machine, written({ s: [1] })))
    expect(JSON.parse(text).start.held).toEqual({
      s: { _id: 'metakit/Member', member: 1, value: [1] },
    })
  })

  it('hides a secret in a member, and says the member', () => {
    const { machine, written } = Tick({
      u: Schema.Union([
        Schema.Struct({ s: Sets.of(Schema.Int), k: Schema.Option(Schema.Redacted(Schema.String)) }),
        Schema.Struct({
          s: Schema.Array(Schema.Int),
          k: Schema.Option(Schema.Redacted(Schema.String)),
        }),
      ]),
    })
    const k = Option.some(Redacted.make('hunter2'))
    for (const start of [{ u: { s: new Set([1]), k } }, { u: { s: [1], k } }]) {
      const text = Effect.runSync(History.encode(machine, written(start)))
      expect(text).not.toContain('hunter2')
      expect(text).toContain('metakit/Redacted')
      const back = Effect.runSync(History.decode(machine, text, limits))
      if (back._tag !== 'Recorded') throw new Error(back._tag)
      expect(back.start).toStrictEqual({ held: { u: { s: start.u.s, k: Option.none() } }, z: 1 })
    }
  })

  it('writes a text only one member reads as it always did', () => {
    const { machine, written } = Tick({
      a: Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.String)]),
      b: Schema.NullOr(Sets.of(Schema.Int)),
      c: Schema.Union([
        Schema.TaggedStruct('S', { s: Sets.of(Schema.Int) }),
        Schema.TaggedStruct('L', { s: Schema.Array(Schema.Int) }),
      ]),
    })
    const text = Effect.runSync(
      History.encode(
        machine,
        written({ a: new Set([1]), b: new Set([1]), c: { _tag: 'L', s: [1] } }),
      ),
    )
    expect(JSON.parse(text).start.held).toEqual({ a: [1], b: [1], c: { _tag: 'L', s: [1] } })
  })

  const text = Effect.runSync(History.encode(both.machine, both.written({ s: [1] })))
  const said = '{"_id":"metakit/Member","member":1,"value":[1]}'
  const read = (from: string) =>
    Effect.runSync(Effect.result(History.decode(both.machine, from, limits))).pipe(
      Result.match({ onSuccess: () => 'read', onFailure: String }),
    )

  it('refuses a text that does not say its member, whatever its format', () => {
    expect(text).toContain(said)
    expect(read(text)).toBe('read')
    const unsaid = text.replace(said, '[1]')
    expect(read(unsaid)).toContain('does not say which wrote it')
    expect(read(unsaid)).toContain('start a new log from the state it should hold')
    for (const format of ['metakit-history@1', 'metakit-history@2'])
      expect(read(unsaid.replace(History.FORMAT, format))).toContain('does not say which wrote it')
  })

  it('reads an older text that no two members read apart', () => {
    const machine = Tick({
      a: Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.String)]),
      b: Schema.Union([Schema.Date, Schema.Int]),
      c: Schema.Union([Schema.Struct({ x: Schema.Int }), Schema.Array(Schema.Int)]),
    })
    const held = { a: ['a'], b: new Date(0), c: [1] }
    const now = Effect.runSync(History.encode(machine.machine, machine.written(held)))
    expect(now).not.toContain('metakit/Member')
    for (const format of ['metakit-history@1', 'metakit-history@2']) {
      const older = now.replace(History.FORMAT, format)
      const back = Effect.runSync(History.decode(machine.machine, older, limits))
      if (back._tag !== 'Recorded') throw new Error(back._tag)
      expect(back.start.held).toStrictEqual(held)
      expect(Effect.runSync(History.encode(machine.machine, back))).toBe(older)
    }
  })

  it('refuses a member said in an older format, or that is none of the union, or said for nothing', () => {
    for (const format of ['metakit-history@1', 'metakit-history@2'])
      expect(read(text.replace(History.FORMAT, format))).toContain(
        `"${format}" has no way to say which member of a union wrote a text`,
      )
    for (const wrong of [
      said.replace('1,', '7,'),
      said.replace('1,', '-1,'),
      said.replace('1,', '"1",'),
      said.replace('[1]', '["a"]'),
      said.replace('}', ',"more":1}'),
    ])
      expect(read(text.replace(said, wrong))).not.toBe('read')
    const one = Tick({ s: Schema.Union([Sets.of(Schema.Int), Schema.Array(Schema.String)]) })
    const needless = Effect.runSync(
      Effect.result(
        History.decode(
          one.machine,
          Effect.runSync(History.encode(one.machine, one.written({ s: ['a'] }))).replace(
            '["a"]',
            '{"_id":"metakit/Member","member":1,"value":["a"]}',
          ),
          limits,
        ),
      ),
    )
    expect(Result.isFailure(needless)).toBe(true)
  })

  it('keeps apart a record of the caller that spells the envelope', () => {
    const { machine, written } = Tick({
      r: Schema.Union([
        Schema.Struct({ _id: Schema.String, member: Schema.Int, value: Schema.Array(Schema.Int) }),
        Schema.Array(Schema.Int),
      ]),
    })
    const r = { _id: 'metakit/Member', member: 1, value: [1] }
    throughText(machine, written({ r }))
  })
})

it('a raw command of a client history reaches no arm that only the host may run', () => {
  const State = Schema.Struct({ n: Schema.Int })
  const Set = Transition.make({
    state: State,
    input: State,
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const machine = Machine.make({ state: State, transitions: { Put: Set, Sweep: asInternal(Set) } })
  const reached = (mode: History.HistoryMode, _tag: string) =>
    Option.isSome(rawArm(machine, mode, { _tag: 'Raw', message: { _tag, input: { n: 1 } } }))
  expect([reached('client', 'Put'), reached('client', 'Sweep')]).toEqual([true, false])
  expect([reached('host', 'Put'), reached('host', 'Sweep')]).toEqual([true, true])
})
