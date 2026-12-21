/**
 * Bridge A — Bounded Bidirectional Conformance Law binding TLA+ protocol
 * models (`packages/metakit/test/tla/`) to real MetaKit TypeScript execution
 * (Row 299 / W12 item 81, Pillar 3 Bridge A).
 *
 * Extracts the complete reachable `stateGraph` from `tla-ts`'s programmatic
 * `check()` API and asserts exact bidirectional outcome equality against live
 * MetaKit execution across every reachable state and action, requiring nonzero
 * coverage of every declared outcome class.
 *
 * Run TS implementation mutants: `pnpm mutate packages/metakit/test/tla-conformance.mutations.ts`
 */
import { Effect, Option, Result, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { check, parseConfig, type Value } from 'tla'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Machine from '../src/machine.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import { readTla, stateGraph, type TlaState } from './tla/stateGraph.js'

type StepOutcomeClass =
  | 'Input'
  | 'Supplied'
  | 'State'
  | 'Guard'
  | 'Evaluation'
  | 'Unwritable'
  | 'Invalid'
  | 'Commit'

const ALL_STEP_OUTCOMES: ReadonlyArray<StepOutcomeClass> = [
  'Input',
  'Supplied',
  'State',
  'Guard',
  'Evaluation',
  'Unwritable',
  'Invalid',
  'Commit',
]

describe('W12 item 81 Bridge A: bidirectional TLA+ model conformance against live MetaKit', () => {
  it('StepStages.tla matches Transition.step across all 128 reachable stage combinations with full outcome coverage', async () => {
    const Inner = Schema.Struct({ x: Schema.Int })
    const State = Schema.Struct({
      ok: Schema.Boolean,
      parent: Schema.NullOr(Inner),
      post: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    })
    const Input = Schema.Struct({
      guardOk: Schema.Boolean,
      divBy: Schema.Int,
      postVal: Schema.Int,
    })
    const Supplied = {
      token: Schema.Literals(['valid']),
    } as const

    const stepTransition = Transition.make({
      state: State,
      input: Input,
      supplied: Supplied,
      when: ({ input }) => Eq.is(input.guardOk, true),
      apply: ({ state, input }) => [
        // Write 1: writes nested `parent.x` using a value that refuses with Evaluation when divBy === 0,
        // and Unwritable when `parent` is null.
        Transition.set(state.parent.x, Num.rem(10, input.divBy)),
        // Write 2: writes `post` which fails Invalid when postVal < 0.
        Transition.set(state.post, input.postVal),
      ],
    })

    const transitions: Array<{
      readonly inputOk: boolean
      readonly suppliedOk: boolean
      readonly stateOk: boolean
      readonly guardOk: boolean
      readonly parentPresent: boolean
      readonly writeEvalOk: boolean
      readonly postOk: boolean
      readonly tlaOutcome: StepOutcomeClass
    }> = []

    const result = await check({
      source: readTla('StepStages.tla'),
      config: parseConfig(readTla('StepStages.cfg')),
      seed: 1n,
      workers: 1,
      stateGraph: {
        addInitialState: () => {},
        addStep: (_from, to) => {
          const rec: Record<string, Value> = to.getRecord()
          const outcome = rec['concreteOutcome']
          if (typeof outcome !== 'string' || outcome === 'pending') return
          transitions.push({
            inputOk: rec['inputOk'] === true,
            suppliedOk: rec['suppliedOk'] === true,
            stateOk: rec['stateOk'] === true,
            guardOk: rec['guardOk'] === true,
            parentPresent: rec['parentPresent'] === true,
            writeEvalOk: rec['writeEvalOk'] === true,
            postOk: rec['postOk'] === true,
            tlaOutcome: outcome as StepOutcomeClass,
          })
        },
      },
      readFile: () => undefined,
      writeFile: () => {},
      makeDirectory: () => {},
    })

    expect(result.status).toBe('success')
    expect(transitions.length).toBe(128)

    const coveredOutcomes = new Set<StepOutcomeClass>()
    for (const row of transitions) {
      const state = row.stateOk
        ? {
            ok: true,
            parent: row.parentPresent ? { x: 1 } : null,
            post: 0,
          }
        : ({
            ok: 'not-a-boolean',
            parent: row.parentPresent ? { x: 1 } : null,
            post: 0,
          } as unknown as typeof State.Type)

      const input = row.inputOk
        ? {
            guardOk: row.guardOk,
            divBy: row.writeEvalOk ? 2 : 0,
            postVal: row.postOk ? 1 : -1,
          }
        : ({ guardOk: 'bad' } as unknown as typeof Input.Type)

      const supplied = row.suppliedOk
        ? ({ token: 'valid' } as const)
        : ({ token: 'wrong' } as unknown as { readonly token: 'valid' })

      const stepped = Transition.step(stepTransition, state, input, supplied)
      const actualOutcome: StepOutcomeClass = Result.isSuccess(stepped)
        ? 'Commit'
        : (stepped.failure.why._tag as StepOutcomeClass)

      expect(actualOutcome, JSON.stringify(row)).toBe(row.tlaOutcome)
      coveredOutcomes.add(actualOutcome)
    }

    // Bridge A non-vacuity requirement: every declared outcome class must occur >= 1 time.
    expect([...coveredOutcomes].sort()).toEqual([...ALL_STEP_OUTCOMES].sort())
  })
})

// ---------------------------------------------------------------------------
// EvidenceCache.tla. Each proof entry point that keeps evidence is a subject;
// the model's states and actions are the same for all of them.

/** The model actions a caller can take through the public API. */
const boundActions = [
  'BuildRequest',
  'CallerMutatesOptions',
  'RunPending',
  'QueryUnrestricted',
] as const
type BoundAction = (typeof boundActions)[number]

/**
 * The model's actions no public call makes: nothing bumps a prover's or an
 * evaluator's version, and a kept `True` is served without proving again, so
 * no live refutation of its key can arrive.
 */
const unboundActions = ['VersionBump', 'LiveRefutation']

type Fact = NonNullable<Prove.ProveOptions['facts']>[number]
type FactsName = 'none' | 'xGe0'

interface CacheState {
  readonly config: FactsName
  /** The facts a built request holds: what its key says and what it proves with. */
  readonly pending: { readonly subject: FactsName; readonly exec: FactsName } | null
  readonly kept: Readonly<Record<FactsName, boolean>>
}

interface Answer {
  readonly proved: boolean
  /** Whether a kept proof was read, not made. */
  readonly reused: boolean
}

interface Request {
  facts: Array<Fact>
  readonly timeoutMs: number
}

type Run = Effect.Effect<boolean, Prove.SolverUnavailableError>

interface Subject {
  readonly name: string
  readonly fact: Fact
  /** Builds the deferred proof of `request`; it answers whether it was proved. */
  readonly build: (request: Request) => Run
}

const fnSubject = (): Subject => {
  const fn = Fn.params({ x: Schema.Int })
    .returns(Schema.Int)
    .ensures(({ result }) => Ord.gte(result, 0))
    .body(({ x }) => x)
  return {
    name: 'Prove.fn',
    fact: Prove.assume(Ord.gte(Path.from(fn.paramsSchema).x, 0), 'declared', 'x >= 0'),
    build: request => Effect.map(Prove.fn(fn, request), Verdict.isTrue),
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
      Effect.map(Prove.machine(machine, request), report => report.entries[0]!.status === 'proved'),
  }
}

/** An evidence store a test can see the reads of. */
const watchedStore = () => {
  const kept = new Map<string, string>()
  let reused = false
  const store = KeyValueStore.makeStringOnly({
    get: key =>
      Effect.sync(() => {
        const value = kept.get(key)
        if (value !== undefined) reused = true
        return value
      }),
    set: (key, value) => Effect.sync(() => void kept.set(key, value)),
    remove: key => Effect.sync(() => void kept.delete(key)),
    clear: Effect.sync(() => kept.clear()),
    size: Effect.sync(() => kept.size),
    keys: Effect.sync(() => [...kept.keys()]),
  })
  const run = (proof: Run): Effect.Effect<Answer, Prove.SolverUnavailableError> =>
    Effect.suspend(() => {
      reused = false
      return Effect.map(proof, proved => ({ proved, reused })).pipe(
        Effect.provideService(Artifact.EvidenceStore, store),
      )
    })
  return run
}

/** One run of a subject against a store of its own. */
const cacheWorld = (subject: Subject) => {
  const run = watchedStore()
  const factsOf = (name: FactsName) => (name === 'xGe0' ? [subject.fact] : [])
  const request: Request = { facts: factsOf('none'), timeoutMs: 5_000 }
  let config: FactsName = 'none'
  let pending = Option.none<Run>()

  const perform: Readonly<Record<BoundAction, Effect.Effect<Option.Option<Answer>, unknown>>> = {
    BuildRequest: Effect.sync(() => {
      pending = Option.some(subject.build(request))
      return Option.none()
    }),
    CallerMutatesOptions: Effect.sync(() => {
      config = config === 'none' ? 'xGe0' : 'none'
      // Both ways a caller can reach a request it has handed over: the array, then the property.
      request.facts.length = 0
      request.facts.push(...factsOf(config))
      request.facts = factsOf(config)
      return Option.none()
    }),
    RunPending: Effect.suspend(() => {
      const built = Option.getOrThrow(pending)
      pending = Option.none()
      return Effect.map(run(built), Option.some)
    }),
    QueryUnrestricted: Effect.map(run(subject.build({ facts: [], timeoutMs: 5_000 })), Option.some),
  }

  /** What is kept under each key, read by asking for it. The unproved key is asked first: its miss keeps nothing. */
  const kept = Effect.gen(function* () {
    const none = yield* run(subject.build({ facts: [], timeoutMs: 5_000 }))
    const xGe0 = yield* run(subject.build({ facts: factsOf('xGe0'), timeoutMs: 5_000 }))
    return { none: none.reused, xGe0: xGe0.reused }
  })

  return { perform, kept }
}

const factsNamed = (value: unknown): FactsName => {
  if (value === 'none' || value === 'xGe0') return value
  throw new Error(`unmapped facts ${String(value)}`)
}

const cacheStateOf = (state: TlaState): CacheState => ({
  config: factsNamed(state['configFacts']),
  pending:
    state['pendingBuilt'] === true
      ? {
          subject: factsNamed(state['pendingSubjectKey']),
          exec: factsNamed(state['pendingExecFacts']),
        }
      : null,
  kept: { none: state['cacheNone'] === 'true', xGe0: state['cacheXGe0'] === 'true' },
})

const isBound = (action: string): action is BoundAction =>
  boundActions.some(bound => bound === action)

describe('W12 item 81 Bridge A: EvidenceCache.tla against the provers that keep evidence', () => {
  it.each([fnSubject(), machineSubject()])(
    '$name answers and keeps as the model does from every reachable state',
    async subject => {
      expect(readTla('EvidenceCache.cfg')).toContain('NoUnsoundProof')
      const graph = await stateGraph('EvidenceCache')
      expect([...new Set(graph.steps.map(step => step.action))].sort()).toEqual(
        // `QueryUnrestricted` is never enabled in a model that keeps its invariants.
        ['BuildRequest', 'CallerMutatesOptions', 'RunPending', ...unboundActions].sort(),
      )

      const successors = new Map<string, Map<BoundAction, CacheState>>()
      for (const { from, action, to } of graph.steps) {
        expect([to['servedUnsound'], to['servedStale']]).toEqual([false, false])
        if (!isBound(action)) continue
        const at = JSON.stringify(cacheStateOf(from))
        const found = successors.get(at) ?? new Map<BoundAction, CacheState>()
        const next = cacheStateOf(to)
        const earlier = found.get(action)
        if (earlier !== undefined) expect(next, `${action} from ${at} is one step`).toEqual(earlier)
        successors.set(at, found.set(action, next))
      }

      const initial = JSON.stringify(cacheStateOf(graph.initial[0]!))
      const paths = new Map<string, ReadonlyArray<BoundAction>>([[initial, []]])
      const states = new Map<string, CacheState>([[initial, cacheStateOf(graph.initial[0]!)]])
      for (const [key] of states) {
        for (const [action, next] of successors.get(key) ?? []) {
          const to = JSON.stringify(next)
          if (states.has(to)) continue
          states.set(to, next)
          paths.set(to, [...paths.get(key)!, action])
        }
      }
      // Two facts in the options, no request or one of two, and the XGe0 proof kept or not.
      expect(states.size).toBe(12)

      const covered = new Set<string>()
      for (const [key, pre] of states) {
        const enabled = successors.get(key) ?? new Map<BoundAction, CacheState>()
        for (const action of boundActions) {
          const next = enabled.get(action)
          // The harness can take no step the model disables, except to ask a query.
          if (next === undefined && action !== 'QueryUnrestricted') continue
          const [answer, kept] = await Effect.runPromise(
            Effect.gen(function* () {
              const world = cacheWorld(subject)
              for (const step of paths.get(key)!) yield* world.perform[step]
              const answer = yield* world.perform[action]
              return [answer, yield* world.kept] as const
            }),
          )
          const expected: Option.Option<Answer> =
            action === 'QueryUnrestricted'
              ? Option.some({ proved: false, reused: false })
              : action === 'RunPending'
                ? Option.some({
                    proved: next!.kept[pre.pending!.subject],
                    reused: pre.kept[pre.pending!.subject],
                  })
                : Option.none()
          expect(answer, `${action} from ${key}`).toEqual(expected)
          expect(kept, `kept after ${action} from ${key}`).toEqual((next ?? pre).kept)
          covered.add(
            `${action}:${Option.match(answer, {
              onNone: () => 'no answer',
              onSome: a => `${a.proved ? 'proved' : 'unproved'} ${a.reused ? 'reused' : 'fresh'}`,
            })}`,
          )
        }
      }
      expect([...covered].sort()).toEqual(
        [
          'BuildRequest:no answer',
          'CallerMutatesOptions:no answer',
          'QueryUnrestricted:unproved fresh',
          'RunPending:proved fresh',
          'RunPending:proved reused',
          'RunPending:unproved fresh',
        ].sort(),
      )
    },
    120_000,
  )
})
