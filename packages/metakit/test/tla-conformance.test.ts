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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Effect, Result, Schema } from 'effect'
import { check, parseConfig, type Value } from 'tla'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const tlaDir = join(import.meta.dirname, 'tla')

const readTla = (name: string): string => readFileSync(join(tlaDir, name), 'utf8')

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

  it('EvidenceCache.tla matches live Prove.fn + EvidenceStore across caller-mutation traces', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
      .body(({ x }) => x)
    const p = Path.from(fn.paramsSchema)
    const xGe0Fact = Prove.assume(Ord.gte(p.x, 0), 'declared', 'x >= 0')

    // Extract TLC's reachable EvidenceCache.tla graph and verify every RunPending
    // transition preserves NoPoisonedCache and NoUnsoundProof.
    const runTransitions: Array<{
      readonly subjectKey: string
      readonly execFacts: string
      readonly configFacts: string
      readonly cacheNoneAfter: string
      readonly cacheXGe0After: string
      readonly servedUnsound: boolean
    }> = []

    const result = await check({
      source: readTla('EvidenceCache.tla'),
      config: parseConfig(readTla('EvidenceCache.cfg')),
      seed: 1n,
      workers: 1,
      stateGraph: {
        addInitialState: () => {},
        addStep: (from, to, action) => {
          if (action?.name !== 'RunPending') return
          const before = from.getRecord()
          const after = to.getRecord()
          runTransitions.push({
            subjectKey: String(before['pendingSubjectKey']),
            execFacts: String(before['pendingExecFacts']),
            configFacts: String(before['configFacts']),
            cacheNoneAfter: String(after['cacheNone']),
            cacheXGe0After: String(after['cacheXGe0']),
            servedUnsound: after['servedUnsound'] === true,
          })
        },
      },
      readFile: () => undefined,
      writeFile: () => {},
      makeDirectory: () => {},
    })

    expect(result.status).toBe('success')
    expect(runTransitions.length).toBeGreaterThan(0)

    // Deduplicate TLC's reachable (initialFacts, postBuildMutatedFacts) pairs —
    // covering all 4 combinations: None->None, None->XGe0, XGe0->None, XGe0->XGe0.
    const scenarios = new Map<
      string,
      { readonly initial: 'None' | 'XGe0'; readonly mutatedTo: 'None' | 'XGe0' }
    >()
    for (const step of runTransitions) {
      expect(step.servedUnsound).toBe(false)
      expect(step.cacheNoneAfter).not.toBe('true')
      expect(step.subjectKey).toBe(step.execFacts)
      const initial = step.subjectKey === 'xGe0' ? 'XGe0' : 'None'
      const mutatedTo = step.configFacts === 'xGe0' ? 'XGe0' : 'None'
      scenarios.set(`${initial}->${mutatedTo}`, { initial, mutatedTo })
    }
    expect(scenarios.size).toBe(4)

    const coveredOutcomes = new Set<string>()
    for (const { initial, mutatedTo } of scenarios.values()) {
      const factsArray: Array<Prove.ProveFact<{ readonly x: number }>> =
        initial === 'XGe0' ? [xGe0Fact] : []
      const options = { facts: factsArray, timeoutMs: 5_000 }

      // BuildRequest: construct deferred Prove.fn effect.
      const deferred = Prove.fn(fn, options)

      // CallerMutatesOptions: mutate caller array & property before execution.
      if (mutatedTo === 'XGe0') {
        factsArray.length = 0
        factsArray.push(xGe0Fact)
      } else {
        factsArray.length = 0
      }
      options.facts = mutatedTo === 'XGe0' ? [xGe0Fact] : []

      // RunPending + QueryUnrestricted against one shared EvidenceStore.
      const [first, unrestricted, withFactAgain] = await Effect.runPromise(
        Effect.all([
          deferred,
          Prove.fn(fn, { timeoutMs: 5_000 }),
          Prove.fn(fn, { facts: [xGe0Fact], timeoutMs: 5_000 }),
        ]).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
      )

      // Exact bidirectional match with EvidenceCache.tla:
      // 1. Deferred run observes `initial` (NOT `mutatedTo`): True iff initial === 'XGe0'.
      expect(Verdict.isTrue(first), `${initial}->${mutatedTo} deferred`).toBe(initial === 'XGe0')
      // 2. NoPoisonedCache / NoUnsoundProof: unrestricted query is NEVER True.
      expect(Verdict.isTrue(unrestricted), `${initial}->${mutatedTo} unrestricted`).toBe(false)
      // 3. Genuine XGe0 query proves True.
      expect(Verdict.isTrue(withFactAgain), `${initial}->${mutatedTo} xGe0`).toBe(true)

      coveredOutcomes.add(`${initial}->${mutatedTo}:${Verdict.isTrue(first)}`)
    }

    expect(coveredOutcomes.size).toBe(4)
  })
})
