/**
 * W12 item 3: what a step does to a derived value, decided before either runs
 * (`@doeixd/metakit/change`). One test per clause of the item's done-when;
 * `item3-soundness.test.ts` holds every answer to the steps it claims.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import * as Graph from '@doeixd/metakit/graph'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))
const Line = Schema.Struct({ id: Schema.String, qty: Small, price: Small })
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({
  lines: Lines,
  a: Small,
  b: Small,
  big: Schema.Int,
  bigger: Schema.Int,
  f: Schema.Finite,
  g: Schema.Finite,
  flag: Schema.Boolean,
  balance: Small,
  pt: Schema.Struct({ x: Small, y: Small }),
})
type State = typeof State.Type
const $ = Path.from(State)
const NonNegative = Schema.Struct({
  amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
})
const AnyAmount = Schema.Struct({ amount: Small })
const ById = Schema.Struct({ id: Schema.String })

const s0: State = {
  lines: Keyed.make(Lines, [
    { id: 'a', qty: 2, price: 10 },
    { id: 'b', qty: 3, price: 7 },
  ]),
  a: 40,
  b: 2,
  big: 1,
  bigger: 2,
  f: 0.1,
  g: 0.2,
  flag: true,
  balance: 990,
  pt: { x: 1, y: 2 },
}

const planOf = <I, E, Supplied>(
  transition: Transition.Transition<State, I, E, Supplied>,
  derived: Expr.Expr<State, unknown>,
  input: Schema.Top = NonNegative,
): Change.Plan =>
  Effect.runSync(
    Change.plan(transition, derived, { facts: Abstract.facts({ state: State, input }) }),
  )

/** Evaluations of `derived` across one step that follows its plan. */
const evaluationsAcross = <I, E>(
  transition: Transition.Transition<State, I, E>,
  derived: Expr.Expr<State, unknown>,
  input: I,
  input$: Schema.Top = NonNegative,
  state: State = s0,
) => {
  const plan = planOf(transition, derived, input$)
  const held = Expr.eval(derived, state)
  const after = Result.getOrThrow(Transition.step(transition, state, input)).state
  let evaluations = 0
  const next = Change.follow(plan, held, () => {
    evaluations++
    return Expr.eval(derived, after)
  })
  expect(next).toEqual(Expr.eval(derived, after))
  return { plan, evaluations }
}

const Bump = Transition.make({
  state: State,
  input: ById,
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
  ],
})

describe('a row-field write against a count of rows', () => {
  const count = Arr.count($.lines)

  it('reads which rows the list holds, apart from their fields', () => {
    const reads = Graph.readsOf(count, State)
    expect(reads.must).toEqual([['lines', Graph.Dynamic.Membership({ keys: ['id'] })]])
    expect(Graph.disjoint(Graph.ofState(Transition.footprint(Bump)).writes, reads)).toBe(true)
  })

  it('is unaffected, and the count is evaluated zero times across the step', () => {
    const { plan, evaluations } = evaluationsAcross(Bump, count, { id: 'a' }, ById)
    expect(plan._tag).toBe('Unaffected')
    expect(evaluations).toBe(0)
  })

  it('is reached by a write of a row key, an insertion and a removal', () => {
    const Rename = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [Transition.patch(state.lines, input.id, () => ({ id: 'z' }))],
    })
    const Add = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.lines, { id: 'c', qty: 1, price: 1 })],
    })
    const Drop = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    })
    expect(planOf(Rename, count)._tag).not.toBe('Unaffected')
    expect(planOf(Add, count)._tag).not.toBe('Unaffected')
    expect(planOf(Drop, count)._tag).not.toBe('Unaffected')
  })

  it('is met by a write of a row key or a whole element, even one built by hand', () => {
    const reads = Graph.readsOf(count, State)
    const writes = (...places: ReadonlyArray<Graph.Place>): Graph.Writes<'state'> => ({
      root: Graph.Root.State,
      must: places,
      may: [],
    })
    expect(Graph.disjoint(writes(['lines', '*', 'qty']), reads)).toBe(true)
    expect(Graph.disjoint(writes(['lines', '*', 'id']), reads)).toBe(false)
    expect(Graph.disjoint(writes(['lines', '*']), reads)).toBe(false)
    expect(Graph.disjoint(writes(['lines', '0', 'qty']), reads)).toBe(false)
  })

  it('reads the membership of a fold whose body reads nothing of its element', () => {
    const viaFold = Arr.count($.lines, () => true)
    expect(planOf(Bump, viaFold)._tag).toBe('Unaffected')
    // A count that tests a field reads that field.
    expect(
      planOf(
        Bump,
        Arr.count($.lines, row => Ord.gt(row.qty, 2)),
      )._tag,
    ).not.toBe('Unaffected')
  })
})

describe('a transfer between two integer fields against a total over both', () => {
  const Transfer = Transition.make({
    state: State,
    input: NonNegative,
    apply: ({ state, input }) => [
      Transition.set(state.a, Num.sub(state.a, input.amount)),
      Transition.set(state.b, Num.add(state.b, input.amount)),
    ],
  })
  const total = Num.add($.a, $.b)

  it('is preserved, with the linear forms and the Schemas it assumed as evidence', () => {
    const plan = planOf(Transfer, total)
    expect(plan._tag).toBe('Preserved')
    if (plan._tag !== 'Preserved') return
    expect(plan.by._tag).toBe('Linear')
    if (plan.by._tag !== 'Linear') return
    const form = {
      constant: 0,
      terms: [
        [['state', 'a'], 1],
        [['state', 'b'], 1],
      ],
    }
    expect(plan.by.before).toEqual(form)
    expect(plan.by.after).toEqual(form)
    expect(plan.receipt.assumptions.length).toBeGreaterThan(0)
    expect(plan.receipt.assumptions.every(assumption => assumption._tag === 'Schema')).toBe(true)
  })

  it('evaluates the total zero times across the step', () => {
    const { evaluations } = evaluationsAcross(Transfer, total, { amount: 30 })
    expect(evaluations).toBe(0)
  })

  it('is not preserved where the step takes a fee', () => {
    const Fee = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.sub(state.a, input.amount)),
        Transition.set(state.b, Num.add(state.b, Num.sub(input.amount, 1))),
      ],
    })
    // The fee moves the total by a term read before the step (item 21's `Shift`), not nothing.
    const plan = planOf(Fee, total)
    expect(plan._tag).toBe('Shift')
    if (plan._tag !== 'Shift') return
    expect(Change.shift(plan, Expr.eval(total, s0), { state: s0, input: { amount: 5 } })).toBe(
      Expr.eval(total, Result.getOrThrow(Transition.step(Fee, s0, { amount: 5 })).state),
    )
  })

  it('answers recompute over finite reals, which round', () => {
    const FloatTransfer = Transition.make({
      state: State,
      input: Schema.Struct({
        amount: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      }),
      apply: ({ state, input }) => [
        Transition.set(state.f, Num.sub(state.f, input.amount)),
        Transition.set(state.g, Num.add(state.g, input.amount)),
      ],
    })
    const sum = Num.add($.f, $.g)
    const plan = planOf(FloatTransfer, sum, FloatTransfer.inputSchema.pipe(Option.getOrThrow))
    expect(plan._tag).toBe('Recompute')
    // Rounding is why: 0.1 + 0.2 is not (0.1 - 0.7) + (0.2 + 0.7).
    const after = Result.getOrThrow(Transition.step(FloatTransfer, s0, { amount: 0.7 })).state
    expect(Expr.evalResult(sum, after)).not.toEqual(Expr.evalResult(sum, s0))
  })

  it('is not preserved over fraction literals, under facts that check every admitted environment', () => {
    // A union of fraction literals is not a number type, but every value it admits is a fraction.
    const values = [0.1, 0.2, 0.3] as const
    const Tenth = Schema.Literals(values)
    const Tenths = Schema.Struct({ p: Tenth, q: Tenth })
    const R = Schema.Struct({ r: Tenth })
    const t$ = Path.from(Tenths)
    const envs = values.flatMap(p =>
      values.flatMap(q => values.map(r => ({ state: { p, q }, input: { r } }))),
    )
    // As sound as facts can be: True where a condition holds on every environment, False on none.
    const exhaustive = {
      source: 'exhaustive',
      assumptions: [],
      decide: (node: Node.Node) => {
        const outs = envs.map(env => Expr.evalResult(Expr.fromNode(node), env))
        const all = (value: boolean) =>
          outs.every(out => Result.isSuccess(out) && out.success === value)
        return all(true)
          ? Verdict.True()
          : all(false)
            ? Verdict.False<never>()
            : Verdict.Unknown('mixed')
      },
    }
    const SetQ = Transition.make({
      state: Tenths,
      input: R,
      apply: ({ state, input }) => [Transition.set(state.q, input.r)],
    })
    const cancels = Num.sub(Num.add(t$.p, t$.q), t$.q)
    const plan = Effect.runSync(Change.plan(SetQ, cancels, { facts: exhaustive }))
    expect(plan._tag).toBe('Recompute')
    // Why: (0.1 + 0.1) - 0.1 is not (0.1 + 0.2) - 0.2.
    const after = Result.getOrThrow(Transition.step(SetQ, { p: 0.1, q: 0.1 }, { r: 0.2 })).state
    expect(Expr.eval(cancels, after)).not.toBe(Expr.eval(cancels, { p: 0.1, q: 0.1 }))
  })

  it('answers recompute where a part may leave the safe range though the forms agree', () => {
    const Shift = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [Transition.set(state.a, Num.sub(state.a, input.amount))],
    })
    const cancels = Num.sub(Num.add($.big, $.a), $.a)
    expect(planOf(Shift, cancels)._tag).toBe('Recompute')
    // Before the step big + a leaves the safe range; after it, it does not.
    const edge = { ...s0, big: Number.MAX_SAFE_INTEGER - 3, a: 5 }
    const after = Result.getOrThrow(Transition.step(Shift, edge, { amount: 10 })).state
    expect(Result.isFailure(Expr.evalResult(cancels, edge))).toBe(true)
    expect(Expr.evalResult(cancels, after)).toEqual(Result.succeed(Number.MAX_SAFE_INTEGER - 3))
  })

  it('evaluates a bare read of a written field, which arithmetic stores as 0 where it held -0', () => {
    const Zero = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 0))],
    })
    expect(planOf(Zero, $.a)._tag).toBe('Recompute')
    const after = Result.getOrThrow(Transition.step(Zero, { ...s0, a: -0 }, { amount: 0 })).state
    expect(Object.is(after.a, -0)).toBe(false)
  })

  it('is not preserved where the step writes a whole the value reads a part of', () => {
    const Point = Schema.Struct({ pt: Schema.Struct({ x: Small, y: Small }) })
    const Reset = Transition.make({
      state: State,
      input: Point,
      apply: ({ state, input }) => [Transition.set(state.pt, input.pt)],
    })
    const sum = Num.add($.pt.x, $.pt.y)
    expect(planOf(Reset, sum, Point)._tag).toBe('Recompute')
    const after = Result.getOrThrow(Transition.step(Reset, s0, { pt: { x: 5, y: 5 } })).state
    expect(Expr.eval(sum, after)).not.toBe(Expr.eval(sum, s0))
  })

  it('reads no term through an opaque part, which a substitution cannot reach', () => {
    const Transfer = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [Transition.set(state.a, Num.add(state.a, input.amount))],
    })
    const hidden = Num.add(
      Expr.opaque({ name: 'a', reads: [$.a] }, env => env.a),
      0,
    )
    expect(planOf(Transfer, hidden)._tag).toBe('Recompute')
  })

  it('reads the bounds a guard admits, where the Schemas give none', () => {
    const Guarded = Transition.make({
      state: State,
      input: NonNegative,
      when: ({ state }) =>
        Bool.and(
          Bool.and(Ord.gte(state.big, 0), Ord.lte(state.big, 1000)),
          Bool.and(Ord.gte(state.bigger, 0), Ord.lte(state.bigger, 1000)),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.big, Num.sub(state.big, input.amount)),
        Transition.set(state.bigger, Num.add(state.bigger, input.amount)),
      ],
    })
    expect(planOf(Guarded, Num.add($.big, $.bigger))._tag).toBe('Preserved')
  })

  it('answers recompute where a part of the total may leave the safe range', () => {
    const BigTransfer = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [
        Transition.set(state.big, Num.sub(state.big, input.amount)),
        Transition.set(state.bigger, Num.add(state.bigger, input.amount)),
      ],
    })
    expect(planOf(BigTransfer, Num.add($.big, $.bigger))._tag).toBe('Recompute')
  })
})

describe('a reorder against a count', () => {
  const Reorder = Transition.make({
    state: State,
    input: ById,
    apply: ({ state, input }) => [Transition.move(state.lines, input.id, 0)],
  })

  it('is preserved: the step only reorders the rows, and the count reads which there are', () => {
    const plan = planOf(Reorder, Arr.count($.lines), ById)
    expect(plan).toEqual(
      Change.Plan.Preserved({
        by: Change.Preservation.Permutation({ lists: [['lines']] }),
        receipt: { assumptions: [], applied: [], leftAlone: [] },
      }),
    )
    const { evaluations } = evaluationsAcross(Reorder, Arr.count($.lines), { id: 'b' }, ById)
    expect(evaluations).toBe(0)
  })

  it('is not preserved for what reads the order: the first row', () => {
    const first = Arr.find($.lines, () => true)
    expect(planOf(Reorder, first, ById)._tag).toBe('Recompute')
  })
})

describe('a conditional value whose reads change', () => {
  const pick = Expr.when($.flag, { then: $.a, else: $.b })
  const Flip = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.flag, Bool.not(state.flag))],
  })
  const SetB = Transition.make({
    state: State,
    input: Schema.Struct({ b: Small }),
    apply: ({ state, input }) => [Transition.set(state.b, input.b)],
  })

  it('still sees the next write to the path it newly reads', () => {
    // With a and b equal, flipping leaves the value unchanged while its reads move from a to b.
    const equal = { ...s0, a: 5, b: 5 }
    const flipped = Result.getOrThrow(Transition.step(Flip, equal, {})).state
    expect(Expr.evalResult(pick, flipped)).toEqual(Expr.evalResult(pick, equal))
    const plan = planOf(SetB, pick, Schema.Struct({ b: Small }))
    expect(plan._tag).not.toBe('Unaffected')
    expect(plan._tag).not.toBe('Preserved')
    const next = Result.getOrThrow(Transition.step(SetB, flipped, { b: 9 })).state
    expect(
      Change.follow(plan, Expr.evalResult(pick, flipped), () => Expr.evalResult(pick, next)),
    ).toEqual(Result.succeed(9))
  })
})

describe('a threshold under a write that adds an amount', () => {
  const rich = Ord.gte($.balance, 1000)
  const Deposit = Transition.make({
    state: State,
    input: NonNegative,
    apply: ({ state, input }) => [
      Transition.set(state.balance, Num.add(state.balance, input.amount)),
    ],
  })

  it('is conditional on the value held: true stays true', () => {
    const plan = planOf(Deposit, rich)
    expect(plan._tag).toBe('Conditional')
    if (plan._tag !== 'Conditional') return
    expect(plan.stable).toBe(true)
    expect(plan.by).toEqual({ read: ['balance'], moves: 'up', comparison: 'ord.gte' })
    expect(plan.receipt.assumptions.length).toBeGreaterThan(0)
  })

  it('evaluates it zero times while it is true and once while it is false', () => {
    const whileTrue = evaluationsAcross(Deposit, rich, { amount: 5 }, NonNegative, {
      ...s0,
      balance: 1000,
    })
    expect(whileTrue.evaluations).toBe(0)
    const whileFalse = evaluationsAcross(Deposit, rich, { amount: 20 }, NonNegative)
    expect(whileFalse.evaluations).toBe(1)
  })

  it('answers recompute once the amount may be negative', () => {
    const Adjust = Transition.make({
      state: State,
      input: AnyAmount,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, input.amount)),
      ],
    })
    expect(planOf(Adjust, rich, AnyAmount)._tag).toBe('Recompute')
  })

  it('keeps false where the step moves the balance down', () => {
    const Withdraw = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })
    const plan = planOf(Withdraw, rich)
    expect(plan._tag === 'Conditional' && plan.stable).toBe(false)
    expect(plan._tag === 'Conditional' && plan.by.moves).toBe('down')
  })

  it('is not conditional where the other side reads the written path', () => {
    // Under a deposit, balance >= 2·balance can turn false: the right side moves faster.
    const outpaced = Ord.gte($.balance, Num.mul($.balance, 2))
    expect(planOf(Deposit, outpaced)._tag).toBe('Recompute')
    const at = { ...s0, balance: -5 }
    const after = Result.getOrThrow(Transition.step(Deposit, at, { amount: 10 })).state
    expect([Expr.eval(outpaced, at), Expr.eval(outpaced, after)]).toEqual([true, false])
  })

  it('is not conditional where the other side is written too', () => {
    const Both = Transition.make({
      state: State,
      input: NonNegative,
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, input.amount)),
        Transition.set(state.a, Num.add(state.a, 1)),
      ],
    })
    expect(planOf(Both, Ord.gte($.balance, $.a))._tag).toBe('Recompute')
  })
})

describe('a total over keyed rows under a write to one row', () => {
  const total = Arr.sum($.lines, row => Num.mul(row.qty, row.price))

  it('is a delta kept from the rows of the list', () => {
    const plan = planOf(Bump, total, ById)
    expect(plan._tag === 'Delta' && plan.source).toEqual(['lines'])
    // An integer total is exact only over rows the state Schema holds to integers.
    expect(
      plan._tag === 'Delta' &&
        plan.receipt.assumptions.some(
          assumption => assumption._tag === 'Schema' && assumption.schema === State,
        ),
    ).toBe(true)
  })

  it('is no delta where the step also writes what the rows are weighed by', () => {
    const weighted = Arr.sum($.lines, row => Num.mul(row.qty, $.a))
    const BumpAndWeigh = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
        Transition.set(state.a, Num.add(state.a, 1)),
      ],
    })
    expect(planOf(BumpAndWeigh, weighted, ById)._tag).toBe('Recompute')
    expect(planOf(Bump, weighted, ById)._tag).toBe('Delta')
  })

  it('is no delta over a list without a key, whose row changes have no key to follow', () => {
    const Plain = Schema.Struct({
      rows: Schema.Array(Schema.Struct({ id: Schema.String, w: Small })),
    })
    const BumpAll = Transition.make({
      state: Plain,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          () => true,
          row => ({ w: Num.add(row.w, 1) }),
        ),
      ],
    })
    const plan = Effect.runSync(
      Change.plan(
        BumpAll,
        Arr.sum(Path.from(Plain).rows, row => row.w),
      ),
    )
    expect(plan._tag).toBe('Recompute')
  })

  it('answers recompute for a total of finite reals', () => {
    const Real = Schema.Struct({
      rows: Arr.keyed(Schema.Struct({ id: Schema.String, w: Schema.Finite }), each => each.id),
    })
    const BumpW = Transition.make({
      state: Real,
      input: ById,
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.id, row => ({ w: Num.add(row.w, 1) })),
      ],
    })
    const plan = Effect.runSync(
      Change.plan(
        BumpW,
        Arr.sum(Path.from(Real).rows, row => row.w),
      ),
    )
    expect(plan._tag).toBe('Recompute')
  })
})

describe('Prove.changeDecider over Z3', () => {
  const Counter = Schema.Struct({
    count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  })
  const by = (n: number) =>
    Transition.make({
      state: Counter,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, n))],
    })
  const even = Eq.is(Num.rem(Path.from(Counter).count, 2), 0)

  it('shows parity preserved under adding two, and finds the step that adding one changes', async () => {
    const decide = Prove.changeDecider({ timeoutMs: 30_000 })
    const two = await Effect.runPromise(Change.plan(by(2), even, { decide }))
    expect(two._tag === 'Preserved' && two.by._tag).toBe('Decided')
    const one = await Effect.runPromise(Change.plan(by(1), even, { decide }))
    expect(one._tag === 'Recompute' && one.reason._tag).toBe('Witness')
  }, 120_000)
})

describe('the decider', () => {
  const Double = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, Num.mul(state.a, 2))],
  })
  const even = Eq.is(Num.rem($.a, 2), 0)

  it('is asked only what the rules leave, over integers, and its answer is the plan', () => {
    let asked = 0
    const answer =
      (verdict: Verdict.Verdict): Change.Decider =>
      () =>
        Effect.sync(() => {
          asked++
          return verdict
        })
    const plan = (decide: Change.Decider) => Effect.runSync(Change.plan(Double, even, { decide }))
    expect(plan(answer(Verdict.True()))._tag).toBe('Preserved')
    expect(plan(answer(Verdict.False(Option.some({ a: 1 }))))).toEqual(
      Change.Plan.Recompute({ reason: Change.Reason.Witness({ env: { a: 1 } }) }),
    )
    expect(plan(answer(Verdict.Unknown('timed out')))).toEqual(
      Change.Plan.Recompute({ reason: Change.Reason.Undecided({ detail: 'timed out' }) }),
    )
    expect(asked).toBe(3)
    // Footprints answer first: the count is not the decider's.
    Effect.runSync(Change.plan(Bump, Arr.count($.lines), { decide: answer(Verdict.True()) }))
    expect(asked).toBe(3)
  })

  it('is not asked about finite reals', () => {
    let asked = 0
    const decide: Change.Decider = () =>
      Effect.sync(() => {
        asked++
        return Verdict.True()
      })
    const Halve = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.f, Num.mul(state.f, 2))],
    })
    expect(Effect.runSync(Change.plan(Halve, Ord.gt($.f, 0), { decide }))._tag).toBe('Recompute')
    expect(asked).toBe(0)
  })

  it('is told only the conjuncts of a guard over integers, and asked no admission of the rest', () => {
    // Over reals (f + 0.1) + 0.2 == f + 0.3 always holds; over floats it fails at f = 0.
    const Guarded = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Bool.and(
          Bool.not(Eq.is(Num.add(Num.add(state.f, 0.1), 0.2), Num.add(state.f, 0.3))),
          Ord.gte(state.a, 0),
        ),
      apply: ({ state }) => [Transition.set(state.a, Num.mul(state.a, 2))],
    })
    const given: Array<string> = []
    const decide: Change.Decider = question =>
      Effect.sync(() => {
        given.push(Expr.show(Expr.fromNode(question.given)))
        return Verdict.Unknown('fixture')
      })
    Effect.runSync(Change.plan(Guarded, Eq.is(Num.rem($.a, 2), 0), { decide }))
    // Asked once whether the step admits anything, once about the value: both told `a >= 0` alone.
    const integerPart = Expr.show(Expr.in({ state: State }, ({ state }) => Ord.gte(state.a, 0)))
    expect(given).toEqual([integerPart, integerPart])
    expect(Result.isSuccess(Transition.step(Guarded, { ...s0, f: 0, a: 4 }, {}))).toBe(true)
  })
})

describe('the skill reference example', () => {
  it('compiles and gives what the reference says', () => {
    const Small = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))
    const Accounts = Schema.Struct({ a: Small, b: Small })
    const Amount = Schema.Struct({ amount: Small })
    const Transfer = Transition.make({
      state: Accounts,
      input: Amount,
      apply: ({ state, input }) => [
        Transition.set(state.a, Num.sub(state.a, input.amount)),
        Transition.set(state.b, Num.add(state.b, input.amount)),
      ],
    })
    const total = Num.add(Path.from(Accounts).a, Path.from(Accounts).b)
    const facts = Abstract.facts({ state: Accounts, input: Amount })
    const plan = Effect.runSync(Change.plan(Transfer, total, { facts }))
    expect(plan._tag).toBe('Preserved')
  })
})
