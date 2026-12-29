import { Effect, Result, Schema } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'

const state = Schema.Struct({ n: Schema.Int, at: Schema.NullOr(Schema.Int) })
const Moved = Schema.TaggedStruct('Moved', { at: Schema.optionalKey(Schema.NullOr(Schema.Int)) })
const contract = Transition.contract({ state, input: Schema.Struct({}) }).emits(Moved)
// The codec derives the possible records from the emits. Keep both forms on each arm.
const machine = (present: boolean) =>
  Machine.make({
    state,
    transitions: {
      Move: contract.implement({
        apply: ({ state }) => [Transition.set(state.n, 1)],
        emits: ({ state }) => [
          Transition.emit('Moved', { at: state.at }, { when: present }),
          Transition.emit('Moved', {}, { when: !present }),
        ],
      }),
    },
  })

const start = { n: 0, at: null }
const message = { _tag: 'Move', input: {} } as const
const limits = { maxBytes: 100_000, maxDepth: 64 }
type Model = ReturnType<typeof machine>
const history = (writer: Model, reader: Model) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const begun = Result.getOrThrow(History.recording(writer, start))
      const { recording } = Result.getOrThrow(History.record(begun, message))
      const text = yield* History.encode(writer, yield* History.finish(recording))
      const held = yield* History.decode(reader, text, limits)
      return (yield* History.verify(reader, held, History.runner)).run
    }),
  )

const journal = (writer: Model, reader: Model) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const stream = Journal.stream('moves')
      yield* Journal.open(stream, writer, start)
      yield* Journal.append(stream, writer, message)
      const store = yield* Journal.JournalStore
      const text = Journal.encode(yield* store.read(stream))
      const restored = yield* Journal.makeMemoryStore
      yield* restored.create(yield* Journal.restore(text, limits))
      const report = yield* Effect.provideService(
        Journal.verify(stream, reader, { budget: { steps: 50, evaluations: 500 } }),
        Journal.JournalStore,
        restored,
      )
      return report.segments[0]!.verification.run
    }).pipe(Effect.provideServiceEffect(Journal.JournalStore, Journal.makeMemoryStore)),
  )

// Ordinary emits still use the legacy spelling check. Changing a value never qualifies.
const ordinary = (first: boolean) =>
  Machine.make({
    state,
    transitions: {
      Move: Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
        emits: () => [
          Transition.emit('Moved', { at: 1 }, { when: first }),
          Transition.emit('Moved', { at: 2 }, { when: !first }),
        ],
      }),
    },
  })

const omitted = machine(false)
const present = machine(true)
for (const [name, verify] of Object.entries({ history, journal })) {
  for (const [form, writer, changed] of [
    ['one instead of two', ordinary(true), ordinary(false)],
    ['omitted', omitted, present],
    ['present null', present, omitted],
  ] as const) {
    describe(`${name} with at ${form}`, () => {
      let run: Awaited<ReturnType<typeof verify>>
      beforeAll(async () => {
        run = await verify(writer, changed)
      })

      it('agrees when replayed unchanged', async () => {
        expect(await verify(writer, writer)).toMatchObject({ _tag: 'Agreed', compared: 1 })
      })
      it('reports the first emitted record that differs', () => {
        expect(run).toMatchObject({
          _tag: 'Differs',
          entry: 0,
          fields: [{ _tag: 'Emitted', index: 0 }],
        })
      })
    })
  }
}
