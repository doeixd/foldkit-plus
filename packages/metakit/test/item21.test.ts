/**
 * W12 item 21: the change plan as a value with its proof. One test per clause
 * of the item's done-when that item 3's tests do not already hold;
 * `item3-soundness.test.ts` holds every answer to the steps it claims.
 */
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }))
const Small = between(-1000, 1000)
const NoInput = Schema.Struct({})

/** Whether the state Schema is among the assumptions a receipt names. */
const assumesState = (
  receipt: { readonly assumptions: ReadonlyArray<unknown> },
  state: Schema.Top,
) =>
  receipt.assumptions.some(
    assumption =>
      typeof assumption === 'object' &&
      assumption !== null &&
      '_tag' in assumption &&
      assumption._tag === 'Schema' &&
      'schema' in assumption &&
      Schema.isSchema(assumption.schema) &&
      // A transition holds a Schema of its own over the AST it was given.
      assumption.schema.ast === state.ast,
  )

/** A decider that counts what it is asked, by the text of each question's `before`. */
const counted = (decide: Change.Decider) => {
  const asked: Array<string> = []
  const wrapped: Change.Decider = question =>
    Effect.suspend(() => {
      asked.push(Node.key(question.before))
      return decide(question)
    })
  return { asked, decide: wrapped }
}

const z3 = Prove.changeDecider({ timeoutMs: 30_000 })

/** A plan's action and what it rests on: `Keep Linear`, `KeepWhile`, `Update Rows`, `Evaluate Witness`. */
const kind = (plan: Change.Plan<unknown>): string =>
  Change.Plan.$match(plan, {
    Keep: ({ evidence }) => `Keep ${evidence._tag}`,
    KeepWhile: () => 'KeepWhile',
    Update: ({ change }) => `Update ${change._tag}`,
    Evaluate: ({ reason }) => `Evaluate ${reason._tag}`,
  })

/** The receipt a plan carries, where its action has one. */
const receiptOf = (plan: Change.Plan<unknown>) =>
  Change.Plan.$match(plan, {
    Keep: ({ receipt }) => receipt,
    KeepWhile: ({ receipt }) => receipt,
    Update: ({ receipt }) => receipt,
    Evaluate: () => ({ assumptions: [] }),
  })

describe('parity under adding two', () => {
  const Counter = Schema.Struct({ count: between(-1000, 1000) })
  const $ = Path.from(Counter)
  const by = (n: number) =>
    Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, n))],
    })
  const even = Eq.is(Num.rem($.count, 2), 0)

  it('is preserved where the count may be negative, and evaluated zero times across the step', async () => {
    const plan = await Effect.runPromise(Change.plan(by(2), even, { decide: z3 }))
    expect(kind(plan)).toBe('Keep Decided')
    expect(assumesState(receiptOf(plan), Counter)).toBe(true)
    for (const count of [-3, -2, -1, 0, 1, 998]) {
      let evaluations = 0
      const after = Result.getOrThrow(Transition.step(by(2), { count }, {})).state
      const next = Change.next(plan, {
        held: Expr.eval(even, { count }),
        before: { state: { count }, input: {} },
        evaluate: () => {
          evaluations++
          return Expr.eval(even, after)
        },
      })
      expect(next).toBe(Expr.eval(even, after))
      expect(evaluations).toBe(0)
    }
  }, 120_000)

  it('is recompute under adding one, and the remainder itself crosses zero under adding two', async () => {
    const one = await Effect.runPromise(Change.plan(by(1), even, { decide: z3 }))
    expect(kind(one)).toBe('Evaluate Witness')
    // -1 % 2 is -1, and 1 % 2 is 1: the remainder changes though the parity does not.
    const remainder = await Effect.runPromise(
      Change.plan(by(2), Num.rem($.count, 2), { decide: z3 }),
    )
    expect(kind(remainder)).toBe('Evaluate Witness')
  }, 120_000)
})

describe('what never answers preserved (#697 P0)', () => {
  const State = Schema.Struct({
    a: Small,
    b: Small,
    c: Small,
    big: Schema.Int,
    bigger: Schema.Int,
    maybe: Schema.NullOr(Small),
    balance: Small,
  })
  const $ = Path.from(State)
  const Amount = Schema.Struct({ amount: Small })
  const facts = Abstract.facts({ state: State, input: Amount })
  const AB = Transition.make({
    state: State,
    input: Amount,
    apply: ({ state, input }) => [
      Transition.set(state.a, Num.sub(state.a, input.amount)),
      Transition.set(state.b, Num.add(state.b, input.amount)),
    ],
  })
  const unclaimed = Operation.define({
    id: 'item21.wrap',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    claims: { monotone: ['up'] },
  })
  const unknown: Change.Decider = () => Effect.succeed(Verdict.Unknown('fixture: timed out'))

  const cases: ReadonlyArray<
    readonly [
      string,
      Transition.Transition<typeof State.Type, { readonly amount: number }>,
      Expr.Expr<typeof State.Type, unknown>,
    ]
  > = [
    [
      'a threshold under a write of either sign',
      Transition.make({
        state: State,
        input: Amount,
        apply: ({ state, input }) => [
          Transition.set(state.balance, Num.add(state.balance, input.amount)),
        ],
      }),
      Ord.gte($.balance, 500),
    ],
    [
      'a total that may leave the safe range',
      Transition.make({
        state: State,
        input: Amount,
        apply: ({ state, input }) => [
          Transition.set(state.big, Num.sub(state.big, input.amount)),
          Transition.set(state.bigger, Num.add(state.bigger, input.amount)),
        ],
      }),
      Num.add($.big, $.bigger),
    ],
    [
      'an operand that may be null',
      Transition.make({
        state: State,
        input: Amount,
        apply: ({ state, input }) => [
          Transition.set(state.a, Num.sub(state.a, input.amount)),
          Transition.set(state.maybe, Num.add(state.maybe, input.amount)),
        ],
      }),
      Num.add($.a, $.maybe),
    ],
    [
      'an operand that may refuse',
      Transition.make({
        state: State,
        input: Amount,
        apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
      }),
      Num.sub(Num.add(Num.rem($.b, $.a), $.a), $.a),
    ],
    [
      'a value holding an opaque read',
      AB,
      Num.add(
        Expr.opaque({ name: 'a', reads: [$.a] }, env => env.a),
        $.b,
      ),
    ],
    ['a custom operation whose claimed law has no evidence', AB, unclaimed(Num.add($.a, $.b))],
  ]

  it.each(cases)('%s', async (_, transition, value) => {
    for (const decide of [undefined, unknown]) {
      const plan = await Effect.runPromise(
        Change.plan(transition, value, { facts, ...(decide === undefined ? {} : { decide }) }),
      )
      expect(plan._tag).toBe('Evaluate')
    }
  })

  it('a decider that answers unknown leaves the value to recompute, undecided', () => {
    const { asked, decide } = counted(unknown)
    const Double = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, Num.mul(state.a, 2))],
    })
    const plan = Effect.runSync(Change.plan(Double, Eq.is(Num.rem($.a, 2), 0), { decide }))
    expect(plan).toEqual(
      Change.Plan.Evaluate({ reason: Change.Reason.Undecided({ detail: 'fixture: timed out' }) }),
    )
    expect(asked).toHaveLength(1)
  })
})

describe('a total over keyed rows under a transfer between two keys', () => {
  const Account = Schema.Struct({ id: Schema.String, balance: Small })
  const Accounts = Arr.keyed(Account, each => each.id)
  const State = Schema.Struct({ accounts: Accounts })
  const Move = Schema.Struct({ from: Schema.String, to: Schema.String, amount: between(0, 100) })
  const $ = Path.from(State)
  const facts = Abstract.facts({ state: State, input: Move })
  const total = Arr.sum($.accounts, account => account.balance)
  type Guard = 'held and apart' | 'held' | 'apart'
  const transferOf = (guard: Guard, fee = 0) =>
    Transition.make({
      state: State,
      input: Move,
      when: ({ state, input }) => {
        const held = Bool.and(
          Arr.any(state.accounts, account => Eq.is(account.id, input.from)),
          Arr.any(state.accounts, account => Eq.is(account.id, input.to)),
        )
        const apart = Bool.not(Eq.is(input.from, input.to))
        return guard === 'held' ? held : guard === 'apart' ? apart : Bool.and(held, apart)
      },
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.accounts,
          account => Bool.or(Eq.is(account.id, input.from), Eq.is(account.id, input.to)),
          account => ({
            balance: Expr.when(Eq.is(account.id, input.from), {
              then: Num.sub(account.balance, input.amount),
              else: Num.add(account.balance, Num.sub(input.amount, fee)),
            }),
          }),
        ),
      ],
    })
  const s0 = {
    accounts: Keyed.make(Accounts, [
      { id: 'x', balance: 40 },
      { id: 'y', balance: 2 },
    ]),
  }

  it('is preserved where both keys are held and apart, naming the rows and the Schema', () => {
    const plan = Effect.runSync(Change.plan(transferOf('held and apart'), total, { facts }))
    expect(kind(plan)).toBe('Keep Rows')
    if (plan._tag !== 'Keep' || plan.evidence._tag !== 'Rows') return
    expect(plan.evidence.list).toEqual(['accounts'])
    expect(plan.evidence.keys).toHaveLength(2)
    expect(plan.evidence.before).toEqual(plan.evidence.after)
    expect(assumesState(plan.receipt, State)).toBe(true)
    const after = Result.getOrThrow(
      Transition.step(transferOf('held and apart'), s0, { from: 'x', to: 'y', amount: 30 }),
    ).state
    expect(Expr.eval(total, after)).toBe(Expr.eval(total, s0))
  })

  it('is not preserved under a fee, under keys that may be equal, or a key the list may not hold', () => {
    for (const transition of [
      transferOf('held and apart', 1),
      transferOf('held'),
      transferOf('apart'),
    ]) {
      const plan = Effect.runSync(Change.plan(transition, total, { facts }))
      // Updated from the rows the step changes instead, which is sound for any keys.
      expect(kind(plan)).toBe('Update Rows')
    }
    // With equal keys the one row is only the source: it loses the amount and nothing gains it.
    const same = Result.getOrThrow(
      Transition.step(transferOf('held'), s0, { from: 'x', to: 'x', amount: 30 }),
    ).state
    expect(Expr.eval(total, same)).not.toBe(Expr.eval(total, s0))
  })
})

describe('a change carried through three operators', () => {
  const State = Schema.Struct({ price: Small, qty: Small, wide: Schema.Int })
  const $ = Path.from(State)
  const Add = Schema.Struct({ n: between(-10, 10) })
  const facts = Abstract.facts({ state: State, input: Add })
  const AddQty = Transition.make({
    state: State,
    input: Add,
    apply: ({ state, input }) => [Transition.set(state.qty, Num.add(state.qty, input.n))],
  })
  const line = Num.mul(Num.add(Num.mul($.price, $.qty), Num.mul($.qty, 500)), 2)

  it('shifts the value by a term that equals it evaluated afresh', () => {
    const plan = Effect.runSync(Change.plan(AddQty, line, { facts }))
    expect(kind(plan)).toBe('Update Term')
    expect(assumesState(receiptOf(plan), State)).toBe(true)
    for (const [price, qty, n] of [
      [7, 3, 2],
      [-1000, 1000, -10],
      [0, -5, 10],
      [999, -999, 0],
    ] as const) {
      const before = { price, qty, wide: 0 }
      const after = Result.getOrThrow(Transition.step(AddQty, before, { n })).state
      const followed = Change.next(plan, {
        held: Expr.eval(line, before),
        before: { state: before, input: { n } },
        evaluate: () => expect.fail('an update by a term is not evaluated'),
      })
      expect(followed).toBe(Expr.eval(line, after))
    }
  })

  it('is recompute where an intermediate may leave the safe range', () => {
    const wide = Num.mul(Num.add(Num.mul($.wide, $.qty), Num.mul($.qty, 500)), 2)
    expect(Effect.runSync(Change.plan(AddQty, wide, { facts }))._tag).toBe('Evaluate')
    // wide · qty leaves the range at qty 3, though the term's value would not, were it computed apart.
    const edge = { price: 0, qty: 3, wide: 2 ** 52 }
    expect(Result.isFailure(Expr.evalResult(Num.mul($.wide, $.qty), edge))).toBe(true)
  })
})

describe('a step whose guard nothing satisfies', () => {
  const State = Schema.Struct({ a: Small, b: Small })
  const $ = Path.from(State)

  it('is reported as never admitted on its row, by the facts or by the decider', async () => {
    const ByFacts = Transition.make({
      state: State,
      input: NoInput,
      when: ({ state }) => Ord.gt(state.a, 5000),
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 1))],
    })
    const ByDecider = Transition.make({
      state: State,
      input: NoInput,
      when: ({ state }) => Bool.and(Ord.gt(state.a, state.b), Ord.gt(state.b, state.a)),
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 1))],
    })
    const facts = Abstract.facts({ state: State, input: NoInput })
    const value = Num.add($.a, 1)
    const planned = await Effect.runPromise(
      Change.plans(
        { transitions: [ByFacts, ByDecider], values: [value] },
        { facts: () => facts, decide: z3 },
      ),
    )
    expect(
      planned.rows.map(({ admission }) =>
        Change.Admission.$match(admission, {
          Possible: () => 'possible',
          Never: ({ stage }) => stage,
        }),
      ),
    ).toEqual(['rules', 'decider'])
    // Each pair is kept: a step that is never taken changes nothing.
    expect(planned.rows.map(({ plans: [only] }) => kind(only.plan))).toEqual([
      'Keep NeverAdmitted',
      'Keep NeverAdmitted',
    ])
    // The decider's claim assumes the Schemas it was asked over.
    const second = planned.rows[1]!.admission
    expect(Change.Admission.$is('Never')(second) && assumesState(second.receipt, State)).toBe(true)
    expect(planned.rows.map(({ questions }) => questions.admission)).toEqual([0, 1])
  }, 120_000)
})

describe('one proof for a family of values over a shared total', () => {
  const State = Schema.Struct({ a: Small, b: Small })
  const $ = Path.from(State)
  const Amount = Schema.Struct({ amount: Small })
  const Transfer = Transition.make({
    state: State,
    input: Amount,
    apply: ({ state, input }) => [
      Transition.set(state.a, Num.sub(state.a, input.amount)),
      Transition.set(state.b, Num.add(state.b, input.amount)),
    ],
  })
  const total = Num.add($.a, $.b)
  // Written apart: each builds its own total, which is one part by its definition.
  const tripled = Num.mul(Num.add($.a, $.b), 3)
  const positive = Ord.gte(Num.add($.a, $.b), 0)
  const leaning = Num.add(Num.add($.a, $.b), $.a)

  it('asks the decider once for the total, and answers both values from it', async () => {
    // No facts, so the total's linear form has no range proof and only the decider can keep it.
    const pair = counted(z3)
    await Effect.runPromise(
      Change.plans(
        { transitions: [Transfer], values: [tripled, positive] },
        { decide: pair.decide },
      ),
    )
    expect(pair.asked).toHaveLength(1)
    // The total itself, written twice, is one value to the decider.
    const twice = counted(z3)
    const totals = await Effect.runPromise(
      Change.plans(
        { transitions: [Transfer], values: [total, Num.add($.a, $.b)] },
        { decide: twice.decide },
      ),
    )
    const [totalsRow] = totals.rows
    expect([kind(totalsRow!.plans[0].plan), kind(totalsRow!.plans[1].plan)]).toEqual([
      'Keep Decided',
      'Keep Decided',
    ])
    expect(twice.asked).toHaveLength(1)
    const { asked, decide } = counted(z3)
    const planned = await Effect.runPromise(
      Change.plans({ transitions: [Transfer], values: { tripled, positive, leaning } }, { decide }),
    )
    const { plans } = planned.rows[0]!
    for (const plan of [plans.tripled.plan, plans.positive.plan]) {
      expect(kind(plan)).toBe('Keep Parts')
      if (plan._tag !== 'Keep' || plan.evidence._tag !== 'Parts') continue
      expect(plan.evidence.parts.map(part => [Node.key(part.term), part.by._tag])).toEqual([
        [Node.key(Path.nodeOf(total)), 'Decided'],
      ])
      expect(assumesState(plan.receipt, State)).toBe(true)
    }
    // The third also reads a written field outside the total: it is asked whole, and changes.
    expect(kind(plans.leaning.plan)).toBe('Evaluate Witness')
    // Once for the total, shared by all three, and once for the third whole.
    expect(asked).toHaveLength(2)
    expect(new Set(asked).size).toBe(2)
  }, 120_000)
})

describe('the budget of undecided pairs across a machine', () => {
  const State = Schema.Struct({ a: Small, b: Small })
  const $ = Path.from(State)
  const Double = Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.a, Num.mul(state.a, 2))],
  })
  const Triple = Transition.make({
    state: State,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.b, Num.mul(state.b, 3))],
  })
  const evenA = Eq.is(Num.rem($.a, 2), 0)
  const evenB = Eq.is(Num.rem($.b, 2), 0)

  it('asks as many questions as it allows, and names the pairs left', () => {
    const { asked, decide } = counted(() => Effect.succeed(Verdict.True()))
    const planned = Effect.runSync(
      Change.plans(
        { transitions: [Double, Triple], values: { evenA, evenB } },
        { decide, budget: { questions: 1 } },
      ),
    )
    expect(asked).toHaveLength(1)
    expect(planned.report.pairs).toEqual({ footprints: 2, rules: 0, decider: 1, none: 1 })
    expect(planned.report.questions).toEqual({ admission: 0, values: 1 })
    expect(planned.report.undecided).toEqual([
      {
        transition: Triple,
        key: 'evenB',
        reason: 'the budget of 1 decider questions is spent',
      },
    ])
    expect(planned.rows[1]!.plans.evenB.plan).toEqual(
      Change.Plan.Evaluate({
        reason: Change.Reason.Undecided({ detail: 'the budget of 1 decider questions is spent' }),
      }),
    )
  })
})

describe('a decider answer kept in an EvidenceStore', () => {
  const Counter = Schema.Struct({ count: between(0, 1000) })
  const $ = Path.from(Counter)
  const Bump = Transition.make({
    state: Counter,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 2))],
  })
  const even = Eq.is(Num.rem($.count, 2), 0)

  /** A solver that answers `answer` and counts the problems it is asked. */
  const solverOf = (answer: () => Prove.SolverAnswer, version = '1') => {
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
  it('is served on the next run without asking, whatever the timeout, which a proof does not depend on', async () => {
    const { asked, layer } = solverOf(() => Prove.SolverAnswer.Unsat())
    const store = Layer.merge(layer, Artifact.EvidenceStore.layerMemory)
    const plans = await Effect.runPromise(
      Effect.gen(function* () {
        const cold = yield* Change.plan(Bump, even, { decide: Prove.changeDecider() })
        const warm = yield* Change.plan(Bump, even, { decide: Prove.changeDecider() })
        const otherTimeout = yield* Change.plan(Bump, even, {
          decide: Prove.changeDecider({ timeoutMs: 1234 }),
        })
        return [cold, warm, otherTimeout]
      }).pipe(Effect.provide(store)),
    )
    expect(plans.map(kind)).toEqual(['Keep Decided', 'Keep Decided', 'Keep Decided'])
    expect(asked.count).toBe(1)
  })

  it('never keeps an unknown', async () => {
    const { asked, layer } = solverOf(() =>
      Prove.SolverAnswer.Undecided({
        reason: 'fixture: timeout',
        obligation: { kind: 'budget', detail: 'timeout' },
      }),
    )
    const plans = await Effect.runPromise(
      Effect.all([
        Change.plan(Bump, even, { decide: Prove.changeDecider() }),
        Change.plan(Bump, even, { decide: Prove.changeDecider() }),
      ]).pipe(Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory))),
    )
    expect(plans.map(kind)).toEqual(['Evaluate Undecided', 'Evaluate Undecided'])
    expect(asked.count).toBe(2)
  })

  it('is not served for another state Schema, though the question reads the same', async () => {
    const { asked, layer } = solverOf(() => Prove.SolverAnswer.Unsat())
    // The same `count` field beside another: the question's paths are the same, its state is not.
    const Wider = Schema.Struct({ count: Counter.fields.count, other: Small })
    const WideBump = Transition.make({
      state: Wider,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 2))],
    })
    const wideEven = Eq.is(Num.rem(Path.from(Wider).count, 2), 0)
    await Effect.runPromise(
      Effect.all([
        Change.plan(Bump, even, { decide: Prove.changeDecider() }),
        Change.plan(WideBump, wideEven, { decide: Prove.changeDecider() }),
      ]).pipe(Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory))),
    )
    expect(asked.count).toBe(2)
  })

  it('is served for the same question asked through another value or transition', async () => {
    const { asked, layer } = solverOf(() => Prove.SolverAnswer.Unsat())
    const Again = Transition.make({
      state: Counter,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 2))],
    })
    await Effect.runPromise(
      Effect.all([
        Change.plan(Bump, even, { decide: Prove.changeDecider() }),
        Change.plan(Again, Eq.is(Num.rem($.count, 2), 0), { decide: Prove.changeDecider() }),
      ]).pipe(Effect.provide(Layer.merge(layer, Artifact.EvidenceStore.layerMemory))),
    )
    expect(asked.count).toBe(1)
  })
})

describe('the skill reference example', () => {
  it('compiles and gives what the reference says', async () => {
    const Small = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))
    const Accounts = Schema.Struct({ a: Small, b: Small })
    const $ = Path.from(Accounts)
    const Transfer = Transition.make({
      state: Accounts,
      input: Schema.Struct({ amount: Small }),
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.sub(state.a, input.amount)),
        Transition.set(state.b, Num.add(state.b, input.amount)),
      ],
    })
    const values = {
      tripled: Num.mul(Num.add($.a, $.b), 3),
      positive: Ord.gte(Num.add($.a, $.b), 0),
    }
    const { rows, report } = await Effect.runPromise(
      Change.plans(
        { transitions: [Transfer], values },
        { decide: Prove.changeDecider(), budget: { questions: 50 } },
      ),
    )
    const { plans } = rows[0]!
    const state = { a: 10, b: 20 }
    const next = Change.next(plans.tripled.plan, {
      held: 90,
      before: { state, input: { amount: 5 } },
      evaluate: () => Expr.eval(values.tripled, { a: 5, b: 25 }),
    })
    expect([plans.tripled.plan._tag, plans.positive.plan._tag, next]).toEqual(['Keep', 'Keep', 90])
    expect(report.questions).toEqual({ admission: 0, values: 1 })
  }, 120_000)
})
