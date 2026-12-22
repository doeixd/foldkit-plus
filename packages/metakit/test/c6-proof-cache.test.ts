/**
 * W4 step C6, first consumer: proofs kept in an `EvidenceStore` under their
 * evidence key, so a run proves only what changed and what that affects.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Layer, Option, Schema } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { afterAll, describe, expect, it } from 'vitest'
import { Opt, Num, Ord, Verdict } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Prove from '../src/prove.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})

const taxOf = (rate: number) => {
  const definition = Fn.params({ x: Schema.Int })
    .returns(Schema.Int)
    .body(({ x }) => Num.mul(x, rate))
  return Operation.derived({ id: 'test.tax', version: 1, definition, args: p => [p.x] })
}

// Each arm has an `ensures`, so Tier 3 leaves it to the solver.
const counterOf = (options: { readonly rate?: number; readonly floor?: number } = {}) => {
  const tax = taxOf(options.rate ?? 2)
  const Bump = Transition.make({
    state: Counter,
    input: NoInput,
    when: ({ state }) => Ord.lt(state.n, 9),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    ensures: ({ state, next }) =>
      Ord.gte(
        Opt.getOrElse(tax(next.n), 0),
        Num.add(Opt.getOrElse(tax(state.n), 0), options.floor ?? 0),
      ),
  })
  const Step = Transition.make({
    state: Counter,
    input: NoInput,
    when: ({ state }) => Ord.lt(state.n, 9),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    ensures: ({ state, next }) => Ord.gt(next.n, state.n),
  })
  const Reset = Transition.make({
    state: Counter,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.n, 0)],
    ensures: ({ next }) => Ord.gte(next.n, 0),
  })
  return Machine.make({ state: Counter, transitions: { Bump, Step, Reset } })
}

/** A solver that answers `answer` and counts the problems it is asked. */
const solverOf = (answer: () => Prove.SolverAnswer, version: string = '1') => {
  const asked = { count: 0 }
  const layer = Layer.succeed(Prove.Solver, {
    name: 'fixture',
    encoding: 'test-v1',
    version: Effect.succeed(version),
    solve: () =>
      Effect.sync(() => {
        asked.count++
        return answer()
      }),
  })
  return { asked, layer }
}

const unsat = () => Prove.SolverAnswer.Unsat()
const undecided = (detail: 'timeout' | 'nonlinear') => () =>
  Prove.SolverAnswer.Undecided({
    reason: `fixture: ${detail}`,
    obligation: { kind: detail === 'timeout' ? 'budget' : 'nonlinear', detail },
  })

const proved = (report: Prove.MachineProofReport) =>
  report.entries.filter(entry => entry.status === 'proved').map(entry => entry.tag)
const reused = (report: Prove.MachineProofReport) =>
  report.entries.filter(entry => entry.reused).map(entry => entry.tag)

describe('Prove.machine with an EvidenceStore', () => {
  it('proves every arm on each run without a store', async () => {
    const { asked, layer } = solverOf(unsat)
    const [first, second] = await Effect.runPromise(
      Effect.all([Prove.machine(counterOf()), Prove.machine(counterOf())]).pipe(
        Effect.provide(layer),
      ),
    )
    expect(proved(first)).toEqual(['Bump', 'Step', 'Reset'])
    expect(reused(second)).toEqual([])
    expect(asked.count).toBe(6)
  })

  it('reuses each kept proof on the next run, asking the solver nothing', async () => {
    const { asked, layer } = solverOf(unsat)
    const [cold, warm] = await Effect.runPromise(
      Effect.all([Prove.machine(counterOf()), Prove.machine(counterOf())]).pipe(
        Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(asked.count).toBe(3)
    expect(reused(cold)).toEqual([])
    expect(reused(warm)).toEqual(['Bump', 'Step', 'Reset'])
    expect(warm.ok).toBe(true)
    expect(warm.entries.map(entry => entry.verdict)).toEqual(cold.entries.map(e => e.verdict))
    expect(warm.format()).toContain('PROVED (solver) Bump [fixture, test-v1] [reused]')
  })

  it.each(['timeout', 'nonlinear'] as const)(
    'never keeps an Unknown (%s): the arm is asked again and stays undecided',
    async detail => {
      const { asked, layer } = solverOf(undecided(detail))
      const [cold, warm] = await Effect.runPromise(
        Effect.all([Prove.machine(counterOf()), Prove.machine(counterOf())]).pipe(
          Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
        ),
      )
      expect(asked.count).toBe(6)
      for (const report of [cold, warm]) {
        expect(report.entries.map(entry => entry.status)).toEqual([
          'undecided',
          'undecided',
          'undecided',
        ])
        expect(reused(report)).toEqual([])
      }
    },
  )

  it('proves again only the arms the manifest diff calls changed or affected', async () => {
    const before = counterOf()
    const cases = [
      ['a derived operation an arm calls', counterOf({ rate: 3 })],
      ['one arm ensures', counterOf({ floor: -1 })],
    ] as const
    for (const [, after] of cases) {
      const { layer } = solverOf(unsat)
      const [, second] = await Effect.runPromise(
        Effect.all([Prove.machine(before), Prove.machine(after)]).pipe(
          Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
        ),
      )
      const beforeRef = Kit.refs('App', { Counter: before }).Counter
      const afterRef = Kit.refs('App', { Counter: after }).Counter
      const diff = Tooling.semanticDiff(
        await Effect.runPromise(Tooling.manifest([Tooling.Definition.machine(beforeRef)])),
        await Effect.runPromise(Tooling.manifest([Tooling.Definition.machine(afterRef)])),
      )
      const prefix = `${beforeRef.address}.`
      const moved = [...diff.changed, ...diff.affected]
        .filter(name => name.startsWith(prefix))
        .map(name => name.slice(prefix.length))
      expect(moved).toEqual(['Bump'])
      expect(second.entries.filter(entry => !entry.reused).map(entry => entry.tag)).toEqual(moved)
    }
  })

  it('proves again under another solver version or timeout', async () => {
    for (const [solver, timeoutMs] of [
      ['2', 10_000],
      ['1', 5_000],
    ] as const) {
      const one = solverOf(unsat, '1')
      const other = solverOf(unsat, solver)
      const warm = await Effect.runPromise(
        Effect.gen(function* () {
          yield* Prove.machine(counterOf()).pipe(Effect.provide(one.layer))
          return yield* Prove.machine(counterOf(), { timeoutMs }).pipe(Effect.provide(other.layer))
        }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
      )
      expect(reused(warm)).toEqual([])
      expect(other.asked.count).toBe(3)
    }
  })

  it('keeps no proof for a solver that names no version', async () => {
    let asked = 0
    const layer = Layer.succeed(Prove.Solver, {
      name: 'fixture',
      encoding: 'test-v1',
      solve: () =>
        Effect.sync(() => {
          asked++
          return Prove.SolverAnswer.Unsat()
        }),
    })
    const [, warm] = await Effect.runPromise(
      Effect.all([Prove.machine(counterOf()), Prove.machine(counterOf())]).pipe(
        Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(reused(warm)).toEqual([])
    expect(asked).toBe(6)
  })
})

describe('Prove.fn with an EvidenceStore', () => {
  const clampOf = (cap: number) =>
    Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.lte(result, cap))
      .body(({ x }) => Num.min(x, 10))

  it('reuses a kept proof, and proves again when the contract changes', async () => {
    const { asked, layer } = solverOf(unsat)
    const [cold, warm, changed] = await Effect.runPromise(
      Effect.all([Prove.fn(clampOf(10)), Prove.fn(clampOf(10)), Prove.fn(clampOf(11))]).pipe(
        Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(Verdict.isTrue(cold)).toBe(true)
    expect(warm).toEqual(cold)
    expect(Verdict.isTrue(changed)).toBe(true)
    expect(asked.count).toBe(2)
  })

  // Under a fractional time and none at all too: JSON, which the key is written as, has no Infinity.
  it.each([
    ['Prove.fn', (timeoutMs: number) => Prove.fn(clampOf(10), { timeoutMs }), 1],
    ['Prove.machine', (timeoutMs: number) => Prove.machine(counterOf(), { timeoutMs }), 3],
  ])('%s gives a kept proof back under its own timeout alone', async (_name, prove, goals) => {
    const { asked, layer } = solverOf(unsat)
    const counts = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* Artifact.EvidenceStore
        const seen: Array<readonly [asked: number, kept: number]> = []
        for (const timeoutMs of [Infinity, 9_000.5, 10_000, Infinity, 9_000.5, 10_000]) {
          yield* prove(timeoutMs)
          seen.push([asked.count / goals, (yield* store.size) / goals])
        }
        return seen
      }).pipe(Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory))),
    )
    expect(counts).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [3, 3],
      [3, 3],
      [3, 3],
    ])
  })

  it('never reuses an Unknown', async () => {
    const { asked, layer } = solverOf(undecided('timeout'))
    const [cold, warm] = await Effect.runPromise(
      Effect.all([Prove.fn(clampOf(10)), Prove.fn(clampOf(10))]).pipe(
        Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory)),
      ),
    )
    expect(Verdict.isUnknown(cold)).toBe(true)
    expect(Verdict.isUnknown(warm)).toBe(true)
    expect(asked.count).toBe(2)
  })
})

describe('a store kept in files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'metakit-evidence-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  // A `KeyValueStore` over one file per key, built again for each run as a new process would.
  const files = Layer.sync(KeyValueStore.KeyValueStore, () =>
    KeyValueStore.makeStringOnly({
      get: key =>
        Effect.sync(() =>
          readdirSync(directory).includes(encodeURIComponent(key))
            ? readFileSync(join(directory, encodeURIComponent(key)), 'utf8')
            : undefined,
        ),
      set: (key, value) =>
        Effect.sync(() => writeFileSync(join(directory, encodeURIComponent(key)), value)),
      remove: () => Effect.void,
      clear: Effect.void,
      size: Effect.sync(() => readdirSync(directory).length),
      keys: Effect.sync(() => readdirSync(directory).map(decodeURIComponent)),
    }),
  )
  const run = (m: ReturnType<typeof counterOf>, layer: Layer.Layer<never>) =>
    Effect.runPromise(
      Prove.machine(m).pipe(
        Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layer.pipe(Layer.provide(files)))),
      ),
    )

  it('serves a proof kept by an earlier run', async () => {
    const cold = solverOf(unsat)
    const warm = solverOf(unsat)
    expect(reused(await run(counterOf(), cold.layer))).toEqual([])
    expect(readdirSync(directory)).toHaveLength(3)
    expect(reused(await run(counterOf(), warm.layer))).toEqual(['Bump', 'Step', 'Reset'])
    expect(warm.asked.count).toBe(0)
  })

  it('treats a kept value that does not decode as absent, and writes it again', async () => {
    for (const name of readdirSync(directory)) {
      writeFileSync(join(directory, name), '{"proved":"yes"}')
    }
    const again = solverOf(unsat)
    expect(reused(await run(counterOf(), again.layer))).toEqual([])
    expect(again.asked.count).toBe(3)
    const text = readFileSync(join(directory, readdirSync(directory)[0]!), 'utf8')
    expect(JSON.parse(text)).toMatchObject({
      value: { proved: { tier: 'solver', solver: { backend: 'fixture', encoding: 'test-v1' } } },
    })
  })
})
