/**
 * `Conformance.checkMachineMigration` (#785): a machine migration's
 * `commutes: true` tried by running both routes.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Rec, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
const Total = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200 }))
const Old = Schema.Struct({ count: Small })
const New = Schema.Struct({ total: Total })
const Delta = Schema.Struct({ delta: Small })
const Amount = Schema.Struct({ amount: Small })
const Clock = { now: Small }
const Offset = { offset: Small }

/** The identity, through an implementation: every reader that calls it needs `options.foreign`. */
const same = Operation.define({
  id: 'laws.same',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})
const foreign = Operation.implementations(
  'laws',
  Operation.implement(same, x => x),
)

interface Variant {
  /** How much of `delta` the upcast keeps. */
  readonly scale?: number
  /** How much of the amount the new step adds. */
  readonly grow?: number
  /** Add the step refuses a sum past this. */
  readonly oldLimit?: number
  readonly newLimit?: number
  /** What the new step records, as a multiple of the amount. */
  readonly recorded?: number
  readonly commutes?: boolean
}

const counter = (variant: Variant = {}) => {
  const Inc = Transition.make({
    state: Old,
    input: Delta,
    supplied: Clock,
    when: ({ state, input }) => Ord.lte(Num.add(state.count, input.delta), variant.oldLimit ?? 40),
    apply: ({ state, input }) => [
      Transition.set(state.count, same(Num.add(state.count, input.delta))),
    ],
    emits: ({ input, supplied }) => [
      Transition.emit('Added', { by: input.delta, at: supplied.now }),
    ],
  })
  const Add = Transition.make({
    state: New,
    input: Amount,
    supplied: Clock,
    when: ({ state, input }) =>
      Ord.lte(
        Num.add(state.total, input.amount),
        Num.add(variant.newLimit ?? 40, Num.mul(state.total, 0)),
      ),
    apply: ({ state, input }) => [
      Transition.set(
        state.total,
        same(Num.add(state.total, Num.mul(input.amount, variant.grow ?? 1))),
      ),
    ],
    emits: ({ input, supplied }) => [
      Transition.emit('Added', {
        by: Num.mul(input.amount, variant.recorded ?? 1),
        at: supplied.now,
      }),
    ],
  })
  const M1 = Machine.make({ state: Old, transitions: { Inc } })
  const M2 = Machine.make({ state: New, transitions: { Add } })
  const state = Migration.make({
    from: Old,
    to: New,
    supplied: Offset,
    transform: ({ from }) => Rec.make(New, { total: same(from.count) }),
  })
  const migration = Migration.machine({
    from: M1,
    to: M2,
    state,
    commands: ({ from, to }) => [
      Migration.upcast(from.Inc, to.Add, {
        input: ({ input }) =>
          Rec.make(Amount, { amount: same(Num.mul(input.delta, variant.scale ?? 1)) }),
        commutes: variant.commutes ?? true,
      }),
    ],
  })
  return { M1, migration }
}

const check = (variant?: Variant) => {
  const { M1, migration } = counter(variant)
  const report = Conformance.checkMachineMigration(migration, { foreign, samples: 120 })
  return { M1, report, arm: report.arms.find(each => each.arm === M1.transitions.Inc) }
}

describe('checkMachineMigration', () => {
  it('passes a migration whose arm commutes, and counts what each route did', () => {
    const { report, arm } = check({ oldLimit: 30, newLimit: 30 })
    expect(report).toMatchObject({ ok: true, seed: 1, untested: Option.none() })
    expect(report.arms).toHaveLength(1)
    expect(arm!.counterexample).toEqual(Option.none())
    expect(arm!.untested).toEqual(Option.none())
    expect(arm!.accepted).toBeGreaterThan(0)
    expect(arm!.refused).toBeGreaterThan(0)
    expect(arm!.compared).toBe(arm!.accepted + arm!.refused)
  })

  it('reports an upcast that doubles the amount, which Migration.machine accepts', () => {
    const { report, arm } = check({ scale: 2, newLimit: 200 })
    expect(report.ok).toBe(false)
    const found = Option.getOrThrow(arm!.counterexample)
    const before = Result.getOrThrow(found.stepThenMigrate).state.total
    const after = Result.getOrThrow(found.migrateThenStep).state.total
    expect(after).not.toBe(before)
    expect(after - found.state.count).toBe(2 * (before - found.state.count))
  })

  it('reports states that differ where the records agree', () => {
    const { report, arm } = check({ grow: 2 })
    expect(report.ok).toBe(false)
    const found = Option.getOrThrow(arm!.counterexample)
    const before = Result.getOrThrow(found.stepThenMigrate)
    const after = Result.getOrThrow(found.migrateThenStep)
    expect(after.state).not.toEqual(before.state)
    expect(after.emitted).toEqual(before.emitted)
  })

  it('reports records that differ where the states agree', () => {
    const { report, arm } = check({ recorded: 2 })
    expect(report.ok).toBe(false)
    const found = Option.getOrThrow(arm!.counterexample)
    const before = Result.getOrThrow(found.stepThenMigrate)
    const after = Result.getOrThrow(found.migrateThenStep)
    expect(after.state).toEqual(before.state)
    expect(after.emitted).not.toEqual(before.emitted)
  })

  it.each([
    ['only the new machine refuses', { newLimit: 10 }, true, false],
    ['only the old machine refuses', { oldLimit: 10 }, false, true],
  ])('reports a case %s', (_, variant, oldAccepts, newAccepts) => {
    const { report, arm } = check(variant)
    expect(report.ok).toBe(false)
    const found = Option.getOrThrow(arm!.counterexample)
    expect(Result.isSuccess(found.stepThenMigrate)).toBe(oldAccepts)
    expect(Result.isSuccess(found.migrateThenStep)).toBe(newAccepts)
  })

  it('does not pass an arm every case of which both routes refuse', () => {
    const { report, arm } = check({ oldLimit: -1, newLimit: -1 })
    expect(report.ok).toBe(false)
    expect(arm!.counterexample).toEqual(Option.none())
    expect(arm!.accepted).toBe(0)
    expect(Option.getOrThrow(arm!.untested)).toContain('accepted by both')
  })

  it('does not pass a migration none of whose arms claims to commute', () => {
    const { report } = check({ commutes: false })
    expect(report).toMatchObject({ ok: false, arms: [] })
    expect(report.untested).toEqual(Option.some('no arm claims to commute'))
  })

  it('leaves the arm untested where an implementation is missing', () => {
    const report = Conformance.checkMachineMigration(counter().migration)
    expect(report.ok).toBe(false)
    expect(Option.getOrThrow(report.arms[0]!.untested)).toContain('laws.same')
  })

  it('draws the same cases for the same seed, at most `samples` of them', () => {
    const { migration } = counter({ scale: 2, newLimit: 200 })
    const run = (seed: number) =>
      Conformance.checkMachineMigration(migration, { foreign, seed, samples: 120 })
    expect(run(9)).toEqual(run(9))
    expect(run(9).seed).toBe(9)
    const found = (seed: number) => Option.getOrThrow(run(seed).arms[0]!.counterexample)
    expect(found(9)).not.toEqual(found(1))
    const few = Conformance.checkMachineMigration(counter().migration, { foreign, samples: 7 })
    expect(few.arms[0]!.compared).toBe(7)
  })
})
