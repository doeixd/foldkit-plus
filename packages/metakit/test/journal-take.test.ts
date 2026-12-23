/**
 * What a caller gives a journal is taken once (`journalTake.ts`,
 * `historyRunnerInput.ts`): a list by its length and by index, an identity and a
 * runner's answer by one read, and what follows works with the copy.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { foreignLayer, runner as referenceRunner } from '../src/historyRunner.js'
import { RunFailed } from '../src/historyFault.js'
import type { AnyMachine, Runner, StepAnswer } from '../src/historyTypes.js'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import { ownIds, ownList } from '../src/journalTake.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Operation from '../src/operation.js'
import * as Num from '../src/ops/num.js'
import * as Rec from '../src/ops/rec.js'
import * as Transition from '../src/transition.js'

const budget = { steps: 100, evaluations: 100 }
const Count = Schema.Struct({ count: Schema.Int })
const By = Schema.Struct({ by: Schema.Int })
const Counter = Machine.make({
  state: Count,
  transitions: {
    Add: Transition.make({
      state: Count,
      input: By,
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
      emits: ({ input }) => [Transition.emit('Added', { by: input.by })],
    }),
  },
})
const add = { _tag: 'Add', input: { by: 1 } } as const
const sent = { _tag: 'Sent', arm: 'Add', input: { by: 1 }, supplied: {} } as const
const same = Migration.machine({
  from: Counter,
  to: Counter,
  state: Migration.make({
    from: Count,
    to: Count,
    transform: ({ from }) => Rec.make(Count, { count: from.count }),
  }),
  commands: ({ from, to }) => [Migration.keep(from.Add, to.Add)],
})

const inMemory = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
  Effect.runPromise(
    Effect.provideServiceEffect(program, Journal.JournalStore, Journal.makeMemoryStore),
  )
const readLog = (stream: Journal.StreamId) =>
  Effect.flatMap(Journal.JournalStore, store => store.read(stream))

/** Gives each of `values` in turn, then the last again. */
const turns = <A>(...values: readonly [A, ...ReadonlyArray<A>]) => {
  let asked = 0
  return () => values[Math.min(asked++, values.length - 1)]!
}

/** An array whose own methods say it is empty. */
const deaf = <A>(...items: ReadonlyArray<A>): Array<A> =>
  Object.defineProperties([...items], {
    map: { value: () => [] },
    [Symbol.iterator]: { value: () => [][Symbol.iterator]() },
  })

/** An array that says it is as long as `lengths` gives, in turn. */
const shrinking = <A>(items: ReadonlyArray<A>, ...lengths: readonly [number, ...Array<number>]) => {
  const length = turns(...lengths)
  return new Proxy(items, {
    get: (target, key) => (key === 'length' ? length() : Reflect.get(target, key)),
  })
}

describe('a list a caller gives', () => {
  it('is what its length says first, whatever its methods say', () => {
    expect(ownList('list', shrinking(['a', 'b'], 2, 1)).value).toEqual(['a', 'b'])
    expect(ownList('list', deaf('a', 'b')).value).toEqual(['a', 'b'])
    expect(ownList('list', undefined).value).toEqual([])
  })

  it('keeps every pending command', async () => {
    const pending = ['a', 'b'].map(id => ({ id, command: sent }))
    const text = await Effect.runPromise(Journal.encodePending(Counter, shrinking(pending, 2, 1)))
    expect(JSON.parse(text)).toHaveLength(2)
  })

  it('projects each item before asking for the next one', () => {
    const first = { value: 'before' }
    const given = new Proxy([first, { value: 'next' }], {
      get: (target, key, receiver) => {
        if (key === '1') first.value = 'after'
        return Reflect.get(target, key, receiver)
      },
    })
    const copied = ownList('list', given, value => ({ ...value })).value
    expect(copied).toEqual([{ value: 'before' }, { value: 'next' }])
  })

  it('takes each command before the next index can change it and before migration runs', async () => {
    const s = Journal.stream('moving')
    const input = { by: 2 }
    const first = { ...sent, input }
    const other = { ...sent, input: { by: 5 } }
    const commands = new Proxy([first, other], {
      get(target, name, receiver) {
        if (name === '1') input.by = 4
        return Reflect.get(target, name, receiver)
      },
    })
    const options = { inFlight: commands }
    const migrate = Journal.migrate(s, same, options)
    other.input.by = 7
    commands.length = 0
    options.inFlight = [first]
    const { upcast } = await inMemory(
      Effect.andThen(Journal.open(s, Counter, { count: 0 }), migrate),
    )
    expect(upcast.map(result => Result.getOrThrow(result).input)).toEqual([{ by: 2 }, { by: 5 }])
  })

  it('refuses a raw command disguised as a sent one in both upcast paths', async () => {
    const s = Journal.stream('not-sent')
    const raw = new Proxy(sent, {
      get: (target, name, receiver) =>
        name === '_tag' ? 'Raw' : Reflect.get(target, name, receiver),
    })
    const direct = History.upcastCommand(same, { count: 0 }, raw)
    const { upcast } = await inMemory(
      Effect.andThen(
        Journal.open(s, Counter, { count: 0 }),
        Journal.migrate(s, same, { inFlight: [raw] }),
      ),
    )
    for (const result of [direct, upcast[0]]) {
      expect(result).toMatchObject({ failure: { _tag: 'UpcastRefused', why: 'Invalid' } })
    }
  })

  it('keeps an unreadable command as a refusal beside a valid one', async () => {
    const s = Journal.stream('unreadable')
    let reads = 0
    const broken = {
      ...sent,
      get input(): { by: number } {
        reads++
        throw new Error('SENTINEL')
      },
    }
    const migrate = Journal.migrate(s, same, { inFlight: [broken, sent] })
    expect(reads).toBe(1)
    const { upcast } = await inMemory(
      Effect.andThen(Journal.open(s, Counter, { count: 0 }), migrate),
    )
    expect(reads).toBe(1)
    expect(upcast[0]).toMatchObject({
      failure: { _tag: 'UpcastRefused', arm: 'Add', why: 'Input' },
    })
    expect(JSON.stringify(upcast[0])).not.toContain('SENTINEL')
    expect(Result.getOrThrow(upcast[1]!)).toEqual(sent)
  })

  it('carries every command in flight across a migration', async () => {
    const s = Journal.stream('in-flight')
    const { upcast } = await inMemory(
      Effect.andThen(
        Journal.open(s, Counter, { count: 0 }),
        Journal.migrate(s, same, { inFlight: deaf(sent) }),
      ),
    )
    expect(upcast).toHaveLength(1)
  })
})

describe('the writes of an install', () => {
  it('are refused where their list has no length', async () => {
    const writes = [{ kind: 'path' as const, path: ['count'], value: 7 }]
    const refused = await inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('writes')
        yield* Journal.open(s, Counter, { count: 0 })
        return yield* Effect.flip(
          Journal.install(s, Counter, Journal.authority('ops'), shrinking(writes, NaN)),
        )
      }),
    )
    expect(refused).toMatchObject({ _tag: 'JournalInstallError', reason: 'write-failed' })
  })
})

describe('the handle of a log a caller gives', () => {
  it('is the one an error names', async () => {
    const s = Journal.stream('one')
    const refused = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.migrate(s, same)
        const log = yield* readLog(s)
        const name = turns(s, Journal.stream('two'))
        const changing = {
          ...log,
          get stream() {
            return name()
          },
        }
        return yield* Effect.flip(Journal.replayAcross(changing, []))
      }),
    )
    expect(refused).toMatchObject({ _tag: 'JournalLogError', stream: 'one' })
  })
})

it('keeps the revision guard even when the caller changes it to the new head', async () => {
  const s = Journal.stream('stale')
  const options = { expectedRevision: 0 }
  const append = Journal.append(s, Counter, add, options)
  await inMemory(
    Effect.gen(function* () {
      yield* Journal.open(s, Counter, { count: 0 })
      yield* append
      options.expectedRevision = 1
      expect(yield* Effect.flip(append)).toMatchObject({
        _tag: 'JournalConflictError',
        condition: { _tag: 'Revision', expected: 0, actual: 1 },
      })
    }),
  )
})

it('refuses accessor options without invoking them or throwing at the call', async () => {
  const s = Journal.stream('accessors')
  let reads = 0
  const attempts = [
    Journal.append(s, Counter, add, {
      get expectedRevision() {
        reads++
        return 0
      },
    }),
    Journal.append(s, Counter, add, {
      get foreignIdentities() {
        reads++
        return {}
      },
    }),
  ]
  await inMemory(
    Effect.gen(function* () {
      yield* Journal.open(s, Counter, { count: 0 })
      for (const attempt of attempts)
        expect(yield* Effect.exit(attempt)).toMatchObject({ _tag: 'Failure' })
    }),
  )
  expect(reads).toBe(0)
})

describe('the identities of foreign operations', () => {
  const plus = Operation.define({
    id: 'test.take.plus',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const implementations = Operation.implementations(
    'test.take',
    Operation.implement(plus, n => n + 1),
  )
  const Adder = Machine.make({
    state: Count,
    transitions: {
      Up: Transition.make({
        state: Count,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.count, plus(state.count))],
      }),
    },
  })
  const id = 'test.take.plus@1'

  it('pins the names given at the call, even when the Effect runs again', async () => {
    const s = Journal.stream('delayed')
    const names = { [id]: Option.some('one') }
    const options = { foreign: implementations, foreignIdentities: names }
    const message = { _tag: 'Up', input: {} } as const
    const start = Result.getOrThrow(History.recording(Adder, { count: 0 }))
    const step = Result.getOrThrow(History.record(start, message, options))
    const finish = History.finish(step.recording, options)
    const append = Journal.append(s, Adder, message, options)
    names[id] = Option.some('two')
    const pinned = { [id]: Option.some('one') }
    for (const name of ['three', 'four']) {
      options.foreignIdentities = { [id]: Option.some(name) }
      expect((await Effect.runPromise(finish)).pins.foreign).toEqual(pinned)
      await inMemory(
        Effect.gen(function* () {
          yield* Journal.open(s, Adder, { count: 0 })
          yield* append
          expect((yield* readLog(s)).segments[0]!.pins.foreign).toEqual({
            [id]: { _tag: 'Some', value: 'one' },
          })
        }),
      )
    }
  })

  it('are the same for every segment that is verified', async () => {
    const s = Journal.stream('identities')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Adder, { count: 0 })
        for (const name of ['one', 'two']) {
          yield* Journal.append(
            s,
            Adder,
            { _tag: 'Up', input: {} },
            { foreign: implementations, foreignIdentities: { [id]: Option.some(name) } },
          )
        }
        expect((yield* readLog(s)).segments).toHaveLength(2)
        const name = turns(Option.some('one'), Option.some('two'))
        const changing = {
          get [id]() {
            return name()
          },
        }
        const report = yield* Journal.verify(s, Adder, { budget }).pipe(
          Effect.provide(foreignLayer(implementations, changing)),
        )
        expect(report.segments.map(({ verification }) => verification.identity._tag)).toEqual([
          'Pinned',
          'Drifted',
        ])
        expect(Journal.passed(report)).toBe(false)
      }),
    )
  })

  it('are read before the step that may change them', async () => {
    const s = Journal.stream('renamed')
    const names: Record<string, Option.Option<string>> = { [id]: Option.some('one') }
    const renaming = Operation.implementations(
      'test.take',
      Operation.implement(plus, n => {
        names[id] = Option.some('two')
        return n + 1
      }),
    )
    const pins = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Adder, { count: 0 })
        yield* Journal.append(
          s,
          Adder,
          { _tag: 'Up', input: {} },
          { foreign: renaming, foreignIdentities: names },
        )
        return (yield* readLog(s)).segments[0]!.pins
      }),
    )
    expect(pins.foreign).toEqual({ [id]: { _tag: 'Some', value: 'one' } })
  })

  it('are found where they are not listed', () => {
    const hidden = Object.defineProperty({}, id, { value: Option.some('one') })
    expect(ownIds(hidden).value).toEqual({ [id]: Option.some('one') })
  })

  it('are texts', () => {
    // cast: what no JavaScript caller is stopped from giving
    const given = { [id]: Option.some({ secret: 'x' }) } as unknown as Parameters<typeof ownIds>[0]
    expect(() => ownIds(given)).toThrow('an identity must be a text')
    for (const none of [null, 42, true, 'x', () => ({})]) {
      // cast: what a JavaScript caller may give for a table
      expect(() => ownIds(none as unknown as typeof given)).toThrow(
        'foreign identities must be an object',
      )
    }
  })
})

describe('what a runner answers', () => {
  /** The reference runner, whose answers `change` replaces. */
  const answering = (
    change: (answer: StepAnswer<AnyMachine>, command: object) => unknown,
  ): Runner => ({
    ...referenceRunner,
    prepare: (machine, arms, mode) =>
      Effect.map(referenceRunner.prepare(machine, arms, mode), prepared => ({
        hashes: prepared.hashes,
        step: (state, command) =>
          Effect.map(
            prepared.step(state, command),
            answer =>
              // cast: a runner whose answers are not what it declares
              change(answer, command) as never,
          ),
      })),
  })
  const verified = (runner: Runner) =>
    inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('answers')
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        return yield* Journal.verify(s, Counter, { budget, runner })
      }),
    )

  it('is compared as what it says it is first', async () => {
    const asked = async (...tags: readonly ['Admitted' | 'Refused', ...Array<string>]) => {
      const tag = turns<string>(...tags)
      return verified(
        answering(() => ({
          get _tag() {
            return tag()
          },
          next: { count: 99 },
          emitted: [],
          why: { _tag: 'Input' },
        })),
      )
    }
    for (const later of [['Refused'], ['Admitted', 'Refused']]) {
      const lying = await asked('Admitted', ...later)
      expect(lying.segments[0]!.verification.run).toMatchObject({
        _tag: 'Differs',
        fields: [{ _tag: 'State', place: ['count'] }],
      })
      expect(lying.totalCompared).toBe(0)
    }
    const refusing = await asked('Refused', 'Admitted')
    expect(refusing.segments[0]!.verification.run).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'OutcomeKind' }],
    })
  })

  it('is compared by the records it emitted, not by what their list answers', async () => {
    const honest = await verified(answering(answer => answer))
    expect(Journal.passed(honest)).toBe(true)
    expect(honest.totalCompared).toBe(1)
    const more = await verified(
      answering(answer =>
        answer._tag === 'Admitted'
          ? { ...answer, emitted: deaf(...answer.emitted, { _tag: 'Added', by: 7 }) }
          : answer,
      ),
    )
    expect(more.segments[0]!.verification.run).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'Emitted', index: 1 }],
    })
  })

  it('takes each emitted record before the next list getter can change it', async () => {
    const first = { _tag: 'Added', by: 1 }
    const emitted = new Proxy([first, { _tag: 'Added', by: 2 }], {
      get: (target, key, receiver) => {
        if (key === '1') first.by = 9
        return Reflect.get(target, key, receiver)
      },
    })
    const report = await verified(
      answering(answer => {
        if (answer._tag === 'Admitted') return { ...answer, emitted }
        return answer
      }),
    )
    expect(report.segments[0]!.verification.run).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'Emitted', index: 1 }],
    })
  })

  it.each([
    ['another tag', { _tag: 'Maybe', next: { count: 1 }, emitted: [] }],
    ['nothing', undefined],
    ['no list of records', { _tag: 'Admitted', next: { count: 1 } }],
    ['a refusal with no reason', { _tag: 'Refused' }],
  ])('is a failed run where it is %s', async (_, answer) => {
    const report = await verified(answering(() => answer))
    expect(report.segments[0]!.verification.run).toEqual({
      _tag: 'Failed',
      entry: 0,
      reason: 'invalid-answer',
    })
    expect(Journal.passed(report)).toBe(false)
  })

  /** What a report says of a run that fails as `error`, where it is prepared or at a step. */
  const failing = async (where: 'prepare' | 'step', error: unknown) => {
    // cast: a runner of JavaScript, whose failure no type has held to a shape
    const fail = () => Effect.fail(error as RunFailed)
    const runner: Runner = {
      ...referenceRunner,
      prepare: (...given) =>
        where === 'prepare'
          ? // cast: nor to one `prepare` declares
            (fail() as Effect.Effect<never>)
          : Effect.map(referenceRunner.prepare(...given), ({ hashes }) => ({ hashes, step: fail })),
    }
    return (await verified(runner)).segments[0]!.verification.run
  }

  it.each([
    ['nothing', () => null],
    ['no value', () => undefined],
    ['a record of no shape', () => ({})],
    ['a reason nobody declared', () => new RunFailed({ reason: 'SENTINEL' as 'crashed', at: [] })],
    [
      'a reason that cannot be read',
      () =>
        Object.create(RunFailed.prototype, {
          reason: {
            get: () => {
              throw new Error('SENTINEL')
            },
          },
        }),
    ],
    ['a refusal of no pass', () => ({ parts: [{ at: [] }], target: 'here' })],
    ['a refusal by no name', () => ({ pass: { id: { x: 'SENTINEL' } }, parts: [{ at: ['Add'] }] })],
    ['a refusal of no part', () => ({ pass: { id: 'one' }, parts: [{ at: [7] }] })],
  ])('is a failed run where it fails with %s', async (_, error) => {
    for (const where of ['prepare', 'step'] as const) {
      expect(await failing(where, error())).toEqual({
        _tag: 'Failed',
        entry: 0,
        reason: 'invalid-answer',
      })
    }
  })

  it('names the pass that refused a definition, and nothing the runner put beside it', async () => {
    const refused = { pass: { id: 'one', x: 'SENTINEL' }, parts: [{ at: ['Add'] }], target: 'here' }
    expect(await failing('prepare', refused)).toEqual({
      _tag: 'Unsupported',
      refusal: { kind: 'one', id: 'Add' },
    })
    expect(await failing('prepare', { ...refused, parts: [{ at: [] }] })).toEqual({
      _tag: 'Unsupported',
      refusal: { kind: 'one', id: 'here' },
    })
    expect(await failing('prepare', new RunFailed({ reason: 'crashed', at: ['x'] }))).toEqual({
      _tag: 'Failed',
      entry: 0,
      reason: 'crashed',
    })
  })

  it('is a reason of the declared shape, with nothing else in it', async () => {
    const Guarded = Machine.make({
      state: Count,
      transitions: {
        Add: Transition.make({
          state: Count,
          input: By,
          when: ({ input }) => Num.gt(input.by, 5),
          apply: ({ state, input }) => [Transition.set(state.count, input.by)],
        }),
      },
    })
    const refusedAs = (why: () => unknown) =>
      inMemory(
        Effect.gen(function* () {
          const s = Journal.stream('reasons')
          yield* Journal.open(s, Guarded, { count: 0 })
          yield* Journal.append(s, Guarded, add)
          const runner = answering(() => ({ _tag: 'Refused', why: why() }))
          return (yield* Journal.verify(s, Guarded, { budget, runner })).segments[0]!.verification
            .run
        }),
      )
    expect(await refusedAs(() => ({ _tag: 'Guard', answer: false }))).toMatchObject({
      _tag: 'Agreed',
    })
    const extra = Redacted.make('SENTINEL')
    expect(await refusedAs(() => ({ _tag: 'Guard', answer: null, extra }))).toEqual({
      _tag: 'Differs',
      entry: 0,
      fields: [
        {
          _tag: 'Refusal',
          expected: { _tag: 'Guard', answer: false },
          actual: { _tag: 'Guard', answer: null },
        },
      ],
    })
    const invalid = { _tag: 'Failed', entry: 0, reason: 'invalid-answer' }
    expect(await refusedAs(() => ({ _tag: 'Guard', answer: extra }))).toEqual(invalid)
    const tag = turns('Input', 'Guard')
    const changing = () => ({
      answer: false,
      get _tag() {
        return tag()
      },
    })
    expect(await refusedAs(changing)).toEqual(invalid)
    // Refused for its depth, though the field would be dropped.
    let deep: object = {}
    for (let at = 0; at < 2_000; at++) deep = { deep }
    expect(await refusedAs(() => ({ _tag: 'Guard', answer: null, deep }))).toEqual(invalid)
    // A report keeps what was said, whatever the runner does to its own object later.
    const guard: Record<string, unknown> = { _tag: 'Guard', answer: null }
    const target = ['count']
    const reports = [
      await refusedAs(() => guard),
      await refusedAs(() => ({ _tag: 'Unwritable', target })),
    ]
    const said = structuredClone(reports)
    guard['answer'] = 'changed'
    target.push('changed')
    expect(reports).toEqual(said)
    expect(JSON.stringify(said)).toContain('"target":["count"]')
  })

  it('is a state that reading the rest of the answer does not change', async () => {
    const Timed = Schema.Struct({ when: Schema.Date })
    const Still = Machine.make({
      state: Timed,
      transitions: {
        Stay: Transition.make({ state: Timed, input: Schema.Struct({}), apply: () => [] }),
      },
    })
    // cast: the runner of a machine whose state is a date
    const late: Runner = {
      ...referenceRunner,
      prepare: (machine, arms, mode) =>
        Effect.map(referenceRunner.prepare(machine, arms, mode), ({ hashes }) => ({
          hashes,
          step: state => {
            const next = state as typeof Timed.Type
            next.when.setTime(9)
            return Effect.succeed({
              _tag: 'Admitted' as const,
              next: next as never,
              get emitted() {
                next.when.setTime(5)
                return []
              },
            })
          },
        })),
    }
    const report = await inMemory(
      Effect.gen(function* () {
        const s = Journal.stream('late')
        yield* Journal.open(s, Still, { when: new Date(5) })
        yield* Journal.append(s, Still, { _tag: 'Stay', input: {} })
        return yield* Journal.verify(s, Still, { budget, runner: late })
      }),
    )
    expect(report.segments[0]!.verification.run).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['when'] }],
    })
  })

  it('is read by the arm that was recorded, whatever the runner makes of the command', async () => {
    const report = await verified(
      answering((answer, command) => {
        Object.assign(command, { arm: 'Elsewhere' })
        return answer
      }),
    )
    expect(Journal.passed(report)).toBe(true)
  })

  it('does not change where a difference is said to be', async () => {
    const report = await verified(
      answering((answer, command) => {
        Object.assign(command, { arm: 'Elsewhere' })
        return { ...answer, next: { count: 99 } }
      }),
    )
    const honest = await verified(answering(answer => ({ ...answer, next: { count: 99 } })))
    expect(report.segments[0]!.route).toEqual(honest.segments[0]!.route)
    expect(Option.isSome(honest.segments[0]!.route)).toBe(true)
  })
})

describe('an arm the machine has no more', () => {
  it('is not one whose definition is unknown', async () => {
    const Still = Transition.make({ state: Count, input: Schema.Struct({}), apply: () => [] })
    const Hidden = Transition.opaque({
      name: 'Hidden',
      state: Count,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.count],
      writes: ({ state }) => [state.count],
      run: state => ({ count: state.count + 1 }),
    })
    const Old = Machine.make({ state: Count, transitions: { Still, Hidden } })
    const New = Machine.make({ state: Count, transitions: { Still } })
    const onward = Migration.machine({
      from: New,
      to: New,
      state: Migration.make({
        from: Count,
        to: Count,
        transform: ({ from }) => Rec.make(Count, { count: from.count }),
      }),
      commands: ({ from, to }) => [Migration.keep(from.Still, to.Still)],
    })
    const s = Journal.stream('gone')
    const refused = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Old, { count: 0 })
        yield* Journal.append(s, Old, { _tag: 'Hidden', input: {} })
        expect((yield* readLog(s)).segments[0]!.pins.arms).toEqual({ Hidden: { _tag: 'None' } })
        return yield* Effect.flip(Journal.migrate(s, onward))
      }),
    )
    expect(refused).toMatchObject({ _tag: 'CrossSegmentError', reason: 'drifted-pins' })
  })
})
