import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Bool, Num, Ord, Transition } from '@doeixd/metakit'
import {
  checkMachineMutants,
  checkTransitionMutants,
  mutantsOfMachine,
  type MutantReport,
  type MutantSet,
} from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'

const StateA = Schema.Struct({ count: Schema.Int, open: Schema.Boolean })
const MachineA = Machine.make({
  state: StateA,
  start: { count: 0, open: true },
  transitions: {
    inc: Transition.make({
      state: StateA,
      input: Schema.Struct({ by: Schema.Int }),
      when: ({ state }) => state.open,
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
    }),
    close: Transition.make({
      state: StateA,
      input: Schema.Struct({}),
      when: ({ state }) => state.open,
      apply: ({ state }) => [Transition.set(state.open, false)],
    }),
  },
})

const StateB = Schema.Struct({ label: Schema.String })
const MachineB = Machine.make({
  state: StateB,
  start: { label: 'init' },
  transitions: {
    rename: Transition.make({
      state: StateB,
      input: Schema.Struct({ label: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.label, input.label)],
    }),
  },
})

const SuppliedTr = Transition.make({
  state: StateA,
  input: Schema.Struct({ delta: Schema.Int }),
  supplied: { now: Schema.Int },
  when: ({ state, supplied }) => Bool.and(state.open, Ord.gt(supplied.now, 0)),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
})

const PlainTr = Transition.make({
  state: StateA,
  input: Schema.Struct({ delta: Schema.Int }),
  when: ({ state }) => state.open,
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
})

describe('mutants type inference and negative checks', () => {
  it('infers exact Machine type and accepts typed ArmOf<M> without casts', () => {
    const set = mutantsOfMachine(MachineA, {
      arms: [MachineA.transitions.inc],
    })
    expectTypeOf(set).toEqualTypeOf<MutantSet<typeof MachineA>>()

    const histA = History.author(MachineA, { count: 0, open: true }).done()
    const check = checkMachineMutants(MachineA, {
      arms: [MachineA.transitions.inc, MachineA.transitions.close],
      histories: [histA],
      budget: { steps: 10, evaluations: 50 },
    })
    expectTypeOf(check).toMatchTypeOf<
      import('effect').Effect.Effect<MutantReport<typeof MachineA, typeof MachineA>, never, never>
    >()
  })

  it('rejects raw string arms, foreign arms, foreign histories, and missing budget', () => {
    mutantsOfMachine(MachineA, {
      // @ts-expect-error raw string is not ArmOf<M>
      arms: ['inc'],
    })

    mutantsOfMachine(MachineA, {
      // @ts-expect-error arm of MachineB is not ArmOf<MachineA>
      arms: [MachineB.transitions.rename],
    })

    const histB = History.author(MachineB, { label: 'init' }).done()
    checkMachineMutants<typeof MachineA>(MachineA, {
      // @ts-expect-error History<MachineB> is not History<MachineA>
      histories: [histB],
      budget: { steps: 10, evaluations: 50 },
    })

    const histA = History.author(MachineA, { count: 0, open: true }).done()
    // @ts-expect-error budget is required on checkMachineMutants
    checkMachineMutants(MachineA, {
      histories: [histA],
    })
  })

  it('requires supplied on checkTransitionMutants when Supplied is non-empty and omits it when empty', () => {
    checkTransitionMutants(StateA, PlainTr, {
      cases: [{ state: { count: 0, open: true }, input: { delta: 1 } }],
    })

    checkTransitionMutants(StateA, SuppliedTr, {
      cases: [{ state: { count: 0, open: true }, input: { delta: 1 }, supplied: { now: 10 } }],
    })

    checkTransitionMutants(StateA, SuppliedTr, {
      cases: [
        // @ts-expect-error supplied is required when transition declares supplied
        { state: { count: 0, open: true }, input: { delta: 1 } },
      ],
    })
  })
})
