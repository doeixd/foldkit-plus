/**
 * Row 199's changes to change plans, from the review of W12 items 3 and 21
 * (`docs/design/metakit/probes/review-item3-2026-12-07.md`): the budget counts
 * every decider question, admission included (D3, probe q10); the decider
 * reads `supplied` (D8, probe q02); a stored proof is keyed by its question,
 * the Schema of `supplied` included and the timeout not (D7).
 */
import { Effect, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Prove from '@doeixd/metakit/prove'

const Int = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))
const State = Schema.Struct({ a: Int, b: Int })
const $ = Path.from(State)
const NoInput = Schema.Struct({})

/** A decider that answers `verdict` after `millis`, and counts what it is asked. */
const counting = (verdict: Verdict.Verdict, millis = 0) => {
  const asked = { count: 0 }
  const decide: Change.Decider = () =>
    Effect.sync(() => {
      asked.count++
    }).pipe(
      Effect.andThen(millis > 0 ? Effect.sleep(`${millis} millis`) : Effect.void),
      Effect.as(verdict),
    )
  return { asked, decide }
}

const plan = (decide: Change.Decider, budget: Change.Budget, transitions: number) =>
  Effect.runPromise(
    Change.plans(
      {
        transitions: Array.from({ length: transitions }, (_, k) =>
          Transition.make({
            state: State,
            input: NoInput,
            when: ({ state }) => Ord.gt(state.a, k),
            apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 2))],
          }),
        ),
        values: { parity: Num.rem($.a, 2) },
      },
      { decide, budget },
    ),
  )

describe('exact arithmetic is integer by Schema evidence', () => {
  enum Fraction {
    Half = 0.5,
    Whole = 1,
  }
  const Wide = Schema.Struct({
    unknown: Schema.Unknown,
    any: Schema.Any,
    fraction: Schema.Enum(Fraction),
    even: Schema.Literals([0, 2, 4]),
  })
  const w$ = Path.from(Wide)
  /** `field` read as a number: none of these Schemas is a number type. */
  const read = (field: keyof typeof Wide.fields) =>
    Expr.fromNode<typeof Wide.Type, number | null>(Path.nodeOf(w$[field]))
  /** Its value read as a number, doubled. */
  const twice = (path: Expr.Expr<never, unknown>) =>
    Num.mul(Expr.fromNode<never, number | null>(Path.nodeOf(path)), 2)
  const doublings = {
    unknown: Transition.make({
      state: Wide,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.unknown, twice(state.unknown))],
    }),
    any: Transition.make({
      state: Wide,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.any, twice(state.any))],
    }),
    fraction: Transition.make({
      state: Wide,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(state.fraction, Expr.fromNode(Path.nodeOf(twice(state.fraction)))),
      ],
    }),
    even: Transition.make({
      state: Wide,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(state.even, Expr.fromNode(Path.nodeOf(twice(state.even)))),
      ],
    }),
  }

  it('asks the decider about integer literals, and never about what may hold a fraction', () => {
    const { asked, decide } = counting(Verdict.Unknown('fixture'))
    const askedAbout = (field: keyof typeof Wide.fields) => {
      const before = asked.count
      Effect.runSync(Change.plan(doublings[field], Eq.is(Num.rem(read(field), 2), 0), { decide }))
      return asked.count - before
    }
    expect([
      askedAbout('unknown'),
      askedAbout('any'),
      askedAbout('fraction'),
      askedAbout('even'),
    ]).toEqual([0, 0, 0, 1])
  })
})

describe('the budget counts every decider question', () => {
  it('asks nothing at a budget of no questions, whether a step admits anything included', async () => {
    const { asked, decide } = counting(Verdict.Unknown('fixture'))
    const { rows, report } = await plan(decide, { questions: 0 }, 20)
    expect(asked.count).toBe(0)
    expect(report.questions).toEqual({ admission: 0, values: 0 })
    expect(report.undecided).toHaveLength(20)
    expect(report.undecided[0]!.reason).toBe('the budget of 0 decider questions is spent')
    expect(rows.every(row => row.plans.parity.plan._tag === 'Evaluate')).toBe(true)
  })

  it('counts admission questions in the budget and in the report, per transition', async () => {
    const { asked, decide } = counting(Verdict.Unknown('fixture'))
    const { rows, report } = await plan(decide, { questions: 5 }, 20)
    expect(asked.count).toBe(5)
    // Each of the first transitions asks whether it admits anything, then about the parity.
    expect(report.questions).toEqual({ admission: 3, values: 2 })
    expect(rows.slice(0, 4).map(row => row.questions)).toEqual([
      { admission: 1, values: 1 },
      { admission: 1, values: 1 },
      { admission: 1, values: 0 },
      { admission: 0, values: 0 },
    ])
  })

  it('stops asking once the milliseconds it allows are spent', async () => {
    const { asked, decide } = counting(Verdict.Unknown('fixture'), 30)
    const { report } = await plan(decide, { millis: 20 }, 5)
    expect(asked.count).toBe(1)
    expect(report.millis).toBeGreaterThanOrEqual(20)
    expect(report.undecided.map(({ reason }) => reason)).toContain(
      'the budget of 20 ms for the decider is spent',
    )
  })
})

describe('the decider reads supplied values', () => {
  const z3 = Prove.changeDecider({ timeoutMs: 30_000 })

  it('keeps a total under a transfer by a supplied amount, and finds a guard on one never passes', async () => {
    const Reading = Transition.make({
      state: State,
      input: NoInput,
      supplied: { now: Int },
      apply: ({ state, supplied }) => [
        Transition.set(state.a, Num.sub(state.a, supplied.now)),
        Transition.set(state.b, Num.add(state.b, supplied.now)),
      ],
    })
    const Never = Transition.make({
      state: State,
      input: NoInput,
      supplied: { now: Int },
      when: ({ supplied }) => Ord.gt(supplied.now, 5000),
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 1))],
    })
    // No facts: the total's linear form has no range proof, so only the decider keeps it.
    const { rows } = await Effect.runPromise(
      Change.plans(
        { transitions: [Reading, Never], values: { total: Num.add($.a, $.b) } },
        { decide: z3 },
      ),
    )
    expect(rows[0]!.plans.total.plan).toMatchObject({
      _tag: 'Keep',
      evidence: { _tag: 'Decided' },
    })
    expect(rows[1]!.admission).toMatchObject({ _tag: 'Never', stage: 'decider' })
  }, 120_000)
})

describe('a stored proof is keyed by its question', () => {
  /** A solver that proves whatever it is asked, and counts the problems. */
  const solver = () => {
    const asked = { count: 0 }
    const layer = Layer.succeed(Prove.Solver, {
      name: 'fixture',
      encoding: 'test-v1',
      version: Effect.succeed('1'),
      solve: () =>
        Effect.sync(() => {
          asked.count++
          return Prove.SolverAnswer.Unsat()
        }),
    })
    return { asked, store: Layer.merge(layer, Artifact.EvidenceStore.layerMemory) }
  }
  const bumpOver = <S extends Schema.Top>(supplied: { readonly now: S }) =>
    Transition.make({
      state: State,
      input: NoInput,
      supplied,
      apply: ({ state }) => [Transition.set(state.a, Num.add(state.a, 2))],
    })
  const even = Eq.is(Num.rem($.a, 2), 0)

  it('is not served for another supplied Schema, though the claim reads the same', async () => {
    const { asked, store } = solver()
    await Effect.runPromise(
      Effect.all([
        Change.plan(bumpOver({ now: Int }), even, { decide: Prove.changeDecider() }),
        Change.plan(bumpOver({ now: Schema.String }), even, { decide: Prove.changeDecider() }),
        Change.plan(bumpOver({ now: Int }), even, { decide: Prove.changeDecider() }),
      ]).pipe(Effect.provide(store)),
    )
    expect(asked.count).toBe(2)
  })
})
