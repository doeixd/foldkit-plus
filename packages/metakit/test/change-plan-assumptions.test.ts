import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { buildPlansByArm } from '../src/journalVisibleKept.js'

const State = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: -9, maximum: 9 })) })
const Input = Schema.Struct({})
const machine = Machine.make({
  state: State,
  transitions: {
    Set: Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 2)],
    }),
    Guarded: Transition.make({
      state: State,
      input: Input,
      when: ({ state }) => Eq.is(state.n, 1),
      apply: ({ state }) => [Transition.set(state.n, 2)],
    }),
  },
})
const n = Path.from(State).n
const total = Num.add(n, 1)
const derived = { total: { expr: total } }
const { Set, Guarded } = machine.transitions
const over = { transitions: [Set, Guarded], values: { total } }

const replay = (
  plans: Change.Plans<typeof Set | typeof Guarded, typeof over.values>,
  arm: 'Set' | 'Guarded',
) => {
  const visible = Visible.make(machine, { n: 1 }, { plans, derived })
  const after = Result.getOrThrow(
    Visible.enqueue(visible, {
      id: 'one',
      command: { _tag: 'Sent', arm, input: {}, supplied: {} },
    }),
  )
  expect(visible.derived.total).toBe(2)
  expect(after.state.n).toBe(2)
  expect(after.derived.total).toBe(Expr.eval(total, after.state))
}

it('an assumed fact can decide a value or refute admission without holding on the pending step', async () => {
  const decide = Prove.changeDecider({
    facts: [Prove.assume(Eq.is(n, 2), 'declared', 'n is two')],
    timeoutMs: 10_000,
  })
  const plans = await Effect.runPromise(Change.plans(over, { decide }))
  expect(plans.rows[0]!.plans.total.plan).toMatchObject({
    _tag: 'Keep',
    evidence: { _tag: 'Decided' },
  })
  expect(plans.rows[1]!.admission._tag).toBe('Never')
  expect(plans.rows[1]!.plans.total.plan).toMatchObject({
    _tag: 'Keep',
    evidence: { _tag: 'NeverAdmitted' },
  })
  for (const arm of ['Set', 'Guarded'] as const) replay(plans, arm)
}, 60_000)

const slices = { state: State, input: Input }
const condition = Eq.is(Path.from(Schema.Struct(slices)).state.n, 2)
const root = Abstract.facts(slices)
const planWith = (facts: Expr.FactSources<never>) =>
  Effect.runSync(Change.plans(over, { facts: () => facts }))

it('a committed step discharges the original Schema slices but not views or copied claims', () => {
  const direct = planWith(root)
  expect(buildPlansByArm(machine, derived, direct).get('Guarded')?.total).toBe(
    direct.rows[1]!.plans.total.plan,
  )
  const narrow = root.narrow!(Path.nodeOf(condition), true)
  const extended = root.withSlice!(['extra'], Input)!
  const spoof = { ...root, decide: () => Verdict.False<never>() }
  const changed = Abstract.facts({ state: Schema.Struct({ n: Schema.Literal(2) }), input: Input })
  const sources: ReadonlyArray<Expr.FactSources<never>> = [
    narrow,
    extended,
    changed,
    Abstract.facts({ other: State }),
    Abstract.facts(slices, { assume: [condition] }),
    new Proxy(root, {}),
    spoof,
    [root, spoof],
  ]
  for (const source of sources) {
    const batch = planWith(source)
    expect(buildPlansByArm(machine, derived, batch).get('Guarded')?.total).toBeUndefined()
    replay(batch, 'Guarded')
  }
})

it('a receipt cannot be relabelled to match a different Schema after planning', () => {
  const other = Schema.Struct({ n: Schema.Literal(2) })
  const facts = Abstract.facts({ state: other })
  const assumption = facts.assumptions[0]!
  expect(Reflect.set(facts, 'decide', () => Verdict.False())).toBe(false)
  expect(Reflect.set(facts.assumptions, 'length', 0)).toBe(false)
  expect(Reflect.set(assumption, 'schema', State)).toBe(false)
  expect(Reflect.set(other, 'ast', State.ast)).toBe(true)
  expect(buildPlansByArm(machine, derived, planWith(facts)).has('Guarded')).toBe(false)
  replay(planWith(facts), 'Guarded')
})
