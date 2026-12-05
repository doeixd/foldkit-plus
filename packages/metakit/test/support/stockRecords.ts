/** The stock machine of the Alchemy design: one transition that emits two records. */
import { Schema } from 'effect'
import { Num, Ord, Transition } from '../../src/index.js'
import * as Machine from '../../src/machine.js'

export const Stock = Schema.Struct({
  sku: Schema.String,
  onHand: Schema.Int,
  reserved: Schema.Int,
})

export const Reserve = Transition.make({
  state: Stock,
  input: Schema.Struct({ qty: Schema.Int }),
  when: ({ state, input }) => Ord.lte(input.qty, Num.sub(state.onHand, state.reserved)),
  apply: ({ state, input }) => [Transition.add(state.reserved, input.qty)],
  emits: ({ state, input }) => [
    Transition.emit('Reserved', {
      sku: state.sku,
      qty: input.qty,
      left: Num.sub(Num.sub(state.onHand, state.reserved), input.qty),
    }),
    Transition.emit(
      'LowStock',
      { sku: state.sku },
      { when: Ord.lt(Num.sub(Num.sub(state.onHand, state.reserved), input.qty), 3) },
    ),
  ],
})

export const StockMachine = Machine.make({ state: Stock, transitions: { Reserve } })
