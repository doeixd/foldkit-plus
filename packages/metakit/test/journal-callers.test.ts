/**
 * What a journal takes from its caller: code it runs on a state, options, a
 * store's answer, handles and text. None of it reaches the log but through
 * what the journal read once and checked.
 */
import { Cause, Effect, Exit, Option, Predicate, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Fn from '../src/fn.js'
import { foreignLayer, runner as referenceRunner } from '../src/historyRunner.js'
import type { Runner } from '../src/historyTypes.js'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import { begin, restore as restoreSegment } from '../src/journalSegment.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Rec from '../src/ops/rec.js'
import * as Sets from '../src/ops/set.js'
import * as Transition from '../src/transition.js'

const budget = { steps: 200, evaluations: 200 }
const LIMITS = { maxBytes: 1_000_000, maxDepth: 64 }

const inMemory = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(
    Effect.provideServiceEffect(program, Journal.JournalStore, Journal.makeMemoryStore),
  )

const failure = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error('expected a failure')
  return Option.getOrThrow(Cause.findErrorOption(exit.cause))
}

const readLog = (stream: Journal.StreamId) =>
  Effect.flatMap(Journal.JournalStore, store => store.read(stream))

const Count = Schema.Struct({ count: Schema.Int })
const Counter = Machine.make({
  state: Count,
  transitions: {
    Add: Transition.make({
      state: Count,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    }),
  },
})
const add = { _tag: 'Add', input: {} } as const

const Timed = Schema.Struct({ when: Schema.Date, n: Schema.Int })
const hour = Operation.define({
  id: 'test.journal.hour',
  version: 1,
  args: [Schema.Date],
  returns: Schema.Int,
})
const day = Operation.define({
  id: 'test.journal.day',
  version: 1,
  args: [Schema.Date],
  returns: Schema.Int,
})
const Clock = Machine.make({
  state: Timed,
  transitions: {
    Tick: Transition.make({
      state: Timed,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.n, Num.add(state.n, Num.add(hour(state.when), day(state.when)))),
      ],
    }),
  },
})
const tick = { _tag: 'Tick', input: {} } as const
const clocks = (touch: (when: Date) => void) =>
  Operation.implementations(
    'test.journal',
    Operation.implement(hour, when => {
      touch(when)
      return 1
    }),
    Operation.implement(day, () => 1),
  )
const pure = clocks(() => {})
const meddling = clocks(when => when.setTime(9))
/** Written by hand, so it would be handed the `Date` its caller holds, where `Operation.implement` hands over a copy. */
const meddlingByHand = {
  ...pure,
  'test.journal.hour@1': {
    ...pure['test.journal.hour@1'],
    call: ([when]: ReadonlyArray<unknown>) => {
      if (when instanceof Date) when.setTime(9)
      return 1
    },
  },
}
const identities = {
  'test.journal.hour@1': Option.some('h1'),
  'test.journal.day@1': Option.some('d1'),
}
const start = () => ({ when: new Date(5), n: 0 })

describe('code of the caller’s that is given a state', () => {
  it('cannot change the checkpoint that follows its answer', async () => {
    const s = Journal.stream('predicate')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Clock, start(), {
          policy: Journal.makeRetention({ collapseStreamsOnExit: true }),
        })
        const { checkpointed, state, result } = yield* Journal.append(s, Clock, tick, {
          foreign: pure,
          foreignIdentities: identities,
          collapseOnExit: (before, after) => {
            before.when.setTime(9)
            after.when.setTime(9)
            return true
          },
        })
        expect(checkpointed).toBe(true)
        expect(state).toEqual({ when: new Date(5), n: 2 })
        expect(result).toMatchObject({ success: { state: { when: new Date(5), n: 2 } } })
        expect((yield* Journal.replay(s, { schema: Timed })).state).toEqual({
          when: new Date(5),
          n: 2,
        })
        const report = yield* Journal.verify(s, Clock, { budget }).pipe(
          Effect.provide(foreignLayer(pure, identities)),
        )
        expect(Journal.passed(report)).toBe(true)
      }),
    )
  })

  it('cannot change the state a step is committed or verified against', async () => {
    const s = Journal.stream('meddling')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Clock, start())
        yield* Journal.append(s, Clock, tick, { foreign: meddling, foreignIdentities: identities })
        expect((yield* Journal.replay(s, { schema: Timed })).state).toEqual({
          when: new Date(5),
          n: 2,
        })
        const report = yield* Journal.verify(s, Clock, { budget }).pipe(
          Effect.provide(foreignLayer(meddling, identities)),
        )
        expect(Journal.passed(report)).toBe(true)
      }),
    )
  })

  it('is not run where the implementation is written by hand', async () => {
    const s = Journal.stream('foreign')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Clock, start())
        const other = Journal.stream('by-hand')
        yield* Journal.open(other, Clock, start())
        const appended = yield* Effect.exit(
          Journal.append(other, Clock, tick, {
            // @ts-expect-error a table no `Operation` function made
            foreign: meddlingByHand,
            foreignIdentities: identities,
          }),
        )
        expect(String(appended)).toContain('did not make')
        const { state, revision } = yield* Journal.replay(other, { schema: Timed })
        expect({ state, revision }).toStrictEqual({ state: start(), revision: 0 })

        yield* Journal.append(s, Clock, tick, { foreign: pure, foreignIdentities: identities })
        const verified = (implementations: typeof pure) =>
          Journal.verify(s, Clock, { budget }).pipe(
            Effect.provide(foreignLayer(implementations, identities)),
          )
        expect(Journal.passed(yield* verified(pure))).toBe(true)
        // @ts-expect-error a table no `Operation` function made
        expect(() => verified(meddlingByHand)).toThrow('did not make')
      }),
    )
  })
})

describe('a part of the state or the input that a foreign operation keeps', () => {
  const At = Schema.Struct({ at: Schema.Date })
  const Setting = Machine.make({
    state: Timed,
    transitions: {
      Tick: Clock.transitions.Tick,
      Set: Transition.make({
        state: Timed,
        input: At,
        apply: ({ state, input }) => [Transition.set(state.n, hour(input.at))],
      }),
    },
  })
  /** It keeps what it is handed. */
  const keeping = (then: (when: Date) => void) => {
    const kept: Array<Date> = []
    const implementations = clocks(when => {
      kept.push(when)
      then(when)
    })
    return { kept, implementations }
  }

  it('does not reach the state that goes forward once it was compared', async () => {
    const s = Journal.stream('kept')
    const { kept, implementations } = keeping(() => {})
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setting, start(), {
          policy: Journal.makeRetention({ collapseStreamsOnExit: true }),
        })
        yield* Journal.append(s, Setting, tick, {
          foreign: implementations,
          foreignIdentities: identities,
          collapseOnExit: () => {
            for (const when of kept) when.setTime(9)
            return true
          },
        })
        expect(kept).not.toEqual([])
        const { segments } = yield* readLog(s)
        expect(segments.map(({ start: from }) => from)).toEqual([
          { when: new Date(5).toJSON(), n: 0 },
          { when: new Date(5).toJSON(), n: 2 },
        ])
        const report = yield* Journal.verify(s, Setting, { budget }).pipe(
          Effect.provide(foreignLayer(pure, identities)),
        )
        expect(Journal.passed(report)).toBe(true)
      }),
    )
  })

  it('nor does one it gave the step', async () => {
    const Part = Schema.Struct({ k: Schema.Int })
    const Parted = Schema.Struct({ part: Part, n: Schema.Int })
    const now = Operation.define({
      id: 'test.journal.now',
      version: 1,
      args: [Schema.Int],
      returns: Part,
    })
    const Stamping = Machine.make({
      state: Parted,
      transitions: {
        Stamp: Transition.make({
          state: Parted,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.part, now(state.n))],
        }),
      },
    })
    const given = { k: 7 }
    const s = Journal.stream('given')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(
          s,
          Stamping,
          { part: { k: 5 }, n: 0 },
          {
            policy: Journal.makeRetention({ collapseStreamsOnExit: true }),
          },
        )
        const { state, result } = yield* Journal.append(
          s,
          Stamping,
          { _tag: 'Stamp', input: {} },
          {
            foreign: Operation.implementations(
              'test.journal',
              Operation.implement(now, () => given),
            ),
            foreignIdentities: { 'test.journal.now@1': Option.some('n1') },
            collapseOnExit: () => {
              given.k = 9
              return true
            },
          },
        )
        expect(result).toMatchObject({ _tag: 'Success' })
        expect(state).toEqual({ part: { k: 7 }, n: 0 })
        const { segments } = yield* readLog(s)
        expect(segments.at(-1)!.start).toEqual({ part: { k: 7 }, n: 0 })
      }),
    )
  })

  it('leaves the input recorded as it was given', async () => {
    const s = Journal.stream('input')
    const { implementations } = keeping(when => when.setTime(9))
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setting, start())
        yield* Journal.append(
          s,
          Setting,
          { _tag: 'Set', input: { at: new Date(7) } },
          { foreign: implementations, foreignIdentities: identities },
        )
        const [entry] = (yield* readLog(s)).segments[0]!.entries
        expect(entry!.command).toMatchObject({ input: { at: new Date(7).toJSON() } })
      }),
    )
  })
})

describe('a command that is recorded', () => {
  const At = Schema.Struct({ at: Schema.Date })
  const Setting = Machine.make({
    state: Timed,
    transitions: {
      Set: Transition.make({
        state: Timed,
        input: At,
        apply: ({ state, input }) => [Transition.set(state.n, hour(input.at))],
      }),
    },
  })

  it('holds a date of its own, though the journal gave the caller’s', async () => {
    const s = Journal.stream('given-back')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setting, start())
        const { state } = yield* Journal.install(s, Setting, Journal.authority('ops'), [])
        const { when } = state
        yield* Journal.append(
          s,
          Setting,
          { _tag: 'Set', input: { at: when } },
          { foreign: clocks(() => when.setTime(9)), foreignIdentities: identities },
        )
        expect(when).toEqual(new Date(9))
        const entry = (yield* readLog(s)).segments.at(-1)!.entries[0]
        expect(entry!.command).toMatchObject({ input: { at: new Date(5).toJSON() } })
      }),
    )
  })

  it('is not run on a second reading, where the first was refused', async () => {
    const s = Journal.stream('second-reading')
    let ran = 0
    let read = 0
    const changing = new Proxy(
      { at: new Date(5) },
      {
        getOwnPropertyDescriptor: (target, key) =>
          read++ === 0
            ? { get: () => new Date(5), enumerable: true, configurable: true }
            : Reflect.getOwnPropertyDescriptor(target, key),
      },
    )
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setting, start())
        const refused = yield* Effect.flip(
          Journal.appendRaw(
            s,
            Setting,
            { _tag: 'Set', input: changing },
            { foreign: clocks(() => ran++), foreignIdentities: identities },
          ),
        )
        expect(refused).toMatchObject({ _tag: 'UnrecordableError', reason: 'unencodable' })
        expect(ran).toBe(0)
        const { result } = yield* Journal.appendRaw(s, Setting, { _tag: 'Set', input: { at: 5 } })
        expect(result).toMatchObject({ failure: { why: { _tag: 'Input' } } })
      }),
    )
  })
})

describe('a text that pins less than its arms need', () => {
  it('does not pass, whichever foreign operation it leaves out', async () => {
    const s = Journal.stream('unpinned')
    const text = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Clock, start())
        yield* Journal.append(s, Clock, tick, { foreign: pure, foreignIdentities: identities })
        return Journal.encode(yield* readLog(s))
      }),
    )
    const verified = (each: string) =>
      Effect.runPromise(
        Journal.verifyDecoded(each, Clock, { budget, ...LIMITS }).pipe(
          Effect.provide(foreignLayer(pure, identities)),
        ),
      )
    expect(Journal.passed(await verified(text))).toBe(true)
    for (const name of Object.keys(identities)) {
      const edited = JSON.parse(text)
      delete edited.segments[0].pins.foreign[name]
      const report = await verified(JSON.stringify(edited))
      expect(report.segments[0]!.verification.identity).toEqual({
        _tag: 'Unknown',
        arms: [],
        foreign: [name],
      })
      expect(Journal.passed(report)).toBe(false)
    }
  })

  it('is not completed by a later append, and is not migrated', async () => {
    const s = Journal.stream('completed')
    await inMemory(
      Effect.gen(function* () {
        const options = { foreign: pure, foreignIdentities: identities }
        yield* Journal.open(s, Clock, start())
        yield* Journal.append(s, Clock, tick, options)
        const text = JSON.parse(Journal.encode(yield* readLog(s)))
        delete text.segments[0].pins.foreign['test.journal.hour@1']
        const store = yield* Journal.makeMemoryStore
        yield* store.create(yield* Journal.restore(JSON.stringify(text), LIMITS))
        const here = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
          Effect.provideService(program, Journal.JournalStore, store)

        const same = Migration.machine({
          from: Clock,
          to: Clock,
          state: Migration.make({
            from: Timed,
            to: Timed,
            transform: ({ from }) => Rec.make(Timed, { when: from.when, n: from.n }),
          }),
          commands: ({ from, to }) => [Migration.keep(from.Tick, to.Tick)],
        })
        expect(
          yield* Effect.flip(here(Journal.migrate(s, same, { foreignIdentities: identities }))),
        ).toMatchObject({ _tag: 'CrossSegmentError', reason: 'drifted-pins' })

        yield* here(Journal.append(s, Clock, tick, options))
        const report = yield* here(Journal.verify(s, Clock, { budget })).pipe(
          Effect.provide(foreignLayer(pure, identities)),
        )
        expect(report.segments.map(({ verification }) => verification.identity)).toEqual([
          { _tag: 'Unknown', arms: [], foreign: ['test.journal.hour@1'] },
          { _tag: 'Pinned' },
        ])
        expect(Journal.passed(report)).toBe(false)
      }),
    )
  })

  it('a foreign operation no earlier arm calls joins the segment', async () => {
    const Both = Machine.make({
      state: Timed,
      transitions: {
        Reset: Transition.make({
          state: Timed,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, 0)],
        }),
        Tick: Clock.transitions.Tick,
      },
    })
    const s = Journal.stream('joined')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Both, start())
        yield* Journal.append(s, Both, { _tag: 'Reset', input: {} })
        yield* Journal.append(s, Both, tick, { foreign: pure, foreignIdentities: identities })
        const { segments } = yield* readLog(s)
        expect(segments).toHaveLength(1)
        expect(Object.keys(segments[0]!.pins.foreign)).toHaveLength(2)
      }),
    )
  })
})

describe('a foreign operation a reduction calls', () => {
  it('is pinned as one a write calls', async () => {
    const plus = Operation.define({
      id: 'test.journal.sum',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
    })
    const Items = Schema.Struct({ items: Schema.Array(Count), total: Schema.Int })
    const Summing = Machine.make({
      state: Items,
      transitions: {
        Sum: Transition.make({
          state: Items,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(
              state.total,
              Arr.reduce(state.items, plus, each => each.count),
            ),
          ],
        }),
      },
    })
    const foreign = Operation.implementations(
      'test.journal.sum',
      Operation.implement(plus, (a, b) => a + b),
    )
    const by = (identity: string) => ({
      foreign,
      foreignIdentities: { 'test.journal.sum@1': Option.some(identity) },
    })
    const s = Journal.stream('reduced')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Summing, { items: [{ count: 1 }, { count: 2 }], total: 0 })
        const sum = { _tag: 'Sum', input: {} } as const
        expect((yield* Journal.append(s, Summing, sum, by('one'))).state.total).toBe(3)
        yield* Journal.append(s, Summing, sum, by('two'))
        const { segments } = yield* readLog(s)
        expect(segments.map(({ pins }) => pins.foreign)).toEqual(
          ['one', 'two'].map(value => ({ 'test.journal.sum@1': { _tag: 'Some', value } })),
        )
        const unnamed = yield* Journal.verify(s, Summing, { budget }).pipe(
          Effect.provide(foreignLayer(foreign)),
        )
        expect(Journal.passed(unnamed)).toBe(false)
      }),
    )
  })
})

describe('a foreign operation that defines another', () => {
  it('is pinned beside the one a write calls, since a step runs it as it is bound now', async () => {
    const rate = Operation.define({
      id: 'test.journal.rate',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    const bound = (by: number) =>
      Operation.implementations(
        'rate',
        Operation.implement(rate, n => n * by),
      )
    const due = Operation.derived({
      id: 'test.journal.due',
      version: 1,
      definition: Fn.make({ n: Schema.Int }, ({ n }) => rate(n)).returns(Schema.Int),
      args: p => [p.n],
      foreign: bound(2),
      claims: {},
    })
    const Billing = Machine.make({
      state: Count,
      transitions: {
        Bill: Transition.make({
          state: Count,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.count, due(state.count))],
        }),
      },
    })
    const s = Journal.stream('billed')
    const foreign = Operation.implementations('billing', due.implementation)
    const names = { 'test.journal.due@1': Option.some('one') }
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Billing, { count: 3 })
        const bill = { _tag: 'Bill', input: {} } as const
        const given = { foreign, foreignIdentities: names }
        expect((yield* Journal.append(s, Billing, bill, given)).state.count).toBe(6)
        const [segment] = (yield* readLog(s)).segments
        expect(segment!.pins.foreign).toEqual({
          'test.journal.due@1': { _tag: 'Some', value: 'one' },
          'test.journal.rate@1': { _tag: 'None' },
        })
        const report = yield* Journal.verify(s, Billing, { budget }).pipe(
          Effect.provide(foreignLayer(foreign, names)),
        )
        expect(report.segments[0]!.verification.run).toMatchObject({ _tag: 'Agreed' })
        expect(Journal.passed(report)).toBe(false)
      }),
    )
  })
})

describe('a text edited beside a value or a name that is hard to read', () => {
  it('is reported where a bigint stands beside the changed field, and compacts nothing', async () => {
    const Big = Schema.Struct({ big: Schema.BigInt, count: Schema.Int })
    const BigMachine = Machine.make({
      state: Big,
      transitions: {
        Add: Transition.make({
          state: Big,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
        }),
      },
    })
    const s = Journal.stream('big')
    await inMemory(
      Effect.gen(function* () {
        const policy = Journal.makeRetention({ maxEntries: Option.some(0) })
        yield* Journal.open(s, BigMachine, { big: 7n, count: 0 }, { policy })
        yield* Journal.checkpoint(s, BigMachine)
        const text = JSON.parse(Journal.encode(yield* readLog(s)))
        text.segments[1].start.count = 5
        const edited = JSON.stringify(text)
        const report = yield* Journal.verifyDecoded(edited, BigMachine, { budget, ...LIMITS })
        const parted = { _tag: 'CheckpointStateMismatch', segmentIndex: 1, places: [['count']] }
        expect(report.boundaryFailures).toEqual([parted])
        const store = yield* Journal.makeMemoryStore
        yield* store.create(yield* Journal.restore(edited, LIMITS))
        const refused = yield* Effect.flip(
          Effect.provideService(Journal.compact(s, Big), Journal.JournalStore, store),
        )
        expect(refused).toMatchObject({ _tag: 'JournalContinuityError', reason: parted })
      }),
    )
  })

  it.each(['constructor', 'toString', '__proto__'])('is reported where it pins %s', async name => {
    const s = Journal.stream('named')
    const text = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        return Journal.encode(yield* readLog(s))
      }),
    )
    const edited = text.replace('"arms":{', `"arms":{"${name}":{"_tag":"None"},`)
    const asked: Array<ReadonlyArray<string>> = []
    const runner: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) => {
        asked.push([...arms])
        return referenceRunner.prepare(machine, arms, mode)
      },
    }
    const report = await Effect.runPromise(
      Journal.verifyDecoded(edited, Counter, { budget, ...LIMITS, runner }),
    )
    expect(report.segments[0]!.verification.identity).toMatchObject({
      _tag: 'Drifted',
      arms: [name],
    })
    // A runner looks an arm up by its name, so it is asked only for those the machine has.
    expect(asked).toEqual([['Add']])
    expect(Journal.passed(report)).toBe(false)
  })
})

describe('a runner', () => {
  const Doubling = Machine.make({
    state: Count,
    transitions: {
      Add: Transition.make({
        state: Count,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, state.count))],
      }),
    },
  })
  const s = Journal.stream('runner')
  const verified = (runner: Runner) =>
    inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 1 })
        yield* Journal.append(s, Counter, add)
        return yield* Journal.verify(s, Counter, { budget, runner })
      }),
    )

  it('made from another definition does not pass, though its answers agree', async () => {
    // The state Schema and arm are Counter's own; only what the arm does is another.
    const stale: Runner = {
      ...referenceRunner,
      prepare: (_machine, arms, mode) =>
        // cast: a stale runner is one whose machine is not the one it is asked about
        referenceRunner.prepare(Doubling as never, arms, mode) as never,
    }
    const silent: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(referenceRunner.prepare(machine, arms, mode), ({ step }) => ({
          hashes: new Map(),
          step,
        })),
    }
    expect(Journal.passed(await verified(referenceRunner))).toBe(true)
    const emptying: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(stale.prepare(machine, arms, mode), prepared => {
          if (Array.isArray(arms)) arms.length = 0
          return prepared
        }),
    }
    for (const runner of [stale, silent, emptying]) {
      const report = await verified(runner)
      expect(report.segments[0]!.verification).toEqual({
        identity: { _tag: 'Pinned' },
        run: { _tag: 'OtherDefinitions', arms: ['Add'] },
      })
      expect(Journal.passed(report)).toBe(false)

      const begun = Result.getOrThrow(History.recording(Counter, { count: 1 }))
      const { recording } = Result.getOrThrow(History.record(begun, add))
      const checked = await Effect.runPromise(
        Effect.flatMap(History.finish(recording), history =>
          History.verify(Counter, history, runner, { budget }),
        ),
      )
      expect(checked).toEqual({
        identity: { _tag: 'Pinned' },
        run: { _tag: 'OtherDefinitions', arms: ['Add'] },
        verified: Result.fail({ _tag: 'NotPassed' }),
      })
    }
  })

  it('of another definition does not pass where a raw command reaches the arm', async () => {
    const other: Runner = {
      ...referenceRunner,
      prepare: (_machine, arms, mode) =>
        // cast: a stale runner is one whose machine is not the one it is asked about
        referenceRunner.prepare(Doubling as never, arms, mode) as never,
    }
    // From 1, adding one and doubling both give 2.
    const reaching = (message: unknown, expect: Parameters<typeof written.sendRaw>[1]) =>
      written.sendRaw({ message }, expect).done()
    const written = History.author(Counter, { count: 1 })
    const admitted = reaching(
      { _tag: 'Add', input: {} },
      History.Expect.admitted(({ next }) => Eq.is(next.count, 2)),
    )
    const run = (history: typeof admitted, runner: Runner) =>
      Effect.runPromise(
        Effect.map(History.verify(Counter, history, runner, { budget }), answer => answer.run),
      )
    expect(await run(admitted, referenceRunner)).toMatchObject({ _tag: 'Agreed' })
    expect(await run(admitted, other)).toEqual({ _tag: 'OtherDefinitions', arms: ['Add'] })
    const unknown = reaching(
      { _tag: 'Gone', input: {} },
      History.Expect.refused({ _tag: 'UnknownMessage' }),
    )
    expect(await run(unknown, referenceRunner)).toMatchObject({ _tag: 'Agreed' })
  })

  it('cannot change the state its answer is compared with', async () => {
    const Dated = Machine.make({
      state: Timed,
      transitions: {
        Next: Transition.make({
          state: Timed,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })
    const changing: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(referenceRunner.prepare(machine, arms, mode), prepared => ({
          ...prepared,
          step: (state, command) =>
            Effect.map(prepared.step(state, command), answer => {
              // The answer is right, and holds a date of its own; what it was given is changed after.
              const own = structuredClone(answer)
              if (Predicate.hasProperty(state, 'when') && state.when instanceof Date) {
                state.when.setTime(9)
              }
              return own
            }),
        })),
    }
    const report = await inMemory(
      Effect.gen(function* () {
        const dated = Journal.stream('dated')
        yield* Journal.open(dated, Dated, start())
        yield* Journal.append(dated, Dated, { _tag: 'Next', input: {} })
        yield* Journal.append(dated, Dated, { _tag: 'Next', input: {} })
        return yield* Journal.verify(dated, Dated, { budget, runner: changing })
      }),
    )
    expect(Journal.passed(report)).toBe(true)
  })

  it('says its fidelity once', async () => {
    let asked = 0
    const runner: Runner = {
      ...referenceRunner,
      get fidelity() {
        return asked++ === 0 ? ('state-only' as const) : ('full' as const)
      },
    }
    const report = await verified(runner)
    expect(asked).toBe(1)
    expect(Journal.passed(report)).toBe(false)
  })
})

const carrying = (by: number) =>
  Migration.machine({
    from: Counter,
    to: Counter,
    state: Migration.make({
      from: Count,
      to: Count,
      transform: ({ from }) => Rec.make(Count, { count: Num.add(from.count, by) }),
    }),
    commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
  })
const doubling = Migration.machine({
  from: Counter,
  to: Counter,
  state: Migration.make({
    from: Count,
    to: Count,
    transform: ({ from }) => Rec.make(Count, { count: Num.add(from.count, from.count) }),
  }),
  commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
})

describe('a migration', () => {
  const migrated = (s: Journal.StreamId) =>
    Effect.gen(function* () {
      yield* Journal.open(s, Counter, { count: 1 }, { policy: keepLast })
      yield* Journal.migrate(s, carrying(1))
      yield* Journal.checkpoint(s, Counter)
    })
  const keepLast = Journal.makeRetention({ maxEntries: Option.some(0) })

  it('is accepted by its index, never by what the caller’s list answers', async () => {
    const s = Journal.stream('listed')
    await inMemory(
      Effect.gen(function* () {
        yield* migrated(s)
        const yes: Array<number> = []
        yes.includes = () => true
        const getter = Object.defineProperty([0], 0, { get: () => 1, enumerable: true })
        for (const acceptMigrations of [yes, getter, [1.5]]) {
          const exit = yield* Effect.exit(Journal.compact(s, Count, { acceptMigrations }))
          expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('acceptMigrations')
        }
        // One whose own properties say 7 is not one of the index another read gives.
        const two = new Proxy([7], {
          get: (target, key) => (key === '0' ? 1 : Reflect.get(target, key)),
        })
        for (const acceptMigrations of [[7], two]) {
          expect(yield* Journal.compact(s, Count, { acceptMigrations })).toMatchObject({
            droppedSegments: 0,
          })
        }
        expect(yield* Journal.compact(s, Count, { acceptMigrations: [1] })).toMatchObject({
          droppedSegments: 2,
          crossedMigrations: [1],
        })
      }),
    )
  })

  it('is told from another one that gives the same start', async () => {
    const s = Journal.stream('which')
    await inMemory(
      Effect.gen(function* () {
        yield* migrated(s)
        const log = yield* readLog(s)
        const crossing = (mm: typeof doubling) =>
          Effect.map(Journal.replayAcross(log, [mm]), ({ crossings }) => crossings)
        expect(yield* crossing(carrying(1))).toEqual([
          { _tag: 'Agreed', segmentIndex: 1, migration: 'Same' },
        ])
        expect(yield* crossing(doubling)).toEqual([
          { _tag: 'Agreed', segmentIndex: 1, migration: 'Changed' },
        ])
      }),
    )
  })

  it('is not run from a state Schema the log did not have', async () => {
    const Other = Schema.Struct({ count: Schema.Int, extra: Schema.optionalKey(Schema.String) })
    const OtherMachine = Machine.make({ state: Other, transitions: {} })
    const from = Migration.machine({
      from: OtherMachine,
      to: Counter,
      state: Migration.make({
        from: Other,
        to: Count,
        transform: ({ from: old }) => Rec.make(Count, { count: old.count }),
      }),
      commands: () => [],
    })
    const s = Journal.stream('endpoints')
    await inMemory(
      Effect.gen(function* () {
        yield* migrated(s)
        yield* Journal.migrate(s, carrying(1))
        const log = yield* readLog(s)
        expect(yield* Effect.flip(Journal.replayAcross(log, [carrying(1), from]))).toMatchObject({
          _tag: 'JournalLogError',
          segmentIndex: 3,
          reason: 'schema-changed',
        })
      }),
    )
  })
})

describe('a record a step emitted', () => {
  it('is compared whole, in a map and in a set alike', async () => {
    const Many = Schema.Struct({
      map: Schema.ReadonlyMap(Schema.String, Schema.Int),
      set: Sets.of(Schema.String),
    })
    const Telling = Machine.make({
      state: Count,
      transitions: {
        Tell: Transition.make({
          state: Count,
          input: Many,
          apply: () => [],
          emits: ({ input }) => [Transition.emit('Told', { map: input.map, set: input.set })],
        }),
      },
    })
    const s = Journal.stream('told')
    const text = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Telling, { count: 0 })
        yield* Journal.append(s, Telling, {
          _tag: 'Tell',
          input: { map: new Map([['a', 1]]), set: new Set(['x']) },
        })
        return Journal.encode(yield* readLog(s))
      }),
    )
    const verified = (each: string) =>
      Effect.runPromise(Journal.verifyDecoded(each, Telling, { budget, ...LIMITS }))
    expect(Journal.passed(await verified(text))).toBe(true)
    const editing = (edit: (emitted: Array<unknown>) => void) => {
      const edited = JSON.parse(text)
      edit(edited.segments[0].entries[0].outcome.emitted)
      return JSON.stringify(edited)
    }
    const [told] = JSON.parse(text).segments[0].entries[0].outcome.emitted
    const cases: ReadonlyArray<readonly [number, (emitted: Array<unknown>) => void]> = [
      [0, emitted => emitted.splice(0, 1, { ...told, map: [['a', 2]] })],
      [0, emitted => emitted.splice(0, 1, { ...told, set: ['y'] })],
      [0, emitted => emitted.splice(0, 1)],
      [1, emitted => emitted.push(told)],
    ]
    for (const [index, edit] of cases) {
      const report = await verified(editing(edit))
      expect(report.segments[0]!.verification.run).toMatchObject({
        _tag: 'Differs',
        fields: [{ _tag: 'Emitted', index }],
      })
    }
  })
})

describe('a write an install refuses', () => {
  it.each<readonly [string, ReadonlyArray<string>, unknown, ReadonlyArray<string>]>([
    ['is named by its place where its value is a NaN', ['count'], Number.NaN, ['count']],
    ['is named by nothing where the state has no such place', ['told-you'], Number.NaN, []],
  ])('%s', async (_, path, value, at) => {
    const s = Journal.stream('nan')
    const refused = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        return yield* Effect.flip(
          Journal.install(s, Counter, Journal.authority('ops'), [
            { kind: 'path', path: ['count'], value: 1 },
            { kind: 'path', path, value },
          ]),
        )
      }),
    )
    expect(refused).toMatchObject({ _tag: 'JournalInstallError', reason: 'invalid-write', at })
  })
})

describe('what is written can be read back', () => {
  it('an installed write with a field of the caller’s own is refused', async () => {
    const s = Journal.stream('extra')
    const write = { kind: 'path' as const, path: ['count'], value: 50 }
    const labelled = { ...write, source: 'server' }
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        const by = Journal.authority('ops')
        expect(yield* Effect.flip(Journal.install(s, Counter, by, [labelled]))).toMatchObject({
          _tag: 'JournalInstallError',
          reason: 'invalid-write',
          at: ['count'],
        })
        yield* Journal.install(s, Counter, by, [write])
        const log = yield* readLog(s)
        const back = yield* Journal.restore(Journal.encode(log), LIMITS)
        expect(back.segments).toEqual(log.segments)
        const unnamed = JSON.parse(Journal.encode(log))
        unnamed.segments[1].boundary.authority = ''
        expect(yield* Effect.flip(Journal.restore(JSON.stringify(unnamed), LIMITS))).toMatchObject({
          _tag: 'HistoryDecodeError',
          phase: 'schema',
        })
      }),
    )
  })

  it('a queue of pending commands whose ids the decoder refuses is refused', async () => {
    const command = { _tag: 'Sent' as const, arm: 'Add' as const, input: {}, supplied: {} }
    const queue = (...ids: ReadonlyArray<string>) =>
      Journal.encodePending(
        Counter,
        ids.map(id => ({ id, command })),
      )
    const text = await Effect.runPromise(queue('a', 'b'))
    expect(await Effect.runPromise(Journal.decodePending(Counter, text, LIMITS))).toHaveLength(2)
    for (const ids of [['a', 'a'], [''], ['a\n']]) {
      expect(await Effect.runPromise(Effect.flip(queue(...ids)))).toMatchObject({
        _tag: 'HistoryEncodeError',
        entry: ids.length - 1,
      })
    }
    const twice = text.replace('"b"', '"a"')
    expect(
      await Effect.runPromise(Effect.flip(Journal.decodePending(Counter, twice, LIMITS))),
    ).toMatchObject({ detail: 'pending item 1: a duplicate id' })
  })

  it('a pending command that no longer fits its arm without its secret is refused', async () => {
    const Sign = Schema.Struct({ token: Schema.Option(Schema.Redacted(Schema.String)) })
    const signs = (input: typeof Sign) =>
      Machine.make({
        state: Count,
        transitions: { Sign: Transition.make({ state: Count, input, apply: () => [] }) },
      })
    const queue = [
      {
        id: 'a',
        command: {
          _tag: 'Sent' as const,
          arm: 'Sign' as const,
          input: { token: Option.some(Redacted.make('SENTINEL')) },
          supplied: {},
        },
      },
    ]
    const lenient = signs(Sign)
    const text = await Effect.runPromise(Journal.encodePending(lenient, queue))
    expect(text).not.toContain('SENTINEL')
    expect(await Effect.runPromise(Journal.decodePending(lenient, text, LIMITS))).toMatchObject([
      { command: { input: { token: Option.none() } } },
    ])
    const strict = signs(Sign.check(Schema.makeFilter(({ token }) => Option.isSome(token))))
    expect(
      await Effect.runPromise(Effect.flip(Journal.encodePending(strict, queue))),
    ).toMatchObject({ _tag: 'HistoryEncodeError', entry: 0 })
  })

  it('refuses a pending command whose input fails its check in recorded order', async () => {
    const input = Schema.Struct({ items: Sets.of(Schema.String) }).check(
      Schema.makeFilter(({ items }) => [...items][0] === 'b'),
    )
    const machine = Machine.make({
      state: Count,
      transitions: { Add: Transition.make({ state: Count, input, apply: () => [] }) },
    })
    const queue = (items: string[]) =>
      Journal.encodePending(machine, [
        {
          id: 'a',
          command: { _tag: 'Sent', arm: 'Add', input: { items: new Set(items) }, supplied: {} },
        },
      ])
    const text = await Effect.runPromise(queue(['b', 'c']))
    expect(await Effect.runPromise(Journal.decodePending(machine, text, LIMITS))).toMatchObject([
      { command: { input: { items: new Set(['b', 'c']) } } },
    ])
    expect(Schema.is(input)({ items: new Set(['b', 'a']) })).toBe(true)
    expect(await Effect.runPromise(Effect.flip(queue(['b', 'a'])))).toMatchObject({
      _tag: 'HistoryEncodeError',
      entry: 0,
    })
  })

  it('a pending command that is read back as another one is refused', async () => {
    /** Its constructor is its author’s own, and counts one more each time a text is read through it. */
    class Later extends Schema.Class<Later>('Later')({ x: Schema.Int }) {
      constructor(props: { readonly x: number }, options?: Schema.MakeOptions) {
        super(props, options)
        Object.assign(this, { x: props.x + 1 })
      }
    }
    const Marking = Machine.make({
      state: Count,
      transitions: {
        Mark: Transition.make({
          state: Count,
          input: Schema.Struct({ at: Later }),
          apply: () => [],
        }),
      },
    })
    const command = {
      _tag: 'Sent' as const,
      arm: 'Mark' as const,
      input: { at: new Later({ x: 1 }) },
      supplied: {},
    }
    expect(
      await Effect.runPromise(Effect.flip(Journal.encodePending(Marking, [{ id: 'a', command }]))),
    ).toMatchObject({ _tag: 'HistoryEncodeError', entry: 0 })
  })

  it('a pending command says which member of a union its text is of', async () => {
    const Loose = Schema.Struct({ at: Schema.Union([Schema.String, Schema.Date]) })
    const Marking = Machine.make({
      state: Count,
      transitions: { Mark: Transition.make({ state: Count, input: Loose, apply: () => [] }) },
    })
    const pending = (at: string | Date) =>
      Journal.encodePending(Marking, [
        { id: 'a', command: { _tag: 'Sent', arm: 'Mark', input: { at }, supplied: {} } },
      ])
    expect(await Effect.runPromise(pending('noon'))).toContain('noon')
    const dated = await Effect.runPromise(pending(new Date(5)))
    expect(await Effect.runPromise(Journal.decodePending(Marking, dated, LIMITS))).toMatchObject([
      { command: { input: { at: new Date(5) } } },
    ])
  })

  it('a log no store could have given is not written', async () => {
    const s = Journal.stream('unwritten')
    const log = await inMemory(Effect.andThen(Journal.open(s, Counter, { count: 0 }), readLog(s)))
    const thrown = (given: Journal.JournalLog) => {
      try {
        return Journal.encode(given)
      } catch (error) {
        return error
      }
    }
    expect(thrown({ ...log, segments: [] })).toMatchObject({
      _tag: 'JournalLogError',
      reason: 'empty',
    })
    const copied = log.segments.map(segment => ({ ...segment }))
    expect(thrown({ ...log, segments: copied })).toMatchObject({ reason: 'not-owned' })
    expect(thrown({ ...log, entriesSinceCompact: -1 })).toMatchObject({ reason: 'discontinuous' })
  })

  it('a log with no segment is no log to replay', async () => {
    const s = Journal.stream('none')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        const log = yield* readLog(s)
        expect(
          yield* Effect.flip(Journal.replayAcross({ ...log, segments: [] }, [])),
        ).toMatchObject({ _tag: 'JournalLogError', reason: 'empty' })
        let asked = 0
        const changing = {
          ...log,
          get segments() {
            return asked++ === 0 ? log.segments : []
          },
        }
        expect((yield* Journal.replayAcross(changing, [carrying(0)])).state).toEqual({ count: 0 })
        const copied = { ...log, segments: log.segments.map(segment => ({ ...segment })) }
        expect(yield* Effect.flip(Journal.replayAcross(copied, []))).toMatchObject({
          reason: 'not-owned',
        })
      }),
    )
  })
})

describe('a refusal of a start', () => {
  const Dated = Schema.Struct({
    items: Schema.ReadonlyMap(Schema.Struct({ id: Schema.String }), Schema.Date),
  })
  const Items = Machine.make({
    state: Dated,
    transitions: {
      Stay: Transition.make({ state: Dated, input: Schema.Struct({}), apply: () => [] }),
    },
  })
  const key = { id: 'a', extra: Redacted.make('SENTINEL') }
  const marked = Object.assign(new Date(5), { extra: 1 })
  it.each([
    { where: 'at a value', id: { id: 'a' }, when: marked },
    { where: 'at a value whose key has more than it declares', id: key, when: marked },
  ])('names no object of the caller’s, $where', async ({ id, when }) => {
    const refused = await inMemory(
      Effect.flip(Journal.open(Journal.stream('keys'), Items, { items: new Map([[id, when]]) })),
    )
    if (refused._tag !== 'JournalInvalidStartError') throw new Error(refused._tag)
    expect(refused.at).toEqual([{ _tag: 'Field', name: 'items' }])
  })

  it('nor does one of a migration, in what it was supplied and in what was in flight', async () => {
    const Putting = Machine.make({
      state: Count,
      transitions: { Put: Transition.make({ state: Count, input: Dated, apply: () => [] }) },
    })
    const mm = Migration.machine({
      from: Putting,
      to: Putting,
      state: Migration.make({
        from: Count,
        to: Count,
        supplied: Dated.fields,
        transform: ({ from }) => Rec.make(Count, { count: from.count }),
      }),
      commands: ({ from, to }) => [Migration.keep(from.Put, to.Put)],
    })
    const s = Journal.stream('migrated-keys')
    const items = new Map([[key, marked]])
    const [refused, upcast] = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Putting, { count: 0 })
        const why = yield* Effect.flip(Journal.migrate(s, mm, { supplied: { items } }))
        const { upcast } = yield* Journal.migrate(s, mm, {
          supplied: { items: new Map() },
          inFlight: [{ _tag: 'Sent', arm: 'Put', input: { items }, supplied: {} }],
        })
        return [why, upcast] as const
      }),
    )
    const at = [{ _tag: 'Field', name: 'items' }]
    expect(refused).toMatchObject({ _tag: 'MigrationRefused', why: { _tag: 'Supplied', at } })
    expect(upcast).toMatchObject([{ failure: { _tag: 'UpcastRefused', at } }])
  })
})

describe('the indentation of a text', () => {
  it('is a number, so the text can be read', async () => {
    // cast: what no JavaScript caller is stopped from giving
    const options = { space: 'x' } as never
    const log = await inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('space')
        yield* Journal.open(s, Counter, { count: 0 })
        return yield* readLog(s)
      }),
    )
    expect(() => Journal.encode(log, options)).toThrow('space must be a number')
    const exit = await Effect.runPromiseExit(Journal.encodePending(Counter, [], options))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('space must be a number')
  })
})

describe('what is read once', () => {
  it('the limits of a text', async () => {
    const text = await inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('limits')
        yield* Journal.open(s, Counter, { count: 0 })
        return Journal.encode(yield* readLog(s))
      }),
    )
    for (const [name, phase] of [
      ['maxBytes', 'bytes'],
      ['maxDepth', 'depth'],
    ] as const) {
      let asked = 0
      const growing = Object.defineProperty({ ...LIMITS }, name, {
        get: () => (asked++ === 0 ? 1 : LIMITS[name]),
      })
      const decoders: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        Journal.restore(text, growing),
        Journal.verifyDecoded(
          text,
          Counter,
          Object.defineProperties({ budget, ...LIMITS }, Object.getOwnPropertyDescriptors(growing)),
        ),
        Journal.decodePending(Counter, '[{"a":{"b":1}}]', growing),
      ]
      for (const decoder of decoders) {
        asked = 0
        expect(await Effect.runPromise(Effect.flip(decoder))).toMatchObject({ phase })
      }
    }
  })

  it('the version of a store’s answer, which is a text', async () => {
    const s = Journal.stream('version')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        const store = yield* Journal.JournalStore
        const log = yield* store.read(s)
        const lying: Journal.JournalStoreService = {
          ...store,
          // cast: a store written in JavaScript
          read: () => Effect.succeed({ ...log, version: Redacted.make('SENTINEL') as never }),
          commit: () => Effect.die('nothing may be committed'),
        }
        const refused = yield* Effect.flip(
          Effect.provideService(Journal.append(s, Counter, add), Journal.JournalStore, lying),
        )
        expect(refused).toEqual(
          new Journal.JournalLogError({ stream: s.name, segmentIndex: 0, reason: 'no-version' }),
        )
      }),
    )
  })

  it('a store’s list of segments', async () => {
    const s = Journal.stream('shrinking')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        yield* Journal.checkpoint(s, Counter)
        const store = yield* Journal.JournalStore
        const log = yield* store.read(s)
        let asked = 0
        const segments = new Proxy([...log.segments], {
          get: (target, key) =>
            key === 'length' ? (asked++ === 0 ? 2 : 1) : Reflect.get(target, key),
        })
        const lying = { ...store, read: () => Effect.succeed({ ...log, segments }) }
        const report = yield* Effect.provideService(
          Journal.verify(s, Counter, { budget }),
          Journal.JournalStore,
          lying,
        )
        expect(report.segments).toHaveLength(2)

        for (const answers of [
          [2, 0, 0],
          [2, 1, 1],
        ]) {
          let calls = 0
          const length = { valueOf: () => answers[calls++] ?? 0 }
          const coerced = new Proxy([...log.segments], {
            get: (target, key) => (key === 'length' ? length : Reflect.get(target, key)),
          })
          const store2 = {
            ...store,
            read: () => Effect.succeed({ ...log, segments: coerced }),
          }
          const refused = yield* Effect.flip(
            Effect.provideService(Journal.append(s, Counter, add), Journal.JournalStore, store2),
          )
          expect(refused).toMatchObject({ _tag: 'JournalLogError', reason: 'empty' })
        }
      }),
    )
  })

  it('the foreign operations of a migration, for the state and the commands alike', async () => {
    const plus = Operation.define({
      id: 'test.journal.plus',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    const table = (by: number) =>
      Operation.implementations(
        'test.journal.plus',
        Operation.implement(plus, n => n + by),
      )
    const Set = Schema.Struct({ to: Schema.Int })
    const Setter = Machine.make({
      state: Count,
      transitions: {
        Set: Transition.make({
          state: Count,
          input: Set,
          apply: ({ state, input }) => [Transition.set(state.count, input.to)],
        }),
      },
    })
    const mm = Migration.machine({
      from: Setter,
      to: Setter,
      state: Migration.make({
        from: Count,
        to: Count,
        transform: ({ from }) => Rec.make(Count, { count: plus(from.count) }),
      }),
      commands: ({ from, to }) => [
        Migration.upcast(from.Set, to.Set, {
          input: ({ input }) => Rec.make(Set, { to: plus(input.to) }),
        }),
      ],
    })
    let asked = 0
    const options = new Proxy(
      {
        foreign: table(99),
        inFlight: [{ _tag: 'Sent' as const, arm: 'Set' as const, input: { to: 1 }, supplied: {} }],
      },
      {
        getOwnPropertyDescriptor: (target, key) =>
          key === 'foreign'
            ? { ...Reflect.getOwnPropertyDescriptor(target, key)!, value: table(++asked) }
            : Reflect.getOwnPropertyDescriptor(target, key),
      },
    )
    const s = Journal.stream('one-table')
    const { startV2, upcast } = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setter, { count: 1 })
        return yield* Journal.migrate(s, mm, options)
      }),
    )
    let tried = 0
    const flaky = new Proxy(
      { foreign: table(1) },
      {
        getOwnPropertyDescriptor: (target, key) => {
          if (key === 'foreign' && ++tried === 1) throw new Error('unreadable')
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const refused = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setter, { count: 1 })
        return yield* Effect.flip(Journal.migrate(s, mm, flaky))
      }),
    )
    expect(refused._tag).toBe('MigrationRefused')
    expect(tried).toBe(1)

    expect(asked).toBe(1)
    expect(startV2).toEqual({ count: 2 })
    expect(JSON.stringify(upcast)).toContain('"to":2')
  })

  it('the arm of a pending command', async () => {
    const Two = Machine.make({
      state: Count,
      transitions: {
        A: Transition.make({ state: Count, input: Schema.Struct({}), apply: () => [] }),
        B: Transition.make({ state: Count, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    let asked = 0
    const command = {
      _tag: 'Sent' as const,
      get arm() {
        return asked++ === 0 ? ('A' as const) : ('B' as const)
      },
      input: {},
      supplied: {},
    }
    const text = await Effect.runPromise(Journal.encodePending(Two, [{ id: '1', command }]))
    expect(JSON.parse(text)[0].command.arm).toBe('A')
  })

  it('a policy, which then nothing changes', async () => {
    const s = Journal.stream('policy')
    await inMemory(
      Effect.gen(function* () {
        const maxEntries = Option.some(100)
        let asked = 0
        yield* Journal.open(
          s,
          Counter,
          { count: 0 },
          {
            get policy() {
              asked++
              return Journal.makeRetention({ maxEntries })
            },
          },
        )
        expect(asked).toBe(1)
        Object.assign(maxEntries, { value: 0 })
        const log = yield* readLog(s)
        expect(log.policy.maxEntries).toEqual(Option.some(100))
        const back = yield* Journal.restore(Journal.encode(log), LIMITS)
        for (const { policy } of [log, back]) {
          expect(() => Object.assign(policy.maxEntries, { value: 0 })).toThrow(TypeError)
        }
      }),
    )
  })
})

describe('an option of another type than it declares', () => {
  const secret = Redacted.make('SENTINEL')
  const s = Journal.stream('typed')
  const who = Journal.authority('who')
  /** `value` as JavaScript passes it, where the type would stop it. */
  const untyped = (value: unknown) => value as never

  it.each<readonly [string, () => Effect.Effect<unknown, unknown, Journal.JournalStore>]>([
    [
      'expectedRevision',
      () => Journal.append(s, Counter, add, { expectedRevision: untyped(secret) }),
    ],
    ['upTo', () => Journal.replay(s, { schema: Count, upTo: untyped(secret) })],
    ['fromSegment', () => Journal.verify(s, Counter, { budget, fromSegment: untyped(secret) })],
    [
      'budget.steps',
      () => Journal.verify(s, Counter, { budget: { ...budget, steps: untyped(secret) } }),
    ],
    [
      'budget.evaluations',
      () => Journal.verify(s, Counter, { budget: { ...budget, evaluations: untyped(secret) } }),
    ],
    [
      'mode',
      () => Journal.open(Journal.stream('t'), Counter, { count: 0 }, { mode: untyped(secret) }),
    ],
    [
      'identity',
      () =>
        Journal.append(s, Clock, tick, {
          foreign: pure,
          foreignIdentities: { ...identities, 'test.journal.day@1': untyped(Option.some(42)) },
        }),
    ],
    ['writes', () => Journal.install(s, Counter, who, untyped([secret]))],
    [
      'path',
      () => Journal.install(s, Counter, who, untyped([{ kind: 'path', path: [secret], value: 1 }])),
    ],
  ])('%s is refused, and the refusal does not hold it', async (label, operation) => {
    const exit = await inMemory(
      Effect.gen(function* () {
        yield* label === 'identity'
          ? Journal.open(s, Clock, start())
          : Journal.open(s, Counter, { count: 0 })
        return yield* Effect.exit(operation())
      }),
    )
    if (Exit.isSuccess(exit)) throw new Error('expected a failure')
    const thrown = Cause.squash(exit.cause)
    expect(thrown).toBeInstanceOf(Error)
    const said = {
      mode: 'at mode',
      identity: 'an identity must be a text',
      writes: 'invalid-write',
      path: 'invalid-write',
    }
    expect(String(thrown)).toContain(Object.hasOwn(said, label) ? Reflect.get(said, label) : label)
    for (const held of Object.values(thrown as object).flat()) expect(typeof held).toBe('string')
  })
})

describe('a count past what a number holds', () => {
  const MAX = Number.MAX_SAFE_INTEGER
  const at = (
    s: Journal.StreamId,
    place: { readonly index?: number; readonly baseRevision?: number },
  ) =>
    Effect.gen(function* () {
      const store = yield* Journal.makeMemoryStore
      const run = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
        Effect.provideService(program, Journal.JournalStore, store)
      yield* run(Journal.open(s, Counter, { count: 0 }))
      yield* run(Journal.checkpoint(s, Counter))
      const text = JSON.parse(Journal.encode(yield* store.read(s)))
      text.segments = [{ ...text.segments[1], ...place }]
      const back = yield* Journal.restore(JSON.stringify(text), LIMITS)
      const fresh = yield* Journal.makeMemoryStore
      yield* fresh.create(back)
      return fresh
    })
  const s = Journal.stream('far')
  const operations: Readonly<
    Record<string, Effect.Effect<unknown, unknown, Journal.JournalStore>>
  > = {
    append: Journal.append(s, Counter, add),
    install: Journal.install(s, Counter, Journal.authority('ops'), [
      { kind: 'path', path: ['count'], value: 4 },
    ]),
    migrate: Journal.migrate(s, carrying(0)),
    checkpoint: Journal.checkpoint(s, Counter),
  }

  it.each(['append', 'install', 'migrate'])(
    'is refused by %s, and the last one is not',
    async name => {
      const run = (baseRevision: number) =>
        Effect.runPromise(
          Effect.flatMap(at(s, { baseRevision }), store =>
            Effect.map(
              Effect.exit(Effect.provideService(operations[name]!, Journal.JournalStore, store)),
              exit => ({ exit, store }),
            ),
          ),
        )
      const last = await run(MAX - 1)
      expect(Exit.isSuccess(last.exit)).toBe(true)
      const past = await run(MAX)
      expect(failure(past.exit)).toMatchObject({ _tag: 'UnrecordableError', at: ['baseRevision'] })
      expect(Journal.headRevision(await Effect.runPromise(past.store.read(s)))).toBe(MAX)
    },
  )

  it('is refused by the one way a segment is made', () => {
    const pins = { stateSchema: 'sha256:00', arms: {}, foreign: {} }
    const segment = Result.getOrThrow(begin({ mode: 'host', pins, start: { n: 0 } }))
    expect(Result.isSuccess(restoreSegment({ ...segment, index: MAX }))).toBe(true)
    for (const index of [MAX + 1, -1, 0.5]) {
      expect(restoreSegment({ ...segment, index })).toMatchObject({ failure: { at: ['index'] } })
    }
  })

  it('is refused for a segment’s index by each operation that opens one', async () => {
    for (const name of ['install', 'migrate', 'checkpoint']) {
      const store = await Effect.runPromise(at(s, { index: MAX }))
      const exit = await Effect.runPromiseExit(
        Effect.provideService(operations[name]!, Journal.JournalStore, store),
      )
      expect(failure(exit)).toMatchObject({ _tag: 'UnrecordableError', at: ['index'] })
    }
  })

  it('is refused in a text', async () => {
    const text = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.checkpoint(s, Counter)
        yield* Journal.append(s, Counter, add)
        return Journal.encode(yield* readLog(s))
      }),
    )
    const edited = JSON.parse(text)
    edited.segments = [{ ...edited.segments[1], baseRevision: MAX }]
    const refused = await Effect.runPromise(
      Effect.flip(Journal.restore(JSON.stringify(edited), LIMITS)),
    )
    expect(refused._tag).toBe('HistoryDecodeError')
  })
})

describe('a handle made by hand', () => {
  /** A handle as JavaScript can make one, for the type stops no one there. */
  const forged = (name: string) => ({ ...Journal.stream('x'), name })

  it('is checked by every operation that takes one', async () => {
    const bad = forged('../other')
    const s = Journal.stream('good')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        const authority = { ...Journal.authority('ops'), name: '../other' }
        const operations: ReadonlyArray<Effect.Effect<unknown, unknown, Journal.JournalStore>> = [
          Journal.open(bad, Counter, { count: 0 }),
          Journal.append(bad, Counter, add),
          Journal.appendRaw(bad, Counter, add),
          Journal.install(bad, Counter, Journal.authority('ops'), []),
          Journal.install(s, Counter, authority, []),
          Journal.checkpoint(bad, Counter),
          Journal.compact(bad, Count),
          Journal.migrate(bad, carrying(0)),
          Journal.replay(bad, { schema: Count }),
          Journal.verify(bad, Counter, { budget }),
        ]
        for (const operation of operations) {
          const exit = yield* Effect.exit(operation)
          expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain('path separators')
        }
        expect(Journal.headRevision(yield* readLog(s))).toBe(0)
      }),
    )
  })

  it('is not kept: what is stored has a name no one can change', async () => {
    const handle = forged('mine')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(handle, Counter, { count: 0 })
        handle.name = 'yours'
        expect((yield* readLog(Journal.stream('mine'))).stream.name).toBe('mine')
      }),
    )
  })
})
