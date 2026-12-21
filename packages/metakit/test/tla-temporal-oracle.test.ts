/**
 * Independent structural TLC oracle conformance tests for `Temporal.explore`
 * and `Temporal.reach` (Row 299 / W12 item 81, Pillar 3 Bridge B).
 *
 * Compares canonical reachable-state sets, labelled edges (via phase coverage
 * and exhaustive `Temporal.explore`), dead-end sets (distinguishing admitted
 * self-loops from dead ends and TLA+ stuttering), shortest reachability depth,
 * internal-arm exclusion, and named refusal of unsupported constructs.
 *
 * Run mutations: `pnpm mutate packages/metakit/test/tla-temporal-oracle.mutations.ts`
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Machine from '../src/machine.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'
import {
  canonicalJsonKey,
  exploreMachineWithTla,
  MachineToTlaUnsupportedError,
  translateMachineToTla,
} from './support/machineToTla.js'

const Empty = Schema.Struct({})

describe('W12 item 81 Bridge B: independent structural TLC oracle vs Temporal.explore / Temporal.reach', () => {
  it('agrees on exact reachable-state sets, dead ends, phase edges, and shortest reach depth on GraphMachine', async () => {
    const GraphState = Schema.Struct({
      phase: Schema.Literals(['S', 'A1', 'A2', 'A3', 'B1', 'BUG', 'DEAD']),
    })
    const phases = Machine.phases(GraphState, s => s.phase)
    const GraphMachine = Machine.make({
      state: GraphState,
      start: { phase: 'S' },
      transitions: {
        GoB: phases.from(phases.phase.S).to(phases.phase.B1),
        GoBBug: phases.from(phases.phase.B1).to(phases.phase.BUG),
        GoA: phases.from(phases.phase.S).to(phases.phase.A1),
        GoA2: phases.from(phases.phase.A1).to(phases.phase.A2),
        GoA3: phases.from(phases.phase.A2).to(phases.phase.A3),
        GoABug: phases.from(phases.phase.A3).to(phases.phase.BUG),
        GoDead: phases.from(phases.phase.S).to(phases.phase.DEAD),
      },
    })

    const tlaGraph = await exploreMachineWithTla(GraphMachine)
    const explored = Effect.runSync(
      Temporal.explore(GraphMachine, {
        bounds: { maxDepth: 10, maxStates: 100, maxSteps: 500 },
      }),
    )
    expect(explored._tag).toBe('Unknown')
    expect(explored.stats.exhausted).toBe(true)
    expect(explored.stats.exhaustiveInputs).toBe(true)

    // Canonical reachable state count and every dead-end state agree exactly.
    expect(explored.stats.statesVisited).toBe(tlaGraph.reachableStates.size)
    const temporalDeadEnds = new Set(
      explored.stats.deadEnds.map(d => canonicalJsonKey(d.state as Record<string, unknown>)),
    )
    expect(temporalDeadEnds).toEqual(tlaGraph.deadEnds)
    expect(tlaGraph.deadEnds).toEqual(
      new Set([canonicalJsonKey({ phase: 'BUG' }), canonicalJsonKey({ phase: 'DEAD' })]),
    )

    // Phase-labelled edges agree exactly with TLC's labelled transition edges.
    expect(Option.isSome(explored.stats.phaseCoverage)).toBe(true)
    const covered = Option.getOrThrow(explored.stats.phaseCoverage).covered
    const temporalEdges = new Set(
      covered.map(
        e =>
          `${canonicalJsonKey({ phase: e.phase.name })} --[${e.message}]--> ${canonicalJsonKey({ phase: e.to.name })}`,
      ),
    )
    expect(temporalEdges).toEqual(tlaGraph.edges)

    // Shortest reachability depth agrees with TLC's BFS level.
    const reached = Effect.runSync(
      Temporal.reach(GraphMachine, $ => Eq.is($.phase, 'BUG'), {
        bounds: { maxDepth: 10, maxStates: 100, maxSteps: 500 },
      }),
    )
    expect(reached._tag).toBe('Reached')
    if (reached._tag === 'Reached') {
      expect(reached.depth).toBe(tlaGraph.depthByState.get(canonicalJsonKey({ phase: 'BUG' })))
      expect(reached.depth).toBe(2)
    }
  })

  it('distinguishes admitted self-loops (NOT dead ends) from refused actions (dead ends)', async () => {
    const LoopState = Schema.Struct({
      mode: Schema.Literals(['loop', 'stuck']),
      count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    })
    const Stay = Transition.make({
      state: LoopState,
      input: Empty,
      when: ({ state }) => Eq.is(state.mode, 'loop'),
      apply: ({ state }) => [Transition.set(state.mode, 'loop')],
    })
    const Halt = Transition.make({
      state: LoopState,
      input: Empty,
      when: ({ state }) => Eq.is(state.mode, 'loop'),
      apply: ({ state }) => [Transition.set(state.mode, 'stuck')],
    })
    const SelfLoopMachine = Machine.make({
      state: LoopState,
      start: { mode: 'loop', count: 0 },
      transitions: { Stay, Halt },
    })

    const tlaGraph = await exploreMachineWithTla(SelfLoopMachine)
    const explored = Effect.runSync(
      Temporal.explore(SelfLoopMachine, {
        bounds: { maxDepth: 6, maxStates: 50, maxSteps: 200 },
      }),
    )
    expect(explored._tag).toBe('Unknown')
    expect(explored.stats.exhausted).toBe(true)
    expect(explored.stats.statesVisited).toBe(tlaGraph.reachableStates.size)

    const loopKey = canonicalJsonKey({ mode: 'loop', count: 0 })
    const stuckKey = canonicalJsonKey({ mode: 'stuck', count: 0 })

    // Admitted self-loop edge is present in TLC, so `{ mode: 'loop', count: 0 }` is NOT a dead end.
    expect(tlaGraph.edges.has(`${loopKey} --[Stay]--> ${loopKey}`)).toBe(true)
    expect(tlaGraph.deadEnds).toEqual(new Set([stuckKey]))

    const temporalDeadEnds = new Set(
      explored.stats.deadEnds.map(d => canonicalJsonKey(d.state as Record<string, unknown>)),
    )
    expect(temporalDeadEnds).toEqual(tlaGraph.deadEnds)
  })

  it('excludes internal arms and enforces state Schema bounds identically to Temporal.explore', async () => {
    const BoundedState = Schema.Struct({
      n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    })
    const DeltaInput = Schema.Struct({
      delta: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })),
    })
    const Inc = Transition.make({
      state: BoundedState,
      input: DeltaInput,
      when: ({ state, input }) => Ord.lte(Num.add(state.n, input.delta), 3),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
    })
    const InternalReset = Machine.internal(
      Transition.make({
        state: BoundedState,
        input: Empty,
        when: () => true,
        apply: ({ state }) => [Transition.set(state.n, 0)],
      }),
    )
    const CounterMachine = Machine.make({
      state: BoundedState,
      start: { n: 0 },
      transitions: { Inc, InternalReset },
    })

    // Client mode: excludes InternalReset, so n = 3 is a true dead end in both oracles.
    const tlaClient = await exploreMachineWithTla(CounterMachine, { mode: 'client' })
    const exploredClient = Effect.runSync(
      Temporal.explore(CounterMachine, {
        mode: 'client',
        bounds: { maxDepth: 10, maxStates: 50, maxSteps: 500 },
      }),
    )
    expect(exploredClient._tag).toBe('Unknown')
    expect(exploredClient.stats.exhausted).toBe(true)
    expect(exploredClient.stats.exhaustiveInputs).toBe(true)
    expect(exploredClient.stats.statesVisited).toBe(tlaClient.reachableStates.size)
    expect(tlaClient.reachableStates).toEqual(
      new Set([0, 1, 2, 3].map(n => canonicalJsonKey({ n }))),
    )
    for (const edge of tlaClient.edges) {
      expect(edge).not.toContain('InternalReset')
    }
    const clientDeadEnds = new Set(
      exploredClient.stats.deadEnds.map(d => canonicalJsonKey(d.state as Record<string, unknown>)),
    )
    expect(clientDeadEnds).toEqual(tlaClient.deadEnds)
    expect(tlaClient.deadEnds).toEqual(new Set([canonicalJsonKey({ n: 3 })]))

    // Host mode: includes InternalReset, so every state has an outgoing transition (0 dead ends).
    const tlaHost = await exploreMachineWithTla(CounterMachine, { mode: 'host' })
    const exploredHost = Effect.runSync(
      Temporal.explore(CounterMachine, {
        mode: 'host',
        bounds: { maxDepth: 10, maxStates: 50, maxSteps: 500 },
      }),
    )
    expect(exploredHost._tag).toBe('Unknown')
    expect(exploredHost.stats.statesVisited).toBe(tlaHost.reachableStates.size)
    expect(tlaHost.deadEnds).toEqual(new Set())
    expect(exploredHost.stats.deadEnds).toEqual([])
    expect(
      tlaHost.edges.has(
        `${canonicalJsonKey({ n: 3 })} --[InternalReset]--> ${canonicalJsonKey({ n: 0 })}`,
      ),
    ).toBe(true)

    // Reachability agrees on shortest depth in client mode.
    const reach3 = Effect.runSync(
      Temporal.reach(CounterMachine, $ => Eq.is($.n, 3), {
        mode: 'client',
        bounds: { maxDepth: 10, maxStates: 50, maxSteps: 500 },
      }),
    )
    expect(reach3._tag).toBe('Reached')
    if (reach3._tag === 'Reached') {
      expect(reach3.depth).toBe(tlaClient.depthByState.get(canonicalJsonKey({ n: 3 })))
      expect(reach3.depth).toBe(2)
    }
  })

  it('refuses unsupported constructs by name (never silently drops or approximates)', () => {
    const UnboundedState = Schema.Struct({ name: Schema.String })
    const Noop = Transition.make({
      state: UnboundedState,
      input: Empty,
      when: () => true,
      apply: () => [],
    })
    const M = Machine.make({
      state: UnboundedState,
      start: { name: 'a' },
      transitions: { Noop },
    })

    expect(() => translateMachineToTla(M)).toThrow(MachineToTlaUnsupportedError)

    const IntState = Schema.Struct({
      x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
    })
    const WithEnsures = Transition.make({
      state: IntState,
      input: Empty,
      when: ({ state }) => Bool.and(Ord.gte(state.x, 0), Ord.lt(state.x, 2)),
      apply: ({ state }) => [Transition.set(state.x, Num.add(state.x, 1))],
      ensures: ({ next }) => Ord.lte(next.x, 2),
    })
    const M2 = Machine.make({
      state: IntState,
      start: { x: 0 },
      transitions: { WithEnsures },
    })
    expect(() => translateMachineToTla(M2)).toThrow(MachineToTlaUnsupportedError)
  })
})
