/**
 * Only the record may leave a secret's content out. Where it does, the entry is
 * passed over as `withheld`; where a runner's answer does, the answer is another one.
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const Secret = Schema.NullOr(Schema.Redacted(Schema.String))
const State = Schema.Struct({ n: Schema.Int, from: Secret, to: Secret })
/** Its secret may be anything, so its Schema admits one with no content too. */
const Any = Schema.NullOr(Schema.Redacted(Schema.Unknown))
const Open = Schema.Struct({ n: Schema.Int, from: Any, to: Any })
const None = Schema.Struct({})
const Copy = Transition.make({
  state: State,
  input: None,
  apply: ({ state }) => [Transition.set(state.to, state.from)],
})
const Clear = Transition.make({
  state: State,
  input: None,
  apply: ({ state }) => [Transition.set(state.to, null)],
})
/** A history of it can be stored. */
const machine = Machine.make({ state: State, transitions: { Copy, Clear } })
/** It gives a secret to the outside, so a history of it can be authored and run, and not recorded. */
const telling = Machine.make({
  state: Open,
  transitions: {
    Copy: Transition.make({
      state: Open,
      input: None,
      apply: ({ state }) => [Transition.set(state.to, state.from)],
    }),
    Tell: Transition.make({
      state: Open,
      input: None,
      apply: ({ state }) => [Transition.add(state.n, 1)],
      emits: ({ state }) => [Transition.emit('Told', { it: state.from })],
    }),
  },
})
const live = () => Redacted.make('SENTINEL')
const start = () => ({ n: 0, from: live(), to: null })
const budget = { steps: 10, evaluations: 10 }

const recorded = async () => {
  const recording = Result.getOrThrow(History.recording(machine, start()))
  const said = Result.getOrThrow(History.record(recording, { _tag: 'Copy', input: {} }))
  return Effect.runPromise(History.finish(said.recording))
}

/** What stands for a secret in a history of `Copy`, as anyone who holds one can take it. */
const standIn = async () => {
  const [entry] = (await recorded()).entries
  if (entry?.outcome._tag !== 'Admitted') throw new Error('expected a step that was admitted')
  const [write] = entry.outcome.writes
  if (write?.kind !== 'path' || !Redacted.isRedacted(write.value)) throw new Error('no stand-in')
  return write.value
}

/** The reference runner, but `answer` has its way with what an admitted step gives. */
const answering = (
  answer: (given: {
    readonly next: typeof State.Type
    readonly emitted: ReadonlyArray<unknown>
  }) => {
    readonly next: unknown
    readonly emitted: ReadonlyArray<unknown>
  },
): History.Runner => ({
  ...History.runner,
  prepare: (machine_, arms, mode) =>
    Effect.map(History.runner.prepare(machine_, arms, mode), prepared => ({
      ...prepared,
      step: (state, command) =>
        Effect.map(prepared.step(state, command), given =>
          given._tag === 'Admitted'
            ? // cast: the test's machine is the one asked about
              ({ ...given, ...answer(given as never) } as never)
            : given,
        ),
    })),
})
const run = <M extends typeof machine | typeof telling>(
  of: M,
  history: Parameters<typeof History.verify<M>>[1],
  runner: History.Runner = History.runner,
) =>
  Effect.runPromise(Effect.map(History.verify(of, history, runner, { budget }), each => each.run))

/** A history that says in full what each step gives, its secret included. */
const exact = (arm: 'Copy' | 'Tell') =>
  History.author(telling, start())
    .send(
      telling.transitions[arm],
      {},
      History.Expect.exact({
        _tag: 'Admitted',
        writes:
          arm === 'Copy'
            ? [{ kind: 'path', path: ['to'], value: live() }]
            : [{ kind: 'path', path: ['n'], value: 1 }],
        emitted: arm === 'Copy' ? [] : [{ _tag: 'Told', it: live() }],
      }),
    )
    .done()

describe('a secret whose content the record holds', () => {
  it('is not agreed with by an answer without it, in a state or in a record', async () => {
    const gone = await standIn()
    for (const arm of ['Copy', 'Tell'] as const) {
      expect(await run(telling, exact(arm)), arm).toMatchObject({ _tag: 'Agreed' })
    }
    const inState = answering(given => ({ ...given, next: { ...given.next, to: gone } }))
    expect(await run(telling, exact('Copy'), inState)).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['to'] }],
    })
    const inRecord = answering(given => ({ ...given, emitted: [{ _tag: 'Told', it: gone }] }))
    expect(await run(telling, exact('Tell'), inRecord)).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'Emitted', index: 0 }],
    })
    // A secret no write touched is one the record knows: it is that of the start.
    const untouched = answering(given => ({ ...given, next: { ...given.next, from: gone } }))
    expect(await run(telling, exact('Tell'), untouched)).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['from'] }],
    })
  })
})

describe('a secret whose content the record leaves out', () => {
  it('is withheld, whatever the answer holds there', async () => {
    const gone = await standIn()
    const without = answering(given => ({ ...given, next: { ...given.next, to: gone } }))
    // The Schema of a text admits no secret without one, so this answer is no state at all.
    expect(await run(machine, await recorded(), without)).toMatchObject({ _tag: 'Incomparable' })
    expect(await run(machine, await recorded())).toMatchObject({
      _tag: 'Partial',
      passedOver: [{ entry: 0, because: 'withheld' }],
    })
    const said = History.author(telling, start())
      .send(
        telling.transitions.Tell,
        {},
        History.Expect.exact({
          _tag: 'Admitted',
          writes: [{ kind: 'path', path: ['n'], value: 1 }],
          emitted: [{ _tag: 'Told', it: gone }],
        }),
      )
      .done()
    expect(await run(telling, said)).toMatchObject({
      _tag: 'Partial',
      passedOver: [{ entry: 0, because: 'withheld' }],
    })
  })

  it('is not the only thing compared: an answer with none there differs', async () => {
    const none = answering(given => ({ ...given, next: { ...given.next, to: null } }))
    expect(await run(machine, await recorded(), none)).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['to'] }],
    })
  })
})

describe('a journal, which holds no secret’s content at all', () => {
  const s = Journal.stream('one-sided')
  /** What is said of a log of one `Clear`, whose text `rewrite` has its way with. */
  const verified = (runner: History.Runner, rewrite: (text: string) => string = text => text) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Journal.JournalStore
        yield* Journal.open(s, machine, start())
        yield* Journal.append(s, machine, { _tag: 'Clear', input: {} })
        const text = rewrite(Journal.encode(yield* store.read(s)))
        const report = yield* Journal.verifyDecoded(text, machine, {
          budget,
          runner,
          maxBytes: 100_000,
          maxDepth: 64,
        })
        return report.segments[0]?.verification.run
      }).pipe(Effect.provide(Journal.memoryStore)),
    )

  it('agrees with no answer that holds one, with its content or without', async () => {
    expect(await verified(History.runner)).toMatchObject({ _tag: 'Agreed', compared: 1 })
    // The Schema of a text admits none without its content: that answer is no state, at no place of one.
    for (const [to, place] of [
      [live(), ['to']],
      [await standIn(), []],
    ] as const) {
      const conjuring = answering(given => ({ ...given, next: { ...given.next, to } }))
      expect(await verified(conjuring)).toMatchObject({
        _tag: 'Differs',
        fields: [{ _tag: 'State', place }],
      })
    }
  })

  it('is not agreed with where it says a secret was written that no step can give', async () => {
    const said = (text: string) => {
      const rewritten = text.replace(
        '"writes":[]',
        '"writes":[{"kind":"path","path":["to"],"value":{"_id":"metakit/Redacted"}}]',
      )
      expect(rewritten, text).not.toBe(text)
      return rewritten
    }
    expect(await verified(History.runner, said)).toMatchObject({
      _tag: 'Differs',
      fields: [{ _tag: 'State', place: ['to'] }],
    })
    const giving = answering(given => ({ ...given, next: { ...given.next, to: live() } }))
    expect(await verified(giving, said)).toMatchObject({
      _tag: 'Partial',
      passedOver: [{ entry: 0, because: 'withheld' }],
    })
  })
})
