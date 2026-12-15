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
      expect(Node.$is('Call')(mulMut.definition.node)).toBe(true)
      if (Node.$is('Call')(mulMut.definition.node)) {
        expect(mulMut.definition.node.op.id).toBe('num.div')
        expect(mulMut.definition.node.args).toHaveLength(4)
      }
      expect(Expr.eval(mulMut.definition, { x: 7, y: 2 })).toBe(3)
    }

    const divSet = mutantsOfExpr(Num.div(p.x, p.y, { rounding: 'toward-zero', onZero: 'refuse' }), {
      kinds: ['swap-arithmetic'],
    })
    expect(divSet.mutants).toHaveLength(1)
    const divMut = divSet.mutants[0]!
    if (GeneratedMutant.$is('Mutant')(divMut)) {
      expect(Node.$is('Call')(divMut.definition.node)).toBe(true)
      if (Node.$is('Call')(divMut.definition.node)) {
        expect(divMut.definition.node.op.id).toBe('num.mul')
        expect(divMut.definition.node.args).toHaveLength(2)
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
      if (GeneratedMutant.$is('Mutant')(m) && Node.$is('Call')(m.definition.node)) {
        const arg1 = m.definition.node.args[1]!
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
    expect(formatted).toContain('<redacted>')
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
    expect(Verdict.isTrue(exprArrVerdict)).toBe(false)
    expect(Verdict.isUnknown(exprArrVerdict)).toBe(true)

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
    expect(Verdict.isTrue(undefVerdict)).toBe(false)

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
      expect(Verdict.isTrue(ensuresVerdict)).toBe(false)
    }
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
          input: e.node,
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
      toCases: e => [{ input: e.node, envs: [{ x: 3, y: 4 }] }],
      reference: (orig, _in, env) => Expr.evalResult(orig, env),
      execute: (_tree, env) => Expr.evalResult(expr, env),
      equal: sameOutcome,
    })
    expect(declinedReport.ok).toBe(false)
    expect(declinedReport.byKind.every(k => k.declined > 0)).toBe(true)
  })
})
