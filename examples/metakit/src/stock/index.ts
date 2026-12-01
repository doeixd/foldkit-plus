/**
 * The flagship slice of W5 step 3 (#645): stock that is reserved in whole packs.
 *
 * One definition (a Schema with an invariant, a guarded write and one custom
 * operation) read by evaluation, by SQL on SQLite and Postgres, by the checker
 * and the prover, and by the semantic index an agent reads.
 */
import { Schema } from 'effect'
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
const Quantity = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
const PackSize = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))

/** `reserved` never exceeds `onHand`: the invariant every reader below holds a write to. */
export const Item = Schema.Struct({
  sku: Schema.String,
  onHand: Units,
  reserved: Units,
  pack: PackSize,
}).pipe(
  Expr.refine($ => Num.lte($.reserved, $.onHand), {
    message: 'reserved exceeds the stock on hand',
  }),
)

/** The custom operation: a quantity rounded up to whole packs. */
export const roundUp = Operation.define({
  id: 'stock.roundUp',
  version: 1,
  args: [Quantity, PackSize],
  returns: Units,
})

export const Stock = Language.make({ stock: { roundUp } })

/** Reserve `qty` if the whole packs that would be picked for it are on hand. */
export const Reserve = Transition.make({
  state: Item,
  input: Schema.Struct({ qty: Quantity }),
  when: ({ state, input }) =>
    Ord.lte(roundUp(input.qty, state.pack), Num.sub(state.onHand, state.reserved)),
  apply: ({ state, input }) => [Transition.add(state.reserved, input.qty)],
})

/** Reserve whole packs: the custom operation is in the write as well as the guard. */
export const ReservePacks = Transition.make({
  state: Item,
  input: Schema.Struct({ qty: Quantity }),
  when: ({ state, input }) =>
    Ord.lte(roundUp(input.qty, state.pack), Num.sub(state.onHand, state.reserved)),
  apply: ({ state, input }) => [
    Transition.set(state.reserved, Num.add(state.reserved, roundUp(input.qty, state.pack))),
  ],
})

export const Release = Transition.make({
  state: Item,
  input: Schema.Struct({ qty: Quantity }),
  when: ({ state, input }) => Ord.lte(input.qty, state.reserved),
  apply: ({ state, input }) => [Transition.set(state.reserved, Num.sub(state.reserved, input.qty))],
})

/** Ship reserved units: they leave the shelf and the reservation together. */
export const Ship = Transition.make({
  state: Item,
  input: Schema.Struct({ qty: Quantity }),
  when: ({ state, input }) => Ord.lte(input.qty, state.reserved),
  apply: ({ state, input }) => [
    Transition.set(state.onHand, Num.sub(state.onHand, input.qty)),
    Transition.set(state.reserved, Num.sub(state.reserved, input.qty)),
  ],
})

export const Restock = Transition.make({
  state: Item,
  input: Schema.Struct({ qty: Quantity }),
  when: ({ state, input }) => Ord.lte(Num.add(state.onHand, input.qty), 1_000_000),
  apply: ({ state, input }) => [Transition.add(state.onHand, input.qty)],
})

export const StockMachine = Machine.make({
  state: Item,
  transitions: { Reserve, ReservePacks, Release, Ship, Restock },
})

/** The JavaScript meaning of `roundUp`. */
export const js = Operation.implementations(
  'js',
  Operation.implement(roundUp, (qty, pack) => Math.ceil(qty / pack) * pack),
)

/** Its SQL, for both dialects: integer division of whole numbers rounds the same way in each. */
export const sql = lowerings(
  lowering(roundUp, {
    sqlite: (qty, pack) => piece`((${qty} + ${pack} - 1) / ${pack} * ${pack})`,
    postgres: (qty, pack) => piece`((${qty} + ${pack} - 1) / ${pack} * ${pack})`,
  }),
)
