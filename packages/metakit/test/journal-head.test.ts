/**
 * A journal's head is what its log gives (#928, #930): no state a store holds
 * is trusted, no entry is relabelled, nothing is dropped unchecked, and no
 * step is committed that the log would give back as another one.
 */
import { Cause, Effect, Exit, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Journal from '../src/journal.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Sets from '../src/ops/set.js'
import * as Transition from '../src/transition.js'
import { observedPlanOf } from '../src/transitionObservePlan.js'
import { logData } from '../src/journalData.js'
import { headOf } from '../src/journalHead.js'
import { sameLive } from '../src/journalSame.js'
import { settled } from '../src/stateCopyMarks.js'
import { textStore } from './support/journalTextStore.js'

const budget = { steps: 200, evaluations: 200 }

const State = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })

const adder = (by: number, first = 0) =>
  Machine.make({
    state: State,
    transitions: {
      Add: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(state.count, Num.add(Num.add(state.count, first), by)),
        ],
      }),
      Double: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, state.count))],
      }),
      Never: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Ord.lt(state.count, 0),
        apply: () => [],
      }),
    },
  })
const Counter = adder(1)
/** The same machine after its `Add` was changed. */
const Changed = adder(100)
/** Another way to say what `Counter` does. */
const Alike = adder(0, 1)
const add = { _tag: 'Add', input: {} } as const
const double = { _tag: 'Double', input: {} } as const
const never = { _tag: 'Never', input: {} } as const

const stores = {
  memory: () => Journal.makeMemoryStore,
  'text only': () => Effect.sync(() => textStore()),
}

const over = <A, E>(
  store: Effect.Effect<Journal.JournalStoreService>,
  program: Effect.Effect<A, E, Journal.JournalStore>,
) => Effect.runPromise(Effect.provideServiceEffect(program, Journal.JournalStore, store))

const inMemory = <A, E>(program: Effect.Effect<A, E, Journal.JournalStore>) =>
  over(Journal.makeMemoryStore, program)

const failure = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error('expected a failure')
  return Option.getOrThrow(Cause.findErrorOption(exit.cause))
}

const readLog = (stream: Journal.StreamId) =>
  Effect.flatMap(Journal.JournalStore, store => store.read(stream))

describe.each(Object.entries(stores))('a head over a store of %s', (_name, make) => {
  it('is the same from the operations, the text and a replay at every revision', async () => {
    const s = Journal.stream('law')
    await over(
      make(),
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 1 })
        const states = [{ count: 1 }]
        const note = (state: { readonly count: number }) => states.push({ ...state })
        for (const message of [add, double, never, add]) {
          note((yield* Journal.append(s, Counter, message)).state)
        }
        yield* Journal.checkpoint(s, Counter)
        note((yield* Journal.append(s, Counter, double)).state)
        note(
          (yield* Journal.install(s, Counter, Journal.authority('ops'), [
            { kind: 'path', path: ['count'], value: 50 },
          ])).state,
        )
        note((yield* Journal.append(s, Changed, add)).state)
        note((yield* Journal.append(s, Changed, add)).state)
        expect(states.map(({ count }) => count)).toEqual([1, 2, 4, 4, 5, 10, 50, 150, 250])
        for (const [upTo, state] of states.entries()) {
          expect(yield* Journal.replay(s, { upTo, schema: State })).toEqual({
            revision: upTo,
            state,
          })
        }
        const report = yield* Journal.verify(s, Changed, { budget, earlier: [Counter] })
        expect(report.boundaryFailures).toEqual([])
        expect(Journal.passed(report)).toBe(true)
        expect(report.totalCompared).toBe(7)
      }),
    )
  })

  it('refuses one of two changes made from one read', async () => {
    const s = Journal.stream('race')
    const ops: Record<string, Effect.Effect<unknown, unknown, Journal.JournalStore>> = {
      append: Journal.append(s, Counter, add),
      install: Journal.install(s, Counter, Journal.authority('ops'), []),
      checkpoint: Journal.checkpoint(s, Counter),
      open: Journal.open(s, Counter, { count: 0 }),
    }
    for (const first of Object.values(ops)) {
      for (const second of Object.values(ops)) {
        await over(
          make(),
          Effect.gen(function* () {
            const store = yield* Journal.JournalStore
            if (first !== ops.open) yield* Journal.open(s, Counter, { count: 0 })
            // The second operation runs whole between the first one's read and its commit.
            let raced: Exit.Exit<unknown, unknown> | undefined
            const between = Effect.gen(function* () {
              raced = yield* Effect.exit(Effect.provideService(second, Journal.JournalStore, store))
            })
            const slow: Journal.JournalStoreService = {
              read: store.read,
              create: log => Effect.andThen(between, store.create(log)),
              commit: (stream, version, change) =>
                Effect.andThen(between, store.commit(stream, version, change)),
            }
            const exit = yield* Effect.exit(
              Effect.provideService(first, Journal.JournalStore, slow),
            )
            if (raced !== undefined && Exit.isSuccess(raced)) {
              expect(failure(exit)).toMatchObject({ _tag: 'JournalConflictError' })
            } else {
              expect(Exit.isSuccess(exit)).toBe(true)
            }
          }),
        )
      }
    }
  })

  it('opens a segment for an entry whose arm is another one now, and relabels none (#930)', async () => {
    const s = Journal.stream('pins')
    await over(
      make(),
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        const before = yield* readLog(s)
        yield* Journal.append(s, Changed, add)
        const after = yield* readLog(s)
        expect(after.segments).toHaveLength(2)
        expect(after.segments[0]).toEqual(before.segments[0])
        expect(after.segments[1]!.boundary).toEqual({ _tag: 'Checkpoint' })
        expect(after.segments[1]!.pins.arms.Add).not.toEqual(before.segments[0]!.pins.arms.Add)

        const now = yield* Journal.verify(s, Changed, { budget })
        expect(now.segments[0]!.verification.identity).toEqual({
          _tag: 'Drifted',
          arms: ['Add'],
          foreign: [],
        })
        expect(Journal.passed(now)).toBe(false)
        const both = yield* Journal.verify(s, Changed, { budget, earlier: [Counter] })
        expect(Journal.passed(both)).toBe(true)

        // Another definition that gives the same answers is still not the one that ran.
        const t = Journal.stream('alike')
        yield* Journal.open(t, Counter, { count: 0 })
        yield* Journal.append(t, Counter, add)
        const alike = yield* Journal.verify(t, Alike, { budget })
        expect(alike.segments[0]!.verification).toMatchObject({
          identity: { _tag: 'Drifted' },
          run: { _tag: 'Agreed' },
        })
        expect(Journal.passed(alike)).toBe(false)
      }),
    )
  })
})

const forged = (text: string, change: (log: any) => void): string => {
  const log = JSON.parse(text)
  change(log)
  return JSON.stringify(log)
}

const LIMITS = { maxBytes: 1_000_000, maxDepth: 64 }

const textOf = (
  program: Effect.Effect<unknown, unknown, Journal.JournalStore>,
  s: Journal.StreamId,
) =>
  inMemory(
    Effect.gen(function* () {
      yield* program
      return Journal.encode(yield* readLog(s))
    }),
  )

describe('what a store holds that the log does not give (#928)', () => {
  it('no snapshot has a head state to believe', async () => {
    const s = Journal.stream('no-head')
    const log = await inMemory(Journal.open(s, Counter, { count: 3 }))
    expect(Object.keys(log).sort()).toEqual([
      'entriesSinceCompact',
      'policy',
      'segments',
      'stream',
      'version',
    ])
    expect(Object.isFrozen(log.segments[0]!.start)).toBe(true)
  })

  it('compacts nothing where a dropped segment disagrees with the kept one', async () => {
    const s = Journal.stream('evidence')
    const text = await textOf(
      Effect.gen(function* () {
        yield* Journal.open(
          s,
          Counter,
          { count: 0 },
          {
            policy: Journal.makeRetention({ maxEntries: Option.some(0) }),
          },
        )
        yield* Journal.append(s, Counter, add)
        yield* Journal.checkpoint(s, Counter)
      }),
      s,
    )
    const cases = [
      ['CheckpointStateMismatch', (log: any) => (log.segments[1].start.count = 9)],
      ['PreviousHashMismatch', (log: any) => (log.segments[0].start.count = 1)],
      ['NotFolded', (log: any) => (log.segments[0].start.count = -4)],
    ] as const
    for (const [reason, change] of cases) {
      const rows = new Map([[s.name, { text: forged(text, change), version: 'v0' }]])
      await over(
        Effect.sync(() => textStore(rows)),
        Effect.gen(function* () {
          const error = failure(yield* Effect.exit(Journal.compact(s, State)))
          expect(error).toMatchObject({ _tag: 'JournalContinuityError', reason: { _tag: reason } })
        }),
      )
      expect(rows.get(s.name)!.version).toBe('v0')
    }
    const rows = new Map([[s.name, { text, version: 'v0' }]])
    const done = await over(
      Effect.sync(() => textStore(rows)),
      Journal.compact(s, State),
    )
    expect(done).toEqual({ droppedSegments: 1, floorRevision: 1, crossedMigrations: [] })
  })

  it('refuses a segment nobody made, one out of place, and another stream', async () => {
    const s = Journal.stream('hostile')
    const other = Journal.stream('other')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(other, Counter, { count: 0 })
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        yield* Journal.checkpoint(s, Counter)
        const store = yield* Journal.JournalStore
        const log = yield* store.read(s)
        const [first, second] = log.segments
        const answers = [
          ['not-owned', { ...log, segments: [{ ...first! }, second!] }],
          ['not-owned', { ...log, segments: [new Proxy(first!, {}), second!] }],
          ['discontinuous', { ...log, segments: [second!, first!] }],
          ['empty', { ...log, segments: [] }],
          ['wrong-stream', yield* store.read(other)],
          ['discontinuous', { ...log, entriesSinceCompact: 0.5 }],
        ] as const
        for (const [reason, answer] of answers) {
          const lying = { ...store, read: () => Effect.succeed(answer) }
          for (const op of [
            Journal.append(s, Counter, add),
            Journal.replay(s, { schema: State }),
            Journal.compact(s, State),
            Journal.verify(s, Counter, { budget }),
          ]) {
            const exit = yield* Effect.exit(
              Effect.provideService(
                op as Effect.Effect<unknown, unknown, Journal.JournalStore>,
                Journal.JournalStore,
                lying,
              ),
            )
            expect(failure(exit)).toMatchObject({ _tag: 'JournalLogError', reason })
          }
        }
      }),
    )
  })

  it('holds only what its text gives back', () => {
    class Mine {
      readonly x = 1
    }
    const refused: ReadonlyArray<readonly [unknown, string]> = [
      [-0, 'the number -0'],
      [NaN, 'the number NaN'],
      [undefined, 'a value of type undefined'],
      [1n, 'a value of type bigint'],
      [Array(1), 'an array that is not dense'],
      [new Mine(), 'a class instance'],
      [{ [Symbol.iterator]: 1 }, 'a symbol key'],
      [Object.defineProperty({}, 'x', { get: () => 1, enumerable: true }), 'an accessor'],
      [Object.defineProperty({}, 'x', { value: 1 }), 'a hidden property'],
    ]
    for (const [value, what] of refused) {
      expect(logData(value)).toMatchObject({ failure: { what } })
      expect(logData({ in: [value] })).toMatchObject({ failure: { what } })
    }
    const given = { a: [1, { b: 'x' }], ['__proto__x']: null }
    const held = Result.getOrThrow(logData(given))
    expect(held).toEqual(given)
    expect(held).not.toBe(given)
    given.a.push(2)
    expect(held).toEqual({ a: [1, { b: 'x' }], ['__proto__x']: null })
    expect(logData(held)).toEqual(Result.succeed(held))
  })

  it('goes on from the log after an edit to a state it gave', async () => {
    const Timed = Schema.Struct({ when: Schema.Date, n: Schema.Int })
    const Clock = Machine.make({
      state: Timed,
      transitions: {
        Tick: Transition.make({
          state: Timed,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
      },
    })
    const s = Journal.stream('timed')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Clock, { when: new Date(5), n: 0 })
        const { state } = yield* Journal.append(s, Clock, { _tag: 'Tick', input: {} })
        state.when.setTime(9)
        const next = yield* Journal.append(s, Clock, { _tag: 'Tick', input: {} })
        expect(next.state).toEqual({ when: new Date(5), n: 2 })
      }),
    )
  })

  it('goes on from the log after an edit to a held segment', async () => {
    const s = Journal.stream('held')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        yield* Journal.append(s, Counter, add)
        const segment = (yield* readLog(s)).segments[0]!
        expect(() => Object.assign(segment.start as object, { count: 40 })).toThrow(TypeError)
        expect((yield* Journal.append(s, Counter, add)).state).toEqual({ count: 2 })
      }),
    )
  })
})

describe('what an empty log and a log not run say', () => {
  it('passes a stream with no entries, and says it compared nothing', async () => {
    const s = Journal.stream('empty')
    const report = await inMemory(
      Effect.andThen(
        Journal.open(s, Counter, { count: 0 }),
        Journal.verify(s, Counter, { budget }),
      ),
    )
    expect(report.totalCompared).toBe(0)
    expect(report.givenStarts).toEqual([{ segmentIndex: 0, boundary: 'Initial' }])
    expect(Journal.passed(report)).toBe(true)
  })

  it('does not pass a start its Schema refuses, though there is no entry', async () => {
    const s = Journal.stream('empty-bad')
    const text = await textOf(Journal.open(s, Counter, { count: 0 }), s)
    const bad = forged(text, log => (log.segments[0].start.count = -1))
    const report = await Effect.runPromise(
      Journal.verifyDecoded(bad, Counter, { budget, ...LIMITS }),
    )
    expect(report.segments[0]!.verification.run._tag).toBe('StartRefused')
    expect(Journal.passed(report)).toBe(false)
  })

  it('does not pass entries of which none was compared', async () => {
    const Secret = Schema.Struct({ pin: Schema.Option(Schema.Redacted(Schema.String)) })
    const Vault = Machine.make({
      state: State,
      transitions: {
        Unlock: Transition.make({
          state: State,
          input: Secret,
          apply: ({ state }) => [Transition.set(state.count, 7)],
        }),
      },
    })
    const s = Journal.stream('skipped')
    const [skipped, stopped] = await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Vault, { count: 0 })
        yield* Journal.append(s, Vault, {
          _tag: 'Unlock',
          input: { pin: Option.some(Redacted.make('SENTINEL')) },
        })
        const skipped = yield* Journal.verify(s, Vault, { budget })
        const t = Journal.stream('stopped')
        yield* Journal.open(t, Counter, { count: 0 })
        yield* Journal.append(t, Counter, add)
        const stopped = yield* Journal.verify(t, Counter, { budget: { steps: 0, evaluations: 9 } })
        return [skipped, stopped] as const
      }),
    )
    expect(skipped.totalSkipped.redacted).toBe(1)
    expect(skipped.segments[0]!.verification.run._tag).toBe('Partial')
    expect(stopped.segments[0]!.verification.run._tag).toBe('Exceeded')
    for (const report of [skipped, stopped]) {
      expect(report.totalCompared).toBe(0)
      expect(Journal.passed(report)).toBe(false)
    }
  })
})

/** Its constructor is its author’s own, and counts one more each time a text is read through it. */
class Later extends Schema.Class<Later>('Later')({ x: Schema.Int }) {
  constructor(props: { readonly x: number }, options?: Schema.MakeOptions) {
    super(props, options)
    Object.assign(this, { x: props.x + 1 })
  }
}

describe('what is read back before it is committed', () => {
  const Row = Schema.Struct({ id: Schema.String, at: Schema.Date })
  const Rich = Schema.Struct({
    when: Schema.Date,
    tags: Sets.of(Schema.String),
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    vault: Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(Schema.TemplateLiteral(['note_', Schema.String]), Schema.String),
      Schema.Record(
        Schema.TemplateLiteral(['priv_', Schema.String]),
        Schema.NullOr(Schema.Redacted(Schema.String)),
      ),
    ]),
    maybe: Schema.optionalKey(Schema.Number),
    rows: Arr.keyed(Row, row => row.id),
    shape: Schema.Union([
      Schema.TaggedStruct('Dot', {}),
      Schema.TaggedStruct('Box', { side: Schema.Option(Schema.Number) }),
    ]),
  })
  const table = (rows: ReadonlyArray<typeof Row.Type>) => {
    const keyed = keyedFromRows({ keyField: 'id', whole: true }, rows)
    if (Node.isRefusal(keyed)) throw new Error('unexpected refusal')
    return keyed
  }
  const RichMachine = Machine.make({
    state: Rich,
    transitions: {
      Replace: Transition.make({
        state: Rich,
        input: Rich,
        apply: ({ state, input }) => [
          Transition.set(state.when, input.when),
          Transition.set(state.tags, input.tags),
          Transition.set(state.secret, input.secret),
          Transition.set(state.maybe, input.maybe),
          Transition.set(state.rows, input.rows),
          Transition.set(state.shape, input.shape),
        ],
      }),
    },
  })

  it('gives every kind of value the format holds back as itself, its secrets absent', async () => {
    const s = Journal.stream('rich')
    const start: typeof Rich.Type = {
      when: new Date(5),
      tags: new Set(['b', 'a']),
      secret: null,
      vault: { note_a: 'kept', priv_a: Redacted.make('SENTINEL') },
      rows: table([]),
      shape: { _tag: 'Dot' },
    }
    const next: typeof Rich.Type = {
      when: new Date(9),
      tags: new Set(['z', 'a', 'm']),
      secret: Redacted.make('SENTINEL'),
      vault: { note_a: 'kept', priv_a: Redacted.make('SENTINEL') },
      maybe: 0.5,
      rows: table([
        { id: '2', at: new Date(1) },
        { id: '1', at: new Date(2) },
      ]),
      shape: { _tag: 'Box', side: Option.some(3) },
    }
    await over(
      Effect.sync(() => textStore()),
      Effect.gen(function* () {
        yield* Journal.open(s, RichMachine, start)
        const ran = yield* Journal.append(s, RichMachine, { _tag: 'Replace', input: next })
        yield* Journal.checkpoint(s, RichMachine)
        const { state } = yield* Journal.replay(s, { schema: Rich })
        expect(state.secret).toBeNull()
        // The step keeps the set it was given; a log holds a set's members in their one order.
        expect([...ran.state.tags]).toEqual(['z', 'a', 'm'])
        expect([...state.tags]).toEqual(['a', 'm', 'z'])
        expect(
          sameLive(
            { ...state, rows: 0, tags: 0 },
            {
              ...ran.state,
              secret: null,
              vault: { note_a: 'kept', priv_a: null },
              rows: 0,
              tags: 0,
            },
          ),
        ).toBe(true)
        expect(state.rows.toArray()).toEqual(next.rows.toArray())
      }),
    )
  })

  it('gives one state over generated walks: remembered, forgotten, restored and replayed', async () => {
    const LIMITS = { maxBytes: 4_000_000, maxDepth: 64 }
    const seen = new Set<string>()
    for (let seed = 1; seed <= 12; seed++) {
      let held = seed
      const pick = (below: number) => {
        held = (Math.imul(held, 1_103_515_245) + 12_345) >>> 1
        return (held >>> 8) % below
      }
      const some = (): typeof Rich.Type => ({
        when: new Date(pick(9)),
        tags: new Set(['a', 'b', 'c', 'd'].filter(() => pick(2) === 0)),
        secret: pick(2) === 0 ? null : Redacted.make('SENTINEL'),
        vault: { note_a: `n${pick(9)}`, priv_a: Redacted.make('SENTINEL') },
        ...(pick(2) === 0 ? {} : { maybe: pick(9) / 2 }),
        rows: table(
          ['3', '1', '2'].filter(() => pick(2) === 0).map(id => ({ id, at: new Date(pick(9)) })),
        ),
        shape:
          pick(2) === 0
            ? { _tag: 'Dot' }
            : { _tag: 'Box', side: pick(2) === 0 ? Option.none() : Option.some(pick(9)) },
      })
      const s = Journal.stream(`walk-${seed}`)
      await inMemory(
        Effect.gen(function* () {
          yield* Journal.open(s, RichMachine, some())
          const states = [(yield* Journal.replay(s, { schema: Rich })).state]
          for (let step = 0; step < 12; step++) {
            const kind = ['replace', 'replace', 'refused', 'install', 'checkpoint'][pick(5)]!
            seen.add(kind)
            const before = Journal.headRevision(yield* readLog(s))
            if (kind === 'checkpoint') yield* Journal.checkpoint(s, RichMachine)
            else if (kind === 'install') {
              yield* Journal.install(s, RichMachine, Journal.authority('ops'), [
                { kind: 'path', path: ['maybe'], value: pick(9) },
              ])
            } else {
              const input = kind === 'refused' ? { when: 'never' } : some()
              yield* Journal.appendRaw(s, RichMachine, { _tag: 'Replace', input })
            }
            const log = yield* readLog(s)
            const { state } = yield* Journal.replay(s, { schema: Rich })
            if (Journal.headRevision(log) > before) states.push(state)
            const fresh = yield* Journal.restore(Journal.encode(log), LIMITS)
            for (const { segments } of [log, fresh]) {
              const head = yield* headOf(segments.at(-1)!, Rich)
              expect(sameLive(head, state), `${seed}.${step} ${kind}`).toBe(true)
            }
          }
          for (const [upTo, state] of states.entries()) {
            const again = yield* Journal.replay(s, { upTo, schema: Rich })
            expect(sameLive(again.state, state), `${seed} at ${upTo}`).toBe(true)
          }
          const report = yield* Journal.verify(s, RichMachine, { budget })
          expect(report.boundaryFailures).toEqual([])
        }),
      )
    }
    expect(seen.size).toBe(4)
    // Twelve walks, each asked again for every revision.
  }, 60_000)

  it('remembers, over generated walks, the state the log gives where nothing can change it', async () => {
    const LIMITS = { maxBytes: 4_000_000, maxDepth: 64 }
    const Plain = Schema.Struct({
      n: Schema.Int,
      name: Schema.String,
      list: Schema.Array(Schema.Struct({ id: Schema.String, n: Schema.Int })),
      maybe: Schema.optionalKey(Schema.Boolean),
    })
    const PlainMachine = Machine.make({
      state: Plain,
      transitions: {
        Replace: Transition.make({
          state: Plain,
          input: Plain,
          apply: ({ state, input }) => [
            Transition.set(state.n, input.n),
            Transition.set(state.name, input.name),
            Transition.set(state.list, input.list),
            Transition.set(state.maybe, input.maybe),
          ],
        }),
      },
    })
    for (let seed = 1; seed <= 12; seed++) {
      let held = seed
      const pick = (below: number) => {
        held = (Math.imul(held, 1_103_515_245) + 12_345) >>> 1
        return (held >>> 8) % below
      }
      const some = (): typeof Plain.Type => ({
        n: pick(1_000),
        name: `n${pick(9)}`,
        list: ['3', '1', '2'].filter(() => pick(2) === 0).map(id => ({ id, n: pick(9) })),
        ...(pick(2) === 0 ? {} : { maybe: pick(2) === 0 }),
      })
      const s = Journal.stream(`plain-${seed}`)
      await inMemory(
        Effect.gen(function* () {
          yield* Journal.open(s, PlainMachine, some())
          for (let step = 0; step < 12; step++) {
            const kind = ['replace', 'replace', 'install', 'checkpoint'][pick(4)]!
            if (kind === 'checkpoint') yield* Journal.checkpoint(s, PlainMachine)
            else if (kind === 'install') {
              yield* Journal.install(s, PlainMachine, Journal.authority('ops'), [
                { kind: 'path', path: ['n'], value: pick(1_000) },
              ])
            } else yield* Journal.append(s, PlainMachine, { _tag: 'Replace', input: some() })
            const log = yield* readLog(s)
            const fresh = yield* Journal.restore(Journal.encode(log), LIMITS)
            const remembered = yield* headOf(log.segments.at(-1)!, Plain)
            expect(settled(remembered)).toBe(true)
            // A restored segment is another object, so its head is worked out from what it holds.
            const folded = yield* headOf(fresh.segments.at(-1)!, Plain)
            expect(remembered, `${seed}.${step} ${kind}`).toEqual(folded)
          }
        }),
      )
    }
  }, 60_000)

  it('gives a state of its own each time, where a caller can change it', async () => {
    const Timed = Schema.Struct({ when: Schema.Date })
    const Empty = Schema.Struct({})
    const Still = Machine.make({
      state: Timed,
      transitions: {
        Stay: Transition.make({ state: Timed, input: Empty, apply: () => [] }),
      },
    })
    const mm = Migration.machine({
      from: Still,
      to: Still,
      state: Migration.make({
        from: Timed,
        to: Timed,
        transform: ({ from }) => Rec.make(Timed, { when: from.when }),
      }),
      commands: ({ from, to }) => [
        Migration.upcast(from.Stay, to.Stay, { input: () => Rec.make(Empty, {}) }),
      ],
    })
    const s = Journal.stream('own-state')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Still, { when: new Date(5) })
        const { finalStateV1 } = yield* Journal.migrate(s, mm)
        finalStateV1.when.setTime(9)
        const log = yield* readLog(s)
        for (let i = 0; i < 2; i++) {
          const { state, crossings } = yield* Journal.replayAcross(log, [mm])
          expect(crossings).toMatchObject([{ _tag: 'Agreed' }])
          expect(state).toEqual({ when: new Date(5) })
          const { when } = Schema.decodeUnknownSync(Schema.toType(Timed))(state)
          when.setTime(9)
        }
      }),
    )
  })

  it('no caller can change the plan the remembered heads were made with', () => {
    const Own = Schema.Struct({ rows: Arr.keyed(Row, row => row.id), tags: Schema.Array(Row) })
    const frozen = () => [Own, Own.ast, Own.fields, Row, Row.ast].map(Object.isFrozen)
    const before = frozen()
    const plan = observedPlanOf(Own)
    const reached = (value: unknown): ReadonlyArray<object> =>
      typeof value === 'object' && value !== null
        ? [value, ...Object.values(value).flatMap(reached)]
        : []
    const parts = reached(plan)
    expect(parts.length).toBeGreaterThan(3)
    for (const part of parts) expect(Object.isFrozen(part)).toBe(true)
    // The Schemas it was made from are the caller's, and are left as they were.
    expect(frozen()).toEqual(before)
    expect(before).toContain(false)
  })

  it('keeps a start that holds null apart from one that holds undefined', async () => {
    const Loose = Schema.Struct({ v: Schema.NullOr(Schema.UndefinedOr(Schema.Number)) })
    const LooseMachine = Machine.make({
      state: Loose,
      transitions: {
        Set: Transition.make({
          state: Loose,
          input: Schema.Struct({ v: Schema.Number }),
          apply: ({ state, input }) => [Transition.set(state.v, input.v)],
        }),
      },
    })
    await inMemory(
      Effect.gen(function* () {
        for (const v of [null, undefined, 1]) {
          const s = Journal.stream(`loose-${v}`)
          yield* Journal.open(s, LooseMachine, { v })
          expect((yield* Journal.replay(s, { schema: Loose })).state).toStrictEqual({ v })
        }
      }),
    )
  })

  it('gives a date back as a date where its text is a string of the union too', async () => {
    const Loose = Schema.Union([Schema.String, Schema.Date])
    const day = new Date(0)
    const Held = Schema.Struct({ v: Loose, n: Schema.Number, day: Schema.Date })
    const Loosened = Machine.make({
      state: Held,
      transitions: {
        Take: Transition.make({
          state: Held,
          input: Schema.Struct({ v: Loose }),
          apply: ({ state }) => [Transition.set(state.n, 2)],
        }),
        Empty: Transition.make({
          state: Held,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.v, state.day)],
        }),
      },
    })
    const s = Journal.stream('otherwise')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Loosened, { v: 'a', n: 1, day })
        yield* Journal.append(s, Loosened, { _tag: 'Take', input: { v: day } })
        yield* Journal.append(s, Loosened, { _tag: 'Empty', input: {} })
        expect((yield* Journal.replay(s, { schema: Held })).state).toStrictEqual({
          v: day,
          n: 2,
          day,
        })
      }),
    )
  })

  it('refuses a command the log would give back otherwise, as the step itself does', async () => {
    // A state of such a class is refused before: it has no identity a log could pin.
    const Held = Schema.Struct({ n: Schema.Number })
    const Kept = Machine.make({
      state: Held,
      transitions: {
        Take: Transition.make({
          state: Held,
          input: Schema.Struct({ at: Later }),
          apply: ({ state }) => [Transition.set(state.n, 2)],
        }),
      },
    })
    const s = Journal.stream('otherwise')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Kept, { n: 1 })
        const at = new Later({ x: 1 })
        const { result, state } = yield* Journal.append(s, Kept, { _tag: 'Take', input: { at } })
        expect(Result.isFailure(result) && result.failure).toMatchObject({
          _tag: 'Refused',
          why: { _tag: 'Unreadable', stage: 'Input', at: [{ _tag: 'Field', name: 'at' }] },
        })
        expect(state).toEqual({ n: 1 })
        const [entry] = (yield* readLog(s)).segments[0]!.entries
        expect(entry).toMatchObject({ command: { _tag: 'Rejected' } })
      }),
    )
  })

  it('refuses to go on with a log under another state Schema', async () => {
    const Wide = Schema.Struct({ count: Schema.Int })
    const Widened = Machine.make({
      state: Wide,
      transitions: {
        Add: Transition.make({
          state: Wide,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
        }),
      },
    })
    const s = Journal.stream('widened')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Counter, { count: 0 })
        for (const op of [Journal.append(s, Widened, add), Journal.checkpoint(s, Widened)]) {
          expect(
            failure(
              yield* Effect.exit(op as Effect.Effect<unknown, unknown, Journal.JournalStore>),
            ),
          ).toMatchObject({ _tag: 'JournalLogError', reason: 'schema-changed' })
        }
      }),
    )
  })
})

describe('a migration', () => {
  const Named = Schema.Struct({ count: Schema.Int, name: Schema.String })
  const NamedMachine = Machine.make({
    state: Named,
    transitions: {
      Add: Transition.make({
        state: Named,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
      }),
    },
  })
  const naming = (name: string) =>
    Migration.machine({
      from: Counter,
      to: NamedMachine,
      state: Migration.make({
        from: State,
        to: Named,
        transform: ({ from }) => Rec.make(Named, { count: from.count, name }),
      }),
      commands: ({ from, to }) => [
        Migration.keep(from.Add, to.Add),
        Migration.retire(from.Double, 'gone'),
        Migration.retire(from.Never, 'gone'),
      ],
    })

  it('is compared by replayAcross and is no pass of verify, and compact stops before it until told', async () => {
    const s = Journal.stream('migrated')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(
          s,
          Counter,
          { count: 1 },
          {
            policy: Journal.makeRetention({ maxEntries: Option.some(0) }),
          },
        )
        yield* Journal.append(s, Counter, add)
        yield* Journal.migrate(s, naming('a'))
        yield* Journal.append(s, NamedMachine, add)
        yield* Journal.checkpoint(s, NamedMachine)
        const log = yield* readLog(s)

        const across = yield* Journal.replayAcross(log, [naming('a')])
        expect(across.state).toEqual({ count: 3, name: 'a' })
        expect(across.crossings).toEqual([{ _tag: 'Agreed', segmentIndex: 1, migration: 'Same' }])
        const wrong = yield* Journal.replayAcross(log, [naming('b')])
        expect(wrong.state).toEqual({ count: 3, name: 'a' })
        expect(wrong.crossings).toEqual([
          { _tag: 'Differs', segmentIndex: 1, migration: 'Changed' },
        ])

        const report = yield* Journal.verify(s, NamedMachine, { budget, earlier: [Counter] })
        expect(report.givenStarts).toEqual([
          { segmentIndex: 0, boundary: 'Initial' },
          { segmentIndex: 1, boundary: 'Migration' },
        ])
        expect(report.totalCompared).toBe(2)
        expect(Journal.passed(report)).toBe(false)

        expect(yield* Journal.compact(s, Named)).toEqual({
          droppedSegments: 0,
          floorRevision: 0,
          crossedMigrations: [],
        })
        const missing = yield* Effect.flip(Journal.compact(s, Named, { acceptMigrations: [1] }))
        expect(missing).toMatchObject({ reason: { _tag: 'SchemaMissing' } })
        expect(
          yield* Journal.compact(s, Named, { acceptMigrations: [1], earlier: [State] }),
        ).toEqual({ droppedSegments: 2, floorRevision: 3, crossedMigrations: [1] })
        expect((yield* readLog(s)).entriesSinceCompact).toBe(0)
      }),
    )
  })

  it('runs only on the definitions the log pins, and reads its options once', async () => {
    const s = Journal.stream('drifted')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(s, Changed, { count: 1 })
        yield* Journal.append(s, Changed, add)
        expect(yield* Effect.flip(Journal.migrate(s, naming('a')))).toMatchObject({
          _tag: 'CrossSegmentError',
          reason: 'drifted-pins',
        })
        const t = Journal.stream('hostile-options')
        yield* Journal.open(t, Counter, { count: 1 })
        const thrower = {
          get foreign(): never {
            throw new Error('read')
          },
        }
        const exit = yield* Effect.exit(Journal.migrate(t, naming('a'), thrower))
        expect(failure(exit)).toMatchObject({ _tag: 'MigrationRefused' })
        expect(Journal.headRevision(yield* readLog(t))).toBe(0)
      }),
    )
  })

  it('is refused where it reads a secret, whether or not the state holds one', async () => {
    const Safe = Schema.Struct({
      pin: Schema.Option(Schema.Redacted(Schema.String)),
      open: Schema.Boolean,
    })
    const SafeMachine = Machine.make({
      state: Safe,
      transitions: {
        Open: Transition.make({
          state: Safe,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.open, true)],
        }),
      },
    })
    const reads = Migration.machine({
      from: SafeMachine,
      to: SafeMachine,
      state: Migration.make({
        from: Safe,
        to: Safe,
        transform: ({ from }) =>
          Migration.carry(from, Safe, {
            pin: Expr.when(from.open, { then: from.pin, else: null }),
          }),
      }),
      commands: ({ from, to }) => [Migration.keep(from.Open, to.Open)],
    })
    await inMemory(
      Effect.gen(function* () {
        for (const [name, pin] of [
          ['with', Option.some(Redacted.make('SENTINEL'))],
          ['without', Option.none()],
        ] as const) {
          const s = Journal.stream(name)
          yield* Journal.open(s, SafeMachine, { pin, open: false })
          expect(yield* Effect.flip(Journal.migrate(s, reads))).toMatchObject({
            _tag: 'CrossSegmentError',
            reason: 'redacted-read',
          })
        }
      }),
    )
  })
})

describe('a compaction an append makes', () => {
  it('is in the append’s own commit, and is told of', async () => {
    const s = Journal.stream('auto')
    await inMemory(
      Effect.gen(function* () {
        yield* Journal.open(
          s,
          Counter,
          { count: 0 },
          {
            policy: Journal.makeRetention({
              maxEntries: Option.some(1),
              checkpointEvery: Option.some(1),
              compactEvery: Option.some(2),
            }),
          },
        )
        const one = yield* Journal.append(s, Counter, add)
        expect(one.compaction).toEqual(Option.none())
        const before = yield* readLog(s)
        const two = yield* Journal.append(s, Counter, add)
        const after = yield* readLog(s)
        expect(Number(after.version)).toBe(Number(before.version) + 1)
        expect(two.compaction).toEqual(
          Option.some(
            Result.succeed({ droppedSegments: 1, floorRevision: 1, crossedMigrations: [] }),
          ),
        )
        expect(after.entriesSinceCompact).toBe(0)
        expect(Journal.floorRevision(after)).toBe(1)
      }),
    )
  })
})
