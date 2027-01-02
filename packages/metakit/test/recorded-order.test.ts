/**
 * A set and a map have no order to MetaKit, so a state that holds one is
 * recorded as one text and has one digest, whatever order it was built in; and
 * what was recorded before that was so is still read.
 *
 * `pnpm mutate packages/metakit/test/recorded-order.mutations.ts`.
 */
import { BigDecimal, Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { digest, domains } from '../src/hash.js'
import * as History from '../src/history.js'
import { hashAny } from '../src/historyEncode.js'
import { encodeState } from '../src/historyEntryEncode.js'
import * as Journal from '../src/journal.js'
import type { StateSchema } from '../src/journalFold.js'
import { stateDifference, writeStart } from '../src/journalHead.js'
import { liveDifference } from '../src/journalSame.js'
import * as Machine from '../src/machine.js'
import * as Sets from '../src/ops/set.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const budget = { steps: 100, evaluations: 10_000 }
const limits = { maxBytes: 100_000, maxDepth: 64 }

const Named = Schema.Struct({ _id: Schema.String })
const marker = { _id: 'metakit/Redacted' }
const at = (time: number) => new Date(time)

interface Built {
  readonly held: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly one: unknown
  readonly other: unknown
  readonly text: string
}
const built = <A, I>(
  held: string,
  schema: Schema.Codec<A, I>,
  one: NoInfer<A>,
  other: NoInfer<A>,
  text: string,
): Built => ({ held, schema: schema as Schema.Codec<unknown, unknown>, one, other, text })

const orders: ReadonlyArray<Built> = [
  built(
    'numbers, by their text',
    Sets.of(Schema.Int),
    new Set([9, 10]),
    new Set([10, 9]),
    '[10,9]',
  ),
  built('text', Sets.of(Schema.String), new Set(['a', 'B']), new Set(['B', 'a']), '["B","a"]'),
  built(
    'text, by code point',
    Sets.of(Schema.String),
    new Set(['\uffff', '\u{1f600}']),
    new Set(['\u{1f600}', '\uffff']),
    '["\uffff","\u{1f600}"]',
  ),
  built(
    'dates',
    Sets.of(Schema.Date),
    new Set([at(1), at(2)]),
    new Set([at(2), at(1)]),
    '["1970-01-01T00:00:00.001Z","1970-01-01T00:00:00.002Z"]',
  ),
  built(
    'records apart only by the sign of zero',
    Sets.of(Schema.Struct({ n: Schema.Number })),
    new Set([{ n: 0 }, { n: -0 }]),
    new Set([{ n: -0 }, { n: 0 }]),
    '[{"n":0},{"n":{"_id":"metakit/NonFinite","value":"-0"}}]',
  ),
  built(
    'decimals of one number',
    Sets.of(Schema.BigDecimal),
    new Set([BigDecimal.fromStringUnsafe('2'), BigDecimal.fromStringUnsafe('1.0')]),
    new Set([BigDecimal.fromStringUnsafe('1'), BigDecimal.fromStringUnsafe('2')]),
    '["1","2"]',
  ),
  built(
    'two equal records, both kept',
    Sets.of(Schema.Struct({ n: Schema.Int })),
    new Set([{ n: 1 }, { n: 2 }, { n: 1 }]),
    new Set([{ n: 2 }, { n: 1 }, { n: 1 }]),
    '[{"n":1},{"n":1},{"n":2}]',
  ),
  built(
    'sets in a set, inner ones first',
    Sets.of(Sets.of(Schema.Int)),
    new Set([new Set([3, 1]), new Set([2, 1])]),
    new Set([new Set([1, 2]), new Set([1, 3])]),
    '[[1,2],[1,3]]',
  ),
  built(
    'a record of the look of a secret, in a set MetaKit did not declare',
    Schema.Union([
      Schema.Tuple([Schema.NullOr(Schema.Redacted(Schema.String)), Named]),
      Schema.ReadonlySet(Named),
    ]),
    new Set([marker, { _id: 'x' }]),
    new Set([{ _id: 'x' }, marker]),
    '[{"_id":"metakit/Escape","value":{"_id":"metakit/Redacted"}},{"_id":"x"}]',
  ),
  built(
    'a record that is escaped, by the text it is escaped to',
    Sets.of(Schema.Struct({ A: Schema.Int, _id: Schema.String })),
    new Set([
      { A: 0, _id: 'metakit/x' },
      { A: 1, _id: 'x' },
    ]),
    new Set([
      { A: 1, _id: 'x' },
      { A: 0, _id: 'metakit/x' },
    ]),
    '[{"A":1,"_id":"x"},{"_id":"metakit/Escape","value":{"A":0,"_id":"metakit/x"}}]',
  ),
  built(
    'a map, by key and then by value',
    Schema.ReadonlyMap(Schema.Struct({ n: Schema.Int }), Schema.String),
    new Map([
      [{ n: 2 }, 'a'],
      [{ n: 1 }, 'c'],
      [{ n: 1 }, 'b'],
    ]),
    new Map([
      [{ n: 1 }, 'b'],
      [{ n: 1 }, 'c'],
      [{ n: 2 }, 'a'],
    ]),
    '[[{"n":1},"b"],[{"n":1},"c"],[{"n":2},"a"]]',
  ),
  built(
    'a map of secrets, whose order says nothing of them',
    Schema.ReadonlyMap(Schema.String, Schema.NullOr(Schema.Redacted(Schema.String))),
    new Map([
      ['y', Redacted.make('SENTINEL 1')],
      ['x', Redacted.make('SENTINEL 2')],
    ]),
    new Map([
      ['x', Redacted.make('SENTINEL 1')],
      ['y', Redacted.make('SENTINEL 2')],
    ]),
    '[["x",{"_id":"metakit/Redacted"}],["y",{"_id":"metakit/Redacted"}]]',
  ),
]

/** Each as a field, in an Option, and in a list of records. */
const placed = orders.flatMap(({ held, schema, one, other, text }) => [
  {
    held,
    state: Schema.Struct({ f: schema }),
    a: { f: one },
    b: { f: other },
    text: `{"f":${text}}`,
  },
  {
    held: `${held}, in an Option`,
    state: Schema.Struct({ f: Schema.Option(schema) }),
    a: { f: Option.some(one) },
    b: { f: Option.some(other) },
    text: `{"f":{"_tag":"Some","value":${text}}}`,
  },
  {
    held: `${held}, in a list`,
    state: Schema.Struct({ f: Schema.Array(Schema.Struct({ g: schema })) }),
    a: { f: [{ g: one }] },
    b: { f: [{ g: other }] },
    text: `{"f":[{"g":${text}}]}`,
  },
])

describe('two states that hold one set or map, built in two orders', () => {
  it.each(placed)('$held: one text, one digest, no difference', async ({ state, a, b, text }) => {
    const [one, other] = [await run(encodeState(state, a)), await run(encodeState(state, b))]
    expect(JSON.stringify(one)).toBe(text)
    expect(JSON.stringify(other)).toBe(text)
    expect(await run(digest(domains.journalSegment, one))).toBe(
      await run(digest(domains.journalSegment, other)),
    )
    expect(await run(stateDifference(state as StateSchema<unknown>, a, b))).toEqual(Option.some([]))
  })

  it.each(placed.filter(({ held }) => !held.includes('secret')))(
    '$held: one to a journal, which writes either',
    async ({ state, a, b }) => {
      expect(liveDifference(a, b)).toEqual(Option.none())
      const typed = state as StateSchema<unknown>
      const starts = [await run(writeStart(typed, a)), await run(writeStart(typed, b))]
      expect(starts[0]!.data).toEqual(starts[1]!.data)
    },
  )

  it('differ in the field that holds another member', async () => {
    const State = Schema.Struct({ s: Sets.of(Schema.Int), n: Schema.Int })
    expect(
      await run(stateDifference(State, { s: new Set([1, 2]), n: 1 }, { s: new Set([3, 1]), n: 1 })),
    ).toEqual(Option.some([['s']]))
  })
})

describe('two values that share a text, each written with its member', () => {
  const time = at(5)
  const text = time.toISOString()
  const list = Schema.Array(Schema.Int)
  const set = Sets.of(Schema.Int)
  const kinds = (inner: Schema.Codec<unknown, unknown>) => Schema.Struct({ f: inner })
  const cases: ReadonlyArray<
    readonly [string, ReadonlyArray<Schema.Codec<unknown, unknown>>, unknown, unknown, unknown]
  > = [
    ['a set and a list', [set, list] as never, new Set([1, 2]), [1, 2], [1, 2]],
    ['a date and its text', [Schema.Date, Schema.String] as never, time, text, text],
  ]

  it.each(
    cases.flatMap(([name, members, a, b, value]) =>
      [members, [...members].reverse()].map(order => ({
        name,
        order,
        a,
        b,
        value,
        first: order === members,
      })),
    ),
  )(
    '$name are two to a journal (declared first: $first)',
    async ({ order, a, b, value, first }) => {
      const State = kinds(Schema.Union(order))
      const said = (member: number) => ({ f: { _id: 'metakit/Member', member, value } })
      expect(liveDifference({ f: a }, { f: b })).toEqual(Option.some(['f']))
      for (const [held, member] of [
        [a, first ? 0 : 1],
        [b, first ? 1 : 0],
      ] as const) {
        const { data, state } = await run(writeStart(State, { f: held }))
        expect(data).toEqual(said(member))
        expect(liveDifference(state, { f: held })).toEqual(Option.none())
      }
    },
  )

  it.each([
    ['a set', Sets.of(Schema.Union([Schema.Date, Schema.String])), new Set([time, text])],
    [
      'a map',
      Schema.ReadonlyMap(Schema.Union([Schema.Date, Schema.String]), Schema.Int),
      new Map<Date | string, number>([
        [time, 1],
        [text, 2],
      ]),
    ],
  ] as const)('%s that holds both is written and read back', async (_, schema, held) => {
    const State = Schema.Struct({ f: schema as Schema.Codec<unknown, unknown> })
    const { state } = await run(writeStart(State, { f: held }))
    expect(liveDifference(state, { f: held })).toEqual(Option.none())
  })
})

const Held = Schema.Struct({
  s: Sets.of(Schema.Int),
  m: Schema.ReadonlyMap(Schema.String, Schema.Int),
})
const holder = Machine.make({
  state: Held,
  transitions: {
    Put: Transition.make({
      state: Held,
      input: Held,
      apply: ({ state, input }) => [
        Transition.set(state.s, input.s),
        Transition.set(state.m, input.m),
      ],
    }),
  },
})

// Recorded at 6bfde7da0, which wrote a set and a map in the order each was built in.
const recordedBefore =
  '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:7f8eb9bde8a59f2c86bc8590c43ae2f603b159f6115d3e278ff76b2aeb4efd8f","arms":{"Put":{"_tag":"Some","value":"sha256:fb812de5711e03ab58a94d3d8f3a6fe2952cf4709616998a8b688033582c2866"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"s":[2,1],"m":[["b",2],["a",1]]},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"s":[10,9,3],"m":[["z",1],["c",2]]},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["s"],"value":[3,9,10]},{"kind":"path","path":["m"],"value":[["z",1],["c",2]]}],"emitted":[]}}]}'
const journalBefore =
  '{"format":"metakit-journal@2","stream":"sets","policy":{"maxEntries":{"_tag":"None"},"checkpointEvery":{"_tag":"None"},"keepRefused":true,"compactEvery":{"_tag":"None"},"collapseStreamsOnExit":false},"entriesSinceCompact":2,"segments":[{"index":0,"baseRevision":0,"boundary":{"_tag":"Initial"},"previous":{"_tag":"None"},"mode":"host","pins":{"stateSchema":"sha256:7f8eb9bde8a59f2c86bc8590c43ae2f603b159f6115d3e278ff76b2aeb4efd8f","arms":{"Put":{"_tag":"Some","value":"sha256:fb812de5711e03ab58a94d3d8f3a6fe2952cf4709616998a8b688033582c2866"}},"foreign":{}},"start":{"s":[2,1],"m":[["b",2],["a",1]]},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"s":[10,9,3],"m":[["z",1],["c",2]]},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["s"],"value":[3,9,10]},{"kind":"path","path":["m"],"value":[["z",1],["c",2]]}],"emitted":[]}}]},{"index":1,"baseRevision":1,"boundary":{"_tag":"Checkpoint"},"previous":{"_tag":"Some","value":"sha256:2396133b538b8ec2da3eaa030858d6c6924956a64d207fee0ea770f97a486556"},"mode":"host","pins":{"stateSchema":"sha256:7f8eb9bde8a59f2c86bc8590c43ae2f603b159f6115d3e278ff76b2aeb4efd8f","arms":{"Put":{"_tag":"Some","value":"sha256:fb812de5711e03ab58a94d3d8f3a6fe2952cf4709616998a8b688033582c2866"}},"foreign":{}},"start":{"s":[3,9,10],"m":[["z",1],["c",2]]},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"s":[10,9,3],"m":[["z",1],["c",2]]},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["m"],"value":[["z",1],["c",2]]}],"emitted":[]}}]}]}'

describe('what was recorded in the order it was built in', () => {
  it('replays the old history and writes the canonical order despite the changed Put pin', async () => {
    const history = await run(History.decode(holder, recordedBefore, limits))
    if (history._tag !== 'Recorded') throw new Error(history._tag)
    const said = await run(History.verify(holder, history, History.runner, { budget }))
    expect(said.run).toMatchObject({ _tag: 'Agreed', compared: 1 })
    expect(said.identity).toMatchObject({ _tag: 'Drifted', arms: [{ tag: 'Put' }], foreign: [] })
    expect(History.passed(said)).toBe(false)
    // Its hash is of what is written now, not of the text it was read from (`fdaf5015…` when it was recorded).
    expect(await run(hashAny(holder, history))).toBe(
      'sha256:40159247a2e617432754d0ad3176bbeefaa15380dacb04aecc8db60541387d11',
    )
    const again = await run(History.encode(holder, history))
    expect(again).toContain('"start":{"s":[1,2],"m":[["a",1],["b",2]]}')
    expect(again).toContain('"input":{"s":[10,3,9],"m":[["c",2],["z",1]]}')
  })

  it('replays the old journal across the change of Put pin', async () => {
    const store = await run(Journal.makeMemoryStore)
    await run(store.create(await run(Journal.restore(journalBefore, limits))))
    const sets = Journal.stream('sets')
    const inStore = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
      run(Effect.provideService(effect, Journal.JournalStore, store))
    const before = await inStore(Journal.verify(sets, holder, { budget }))
    expect(Journal.passed(before)).toBe(false)
    expect(before.segments.map(segment => segment.verification)).toMatchObject([
      { identity: { _tag: 'Drifted', arms: ['Put'] }, run: { _tag: 'Agreed' } },
      { identity: { _tag: 'Drifted', arms: ['Put'] }, run: { _tag: 'Agreed' } },
    ])
    await inStore(
      Journal.append(sets, holder, {
        _tag: 'Put',
        input: {
          s: new Set([5, 40, 4]),
          m: new Map([
            ['q', 1],
            ['b', 3],
          ]),
        },
      }),
    )
    await inStore(Journal.checkpoint(sets, holder))
    const { segments } = await inStore(store.read(sets))
    expect(segments.map(({ start }) => start)).toEqual([
      {
        s: [2, 1],
        m: [
          ['b', 2],
          ['a', 1],
        ],
      },
      {
        s: [3, 9, 10],
        m: [
          ['z', 1],
          ['c', 2],
        ],
      },
      // The changed Put pin opens a segment with the canonical order of the last state.
      {
        s: [10, 3, 9],
        m: [
          ['c', 2],
          ['z', 1],
        ],
      },
      {
        s: [4, 40, 5],
        m: [
          ['b', 3],
          ['q', 1],
        ],
      },
    ])
    const after = await inStore(Journal.verify(sets, holder, { budget }))
    expect(Journal.passed(after)).toBe(false)
    expect(after.segments.map(segment => segment.verification)).toMatchObject([
      ...before.segments.map(segment => segment.verification),
      { identity: { _tag: 'Pinned' }, run: { _tag: 'Agreed' } },
      { identity: { _tag: 'Pinned' }, run: { _tag: 'Agreed' } },
    ])
  })
})

describe('code that answers by the order of a set', () => {
  const State = Schema.Struct({
    s: Sets.of(Schema.Int),
    first: Schema.Int,
    copy: Sets.of(Schema.Int),
  })
  const reader = Machine.make({
    state: State,
    transitions: {
      First: Transition.opaque({
        name: 'First',
        state: State,
        input: Schema.Struct({}),
        reads: ({ state }) => [state.s],
        writes: ({ state }) => [state.first],
        run: state => ({ ...state, first: [...state.s][0]! }),
      }),
      Copy: Transition.opaque({
        name: 'Copy',
        state: State,
        input: Schema.Struct({}),
        reads: ({ state }) => [state.s],
        writes: ({ state }) => [state.copy],
        run: state => ({ ...state, copy: new Set(state.s) }),
      }),
    },
  })
  const Secret = Schema.Struct({
    s: Sets.of(Schema.Int),
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
  })
  const keeper = Machine.make({
    state: Secret,
    transitions: {
      Keep: Transition.opaque({
        name: 'Keep',
        state: Secret,
        input: Schema.Struct({}),
        reads: ({ state }) => [state.s],
        writes: ({ state }) => [state.secret],
        run: state => ({ ...state, secret: Redacted.make(`${[...state.s][0]}`) }),
      }),
    },
  })

  it.each([
    ['First', { _tag: 'Differs', entry: 0, fields: [{ _tag: 'State', place: ['first'] }] }],
    ['Copy', { _tag: 'Agreed', compared: 1 }],
  ] as const)('%s: what it wrote is held against the recorded order', async (arm, answer) => {
    const start = { s: new Set([2, 1]), first: 0, copy: new Set<number>() }
    const opened = Result.getOrThrow(History.recording(reader, start))
    const { recording } = Result.getOrThrow(History.record(opened, { _tag: arm, input: {} }))
    const text = await run(History.encode(reader, await run(History.finish(recording))))
    const read = await run(History.decode(reader, text, limits))
    if (read._tag !== 'Recorded') throw new Error(read._tag)
    const said = await run(History.verify(reader, read, History.runner, { budget }))
    expect(said.run).toMatchObject(answer)
  })

  it('a secret it wrote is not compared, and the run is not passed', async () => {
    const opened = Result.getOrThrow(
      History.recording(keeper, { s: new Set([2, 1]), secret: null }),
    )
    const { recording } = Result.getOrThrow(History.record(opened, { _tag: 'Keep', input: {} }))
    const text = await run(History.encode(keeper, await run(History.finish(recording))))
    const read = await run(History.decode(keeper, text, limits))
    if (read._tag !== 'Recorded') throw new Error(read._tag)
    const said = await run(History.verify(keeper, read, History.runner, { budget }))
    expect(said.run).toMatchObject({ _tag: 'Partial', compared: 0, skipped: { tainted: 1 } })
    expect(History.passed(said)).toBe(false)
  })
})
