/**
 * An implementation of a custom operation that is missing, throws or answers
 * outside its result Schema is a fault of the host: no log, history, witness
 * or migration holds what a step made of it, and a verification names it.
 */
import { Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Fn from '../src/fn.js'
import * as History from '../src/history.js'
import { foreignLayer, runner as referenceRunner } from '../src/historyRunner.js'
import { ImplementationError, RunFailed } from '../src/historyFault.js'
import type { Runner } from '../src/historyTypes.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import type { ForeignImplementations } from '../src/ops/eval.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'

const meta = { seed: 1, bounds: {}, assumptions: {} }
const budget = { steps: 200, evaluations: 200 }
const Count = Schema.Struct({ count: Schema.Int })
const Nothing = Schema.Struct({})
const NAME = 'test.host.plus@1'

const plus = Operation.define({
  id: 'test.host.plus',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
/** Another operation of the same name: its result is another Schema. */
const plusOfText = Operation.define({
  id: 'test.host.plus',
  version: 1,
  args: [Schema.Int],
  returns: Schema.String,
})
const ratio = Operation.define({
  id: 'test.host.ratio',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Number,
})
const Part = Schema.Struct({ a: Schema.Int })
const part = Operation.define({
  id: 'test.host.part',
  version: 1,
  args: [Schema.Int],
  returns: Part,
})
const small = Operation.derived({
  id: 'test.host.small',
  version: 1,
  definition: Fn.params({ n: Schema.Int })
    .where(({ n }) => Ord.lt(n, 5))
    .returns(Schema.Int)
    .body(({ n }) => plus(n)),
  args: p => [p.n],
})

const sum = Operation.define({
  id: 'test.host.sum',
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
      input: Nothing,
      apply: ({ state }) => [
        Transition.set(
          state.total,
          Arr.reduce(state.items, sum, each => each.count),
        ),
      ],
    }),
  },
})

const Ups = Machine.make({
  state: Count,
  transitions: {
    Up: Transition.make({
      state: Count,
      input: Nothing,
      ensures: ({ next }) => Ord.gt(plus(next.count), 0),
      apply: ({ state }) => [Transition.set(state.count, plus(state.count))],
    }),
    /** Its answer is one more whatever the operation gives. */
    Settled: Transition.make({
      state: Count,
      input: Nothing,
      apply: ({ state }) => [
        Transition.set(state.count, Opt.getOrElse(Num.add(state.count, 1), plus(state.count))),
      ],
    }),
    Twice: Transition.make({
      state: Count,
      input: Nothing,
      apply: ({ state }) => [
        Transition.set(state.count, Num.add(plus(state.count), plus(Num.add(state.count, 1)))),
      ],
    }),
    Guarded: Transition.make({
      state: Count,
      input: Nothing,
      when: ({ state }) => Ord.lt(state.count, 0),
      apply: ({ state }) => [Transition.set(state.count, plus(state.count))],
    }),
    Small: Transition.make({
      state: Count,
      input: Nothing,
      apply: ({ state }) => [Transition.set(state.count, small(state.count))],
    }),
    Still: Transition.make({
      state: Count,
      input: Nothing,
      ensures: ({ next }) => Ord.gt(plus(next.count), 0),
      apply: ({ state }) => [Transition.set(state.count, 3)],
    }),
    Parted: Transition.make({
      state: Count,
      input: Nothing,
      emits: ({ state }) => [Transition.emit('Part', { part: part(state.count) })],
      apply: ({ state }) => [Transition.set(state.count, 3)],
    }),
    Ratio: Transition.make({
      state: Count,
      input: Nothing,
      when: ({ state }) => Ord.gt(ratio(state.count), 0),
      apply: ({ state }) => [Transition.set(state.count, 2)],
    }),
  },
})

/** `plus` given by a caller with no types, which may answer anything. */
const answering = (run: (n: number) => unknown): ForeignImplementations =>
  // cast: what is tried is an answer no type admits
  Operation.implementations('untyped', Operation.implement(plus, run as (n: number) => number))
const right = Operation.implementations(
  'host',
  Operation.implement(plus, n => n + 1),
  Operation.implement(ratio, n => 1 / n),
  small.implementation,
)
/** `right` without the operation `small` is defined by. */
const onlySmall = Operation.restrict(right, [small])
const down = answering(() => {
  throw new Error('a secret of the host')
})
const empty = Operation.implementations('none')
const identities = {
  [NAME]: Option.some('plus'),
  'test.host.ratio@1': Option.some('ratio'),
  'test.host.small@1': Option.some('small'),
}
const hosting = (table: ForeignImplementations) => Effect.provide(foreignLayer(table, identities))
// cast: a caller with no types gives what no type admits
const untyped = (table: unknown) => table as ForeignImplementations

const faulty: ReadonlyArray<
  readonly [name: string, table: ForeignImplementations | undefined, fault: string]
> = [
  ['no table', undefined, 'missing'],
  ['an empty table', empty, 'missing'],
  [
    'an implementation of another operation of that name',
    Operation.implementations(
      'other',
      Operation.implement(plusOfText, () => 'x'),
    ),
    'missing',
  ],
  ['an implementation that throws', down, 'threw'],
  ['an answer of another kind', answering(() => 'x'), 'ill-typed'],
  ['an answer the result Schema refuses', answering(() => 1.5), 'ill-typed'],
  ['an infinite answer of an integer', answering(() => Infinity), 'ill-typed'],
]

const inMemory = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(
    Effect.provideServiceEffect(program, Journal.JournalStore, Journal.makeMemoryStore),
  )
const revision = (s: Journal.StreamId) =>
  Effect.gen(function* () {
    const store = yield* Journal.JournalStore
    return Journal.headRevision(yield* store.read(s))
  })
const recordingOf = (count: number) => Result.getOrThrow(History.recording(Ups, { count }))
const failed = (fault: string, operation = NAME) => ({
  _tag: 'ImplementationError',
  faults: [{ operation, fault }],
})

describe('a step an implementation failed', () => {
  it.each(faulty)('is recorded nowhere: %s', async (_, foreign, fault) => {
    const s = Journal.stream('faulty')
    const options = foreign === undefined ? {} : { foreign }
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Ups, { count: 0 })
        for (const _tag of ['Up', 'Settled', 'Twice'] as const) {
          const error = yield* Effect.flip(Journal.append(s, Ups, { _tag, input: {} }, options))
          expect(error).toMatchObject(failed(fault))
          const recorded = History.record(recordingOf(0), { _tag, input: {} }, options)
          expect(recorded).toMatchObject({ _tag: 'Failure', failure: failed(fault) })
        }
        expect(yield* revision(s)).toBe(0)
      }),
    )
  })

  it('says which operation and what happened, and nothing of what was thrown', () => {
    const recorded = History.record(recordingOf(0), { _tag: 'Up', input: {} }, { foreign: down })
    const error = Option.getOrThrow(Result.getFailure(recorded))
    expect(error).toBeInstanceOf(ImplementationError)
    expect(error.message).toContain(`${NAME} (threw)`)
    expect(`${error.message}${JSON.stringify(error)}`).not.toContain('secret')
  })

  it('is so where its answer throws when it is read', () => {
    const foreign = Operation.implementations(
      'unreadable',
      Operation.implement(part, () => ({
        get a(): number {
          throw new Error('a secret of the host')
        },
      })),
    )
    const recorded = History.record(recordingOf(0), { _tag: 'Parted', input: {} }, { foreign })
    expect(recorded).toMatchObject({ failure: failed('ill-typed', 'test.host.part@1') })
  })

  it('is named by the operation inside a derived one that was not there', () => {
    const recorded = History.record(
      recordingOf(0),
      { _tag: 'Small', input: {} },
      { foreign: onlySmall },
    )
    expect(recorded).toMatchObject({ failure: failed('missing') })
  })

  it('is named by the operation of a reduction, over no element too', () => {
    for (const items of [[], [{ count: 1 }]]) {
      const recorded = History.record(
        Result.getOrThrow(History.recording(Summing, { items, total: 0 })),
        { _tag: 'Sum', input: {} },
      )
      expect(recorded).toMatchObject({ failure: failed('missing', 'test.host.sum@1') })
    }
  })

  const sumOfText = Operation.define({
    id: 'test.host.sum',
    version: 1,
    args: [Schema.String, Schema.String],
    returns: Schema.String,
  })
  it('is named where a reduction has an implementation of another operation of that name', () => {
    const foreign = Operation.implementations(
      'other',
      Operation.implement(sumOfText, (a, b) => a + b),
    )
    for (const items of [[], [{ count: 1 }]]) {
      const recorded = History.record(
        Result.getOrThrow(History.recording(Summing, { items, total: 9 })),
        { _tag: 'Sum', input: {} },
        { foreign },
      )
      expect(recorded).toMatchObject({ failure: failed('missing', 'test.host.sum@1') })
    }
  })

  it('is not reached where what it is given is no table', async () => {
    const s = Journal.stream('no-table')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Ups, { count: 0 })
        const exit = yield* Effect.exit(
          Journal.append(s, Ups, { _tag: 'Guarded', input: {} }, { foreign: untyped(5) }),
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(String(exit)).toContain('the table of implementations')
        expect(yield* revision(s)).toBe(0)
      }),
    )
  })
})

describe('what a step decided', () => {
  const recorded = async (
    _tag: 'Guarded' | 'Small' | 'Up' | 'Ratio',
    count: number,
    foreign: ForeignImplementations,
  ) => {
    const s = Journal.stream('decided')
    return inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Ups, { count })
        const { result } = yield* Journal.append(
          s,
          Ups,
          { _tag, input: {} },
          { foreign, foreignIdentities: identities },
        )
        expect(yield* revision(s)).toBe(1)
        const report = yield* Journal.verify(s, Ups, { budget }).pipe(
          hosting(Operation.override(right, foreign)),
        )
        expect(Journal.passed(report)).toBe(true)
        return result
      }),
    )
  }

  it('is recorded where a guard refused before the operation was asked', async () => {
    expect(await recorded('Guarded', 0, empty)).toMatchObject({
      failure: { why: { _tag: 'Guard' } },
    })
  })

  it('is recorded where a derived operation’s own contract refused', async () => {
    expect(await recorded('Small', 9, right)).toMatchObject({
      failure: { why: { _tag: 'Evaluation', refusal: { reason: 'failed' } } },
    })
  })

  it('is recorded where the result Schema admits a number no term may hold', async () => {
    expect(await recorded('Ratio', 0, right)).toMatchObject({
      failure: { why: { _tag: 'GuardRefused', refusal: { reason: 'non-finite' } } },
    })
  })
})

describe('a verification an implementation failed', () => {
  const report = (table: ForeignImplementations, tag: 'Up' | 'Small' = 'Up', runner?: Runner) =>
    inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('verified')
        yield* Journal.open(s, Ups, { count: 0 })
        yield* Journal.append(
          s,
          Ups,
          { _tag: tag, input: {} },
          { foreign: right, foreignIdentities: identities },
        )
        const found = yield* Journal.verify(s, Ups, {
          budget,
          ...(runner === undefined ? {} : { runner }),
        }).pipe(hosting(table))
        expect(Journal.passed(found)).toBe(false)
        return found.segments[0]!.verification.run
      }),
    )
  const fault = (kind: string, operation = NAME) => ({
    _tag: 'Failed',
    entry: 0,
    reason: 'implementation',
    faults: [{ operation, fault: kind }],
  })

  it('is no difference: it names the operation', async () => {
    expect(await report(empty)).toEqual(fault('missing'))
    expect(await report(down)).toEqual(fault('threw'))
    expect(await report(answering(() => 'x'))).toEqual(fault('ill-typed'))
    expect(await report(onlySmall, 'Small')).toEqual(fault('missing'))
  })

  it('names no operation a runner made up', async () => {
    const runner: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(referenceRunner.prepare(machine, arms, mode), prepared => ({
          ...prepared,
          step: () =>
            Effect.fail(
              new RunFailed({
                reason: 'implementation',
                at: [],
                faults: [
                  { operation: 'a secret', fault: 'threw' },
                  { operation: NAME, fault: 'threw' },
                ],
              }),
            ),
        })),
    }
    expect(await report(right, 'Up', runner)).toEqual(fault('threw'))
  })

  it('stops `History.verify` too, in a step and in a predicate', async () => {
    const stepped = History.author(Ups, { count: 0 })
      .send(Ups.transitions.Up, {}, History.Expect.admitted())
      .done()
    const asked = History.author(Ups, { count: 0 })
      .send(
        Ups.transitions.Still,
        {},
        History.Expect.admitted(({ next }) => Ord.gt(plus(next.count), 0)),
      )
      .done()
    for (const history of [stepped, asked]) {
      const { run } = await Effect.runPromise(
        History.verify(Ups, history, History.runner, { budget }).pipe(hosting(down)),
      )
      expect(run).toEqual(fault('threw'))
      const passes = await Effect.runPromise(
        History.verify(Ups, history, History.runner, { budget }).pipe(hosting(right)),
      )
      expect(History.passed(passes)).toBe(true)
    }
  })
})

describe('a verification that code of a step’s own, or a runner, fails', () => {
  const Told = Schema.Struct({ count: Schema.Int, told: Schema.Int })
  let broken = false
  const Opaquely = Machine.make({
    state: Told,
    transitions: {
      Tell: Transition.opaque({
        name: 'Tell',
        state: Told,
        input: Nothing,
        reads: ({ state }) => [state.count],
        writes: ({ state }) => [state.told],
        run: state => {
          if (broken) throw new Error('a secret of the host')
          return { ...state, told: state.count }
        },
      }),
    },
  })
  const start = { count: 1, told: 0 }
  const answered = Journal.stream('opaque')
  const appended = Effect.gen(function* () {
    broken = false
    yield* Journal.open(answered, Opaquely, start)
    yield* Journal.append(answered, Opaquely, { _tag: 'Tell', input: {} })
  })

  it('says that the run crashed, and nothing of what was thrown', async () => {
    const report = await inMemory(
      Effect.gen(function* () {
        yield* appended
        broken = true
        return yield* Journal.verify(answered, Opaquely, { budget })
      }),
    )
    expect(report.segments[0]!.verification.run).toEqual({
      _tag: 'Failed',
      entry: 0,
      reason: 'crashed',
    })
    const history = History.author(Opaquely, start)
      .send(Opaquely.transitions.Tell, {}, History.Expect.admitted())
      .done()
    const { run } = await Effect.runPromise(
      History.verify(Opaquely, history, History.runner, { budget }),
    )
    expect(run).toEqual({ _tag: 'Failed', entry: 0, reason: 'crashed' })
  })

  it('says of a state that throws when it is read that it cannot be compared', async () => {
    const refuse = () => {
      throw new Error('a secret of the host')
    }
    const hostile = new Proxy({ count: 0 }, { ownKeys: refuse, getPrototypeOf: refuse })
    const runner: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(referenceRunner.prepare(machine, arms, mode), prepared => ({
          ...prepared,
          // cast: a runner with no types answers what no type admits
          step: () => Effect.succeed({ _tag: 'Admitted', next: hostile as never, emitted: [] }),
        })),
    }
    const recorded = Result.getOrThrow(
      History.record(recordingOf(0), { _tag: 'Up', input: {} }, { foreign: right }),
    )
    const history = await Effect.runPromise(History.finish(recorded.recording))
    const { run } = await Effect.runPromise(History.verify(Ups, history, runner, { budget }))
    expect(run).toEqual({ _tag: 'Incomparable', entry: 0, fields: [{ _tag: 'State', place: [] }] })
  })
})

describe('a history built by running a machine', () => {
  const still = { _tag: 'Sent', arm: 'Still', input: {}, supplied: {} } as const

  it('is no witness that a claim breaks where the claim could not be asked', async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        History.witnessTrace(Ups, { count: 0 }, [still], { _tag: 'Ensures', arm: 'Still' }).pipe(
          hosting(down),
        ),
      ),
    )
    expect(error).toMatchObject(failed('threw'))
    const broken = await Effect.runPromise(
      History.witnessTrace(Ups, { count: 0 }, [still], { _tag: 'Ensures', arm: 'Still' }).pipe(
        hosting(answering(() => -1)),
      ),
    )
    expect(broken._tag).toBe('Witness')
  })

  it('is not made of steps that failed', async () => {
    const error = await Effect.runPromise(
      Effect.flip(
        History.generated(Ups, { count: 0 }, [{ ...still, arm: 'Up' }], meta).pipe(hosting(empty)),
      ),
    )
    expect(error).toMatchObject(failed('missing'))
  })
})

describe('a run of several steps', () => {
  const up = { _tag: 'Sent', arm: 'Up', input: {}, supplied: {} } as const
  // cast: a caller with no types gives an input no type admits
  const bad = { ...up, input: 5 as never }

  it('ends at the step an implementation failed, whatever comes after it', async () => {
    const start = { count: 0 }
    const claim = { _tag: 'Ensures', arm: 'Up' } as const
    for (const last of [bad, { ...up, arm: 'Gone' as 'Up' }]) {
      const runs: ReadonlyArray<Effect.Effect<unknown, { readonly _tag: string }>> = [
        History.generated(Ups, start, [up, last], meta),
        History.witnessTrace(Ups, start, [up, last], claim, { reached: true }),
      ]
      for (const run of runs) {
        const error = await Effect.runPromise(Effect.flip(run.pipe(hosting(down))))
        expect(error).toMatchObject(failed('threw'))
        const later = await Effect.runPromise(Effect.flip(run.pipe(hosting(right))))
        expect(later._tag).not.toBe('ImplementationError')
      }
    }
  })
})

describe('a shrink whose candidate an implementation cannot run', () => {
  /** `Up` cannot run on 5, where `Still` has not set the count first. */
  const at5 = answering(n => {
    if (n === 5) throw new Error('a secret of the host')
    return n + 1
  })
  const commands = (['Still', 'Up', 'Up'] as const).map(arm => ({
    _tag: 'Sent' as const,
    arm,
    input: {},
    supplied: {},
  }))

  it('goes on with the others', async () => {
    const shrunk = await Effect.runPromise(
      Effect.gen(function* () {
        const failing = yield* History.generated(Ups, { count: 5 }, commands, meta)
        return yield* Temporal.shrink(Ups, failing, candidate =>
          Effect.succeed(candidate.entries.some(({ command }) => command.arm === 'Up')),
        )
      }).pipe(hosting(at5)),
    )
    expect(shrunk.history.entries.map(({ command }) => command.arm)).toEqual(['Still', 'Up'])
  })
})

describe('a migration an implementation failed', () => {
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
  /** It gives one more whatever the operation gives. */
  const settling = Migration.machine({
    from: Setter,
    to: Setter,
    state: Migration.make({
      from: Count,
      to: Count,
      transform: ({ from }) =>
        Rec.make(Count, { count: Opt.getOrElse(Num.add(from.count, 1), plus(from.count)) }),
    }),
    commands: ({ from, to }) => [Migration.keep(from.Set, to.Set)],
  })
  const direct = Migration.machine({
    from: Setter,
    to: Setter,
    state: Migration.make({
      from: Count,
      to: Count,
      transform: ({ from }) => Rec.make(Count, { count: plus(from.count) }),
    }),
    commands: ({ from, to }) => [Migration.keep(from.Set, to.Set)],
  })
  const upcasting = Migration.machine({
    from: Setter,
    to: Setter,
    state: Migration.make({
      from: Count,
      to: Count,
      transform: ({ from }) => Rec.make(Count, { count: from.count }),
    }),
    commands: ({ from, to }) => [
      Migration.upcast(from.Set, to.Set, {
        input: ({ input }) => Rec.make(Set, { to: plus(input.to) }),
      }),
    ],
  })
  const inFlight = [{ _tag: 'Sent' as const, arm: 'Set' as const, input: { to: 1 }, supplied: {} }]

  it('is not in the log, nor is one whose commands could not be carried over', async () => {
    const s = Journal.stream('migrated')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setter, { count: 0 })
        const store = yield* Journal.JournalStore
        for (const mm of [settling, upcasting]) {
          const error = yield* Effect.flip(Journal.migrate(s, mm, { foreign: down, inFlight }))
          expect(error).toMatchObject(failed('threw'))
          expect((yield* store.read(s)).segments).toHaveLength(1)
        }
        const { upcast } = yield* Journal.migrate(s, upcasting, { foreign: right, inFlight })
        expect(upcast).toMatchObject([{ success: { input: { to: 2 } } }])
      }),
    )
  })

  it.each([
    ['settles past the fault', settling],
    ['gives it', direct],
  ])('agrees with no start, and says nothing of what was thrown, where it %s', async (_, mm) => {
    const s = Journal.stream('across')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Setter, { count: 0 })
        yield* Journal.migrate(s, mm, { foreign: right })
        const store = yield* Journal.JournalStore
        const log = yield* store.read(s)
        const crossing = (foreign: ForeignImplementations) =>
          Effect.map(Journal.replayAcross(log, [mm], { foreign }), _ => _.crossings[0]!)
        expect(yield* crossing(right)).toMatchObject({ _tag: 'Agreed' })
        expect(yield* crossing(down)).toMatchObject({ _tag: 'Unknown', refused: Option.none() })
      }),
    )
  })

  it('begins no history', async () => {
    const segment = await Effect.runPromise(
      History.finish(Result.getOrThrow(History.recording(Setter, { count: 0 }))),
    )
    const error = await Effect.runPromise(
      Effect.flip(History.crossSegment(settling, segment, { foreign: down })),
    )
    expect(error).toMatchObject(failed('threw'))
  })
})
