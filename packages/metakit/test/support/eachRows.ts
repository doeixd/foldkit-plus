// A cart line and its row machine, placed by `Machine.each` in
// `each-step-time.probe.ts` and `each-agreement.test.ts`, and the same
// changes written by hand as `Transition.patch` over the cart.
import { Schema } from 'effect'
import { Arr, Bool, Eq, Num, Ord, Path, Rec, Transition } from '../../src/index.js'
import * as Machine from '../../src/machine.js'

export const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  qty: Schema.Int,
  stock: Schema.Int,
  tags: Schema.Array(Schema.Int),
  meta: Schema.Struct({ note: Schema.String }),
})

export const LineMachine = Machine.make({
  state: Line,
  transitions: {
    Add: Transition.make({
      state: Line,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.lt(state.qty, state.stock),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
    Rename: Transition.make({
      state: Line,
      input: Schema.Struct({ name: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.name, input.name)],
    }),
    Note: Transition.make({
      state: Line,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
    }),
  },
})

export const Lines = Arr.keyed(Line, each => each.id)
export const Cart = Schema.Struct({ lines: Lines })

/** The row machine's changes as a hand-written cart machine: a guard over the addressed row, and a patch at its key. */
export const HandCart = Machine.make({
  state: Cart,
  transitions: {
    Add: Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      when: ({ state, input }) =>
        Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
      ],
    }),
    Rename: Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String, name: Schema.String }),
      when: ({ state, input }) => Arr.any(state.lines, row => Eq.is(row.id, input.id)),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ name: input.name })),
      ],
    }),
    Note: Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String, note: Schema.String }),
      when: ({ state, input }) => Arr.any(state.lines, row => Eq.is(row.id, input.id)),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({
          meta: Rec.with(row.meta, { note: input.note }),
        })),
      ],
    }),
  },
})

export const cart = Path.from(Cart)
