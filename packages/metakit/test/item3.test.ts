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
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { keptSource, rowWise } from '../src/changeRules.js'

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
): Change.Plan<unknown> =>
  Effect.runSync(
    Change.plan(transition, derived, { facts: Abstract.facts({ state: State, input }) }),
  )

/** A plan's action and what it rests on: `Keep Linear`, `KeepWhile`, `Update Rows`, `Evaluate Witness`. */
const kind = (plan: Change.Plan<unknown>): string =>
  Change.Plan.$match(plan, {
    Keep: ({ evidence }) => `Keep ${evidence._tag}`,
    KeepWhile: () => 'KeepWhile',
    Update: ({ change }) => `Update ${change._tag}`,
    Evaluate: ({ reason }) => `Evaluate ${reason._tag}`,
  })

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
  const next = Change.next(plan, {
    held,
    before: { state, input },
    evaluate: () => {
      evaluations++
      return Expr.eval(derived, after)
    },
  })
  expect(next).toEqual(Expr.eval(derived, after))
  return { plan, evaluations }
}

/**
 * `derived` after one step from `state`, following its plan as a runtime does:
 * an update by rows moved by the keeper `Kept.fromExpr` builds, fed the
 * step's row changes of `lines`.
 */
const followedByRows = <I, E>(
  transition: Transition.Transition<State, I, E>,
  derived: Expr.Expr<State, unknown>,
  state: State,
  input: I,
): unknown => {
  const stepped = Result.getOrThrow(Machine.stepObserved(transition, state, input))
  return Change.next(planOf(transition, derived, ById), {
    held: Expr.eval(derived, state),
    before: { state, input },
    evaluate: () => Expr.eval(derived, stepped.state),
    rows: () => {
      const { pipeline } = Kept.fromExpr(derived)
      const entries = state.lines.toArray().map(line => [line.id, line] as const)
      const deltas = Kept.deltasFromObserved(
        ['lines'],
        state.lines,
        stepped.state.lines,
        stepped.writes,
      )
      const start = Kept.initPipeline(pipeline, entries, state)
      const out = Kept.pipelineOutcome(Kept.stepPipeline(start, deltas).state)
      return out._tag === 'Value' ? out.value : out
    },
  })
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
    expect(reads.must).toEqual([['lines', Graph.Dynamic.Membership()]])
    expect(Graph.disjoint(Graph.ofState(Transition.footprint(Bump)).writes, reads)).toBe(true)
  })

  it('is kept by its footprints, and the count is evaluated zero times across the step', () => {
    const { plan, evaluations } = evaluationsAcross(Bump, count, { id: 'a' }, ById)
    expect(kind(plan)).toBe('Keep Footprints')
    expect(evaluations).toBe(0)
  })

  it('keeps its count under a key write that commits: one giving two rows a key is refused', () => {
    const Move = Schema.Struct({ id: Schema.String, to: Schema.String })
    const Rename = Transition.make({
      state: State,
      input: Move,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ id: input.to })),
      ],
    })
    // The footprint of a key write names the whole list, so the plan does not lean on this.
    expect(kind(planOf(Rename, count, Move))).not.toBe('Keep Footprints')
    expect(Result.isFailure(Transition.step(Rename, s0, { id: 'a', to: 'b' }))).toBe(true)
    const renamed = Result.getOrThrow(Transition.step(Rename, s0, { id: 'a', to: 'z' })).state
    expect(Expr.eval(count, renamed)).toBe(Expr.eval(count, s0))
  })

  it('is reached by an insertion and a removal', () => {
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
    expect(kind(planOf(Add, count))).not.toBe('Keep Footprints')
    expect(kind(planOf(Drop, count))).not.toBe('Keep Footprints')
  })

  it('is met by a write of a whole element or a position, even one built by hand', () => {
    const reads = Graph.readsOf(count, State)
    const writes = (...places: ReadonlyArray<Graph.Place>): Graph.Writes<'state'> => ({
      root: Graph.Root.State,
      must: places,
      may: [],
    })
    expect(Graph.disjoint(writes(['lines', '*', 'qty']), reads)).toBe(true)
    expect(Graph.disjoint(writes(['lines', '*', 'id']), reads)).toBe(true)
    expect(Graph.disjoint(writes(['lines', '*']), reads)).toBe(false)
    expect(Graph.disjoint(writes(['lines', '0', 'qty']), reads)).toBe(false)
  })

  it('reads the membership of a fold whose body reads nothing of its element', () => {
    const viaFold = Arr.count($.lines, () => true)
    expect(kind(planOf(Bump, viaFold))).toBe('Keep Footprints')
    // A count that tests a field reads that field.
    expect(
      kind(
        planOf(
          Bump,
          Arr.count($.lines, row => Ord.gt(row.qty, 2)),
        ),
      ),
    ).not.toBe('Keep Footprints')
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
    expect(kind(plan)).toBe('Keep Linear')
    if (plan._tag !== 'Keep' || plan.evidence._tag !== 'Linear') return
    const form = {
      constant: 0,
      terms: [
        [['state', 'a'], 1],
        [['state', 'b'], 1],
      ],
    }
    expect(plan.evidence.before).toEqual(form)
    expect(plan.evidence.after).toEqual(form)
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
    // The fee moves the total by a term read before the step (item 21), not by nothing.
    const plan = planOf(Fee, total)
    expect(kind(plan)).toBe('Update Term')
    const after = Expr.eval(total, Result.getOrThrow(Transition.step(Fee, s0, { amount: 5 })).state)
    const followed = Change.next(plan, {
      held: Expr.eval(total, s0),
      before: { state: s0, input: { amount: 5 } },
      evaluate: () => expect.fail('an update by a term is not evaluated'),
    })
    expect(followed).toBe(after)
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
    expect(plan._tag).toBe('Evaluate')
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
    expect(plan._tag).toBe('Evaluate')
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
    expect(planOf(Shift, cancels)._tag).toBe('Evaluate')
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
    expect(planOf(Zero, $.a)._tag).toBe('Evaluate')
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
    expect(planOf(Reset, sum, Point)._tag).toBe('Evaluate')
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
    expect(planOf(Transfer, hidden)._tag).toBe('Evaluate')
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
    expect(kind(planOf(Guarded, Num.add($.big, $.bigger)))).toBe('Keep Linear')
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
    expect(planOf(BigTransfer, Num.add($.big, $.bigger))._tag).toBe('Evaluate')
  })
})

describe('a reorder against a count', () => {
  const Reorder = Transition.make({
    state: State,
    input: ById,
    apply: ({ state, input }) => [Transition.move(state.lines, input.id, 0)],
  })

  it('is kept: the step only reorders the rows, and the count reads how many there are', () => {
    const plan = planOf(Reorder, Arr.count($.lines), ById)
    expect(plan._tag).toBe('Keep')
    if (plan._tag === 'Keep') expect(plan.evidence._tag).toBe('Footprints')
    const { evaluations } = evaluationsAcross(Reorder, Arr.count($.lines), { id: 'b' }, ById)
    expect(evaluations).toBe(0)
  })

  it('is not preserved for what reads the order: the first row', () => {
    const first = Arr.find($.lines, () => true)
    expect(planOf(Reorder, first, ById)._tag).toBe('Evaluate')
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
    expect(plan._tag).not.toBe('Keep')
    const next = Result.getOrThrow(Transition.step(SetB, flipped, { b: 9 })).state
    expect(
      Change.next(plan, {
        held: Expr.evalResult(pick, flipped),
        before: { state: flipped, input: { b: 9 } },
        evaluate: () => Expr.evalResult(pick, next),
      }),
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

  it('is kept while the value held is true: true stays true', () => {
    const plan = planOf(Deposit, rich)
    expect(plan._tag).toBe('KeepWhile')
    if (plan._tag !== 'KeepWhile') return
    expect(plan.evidence).toEqual(
      Change.KeepCondition.Monotone({
        read: ['balance'],
        moves: 'up',
        comparison: 'ord.gte',
        stable: true,
      }),
    )
    expect(plan.receipt.assumptions.length).toBeGreaterThan(0)
  })

  it('evaluates it zero times while it is true and once while it is false', () => {
    // At 1000 `rich` holds, and `Small` takes no more: a deposit of 0 is the one the step keeps.
    const whileTrue = evaluationsAcross(Deposit, rich, { amount: 0 }, NonNegative, {
      ...s0,
      balance: 1000,
    })
    expect(whileTrue.evaluations).toBe(0)
    const whileFalse = evaluationsAcross(Deposit, rich, { amount: 5 }, NonNegative)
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
    expect(planOf(Adjust, rich, AnyAmount)._tag).toBe('Evaluate')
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
    expect(
      plan._tag === 'KeepWhile' &&
        plan.evidence._tag === 'Monotone' &&
        plan.evidence.stable === false &&
        plan.evidence.moves === 'down',
    ).toBe(true)
  })

  it('is not conditional where the other side reads the written path', () => {
    // Under a deposit, balance >= 2·balance can turn false: the right side moves faster.
    const outpaced = Ord.gte($.balance, Num.mul($.balance, 2))
    expect(planOf(Deposit, outpaced)._tag).toBe('Evaluate')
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
    expect(planOf(Both, Ord.gte($.balance, $.a))._tag).toBe('Evaluate')
  })
})

describe('a total over keyed rows under a write to one row', () => {
  const total = Arr.sum($.lines, row => Num.mul(row.qty, row.price))

  it('is updated from the row changes of the list', () => {
    const plan = planOf(Bump, total, ById)
    expect(plan).toMatchObject({ _tag: 'Update', change: { _tag: 'Rows', list: ['lines'] } })
    // An integer total is exact only over rows the state Schema holds to integers.
    expect(
      plan._tag === 'Update' &&
        plan.receipt.assumptions.some(
          assumption => assumption._tag === 'Schema' && assumption.schema.ast === State.ast,
        ),
    ).toBe(true)
    // `next` moves it by the keeper it is handed, and does not evaluate it.
    const moved = Change.next(plan, {
      held: Expr.eval(total, s0),
      before: { state: s0, input: { id: 'a' } },
      evaluate: () => expect.fail('an update by rows is not evaluated'),
      rows: list => (list.join('.') === 'lines' ? 99 : -1),
    })
    expect(moved).toBe(99)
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
    expect(planOf(BumpAndWeigh, weighted, ById)._tag).toBe('Evaluate')
    expect(kind(planOf(Bump, weighted, ById))).toBe('Update Rows')
    const byPoint = Arr.sum($.lines, row => Num.mul(row.qty, $.pt.x))
    const BumpAndMove = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
        Transition.set(state.pt.x, Num.add(state.pt.x, 1)),
      ],
    })
    // The later check for writes to a row's weight also forces Evaluate, masking a
    // classification that mistakes the longer sibling path pt.x for a row field.
    const { list } = Option.getOrThrow(keptSource(Path.nodeOf(byPoint)))
    const updates = BumpAndMove.writes.filter(write => rowWise(write, list))
    expect(updates.map(write => write.target)).toEqual([list])
    expect(planOf(BumpAndMove, byPoint, ById)._tag).toBe('Evaluate')
  })

  it('is not updated from row changes where the list is replaced whole', () => {
    const Lists = Schema.Struct({ lines: Lines, other: Lines })
    const Swap = Transition.make({
      state: Lists,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.lines, state.other)],
    })
    const Filter = Transition.make({
      state: Lists,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.lines,
          Arr.keep(state.lines, row => Ord.gt(row.qty, 1)),
        ),
      ],
    })
    const sum = Arr.sum(Path.from(Lists).lines, row => row.qty)
    // Every row of another list would be diffed: no cheaper than evaluating.
    expect(kind(Effect.runSync(Change.plan(Swap, sum)))).toBe('Evaluate Reaches')
    // A list filtered from its own rows loses rows, which its keeper follows.
    expect(kind(Effect.runSync(Change.plan(Filter, sum)))).toBe('Update Rows')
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
    expect(plan._tag).toBe('Evaluate')
  })

  it('evaluates a fold whose row terms read its own list outside the row', () => {
    const Insert = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [
        Transition.insert(state.lines, { id: input.id, qty: 0, price: 0 }),
      ],
    })
    const Remove = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    })
    const bars: State = {
      ...s0,
      lines: Keyed.make(Lines, [
        { id: 'a', qty: 1, price: 1 },
        { id: 'b', qty: 5, price: 1 },
      ]),
    }
    const evaluated = <E>(
      transition: Transition.Transition<State, { readonly id: string }, E>,
      value: Expr.Expr<State, unknown>,
    ) => {
      expect(planOf(transition, value, ById), Expr.show(value)).toMatchObject({
        _tag: 'Evaluate',
        reason: { _tag: 'Reaches', detail: expect.stringContaining('outside the row') },
      })
      const after = Result.getOrThrow(Transition.step(transition, bars, { id: 'a' })).state
      expect(followedByRows(transition, value, bars, { id: 'a' })).toEqual(Expr.eval(value, after))
    }
    const least = Arr.min($.lines, row => row.qty)
    // A `keep` measuring each row against the least: one row's change moves the bar for all.
    evaluated(Bump, Arr.count(Arr.keep($.lines, row => Ord.gt(row.qty, least))))
    // The fold's own `where`, and its value.
    evaluated(
      Bump,
      Arr.count($.lines, row => Ord.gt(row.qty, least)),
    )
    evaluated(
      Remove,
      Arr.max($.lines, row => Num.add(row.qty, Arr.count($.lines))),
    )
    evaluated(
      Insert,
      Arr.every($.lines, row => Ord.lt(row.qty, Arr.count($.lines))),
    )
    // A read of a list the step leaves alone stays an update by rows.
    expect(
      kind(
        planOf(
          Bump,
          Arr.sum($.lines, row => Num.add(row.qty, $.a)),
          ById,
        ),
      ),
    ).toBe('Update Rows')
  })

  it('moves a least or greatest by its rows to what evaluating gives: a number, or null over no rows', () => {
    const Remove = Transition.make({
      state: State,
      input: ById,
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    })
    const one: State = { ...s0, lines: Keyed.make(Lines, [{ id: 'a', qty: 3, price: 1 }]) }
    const above = Arr.keep($.lines, row => Ord.gt(row.qty, 2))
    for (const value of [
      Arr.max($.lines, row => row.qty),
      Arr.min($.lines, row => row.qty),
      Arr.min(above, row => row.qty),
    ]) {
      expect(kind(planOf(Remove, value, ById)), Expr.show(value)).toBe('Update Rows')
      for (const [state, id] of [
        [s0, 'a'],
        [one, 'a'],
      ] as const) {
        const after = Result.getOrThrow(Transition.step(Remove, state, { id })).state
        expect(followedByRows(Remove, value, state, { id }), Expr.show(value)).toEqual(
          Expr.eval(value, after),
        )
      }
    }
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
    expect(plan._tag).toBe('Evaluate')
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
    expect(kind(two)).toBe('Keep Decided')
    const one = await Effect.runPromise(Change.plan(by(1), even, { decide }))
    expect(kind(one)).toBe('Evaluate Witness')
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
    expect(kind(plan(answer(Verdict.True())))).toBe('Keep Decided')
    expect(plan(answer(Verdict.False(Option.some({ a: 1 }))))).toEqual(
      Change.Plan.Evaluate({ reason: Change.Reason.Witness({ env: { a: 1 } }) }),
    )
    expect(plan(answer(Verdict.Unknown('timed out')))).toEqual(
      Change.Plan.Evaluate({ reason: Change.Reason.Undecided({ detail: 'timed out' }) }),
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
    expect(Effect.runSync(Change.plan(Halve, Ord.gt($.f, 0), { decide }))._tag).toBe('Evaluate')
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
    let evaluated = 0
    const after = Change.next(plan, {
      held: 30,
      before: { state: { a: 10, b: 20 }, input: { amount: 5 } },
      evaluate: () => {
        evaluated++
        return Expr.eval(total, { a: 5, b: 25 })
      },
    })
    expect([kind(plan), after, evaluated]).toEqual(['Keep Linear', 30, 0])
  })
})
