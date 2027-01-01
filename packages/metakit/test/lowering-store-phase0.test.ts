/**
 * Phase 0 prerequisites for W12 item 54 (`docs/design/metakit-lowering-store-DESIGN.md`):
 * 1. Arm visibility (`'client' | 'answer' | 'internal'`) in `machineExecutable` (`metakit/machine@4`).
 * 2. Deterministic arm order (`byCodeUnits`) in `lowerMachine` (`Compile.machine` / `Compile.machineClient`).
 * 3. `options.facts` and `options.front` isolation in `Prove.machine`, `Prove.fn`, and `Prove.changeDecider`.
 */
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition, Verdict } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import type { Question } from '../src/change.js'
import * as Compile from '../src/compile.js'
import * as Fn from '../src/fn.js'
import { Front, Normalize, Pass, Pipeline } from '../src/kit.js'
import * as Machine from '../src/machine.js'
import { asAnswer, asInternal } from '../src/machineTypes.js'
import * as Prove from '../src/prove.js'
import { recompute } from './support/nodeHash.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})

const bump = Transition.make({
  state: Counter,
  input: NoInput,
  when: ({ state }) => Ord.lt(state.n, 10),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})

const reset = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})

const settle = Transition.make({
  state: Counter,
  input: Schema.Struct({ target: Schema.Int }),
  when: ({ input }) => Ord.gte(input.target, 0),
  apply: ({ state, input }) => [Transition.set(state.n, input.target)],
})

const customFront = Front.standard.pipe(
  Pipeline.after(
    Normalize.pass,
    Pass.sync({
      id: 'test.phase0.noop',
      version: 1,
      kind: 'rewrite',
      run: Result.succeed,
    }),
  ),
)

const countingSolver = () => {
  let calls = 0
  const layer = Layer.succeed(Prove.Solver, {
    name: 'phase0-counting',
    encoding: 'test-v1',
    version: Effect.succeed('1'),
    solve: () =>
      Effect.sync(() => {
        calls += 1
        return Prove.SolverAnswer.Unsat()
      }),
  })
  return { layer, calls: () => calls }
}

describe('Phase 0 (H1): arm visibility in machineExecutable (metakit/machine@4)', () => {
  it('changes executable and contract hashes when an arm is marked asInternal or asAnswer', async () => {
    const asClientMachine = Machine.make({
      state: Counter,
      transitions: { Bump: bump, Settle: settle },
    })
    const asInternalMachine = Machine.make({
      state: Counter,
      transitions: { Bump: bump, Settle: asInternal(settle) },
    })
    const asAnswerMachine = Machine.make({
      state: Counter,
      transitions: { Bump: bump, Settle: asAnswer(settle, ['Running']) },
    })

    const [client, internal, answer] = await run(
      Effect.forEach([asClientMachine, asInternalMachine, asAnswerMachine], m =>
        Artifact.machineHashes(m),
      ),
    )

    expect(new Set([client!.executable, internal!.executable, answer!.executable]).size).toBe(3)
    expect(new Set([client!.contract, internal!.contract, answer!.contract]).size).toBe(3)
  })

  it('encodes [tag, hash, visibility] in canonical metakit/machine@4 payload', async () => {
    const machine = Machine.make({
      state: Counter,
      transitions: {
        Bump: bump,
        Reply: asAnswer(reset, ['Waiting']),
        Settle: Machine.internal(settle),
      },
    })
    const [hashes, bumpHash, replyHash, settleHash, stateIface] = await run(
      Effect.all([
        Artifact.machineHashes(machine),
        Artifact.transitionHashes(machine.transitions.Bump),
        Artifact.transitionHashes(machine.transitions.Reply),
        Artifact.transitionHashes(machine.transitions.Settle),
        Artifact.schemaInterface(Counter),
      ]),
    )
    const stateText = Result.getOrThrow(Artifact.Hash.canonical(stateIface))
    expect(hashes.executable).toBe(
      recompute(
        'metakit/machine@4',
        `{"arms":[["Bump","${bumpHash.executable}","client"],["Reply","${replyHash.executable}","answer"],["Settle","${settleHash.executable}","internal"]],"state":${stateText}}`,
      ),
    )
  })
})

describe('Phase 0 (H2): deterministic arm order in lowerMachine', () => {
  it('emits byte-identical JS regardless of arm declaration order in Compile.machine and Compile.machineClient', () => {
    const forward = Machine.make({
      state: Counter,
      transitions: {
        Alpha: bump,
        Beta: reset,
        Gamma: settle,
        InternalArm: Machine.internal(reset),
        AnswerArm: asAnswer(bump, ['Running']),
      },
    })
    const reversed = Machine.make({
      state: Counter,
      transitions: {
        AnswerArm: asAnswer(bump, ['Running']),
        InternalArm: Machine.internal(reset),
        Gamma: settle,
        Beta: reset,
        Alpha: bump,
      },
    })

    const fullForward = Compile.source(Compile.machine(forward))
    const fullReversed = Compile.source(Compile.machine(reversed))
    expect(fullReversed).toBe(fullForward)

    const clientForward = Compile.source(Compile.machineClient(forward))
    const clientReversed = Compile.source(Compile.machineClient(reversed))
    expect(clientReversed).toBe(clientForward)
  })
})

describe('Phase 0 (H3): options.facts and options.front isolation in EvidenceStore', () => {
  // Transition whose postcondition requires solver escalation (non-trivial ensures).
  const needsSolverArm = Transition.make({
    state: Counter,
    input: Schema.Struct({ delta: Schema.Int }),
    when: ({ input }) => Ord.gte(input.delta, 0),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
    ensures: ({ next }) => Ord.gte(next.n, 0),
  })
  const machine = Machine.make({ state: Counter, transitions: { Step: needsSolverArm } })

  const $state = Path.from(Schema.Struct({ state: Counter }))
  const nonNegFact = Prove.assume(Ord.gte($state.state.n, 0), 'declared', 'non-negative counter')
  const altFact = Prove.assume(Ord.gte($state.state.n, 1), 'declared', 'positive counter')

  it('Prove.machine keys options.facts so assumed proofs never poison unassumed lookups', async () => {
    const solver = countingSolver()
    const env = Layer.merge(solver.layer, Artifact.EvidenceStore.layerMemory)

    const result = await run(
      Effect.gen(function* () {
        const assumed = yield* Prove.machine(machine, { facts: [nonNegFact] })
        const unassumed = yield* Prove.machine(machine)
        const assumedAgain = yield* Prove.machine(machine, { facts: [nonNegFact] })
        const differentFact = yield* Prove.machine(machine, { facts: [altFact] })
        return { assumed, unassumed, assumedAgain, differentFact }
      }).pipe(Effect.provide(env)),
    )

    expect(result.assumed.entries[0]!.reused).toBe(false)
    expect(result.unassumed.entries[0]!.reused).toBe(false)
    expect(result.assumedAgain.entries[0]!.reused).toBe(true)
    expect(result.differentFact.entries[0]!.reused).toBe(false)
    // A proof under facts asks once more whether they admit anything: 2 + 1 + 0 + 2.
    expect(solver.calls()).toBe(5)
  })

  it('Prove.fn keys options.facts so assumed proofs never poison unassumed lookups', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
      .body(({ x }) => x)
    const $params = Path.from(Schema.Struct({ params: Schema.Struct({ x: Schema.Int }) }))
    const fnFact = Prove.assume(Ord.gte($params.params.x, 0), 'declared', 'non-negative x')

    const solver = countingSolver()
    const env = Layer.merge(solver.layer, Artifact.EvidenceStore.layerMemory)

    const result = await run(
      Effect.gen(function* () {
        const assumed = yield* Prove.fn(fn, { facts: [fnFact] })
        const unassumed = yield* Prove.fn(fn)
        const assumedAgain = yield* Prove.fn(fn, { facts: [fnFact] })
        return { assumed, unassumed, assumedAgain }
      }).pipe(Effect.provide(env)),
    )

    expect(Verdict.isTrue(result.assumed)).toBe(true)
    expect(Verdict.isTrue(result.unassumed)).toBe(true)
    expect(Verdict.isTrue(result.assumedAgain)).toBe(true)
    // A proof under facts asks once more whether they admit anything: 2 + 1 + 0.
    expect(solver.calls()).toBe(3)
  })

  it('Prove.machine keys options.front in EvidenceStore', async () => {
    const solver = countingSolver()
    const env = Layer.merge(solver.layer, Artifact.EvidenceStore.layerMemory)

    const result = await run(
      Effect.gen(function* () {
        const standard = yield* Prove.machine(machine)
        const custom = yield* Prove.machine(machine, { front: customFront })
        const customAgain = yield* Prove.machine(machine, { front: customFront })
        return { standard, custom, customAgain }
      }).pipe(Effect.provide(env)),
    )

    expect(result.standard.entries[0]!.reused).toBe(false)
    expect(result.custom.entries[0]!.reused).toBe(false)
    expect(result.customAgain.entries[0]!.reused).toBe(true)
    expect(solver.calls()).toBe(2)
  })

  it('Prove.fn keys options.front in EvidenceStore', async () => {
    const fn = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .ensures(({ result }) => Ord.gte(result, 0))
      .body(({ x }) => x)

    const solver = countingSolver()
    const env = Layer.merge(solver.layer, Artifact.EvidenceStore.layerMemory)

    await run(
      Effect.gen(function* () {
        yield* Prove.fn(fn)
        yield* Prove.fn(fn, { front: customFront })
        yield* Prove.fn(fn, { front: customFront })
      }).pipe(Effect.provide(env)),
    )

    expect(solver.calls()).toBe(2)
  })

  it('Prove.changeDecider keys options.front in EvidenceStore', async () => {
    const question: Question = {
      state: Counter,
      input: Option.none(),
      supplied: Option.none(),
      given: Path.nodeOf(Expr.lit(true)),
      before: Path.nodeOf(Ord.gte($state.state.n, 0)),
      after: Path.nodeOf(Expr.lit(true)),
    }

    const solver = countingSolver()
    const env = Layer.merge(solver.layer, Artifact.EvidenceStore.layerMemory)

    await run(
      Effect.gen(function* () {
        yield* Prove.changeDecider()(question)
        yield* Prove.changeDecider({ front: customFront })(question)
        yield* Prove.changeDecider({ front: customFront })(question)
      }).pipe(Effect.provide(env)),
    )

    expect(solver.calls()).toBe(2)
  })
})
