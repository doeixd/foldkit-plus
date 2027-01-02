import * as Path from '../src/path.js'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import { evalNode } from '../src/ops/eval.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import * as Machine from '../src/machine.js'
import * as Temporal from '../src/temporal.js'
import * as Transition from '../src/transition.js'

const BUDGET: History.VerifyBudget = { steps: 200, evaluations: 200 }
const DECODE_OPTS: History.DecodeOptions = { maxBytes: 200_000, maxDepth: 32 }

const run = <A, E>(eff: Effect.Effect<A, E>): A => Effect.runSync(eff)

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const Empty = Schema.Struct({})

const AccumState = Schema.Struct({
  total: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  noise: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  tag: Schema.String,
  note: Schema.Option(Schema.String),
  items: Schema.Array(Schema.Int),
})

const Add = Transition.make({
  state: AccumState,
  input: Schema.Struct({
    amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    tag: Schema.String.check(Schema.isMinLength(2)),
    note: Schema.Option(Schema.String),
    items: Schema.Array(Schema.Int),
  }),
  supplied: {
    bonus: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 })),
  },
  when: ({ state, input, supplied }) =>
    Ord.lte(Num.add(Num.add(state.total, input.amount), supplied.bonus), 100),
  apply: ({ state, input, supplied }) => [
    Transition.set(state.total, Num.add(Num.add(state.total, input.amount), supplied.bonus)),
    Transition.set(state.tag, input.tag),
    Transition.set(state.note, input.note),
    Transition.set(state.items, input.items),
  ],
})

const Noop = Transition.make({
  state: AccumState,
  input: Empty,
  when: ({ state }) => Ord.lt(state.noise, 100),
  apply: ({ state }) => [Transition.set(state.noise, Num.add(state.noise, 1))],
})

const AccumMachine = Machine.make({
  state: AccumState,
  start: { total: 0, noise: 0, tag: '', note: Option.none(), items: [] },
  transitions: { Add, Noop },
})

// Machine with a reachable overflow defect on step 3.
const OverflowState = Schema.Struct({
  step: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  noise: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
})

const Advance = Transition.make({
  state: OverflowState,
  input: Empty,
  when: () => true,
  apply: ({ state }) => [Transition.set(state.step, Num.add(state.step, 1))],
})

const BumpNoise = Transition.make({
  state: OverflowState,
  input: Empty,
  when: ({ state }) => Ord.lt(state.noise, 10),
  apply: ({ state }) => [Transition.set(state.noise, Num.add(state.noise, 1))],
})

const OverflowMachine = Machine.make({
  state: OverflowState,
  start: { step: 0, noise: 0 },
  transitions: { Advance, BumpNoise },
})

// Two-counter inductiveness machine (§6 walkthrough):
// x, y in 0..5, start (0,0), Step increments both, invariant: x === 2 => y === 2.
const TwoCounterBase = Schema.Struct({
  x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  y: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
})
const TwoCounterState = TwoCounterBase.pipe(
  Expr.refine(s => Bool.or(Eq.isNot(s.x, 2), Eq.is(s.y, 2))),
)
const StepCounters = Transition.make({
  state: TwoCounterState,
  input: Empty,
  when: ({ state }) => Bool.and(Ord.lt(state.x, 5), Ord.lt(state.y, 5)),
  apply: ({ state }) => [
    Transition.set(state.x, Num.add(state.x, 1)),
    Transition.set(state.y, Num.add(state.y, 1)),
  ],
})
const TwoCounterMachine = Machine.make({
  state: TwoCounterState,
  start: { x: 0, y: 0 },
  transitions: { Step: StepCounters },
})

// Machine with Redacted field and an unreached counterexample.
const SecretBase = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  status: Schema.Literals(['idle', 'active', 'bad']),
  token: Schema.Option(Schema.Redacted(Schema.String)),
})
const SecretState = SecretBase.pipe(
  Expr.refine(s => Bool.or(Eq.isNot(s.status, 'bad'), Eq.is(s.count, 0))),
)
const SecretStep = Transition.make({
  state: SecretState,
  input: Schema.Struct({
    token: Schema.Option(Schema.Redacted(Schema.String)),
  }),
  when: ({ state }) => Ord.lt(state.count, 2),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, 1)),
    Transition.set(state.token, input.token),
  ],
})
const SecretMachine = Machine.make({
  state: SecretState,
  start: { count: 0, status: 'idle', token: Option.none() },
  transitions: { Step: SecretStep },
})

// Machine with ordered pair (lo <= hi) and observed pairs.
const PairBase = Schema.Struct({
  lo: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  hi: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  mode: Schema.Literals(['a', 'b', 'c']),
})
const PairState = PairBase.pipe(Expr.refine(s => Ord.lte(s.lo, 4)))
const PairInc = Transition.make({
  state: PairState,
  input: Empty,
  when: ({ state }) => Ord.lt(state.hi, 3),
  apply: ({ state }) => [
    Transition.set(state.lo, Num.add(state.lo, 1)),
    Transition.set(state.hi, Num.add(state.hi, 1)),
  ],
})
const PairMachine = Machine.make({
  state: PairState,
  start: { lo: 0, hi: 1, mode: 'a' },
  transitions: { Inc: PairInc },
})

// Recursive Schema.Suspend state for cycle-safety testing.
interface TreeNode {
  readonly val: number
  readonly next?: TreeNode
}
const TreeNodeSchema: Schema.Schema<TreeNode> = Schema.Struct({
  val: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  next: Schema.optionalKey(Schema.suspend(() => TreeNodeSchema)),
})
const RecBump = Transition.make({
  state: TreeNodeSchema,
  input: Empty,
  when: ({ state }) => Ord.lt(state.val, 2),
  apply: ({ state }) => [Transition.set(state.val, Num.add(state.val, 1))],
})
const RecursiveMachine = Machine.make({
  state: TreeNodeSchema,
  start: { val: 0 },
  transitions: { Bump: RecBump },
})

// ---------------------------------------------------------------------------
// Phase 3: Temporal.shrink
// ---------------------------------------------------------------------------

describe('Temporal.shrink (Phase 3)', () => {
  it('Phase 1: binary-searches for the shortest failing prefix of a Generated history', () => {
    const cmdAdd = {
      _tag: 'Sent' as const,
      arm: 'Add' as const,
      input: { amount: 5, tag: 'ab', note: Option.none(), items: [] },
      supplied: { bonus: 0 },
    }
    const cmdNoop = { _tag: 'Sent' as const, arm: 'Noop' as const, input: {}, supplied: {} }
    // 10 entries: first 2 Add reach total=10, followed by 8 Noop tail entries.
    const cmds = [
      cmdAdd,
      cmdAdd,
      cmdNoop,
      cmdNoop,
      cmdNoop,
      cmdNoop,
      cmdNoop,
      cmdNoop,
      cmdNoop,
      cmdNoop,
    ]
    const history = run(
      History.generated(AccumMachine, Option.getOrThrow(AccumMachine.start), cmds, {
        seed: 1,
        bounds: { maxDepth: 10 },
        assumptions: { mode: 'host' },
      }),
    )

    const shrunk = run(
      Temporal.shrink(AccumMachine, history, candidate =>
        Effect.sync(() => {
          const finalState = Result.getOrThrow(History.replay(AccumMachine, candidate))
          return finalState.total >= 10
        }),
      ),
    )

    expect(shrunk.originalEntries).toBe(10)
    expect(shrunk.shrunkEntries).toBe(2)
    expect(shrunk.history.entries.length).toBe(2)
    expect(shrunk.exhausted).toBe(false)

    // Must verify and round-trip through adopt + encode + decode.
    const verified = run(
      History.verify(AccumMachine, shrunk.history, History.runner, {
        budget: BUDGET,
      }),
    )
    expect(History.passed(verified)).toBe(true)

    const authored = Result.getOrThrow(History.adopt(shrunk.history))
    const json = run(History.encode(AccumMachine, authored))
    const decoded = run(History.decode(AccumMachine, json, DECODE_OPTS))
    const reVerified = run(
      History.verify(AccumMachine, decoded, History.runner, { budget: BUDGET }),
    )
    expect(History.passed(reVerified)).toBe(true)
  })

  it('Phase 2: ddmin deletes interleaved noise entries from a Witness history', () => {
    const adv = { _tag: 'Sent' as const, arm: 'Advance' as const, input: {}, supplied: {} }
    const noise = { _tag: 'Sent' as const, arm: 'BumpNoise' as const, input: {}, supplied: {} }
    // Noise entries interleaved before and between the 3 Advance steps that overflow step > 2.
    const cmds = [noise, noise, adv, noise, noise, adv, noise, adv]
    const witness = run(
      History.witnessTrace(
        OverflowMachine,
        Option.getOrThrow(OverflowMachine.start),
        cmds,
        { _tag: 'StateInvariant', at: [{ _tag: 'Field', name: 'step' }], origin: 'Write' },
        { reached: true },
      ),
    )

    const shrunk = run(Temporal.shrink(OverflowMachine, witness, () => Effect.succeed(true)))

    expect(shrunk.originalEntries).toBe(8)
    expect(shrunk.shrunkEntries).toBe(3)
    expect(shrunk.history._tag).toBe('Witness')
    expect(shrunk.history.reached).toBe(true)
    expect(shrunk.history.start).toEqual({ step: 0, noise: 0 })
    expect(shrunk.history.entries.map(e => e.command.arm)).toEqual([
      'Advance',
      'Advance',
      'Advance',
    ])

    const verified = run(
      History.verify(OverflowMachine, shrunk.history, History.runner, {
        budget: BUDGET,
      }),
    )
    expect(History.passed(verified)).toBe(true)
  })

  it('Phase 3: preserveStart defaults to true, and preserveStart: false advances start to 1-step witness', () => {
    const adv = { _tag: 'Sent' as const, arm: 'Advance' as const, input: {}, supplied: {} }
    const witness = run(
      History.witnessTrace(
        OverflowMachine,
        Option.getOrThrow(OverflowMachine.start),
        [adv, adv, adv],
        { _tag: 'StateInvariant', at: [{ _tag: 'Field', name: 'step' }], origin: 'Write' },
        { reached: true },
      ),
    )

    // Default preserveStart: true keeps start at { step: 0, noise: 0 } and reached: true.
    const kept = run(Temporal.shrink(OverflowMachine, witness, () => Effect.succeed(true)))
    expect(kept.shrunkEntries).toBe(3)
    expect(kept.history.start).toEqual({ step: 0, noise: 0 })
    expect(kept.history.reached).toBe(true)

    // preserveStart: false advances start to { step: 2, noise: 0 } and shrinks to 1 step (reached: false).
    const advanced = run(
      Temporal.shrink(OverflowMachine, witness, () => Effect.succeed(true), {
        preserveStart: false,
      }),
    )
    expect(advanced.shrunkEntries).toBe(1)
    expect(advanced.history.start).toEqual({ step: 2, noise: 0 })
    expect(advanced.history.reached).toBe(false)

    const verified = run(
      History.verify(OverflowMachine, advanced.history, History.runner, {
        budget: BUDGET,
      }),
    )
    expect(History.passed(verified)).toBe(true)
  })

  it('Phase 4: lazily shrinks Schema-valid input & supplied values while keeping Redacted atomic', () => {
    const cmd = {
      _tag: 'Sent' as const,
      arm: 'Add' as const,
      input: {
        amount: 37,
        tag: 'hello-world-long-tag',
        note: Option.some('some-long-note'),
        items: [9, 8, 7, 6],
      },
      supplied: { bonus: 15 },
    }
    const history = run(
      History.generated(AccumMachine, Option.getOrThrow(AccumMachine.start), [cmd], {
        seed: 1,
        bounds: { maxDepth: 4 },
        assumptions: { mode: 'host' },
      }),
    )

    // Fails whenever total >= 10 (Add requires amount >= 1, tag.length >= 2, bonus >= 0).
    const shrunk = run(
      Temporal.shrink(AccumMachine, history, candidate =>
        Effect.sync(() => {
          const finalState = Result.getOrThrow(History.replay(AccumMachine, candidate))
          return finalState.total >= 10
        }),
      ),
    )

    expect(shrunk.shrunkEntries).toBe(1)
    const finalCmd = shrunk.history.entries[0]!.command
    expect(finalCmd.arm).toBe('Add')
    if (finalCmd.arm === 'Add') {
      // Total shrunk down to exactly 10 (amount shrunk to 1, bonus shrunk to 9).
      expect(finalCmd.input.amount + finalCmd.supplied.bonus).toBe(10)
      expect(finalCmd.input.amount).toBe(1)
      expect(finalCmd.supplied.bonus).toBe(9)
      // String shrunk to minLength (2), Option shrunk to None, Array shrunk to [].
      expect(finalCmd.input.tag.length).toBe(2)
      expect(Option.isNone(finalCmd.input.note)).toBe(true)
      expect(finalCmd.input.items).toEqual([])
    }

    // Verify exact ObservedWrites on the shrunk history.
    const verified = run(
      History.verify(AccumMachine, shrunk.history, History.runner, {
        budget: BUDGET,
      }),
    )
    expect(History.passed(verified)).toBe(true)
  })

  it('Phase 4: keeps Redacted values atomic and never mutates them', () => {
    const secret = Redacted.make('top-secret-value-123')
    const cmd = {
      _tag: 'Sent' as const,
      arm: 'Step' as const,
      input: { token: Option.some(secret) },
      supplied: {},
    }
    const history = run(
      History.generated(SecretMachine, Option.getOrThrow(SecretMachine.start), [cmd], {
        seed: 1,
        bounds: { maxDepth: 2 },
        assumptions: { mode: 'host' },
      }),
    )

    // Predicate requires token to stay Option.some(...)
    const shrunk = run(
      Temporal.shrink(SecretMachine, history, candidate =>
        Effect.sync(() => {
          const finalState = Result.getOrThrow(History.replay(SecretMachine, candidate))
          return Option.isSome(finalState.token)
        }),
      ),
    )

    expect(shrunk.shrunkEntries).toBe(1)
    const tok = shrunk.history.entries[0]!.command.input.token
    expect(Option.isSome(tok)).toBe(true)
    if (Option.isSome(tok)) {
      expect(Redacted.value(tok.value)).toBe('top-secret-value-123')
    }
  })

  it('enforces maxShrinkSteps budget including WitnessError rebuild attempts and validates bounds', () => {
    expect(() =>
      Temporal.shrink(OverflowMachine, {} as never, () => Effect.succeed(true), {
        maxShrinkSteps: -1,
      }),
    ).toThrow(/maxShrinkSteps/)
    expect(() =>
      Temporal.shrink(OverflowMachine, {} as never, () => Effect.succeed(true), {
        maxShrinkSteps: 1.5,
      }),
    ).toThrow(/maxShrinkSteps/)

    const adv = { _tag: 'Sent' as const, arm: 'Advance' as const, input: {}, supplied: {} }
    const noise = { _tag: 'Sent' as const, arm: 'BumpNoise' as const, input: {}, supplied: {} }
    const witness = run(
      History.witnessTrace(
        OverflowMachine,
        Option.getOrThrow(OverflowMachine.start),
        [noise, adv, noise, adv, noise, adv],
        { _tag: 'StateInvariant', at: [{ _tag: 'Field', name: 'step' }], origin: 'Write' },
        { reached: true },
      ),
    )

    // With maxShrinkSteps = 2, even failed WitnessError rebuilds consume budget.
    const limited = run(
      Temporal.shrink(OverflowMachine, witness, () => Effect.succeed(true), {
        maxShrinkSteps: 2,
      }),
    )
    expect(limited.stepsUsed).toBe(2)
    expect(limited.exhausted).toBe(true)

    // maxShrinkSteps = 0 does zero work and marks exhausted if shrinking was attempted.
    const zero = run(
      Temporal.shrink(OverflowMachine, witness, () => Effect.succeed(true), {
        maxShrinkSteps: 0,
      }),
    )
    expect(zero.stepsUsed).toBe(0)
    expect(zero.shrunkEntries).toBe(6)
    expect(zero.exhausted).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Phase 4: Temporal.diagnose
// ---------------------------------------------------------------------------

describe('Temporal.diagnose (Phase 4)', () => {
  it('Two-counter walkthrough: classifies unreached counterexample as NotInductive with x == y candidate', () => {
    const proof: Temporal.ProofReportInput<'Step'> = {
      entries: [
        {
          tag: 'Step',
          status: 'refuted',
          witness: Option.some({
            before: { x: 1, y: 0 },
            input: {},
            after: { x: 2, y: 1 },
            violated: ['TwoAtTwo'],
          }),
        },
      ],
    }

    const report = run(Temporal.diagnose(TwoCounterMachine, proof))
    expect(report.stats.statesVisited).toBe(6)
    expect(report.stats.exhausted).toBe(true)
    expect(report.stats.exhaustiveInputs).toBe(true)
    expect(report.arms.length).toBe(1)

    const diag = report.arms[0]!
    expect(diag._tag).toBe('NotInductive')
    if (diag._tag === 'NotInductive') {
      expect(diag.arm).toBe('Step')
      expect(diag.witness.reached).toBe(false)
      expect(diag.witness.entries.length).toBe(1)
      expect(diag.before).toEqual({ x: 1, y: 0 })

      // The 1-step witness must verify via History.verify.
      const verified = run(
        History.verify(TwoCounterMachine, diag.witness, History.runner, {
          budget: BUDGET,
        }),
      )
      expect(History.passed(verified)).toBe(true)

      // Must synthesize FieldPair(relation: 'equal') for x == y with 6 observed pairs.
      const eqPair = diag.candidates.find(c => c._tag === 'FieldPair' && c.relation === 'equal')
      expect(eqPair).toBeDefined()
      if (eqPair && eqPair._tag === 'FieldPair') {
        expect(eqPair.left).toEqual(['x'])
        expect(eqPair.right).toEqual(['y'])
        expect(eqPair.pairs.length).toBe(6)
        expect(Option.isSome(eqPair.expr)).toBe(true)
        if (Option.isSome(eqPair.expr)) {
          expect(evalNode(Path.nodeOf(eqPair.expr.value), { x: 0, y: 0 })).toBe(true)
          expect(evalNode(Path.nodeOf(eqPair.expr.value), { x: 1, y: 0 })).toBe(false)
        }
      }
    }

    const formatted = report.format()
    expect(formatted).toContain('NOT INDUCTIVE Step')
    expect(formatted).toContain('unreachable (exhaustive walk)')
    expect(formatted).toContain('x == y')
  })

  it('classifies reachable counterexample as Defect with reached: true', () => {
    const proof: Temporal.ProofReportInput<'Advance' | 'BumpNoise'> = {
      entries: [
        { tag: 'BumpNoise', status: 'proved', witness: Option.none() },
        {
          tag: 'Advance',
          status: 'refuted',
          witness: Option.some({
            before: { step: 2, noise: 0 },
            input: {},
            after: { step: 3, noise: 0 },
            violated: ['step <= 2'],
          }),
        },
      ],
    }

    const report = run(Temporal.diagnose(OverflowMachine, proof))
    expect(report.arms.length).toBe(1)
    const diag = report.arms[0]!
    expect(diag._tag).toBe('Defect')
    if (diag._tag === 'Defect') {
      expect(diag.arm).toBe('Advance')
      expect(diag.witness.reached).toBe(true)
      expect(diag.witness.entries.length).toBe(3)
      const verified = run(
        History.verify(OverflowMachine, diag.witness, History.runner, {
          budget: BUDGET,
        }),
      )
      expect(History.passed(verified)).toBe(true)
    }

    expect(report.format()).toContain('DEFECT Advance')
  })

  it('classifies non-replaying solver counterexamples as Unreplayed (Rule 24)', () => {
    const proof: Temporal.ProofReportInput<'Step'> = {
      entries: [
        {
          tag: 'Step',
          status: 'refuted',
          witness: Option.some({
            // Step from (0, 0) is admitted to (1, 1) and violates nothing!
            before: { x: 0, y: 0 },
            input: {},
            after: { x: 1, y: 1 },
            violated: ['bogus'],
          }),
        },
      ],
    }

    const report = run(Temporal.diagnose(TwoCounterMachine, proof))
    expect(report.arms.length).toBe(1)
    expect(report.arms[0]!._tag).toBe('Unreplayed')
    expect(report.format()).toContain('UNREPLAYED Step')

    // Missing witness also classifies as Unreplayed.
    const noWitnessReport = run(
      Temporal.diagnose(TwoCounterMachine, {
        entries: [{ tag: 'Step', status: 'refuted', witness: Option.none() }],
      }),
    )
    expect(noWitnessReport.arms[0]!._tag).toBe('Unreplayed')
  })

  it('synthesizes NumericRange, ObservedValues (Eq.oneOf), and FieldPair (lte) candidates', () => {
    // PairMachine reaches (0,1,'a'), (1,2,'a'), (2,3,'a').
    // Counterexample at before = { lo: 4, hi: 2, mode: 'c' } breaks LoCap when Inc? Wait:
    // Inc guard is hi < 3, so at hi = 2, Inc writes lo = 5 (> 4 -> LoCap violated!).
    const proof: Temporal.ProofReportInput<'Inc'> = {
      entries: [
        {
          tag: 'Inc',
          status: 'refuted',
          witness: Option.some({
            before: { lo: 4, hi: 2, mode: 'c' },
            input: {},
            after: { lo: 5, hi: 3, mode: 'c' },
            violated: ['LoCap'],
          }),
        },
      ],
    }

    const report = run(Temporal.diagnose(PairMachine, proof))
    expect(report.arms.length).toBe(1)
    const diag = report.arms[0]!
    expect(diag._tag).toBe('NotInductive')
    if (diag._tag === 'NotInductive') {
      const numRange = diag.candidates.find(
        c => c._tag === 'NumericRange' && c.field.join('.') === 'lo',
      )
      expect(numRange).toBeDefined()
      if (numRange && numRange._tag === 'NumericRange') {
        expect(numRange.min).toBe(0)
        expect(numRange.max).toBe(2)
        expect(evalNode(Path.nodeOf(numRange.expr), { lo: 1, hi: 2, mode: 'a' })).toBe(true)
        expect(evalNode(Path.nodeOf(numRange.expr), { lo: 4, hi: 2, mode: 'c' })).toBe(false)
      }

      const obsMode = diag.candidates.find(
        c => c._tag === 'ObservedValues' && c.field.join('.') === 'mode',
      )
      expect(obsMode).toBeDefined()
      if (obsMode && obsMode._tag === 'ObservedValues') {
        expect(obsMode.values).toEqual(['a'])
        expect(Option.isSome(obsMode.expr)).toBe(true)
        if (Option.isSome(obsMode.expr)) {
          expect(evalNode(Path.nodeOf(obsMode.expr.value), { lo: 0, hi: 1, mode: 'a' })).toBe(true)
          expect(evalNode(Path.nodeOf(obsMode.expr.value), { lo: 4, hi: 2, mode: 'c' })).toBe(false)
        }
      }

      const ltePair = diag.candidates.find(c => c._tag === 'FieldPair' && c.relation === 'lte')
      expect(ltePair).toBeDefined()
      if (ltePair && ltePair._tag === 'FieldPair') {
        expect(ltePair.left).toEqual(['lo'])
        expect(ltePair.right).toEqual(['hi'])
        expect(Option.isSome(ltePair.expr)).toBe(true)
        if (Option.isSome(ltePair.expr)) {
          expect(evalNode(Path.nodeOf(ltePair.expr.value), { lo: 0, hi: 1, mode: 'a' })).toBe(true)
          expect(evalNode(Path.nodeOf(ltePair.expr.value), { lo: 4, hi: 2, mode: 'c' })).toBe(false)
        }
      }
    }
  })

  it('excludes Redacted fields from CandidateFacts and redacts DiagnosisReport.format()', () => {
    const secretVal = 'super-secret-token-xyz-999'
    const proof: Temporal.ProofReportInput<'Step'> = {
      entries: [
        {
          tag: 'Step',
          status: 'refuted',
          witness: Option.some({
            // status: 'bad', count: 0 is valid, Step increments count -> 1 violating NoBadNonZero.
            before: {
              count: 0,
              status: 'bad',
              token: Option.some(Redacted.make(secretVal)),
            },
            input: { token: Option.none() },
            after: { count: 1, status: 'bad', token: Option.none() },
            violated: ['NoBadNonZero'],
          }),
        },
      ],
    }

    const report = run(
      Temporal.diagnose(SecretMachine, proof, {
        bounds: { maxDepth: 1 },
      }),
    )
    expect(report.arms.length).toBe(1)
    const diag = report.arms[0]!
    expect(diag._tag).toBe('NotInductive')
    if (diag._tag === 'NotInductive') {
      // No CandidateFact may reference the redacted `token` field.
      for (const c of diag.candidates) {
        if (c._tag === 'FieldPair') {
          expect(c.left).not.toContain('token')
          expect(c.right).not.toContain('token')
        } else {
          expect(c.field).not.toContain('token')
        }
        expect(c.summary).not.toContain(secretVal)
      }
    }

    const text = report.format()
    expect(text).not.toContain(secretVal)
    expect(text).toContain(History.WIRE_REDACTED_ID)
    // Since maxDepth: 1 truncated BFS, format() must say "not reached within bounds".
    expect(text).toContain('not reached within bounds')
  })

  it('handles recursive Schema.Suspend states safely and validates diagnose bounds', () => {
    expect(() =>
      Temporal.diagnose(RecursiveMachine, { entries: [] }, { maxObservedValues: 0 }),
    ).toThrow(/maxObservedValues/)
    expect(() => Temporal.diagnose(RecursiveMachine, { entries: [] }, { maxPathDepth: 0 })).toThrow(
      /maxPathDepth/,
    )

    const proof: Temporal.ProofReportInput<'Bump'> = {
      entries: [
        {
          tag: 'Bump',
          status: 'refuted',
          witness: Option.some({
            before: { val: 4 },
            input: {},
            after: { val: 5 },
            violated: ['ValCap'],
          }),
        },
      ],
    }
    const invReport = run(
      Temporal.diagnose(RecursiveMachine, proof, {
        maxPathDepth: 4,
        maxFields: 16,
      }),
    )
    expect(invReport.arms.length).toBe(1)
    expect(invReport.arms[0]!._tag).toBe('Unreplayed')

    const RecAlwaysBump = Transition.make({
      state: TreeNodeSchema,
      input: Empty,
      when: ({ state }) => Eq.isNot(state.val, 2),
      apply: ({ state }) => [Transition.set(state.val, Num.add(state.val, 1))],
    })
    const RecFailMachine = Machine.make({
      state: TreeNodeSchema,
      start: { val: 0 },
      transitions: { Bump: RecAlwaysBump },
    })
    const recDiag = run(
      Temporal.diagnose(RecFailMachine, {
        entries: [
          {
            tag: 'Bump',
            status: 'refuted',
            witness: Option.some({
              before: { val: 4 },
              input: {},
              after: { val: 5 },
              violated: ['ValCap'],
            }),
          },
        ],
      }),
    )
    expect(recDiag.arms[0]!._tag).toBe('NotInductive')
    if (recDiag.arms[0]!._tag === 'NotInductive') {
      expect(recDiag.arms[0]!.candidates.some(c => c._tag === 'NumericRange')).toBe(true)
    }
  })
})
