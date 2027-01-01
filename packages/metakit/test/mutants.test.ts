import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Num,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
} from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import {
  CalibrationOutcome,
  EXPR_MUTANT_KINDS,
  GeneratedMutant,
  MutantKiller,
  MutantLocation,
  MutantStatus,
  calibrateLawRuns,
  checkExprMutants,
  checkMachineMutants,
  checkTransitionMutants,
  mutantsOfExpr,
  mutantsOfMachine,
  mutantsOfTransition,
  proveExprEquivalent,
  proveTransitionEquivalent,
  sameOutcome,
} from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import * as Verdict from '../src/verdict.js'
import { executeModule, type Module } from '../src/compileJs.js'
import { writeSafetyGoals } from '../src/mutantEquivalenceGoals.js'
import { shapeOf } from '../src/prove/readers.js'

/** `answer` is Unknown, and for the cause the test names: another guard's Unknown is not evidence of this one. */
const expectUnknown = (answer: { readonly _tag: string }, cause: string): void => {
  expect(answer).toMatchObject({ _tag: 'Unknown', reason: expect.stringContaining(cause) })
}

const BUDGET: History.VerifyBudget = { steps: 100, evaluations: 500 }

// ── Fixtures ────────────────────────────────────────────────────────────────

const DialogState = Schema.Struct({
  open: Schema.Boolean,
  title: Schema.String,
})

const DialogMachine = Machine.make({
  state: DialogState,
  start: { open: false, title: 'Welcome' },
  transitions: {
    openDialog: Transition.make({
      state: DialogState,
      input: Schema.Struct({ title: Schema.String }),
      when: ({ state }) => Bool.not(state.open),
      apply: ({ state, input }) => [
        Transition.set(state.open, true),
        Transition.set(state.title, input.title),
      ],
      emits: ({ input }) => [Transition.emit('Opened', { title: input.title })],
    }),
    closeDialog: Transition.make({
      state: DialogState,
      input: Schema.Struct({}),
      when: ({ state }) => state.open,
      apply: ({ state }) => [Transition.set(state.open, false)],
      emits: () => [Transition.emit('Closed', {})],
    }),
  },
})

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const PosInt = Schema.Int.check(Schema.isGreaterThan(0))

const BankState = Schema.Struct({
  from: NonNegInt,
  to: NonNegInt,
  active: Schema.Boolean,
})

const BankMachine = Machine.make({
  state: BankState,
  start: { from: 100, to: 0, active: true },
  transitions: {
    transfer: Transition.make({
      state: BankState,
      input: Schema.Struct({ amount: PosInt }),
      when: ({ state, input }) => Bool.and(state.active, Ord.gte(state.from, input.amount)),
      apply: ({ state, input }) => [
        Transition.set(state.from, Num.sub(state.from, input.amount)),
        Transition.set(state.to, Num.add(state.to, input.amount)),
      ],
      emits: ({ input }) => [Transition.emit('Transferred', { amount: input.amount })],
      ensures: ({ state, next }) =>
        Eq.is(Num.add(next.from, next.to), Num.add(state.from, state.to)),
    }),
    freeze: Transition.make({
      state: BankState,
      input: Schema.Struct({}),
      when: ({ state }) => state.active,
      apply: ({ state }) => [Transition.set(state.active, false)],
    }),
  },
})

// ── Phase 1: Pure Generators ────────────────────────────────────────────────

describe('mutantsOfExpr', () => {
  it('generates all 13 expression mutant kinds across operators', () => {
    const Env = Schema.Struct({
      a: Schema.Boolean,
      b: Schema.Boolean,
      x: Schema.Int,
      y: Schema.Int,
      opt: Schema.NullOr(Schema.Int),
      tag: Schema.Literals(['one', 'two']),
      s: Schema.String,
    })
    const p = Path.from(Env)
    const exprs: ReadonlyArray<Expr.Expr<typeof Env.Type, unknown>> = [
      Bool.and(p.a, Bool.or(p.b, Bool.not(p.a))),
      Ord.lt(p.x, 10),
      Str.gte(p.s, 'a'),
      Eq.is(p.x, p.y),
      Num.add(
        Num.mul(p.x, 2),
        Num.neg(Num.div(p.y, 3, { rounding: 'toward-zero', onZero: 'refuse' })),
      ),
      Expr.when(p.a, { then: p.x, else: p.y }),
      Opt.getOrElse(p.opt, 5),
      Opt.isNone(p.opt),
      Expr.match(p.tag, { one: 1, two: 2 }),
    ]
    const seen = new Set<string>()
    for (const e of exprs) {
      const set = mutantsOfExpr(e)
      for (const m of set.mutants) {
        expect(GeneratedMutant.$is('Mutant')(m)).toBe(true)
        seen.add(m.kind)
      }
    }
    for (const kind of EXPR_MUTANT_KINDS) {
      expect(seen.has(kind), `expected kind ${kind} to be generated`).toBe(true)
    }
  })

  it('mutates num.mul to 4-arg num.div and 4-arg num.div to 2-arg num.mul', () => {
    const Env = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const p = Path.from(Env)

    const mulSet = mutantsOfExpr(Num.mul(p.x, p.y), { kinds: ['swap-arithmetic'] })
    expect(mulSet.mutants).toHaveLength(1)
    const mulMut = mulSet.mutants[0]!
    expect(GeneratedMutant.$is('Mutant')(mulMut)).toBe(true)
    if (GeneratedMutant.$is('Mutant')(mulMut)) {
      const node = Path.nodeOf(mulMut.definition)
      expect(Node.$is('Call')(node)).toBe(true)
      if (Node.$is('Call')(node)) {
        expect(node.op.id).toBe('num.div')
        expect(node.args).toHaveLength(4)
      }
      expect(Expr.eval(mulMut.definition, { x: 7, y: 2 })).toBe(3)
    }

    const divSet = mutantsOfExpr(Num.div(p.x, p.y, { rounding: 'toward-zero', onZero: 'refuse' }), {
      kinds: ['swap-arithmetic'],
    })
    expect(divSet.mutants).toHaveLength(1)
    const divMut = divSet.mutants[0]!
    if (GeneratedMutant.$is('Mutant')(divMut)) {
      const node = Path.nodeOf(divMut.definition)
      expect(Node.$is('Call')(node)).toBe(true)
      if (Node.$is('Call')(node)) {
        expect(node.op.id).toBe('num.mul')
        expect(node.args).toHaveLength(2)
      }
      expect(Expr.eval(divMut.definition, { x: 7, y: 2 })).toBe(14)
    }
  })

  it('traverses Node.Rows (where & value) and skips structural metadata literals', () => {
    const Env = Schema.Struct({
      items: Schema.Array(Schema.Struct({ price: Schema.Int })),
      tag: Schema.Literals(['a', 'b']),
      x: Schema.Int,
    })
    const p = Path.from(Env)
    const rowsExpr = Arr.sum(
      p.items,
      row => row.price,
      row => Ord.gt(row.price, 0),
    )
    const rowsSet = mutantsOfExpr(rowsExpr)
    expect(rowsSet.mutants.some(m => m.kind === 'flip-comparison-strictness')).toBe(true)
    expect(rowsSet.mutants.some(m => m.kind === 'mutate-number-literal')).toBe(true)

    // Metadata literals in rec.make, num.div, and eq.in must never be mutated.
    const recExpr = Rec.make(Schema.Struct({ a: Schema.Int, b: Schema.Int }), { a: p.x, b: 5 })
    const recSet = mutantsOfExpr(recExpr, { kinds: ['mutate-number-literal', 'const-bool'] })
    expect(recSet.mutants.length).toBe(3) // only `5` -> 6, 4, 0

    const inExpr = Eq.in(p.tag, ['a', 'b'])
    const inSet = mutantsOfExpr(inExpr, { kinds: ['mutate-number-literal'] })
    expect(inSet.mutants).toHaveLength(0)

    const divExpr = Num.div(p.x, 2, { rounding: 'toward-zero', onZero: 'refuse' })
    const divLitSet = mutantsOfExpr(divExpr, { kinds: ['mutate-number-literal', 'const-bool'] })
    expect(divLitSet.mutants).toHaveLength(3) // only `2` -> 3, 1, 0
  })

  it('enforces safe-integer bounds on mutate-number-literal, deduplicates, and respects maxMutants/maxDepth', () => {
    const Env = Schema.Struct({ x: Schema.Int })
    const p = Path.from(Env)
    const maxSet = mutantsOfExpr(Ord.lt(p.x, Number.MAX_SAFE_INTEGER), {
      kinds: ['mutate-number-literal'],
    })
    // MAX_SAFE_INTEGER + 1 is unsafe, so only -1 and 0 are emitted
    expect(maxSet.mutants).toHaveLength(2)
    for (const m of maxSet.mutants) {
      if (!GeneratedMutant.$is('Mutant')(m)) continue
      const node = Path.nodeOf(m.definition)
      if (Node.$is('Call')(node)) {
        const arg1 = node.args[1]!
        if (Node.$is('Lit')(arg1)) {
          expect(Number.isSafeInteger(arg1.value)).toBe(true)
        }
      }
    }

    const minSet = mutantsOfExpr(Ord.gt(p.x, -Number.MAX_SAFE_INTEGER), {
      kinds: ['mutate-number-literal'],
    })
    expect(minSet.mutants).toHaveLength(2)

    const bigExpr = Bool.and(Bool.and(Ord.gt(p.x, 1), Ord.lt(p.x, 10)), Ord.gte(p.x, 2))
    const capped = mutantsOfExpr(bigExpr, { maxMutants: 3 })
    expect(capped.mutants).toHaveLength(3)
    expect(capped.truncated).toBe(true)
    expect(capped.skippedByCap).toBeGreaterThan(0)

    const shallow = mutantsOfExpr(bigExpr, { maxDepth: 0 })
    const deep = mutantsOfExpr(bigExpr, { maxDepth: 10 })
    expect(shallow.mutants.length).toBeLessThan(deep.mutants.length)

    // Syntactic deduplication: dropping conjunct #0 or #1 of `x > 0 && x > 0` yields the same AST
    const dupCond = Bool.and(Ord.gt(p.x, 0), Ord.gt(p.x, 0))
    const dupDrop = mutantsOfExpr(dupCond, { kinds: ['drop-conjunct'] })
    expect(dupDrop.mutants).toHaveLength(1)
  })
})

describe('mutantsOfMachine & arm/prototype preservation', () => {
  it('selects arms by typed reference, rejects foreign arms, and preserves machine prototype', () => {
    const onlyTransfer = mutantsOfMachine(BankMachine, {
      arms: [BankMachine.transitions.transfer],
    })
    expect(onlyTransfer.mutants.length).toBeGreaterThan(0)
    for (const m of onlyTransfer.mutants) {
      expect(MutantLocation.$is('MachineArm')(m.location)).toBe(true)
      if (MutantLocation.$is('MachineArm')(m.location)) {
        expect(m.location.arm).toBe('transfer')
      }
      if (GeneratedMutant.$is('Mutant')(m)) {
        expect(Object.getPrototypeOf(m.definition)).toBe(Object.getPrototypeOf(BankMachine))
        expect(typeof m.definition.pipe).toBe('function')
        expect(m.definition.transitions.transfer.name).toBe('transfer')
      }
    }

    expect(() =>
      mutantsOfMachine(BankMachine, {
        // runtime check for wrong machine's arm
        arms: [
          DialogMachine.transitions
            .openDialog as unknown as typeof BankMachine.transitions.transfer,
        ],
      }),
    ).toThrow(/not a member of this definition/)
  })
})

// ── Phase 2: Classification Engine (W5 Dialog + Bank Transfer) ──────────────

describe('checkMachineMutants', () => {
  it('classifies every mutant of W5 dialog and bank transfer machines with none unclassed', async () => {
    const dialogHist = History.author(DialogMachine, { open: false, title: 'Welcome' })
      .send(DialogMachine.transitions.closeDialog, {}, History.Expect.refused({ _tag: 'Guard' }))
      .send(
        DialogMachine.transitions.openDialog,
        { title: 'Hello' },
        History.Expect.admitted({
          predicates: [({ next }) => Eq.is(next.title, 'Hello')],
          emitted: [{ _tag: 'Opened', title: 'Hello' }],
        }),
      )
      .send(
        DialogMachine.transitions.openDialog,
        { title: 'Again' },
        History.Expect.refused({ _tag: 'Guard' }),
      )
      .send(
        DialogMachine.transitions.closeDialog,
        {},
        History.Expect.admitted({
          emitted: [{ _tag: 'Closed' }],
        }),
      )
      .send(DialogMachine.transitions.closeDialog, {}, History.Expect.refused({ _tag: 'Guard' }))
      .done()

    const dialogReport = await Effect.runPromise(
      checkMachineMutants(DialogMachine, {
        histories: [{ label: 'dialog-full', history: dialogHist }],
        budget: BUDGET,
      }),
    )
    expect(dialogReport.baseline.ok).toBe(true)
    expect(dialogReport.summary.total).toBe(
      dialogReport.summary.killed +
        dialogReport.summary.equivalent +
        dialogReport.summary.invalid +
        dialogReport.summary.survived,
    )
    expect(dialogReport.summary.killed).toBeGreaterThan(0)
    expect(dialogReport.summary.survived, dialogReport.format()).toBe(0)

    const transferWithRefusals = History.author(BankMachine, { from: 100, to: 0, active: true })
      .send(
        BankMachine.transitions.transfer,
        { amount: 150 },
        History.Expect.refused({ _tag: 'Guard' }),
      )
      .send(
        BankMachine.transitions.transfer,
        { amount: 40 },
        History.Expect.admitted({
          emitted: [{ _tag: 'Transferred', amount: 40 }],
        }),
      )
      .send(BankMachine.transitions.freeze, {}, History.Expect.admitted())
      .send(
        BankMachine.transitions.transfer,
        { amount: 1 },
        History.Expect.refused({ _tag: 'Guard' }),
      )
      .done()

    const fullReport = await Effect.runPromise(
      checkMachineMutants(BankMachine, {
        arms: [BankMachine.transitions.transfer],
        histories: [transferWithRefusals],
        budget: BUDGET,
        includeEnsures: false,
      }),
    )
    expect(fullReport.baseline.ok).toBe(true)
    expect(fullReport.summary.total).toBe(
      fullReport.summary.killed +
        fullReport.summary.equivalent +
        fullReport.summary.invalid +
        fullReport.summary.survived,
    )
    const fullDropConjuncts = fullReport.entries.filter(e => e.kind === 'drop-conjunct')
    expect(fullDropConjuncts.length).toBe(2)
    expect(fullDropConjuncts.every(e => MutantStatus.$is('Killed')(e.status))).toBe(true)

    // Removing the refusal cases leaves the dropped-conjunct mutants Survived by name!
    const transferHappyOnly = History.author(BankMachine, { from: 100, to: 0, active: true })
      .send(
        BankMachine.transitions.transfer,
        { amount: 40 },
        History.Expect.admitted({
          emitted: [{ _tag: 'Transferred', amount: 40 }],
        }),
      )
      .done()

    const weakReport = await Effect.runPromise(
      checkMachineMutants(BankMachine, {
        arms: [BankMachine.transitions.transfer],
        histories: [transferHappyOnly],
        budget: BUDGET,
        includeEnsures: false,
      }),
    )
    expect(weakReport.baseline.ok).toBe(true)
    const survivingDropConjuncts = weakReport.entries.filter(
      e => e.kind === 'drop-conjunct' && MutantStatus.$is('Survived')(e.status),
    )
    expect(survivingDropConjuncts.map(e => e.id)).toEqual([
      'transfer:when:drop-conjunct@0',
      'transfer:when:drop-conjunct@1',
    ])
  })

  it('refuses to credit kills from histories that fail on the original baseline', async () => {
    const brokenHistory = History.author(DialogMachine, { open: false, title: 'Welcome' })
      // Expects openDialog to be refused when it actually admits on the original!
      .send(
        DialogMachine.transitions.openDialog,
        { title: 'Fail' },
        History.Expect.refused({ _tag: 'Guard' }),
      )
      .done()

    const report = await Effect.runPromise(
      checkMachineMutants(DialogMachine, {
        histories: [brokenHistory],
        budget: BUDGET,
      }),
    )
    expect(report.baseline.ok).toBe(false)
    expect(report.baseline.failedIndices).toEqual([0])
    expect(report.summary.killed).toBe(0)
    expect(report.summary.survived).toBeGreaterThan(0)
  })

  it('scrubs Schema.Redacted values recursively in MutantReport.format()', async () => {
    const SecretEnv = Schema.Struct({
      x: Schema.Int,
      token: Schema.Redacted(Schema.String),
      nested: Schema.Struct({
        opt: Schema.Option(Schema.Redacted(Schema.String)),
      }),
    })
    const p = Path.from(SecretEnv)
    const report = await Effect.runPromise(
      checkExprMutants(SecretEnv, Ord.gt(p.x, 0), {
        envs: [
          {
            x: 5,
            token: Redacted.make('SUPER_SECRET_TOKEN_123'),
            nested: { opt: Option.some(Redacted.make('NESTED_SECRET_456')) },
          },
        ],
      }),
    )
    const formatted = report.format()
    expect(formatted).not.toContain('SUPER_SECRET_TOKEN_123')
    expect(formatted).not.toContain('NESTED_SECRET_456')
    expect(formatted).toContain('{"_id":"metakit/Redacted"}')
  })
})

// ── Phase 3: Equivalence Prover (Rule 24 Soundness) ─────────────────────────

describe('Rule 24 equivalence proving', () => {
  it('classifies provably equivalent mutants as Equivalent (not Survived)', async () => {
    // Redundant conjunct: state.x >= 0 is guaranteed by BoundedNonNeg Schema!
    const BoundedNonNeg = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
    const BoundedDelta = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
    const State = Schema.Struct({ x: BoundedNonNeg })
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({ delta: BoundedDelta }),
      when: ({ state, input }) => Bool.and(Ord.gte(state.x, 0), Ord.lte(input.delta, 10)),
      apply: ({ state, input }) => [Transition.set(state.x, Num.add(state.x, input.delta))],
    })
    const report = await Effect.runPromise(
      checkTransitionMutants(State, tr, {
        kinds: ['drop-conjunct'],
        cases: [
          { state: { x: 0 }, input: { delta: 5 } },
          { state: { x: 0 }, input: { delta: 20 } },
        ],
        prove: { refuteInvalidTransitions: false, checkEquivalence: true, timeoutMs: 5_000 },
      }),
    )
    const eqEntry = report.entries.find(e => e.id === 'when:drop-conjunct@0')
    expect(eqEntry).toBeDefined()
    expect(MutantStatus.$is('Equivalent')(eqEntry!.status)).toBe(true)
    const killedEntry = report.entries.find(e => e.id === 'when:drop-conjunct@1')
    expect(killedEntry).toBeDefined()
    expect(MutantStatus.$is('Killed')(killedEntry!.status)).toBe(true)
  })

  it('never falsely declares non-equivalent mutants Equivalent (3-valued guard, refusing write, plain array, undefined drop-write, drop-ensures)', async () => {
    // 1. Why.Guard(false) vs Why.Guard(null) at fidelity: 'full'
    const NullState = Schema.Struct({ flag: Schema.NullOr(Schema.Boolean) })
    const tNull = Transition.make({
      state: NullState,
      input: Schema.Struct({}),
      when: ({ state }) => state.flag,
      apply: () => [],
    })
    const tCoalesced = Transition.make({
      state: NullState,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.getOrElse(state.flag, false),
      apply: () => [],
    })
    const fullVerdict = await Effect.runPromise(
      proveTransitionEquivalent(NullState, tNull, tCoalesced, {
        fidelity: 'full',
        timeoutMs: 5_000,
      }),
    )
    expect(Verdict.isTrue(fullVerdict)).toBe(false)
    expect(Verdict.isFalse(fullVerdict)).toBe(true)

    // 2. Overwritten refusing write: tRefuse refuses on div-by-zero even though a later write wouldn't change state
    const SafeState = Schema.Struct({ x: Schema.Int })
    const tDiv = Transition.make({
      state: SafeState,
      input: Schema.Struct({ d: Schema.Int }),
      when: () => true,
      apply: ({ state, input }) => [
        Transition.set(
          state.x,
          Num.div(state.x, input.d, { rounding: 'toward-zero', onZero: 'refuse' }),
        ),
      ],
    })
    const tNoop = Transition.make({
      state: SafeState,
      input: Schema.Struct({ d: Schema.Int }),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.x, state.x)],
    })
    const divVerdict = await Effect.runPromise(
      proveTransitionEquivalent(SafeState, tDiv, tNoop, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(divVerdict)).toBe(false)

    // 3. Plain array set-abstracted op vs Sets.of (Z3 would falsely prove commutativity on plain arrays without the guard!)
    const PlainArrSchema = Schema.Struct({
      a: Schema.Array(Schema.Int),
      b: Schema.Array(Schema.Int),
    })
    const pa = Path.from(PlainArrSchema)
    const exprArrVerdict = await Effect.runPromise(
      proveExprEquivalent(PlainArrSchema, Sets.union(pa.a, pa.b), Sets.union(pa.b, pa.a)),
    )
    expectUnknown(exprArrVerdict, 'on plain arrays')

    // Sets.of with distinct: true IS allowed (both sides are ZSet terms)
    const SetState = Schema.Struct({
      a: Sets.of(Schema.Int),
      b: Sets.of(Schema.Int),
      out: Sets.of(Schema.Int),
    })
    const tSet1 = Transition.make({
      state: SetState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.out, Sets.union(state.a, state.b))],
    })
    const tSet2 = Transition.make({
      state: SetState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.out, Sets.union(state.b, state.a))],
    })
    const setVerdict = await Effect.runPromise(
      proveTransitionEquivalent(SetState, tSet1, tSet2, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(setVerdict), JSON.stringify(setVerdict)).toBe(true)

    // 4. undefined-admitting field on drop-write (admits both null and undefined so Z3 would falsely equate if unguarded!)
    const UndefState = Schema.Struct({
      x: Schema.Union([Schema.Int, Schema.Null, Schema.Undefined]),
    })
    const tWriteSame = Transition.make({
      state: UndefState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.x, state.x)],
    })
    const tDropWrite = Transition.make({
      state: UndefState,
      input: Schema.Struct({}),
      when: () => true,
      apply: () => [],
    })
    const undefVerdict = await Effect.runPromise(
      proveTransitionEquivalent(UndefState, tWriteSame, tDropWrite, { timeoutMs: 5_000 }),
    )
    expectUnknown(undefVerdict, 'dropped write target "x" admits undefined')

    // 5. drop-ensures is never Equivalent (even when guard/writes are bounded and trivially equivalent)
    const BoundedState = Schema.Struct({
      x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    })
    const tWithEnsures = Transition.make({
      state: BoundedState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.x, state.x)],
      ensures: ({ next }) => Ord.gte(next.x, 0),
    })
    const dropEnsuresMut = mutantsOfTransition(tWithEnsures, { kinds: ['drop-ensures'] })
      .mutants[0]!
    expect(GeneratedMutant.$is('Mutant')(dropEnsuresMut)).toBe(true)
    if (GeneratedMutant.$is('Mutant')(dropEnsuresMut)) {
      const ensuresVerdict = await Effect.runPromise(
        proveTransitionEquivalent(BoundedState, tWithEnsures, dropEnsuresMut.definition),
      )
      expectUnknown(ensuresVerdict, 'drop-ensures weakens the postcondition')
    }
  })

  it('declines to Unknown on lone surrogates, Sets.of deduplication, schema/carried mismatches, Tier 3 refused, keyed writes, and nested -0 (H1-H4, M1-M3)', async () => {
    // H1: a literal is well formed once built, so a lone surrogate and U+FFFD are one term. Beside
    // another term, text that holds one is not told apart by the solver: in expr, write and emit.
    const IntEnv = Schema.Struct({ x: Schema.Int })
    const h1Expr = await Effect.runPromise(
      proveExprEquivalent(IntEnv, Expr.lit('\uD800'), Expr.lit('\uFFFD')),
    )
    expect(Verdict.isTrue(h1Expr)).toBe(true)
    const unclear = <E>(cond: Expr.Expr<E, boolean>) =>
      Expr.when(cond, { then: Expr.lit<string>('\uFFFD'), else: Expr.lit<string>('\uFFFD') })
    expectUnknown(
      await Effect.runPromise(
        proveExprEquivalent(IntEnv, Expr.lit('\uFFFD'), unclear(Eq.is(Path.from(IntEnv).x, 1))),
      ),
      'lone-surrogate or U+FFFD text literal',
    )

    const StrState = Schema.Struct({ s: Schema.String })
    const h1Write1 = Transition.make({
      state: StrState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.s, unclear(Eq.is(state.s, 'a')))],
    })
    const h1Write2 = Transition.make({
      state: StrState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.s, '\uFFFD')],
    })
    const h1Write = await Effect.runPromise(
      proveTransitionEquivalent(StrState, h1Write1, h1Write2, { timeoutMs: 5_000 }),
    )
    expectUnknown(h1Write, 'write to "s" uses lone-surrogate or U+FFFD text literal')

    const h1Emit1 = Transition.make({
      state: IntEnv,
      input: Schema.Struct({}),
      when: () => true,
      apply: () => [],
      emits: ({ state }) => [Transition.emit('E', { s: unclear(Eq.is(state.x, 1)) })],
    })
    const h1Emit2 = Transition.make({
      state: IntEnv,
      input: Schema.Struct({}),
      when: () => true,
      apply: () => [],
      emits: () => [Transition.emit('E', { s: '\uFFFD' as string })],
    })
    const h1Emit = await Effect.runPromise(
      proveTransitionEquivalent(IntEnv, h1Emit1, h1Emit2, { timeoutMs: 5_000 }),
    )
    expectUnknown(h1Emit, 'emit field uses lone-surrogate or U+FFFD text literal')

    // H2: Sets.of deduplication on ensures and stateRules
    const TagsState = Schema.Struct({ tags: Sets.of(Schema.Int) })
    // A literal is the set it declares once built, so the write is of a value computed.
    const twice = (tags: Expr.Expr<any, ReadonlyArray<number>>) =>
      Expr.fromNode<any, ReadonlyArray<number>>(
        Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(tags), Node.Lit({ value: 1 })] }),
      )
    const h2Ens1 = Transition.make({
      state: TagsState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.tags, twice(state.tags))],
      ensures: ({ next }) => Eq.is(Arr.count(next.tags), 2),
    })
    const h2Ens2 = Transition.make({
      state: TagsState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.tags, twice(state.tags))],
      ensures: () => Expr.lit(true),
    })
    const h2Ens = await Effect.runPromise(
      proveTransitionEquivalent(TagsState, h2Ens1, h2Ens2, { timeoutMs: 5_000 }),
    )
    expectUnknown(h2Ens, 'a write to the set "tags" deduplicates elements')

    const MinTagsState = Schema.Struct({ tags: Sets.of(Schema.Int), x: Schema.Int }).pipe(
      Expr.refine(s => Ord.gte(Arr.count(s.tags), 2), { message: 'minTwoTags' }),
    )
    const h2Rule1 = Transition.make({
      state: MinTagsState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [
        Transition.set(state.x, state.x),
        Transition.set(state.tags, twice(state.tags)),
      ],
    })
    const h2Rule2 = Transition.make({
      state: MinTagsState,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [Transition.set(state.tags, twice(state.tags))],
    })
    const h2Rule = await Effect.runPromise(
      proveTransitionEquivalent(MinTagsState, h2Rule1, h2Rule2, { timeoutMs: 5_000 }),
    )
    expectUnknown(h2Rule, 'a write to the set "tags" deduplicates elements')

    // H3: differing inputSchema, suppliedSchema, and carried owners
    const NState = Schema.Struct({ n: Schema.Int })
    const h3In1 = Transition.make({
      state: NState,
      input: Schema.Struct({ d: PosInt }),
      when: () => true,
      apply: ({ state, input }) => [Transition.set(state.n, input.d)],
    })
    const h3In2 = Transition.make({
      state: NState,
      input: Schema.Struct({ d: Schema.Int }),
      when: () => true,
      apply: ({ state, input }) => [Transition.set(state.n, input.d)],
    })
    const h3InFwd = await Effect.runPromise(proveTransitionEquivalent(NState, h3In1, h3In2))
    const h3InRev = await Effect.runPromise(proveTransitionEquivalent(NState, h3In2, h3In1))
    expectUnknown(h3InFwd, 'input, supplied, or carried Schemas differ')
    expectUnknown(h3InRev, 'input, supplied, or carried Schemas differ')

    const h3Sup1 = Transition.make({
      state: NState,
      input: Schema.Struct({}),
      supplied: { now: PosInt },
      when: () => true,
      apply: ({ state, supplied }) => [Transition.set(state.n, supplied.now)],
    })
    const h3Sup2 = Transition.make({
      state: NState,
      input: Schema.Struct({}),
      supplied: { now: Schema.Int },
      when: () => true,
      apply: ({ state, supplied }) => [Transition.set(state.n, supplied.now)],
    })
    const h3Sup = await Effect.runPromise(proveTransitionEquivalent(NState, h3Sup1, h3Sup2))
    expectUnknown(h3Sup, 'input, supplied, or carried Schemas differ')

    const ChildStrict = Schema.Struct({ x: PosInt })
    const ChildLoose = Schema.Struct({ x: Schema.Int })
    const LooseParent = Schema.Struct({ child: ChildLoose })
    const h3Car1 = Transition.lift(
      Path.from(LooseParent).child,
      Transition.make({
        state: ChildStrict,
        input: Schema.Struct({ n: Schema.Int }),
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
      }),
    )
    const h3Car2 = Transition.lift(
      Path.from(LooseParent).child,
      Transition.make({
        state: ChildLoose,
        input: Schema.Struct({ n: Schema.Int }),
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
      }),
    )
    const h3Car = await Effect.runPromise(proveTransitionEquivalent(LooseParent, h3Car1, h3Car2))
    expectUnknown(h3Car, 'input, supplied, or carried Schemas differ')

    // H4: writesDiffer with carried owner holding unread Schema.makeFilter
    const ChildEven = Schema.Struct({ a: Schema.Int, b: Schema.Int }).check(
      Schema.makeFilter(c => c.b % 2 === 0, { identifier: 'evenB' }),
    )
    const EvenParent = Schema.Struct({ child: Schema.Struct({ a: Schema.Int, b: Schema.Int }) })
    const h4T1 = Transition.lift(
      Path.from(EvenParent).child,
      Transition.make({
        state: ChildEven,
        input: Schema.Struct({ n: Schema.Int }),
        when: () => true,
        apply: ({ state, input }) => [
          Transition.set(state.a, state.a),
          Transition.set(state.b, input.n),
        ],
      }),
    )
    const h4T2 = Transition.lift(
      Path.from(EvenParent).child,
      Transition.make({
        state: ChildEven,
        input: Schema.Struct({ n: Schema.Int }),
        when: () => true,
        apply: ({ state, input }) => [Transition.set(state.b, input.n)],
      }),
    )
    const h4Verdict = await Effect.runPromise(proveTransitionEquivalent(EvenParent, h4T1, h4T2))
    expectUnknown(
      h4Verdict,
      'carried owners cannot be proved equivalent across differing write lists',
    )

    // M1: Tier 3 refused cases must be added as neverTaken goals when writesDiffer
    const M1State = Schema.Struct({ a: Schema.Int, b: Schema.Int, flag: Schema.Boolean })
    const m1T1 = Transition.make({
      state: M1State,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [
        Transition.set(state.a, state.a),
        Transition.set(state.b, Expr.when(state.flag, { then: Expr.lit(1), else: Expr.lit(1.5) })),
      ],
    })
    const m1T2 = Transition.make({
      state: M1State,
      input: Schema.Struct({}),
      when: () => true,
      apply: ({ state }) => [
        Transition.set(state.b, Expr.when(state.flag, { then: Expr.lit(1), else: Expr.lit(1.5) })),
      ],
    })
    const m1Verdict = await Effect.runPromise(
      proveTransitionEquivalent(M1State, m1T1, m1T2, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(m1Verdict)).toBe(false)
    // With no case refused the same two are proved equivalent, so it is that case which decides.
    const m1Whole = (writesA: boolean, otherwise: number) =>
      Transition.make({
        state: M1State,
        input: Schema.Struct({}),
        when: () => true,
        apply: ({ state }) => [
          ...(writesA ? [Transition.set(state.a, state.a)] : []),
          Transition.set(
            state.b,
            Expr.when(state.flag, { then: Expr.lit(1), else: Expr.lit(otherwise) }),
          ),
        ],
      })
    const m1Same = await Effect.runPromise(
      proveTransitionEquivalent(M1State, m1Whole(true, 2), m1Whole(false, 2), { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(m1Same)).toBe(true)
    // Where the results differ as well as the lists, the answer is a state that shows it.
    const m1Other = await Effect.runPromise(
      proveTransitionEquivalent(M1State, m1Whole(true, 2), m1Whole(false, 3), { timeoutMs: 5_000 }),
    )
    expect(m1Other).toMatchObject({
      _tag: 'False',
      witness: { _tag: 'Some', value: { 'state.flag': false } },
    })

    // A none against a held some is never proved the same, at the place written or inside its value.
    const Held = Schema.Struct({ n: Schema.Option(Schema.Int) })
    const HeldSet = Schema.Struct({ n: Schema.Option(Schema.Int), tags: Sets.of(Schema.Int) })
    const HeldRows = Schema.Struct({
      n: Schema.Option(Schema.Int),
      rows: Arr.keyed(Schema.Struct({ id: Schema.Int }), each => each.id),
    })
    type HeldAt = 'n' | 'inside' | 'withSet' | 'withRows'
    const HeldState = Schema.Struct({
      a: Schema.Int,
      n: Schema.Option(Schema.Int),
      inside: Held,
      withSet: HeldSet,
      withRows: HeldRows,
    })
    const heldPair = (at: HeldAt, writesA: boolean, n: number | null) =>
      Transition.make({
        state: HeldState,
        input: Schema.Struct({}),
        when: () => true,
        apply: ({ state }) => [
          ...(writesA ? [Transition.set(state.a, state.a)] : []),
          {
            n: () => Transition.set(state.n, n),
            inside: () => Transition.set(state.inside, Rec.make(Held, { n })),
            withSet: () =>
              Transition.set(state.withSet, Rec.make(HeldSet, { n, tags: state.withSet.tags })),
            withRows: () =>
              Transition.set(state.withRows, Rec.make(HeldRows, { n, rows: state.withRows.rows })),
          }[at](),
        ],
      })
    const guarded = 'a write of a value that holds an Option'
    const unread = 'z3 lowering unsupported: rec.make'
    for (const [at, cause] of [
      ['n', guarded],
      ['inside', guarded],
      ['withSet', unread],
      ['withRows', unread],
    ] as const) {
      const none = heldPair(at, true, null)
      const some = heldPair(at, false, 3)
      expectUnknown(
        await Effect.runPromise(
          proveTransitionEquivalent(HeldState, none, some, { timeoutMs: 5_000 }),
        ),
        cause,
      )
    }
    // Left as it is, such a value beside a set or a keyed list is the same on both sides.
    for (const at of ['withSet', 'withRows'] as const) {
      const kept = (writesA: boolean) =>
        Transition.make({
          state: HeldState,
          input: Schema.Struct({}),
          when: () => true,
          apply: ({ state }) => [
            ...(writesA ? [Transition.set(state.a, state.a)] : []),
            at === 'withSet'
              ? Transition.set(state.withSet, state.withSet)
              : Transition.set(state.withRows, state.withRows),
          ],
        })
      const same = await Effect.runPromise(
        proveTransitionEquivalent(HeldState, kept(true), kept(false), { timeoutMs: 5_000 }),
      )
      expect(Verdict.isTrue(same)).toBe(true)
    }

    // A literal is stored as it was given, a none as a none and a some of null as that: the two steps differ.
    const NullState = Schema.Struct({
      held: Schema.Struct({ n: Schema.Option(Schema.NullOr(Schema.Int)) }),
    })
    const literalPair = (n: Option.Option<number | null>) =>
      Transition.make({
        state: NullState,
        input: Schema.Struct({}),
        when: () => true,
        apply: ({ state }) => [
          Transition.set(state.held, Expr.fromNode(Node.Lit({ value: { n } }))),
        ],
      })
    const start = { held: { n: Option.some(1) } }
    expect(Transition.step(literalPair(Option.none()), start, {})).not.toEqual(
      Transition.step(literalPair(Option.some(null)), start, {}),
    )
    expectUnknown(
      await Effect.runPromise(
        proveTransitionEquivalent(
          NullState,
          literalPair(Option.none()),
          literalPair(Option.some(null)),
          { timeoutMs: 5_000 },
        ),
      ),
      'a literal of type object',
    )

    // M2: non-append keyed list write (arr.with on bounded Keyed list) must decline to Unknown
    const KeyedRow = Schema.Struct({ id: Schema.Int })
    const KeyedState = Schema.Struct({
      a: Schema.Int,
      rows: Arr.keyed(KeyedRow, each => each.id).check(Schema.isMaxLength(2)),
    })
    const m2T1 = Transition.make({
      state: KeyedState,
      input: Schema.Struct({ row: KeyedRow }),
      when: ({ state }) => Ord.gt(Arr.count(state.rows), 0),
      apply: ({ state, input }) => [
        Transition.set(state.a, state.a),
        Transition.set(state.rows, Arr.with(state.rows, 0, input.row)),
      ],
    })
    const m2T2 = Transition.make({
      state: KeyedState,
      input: Schema.Struct({ row: KeyedRow }),
      when: ({ state }) => Ord.gt(Arr.count(state.rows), 0),
      apply: ({ state, input }) => [Transition.set(state.rows, Arr.with(state.rows, 0, input.row))],
    })
    const m2Verdict = await Effect.runPromise(
      proveTransitionEquivalent(KeyedState, m2T1, m2T2, { timeoutMs: 5_000 }),
    )
    expect(Verdict.isTrue(m2Verdict)).toBe(false)
    expect(Verdict.isUnknown(m2Verdict)).toBe(true)
    const m2Shape = shapeOf([
      [['state'], KeyedState],
      [['input'], Schema.Struct({ row: KeyedRow })],
    ])
    expect(() =>
      writeSafetyGoals(
        KeyedState as Schema.Codec<unknown, unknown, unknown, unknown>,
        [],
        m2T2.writes.map(w => ({ target: w.target, value: Path.nodeOf(w.value) })),
        m2Shape,
      ),
    ).toThrow(/key-distinct/)

    // M3: nested -0 vs +0 in proveExprEquivalent fast path
    const m3Diff = await Effect.runPromise(
      proveExprEquivalent(IntEnv, Expr.lit([-0]), Expr.lit([0])),
    )
    expectUnknown(m3Diff, 'nested -0 vs +0 literal difference')

    const m3Same = await Effect.runPromise(
      proveExprEquivalent(IntEnv, Expr.lit([-0]), Expr.lit([-0])),
    )
    expect(Verdict.isTrue(m3Same)).toBe(true)
  })
})

// ── Phase 4: Pass-Law Calibration (JS & SQL Law.runs) ───────────────────────

describe('calibrateLawRuns (JavaScript & SQL)', () => {
  const CalState = Schema.Struct({
    balance: NonNegInt,
    bonus: NonNegInt,
    active: Schema.Boolean,
    vip: Schema.Boolean,
    note: Schema.NullOr(Schema.Int),
    tier: Schema.Literals(['basic', 'pro']),
  })
  const CalInput = Schema.Struct({
    amount: PosInt,
    factor: PosInt,
  })
  const CalTransition = Transition.make({
    state: CalState,
    input: CalInput,
    when: ({ state, input }) =>
      Bool.and(
        Bool.or(state.active, state.vip),
        Bool.and(Ord.gte(state.balance, input.amount), Bool.not(Eq.is(input.amount, 999))),
      ),
    apply: ({ state, input }) => [
      Transition.set(
        state.balance,
        Expr.when(state.vip, {
          then: Num.sub(state.balance, input.amount),
          else: Num.sub(state.balance, Num.mul(input.amount, input.factor)),
        }),
      ),
      Transition.set(
        state.bonus,
        Num.add(Opt.getOrElse(state.note, 0), Expr.match(state.tier, { basic: 1, pro: 5 })),
      ),
    ],
    emits: ({ state, input }) => [
      Transition.emit('Applied', { amount: input.amount }, { when: state.vip }),
    ],
    ensures: ({ next }) => Ord.gte(next.balance, 0),
  })

  const calPairs = [
    {
      state: {
        balance: 50,
        bonus: 0,
        active: true,
        vip: false,
        note: null,
        tier: 'basic' as const,
      },
      input: { amount: 10, factor: 2 },
    },
    {
      state: { balance: 50, bonus: 0, active: false, vip: true, note: 7, tier: 'pro' as const },
      input: { amount: 10, factor: 2 },
    },
    {
      state: { balance: 10, bonus: 0, active: true, vip: false, note: 3, tier: 'basic' as const },
      input: { amount: 10, factor: 1 },
    },
    {
      state: { balance: 5, bonus: 0, active: true, vip: false, note: null, tier: 'pro' as const },
      input: { amount: 10, factor: 1 },
    },
    {
      state: {
        balance: 50,
        bonus: 0,
        active: false,
        vip: false,
        note: null,
        tier: 'basic' as const,
      },
      input: { amount: 10, factor: 1 },
    },
    {
      state: { balance: 1000, bonus: 0, active: true, vip: true, note: 1, tier: 'pro' as const },
      input: { amount: 999, factor: 1 },
    },
  ]

  it('calibrates JavaScript Law.runs (jsTarget.capabilities.lowerStep) across reaching kinds', () => {
    const generated = mutantsOfTransition(CalTransition)
    type StepPlain =
      | { readonly ok: true; readonly state: unknown; readonly emitted: unknown }
      | { readonly ok: false; readonly why: string }

    const report = calibrateLawRuns({
      original: CalTransition,
      mutants: generated.mutants,
      pass: Compile.jsTarget.capabilities.lowerStep(),
      toCases: tr => [{ input: tr, envs: calPairs }],
      reference: (orig, _in, { state, input }): StepPlain =>
        Result.match(Transition.step(orig, state, input), {
          onSuccess: ({ state: s, emitted }) => ({ ok: true, state: s, emitted }),
          onFailure: ({ why }) => ({ ok: false, why: why._tag }),
        }),
      execute: (tree: Module, { state, input }): StepPlain => {
        const fn = executeModule(tree, Lowered, LoweredStructured) as (
          s: unknown,
          i: unknown,
        ) => Lowered.Outcome<unknown, unknown>
        const out = fn(state, input)
        return out.ok
          ? { ok: true, state: out.state, emitted: out.emitted }
          : { ok: false, why: out.why._tag }
      },
      notReaching: m =>
        m.kind === 'drop-ensures' || MutantLocation.$is('Ensures')(m.location)
          ? Option.some('ensures is a prover postcondition, not lowered to JS')
          : Option.none(),
    })
    expect(report.ok, report.format()).toBe(true)
    const ensuresSummary = report.byKind.find(k => k.kind === 'drop-ensures')
    expect(ensuresSummary?.notReaching).toBe(1)
    expect(report.byKind.find(k => k.kind === 'drop-write')!.caught).toBeGreaterThan(0)
    expect(report.byKind.find(k => k.kind === 'drop-emit')!.caught).toBeGreaterThan(0)
  })

  it('calibrates SQL Law.runs (sqlTarget.capabilities.lowerStep) with a >=2-write fixture', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY,
        balance INTEGER NOT NULL,
        bonus INTEGER NOT NULL,
        active INTEGER NOT NULL,
        vip INTEGER NOT NULL,
        note INTEGER,
        tier TEXT NOT NULL
      );
    `)
    const generated = mutantsOfTransition(CalTransition)

    type SqlOutcome =
      | { readonly admitted: true; readonly balance: number; readonly bonus: number }
      | { readonly admitted: false }

    const report = calibrateLawRuns({
      original: CalTransition,
      mutants: generated.mutants,
      pass: Sql.sqlTarget.capabilities.lowerStep(),
      toCases: tr =>
        calPairs.map(pair => ({
          input: {
            table: 'accounts',
            transition: tr,
            input: pair.input,
            key: Option.none(),
            options: { dialect: 'sqlite' as const },
          },
          envs: [pair],
        })),
      reference: (orig, _in, { state, input }): SqlOutcome =>
        Result.match(Transition.step(orig, state, input), {
          onSuccess: ({ state: next }) => ({
            admitted: true,
            balance: next.balance,
            bonus: next.bonus,
          }),
          onFailure: () => ({ admitted: false }),
        }),
      execute: (stmt, { state }): SqlOutcome => {
        db.exec('DELETE FROM accounts')
        db.prepare(
          'INSERT INTO accounts (id, balance, bonus, active, vip, note, tier) VALUES (1, ?, ?, ?, ?, ?, ?)',
        ).run(
          state.balance,
          state.bonus,
          state.active ? 1 : 0,
          state.vip ? 1 : 0,
          state.note,
          state.tier,
        )
        try {
          const info = db.prepare(stmt.text).run(...(stmt.params as ReadonlyArray<SQLInputValue>))
          if (info.changes === 0) return { admitted: false }
          const row = db.prepare('SELECT balance, bonus FROM accounts WHERE id = 1').get() as {
            balance: number
            bonus: number
          }
          // SQLite UPDATE does not run Schema refinements (e.g. balance >= 0); mirror ref admission when valid
          if (row.balance < 0 || row.bonus < 0) return { admitted: false }
          return { admitted: true, balance: row.balance, bonus: row.bonus }
        } catch {
          return { admitted: false }
        }
      },
      notReaching: m => {
        if (m.kind === 'drop-ensures' || MutantLocation.$is('Ensures')(m.location)) {
          return Option.some('ensures is a prover postcondition, not lowered to SQL')
        }
        if (
          m.kind === 'drop-emit' ||
          MutantLocation.$is('EmitWhen')(m.location) ||
          MutantLocation.$is('EmitField')(m.location)
        ) {
          return Option.some('Sql.toUpdate lowers WHERE + SET only, not emitted records')
        }
        return Option.none()
      },
    })
    db.close()

    expect(report.ok, report.format()).toBe(true)
    expect(report.byKind.find(k => k.kind === 'drop-write')!.caught).toBeGreaterThan(0)
    expect(report.byKind.find(k => k.kind === 'drop-emit')!.notReaching).toBe(1)
    expect(report.byKind.find(k => k.kind === 'drop-ensures')!.notReaching).toBe(1)
    expect(report.entries.some(e => CalibrationOutcome.$is('Caught')(e.outcome))).toBe(true)
  })

  it('calibrates expression Law.runs with sameOutcome equal comparator', () => {
    const Env = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const p = Path.from(Env)
    const expr = Num.add(p.x, p.y)
    const generated = mutantsOfExpr(expr)
    const report = calibrateLawRuns({
      original: expr,
      mutants: generated.mutants,
      pass: Compile.jsTarget.capabilities.lowerExpr(),
      toCases: e => [
        {
          input: Path.nodeOf(e),
          envs: [
            { x: 3, y: 4 },
            { x: 0, y: 5 },
          ],
        },
      ],
      reference: (orig, _in, env) => Expr.evalResult(orig, env),
      execute: (tree: Module, env) => {
        const fn = executeModule(tree, Lowered, LoweredStructured) as (e: unknown) => unknown
        const out = fn(env)
        if (Node.isRefusal(out)) return Result.fail(out)
        return Result.succeed(out as number | null)
      },
      equal: sameOutcome,
    })
    expect(report.ok, report.format()).toBe(true)

    // A pass that declines every mutant must fail report.ok (never pass vacuously)
    const decliningPass = {
      ...Compile.jsTarget.capabilities.lowerExpr(),
      passes: [
        {
          _tag: 'SyncPass' as const,
          meta: { id: 'always-decline', version: 1 },
          kind: 'lower' as const,
          run: () => Result.fail('declined'),
        },
      ],
    }
    const declinedReport = calibrateLawRuns({
      original: expr,
      mutants: generated.mutants,
      pass: decliningPass,
      toCases: e => [{ input: Path.nodeOf(e), envs: [{ x: 3, y: 4 }] }],
      reference: (orig, _in, env) => Expr.evalResult(orig, env),
      execute: (_tree, env) => Expr.evalResult(expr, env),
      equal: sameOutcome,
    })
    expect(declinedReport.ok).toBe(false)
    expect(declinedReport.byKind.every(k => k.declined > 0)).toBe(true)
  })
})
