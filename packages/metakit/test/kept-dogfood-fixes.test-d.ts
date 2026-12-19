import { Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Eq } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'

const Order = Schema.Struct({
  tenant: Schema.String,
  orderId: Schema.Int,
  deptId: Schema.String,
  status: Schema.Literals(['open', 'paid', 'refunded']),
  amountCents: Schema.Int,
})
type Order = typeof Order.Type

const Department = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  budgetCents: Schema.Int,
})
type Department = typeof Department.Type

const DeptOrders = Relation.define({
  name: 'Order.deptId',
  from: Order,
  to: Department,
  by: o => o.deptId,
  key: d => d.id,
})

test('Kept.join infers Parent and Child from Relation<Parent, Child> without type args or casts', () => {
  const joinedSum = Kept.join(
    DeptOrders,
    Kept.sum(Order, o => o.amountCents),
  )
  expectTypeOf(joinedSum).toEqualTypeOf<
    Kept.JoinOp<Department, Order, Kept.JoinedFoldEntry<Department, number>>
  >()

  const joinedRaw = Kept.join(DeptOrders)
  expectTypeOf(joinedRaw).toEqualTypeOf<
    Kept.JoinOp<Department, Order, Kept.JoinedEntry<Department, Order>>
  >()

  Kept.join(
    DeptOrders,
    // @ts-expect-error fold must target Child (Order), not Parent (Department)
    Kept.sum(Department, d => d.budgetCents),
  )
})

test('Kept.rescanReport and Kept.classifyOperator accept heterogeneous ops and folds without casts', () => {
  const filterOp = Kept.filter(Order, o => Eq.is(o.status, 'paid'))
  const mapOp = Kept.map(Order, o => o.amountCents)
  const sortOp = Kept.sort(Order, [{ by: o => o.amountCents }])
  const groupOp = Kept.group(
    Order,
    o => o.deptId,
    Kept.sum(Order, o => o.amountCents),
  )
  const distinctOp = Kept.distinct(Order, o => o.deptId)
  const fallbackOp = Kept.fallback({
    name: 'custom',
    reason: 'opaque',
    keyOf: (o: Order) => o.orderId,
    compute: (rows: ReadonlyArray<Order>) => rows,
  })
  const joinOp = Kept.join(
    DeptOrders,
    Kept.sum(Order, o => o.amountCents),
  )
  const sumSpec = Kept.sum(Order, o => o.amountCents)

  const cls = Kept.classifyOperator(joinOp)
  expectTypeOf(cls).toEqualTypeOf<Kept.Classification>()

  const report = Kept.rescanReport([
    { name: 'sum', kind: 'fold', spec: sumSpec },
    { name: 'filter', kind: 'operator', spec: filterOp },
    { name: 'map', kind: 'operator', spec: mapOp },
    { name: 'sort', kind: 'operator', spec: sortOp },
    { name: 'group', kind: 'operator', spec: groupOp },
    { name: 'distinct', kind: 'operator', spec: distinctOp },
    { name: 'fallback', kind: 'operator', spec: fallbackOp },
    { name: 'join', kind: 'operator', spec: joinOp },
  ])
  expectTypeOf(report).toEqualTypeOf<ReadonlyArray<Kept.RescanReportEntry>>()

  // @ts-expect-error operator passed where kind is 'fold'
  Kept.rescanReport([{ name: 'badFold', kind: 'fold', spec: filterOp }])

  // @ts-expect-error fold passed where kind is 'operator'
  Kept.rescanReport([{ name: 'badOp', kind: 'operator', spec: sumSpec }])
})
