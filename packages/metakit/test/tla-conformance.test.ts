/** EvidenceCache.tla exercises both public proof entry points with a versioned solver.
 * LiveRefutation models withdrawal by the environment. It does not test witness replay. */
import { Effect, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Machine from '../src/machine.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import { readTla, stateGraph, type TlaState } from './tla/stateGraph.js'

type Fact = NonNullable<Prove.ProveOptions['facts']>[number]
type FactsName = 'none' | 'xGe0'

interface CacheState {
  readonly config: FactsName
  readonly version: number
  readonly pending: Option.Option<{ readonly facts: FactsName; readonly version: number }>
  readonly cached: 'empty' | 'true' | 'refuted'
  readonly cachedVersion: number
}

type Answer = 'NoAnswer' | 'ProvedFresh' | 'ProvedReused' | 'RefutedFresh'
interface Request {
  facts: Array<Fact>
  readonly timeoutMs: number
}

interface Subject {
  readonly name: string
  readonly fact: Fact
  readonly build: (
    request: Request,
  ) => Effect.Effect<
    { readonly proved: boolean; readonly reused: Option.Option<boolean> },
    Prove.SolverUnavailableError
  >
}

const fnSubject = (): Subject => {
  const fn = Fn.params({ x: Schema.Int })
    .returns(Schema.Int)
    .ensures(({ result }) => Ord.gte(result, 0))
    .body(({ x }) => x)
  return {
    name: 'Prove.fn',
    fact: Prove.assume(Ord.gte(Path.from(fn.paramsSchema).x, 0), 'declared', 'x >= 0'),
    build: request =>
      Effect.map(Prove.fn(fn, request), verdict => {
        expect(Verdict.isUnknown(verdict)).toBe(false)
        return { proved: Verdict.isTrue(verdict), reused: Option.none<boolean>() }
      }),
  }
}

const machineSubject = (): Subject => {
  const State = Schema.Struct({ x: Schema.Int })
  const machine = Machine.make({
    state: State,
    transitions: {
      Keep: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.x, state.x)],
        ensures: ({ next }) => Ord.gte(next.x, 0),
      }),
    },
  })
  return {
    name: 'Prove.machine',
    fact: Prove.assume(
      Ord.gte(Path.from(Schema.Struct({ state: State })).state.x, 0),
      'declared',
      'x >= 0',
    ),
    build: request =>
      Effect.map(Prove.machine(machine, request), report => {
        expect(report.entries).toHaveLength(1)
        const entry = report.entries[0]!
        expect(entry.status).not.toBe('undecided')
        return { proved: entry.status === 'proved', reused: Option.some(entry.reused) }
      }),
  }
}

const actions = [
  'BuildRequest',
  'CallerMutatesOptions',
  'VersionBump',
  'RunPending',
  'LiveRefutation',
  'QueryUnrestricted',
] as const

type Action = (typeof actions)[number]

/**
 * Each walk seeds its own store through public proofs. The model remembers only
 * the last proof. Earlier versions can stay in the store under different keys.
 */
const cacheWorld = (subject: Subject, backend: Prove.SolverBackend) => {
  const kept = new Map<string, string>()
  let config: FactsName = 'none'
  let version = 1
  let cached: CacheState['cached'] = 'empty'
  let cachedVersion = 0
  const request: Request = { facts: [], timeoutMs: 5_000 }
  const reads: Array<string> = []
  let hits = 0
  const writes: Array<string> = []
  let solves = 0
  const store = KeyValueStore.makeStringOnly({
    get: key =>
      Effect.sync(() => {
        reads.push(key)
        const value = kept.get(key)
        if (value !== undefined) hits++
        return value
      }),
    set: (key, value) =>
      Effect.sync(() => {
        writes.push(key)
        kept.set(key, value)
      }),
    remove: key => Effect.sync(() => void kept.delete(key)),
    clear: Effect.sync(() => kept.clear()),
    size: Effect.sync(() => kept.size),
    keys: Effect.sync(() => [...kept.keys()]),
  })

  // Bind the versioned service to this request. The real prover asks for it
  // when run. Changing this service exercises a solver version, not a new evaluator.
  const build = (given: Request, at: number) =>
    subject.build(given).pipe(
      Effect.provideService(Artifact.EvidenceStore, store),
      Effect.provideService(Prove.Solver, {
        ...backend,
        version: Effect.succeed(String(at)),
        solve: problem =>
          Effect.suspend(() => {
            solves++
            return backend.solve(problem)
          }),
      }),
    )

  const run = (proof: ReturnType<typeof build>, at: number) =>
    Effect.gen(function* () {
      const before = new Map(kept)
      reads.length = writes.length = hits = solves = 0
      const { proved, reused } = yield* proof
      expect(reads).toHaveLength(1)
      expect(writes).toEqual(proved && hits === 0 ? reads : [])
      expect(kept.size).toBe(before.size + writes.length)
      for (const [key, value] of before) expect(kept.get(key)).toBe(value)
      if (Option.isSome(reused)) expect(reused.value).toBe(hits === 1)
      if (hits === 1) {
        expect({ proved, solves }).toEqual({ proved: true, solves: 0 })
        return 'ProvedReused' as const
      }
      expect(solves).toBeGreaterThan(0)
      if (!proved) return 'RefutedFresh' as const
      cached = 'true'
      cachedVersion = at
      return 'ProvedFresh' as const
    })

  let pending = Option.none<{
    readonly facts: FactsName
    readonly version: number
    readonly proof: ReturnType<typeof build>
  }>()
  const perform: Record<Action, Effect.Effect<Answer, Prove.SolverUnavailableError>> = {
    BuildRequest: Effect.sync(() => {
      pending = Option.some({ facts: config, version, proof: build(request, version) })
      return 'NoAnswer'
    }),
    CallerMutatesOptions: Effect.sync(() => {
      config = config === 'none' ? 'xGe0' : 'none'
      const facts = config === 'none' ? [] : [subject.fact]
      request.facts.length = 0
      request.facts.push(...facts)
      request.facts = facts
      return 'NoAnswer'
    }),
    VersionBump: Effect.sync(() => {
      version++
      return 'NoAnswer'
    }),
    RunPending: Effect.suspend(() => {
      const built = Option.getOrThrow(pending)
      pending = Option.none()
      return run(built.proof, built.version)
    }),
    // A live refutation is a model environment action. No public operation
    // replays a witness on a hit. Exercise only subsequent use of the store
    // after the environment has withdrawn the proof.
    LiveRefutation: Effect.sync(() => {
      kept.clear()
      cached = 'refuted'
      cachedVersion = version
      return 'NoAnswer'
    }),
    QueryUnrestricted: Effect.suspend(() =>
      run(build({ facts: [], timeoutMs: 5_000 }, version), version),
    ),
  }

  const seen = (): CacheState => ({
    config,
    version,
    pending: Option.map(pending, ({ facts, version }) => ({ facts, version })),
    cached,
    cachedVersion,
  })
  return { perform, seen }
}

const factsNamed = (value: unknown): FactsName => {
  if (value === 'none' || value === 'xGe0') return value
  throw new Error(`unmapped facts ${String(value)}`)
}

const cacheStateOf = (state: TlaState): CacheState => {
  const cached = state['cacheXGe0']
  if (cached !== 'empty' && cached !== 'true' && cached !== 'refuted')
    throw new Error('unmapped cached proof')
  expect(state['cacheNone']).toBe('empty')
  expect(Number(state['cacheNoneVer'])).toBe(0)
  expect([state['servedUnsound'], state['servedStale']]).toEqual([false, false])
  expect(state['pendingSubjectKey']).toBe(state['pendingExecFacts'])
  expect(typeof state['pendingBuilt']).toBe('boolean')
  return {
    config: factsNamed(state['configFacts']),
    version: Number(state['evalVersion']),
    pending:
      state['pendingBuilt'] === true
        ? Option.some({
            facts: factsNamed(state['pendingSubjectKey']),
            version: Number(state['pendingVersion']),
          })
        : Option.none(),
    cached,
    cachedVersion: Number(state['cacheXGe0Ver']),
  }
}

const enabled = (pre: CacheState): ReadonlyArray<Action> => [
  'CallerMutatesOptions',
  'QueryUnrestricted',
  Option.isSome(pre.pending) ? 'RunPending' : 'BuildRequest',
  ...(pre.version < 2 ? ['VersionBump' as const] : []),
  ...(pre.cached === 'true' ? ['LiveRefutation' as const] : []),
]

describe('W12 item 81 Bridge A: EvidenceCache.tla against the provers that keep evidence', () => {
  it.each([fnSubject(), machineSubject()])(
    '$name answers and keeps as the model does from every reachable state',
    async subject => {
      expect(readTla('EvidenceCache.cfg')).toContain('NoUnsoundProof')
      const graph = await stateGraph('EvidenceCache')
      expect(graph.initial).toHaveLength(1)
      expect(graph.initial[0]!['answer']).toBe('NoAnswer')
      // The model's numbers are all in 0..2. Keep the prior answer and the
      // inactive pending fields until each concrete state's actions are checked.
      const id = (state: TlaState) =>
        JSON.stringify(state, (_, value: unknown) =>
          typeof value === 'bigint' ? Number(value) : value,
        )
      const outgoing = new Map<string, Set<string>>()
      const concrete = new Map([[id(graph.initial[0]!), graph.initial[0]!]])
      for (const { from, to, action } of graph.steps) {
        concrete.set(id(from), from)
        concrete.set(id(to), to)
        const source = id(from)
        const names = outgoing.get(source) ?? new Set<string>()
        names.add(action)
        outgoing.set(source, names)
      }
      for (const [source, state] of concrete) {
        expect(outgoing.get(source), source).toEqual(new Set(enabled(cacheStateOf(state))))
      }
      const successors = new Map<string, Map<Action, { next: CacheState; answer: string }>>()
      for (const step of graph.steps) {
        const action = actions.find(name => name === step.action)
        if (action === undefined) throw new Error(`unmapped cache action ${step.action}`)
        const from = cacheStateOf(step.from)
        const key = JSON.stringify(from)
        const answer = step.to['answer']
        if (typeof answer !== 'string') throw new Error('missing model answer')
        const edge = { next: cacheStateOf(step.to), answer }
        const found = successors.get(key) ?? new Map<Action, typeof edge>()
        const earlier = found.get(action)
        if (earlier !== undefined) expect(edge, `${action} from ${key}`).toEqual(earlier)
        successors.set(key, found.set(action, edge))
      }
      const backend = await Effect.runPromise(Prove.Solver)
      const initial = cacheStateOf(graph.initial[0]!)
      const paths = new Map<string, { pre: CacheState; path: ReadonlyArray<Action> }>([
        [JSON.stringify(initial), { pre: initial, path: [] }],
      ])
      const covered = new Set<string>()
      for (const [key, { pre, path }] of paths) {
        const edges = successors.get(key)
        if (edges === undefined) throw new Error(`no actions from ${key}`)
        for (const [action, { next, answer }] of edges) {
          const world = cacheWorld(subject, backend)
          const actual = await Effect.runPromise(
            Effect.gen(function* () {
              for (const prior of path) yield* world.perform[prior]
              expect(world.seen()).toEqual(pre)
              return yield* world.perform[action]
            }),
          )
          expect({ answer: actual, next: world.seen() }, `${action} from ${key}`).toEqual({
            answer,
            next,
          })
          covered.add(`${action}:${actual}`)
          if (
            action === 'RunPending' &&
            pre.cached === 'true' &&
            Option.isSome(pre.pending) &&
            pre.pending.value.facts === 'xGe0' &&
            pre.pending.value.version !== pre.cachedVersion
          ) {
            covered.add(`StaleVersion:${actual}`)
          }
          const target = JSON.stringify(next)
          if (!paths.has(target)) paths.set(target, { pre: next, path: [...path, action] })
        }
      }
      expect(new Set(paths.keys())).toEqual(new Set(successors.keys()))
      expect(paths.size).toBe(64)
      expect([...covered].sort()).toEqual(
        [
          'BuildRequest:NoAnswer',
          'CallerMutatesOptions:NoAnswer',
          'VersionBump:NoAnswer',
          'LiveRefutation:NoAnswer',
          'QueryUnrestricted:RefutedFresh',
          'RunPending:ProvedFresh',
          'RunPending:ProvedReused',
          'RunPending:RefutedFresh',
          'StaleVersion:ProvedFresh',
        ].sort(),
      )
    },
    120_000,
  )
})
