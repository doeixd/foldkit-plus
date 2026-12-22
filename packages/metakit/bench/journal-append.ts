/**
 * What `Journal.append` and `Journal.checkpoint` cost as the head segment grows:
 * on a counter, and on a keyed list of 1,000 rows. `cold` reads the log from its
 * text each time, as the first operation after a restart does.
 * Run from this package: `npx tsx bench/journal-append.ts`.
 */
import { Effect, Schema } from 'effect'
import { Arr, Num, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'

const Counter = Schema.Struct({ count: Schema.Int })
const counter = Machine.make({
  state: Counter,
  start: { count: 0 },
  transitions: {
    Inc: Transition.make({
      state: Counter,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    }),
  },
})

const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Cart = Schema.Struct({ lines: Arr.keyed(Line, each => each.id) })
const cart = Machine.make({
  state: Cart,
  transitions: {
    Bump: Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
      ],
    }),
  },
})

const lengths = [1, 100, 1_000, 3_000]
const RUNS = 15
const LIMITS = { maxBytes: 64_000_000, maxDepth: 64 }

const medianOf = (times: ReadonlyArray<number>): number =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)] ?? Number.NaN

/** The median time of `run`, each time from the same stored log. */
const timed = <E>(run: Effect.Effect<unknown, E>) =>
  Effect.gen(function* () {
    const times: Array<number> = []
    for (let i = 0; i < RUNS; i++) {
      const from = performance.now()
      yield* run
      times.push(performance.now() - from)
    }
    return medianOf(times)
  })

const stream = Journal.stream('bench')

/** Append until the head segment holds each length, timing an append and a checkpoint there. */
const measure = <A, E, B, E2, C, E3>(
  name: string,
  open: Effect.Effect<A, E, Journal.JournalStore>,
  append: Effect.Effect<B, E2, Journal.JournalStore>,
  checkpoint: Effect.Effect<C, E3, Journal.JournalStore>,
) =>
  Effect.gen(function* () {
    const store = yield* Journal.makeMemoryStore
    const provide = Effect.provideService(Journal.JournalStore, store)
    yield* provide(open)
    let length = 0
    for (const wanted of lengths) {
      for (; length < wanted; length++) yield* provide(append)
      const at = yield* store.read(stream)
      const text = Journal.encode(at)
      const warm: Journal.JournalStoreService = {
        ...store,
        read: () => Effect.succeed(at),
        commit: () => Effect.succeed(at),
      }
      const cold: Journal.JournalStoreService = {
        ...warm,
        read: () =>
          Effect.orDie(
            Effect.map(Journal.restore(text, LIMITS), log => ({ ...log, version: at.version })),
          ),
      }
      const row = {
        append: yield* timed(Effect.provideService(append, Journal.JournalStore, warm)),
        appendCold: yield* timed(Effect.provideService(append, Journal.JournalStore, cold)),
        checkpoint: yield* timed(Effect.provideService(checkpoint, Journal.JournalStore, warm)),
      }
      const shown = Object.entries(row).map(([key, ms]) => `${key} ${ms.toFixed(3)}ms`)
      console.log(`${name.padEnd(10)} ${String(wanted).padStart(5)} entries: ${shown.join('  ')}`)
    }
  })

await Effect.runPromise(
  Effect.gen(function* () {
    yield* measure(
      'counter',
      Journal.open(stream, counter, { count: 0 }),
      Journal.append(stream, counter, { _tag: 'Inc', input: {} }),
      Journal.checkpoint(stream, counter),
    )
    const lines = Keyed.make(
      Cart.fields.lines,
      Array.from({ length: 1_000 }, (_, i) => ({ id: `line-${i}`, qty: 0 })),
    )
    yield* measure(
      'cart 1,000',
      Journal.open(stream, cart, { lines }),
      Journal.append(stream, cart, { _tag: 'Bump', input: { id: 'line-500' } }),
      Journal.checkpoint(stream, cart),
    )
  }),
)
