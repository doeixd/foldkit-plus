/**
 * Bridge A for `tla/JournalLifecycle.tla` (W12 item 81, row 301): from every
 * reachable model state, every step of the model is run as the public
 * `Journal.*` operation it stands for, and ends in the state and with the
 * answer the model gives. There is no list of differences: the journal does
 * what the model does.
 *
 * The model's own reductions are in its header. What it calls `remembered` and
 * `honest` cannot be seen from outside; the walk carries them along, so an
 * operation runs both from a state a process remembers and after a restart.
 *
 * Run TS mutants: `pnpm mutate packages/metakit/test/tla-conformance.mutations.ts`
 */
import { Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Journal from '../src/journal.js'
import { segmentHash } from '../src/journalHead.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Transition from '../src/transition.js'
import { stateGraph, type TlaState } from './tla/stateGraph.js'

const State = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
const NoInput = Schema.Struct({})

const Counter = Machine.make({
  state: State,
  transitions: {
    Inc: Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    }),
    Never: Transition.make({
      state: State,
      input: NoInput,
      when: ({ state }) => Ord.lt(state.count, 0),
      apply: () => [],
    }),
  },
})

const Same = Migration.machine({
  from: Counter,
  to: Counter,
  state: Migration.make({
    from: State,
    to: State,
    transform: ({ from }) => Rec.make(State, { count: from.count }),
  }),
  commands: ({ from, to }) => [
    Migration.keep(from.Inc, to.Inc),
    Migration.keep(from.Never, to.Never),
  ],
})

const stream = Journal.stream('tla-lifecycle')
const LIMITS = { maxBytes: 1_000_000, maxDepth: 64 }

/** A segment as the model holds one, less what no one can see. */
interface Cell {
  readonly kind: string
  readonly start: number
  readonly len: number
  /** What the last entry wrote; null with no entry. */
  readonly last: number | null
  /** Null for the first one retained: what it names is gone. */
  readonly link: boolean | null
}

interface Seen {
  readonly segs: ReadonlyArray<Cell>
  readonly rev: number
  readonly floor: number
  readonly held: string
}

/** The store, and the snapshot a second server read from it. */
interface World {
  readonly stored: Journal.StreamSnapshot
  readonly held: Option.Option<Journal.StreamSnapshot>
}

type Value = TlaState[string]

/** What a model function (a sequence or a record here) gives, by its keys in order. */
const pairsOf = (value: Value | undefined): ReadonlyArray<readonly [Value, Value]> => {
  if (typeof value !== 'object' || value.kind !== 'Function')
    throw new Error('not a function value')
  return value.domain.map((key, i) => [key, value.range[i]!] as const)
}

const segments = (state: TlaState): ReadonlyArray<ReadonlyMap<string, Value>> =>
  pairsOf(state['segs']).map(
    ([, seg]) => new Map(pairsOf(seg).map(([key, held]) => [String(key), held])),
  )

const seenInModel = (state: TlaState): Seen => ({
  segs: segments(state).map((seg, i) => ({
    kind: String(seg.get('kind')),
    start: Number(seg.get('start')),
    len: Number(seg.get('len')),
    last: Number(seg.get('len')) === 0 ? null : Number(seg.get('last')),
    link: i === 0 ? null : seg.get('link') === true,
  })),
  rev: Number(state['rev']),
  floor: Number(state['floor']),
  held: String(state['held']),
})

const seenInJournal = ({ stored, held }: World): Effect.Effect<Seen, unknown> =>
  Effect.gen(function* () {
    const segs: Array<Cell> = []
    for (const [i, segment] of stored.segments.entries()) {
      const last = segment.entries.at(-1)?.outcome
      const write = last?._tag === 'Admitted' ? last.writes[0] : undefined
      const before = stored.segments[i - 1]
      const { previous } = segment
      segs.push({
        kind: segment.boundary._tag,
        start: Schema.decodeUnknownSync(Count)(segment.start).count,
        len: segment.entries.length,
        last: write === undefined ? null : Schema.decodeUnknownSync(Written)(write).value,
        link:
          before === undefined
            ? null
            : previous._tag === 'Some' && previous.value === (yield* segmentHash(before)),
      })
    }
    return {
      segs,
      rev: Journal.headRevision(stored),
      floor: Journal.floorRevision(stored),
      held: Option.match(held, {
        onNone: () => 'none',
        onSome: ({ version }) => (version === stored.version ? 'current' : 'moved'),
      }),
    }
  })
const Count = Schema.Struct({ count: Schema.Int })
const Written = Schema.Struct({ value: Schema.Int })

interface Ran {
  readonly world: World
  readonly said: 'yes' | 'no'
}

/** The errors a step of the model answers "no" for; any other is a defect of the test or the journal. */
const refusals = ['JournalFoldError', 'JournalContinuityError', 'JournalConflictError']

/** `operation` run by a server that reads `read` and commits to `world`'s store. */
const run = <A, E extends { readonly _tag: string }>(
  world: World,
  read: Journal.StreamSnapshot,
  operation: Effect.Effect<A, E, Journal.JournalStore>,
  says: (value: A) => boolean = () => true,
): Effect.Effect<Ran, E> =>
  Effect.gen(function* () {
    let { stored } = world
    const store: Journal.JournalStoreService = {
      create: () => Effect.die('the model opens one stream'),
      read: () => Effect.succeed(read),
      commit: (_stream, version, change) =>
        Effect.suspend(() => {
          if (version !== stored.version) {
            return Effect.fail(
              new Journal.JournalConflictError({
                stream: stream.name,
                condition: { _tag: 'Version' },
              }),
            )
          }
          stored = { ...Journal.applyCommit(stored, change), version: `${Number(version) + 1}` }
          return Effect.succeed(stored)
        }),
    }
    const exit = yield* Effect.result(Effect.provideService(operation, Journal.JournalStore, store))
    if (Result.isFailure(exit)) {
      return refusals.includes(exit.failure._tag)
        ? { world: { ...world, stored }, said: 'no' }
        : yield* Effect.fail(exit.failure)
    }
    return { world: { ...world, stored }, said: says(exit.success) ? 'yes' : 'no' }
  })

const append = (tag: 'Inc' | 'Never') => Journal.append(stream, Counter, { _tag: tag, input: {} })
const admitted = ({ result }: { readonly result: Result.Result<unknown, unknown> }) =>
  Result.isSuccess(result)

const restored = (log: Journal.JournalLog, version: string) =>
  Effect.map(Journal.restore(Journal.encode(log), LIMITS), back => ({ ...back, version }))

/** Another segment in the place of the one at `at`. */
const tamper =
  (at: number, count: number) =>
  (world: World): Effect.Effect<Ran, unknown> =>
    Effect.gen(function* () {
      const text = JSON.parse(Journal.encode(world.stored))
      text.segments[at].start.count = count
      const forged = yield* Journal.restore(JSON.stringify(text), LIMITS)
      const segments = world.stored.segments.map((held, i) =>
        i === at ? forged.segments[i]! : held,
      )
      return { world: { ...world, stored: { ...world.stored, segments } }, said: 'yes' }
    })

/** The model's `Wrong` and `Invalid`. */
const WRONG = 9
const INVALID = -1

const actions: Readonly<Record<string, (world: World) => Effect.Effect<Ran, unknown>>> = {
  AppendAdmitted: world => run(world, world.stored, append('Inc'), admitted),
  AppendRefused: world => run(world, world.stored, append('Never'), admitted),
  Checkpoint: world => run(world, world.stored, Journal.checkpoint(stream, Counter)),
  Migrate: world => run(world, world.stored, Journal.migrate(stream, Same)),
  Compact: world => run(world, world.stored, Journal.compact(stream, State)),
  CompactAccepting: world =>
    run(
      world,
      world.stored,
      Journal.compact(stream, State, {
        acceptMigrations: world.stored.segments.map(({ index }) => index),
      }),
    ),
  CompactAcceptingLater: world =>
    run(
      world,
      world.stored,
      Journal.compact(stream, State, {
        acceptMigrations: world.stored.segments
          .filter(({ boundary }) => boundary._tag === 'Migration')
          .slice(1)
          .map(({ index }) => index),
      }),
    ),
  Restart: world =>
    Effect.map(restored(world.stored, world.stored.version), stored => ({
      world: { ...world, stored },
      said: 'yes',
    })),
  Hold: world =>
    Effect.succeed({ world: { ...world, held: Option.some(world.stored) }, said: 'yes' }),
  AppendHeld: world =>
    Effect.map(
      run(world, Option.getOrThrow(world.held), append('Inc'), admitted),
      ({ world: after, said }) => ({ world: { ...after, held: Option.none() }, said }),
    ),
  TamperFirstWrong: tamper(0, WRONG),
  TamperFirstInvalid: tamper(0, INVALID),
  TamperSecondWrong: tamper(1, WRONG),
  TamperSecondInvalid: tamper(1, INVALID),
  Verify: world =>
    run(
      world,
      world.stored,
      Journal.verify(stream, Counter, { budget: { steps: 100, evaluations: 1_000 } }),
      Journal.passed,
    ),
}

interface Edge {
  readonly action: string
  readonly to: string
  readonly seen: Seen
  readonly said: string
}

describe('W12 item 81 Bridge A: JournalLifecycle.tla against the public Journal operations', () => {
  it('ends every step from every reachable state where the model does, with its answer', async () => {
    const graph = await stateGraph('JournalLifecycle')
    const keyOf = (state: TlaState): string =>
      JSON.stringify([seenInModel(state), Number(state['remembered']) >= 0])
    const edges = new Map<string, Map<string, Edge>>()
    for (const { from, action, to } of graph.steps) {
      const key = keyOf(from)
      const known = edges.get(key) ?? new Map<string, Edge>()
      const said = String(to['said'])
      known.set(`${action} ${said} ${keyOf(to)}`, {
        action,
        to: keyOf(to),
        seen: seenInModel(to),
        said,
      })
      edges.set(key, known)
    }
    expect(new Set(graph.steps.map(({ action }) => action))).toEqual(new Set(Object.keys(actions)))
    expect(graph.initial).toHaveLength(1)

    const opened = await Effect.runPromise(
      Journal.open(
        stream,
        Counter,
        { count: 0 },
        { policy: Journal.makeRetention({ keepRefused: false, maxEntries: Option.some(0) }) },
      ).pipe(Effect.provide(Journal.memoryStore)),
    )
    const start: World = { stored: opened, held: Option.none() }
    expect(await Effect.runPromise(seenInJournal(start))).toEqual(seenInModel(graph.initial[0]!))

    const worlds = new Map([[keyOf(graph.initial[0]!), start]])
    for (const [key, world] of worlds) {
      for (const { action, to, seen, said } of edges.get(key)?.values() ?? []) {
        const exit = await Effect.runPromiseExit(
          Effect.gen(function* () {
            const ran = yield* actions[action]!(world)
            return { ran, seen: yield* seenInJournal(ran.world) }
          }),
        )
        if (Exit.isFailure(exit)) throw new Error(`${action} from ${key}: ${String(exit.cause)}`)
        const { ran, seen: actual } = exit.value
        expect({ said: ran.said, ...actual }, `${action} from ${key}`).toEqual({ said, ...seen })
        if (!worlds.has(to)) worlds.set(to, ran.world)
      }
    }
    const reachable = new Set(graph.steps.flatMap(({ from, to }) => [keyOf(from), keyOf(to)]))
    expect(worlds.size, 'every model state was reached').toBe(reachable.size)
  }, 120_000)
})
