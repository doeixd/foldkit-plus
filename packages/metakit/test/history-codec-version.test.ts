/**
 * A recorded history and a journal that MetaKit wrote while the codec version of
 * expressions was 3, read by this one. Neither holds an expression. What they pin is
 * the hash of each Schema, and a Schema with an `Expr.refine` rule has its rule's
 * expression, and so the codec version, in that hash.
 *
 * `pnpm mutate packages/metakit/test/history-codec-version.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'
import { hashAny } from '../src/historyEncode.js'
import { absenceTexts, codecTexts } from './support/codecTexts.js'

const counter = (n: Schema.Codec<number>, by: Schema.Codec<number> = Schema.Number) => {
  const State = Schema.Struct({ n })
  return Machine.make({
    state: State,
    transitions: {
      Add: Transition.make({
        state: State,
        input: Schema.Struct({ by }),
        apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
      }),
    },
  })
}

/** The machine, and what version 3 wrote as the hash of its state Schema and of its arm. */
const written = [
  {
    holds: 'no rule',
    machine: counter(Schema.Number),
    state: 'sha256:b5f54e0e7ffd0446126225dfd34909c78614292369fc4c67acedca0a5fe020b5',
    add: 'sha256:d808a3b99663afb45ed3adaba98cf8ac61f053d2dc41022574a2408f3a4e4faa',
    asBefore: true,
  },
  {
    holds: "a check of Effect's own",
    machine: counter(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
    state: 'sha256:29d8c6caa76fb9cdc0ebf2bfdf5c6604a05df374e1db6e52de81cb1bddec757b',
    add: 'sha256:0061909519246c290070b131644fcd3138ee2704551b6c6a313b017738b8fbf0',
    asBefore: true,
  },
  {
    holds: 'an Expr.refine rule',
    machine: counter(Schema.Number.pipe(Expr.refine(n => Ord.gte(n, 0)))),
    state: 'sha256:e4134a11d5c4e6165348d2d29da2914a02abfce050fca7410a47ca6f5cb2b51c',
    add: 'sha256:e2123d52e9096572d362df425008aa5bd6cec8e07439e5e6117a03a1b35535e5',
    asBefore: false,
  },
] as const

/** A rule in a message's Schema alone: the state's hash is the one it was, the arm's is not. */
const ruledMessage = {
  machine: counter(Schema.Number, Schema.Number.pipe(Expr.refine(by => Ord.gte(by, 0)))),
  state: 'sha256:b5f54e0e7ffd0446126225dfd34909c78614292369fc4c67acedca0a5fe020b5',
  add: 'sha256:feb5e75b406912728199224ccf847e8f0fb8b947a8600e75a54729103de61c64',
}
type Written = Pick<(typeof written)[number], 'machine'> & {
  readonly state: string
  readonly add: string
}

// The texts are the same but for the pins.
const entryText =
  '{"command":{"_tag":"Sent","arm":"Add","input":{"by":1},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["n"],"value":2}],"emitted":[]}}'
const pinsText = ({ state, add }: Written) =>
  `{"stateSchema":"${state}","arms":{"Add":{"_tag":"Some","value":"${add}"}},"foreign":{}}`
const historyText = (by: Written) =>
  `{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":${pinsText(by)},"previous":{"_tag":"None"},"start":{"n":1},"entries":[${entryText}]}`
const journalText = (by: Written) =>
  `{"format":"metakit-journal@2","stream":"count","policy":{"maxEntries":{"_tag":"None"},"checkpointEvery":{"_tag":"None"},"keepRefused":true,"compactEvery":{"_tag":"None"},"collapseStreamsOnExit":false},"entriesSinceCompact":1,"segments":[{"index":0,"baseRevision":0,"boundary":{"_tag":"Initial"},"previous":{"_tag":"None"},"mode":"host","pins":${pinsText(by)},"start":{"n":1},"entries":[${entryText}]}]}`

const limits = { maxBytes: 100_000, maxDepth: 64 }
const budget = { steps: 100, evaluations: 10_000 }
const count = Journal.stream('count')
const add = { _tag: 'Add', input: { by: 1 } } as const
const inStore = <A, E>(
  store: Journal.JournalStoreService,
  effect: Effect.Effect<A, E, Journal.JournalStore>,
) => Effect.runPromise(Effect.result(Effect.provideService(effect, Journal.JournalStore, store)))

const restored = async (by: Written) => {
  const store = await Effect.runPromise(Journal.makeMemoryStore)
  const log = await Effect.runPromise(Journal.restore(journalText(by), limits))
  await Effect.runPromise(store.create(log))
  return store
}

describe('what version 3 of the codec wrote, over a state that holds', () => {
  it.each(written)('$holds: a recorded history', async by => {
    const history = await Effect.runPromise(History.decode(by.machine, historyText(by), limits))
    if (history._tag !== 'Recorded') throw new Error(history._tag)
    const said = await Effect.runPromise(
      History.verify(by.machine, history, History.runner, { budget }),
    )
    expect(said.run).toMatchObject({ _tag: 'Agreed', compared: 1 })
    expect(said.identity._tag).toBe(by.asBefore ? 'Pinned' : 'Drifted')
  })

  it.each(written)('$holds: a journal', async by => {
    const store = await restored(by)
    const report = Result.getOrThrow(
      await inStore(store, Journal.verify(count, by.machine, { budget })),
    )
    expect(report.totalCompared).toBe(by.asBefore ? 1 : 0)
    const appended = await inStore(store, Journal.append(count, by.machine, add))
    if (by.asBefore) {
      expect(Result.getOrThrow(appended)).toMatchObject({ revision: 2, state: { n: 3 } })
    } else {
      expect(Result.getOrThrow(Result.flip(appended))).toMatchObject({
        _tag: 'JournalLogError',
        reason: 'schema-changed',
      })
    }
  })

  it('an Expr.refine rule: a journal no migration takes over', async () => {
    const [, , refined] = written
    const { machine } = refined
    const same = Migration.machine({
      from: machine,
      to: machine,
      state: Migration.make({
        from: machine.stateSchema,
        to: machine.stateSchema,
        transform: ({ from }) => Migration.carry(from, machine.stateSchema, {}),
      }),
      commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
    })
    const migrated = await inStore(await restored(refined), Journal.migrate(count, same))
    expect(Result.getOrThrow(Result.flip(migrated))).toMatchObject({
      _tag: 'JournalLogError',
      reason: 'schema-changed',
    })
  })

  it('no rule, where a message has one: the arm drifted, and the journal goes on', async () => {
    const { machine } = ruledMessage
    const history = await Effect.runPromise(
      History.decode(machine, historyText(ruledMessage), limits),
    )
    if (history._tag !== 'Recorded') throw new Error(history._tag)
    const said = await Effect.runPromise(
      History.verify(machine, history, History.runner, { budget }),
    )
    expect(said.run).toMatchObject({ _tag: 'Agreed', compared: 1 })
    expect(said.identity._tag).toBe('Drifted')
    const store = await restored(ruledMessage)
    const report = await inStore(store, Journal.verify(count, machine, { budget }))
    expect(Result.getOrThrow(report).totalCompared).toBe(1)
    const appended = await inStore(store, Journal.append(count, machine, add))
    expect(Result.getOrThrow(appended)).toMatchObject({ revision: 2, state: { n: 3 } })
    expect(Result.getOrThrow(await inStore(store, store.read(count))).segments).toHaveLength(2)
  })

  it.each(written)('$holds: a stream that goes on from where the journal stood', async by => {
    const { machine } = by
    const store = await restored(by)
    const next = Journal.stream('count-2')
    const goOn = Effect.gen(function* () {
      const { state } = yield* Journal.replay(count, { schema: machine.stateSchema })
      yield* Journal.open(next, machine, state)
      return yield* Journal.append(next, machine, add)
    })
    expect(Result.getOrThrow(await inStore(store, goOn))).toMatchObject({
      revision: 1,
      state: { n: 3 },
    })
    const report = Result.getOrThrow(
      await inStore(store, Journal.verify(next, machine, { budget })),
    )
    expect(Journal.passed(report)).toBe(true)
  })
})

/** A place that takes a null and an `undefined`, one of which format 1 could not write. */
const Both = Schema.Struct({ v: Schema.Union([Schema.Null, Schema.Undefined, Schema.String]) })
const either = Machine.make({
  state: Both,
  transitions: {
    Put: Transition.make({
      state: Both,
      input: Both,
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    }),
  },
})
const eitherText = (format: string, v: string) =>
  `{"_tag":"Authored","format":"${format}","mode":"host","start":{"v":${v}},"invariants":[],"entries":[]}`

describe('the format of a text', () => {
  it.each([
    ['null', null],
    ['"a"', 'a'],
  ])('1 is read as it was, and written again as it was: %s', async (wire, v) => {
    const text = eitherText('metakit-history@1', wire)
    const history = await Effect.runPromise(History.decode(either, text, limits))
    expect(history).toMatchObject({ format: 'metakit-history@1' })
    expect(history.start).toEqual({ v })
    expect(await Effect.runPromise(History.encode(either, history))).toBe(text)
  })

  it('1 is that of the history once it is verified, and its hash with it', async () => {
    const text = eitherText('metakit-history@1', '"a"')
    const history = await Effect.runPromise(History.decode(either, text, limits))
    if (history._tag !== 'Authored') throw new Error(history._tag)
    const verification = await Effect.runPromise(History.verify(either, history, History.runner))
    const verified = Result.getOrThrow(verification.verified)
    expect(verified.history).toMatchObject({ format: 'metakit-history@1' })
    expect(verified.hash).toBe(await Effect.runPromise(hashAny(either, history)))
  })

  it('3 is written now, where it has a spelling 1 has not', async () => {
    const history = History.author(either, { v: undefined }).done()
    const text = await Effect.runPromise(History.encode(either, history))
    expect(text).toBe(eitherText('metakit-history@3', '{"_id":"metakit/Undefined"}'))
    const back = await Effect.runPromise(History.decode(either, text, limits))
    expect(back.start).toStrictEqual({ v: undefined })
  })

  it('of none MetaKit writes is refused, and the ones it reads are named', async () => {
    const refused = await Effect.runPromise(
      Effect.flip(History.decode(either, eitherText('metakit-history@4', 'null'), limits)),
    )
    expect(refused).toMatchObject({ phase: 'format' })
    expect(refused.message).toContain(
      'expected "metakit-history@3" or "metakit-history@2" or "metakit-history@1"',
    )
    const [plain] = written
    const text = journalText(plain).replace('metakit-journal@2', 'metakit-journal@1')
    const journal = await Effect.runPromise(Effect.flip(Journal.restore(text, limits)))
    expect(journal).toMatchObject({ phase: 'format' })
    expect(journal.message).toContain(
      'expected "metakit-journal@4" or "metakit-journal@3" or "metakit-journal@2"',
    )
  })

  it('of a journal that is read in 2 is written in 4, and nothing else of it moves', async () => {
    const [plain] = written
    const log = await Effect.runPromise(Journal.restore(journalText(plain), limits))
    const text = Journal.encode(log)
    expect(text).toBe(journalText(plain).replace('metakit-journal@2', 'metakit-journal@4'))
    expect(await Effect.runPromise(Journal.restore(text, limits))).toEqual(log)
  })
})

const Hidden = Schema.NullOr(Schema.Redacted(Schema.String))
const Fixture = Schema.Struct({
  either: Schema.Union([Schema.Null, Schema.Undefined, Schema.String]),
  secret: Hidden,
  data: Schema.Struct({ _id: Schema.String }),
})
const fixture = Machine.make({
  state: Fixture,
  transitions: {
    Put: Transition.make({
      state: Fixture,
      input: Fixture,
      apply: ({ state, input }) => [
        Transition.set(state.either, input.either),
        Transition.set(state.secret, input.secret),
        Transition.set(state.data, input.data),
      ],
    }),
  },
})
const spelled = { _id: 'metakit/Null' }

describe.each(codecTexts)('the stored bytes of $history and $journal', stored => {
  it('are a history that is read, and is the one that was recorded', async () => {
    const history = await Effect.runPromise(History.decode(fixture, stored.historyText, limits))
    if (history._tag !== 'Recorded') throw new Error(history._tag)
    expect(history.format).toBe(stored.history)
    expect(history.start).toEqual({ either: 'a', secret: null, data: { _id: 'a' } })
    const [entry] = history.entries
    expect(entry?.command).toStrictEqual({
      _tag: 'Sent',
      arm: 'Put',
      input: { either: stored.either, secret: null, data: spelled },
      supplied: {},
    })
    if (entry?.outcome._tag !== 'Admitted') throw new Error('expected an admitted step')
    expect(entry.outcome.writes).toMatchObject([
      { path: ['either'], value: null },
      { path: ['secret'] },
      { path: ['data'], value: spelled },
    ])
    expect(
      entry.outcome.writes.map(write => 'value' in write && History.isWithheld(write.value)),
    ).toEqual([false, true, false])
  })

  it('are a journal that is read, gives its state, and goes on', async () => {
    const log = await Effect.runPromise(Journal.restore(stored.journalText, limits))
    expect(Journal.encode(log)).toBe(
      stored.journalText.replace(stored.journal, Journal.JOURNAL_FORMAT),
    )
    const store = await Effect.runPromise(Journal.makeMemoryStore)
    await Effect.runPromise(store.create(log))
    const at = Journal.stream('fixture')
    const { state } = Result.getOrThrow(
      await inStore(store, Journal.replay(at, { schema: fixture.stateSchema })),
    )
    expect(state).toEqual({ either: null, secret: null, data: spelled })
    const input = { either: 'b', secret: null, data: { _id: 'b' } }
    expect(
      Result.getOrThrow(await inStore(store, Journal.append(at, fixture, { _tag: 'Put', input }))),
    ).toMatchObject({ revision: 2, state: input })
  })
})

const items = {
  null: Schema.Union([Schema.Null, Schema.Undefined, Schema.String]),
  undefined: Schema.Union([Schema.Undefined, Schema.Null, Schema.String]),
}
/** A machine over a list whose items take both forms of absence, the union naming `first` first. */
const absences = (first: keyof typeof items) => {
  const State = Schema.Struct({ v: Schema.Array(items[first]) })
  return Machine.make({
    state: State,
    transitions: {
      Put: Transition.make({
        state: State,
        input: State,
        apply: ({ state, input }) => [Transition.set(state.v, input.v)],
        emits: ({ input }) => [Transition.emit('Said', { v: input.v })],
      }),
    },
  })
}
const envelope = { null: '{"_id":"metakit/Undefined"}', undefined: '{"_id":"metakit/Null"}' }

describe('a history of format 1 where a place takes a null and an undefined', () => {
  it.each(absenceTexts)(
    'comes back byte for byte, and with its hash: $first first',
    async given => {
      const machine = absences(given.first)
      const history = await Effect.runPromise(History.decode(machine, given.text, limits))
      const v = given.first === 'null' ? null : undefined
      expect(history.start).toStrictEqual({ v: [v, v, 'a'] })
      expect(await Effect.runPromise(History.encode(machine, history))).toBe(given.text)
      expect(await Effect.runPromise(hashAny(machine, history))).toBe(given.hash)
    },
  )

  const said = /"metakit-history@1" has no way to write a null and an undefined apart/

  it.each([
    ['null', '"start":{"v":[null'],
    ['undefined', '"start":{"v":[null'],
    ['null', '"input":{"v":[null'],
    ['null', '"value":[null'],
    ['undefined', '"_tag":"Said","v":[null'],
  ] as const)(
    'is refused with an envelope it has not, as before: %s first, at %s',
    async (first, at) => {
      const machine = absences(first)
      const text = absenceTexts.find(each => each.first === first)?.text ?? ''
      expect(text.split(at)).toHaveLength(2)
      const newer = text.replace(at, at.replace('null', envelope[first]))
      const refused = await Effect.runPromise(Effect.flip(History.decode(machine, newer, limits)))
      expect(refused).toMatchObject({ _tag: 'HistoryDecodeError', phase: 'envelope' })
      expect(refused.message).toMatch(said)
      const now = newer.replace('metakit-history@1', 'metakit-history@2')
      if (at.includes('Said')) {
        // A step emits a null for an undefined now, so a record has one way to write it.
        expect(
          await Effect.runPromise(Effect.flip(History.decode(machine, now, limits))),
        ).toMatchObject({ _tag: 'HistoryDecodeError', phase: 'spelled-otherwise' })
        return
      }
      const read = await Effect.runPromise(History.decode(machine, now, limits))
      expect(await Effect.runPromise(History.encode(machine, read))).toBe(now)
    },
  )

  it('is not written with a value it has no text for', async () => {
    const machine = absences('null')
    const { text } = absenceTexts[0]
    const history = await Effect.runPromise(History.decode(machine, text, limits))
    if (history._tag !== 'Recorded') throw new Error(history._tag)
    const changed = { ...history, start: { v: [null, undefined, 'a'] } }
    const refused = await Effect.runPromise(Effect.flip(History.encode(machine, changed)))
    expect(refused).toMatchObject({ _tag: 'HistoryEncodeError', phase: 'schema' })
    expect(refused.message).toMatch(said)
    const now = await Effect.runPromise(
      History.encode(machine, { ...changed, format: History.FORMAT }),
    )
    expect(now).toContain('"start":{"v":[null,{"_id":"metakit/Undefined"},"a"]}')
  })

  it('is followed by one of the format written now, which names its hash', async () => {
    const machine = absences('null')
    const { text, hash } = absenceTexts[0]
    const before = await Effect.runPromise(History.decode(machine, text, limits))
    const previous = Option.some(await Effect.runPromise(hashAny(machine, before)))
    const begun = Result.getOrThrow(History.recording(machine, before.start, { previous }))
    const step = { _tag: 'Put', input: { v: [undefined] } } as const
    const { recording } = Result.getOrThrow(History.record(begun, step))
    const next = await Effect.runPromise(History.finish(recording))
    expect(next.format).toBe('metakit-history@3')
    const written = await Effect.runPromise(History.encode(machine, next))
    expect(written).toContain(`"previous":{"_tag":"Some","value":"${hash}"}`)
    expect(written).toContain('"input":{"v":[{"_id":"metakit/Undefined"}]}')
  })

  it('in a journal of format 2 is refused so too', async () => {
    const [{ journalText: text }] = codecTexts
    const newer = text.replace('"input":{"either":null', `"input":{"either":${envelope.null}`)
    expect(newer).not.toBe(text)
    const refused = await Effect.runPromise(Effect.flip(Journal.restore(newer, limits)))
    expect(refused).toMatchObject({ phase: 'envelope' })
    expect(refused.message).toContain('"metakit-journal@2" has no way to write')
    const read = async (format: string) =>
      Journal.encode(
        await Effect.runPromise(
          Journal.restore(newer.replace('metakit-journal@2', format), limits),
        ),
      )
    const now = newer.replace('metakit-journal@2', 'metakit-journal@4')
    expect(await read('metakit-journal@3')).toBe(now)
    expect(await read('metakit-journal@4')).toBe(now)
  })
})
