/**
 * A recorded history and a journal that MetaKit wrote while the codec version of
 * expressions was 3, read by this one. Neither holds an expression. What they pin is
 * the hash of each Schema, and a Schema with an `Expr.refine` rule has its rule's
 * expression, and so the codec version, in that hash.
 *
 * `pnpm mutate packages/metakit/test/history-codec-version.mutations.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Transition from '../src/transition.js'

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
