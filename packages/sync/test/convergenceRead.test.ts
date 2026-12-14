/**
 * `convergence` and `settleConvergence` over a small machine: which pairs of
 * the durable Messages may rebase, what a copy of each needs, and how the
 * answers of the walks the caller gives are filed.
 */
import { Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import { describe, expect, it } from 'vitest'
import { convergence, settleConvergence } from '../src/metakit.js'

const Model = Schema.Struct({
  title: Schema.String,
  tags: Schema.Array(Schema.String),
  items: Schema.Array(Schema.Struct({ id: Schema.String, done: Schema.Boolean })),
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
})
const Input = Schema.Struct({ id: Schema.String, text: Schema.String })

const machine = Machine.make({
  state: Model,
  transitions: {
    Titled: Transition.make({
      state: Model,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.title, input.text)],
    }),
    Cleared: Transition.make({
      state: Model,
      input: Input,
      apply: ({ state }) => [Transition.removeWhere(state.items, item => item.done)],
    }),
    Tagged: Transition.make({
      state: Model,
      input: Input,
      apply: ({ state, input }) => [Transition.append(state.tags, input.text)],
    }),
    Counted: Transition.make({
      state: Model,
      input: Input,
      apply: ({ state }) => [Transition.add(state.count, 1)],
    }),
    // Not durable: it writes the title too, but is never replicated.
    Local: Transition.make({
      state: Model,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.title, input.id)],
    }),
  },
})
const { Titled, Cleared, Tagged, Counted } = machine.transitions
const durable = [Titled, Cleared, Tagged, Counted]

describe('convergence', () => {
  const read = convergence(machine, durable)
  const rebase = Object.fromEntries(read.pairs.map(({ name, rebase: answer }) => [name, answer]))

  it('lists the pairs of durable Messages that write one path, and none with a Message that is not durable', () => {
    expect(Object.keys(rebase).sort()).toEqual([
      'Cleared/Cleared',
      'Counted/Counted',
      'Tagged/Tagged',
      'Titled/Titled',
    ])
  })

  it('says a rebase never changes what the pairs that commute showed, and possibly does for the others', () => {
    expect(rebase).toMatchObject({
      'Cleared/Cleared': 'never',
      'Counted/Counted': 'possible',
      'Titled/Titled': 'possible',
      'Tagged/Tagged': 'possible',
    })
  })

  it('gives the rule that decides a pair that never rebases and why the others are not decided', () => {
    const why = Object.fromEntries(read.pairs.map(({ name, why: reason }) => [name, reason]))
    expect(why['Cleared/Cleared']).toBe(
      'a removeWhere and a removeWhere of "items": no element can refuse either',
    )
    // Each add checks its total against `count`'s bound, so which of two refuses depends on the order.
    expect(why['Counted/Counted']).toContain('a add and a add of "count" do not decide')
    expect(why['Titled/Titled']).toContain('set')
  })

  it('says a copy is harmless where every way of writing it is idempotent, and removed by id where one is not', () => {
    const copies = Object.fromEntries(read.redelivery.map(({ tag, copy }) => [tag, copy]))
    expect(copies).toEqual({
      Titled: 'harmless',
      Cleared: 'harmless',
      Tagged: 'removed by id',
      Counted: 'removed by id',
    })
    const why = Object.fromEntries(read.redelivery.map(({ tag, why: reason }) => [tag, reason]))
    expect(why.Titled).toContain('set')
    expect(why.Tagged).toContain('append')
  })

  it('deduplicates a repeated arm and throws on an arm of another machine', () => {
    const deduped = convergence(machine, [Titled, Titled])
    expect(deduped.redelivery.map(({ tag }) => tag)).toEqual(['Titled'])
    const other = Machine.make({
      state: Model,
      transitions: {
        Titled: Transition.make({
          state: Model,
          input: Input,
          apply: ({ state, input }) => [Transition.set(state.title, input.text)],
        }),
      },
    })
    expect(() => convergence(machine, [other.transitions.Titled])).toThrow(
      /"Titled" is not an arm of this machine/,
    )
  })
})

describe('settleConvergence', () => {
  const held = Temporal.WalkResult.Held({ seed: 1, runs: 3 })
  const settle = async (walks: {
    readonly orderMatters: (over: readonly string[]) => boolean
    readonly redelivery: (tag: string) => Temporal.WalkResult
  }) => {
    const evidence = await settleConvergence(machine, durable, {
      owner: 'fixture',
      where: 'convergenceRead.test.ts',
      walkPair: async over => ({ result: held, orderMatters: walks.orderMatters(over) }),
      walkRedelivery: async tag => walks.redelivery(tag),
    })
    return Temporal.report(evidence)
  }

  it('discharges each pair that may rebase and each copy, answering where the order showed', async () => {
    const report = await settle({
      orderMatters: over => over.every(tag => tag === 'Titled'),
      redelivery: () => held,
    })
    expect(report.open).toEqual([])
    const discharged = Object.fromEntries(
      report.discharged.map(({ obligation, discharge }) => [obligation.name, discharge.answer]),
    )
    expect(discharged).toEqual({
      'rebase Titled/Titled': 'order-matters',
      'rebase Tagged/Tagged': undefined,
      'rebase Counted/Counted': undefined,
      'redelivery Titled': undefined,
      'redelivery Cleared': undefined,
      'redelivery Tagged': undefined,
      'redelivery Counted': undefined,
    })
    expect(report.decided.map(({ name }) => name)).toEqual(['rebase Cleared/Cleared'])
    expect(report.ok).toBe(true)
  })

  it('refutes a pair declared never to rebase whose two orders left different documents', async () => {
    const report = await settle({
      orderMatters: over => over[0] === 'Cleared',
      redelivery: () => held,
    })
    expect(report.refuted.map(({ name }) => name)).toEqual(['rebase Cleared/Cleared'])
    expect(report.ok).toBe(false)
  })

  it('leaves a pair open when the replicas diverged, even where the order matters', async () => {
    const diverged = Temporal.WalkResult.Broken({
      seed: 4,
      interleaving: ['Titled', 'Titled'],
      minimal: ['Titled', 'Titled'],
      reason: 'the replicas ended on different documents',
    })
    const evidence = await settleConvergence(machine, durable, {
      owner: 'fixture',
      where: 'convergenceRead.test.ts',
      walkPair: async over => ({
        result: over[0] === 'Titled' ? diverged : held,
        orderMatters: true,
      }),
      walkRedelivery: async () => held,
    })
    const report = Temporal.report(evidence)
    expect(report.open.map(({ obligation }) => obligation.name)).toEqual(['rebase Titled/Titled'])
    expect(report.ok).toBe(false)
  })

  it('leaves a copy open while its walk breaks', async () => {
    const report = await settle({
      orderMatters: () => false,
      redelivery: tag =>
        tag === 'Tagged'
          ? Temporal.WalkResult.Broken({
              seed: 2,
              interleaving: ['submit'],
              minimal: ['submit'],
              reason: 'counted twice',
            })
          : held,
    })
    expect(report.open.map(({ obligation }) => obligation.name)).toEqual(['redelivery Tagged'])
  })
})
