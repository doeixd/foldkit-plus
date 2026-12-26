/**
 * A write of a history holds no secret's content. Whoever applies one leaves the secret
 * absent, as in the text of the history, and says nothing of a step it cannot compare.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'

const SENTINEL = 'S3NTINEL'
const Secret = Schema.Redacted(Schema.String)
const LIMITS = { maxBytes: 100_000, maxDepth: 64 }
const State = Schema.Struct({
  n: Schema.Int,
  key: Schema.optionalKey(Secret),
  other: Schema.optionalKey(Secret),
  nullable: Schema.NullOr(Secret),
  option: Schema.Option(Secret),
})
const KeyOnly = Schema.Struct({ key: Schema.optionalKey(Secret) })
/** The machine the histories are of, or one whose `Copy` does something else. */
const machineOf = (copy: 'both' | 'and counts' | 'no secret' | 'emits another') =>
  Machine.make({
    state: State,
    transitions: {
      PutKey: Transition.make({
        state: State,
        input: KeyOnly,
        apply: ({ state, input }) => [
          Transition.set(state.key, input.key),
          Transition.add(state.n, 5),
        ],
      }),
      PutRest: Transition.make({
        state: State,
        input: Schema.Struct({ nullable: Schema.NullOr(Secret), option: Schema.Option(Secret) }),
        apply: ({ state, input }) => [
          Transition.set(state.nullable, input.nullable),
          Transition.set(state.option, input.option),
        ],
      }),
      // No secret is in its command: only what it wrote says that it moved one.
      Copy: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          ...(copy === 'no secret' ? [] : [Transition.set(state.other, state.key)]),
          ...(copy === 'and counts' ? [Transition.add(state.n, 1)] : []),
        ],
        emits: ({ state }) => [
          Transition.emit('Copied', {
            n: copy === 'emits another' ? Num.add(state.n, 1) : state.n,
          }),
        ],
      }),
      Count: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Ord.gte(state.n, 0),
        apply: ({ state }) => [Transition.add(state.n, 1)],
      }),
    },
  })
const machine = machineOf('both')
const secret = () => Redacted.make(SENTINEL)
const empty = { n: 0, nullable: null, option: Option.none() }
type Message = Parameters<typeof History.record<typeof machine>>[1]

const recorded = (start: typeof State.Type, ...messages: ReadonlyArray<Message>) => {
  let recording = Result.getOrThrow(History.recording(machine, start))
  for (const message of messages) {
    recording = Result.getOrThrow(History.record(recording, message)).recording
  }
  return Effect.runPromise(History.finish(recording))
}
const verified = async (history: Awaited<ReturnType<typeof recorded>>) => {
  const text = await Effect.runPromise(History.encode(machine, history))
  expect(text).not.toContain(SENTINEL)
  const read = await Effect.runPromise(History.decode(machine, text, LIMITS))
  return Promise.all(
    [history, read].map(each => Effect.runPromise(History.verify(machine, each, History.runner))),
  )
}

describe('a write whose secret has no content', () => {
  it('is replayed with the secret absent, and with all else it wrote', async () => {
    const history = await recorded(
      empty,
      { _tag: 'PutKey', input: { key: secret() } },
      { _tag: 'PutRest', input: { nullable: secret(), option: Option.some(secret()) } },
      { _tag: 'Count', input: {} },
    )
    expect(Result.getOrThrow(History.replay(machine, history))).toEqual({ ...empty, n: 6 })
  })

  describe('of a step that moved a secret of the state', () => {
    const copied = () =>
      recorded(
        { ...empty, key: secret() },
        { _tag: 'Copy', input: {} },
        { _tag: 'Count', input: {} },
      )

    it('is named as withheld, and all else is compared', async () => {
      const history = await copied()
      const live = await Effect.runPromise(History.verify(machine, history, History.runner))
      expect(live.run).toMatchObject({
        _tag: 'Partial',
        compared: 1,
        skipped: { rejected: 0, redacted: 1, tainted: 0 },
        passedOver: [{ entry: 0, because: 'withheld' }],
      })
      expect(Result.isFailure(live.verified)).toBe(true)
      expect(History.passed(live)).toBe(false)
      const text = await Effect.runPromise(History.encode(machine, history))
      const read = await Effect.runPromise(History.decode(machine, text, LIMITS))
      const { run } = await Effect.runPromise(History.verify(machine, read, History.runner))
      expect(run).toMatchObject({ passedOver: [{ entry: 0, because: 'tainted' }], compared: 1 })
    })

    it.each([
      ['and counts', { _tag: 'State', place: ['n'] }],
      ['no secret', { _tag: 'State', place: ['other'] }],
      ['emits another', { _tag: 'Emitted', index: 0 }],
    ] as const)('differs from a step that %s', async (copy, field) => {
      const { run } = await Effect.runPromise(
        History.verify(machineOf(copy), await copied(), History.runner),
      )
      expect(run).toEqual({ _tag: 'Differs', entry: 0, fields: [field] })
    })
  })

  it('leaves its key out for the steps after it, in a history read back too', async () => {
    const history = await recorded(
      { ...empty, key: secret() },
      { _tag: 'PutKey', input: { key: secret() } },
      { _tag: 'Copy', input: {} },
    )
    for (const { run } of await verified(history)) {
      expect(run).toMatchObject({ _tag: 'Partial', compared: 0 })
    }
  })
})

describe('an entry that is not run, whose writes do not fit the state', () => {
  const Capped = Schema.Struct({
    n: Schema.Int,
    cap: Schema.Int,
    key: Schema.optionalKey(Secret),
  }).check(Schema.makeFilter(s => s.n <= s.cap))
  const PutBoth = Schema.Struct({ key: Schema.optionalKey(Secret), cap: Schema.Int, n: Schema.Int })
  const capped = Machine.make({
    state: Capped,
    transitions: {
      Put: Transition.make({
        state: Capped,
        input: PutBoth,
        apply: ({ state, input }) => [
          Transition.set(state.key, input.key),
          Transition.set(state.cap, input.cap),
          Transition.set(state.n, input.n),
        ],
      }),
    },
  })
  const put = { key: secret(), cap: 9, n: 1 }
  const ran = (history: Parameters<typeof History.verify<typeof capped>>[1]) =>
    Effect.runPromise(History.verify(capped, history, History.runner))
  const write = (key: string, value: number) => ({ kind: 'path' as const, path: [key], value })

  it('is a difference, and does not leave the state before it standing', async () => {
    const history = History.author(capped, { n: 0, cap: 1 })
      .send(
        capped.transitions.Put,
        put,
        History.Expect.exact({
          _tag: 'Admitted',
          writes: [write('cap', 9), write('n', 50)],
          emitted: [],
        }),
      )
      .done()
    expect((await ran(history)).run).toEqual({
      _tag: 'Differs',
      entry: 0,
      fields: [{ _tag: 'State', place: [] }],
    })
  })

  it('is no difference after a step whose writes are not said', async () => {
    const history = History.author(capped, { n: 0, cap: 1 })
      .send(
        capped.transitions.Put,
        put,
        History.Expect.admitted(({ next }) => Ord.gte(next.n, 0)),
      )
      .send(
        capped.transitions.Put,
        put,
        History.Expect.exact({ _tag: 'Admitted', writes: [write('n', 5)], emitted: [] }),
      )
      .done()
    expect((await ran(history)).run).toEqual({
      _tag: 'Incomparable',
      entry: 1,
      fields: [{ _tag: 'State', place: [] }],
    })
  })
})

describe('Journal.install', () => {
  const s = Journal.stream('install')
  it.each([
    ['a place the state does not have', ['key', 'inner']],
    ['a place that takes no secret', ['n']],
  ])('refuses a secret at %s and shows nothing of it', async (_, path) => {
    const refused = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Journal.makeMemoryStore
        return yield* Effect.gen(function* () {
          yield* Journal.open(s, machine, empty)
          return yield* Effect.flip(
            Journal.install(s, machine, Journal.authority('bank'), [
              { kind: 'path', path, value: secret() },
            ]),
          )
        }).pipe(Effect.provideService(Journal.JournalStore, store))
      }),
    )
    const shown = `${String(refused)} ${JSON.stringify(refused)} ${refused.stack}`
    expect(shown).not.toContain(SENTINEL)
  })
})
