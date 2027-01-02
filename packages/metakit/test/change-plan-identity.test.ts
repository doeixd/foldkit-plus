import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Machine from '@doeixd/metakit/machine'
import { buildPlansByArm } from '../src/journalVisibleKept.js'

const State = Schema.Struct({ n: Schema.Int, m: Schema.Int })
const p = Path.from(State)
const writing = (field: keyof typeof State.Type) =>
  Machine.make({
    state: State,
    transitions: {
      Set: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state[field], 2)],
      }),
    },
  })
const machine = writing('n')
const base = { n: 1, m: 1 }
const intent = {
  id: 'first',
  command: { _tag: 'Sent', arm: 'Set', input: {}, supplied: {} },
} as const
const planFor = (expr: typeof p.n, arm = machine.transitions.Set) =>
  Effect.runSync(Change.plans({ transitions: [arm], values: { total: expr } }))

describe('Visible reuses only the action proved for its transition and term', () => {
  it('matches a newly constructed term by its read-aware fingerprint', () => {
    const plans = planFor(p.m)
    const other = Path.from(Schema.Struct({ n: Schema.Int, m: Schema.Int }))
    const byArm = buildPlansByArm(machine, { total: { expr: other.m } }, plans)
    expect(byArm.get('Set')?.total).toBe(plans.rows[0]!.plans.total.plan)
  })

  it.each([
    ['another expression', planFor(p.m)],
    ['the same arm name in another machine', planFor(p.n, writing('m').transitions.Set)],
  ] as const)('evaluates afresh for a Keep proved for %s', (_, plans) => {
    expect(plans.rows[0]!.plans.total.plan._tag).toBe('Keep')
    const visible = Visible.make(machine, base, { plans, derived: { total: { expr: p.n } } })
    const after = Result.getOrThrow(Visible.enqueue(visible, intent))
    expect(after.state.n).toBe(2)
    expect(after.derived.total).toBe(after.state.n)
  })

  it('rejects a forged batch before reading its rows', () => {
    const plans = planFor(p.m)
    const derived = { total: { expr: p.n } }
    const use = (given: typeof plans) => Visible.make(machine, base, { plans: given, derived })
    let reads = 0
    const copy = {
      ...plans,
      get rows() {
        reads++
        return plans.rows
      },
    }
    // @ts-expect-error Copying every public field does not carry the planner's authority.
    expect(() => use(copy)).toThrow('Change.plans')
    expect(() => use(new Proxy(plans, {}))).toThrow('Change.plans')
    expect(reads).toBe(0)
  })

  it('keeps the planned expression when a caller changes the specification', () => {
    const derived = { total: { expr: p.n } }
    const visible = Visible.make(machine, base, { derived })
    derived.total.expr = p.m
    expect(Visible.rebase(visible, { n: 8, m: 3 }, 1).derived.total).toBe(8)
  })

  it('refuses an accessor before it can substitute a different expression or batch', () => {
    let calls = 0
    const spec = {
      get expr() {
        calls++
        return p.n
      },
    }
    expect(() => Visible.make(machine, base, { derived: { total: spec } })).toThrow('options.expr')
    expect(() =>
      Visible.make(machine, base, {
        get plans() {
          calls++
          return planFor(p.n)
        },
      }),
    ).toThrow('options.plans')
    expect(calls).toBe(0)
  })

  it('keeps the original pairing and action even after a consumer has acquired it', () => {
    const plans = planFor(p.n)
    const stale = planFor(p.m).rows[0]!
    const row = plans.rows[0]!
    const pair = row.plans.total
    expect(Reflect.set(plans.rows, 0, stale)).toBe(false)
    expect(Reflect.set(row, 'plans', stale.plans)).toBe(false)
    expect(Reflect.set(row.plans, 'total', stale.plans.total)).toBe(false)
    expect(Reflect.set(pair, 'term', stale.plans.total.term)).toBe(false)
    const visible = Visible.make(machine, base, { plans, derived: { total: { expr: p.n } } })
    expect(Reflect.set(pair.plan, '_tag', 'Keep')).toBe(false)
    expect(Result.getOrThrow(Visible.enqueue(visible, intent)).derived.total).toBe(2)
  })
})

describe('Change owns the answers it publishes', () => {
  it('does not read accessors in the expressions or the options', () => {
    const transitions = [machine.transitions.Set]
    let calls = 0
    const values = {
      get total() {
        calls++
        return p.m
      },
    }
    expect(() => Change.plans({ transitions, values })).toThrow('Change.plans')
    expect(() =>
      Change.plans(
        { transitions, values: [p.n] },
        {
          get facts() {
            calls++
            return () => []
          },
        },
      ),
    ).toThrow('options.facts')
    expect(calls).toBe(0)
  })

  const state = Schema.Struct({
    balance: Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 })),
  })
  const input = Schema.Struct({
    amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  })
  const { balance } = Path.from(state)
  const deposit = Transition.make({
    state,
    input,
    apply: ({ state, input }) => [
      Transition.set(state.balance, Num.add(state.balance, input.amount)),
    ],
  })

  it('snapshots facts without freezing the caller and protects the guarded fallback', () => {
    const facts = [Abstract.facts({ state, input })]
    const effect = Change.plan(deposit, Ord.gte(balance, 1000), { facts })
    facts.length = 0
    const plan = Effect.runSync(effect)
    if (plan._tag !== 'KeepWhile') throw new Error('expected a threshold guard')
    expect(Reflect.set(plan.otherwise, '_tag', 'Keep')).toBe(false)
    expect(Reflect.set(plan.evidence, '_tag', 'Region')).toBe(false)
    expect(
      Change.next(plan, {
        held: false,
        before: { state: { balance: 999 }, input: { amount: 1 } },
        evaluate: () => true,
      }),
    ).toBe(true)
  })

  it('keeps the original update term when a caller tries to replace its action', () => {
    const facts = [Abstract.facts({ state, input })]
    const batch = Effect.runSync(
      Change.plans(
        { transitions: [deposit], values: [Num.add(balance, 1)] },
        { facts: () => facts },
      ),
    )
    facts.length = 0
    const plan = batch.rows[0]!.plans[0].plan
    if (plan._tag !== 'Update' || plan.change._tag !== 'Term')
      throw new Error('expected a term update')
    expect(Reflect.set(plan.change, '_tag', 'Rows')).toBe(false)
    expect(
      Change.next(plan, {
        held: 3,
        before: { state: { balance: 2 }, input: { amount: 4 } },
        evaluate: () => expect.fail('a term update should use its change'),
      }),
    ).toBe(7)
  })
})
