/**
 * Bridge A for `tla/JournalLifecycle.tla` (W12 item 81, row 301): from every
 * reachable model state, every step of the model is run as the public
 * `Journal.*` operation it stands for, and ends in the state and with the
 * answer the model gives. There is no list of differences: the journal does
 * what the model does.
 *
 * Keep the guards for restart and tampering even when the stored log looks
 * the same. Share a replay only after comparing every concrete source's
 * enabled actions, answers and projected successors.
 *
 * Implementation mutants live in tla-conformance.mutations.ts and projection
 * mutants in tla-conformance-journal.mutations.ts.
 */
import { Effect, Exit, Option, Result, Schema } from 'effect'
import { parseConfig } from 'tla'
import { describe, expect, it } from 'vitest'
import * as Journal from '../src/journal.js'
import { segmentHash } from '../src/journalHead.js'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Rec from '../src/ops/rec.js'
import * as Transition from '../src/transition.js'
import { readTla, stateGraph, type TlaState } from './tla/stateGraph.js'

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

type Observation =
  | 'yes'
  | 'refused'
  | 'failed verification'
  | (
      | Journal.JournalFoldError
      | Journal.JournalContinuityError
      | Journal.JournalConflictError
    )['_tag']

interface Ran {
  readonly world: World
  readonly said: Observation
}

/** `operation` run by a server that reads `read` and commits to `world`'s store. */
const run = <A, E>(
  world: World,
  read: Journal.StreamSnapshot,
  operation: Effect.Effect<A, E, Journal.JournalStore>,
  says: (value: A) => Observation = () => 'yes',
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
      const error = exit.failure
      if (
        error instanceof Journal.JournalFoldError ||
        error instanceof Journal.JournalContinuityError ||
        error instanceof Journal.JournalConflictError
      )
        return { world: { ...world, stored }, said: error._tag }
      return yield* Effect.fail(error)
    }
    return { world: { ...world, stored }, said: says(exit.success) }
  })

const append = (tag: 'Inc' | 'Never') => Journal.append(stream, Counter, { _tag: tag, input: {} })
const admitted = ({ result }: { readonly result: Result.Result<unknown, unknown> }): Observation =>
  Result.isSuccess(result) ? 'yes' : 'refused'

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

const actions = {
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
      report => (Journal.passed(report) ? 'yes' : 'failed verification'),
    ),
} satisfies Record<string, (world: World) => Effect.Effect<Ran, unknown>>

type Action = keyof typeof actions
const isAction = (name: string): name is Action => Object.hasOwn(actions, name)

const constants = parseConfig(readTla('JournalLifecycle.cfg')).constants
const bound = (name: 'MaxRev' | 'MaxSegs') => {
  const value = constants.find(entry => entry.name === name)?.value
  if (value?.kind !== 'Number') throw new Error(`Missing numeric bound ${name}`)
  return Number(value.value)
}
const maxRev = bound('MaxRev')
const maxSegs = bound('MaxSegs')

/** Enumerate the bounded calls independently of the edges TLC reported.
 * An invalid head refuses even at a bound because refusal grows no log. */
const candidates = ({ rev, segs, held }: Seen, state: TlaState) => {
  const invalid = segs.at(-1)?.start === INVALID
  const canHold = held === 'none' && state['tampered'] === false
  const room = segs.length < maxSegs
  const enabled: Record<Action, boolean> = {
    AppendAdmitted: invalid || rev < maxRev,
    AppendRefused: true,
    Checkpoint: invalid || room,
    Migrate: invalid || (room && rev < maxRev),
    Compact: true,
    CompactAccepting: true,
    CompactAcceptingLater: segs.slice(1).filter(seg => seg.kind === 'Migration').length >= 2,
    Restart: Number(state['remembered']) >= 0,
    Hold: canHold,
    AppendHeld: held === 'moved' || (held === 'current' && rev < maxRev),
    TamperFirstWrong: canHold,
    TamperFirstInvalid: canHold,
    TamperSecondWrong: canHold && segs.length >= 2,
    TamperSecondInvalid: canHold && segs.length >= 2,
    Verify: true,
  }
  return new Set(Object.entries(enabled).flatMap(([name, allowed]) => (allowed ? [name] : [])))
}

/** The public observation for each bounded model answer. AppendRefused
 * reads the head before it can ask the machine to refuse the command. */
const yes = { yes: 'yes' } as const
const readsHead = { ...yes, no: 'JournalFoldError' } as const
const compacts = { ...yes, no: 'JournalContinuityError' } as const
const observations: Record<Action, Partial<Record<'yes' | 'no' | 'invalidHead', Observation>>> = {
  AppendAdmitted: readsHead,
  AppendRefused: { no: 'refused', invalidHead: 'JournalFoldError' },
  Checkpoint: readsHead,
  Migrate: readsHead,
  Compact: compacts,
  CompactAccepting: compacts,
  CompactAcceptingLater: yes,
  Restart: yes,
  Hold: yes,
  AppendHeld: { ...yes, no: 'JournalConflictError' },
  TamperFirstWrong: yes,
  TamperFirstInvalid: yes,
  TamperSecondWrong: yes,
  TamperSecondInvalid: yes,
  Verify: { ...yes, no: 'failed verification' },
}

interface Edge {
  readonly to: string
  readonly seen: Seen
  readonly said: Observation
}

interface Source {
  readonly key: string
  readonly seen: Seen
  readonly expected: ReadonlySet<string>
  readonly enabled: Map<Action, Edge>
}

// TLC supplies fresh records for every edge. Its function objects also carry
// internal caches, so compare just their model fields.
const concreteKey = (state: TlaState): string =>
  JSON.stringify({ ...state, segs: segments(state).map(seg => Object.fromEntries(seg)) })

describe('W12 item 81 Bridge A: JournalLifecycle.tla against the public Journal operations', () => {
  it('ends every step from every reachable state where the model does, with its answer', async () => {
    const graph = await stateGraph('JournalLifecycle')
    expect(graph.initial).toHaveLength(1)
    const sources = new Map<string, Source>()
    const sourceOf = (state: TlaState) => {
      const id = concreteKey(state)
      let source = sources.get(id)
      if (!source) {
        const seen = seenInModel(state)
        const key = JSON.stringify([seen, Number(state['remembered']) >= 0, state['tampered']])
        source = { key, seen, expected: candidates(seen, state), enabled: new Map<Action, Edge>() }
        sources.set(id, source)
      }
      return source
    }
    const initial = sourceOf(graph.initial[0]!)
    for (const { from, action, to } of graph.steps) {
      if (!isAction(action)) throw new Error(`Unbound action ${action}`)
      const answer = to['said']
      if (answer !== 'yes' && answer !== 'no') throw new Error(`Unknown answer for ${action}`)
      const source = sourceOf(from)
      const target = sourceOf(to)
      const invalid =
        action === 'AppendRefused' && answer === 'no' && source.seen.segs.at(-1)?.start === INVALID
      const said = observations[action][invalid ? 'invalidHead' : answer]
      if (!said) throw new Error(`Unexpected ${answer} for ${action} from ${source.key}`)
      if (source.enabled.has(action))
        throw new Error(`Multiple outcomes for deterministic ${action}`)
      source.enabled.set(action, { to: target.key, seen: target.seen, said })
    }
    const edges = new Map<string, Map<Action, Edge>>()
    for (const { key, enabled, expected } of sources.values()) {
      expect(new Set(enabled.keys()), `Incomplete actions at ${key}`).toEqual(expected)
      const known = edges.get(key)
      if (known) expect(enabled, `Merged states disagree at ${key}`).toEqual(known)
      else edges.set(key, enabled)
    }

    const opened = await Effect.runPromise(
      Journal.open(
        stream,
        Counter,
        { count: 0 },
        { policy: Journal.makeRetention({ keepRefused: false, maxEntries: Option.some(0) }) },
      ).pipe(Effect.provide(Journal.memoryStore)),
    )
    const start: World = { stored: opened, held: Option.none() }
    expect(await Effect.runPromise(seenInJournal(start))).toEqual(initial.seen)

    const covered = new Set<string>()
    const worlds = new Map([[initial.key, start]])
    for (const [key, world] of worlds) {
      for (const [action, { to, seen, said }] of edges.get(key)!) {
        const exit = await Effect.runPromiseExit(
          Effect.gen(function* () {
            const ran = yield* actions[action](world)
            return { ran, seen: yield* seenInJournal(ran.world) }
          }),
        )
        if (Exit.isFailure(exit)) throw new Error(`${action} from ${key}: ${String(exit.cause)}`)
        const { ran, seen: actual } = exit.value
        expect({ said: ran.said, ...actual }, `${action} from ${key}`).toEqual({ said, ...seen })
        covered.add(`${action} ${ran.said}`)
        if (!worlds.has(to)) worlds.set(to, ran.world)
      }
    }
    expect(worlds.size, 'every model state was reached').toBe(edges.size)
    expect(covered).toEqual(
      new Set(
        Object.entries(observations).flatMap(([action, answers]) =>
          Object.values(answers).map(answer => `${action} ${answer}`),
        ),
      ),
    )
  }, 120_000)
})
