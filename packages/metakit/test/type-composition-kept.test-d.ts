/**
 * The type composition table for the Kept operators and folds: every Kept
 * constructor's output into `Kept.rescanReport` (W12 item 69 phase 1, design
 * §3; row D4). Step 1 holds the starting row, which passes today by `any`;
 * step 2 gives each operator its `Top` and its brand.
 */
import { Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { row } from './support/typeRows.js'

const Order = Schema.Struct({
  id: Schema.String,
  deptId: Schema.String,
  status: Schema.Literals(['open', 'paid']),
  amountCents: Schema.Int,
})
type Order = typeof Order.Type
const Department = Schema.Struct({ id: Schema.String, budgetCents: Schema.Int })

// D4: every Kept constructor's output, heterogeneous in one list; an operator under a fold's kind and a fold under an operator's are errors.
row(Kept.rescanReport, () => {
  Kept.rescanReport([
    { name: 'sum', kind: 'fold', spec: Kept.sum(Order, o => o.amountCents) },
    { name: 'filter', kind: 'operator', spec: Kept.filter(Order, o => Eq.is(o.status, 'paid')) },
    { name: 'map', kind: 'operator', spec: Kept.map(Order, o => o.amountCents) },
    { name: 'sort', kind: 'operator', spec: Kept.sort(Order, [{ by: o => o.amountCents }]) },
    {
      name: 'group',
      kind: 'operator',
      spec: Kept.group(
        Order,
        o => o.deptId,
        Kept.sum(Order, o => o.amountCents),
      ),
    },
    { name: 'distinct', kind: 'operator', spec: Kept.distinct(Order, o => o.deptId) },
    {
      name: 'fallback',
      kind: 'operator',
      spec: Kept.fallback({
        name: 'custom',
        reason: 'opaque',
        keyOf: (o: Order) => o.id,
        compute: (rows: ReadonlyArray<Order>) => rows,
      }),
    },
    {
      name: 'join',
      kind: 'operator',
      spec: Kept.join(
        Relation.define({
          name: 'Order.deptId',
          from: Order,
          to: Department,
          by: o => o.deptId,
          key: d => d.id,
        }),
        Kept.sum(Order, o => o.amountCents),
      ),
    },
  ])
  const filterOp = Kept.filter(Order, o => Eq.is(o.status, 'paid'))
  const sumSpec = Kept.sum(Order, o => o.amountCents)
  // @ts-expect-error an operator where the entry's kind is 'fold'
  Kept.rescanReport([{ name: 'badFold', kind: 'fold', spec: filterOp }])
  // @ts-expect-error a fold where the entry's kind is 'operator'
  Kept.rescanReport([{ name: 'badOp', kind: 'operator', spec: sumSpec }])
})
