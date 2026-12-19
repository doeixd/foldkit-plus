/**
 * The type composition table for `Relation`: a relation inline into the
 * consumers that relate it to a fold (W12 item 69 phase 1, design §3; row D3).
 * Step 1 holds the starting row; the rest arrive with `Relation`'s alias.
 */
import { Schema } from 'effect'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { made, row } from './support/typeRows.js'

const Order = Schema.Struct({ id: Schema.String, deptId: Schema.String, amountCents: Schema.Int })
const Department = Schema.Struct({ id: Schema.String, budgetCents: Schema.Int })

made(Relation.define, () => {
  Relation.define({
    name: 'Order.deptId',
    from: Order,
    to: Department,
    by: o => o.deptId,
    key: d => d.id,
  })
})

// D3: the fold is over the child (`from`); a fold over the parent is an error on the fold.
row(Kept.join, () => {
  Kept.join(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    Kept.sum(Order, o => o.amountCents),
  )
  Kept.join(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    // @ts-expect-error the fold must target the child (Order), not the parent (Department)
    Kept.sum(Department, d => d.budgetCents),
  )
})
