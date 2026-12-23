/**
 * Independent structural TLC oracle conformance tests for `Temporal.explore`
 * and `Temporal.reach` (Row 299 / W12 item 81, Pillar 3 Bridge B).
 *
 * Compares canonical reachable-state sets, labelled edges (via phase coverage
 * and exhaustive `Temporal.explore`), dead-end sets (distinguishing admitted
 * self-loops from dead ends and TLA+ stuttering), shortest reachability depth,
 * internal-arm exclusion, and named refusal of unsupported constructs. The
 * corpus is the account machine, a tuple board and item 74's small machines;
 * `examples/metakit`'s tic-tac-toe is not in it: this project cannot import an
 * example's source, and the translator refuses its arm, which has carried
 * owners.
 *
 * Run mutations: `pnpm mutate packages/metakit/test/tla-temporal-oracle.mutations.ts`
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import type * as History from '../src/history.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Machine from '../src/machine.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'
import {
  canonicalJsonKey,
  defectKey,
  exploreMachineWithTla,
  isTlcText,
  MachineToTlaUnsupportedError,
  translateMachineToTla,
  type TlaOracleGraph,
} from './support/machineToTla.js'
import { Account, AccountMachine } from './support/accountMachine.js'
import { smallSteps, smallValues } from './support/smallMachines.js'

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
    const temporalDeadEnds = new Set(explored.stats.deadEnds.map(d => canonicalJsonKey(d.state)))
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

    const temporalDeadEnds = new Set(explored.stats.deadEnds.map(d => canonicalJsonKey(d.state)))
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
      exploredClient.stats.deadEnds.map(d => canonicalJsonKey(d.state)),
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
    const UnboundedState = Schema.Struct({ names: Schema.Array(Schema.String) })
    const Noop = Transition.make({
      state: UnboundedState,
      input: Empty,
      when: () => true,
      apply: () => [],
    })
    const M = Machine.make({
      state: UnboundedState,
      start: { names: ['a'] },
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

// ---------------------------------------------------------------------------
// The corpus: exact states, labelled edges and witnesses, from given starts.

const bounds = { maxDepth: 32, maxStates: 500, maxSteps: 20_000, finiteCap: 64 }

interface Compared<M extends History.AnyMachine> {
  readonly machine: M
  readonly graph: TlaOracleGraph
  readonly from: ReadonlyArray<History.StateOf<M>>
  /** A state TLC found, typed and admitted by the machine's Schema. */
  readonly decode: (state: unknown) => History.StateOf<M>
  readonly arms: ReadonlyArray<readonly [tag: string, arm: History.ArmOf<M>]>
  readonly assumptions?: Temporal.ExploreAssumptions<History.StateOf<M>>
}

/**
 * `Temporal.explore` and `Temporal.reach` answer as TLC's graph does: the same
 * states (as many, and each one reached at TLC's depth), the same dead ends,
 * and from every state the same successors under every arm.
 */
const compare = <M extends History.AnyMachine>(c: Compared<M>): void => {
  const { machine, graph } = c
  const assumptions = c.assumptions === undefined ? {} : { assumptions: c.assumptions }
  const explore = (from: ReadonlyArray<History.StateOf<M>>, more: Temporal.ExploreOptions<M>) =>
    Effect.runSync(Temporal.explore(machine, { from, bounds, ...assumptions, ...more }))
  const keysOf = (states: ReadonlyArray<{ readonly state: unknown }>) =>
    new Set(states.map(d => canonicalJsonKey(d.state)))
  const reach = (
    from: ReadonlyArray<History.StateOf<M>>,
    to: History.StateOf<M>,
    more: Temporal.ExploreOptions<M> = {},
  ) =>
    Effect.runSync(
      Temporal.reach(machine, $ => Eq.is($, to), { from, bounds, ...assumptions, ...more }),
    )

  const defective = (key: string, tag: string) => graph.defects.has(defectKey(key, tag))
  const whole = explore(c.from, {})
  // A walk stops at its first defect, so only a walk with none counts every state.
  expect(whole._tag).toBe(graph.defects.size === 0 ? 'Unknown' : 'Defect')
  expect(whole.stats.exhaustiveInputs).toBe(true)
  if (graph.defects.size === 0) {
    expect(whole.stats.exhausted).toBe(true)
    expect(whole.stats.statesVisited).toBe(graph.reachableStates.size)
    expect(keysOf(whole.stats.deadEnds).size).toBe(Math.min(graph.deadEnds.size, 16))
    for (const key of keysOf(whole.stats.deadEnds)) expect(graph.deadEnds).toContain(key)
  }

  for (const [key, decoded] of graph.statesByKey) {
    const state = c.decode(decoded)
    const witness = reach(c.from, state)
    expect(witness._tag === 'Reached' ? witness.depth : witness._tag, key).toBe(
      graph.depthByState.get(key),
    )
    for (const [tag, arm] of c.arms) {
      const successors = (graph.outgoingByState.get(key) ?? []).filter(e => e.arm === tag)
      const others = new Set(successors.map(e => e.to).filter(to => to !== key))
      const one = explore([state], { arms: [arm], bounds: { ...bounds, maxDepth: 1 } })
      expect(one._tag, `${key} under ${tag}`).toBe(defective(key, tag) ? 'Defect' : 'Unknown')
      if (!defective(key, tag)) {
        expect(one.stats.statesVisited, `${key} under ${tag}`).toBe(1 + others.size)
        expect(one.stats.deadEnds.length, `${key} under ${tag} is a dead end`).toBe(
          successors.length === 0 ? 1 : 0,
        )
      }
      for (const to of others) {
        const next = reach([state], c.decode(graph.statesByKey.get(to)), { arms: [arm] })
        expect(next._tag === 'Reached' ? next.depth : next._tag, `${key} -${tag}-> ${to}`).toBe(1)
      }
    }
  }
}

/** The enumeration reaches past TLC: safe-integer bounds and any text. */
const fitsTlc = (value: unknown): boolean => {
  if (typeof value === 'number') return Math.abs(value) < 2 ** 31
  if (typeof value === 'string') return isTlcText(value)
  return typeof value !== 'object' || value === null || Object.values(value).every(fitsTlc)
}

describe('W12 item 81 Bridge B: the corpus', () => {
  it('keeps an unknown condition distinct from a missing match arm', async () => {
    const State = Schema.Struct({
      flag: Schema.NullOr(Schema.Boolean),
      status: Schema.Union([Schema.Literal('open'), Schema.Literal('frozen'), Schema.Null]),
      out: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))),
    })
    const Choose = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [
        Transition.set(state.out, Expr.when(state.flag, { then: 1, else: 0 })),
      ],
    })
    const Toggle = Transition.make({
      state: State,
      input: Empty,
      apply: ({ state }) => [
        Transition.set(state.status, Expr.matchOrElse(state.status, { open: 'frozen' }, 'open')),
      ],
    })
    const machine = Machine.make({ state: State, transitions: { Choose, Toggle } })
    const from: ReadonlyArray<typeof State.Type> = [
      { flag: null, status: 'open', out: 2 },
      { flag: false, status: 'frozen', out: 2 },
      { flag: true, status: null, out: 2 },
    ]
    const graph = await exploreMachineWithTla(machine, { from })
    // Two possible outputs per flag. Only the final start also reaches a null status.
    expect(graph.reachableStates.size).toBe(2 * (2 + 2 + 3))
    compare({
      machine,
      graph,
      from,
      decode: Schema.decodeUnknownSync(State),
      arms: [
        [machine.transitions.Choose.name, machine.transitions.Choose],
        [machine.transitions.Toggle.name, machine.transitions.Toggle],
      ],
    })
  })

  it('agrees on the account machine, its withdrawal narrowed to a finite input', async () => {
    const Amount = Schema.Struct({
      amount: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 6 })),
    })
    const { Withdraw, Freeze, AuditPing } = AccountMachine.transitions
    const from: ReadonlyArray<typeof Account.Type> = [
      {
        id: 'a',
        balance: 5,
        reserved: 1,
        status: 'open',
        featureFlag: false,
        discount: null,
      },
      { id: 'b', balance: 2, reserved: 0, status: 'frozen', featureFlag: true, discount: 3 },
    ]
    const graph = await exploreMachineWithTla(AccountMachine, {
      from,
      inputSchemas: { Withdraw: Amount },
    })
    expect(graph.reachableStates.size).toBe(11)
    compare({
      machine: AccountMachine,
      graph,
      from,
      decode: Schema.decodeUnknownSync(Account),
      arms: [
        ['Withdraw', Withdraw],
        ['Freeze', Freeze],
        ['AuditPing', AuditPing],
      ],
      assumptions: { arms: [Temporal.narrow(Withdraw, { input: Amount })] },
    })
  })

  it('agrees on a tuple board: reads and writes by index, folds and whole-state rules', async () => {
    const Cell = Schema.Literals(['-', 'x'])
    const Board = Schema.Struct({
      cells: Schema.Tuple([Cell, Cell, Cell]),
      marks: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
      full: Schema.Boolean,
    }).pipe(
      Expr.refine($ =>
        Eq.is(
          $.marks,
          Arr.count($.cells, cell => Eq.is(cell, 'x')),
        ),
      ),
      // The last mark is refused unless the move says the board is full.
      Expr.refine($ =>
        Expr.implies(
          Arr.every($.cells, cell => Eq.is(cell, 'x')),
          Eq.is($.full, true),
        ),
      ),
    )
    const Move = Schema.Struct({ at: Schema.Literals([0, 1, 2]), full: Schema.Boolean })
    const Mark = Transition.make({
      state: Board,
      input: Move,
      when: ({ state, input }) => Eq.is(Arr.at(state.cells, input.at), '-'),
      apply: ({ state, input }) => [
        Transition.set(state.cells, Arr.with(state.cells, input.at, 'x')),
        Transition.set(state.marks, Num.add(state.marks, 1)),
        Transition.set(state.full, input.full),
      ],
    })
    const start: typeof Board.Type = { cells: ['-', '-', '-'], marks: 0, full: false }
    const machine = Machine.make({ state: Board, start, transitions: { Mark } })
    const graph = await exploreMachineWithTla(machine)
    // 1 + 3 boards of one mark and 3 of two, each with either `full`, and one full board.
    expect(graph.reachableStates.size).toBe(14)
    compare({
      machine,
      graph,
      from: [start],
      decode: Schema.decodeUnknownSync(Board),
      arms: [['Mark', machine.transitions.Mark]],
    })
  })

  // Item 74's steps, one machine each, from every admitted start up to the size.
  it('agrees on every small machine the translator takes, and counts the rest', async () => {
    const SIZE = 3
    const narrowed: Readonly<Record<string, Schema.Top>> = {
      Int: Schema.Struct({ v: Schema.NullOr(Schema.Literals([0, 1])) }),
      String: Schema.Struct({ v: Schema.NullOr(Schema.Literals(['', 'x'])) }),
      Boolean: Schema.Struct({ v: Schema.NullOr(Schema.Boolean) }),
    }
    const refused = new Map<string, number>()
    let compared = 0
    let defective = 0

    for (const step of smallSteps(SIZE)) {
      await step.use(async (transition, typed) => {
        const machine = Machine.make({ state: typed.state, transitions: { Step: transition } })
        const decode = Schema.decodeUnknownSync(typed.state)
        // Decoding drops the excess keys the enumeration adds, and one key keeps one
        // of the values TLA+ cannot tell apart (`0` and `-0`).
        const from = [
          ...new Map(
            smallValues(typed.state, SIZE)
              .filter(value => typed.isState(value) && Schema.is(typed.state)(value))
              .filter(fitsTlc)
              .map(value => decode(value))
              .map(value => [canonicalJsonKey(value), value]),
          ).values(),
        ]
        const takesValue = step.label.endsWith(':= input.v')
        const input = takesValue ? Option.fromUndefinedOr(narrowed[step.field.kind]) : Option.none()
        const options = {
          from,
          ...Option.match(input, {
            onNone: () => ({}),
            onSome: schema => ({ inputSchemas: { Step: schema } }),
          }),
        }
        try {
          translateMachineToTla(machine, options)
        } catch (error) {
          if (!(error instanceof MachineToTlaUnsupportedError)) throw error
          refused.set(error.kind, (refused.get(error.kind) ?? 0) + 1)
          return
        }
        const graph = await exploreMachineWithTla(machine, options)
        if (graph.defects.size > 0) defective++
        compare({
          machine,
          graph,
          from,
          decode,
          arms: [['Step', machine.transitions.Step]],
          assumptions: {
            arms: Option.match(input, {
              onNone: () => [],
              onSome: schema => [
                {
                  arm: machine.transitions.Step,
                  input: Option.some(schema),
                  supplied: Option.none(),
                  label: Option.none(),
                },
              ],
            }),
          },
        })
        compared++
      })
    }

    // Pinned, so that a shape the translator stops taking cannot pass unnoticed.
    expect({ compared, defective, refused: Object.fromEntries(refused) }).toEqual({
      compared: 26,
      defective: 4,
      refused: { schema: 701 },
    })
  }, 300_000)
})
