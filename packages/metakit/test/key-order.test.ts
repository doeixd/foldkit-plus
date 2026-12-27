/**
 * The order of a record's keys decides nothing: a record given, held or left out in any order gives
 * one stored text, one digest and one answer in every reader. A key given nothing stands last in the
 * field list of `Rec.make`, so a record read whole may show its keys in another order than its Schema.
 *
 * `pnpm mutate packages/metakit/test/key-order.mutations.ts`.
 */
import { Eq, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { digest, domains } from '../src/hash.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const S = Schema.Struct({
  a: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  b: Schema.Int,
  c: Schema.Option(Schema.Int),
})
const State = Schema.Struct({ box: S, list: Schema.Array(S), said: Schema.Struct({ z: S, y: S }) })
type Box = typeof S.Type
const none = Option.none()
const box: ReadonlyArray<Box> = [
  { a: 1, b: 2, c: none },
  { c: none, b: 2, a: 1 },
]
const short: ReadonlyArray<Box> = [
  { b: 2, c: none },
  { c: none, b: 2 },
]
/** One state, its keys in the order of its Schemas and in the other. */
const states = [0, 1].map(at => {
  const one = box[at]!
  const other = short[at]!
  return at === 0
    ? { box: one, list: [one, other], said: { z: one, y: other } }
    : { said: { y: other, z: one }, list: [one, other], box: one }
})
const same = (texts: ReadonlyArray<string>) => {
  expect(texts.length).toBeGreaterThan(1)
  expect(new Set(texts).size).toBe(1)
}

/** One write, its fields given in the order of the Schema and in the other, `a` given in neither. */
const writes = [() => Rec.make(S, { b: 3, c: null }), () => Rec.make(S, { c: null, b: 3 })]
const machines = writes.map(made =>
  Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: S,
        apply: ({ state, input }) => [
          Transition.set(state.box, made()),
          Transition.append(state.list, input),
        ],
        emits: ({ state }) => [Transition.emit('Told', { was: state.box })],
      }),
    },
  }),
)
const go = machines[0]!.transitions.Go

describe('the order of the keys of a record', () => {
  it('is in no text or digest of a history, whichever way the start and the input were given', async () => {
    const texts: Array<string> = []
    for (const machine of machines)
      for (const start of states)
        for (const input of short) {
          const begun = Result.getOrThrow(History.recording(machine, start))
          const { recording } = Result.getOrThrow(History.record(begun, { _tag: 'Go', input }))
          texts.push(await run(History.encode(machine, await run(History.finish(recording)))))
        }
    same(texts)
  })

  it('is in no text of a journal', async () => {
    const texts: Array<string> = []
    for (const start of states)
      for (const input of short) {
        const stream = Journal.stream('order')
        const store = await run(Journal.makeMemoryStore)
        const inStore = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
          run(Effect.provideService(effect, Journal.JournalStore, store))
        await inStore(Journal.open(stream, machines[0]!, start))
        await inStore(Journal.append(stream, machines[0]!, { _tag: 'Go', input }))
        texts.push(Journal.encode(await run(store.read(stream))).replaceAll(/"at":\d+/g, ''))
      }
    same(texts)
  })

  it('is in no text of an artifact', async () => {
    const texts = await Promise.all(
      writes.map(async made => JSON.stringify(await run(Artifact.encodeExpr(made())))),
    )
    same(texts)
  })

  it('is one in the step and in the compiled step', () => {
    // cast: the compiled step takes and gives the state as it is held, which these values are
    const compiled = Compile.transition(go) as unknown as (
      state: unknown,
      input: unknown,
    ) => { readonly ok: true; readonly state: unknown }
    for (const start of states)
      for (const input of [...box, ...short]) {
        const stepped = Result.getOrThrow(Transition.step(go, start, input)).state
        expect(JSON.stringify(compiled(start, input).state)).toBe(JSON.stringify(stepped))
      }
  })

  it('makes no difference to a term that compares records or tells them apart', () => {
    const $ = Path.forEnv({
      one: S,
      other: S,
      all: Schema.Array(S),
      turned: Schema.Array(S),
      set: Sets.of(S),
      swapped: Sets.of(S),
    })
    const answers = [
      Eq.is($.one, $.other),
      Eq.is($.set, $.swapped),
      Eq.is($.all, $.turned),
      Eq.is($.other, Rec.make(S, { b: 2, c: null, a: $.one.a })),
    ]
    const env = {
      one: box[0]!,
      other: box[1]!,
      all: box,
      turned: [box[1]!, box[0]!],
      set: new Set([box[0]!]),
      swapped: new Set([box[1]!]),
    }
    expect(answers.map(answer => Expr.evaluate(answer, env))).toEqual([true, true, true, true])
    const read = {
      one: short[0]!,
      other: short[1]!,
      all: short,
      turned: [short[1]!, short[0]!],
      set: new Set([short[0]!]),
      swapped: new Set([short[1]!]),
    }
    expect(answers.map(answer => Expr.evaluate(answer, read))).toEqual([true, true, true, true])
  })
})

it('of a record by key is kept in a text, and decides no digest and no comparison', async () => {
  const Held = Schema.Record(Schema.String, Schema.Int)
  const orders = [
    { x: 1, y: 2 },
    { y: 2, x: 1 },
  ]
  const State = Schema.Struct({ held: Held, n: Schema.Int })
  const machine = Machine.make({
    state: State,
    transitions: {
      Go: Transition.make({
        state: State,
        input: Schema.Struct({ next: Held }),
        apply: ({ state, input }) => [Transition.set(state.held, input.next)],
      }),
    },
  })
  const digests: Array<string> = []
  for (const held of orders)
    for (const next of orders) {
      const begun = Result.getOrThrow(History.recording(machine, { held, n: 0 }))
      const { recording } = Result.getOrThrow(
        History.record(begun, { _tag: 'Go', input: { next } }),
      )
      const text = await run(History.encode(machine, await run(History.finish(recording))))
      digests.push(await run(digest(domains.journalSegment, JSON.parse(text))))
      // What the log says was written, with its keys the other way round, is what the step writes.
      const turned = JSON.parse(text)
      const [write] = turned.entries[0].outcome.writes
      write.value = Object.fromEntries(Object.entries(write.value).reverse())
      const read = await run(
        History.decode(machine, JSON.stringify(turned), { maxBytes: 100_000, maxDepth: 64 }),
      )
      expect((await run(History.verify(machine, read, History.runner))).run._tag).toBe('Agreed')
    }
  same(digests)
  same(await Promise.all(orders.map(value => run(Artifact.fingerprint(Expr.lit(value))))))
})
