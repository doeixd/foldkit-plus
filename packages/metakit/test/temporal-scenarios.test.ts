import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'

const BUDGET: History.VerifyBudget = { steps: 200, evaluations: 200 }
const DECODE_OPTS: History.DecodeOptions = { maxBytes: 200_000, maxDepth: 32 }

const run = <A, E>(eff: Effect.Effect<A, E>): A => Effect.runSync(eff)
const runResult = <A, E>(eff: Effect.Effect<A, E>): Result.Result<A, E> =>
  Effect.runSync(Effect.result(eff))

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CounterState = Schema.Struct({
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
})
const StepInput = Schema.Struct({
  delta: Schema.Int,
})
const Inc = Transition.make({
  state: CounterState,
  input: StepInput,
  when: ({ state, input }) =>
    Bool.and(Ord.gt(input.delta, 0), Ord.lte(Num.add(state.n, input.delta), 10)),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
})
const InternalReset = Machine.internal(
  Transition.make({
    state: CounterState,
    input: Schema.Struct({}),
    when: () => true,
    apply: ({ state }) => [Transition.set(state.n, 0)],
  }),
)
const CounterMachine = Machine.make({
  state: CounterState,
  start: { n: 0 },
  transitions: { Inc, InternalReset },
})

// A machine with a shortest 2-step path AND a longer 4-step path to a defect,
// plus a dead-end state.
const GraphState = Schema.Struct({
  phase: Schema.Literals(['S', 'A1', 'A2', 'A3', 'B1', 'BUG', 'DEAD']),
})
const Empty = Schema.Struct({})
const graphPhases = Machine.phases(GraphState, s => s.phase)
const GoA = graphPhases.from(graphPhases.phase.S).to(graphPhases.phase.A1)
const GoA2 = graphPhases.from(graphPhases.phase.A1).to(graphPhases.phase.A2)
const GoA3 = graphPhases.from(graphPhases.phase.A2).to(graphPhases.phase.A3)
const GoABug = graphPhases.from(graphPhases.phase.A3).to(graphPhases.phase.BUG)
const GoB = graphPhases.from(graphPhases.phase.S).to(graphPhases.phase.B1)
const GoBBug = graphPhases.from(graphPhases.phase.B1).to(graphPhases.phase.BUG)
const GoDead = graphPhases.from(graphPhases.phase.S).to(graphPhases.phase.DEAD)

const GraphMachine = Machine.make({
  state: GraphState,
  start: { phase: 'S' },
  // GoB (depth-2 path) is listed before GoA (depth-4 path) so LIFO pops A1 first and finds depth 4, while FIFO finds depth 2.
  transitions: { GoB, GoBBug, GoA, GoA2, GoA3, GoABug, GoDead },
})

// A machine with a 3-step StateInvariant defect (write violates schema bound).
const ThreeStepState = Schema.Struct({
  step: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
})
const Advance = Transition.make({
  state: ThreeStepState,
  input: Empty,
  when: () => true,
  apply: ({ state }) => [Transition.set(state.step, Num.add(state.step, 1))],
})
const ThreeStepOverflow = Machine.make({
  state: ThreeStepState,
  start: { step: 0 },
  transitions: { Advance },
})

// A machine with an Ensures defect on step 2.
const EnsuresState = Schema.Struct({ x: Schema.Int })
const Bump = Transition.make({
  state: EnsuresState,
  input: Empty,
  when: ({ state }) => Ord.lt(state.x, 5),
  apply: ({ state }) => [Transition.set(state.x, Num.add(state.x, 1))],
  ensures: ({ next }) => Ord.lte(next.x, 1),
})
const EnsuresMachine = Machine.make({
  state: EnsuresState,
  start: { x: 0 },
  transitions: { Bump },
})

// A machine with Redacted state and input.
const SecretState = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  token: Schema.Option(Schema.Redacted(Schema.String)),
})
const SetSecret = Transition.make({
  state: SecretState,
  input: Schema.Struct({ token: Schema.Option(Schema.Redacted(Schema.String)) }),
  when: ({ state }) => Ord.lt(state.count, 2),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, 1)),
    Transition.set(state.token, input.token),
  ],
})
const SecretMachine = Machine.make({
  state: SecretState,
  start: { count: 0, token: Option.none() },
  transitions: { SetSecret },
})

// A machine with a foreign op.
const doubleOp = Operation.define({
  id: 'test.double',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
})
const ForeignState = Schema.Struct({ v: Schema.Int })
const DoubleArm = Transition.make({
  state: ForeignState,
  input: Empty,
  when: ({ state }) => Ord.lt(state.v, 8),
  apply: ({ state }) => [Transition.set(state.v, doubleOp(state.v))],
})
const ForeignMachine = Machine.make({
  state: ForeignState,
  start: { v: 1 },
  transitions: { DoubleArm },
})
const ForeignLayer = History.foreignLayer(
  Operation.implementations(
    'test',
    Operation.implement(doubleOp, x => x * 2),
  ),
  { 'test.double@1': Option.some('double-v1') },
)

// ---------------------------------------------------------------------------
// Phase 1: Checked History doors (`History.generated` & `History.witnessTrace`)
// ---------------------------------------------------------------------------

describe('Phase 1: History.generated and History.witnessTrace', () => {
  it('builds, verifies, adopts, and encodes/decodes a Generated history', () => {
    const bounds = { maxDepth: 4 }
    const assumptions = { mode: 'host', 'input.Inc': 'int[1..2]' }
    const gen = run(
      History.generated(
        CounterMachine,
        { n: 0 },
        [
          { _tag: 'Sent', arm: 'Inc', input: { delta: 2 }, supplied: {} },
          { _tag: 'Sent', arm: 'Inc', input: { delta: 20 }, supplied: {} }, // Guard refusal
        ],
        { seed: 7, bounds, assumptions },
      ),
    )

    // Defensive shallow clone & freeze: mutating caller metadata does not affect history.
    ;(bounds as Record<string, number>).maxDepth = 999
    ;(assumptions as Record<string, string>).mode = 'mutated'
    expect(gen.bounds.maxDepth).toBe(4)
    expect(gen.assumptions.mode).toBe('host')
    expect(gen.entries).toHaveLength(2)
    expect(gen.entries[0]!.outcome._tag).toBe('Admitted')
    expect(gen.entries[1]!.outcome._tag).toBe('Refused')

    const verification = run(
      History.verify(CounterMachine, gen, History.runner, { budget: BUDGET }),
    )
    expect(History.passed(verification)).toBe(true)

    const adopted = History.adopt(gen)
    expect(Result.isSuccess(adopted)).toBe(true)
    if (Result.isSuccess(adopted)) {
      const encoded = run(History.encode(CounterMachine, adopted.success))
      const decoded = run(History.decode(CounterMachine, encoded, DECODE_OPTS))
      const verDec = run(
        History.verify(CounterMachine, decoded, History.runner, { budget: BUDGET }),
      )
      expect(History.passed(verDec)).toBe(true)
    }
  })

  it('enforces all H2 gatekeeper checks on History.generated', () => {
    // 1. Invalid start rejected even with 0 commands.
    const badStart = runResult(
      History.generated(CounterMachine, { n: 99 }, [], {
        seed: 1,
        bounds: {},
        assumptions: {},
      }),
    )
    expect(Result.isFailure(badStart)).toBe(true)
    if (Result.isFailure(badStart)) expect(badStart.failure._tag).toBe('HistoryEncodeError')

    // 2. Unknown arm / prototype property rejected.
    const badArm = runResult(
      History.generated(
        CounterMachine,
        { n: 0 },
        [{ _tag: 'Sent', arm: 'toString' as 'Inc', input: { delta: 1 }, supplied: {} }],
        { seed: 1, bounds: {}, assumptions: {} },
      ),
    )
    expect(Result.isFailure(badArm)).toBe(true)

    // 3. Non-client arm in client mode rejected.
    const badClient = runResult(
      History.generated(
        CounterMachine,
        { n: 0 },
        [{ _tag: 'Sent', arm: 'InternalReset', input: {}, supplied: {} }],
        { mode: 'client', seed: 1, bounds: {}, assumptions: {} },
      ),
    )
    expect(Result.isFailure(badClient)).toBe(true)
    if (Result.isFailure(badClient)) expect(badClient.failure._tag).toBe('HistoryEncodeError')

    // 4. Step-1 input refusal rejected (never branded into SentCommand).
    const badInput = runResult(
      History.generated(
        CounterMachine,
        { n: 0 },
        [{ _tag: 'Sent', arm: 'Inc', input: { delta: 'oops' as unknown as number }, supplied: {} }],
        { seed: 1, bounds: {}, assumptions: {} },
      ),
    )
    expect(Result.isFailure(badInput)).toBe(true)
    if (Result.isFailure(badInput)) expect(badInput.failure._tag).toBe('UnrecordableError')

    // 5. Non-finite seed, bounds, or numeric assumptions rejected.
    for (const meta of [
      { seed: Number.NaN, bounds: {}, assumptions: {} },
      { seed: 1, bounds: { maxDepth: Number.POSITIVE_INFINITY }, assumptions: {} },
      { seed: 1, bounds: {}, assumptions: { ratio: Number.NEGATIVE_INFINITY } },
    ]) {
      const res = runResult(History.generated(CounterMachine, { n: 0 }, [], meta))
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) expect(res.failure._tag).toBe('HistoryEncodeError')
    }
  })

  it('enforces all H2 gatekeeper checks on History.witnessTrace', () => {
    // 1. Empty commands rejected.
    const emptyRes = runResult(
      History.witnessTrace(EnsuresMachine, { x: 0 }, [], { _tag: 'Ensures', arm: 'Bump' }),
    )
    expect(Result.isFailure(emptyRes)).toBe(true)
    if (Result.isFailure(emptyRes)) expect(emptyRes.failure._tag).toBe('WitnessError')

    // 2. Forged reached: true when start !== machine.start rejected.
    const forgedReached = runResult(
      History.witnessTrace(
        EnsuresMachine,
        { x: 1 },
        [{ _tag: 'Sent', arm: 'Bump', input: {}, supplied: {} }],
        { _tag: 'Ensures', arm: 'Bump' },
        { reached: true },
      ),
    )
    expect(Result.isFailure(forgedReached)).toBe(true)
    if (Result.isFailure(forgedReached)) expect(forgedReached.failure._tag).toBe('WitnessError')

    // 3. Valid multi-entry witnessTrace with reached: true succeeds and verifies.
    const validWitness = run(
      History.witnessTrace(
        EnsuresMachine,
        { x: 0 },
        [
          { _tag: 'Sent', arm: 'Bump', input: {}, supplied: {} },
          { _tag: 'Sent', arm: 'Bump', input: {}, supplied: {} },
        ],
        { _tag: 'Ensures', arm: 'Bump' },
        { reached: true },
      ),
    )
    expect(validWitness.reached).toBe(true)
    expect(validWitness.entries).toHaveLength(2)
    const ver = run(
      History.verify(EnsuresMachine, validWitness, History.runner, { budget: BUDGET }),
    )
    expect(History.passed(ver)).toBe(true)

    // 4. Non-core-op Predicate claim rejected.
    const foreignPred = History.author(ForeignMachine, { v: 1 })
      .invariant(s => Ord.lt(doubleOp(s.v), 10))
      .done().invariants[0]!
    const badPred = runResult(
      History.witnessTrace(
        ForeignMachine,
        { v: 1 },
        [{ _tag: 'Sent', arm: 'DoubleArm', input: {}, supplied: {} }],
        { _tag: 'Predicate', expr: foreignPred },
      ).pipe(Effect.provide(ForeignLayer)),
    )
    expect(Result.isFailure(badPred)).toBe(true)
    if (Result.isFailure(badPred)) expect(badPred.failure._tag).toBe('HistoryEncodeError')

    // 5. Claim that does not stand rejected.
    const notStanding = runResult(
      History.witnessTrace(
        EnsuresMachine,
        { x: 0 },
        [{ _tag: 'Sent', arm: 'Bump', input: {}, supplied: {} }],
        { _tag: 'Ensures', arm: 'Bump' },
      ),
    )
    expect(Result.isFailure(notStanding)).toBe(true)
    if (Result.isFailure(notStanding)) expect(notStanding.failure._tag).toBe('WitnessError')
  })

  it('wires History.Foreign pinning and Redacted Unobservable fallback', () => {
    const fGen = run(
      History.generated(
        ForeignMachine,
        { v: 1 },
        [
          { _tag: 'Sent', arm: 'DoubleArm', input: {}, supplied: {} },
          { _tag: 'Sent', arm: 'DoubleArm', input: {}, supplied: {} },
        ],
        { seed: 1, bounds: {}, assumptions: {} },
      ).pipe(Effect.provide(ForeignLayer)),
    )
    expect(Option.getOrUndefined(fGen.pins.foreign['test.double@1']!)).toBe('double-v1')
    const fVer = run(
      History.verify(ForeignMachine, fGen, History.runner, { budget: BUDGET }).pipe(
        Effect.provide(ForeignLayer),
      ),
    )
    expect(History.passed(fVer)).toBe(true)

    // Redacted write fallback records without leaking secret text on encode.
    const secret = 'super-secret-value-xyz'
    const sGen = run(
      History.generated(
        SecretMachine,
        { count: 0, token: Option.none() },
        [
          {
            _tag: 'Sent',
            arm: 'SetSecret',
            input: { token: Option.some(Redacted.make(secret)) },
            supplied: {},
          },
        ],
        { seed: 1, bounds: {}, assumptions: {} },
      ),
    )
    const encoded = run(History.encode(SecretMachine, sGen))
    expect(encoded).not.toContain(secret)
    expect(encoded).toContain('metakit/Redacted')
  })
})

// ---------------------------------------------------------------------------
// Phase 2: Narrowing, Input Drawing, canonicalStateKey, Explore, Reach, Generate
// ---------------------------------------------------------------------------

describe('Phase 2: Temporal.narrow and 3-tier input drawing', () => {
  it('enumerates finite narrowed Schemas exhaustively, filters via Schema.is, and records assumptions', () => {
    const EvenZeroToFive = Schema.Struct({
      delta: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 5 }),
        Schema.makeFilter(n => n % 2 === 0),
      ),
    })

    const res = run(
      Temporal.explore(CounterMachine, {
        arms: [CounterMachine.transitions.Inc],
        assumptions: {
          arms: [Temporal.narrow(CounterMachine.transitions.Inc, { input: EvenZeroToFive })],
        },
        bounds: { maxDepth: 2, maxStates: 50, maxSteps: 200 },
      }),
    )

    expect(res._tag).toBe('Unknown')
    const incSummary = res.stats.inputs.find(i => i.tag === 'Inc')!
    // Only 0, 2, 4 pass the even filter; odd values 1, 3, 5 must be filtered out by Schema.is!
    expect(incSummary.candidates).toBe(3)
    expect(incSummary.exhaustive).toBe(true)
    expect(incSummary.narrowed).toBe(true)
    expect(res.stats.exhaustiveInputs).toBe(true)
    expect(res.stats.assumptions['input.Inc']).toBeDefined()
    expect(res.stats.assumptionDetails.some(d => d.key === 'input.Inc' && d.exhaustive)).toBe(true)
  })

  it('rejects invalid Temporal.narrow and ExploreOptions definitions at definition time', () => {
    // Empty narrow {} throws.
    expect(() => Temporal.narrow(CounterMachine.transitions.Inc, {} as never)).toThrow(
      /at least one of input or supplied/,
    )

    // Narrowing supplied on an arm that declares none throws.
    expect(() =>
      Temporal.narrow(CounterMachine.transitions.Inc, {
        supplied: Schema.Struct({}) as never,
      }),
    ).toThrow(/no supplied values/)

    // Passing both from and assumptions.start throws.
    expect(() =>
      Temporal.explore(CounterMachine, {
        from: [{ n: 0 }],
        assumptions: { start: CounterState },
      }),
    ).toThrow(/cannot pass both from and assumptions.start/)

    // Machine with no start throws naming reader.
    const NoStart = Machine.make({ state: CounterState, transitions: { Inc } })
    expect(() => Temporal.explore(NoStart)).toThrow(/Temporal\.explore/)

    // An arm of another machine with the same arms has the same type, and throws.
    const SameArms = Machine.make({ state: CounterState, transitions: { Inc } })
    expect(() =>
      Temporal.explore(CounterMachine, {
        assumptions: {
          arms: [Temporal.narrow(SameArms.transitions.Inc, { input: StepInput })],
        },
      }),
    ).toThrow(/not a transition of this machine/)

    // Duplicate arm assumption throws.
    const n1 = Temporal.narrow(CounterMachine.transitions.Inc, { input: StepInput })
    expect(() =>
      Temporal.explore(CounterMachine, {
        assumptions: { arms: [n1, n1] },
      }),
    ).toThrow(/duplicate arm assumption/)
  })

  it('harvests guard boundary constants for infinite input Schemas', () => {
    const LockState = Schema.Struct({ unlocked: Schema.Boolean })
    const Unlock = Transition.make({
      state: LockState,
      input: Schema.Struct({ code: Schema.Int }),
      when: ({ input }) => Eq.is(input.code, 424242),
      apply: ({ state }) => [Transition.set(state.unlocked, true)],
    })
    const LockMachine = Machine.make({
      state: LockState,
      start: { unlocked: false },
      transitions: { Unlock },
    })

    const reached = run(
      Temporal.reach(LockMachine, s => Eq.is(s.unlocked, true), {
        bounds: { maxDepth: 2, maxInputsPerArm: 4 },
      }),
    )
    expect(reached._tag).toBe('Reached')
    if (reached._tag === 'Reached') {
      expect(reached.depth).toBe(1)
      expect(reached.state.unlocked).toBe(true)
    }
  })

  it('sets exhaustiveInputs: false when Cartesian product exceeds finiteCap', () => {
    const SmallInt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
    const PairArm = Transition.make({
      state: CounterState,
      input: Schema.Struct({ a: SmallInt }),
      supplied: { b: SmallInt },
      when: () => false,
      apply: () => [],
    })
    const PairMachine = Machine.make({
      state: CounterState,
      start: { n: 0 },
      transitions: { PairArm },
    })

    // 4 * 4 = 16 > finiteCap(6) => truncated, exhaustive: false.
    const res = run(
      Temporal.explore(PairMachine, {
        bounds: { finiteCap: 6, maxInputsPerArm: 5 },
      }),
    )
    expect(res.stats.exhaustiveInputs).toBe(false)
    expect(res.stats.inputs[0]!.exhaustive).toBe(false)
    expect(res.stats.inputs[0]!.candidates).toBe(5)
  })
})

describe('Phase 2: canonicalStateKey cycle safety and Redacted deduplication', () => {
  it('deduplicates structurally equal Redacted values without exposing plaintext secrets and handles cycles', () => {
    const ids = new Map<string, number>()
    const k1 = Temporal.canonicalStateKey(
      { label: 'x', secret: Redacted.make({ token: 'hunter2-secret' }) },
      ids,
    )
    const k2 = Temporal.canonicalStateKey(
      { label: 'x', secret: Redacted.make({ token: 'hunter2-secret' }) },
      ids,
    )
    const k3 = Temporal.canonicalStateKey(
      { label: 'x', secret: Redacted.make({ token: 'other-secret' }) },
      ids,
    )

    expect(k1).toBe(k2)
    expect(k1).not.toBe(k3)
    expect(k1).not.toContain('hunter2-secret')
    expect(k3).not.toContain('other-secret')
    expect(k1).toContain('#r0')
    expect(k3).toContain('#r1')

    // Cycle safety
    const cyclic: Record<string, unknown> = { a: 1 }
    cyclic.self = cyclic
    const kc = Temporal.canonicalStateKey(cyclic, ids)
    expect(kc).toContain('#cycle')

    // Distinguishes -0 vs 0 and Option.none vs Option.some(null) vs null
    expect(Temporal.canonicalStateKey(-0, ids)).not.toBe(Temporal.canonicalStateKey(0, ids))
    expect(Temporal.canonicalStateKey(Option.none(), ids)).not.toBe(
      Temporal.canonicalStateKey(Option.some(null), ids),
    )
    expect(Temporal.canonicalStateKey(Option.none(), ids)).not.toBe(
      Temporal.canonicalStateKey(null, ids),
    )
  })
})

describe('Phase 2: Temporal.explore, Temporal.reach, and Temporal.generate', () => {
  it('finds the shortest Witness trace (FIFO BFS) and verifies via History.verify', () => {
    // GraphMachine has S -> B1 -> BUG (depth 2) AND S -> A1 -> A2 -> A3 -> BUG (depth 4).
    // GoA is registered BEFORE GoB, so LIFO/DFS would find depth 4; BFS MUST find depth 2!
    const res = run(
      Temporal.explore(GraphMachine, {
        invariants: [s => Bool.not(Eq.is(s.phase, 'BUG'))],
        bounds: { maxDepth: 6, maxStates: 50, maxSteps: 200 },
      }),
    )

    expect(res._tag).toBe('Defect')
    if (res._tag === 'Defect') {
      expect(res.witness.entries).toHaveLength(2)
      expect(res.witness.reached).toBe(true)
      expect(res.witness.entries.map(e => e.command.arm)).toEqual(['GoB', 'GoBBug'])
      const ver = run(History.verify(GraphMachine, res.witness, History.runner, { budget: BUDGET }))
      expect(History.passed(ver)).toBe(true)
    }
  })

  it('finds 3-step StateInvariant defect and reports StartDefect at depth 0', () => {
    // 0 -> 1 -> 2 -> 3 (Invalid at step 3)
    const overflow = run(Temporal.explore(ThreeStepOverflow, { bounds: { maxDepth: 5 } }))
    expect(overflow._tag).toBe('Defect')
    if (overflow._tag === 'Defect') {
      expect(overflow.witness.claim._tag).toBe('StateInvariant')
      expect(overflow.witness.entries).toHaveLength(3)
      expect(overflow.witness.reached).toBe(true)
      const ver = run(
        History.verify(ThreeStepOverflow, overflow.witness, History.runner, { budget: BUDGET }),
      )
      expect(ver.identity).toEqual({ _tag: 'Pinned' })
      expect(ver.run._tag).toBe('Agreed')
      expect(History.passed(ver)).toBe(true)
    }

    // StartDefect when caller invariant already fails on start.
    const startFail = run(
      Temporal.explore(CounterMachine, {
        invariants: [s => Ord.gt(s.n, 0)],
      }),
    )
    expect(startFail._tag).toBe('StartDefect')
    if (startFail._tag === 'StartDefect') {
      expect(startFail.start).toEqual({ n: 0 })
      expect(startFail.invariantIndex).toBe(0)
    }
  })

  it('reports accurate deadEnds and never misreports maxDepth or maxSteps frontier states', () => {
    // Full exploration of GraphMachine (no invariants): DEAD and BUG are true dead ends.
    const full = run(Temporal.explore(GraphMachine, { bounds: { maxDepth: 6 } }))
    expect(full._tag).toBe('Unknown')
    expect(full.stats.exhausted).toBe(true)
    const deadNodes = full.stats.deadEnds.map(d => d.state.phase).sort()
    expect(deadNodes).toEqual(['BUG', 'DEAD'])
    for (const de of full.stats.deadEnds) {
      const ver = run(History.verify(GraphMachine, de.trace, History.runner, { budget: BUDGET }))
      expect(History.passed(ver)).toBe(true)
    }

    // Depth-1 cap: A1, B1, DEAD are at depth 1 === maxDepth; NONE may be reported as deadEnds!
    const shallow = run(Temporal.explore(GraphMachine, { bounds: { maxDepth: 1 } }))
    expect(shallow._tag).toBe('Unknown')
    expect(shallow.stats.exhausted).toBe(false)
    expect(shallow.stats.deadEnds).toHaveLength(0)

    // Step-capped expansion of S (only 1 step allowed): S is truncated, NOT a dead end!
    const stepCapped = run(Temporal.explore(GraphMachine, { bounds: { maxDepth: 4, maxSteps: 1 } }))
    expect(stepCapped._tag).toBe('Unknown')
    expect(stepCapped.stats.exhausted).toBe(false)
    expect(stepCapped.stats.deadEnds).toHaveLength(0)
  })

  it('deduplicates visited states in cyclic machines and reaches targets with shortest trace', () => {
    // CounterMachine with Inc(+1) and InternalReset(->0) has a cycle back to 0.
    const One = Schema.Struct({ delta: Schema.Literal(1) })
    const reached = run(
      Temporal.reach(CounterMachine, s => Eq.is(s.n, 3), {
        assumptions: {
          arms: [Temporal.narrow(CounterMachine.transitions.Inc, { input: One })],
        },
        bounds: { maxDepth: 5, maxStates: 20, maxSteps: 200 },
      }),
    )
    expect(reached._tag).toBe('Reached')
    if (reached._tag === 'Reached') {
      expect(reached.depth).toBe(3)
      expect(reached.history.entries).toHaveLength(3)
      expect(reached.history.assumptions['input.Inc']).toBeDefined()
      const ver = run(
        History.verify(CounterMachine, reached.history, History.runner, { budget: BUDGET }),
      )
      expect(History.passed(ver)).toBe(true)
    }

    // Full exploration of cyclic machine with n in [0..10] visits exactly 11 states (not exponential).
    const full = run(
      Temporal.explore(CounterMachine, {
        assumptions: {
          arms: [Temporal.narrow(CounterMachine.transitions.Inc, { input: One })],
        },
        bounds: { maxDepth: 12, maxStates: 50, maxSteps: 200 },
      }),
    )
    expect(full.stats.statesVisited).toBe(11)
    expect(full.stats.exhausted).toBe(true)
  })

  it('generates edge-covering and seeded scenarios that verify cleanly via History.verify', () => {
    const suite = run(
      Temporal.generate(GraphMachine, {
        seed: 42,
        scenarios: 6,
        maxLength: 5,
        refusedRatio: 0.4,
        bounds: { maxDepth: 5, maxStates: 50, maxSteps: 300 },
      }),
    )

    expect(suite.histories.length).toBeGreaterThanOrEqual(7)
    expect(suite.reached.admitted).toBeGreaterThan(0)
    expect(Object.values(suite.reached.refused).reduce((a, b) => a + b, 0)).toBeGreaterThan(0)
    expect(Option.isSome(suite.phaseCoverage)).toBe(true)
    if (Option.isSome(suite.phaseCoverage)) {
      expect(suite.phaseCoverage.value.covered.length).toBe(suite.phaseCoverage.value.total)
      expect(suite.phaseCoverage.value.uncovered).toHaveLength(0)
    }

    for (const h of suite.histories) {
      const ver = run(History.verify(GraphMachine, h, History.runner, { budget: BUDGET }))
      expect(History.passed(ver)).toBe(true)
    }
  })

  it('supports Opaque arms and History.Foreign during exploration', () => {
    const OpaqueState = Schema.Struct({ x: Schema.Int })
    const OpaqueInc = Transition.opaque({
      name: 'OpaqueInc',
      state: OpaqueState,
      input: Empty,
      reads: ({ state }) => [state.x],
      writes: ({ state }) => [state.x],
      run: s => ({ x: s.x + 1 }),
    })
    const OpaqueMachine = Machine.make({
      state: OpaqueState,
      start: { x: 0 },
      transitions: { OpaqueInc },
    })

    const opRes = run(
      Temporal.reach(OpaqueMachine, s => Eq.is(s.x, 2), { bounds: { maxDepth: 4 } }),
    )
    expect(opRes._tag).toBe('Reached')
    if (opRes._tag === 'Reached') {
      const ver = run(
        History.verify(OpaqueMachine, opRes.history, History.runner, { budget: BUDGET }),
      )
      expect(ver.run._tag).toBe('Agreed')
      expect(ver.identity._tag).toBe('Unknown')
    }

    const fRes = run(
      Temporal.reach(ForeignMachine, s => Eq.is(s.v, 8), { bounds: { maxDepth: 5 } }).pipe(
        Effect.provide(ForeignLayer),
      ),
    )
    expect(fRes._tag).toBe('Reached')
    if (fRes._tag === 'Reached') {
      expect(fRes.depth).toBe(3)
      const ver = run(
        History.verify(ForeignMachine, fRes.history, History.runner, { budget: BUDGET }).pipe(
          Effect.provide(ForeignLayer),
        ),
      )
      expect(History.passed(ver)).toBe(true)
    }
  })
})

describe('Temporal.generate and Temporal.reach refuse invariants (explore owns them)', () => {
  // The invariant GraphMachine breaks: explore reports it; generate and reach have no
  // defect channel, so an option they would ignore is refused instead.
  const noBug: NonNullable<Temporal.ExploreOptions<typeof GraphMachine>['invariants']> = [
    s => Bool.not(Eq.is(s.phase, 'BUG')),
  ]
  const bounds = { maxDepth: 6, maxStates: 50, maxSteps: 200 }

  it.each([
    ['generate', (o: object) => Temporal.generate(GraphMachine, o)],
    ['reach', (o: object) => Temporal.reach(GraphMachine, s => Eq.is(s.phase, 'DEAD'), o)],
  ])('%s throws on a JS caller passing invariants', (name, call) => {
    expect(() => call({ invariants: noBug, bounds })).toThrow(
      new RegExp(`Temporal\.${name}: invariants`),
    )
    expect(() => call({ bounds })).not.toThrow()
  })

  it('explore still reports the same invariant as a Defect', () => {
    expect(run(Temporal.explore(GraphMachine, { invariants: noBug, bounds }))._tag).toBe('Defect')
  })
})
