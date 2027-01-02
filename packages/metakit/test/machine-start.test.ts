import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
}).pipe(Expr.refine($ => Num.gte($.balance, 0)))

const Freeze = Transition.make({
  state: Account,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state }) => [Transition.set(state.status, 'frozen')],
})

const opened = { id: 'a', balance: 5, status: 'open' } as const

describe('Machine.make start (plan §9.3 row 38)', () => {
  it('keeps a start that satisfies the state Schema, as an Option', () => {
    const m = Machine.make({ state: Account, start: opened, transitions: { Freeze } })
    expect(m.start).toEqual(Option.some(opened))
  })

  it('a machine without a start has none and still dispatches', () => {
    const m = Machine.make({ state: Account, transitions: { Freeze } })
    expect(Option.isNone(m.start)).toBe(true)
    expect(Machine.update(m, opened, { _tag: 'Freeze', input: {} })[0].status).toBe('frozen')
  })

  it('throws at definition, naming the failing field', () => {
    expect(() =>
      Machine.make({
        state: Account,
        // @ts-expect-error a status the state does not have
        start: { ...opened, status: 'closed' },
        transitions: { Freeze },
      }),
    ).toThrow(/Machine\.make start.*status/)
  })

  it('throws for a start that breaks the Schema invariant, naming the field the check reads', () => {
    expect(() =>
      Machine.make({
        state: Account,
        start: { ...opened, balance: -1 },
        transitions: { Freeze },
      }),
    ).toThrow(/Machine\.make start/)
  })

  it('attach keeps the start of the machine it extends', () => {
    const m = Machine.make({ state: Account, start: opened, transitions: { Freeze } })
    const Thaw = Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.status, 'frozen'),
      apply: ({ state }) => [Transition.set(state.status, 'open')],
    })
    expect(
      Machine.attach(m, 'Sub', Machine.make({ state: Account, transitions: { Thaw } })).start,
    ).toEqual(Option.some(opened))
  })
})

describe('Machine.startsOf: the readers that need a start', () => {
  const withStart = Machine.make({ state: Account, start: opened, transitions: { Freeze } })
  const without = Machine.make({ state: Account, transitions: { Freeze } })

  it('gives the start', () => {
    expect(Machine.startsOf(withStart, 'Reach')).toEqual([opened])
  })

  it('refuses a machine without a start, naming the reader', () => {
    expect(() => Machine.startsOf(without, 'Reach')).toThrow(/Reach.*no start/)
  })

  it('takes from instead, and from replaces the start', () => {
    const other = { ...opened, id: 'b' }
    expect(Machine.startsOf(without, 'Reach', [other])).toEqual([other])
    expect(Machine.startsOf(withStart, 'Reach', [other])).toEqual([other])
  })

  it('checks each from state the way a start is checked, and refuses an empty list', () => {
    expect(() => Machine.startsOf(without, 'Reach', [{ ...opened, balance: -3 }])).toThrow(
      /Reach from\[0\]/,
    )
    expect(() => Machine.startsOf(without, 'Reach', [])).toThrow(/Reach.*empty/)
  })
})

describe('Prove.machine reports the start', () => {
  it('says a start was checked', async () => {
    const m = Machine.make({ state: Account, start: opened, transitions: { Freeze } })
    const report = await Effect.runPromise(Prove.machine(m))
    expect(report.startChecked).toBe(true)
    expect(report.format()).toContain('START checked')
  })

  it('says none was checked for a machine without one', async () => {
    const m = Machine.make({ state: Account, transitions: { Freeze } })
    const report = await Effect.runPromise(Prove.machine(m))
    expect(report.startChecked).toBe(false)
    expect(report.format()).not.toContain('START')
    expect(report.ok).toBe(true)
  })
})
