/**
 * The type composition table for the Kept operators, folds, joins and
 * pipelines (W12 item 69 phase 1, design §3): each constructor's output read
 * back through `InOf`, `OutOf` and `parts`, each generic assigned to its top
 * for every instantiation, and each consumer called with a constructor inline,
 * with a negative neighbour whose error lands on the argument that is wrong.
 */
import { Option, Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Eq } from '@doeixd/metakit'
import * as Arr from '@doeixd/metakit/arr'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { made, row } from './support/typeRows.js'

const Order = Schema.Struct({
  id: Schema.String,
  deptId: Schema.String,
  status: Schema.Literals(['open', 'paid']),
  amountCents: Schema.Int,
})
type Order = typeof Order.Type
const Department = Schema.Struct({ id: Schema.String, budgetCents: Schema.Int })
type Department = typeof Department.Type
const Orders = Schema.Struct({ orders: Arr.keyed(Order, o => o.id) })

declare const flag: boolean

// Every instance of each generic is its kind's top, for every instantiation at once.
export const filterIsTop = <R>(op: Kept.FilterOp<R>): Kept.CollectionOpTop => op
export const mapIsTop = <I, O>(op: Kept.MapOp<I, O>): Kept.CollectionOpTop => op
export const sortIsTop = <R>(op: Kept.SortOp<R>): Kept.CollectionOpTop => op
export const groupIsTop = <R, K, O>(op: Kept.GroupOp<R, K, O>): Kept.CollectionOpTop => op
export const distinctIsTop = <I, O>(op: Kept.DistinctOp<I, O>): Kept.CollectionOpTop => op
export const fallbackIsTop = <I, O>(op: Kept.FallbackOp<I, O>): Kept.CollectionOpTop => op
export const operatorIsTop = <I, O>(op: Kept.CollectionOp<I, O>): Kept.CollectionOpTop => op
export const joinIsTop = <P, C, O>(op: Kept.JoinOp<P, C, O>): Kept.JoinOpTop => op
export const foldIsTop = <R, O>(fold: Kept.FoldSpec<R, O>): Kept.FoldSpecTop => fold
export const theIsTop = <R, V>(fold: Kept.KeptTheSpec<R, V>): Kept.FoldSpecTop => fold
export const reduceIsTop = <R, V>(fold: Kept.KeptReduceSpec<R, V>): Kept.FoldSpecTop => fold
export const pipelineIsTop = <I, O>(pipeline: Kept.KeptPipeline<I, O>): Kept.PipelineTop => pipeline
export const anyIsTop = <I, O>(spec: Kept.KeptPipeline<I, O> | Kept.FoldSpec<I, O>): Kept.Top =>
  spec

// A neighbour is not a top: a fold is no operator, an operator no fold, a join no pipeline.
export const foldIsNoOperator = <R>(
  fold: Kept.KeptSumSpec<R>,
  // @ts-expect-error a fold is not a collection operator
): Kept.CollectionOpTop => fold
// @ts-expect-error a filter is not a fold
export const filterIsNoFold = <R>(op: Kept.FilterOp<R>): Kept.FoldSpecTop => op
// @ts-expect-error a join is not a pipeline
export const joinIsNoPipeline = <P, C, O>(op: Kept.JoinOp<P, C, O>): Kept.PipelineTop => op

made(Kept.filter, () => {
  const op = Kept.filter(Order, o => Eq.is(o.status, 'paid'))
  expectTypeOf<Kept.InOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf(Kept.parts(op)).toEqualTypeOf<Kept.CollectionOp<Order, Order>>()
  expectTypeOf(op).toExtend<Kept.Parts<typeof op>>()
})

made(Kept.map, () => {
  const op = Kept.map(Order, o => o.amountCents)
  expectTypeOf<Kept.InOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof op>>().toEqualTypeOf<number>()
  expectTypeOf(op).toExtend<Kept.Parts<typeof op>>()
})

made(Kept.sort, () => {
  const op = Kept.sort(Order, [{ by: o => o.amountCents, direction: 'desc' }], { limit: 3 })
  expectTypeOf<Kept.OutOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf(op).toExtend<Kept.Parts<typeof op>>()
})

made(Kept.distinct, () => {
  const op = Kept.distinct(Order, o => o.deptId)
  expectTypeOf<Kept.InOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof op>>().toEqualTypeOf<string>()
})

made(Kept.fallback, () => {
  const op = Kept.fallback({
    name: 'custom',
    reason: 'opaque',
    keyOf: (o: Order) => o.id,
    compute: (rows: ReadonlyArray<Order>) => rows,
  })
  expectTypeOf<Kept.InOf<typeof op>>().toEqualTypeOf<Order>()
  expectTypeOf(op).toExtend<Kept.Parts<typeof op>>()
})

made(Kept.sum, () => {
  const fold = Kept.sum(Order, o => o.amountCents)
  expectTypeOf<Kept.InOf<typeof fold>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof fold>>().toEqualTypeOf<number>()
  expectTypeOf(Kept.parts(fold)).toEqualTypeOf<Kept.FoldSpec<Order, number>>()
  expectTypeOf(fold).toExtend<Kept.Parts<typeof fold>>()
})

made(Kept.min, () => {
  const fold = Kept.min(Order, o => o.amountCents)
  expectTypeOf<Kept.OutOf<typeof fold>>().toEqualTypeOf<Option.Option<number>>()
})

made(Kept.the, () => {
  const fold = Kept.the(
    Order,
    o => o.status,
    o => Eq.is(o.id, 'a'),
  )
  expectTypeOf<Kept.OutOf<typeof fold>>().toEqualTypeOf<'open' | 'paid' | null>()
  expectTypeOf(fold).toExtend<Kept.Parts<typeof fold>>()
})

made(Kept.count, () => {
  expectTypeOf<Kept.OutOf<ReturnType<typeof Kept.count>>>().toEqualTypeOf<number>()
  expectTypeOf<Kept.InOf<ReturnType<typeof Kept.every<typeof Order>>>>().toEqualTypeOf<Order>()
})

made(Kept.join, () => {
  const byDept = Kept.join(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
  )
  expectTypeOf<Kept.InOf<typeof byDept>>().toEqualTypeOf<Department>()
  expectTypeOf<Kept.ChildOf<typeof byDept>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof byDept>>().toEqualTypeOf<Kept.JoinedEntry<Department, Order>>()
  expectTypeOf(Kept.parts(byDept)).toEqualTypeOf<
    Kept.JoinOp<Department, Order, Kept.JoinedEntry<Department, Order>>
  >()
})

made(Kept.pipe, () => {
  const paid = Kept.pipe(
    Orders.fields.orders,
    Kept.filter(Order, o => Eq.is(o.status, 'paid')),
  )
  expectTypeOf<Kept.InOf<typeof paid>>().toEqualTypeOf<Order>()
  expectTypeOf<Kept.OutOf<typeof paid>>().toEqualTypeOf<ReadonlyArray<Order>>()
  expectTypeOf(paid).toExtend<Kept.Parts<typeof paid>>()
})

// D4: every Kept constructor's output, heterogeneous in one list, by the tops; an operator under a fold's kind, a fold under an operator's and an unbranded literal are errors.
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
  const unbranded = {
    _tag: 'Fallback',
    name: 'incoherent',
    reason: 'hand-built',
    keyOf: (row: { readonly sku: string }) => row.sku,
    compute: (rows: ReadonlyArray<Order>) => rows.map(r => r.id),
  } as const
  // @ts-expect-error a spec no constructor made carries no record, so it is no spec
  Kept.rescanReport([{ name: 'unbranded', kind: 'operator', spec: unbranded }])
})

row(Kept.classifyFold, () => {
  Kept.classifyFold(Kept.sum(Order, o => o.amountCents))
  // @ts-expect-error an operator is not a fold
  Kept.classifyFold(Kept.map(Order, o => o.amountCents))
})

row(Kept.classifyOperator, () => {
  Kept.classifyOperator(Kept.distinct(Order, o => o.deptId))
  // @ts-expect-error a fold is not an operator
  Kept.classifyOperator(Kept.count(Order))
})

// The fold of a group reads the group's rows: its result types the entry, and a fold over another row is an error on the fold.
row(Kept.group, () => {
  const byDept = Kept.group(
    Order,
    o => o.deptId,
    Kept.max(Order, o => o.amountCents),
  )
  expectTypeOf<Kept.OutOf<typeof byDept>>().toEqualTypeOf<
    Kept.GroupEntry<string, Option.Option<number>>
  >()
  Kept.group(
    Order,
    o => o.deptId,
    // @ts-expect-error the fold reads departments; the group hands it orders
    Kept.sum(Department, d => d.budgetCents),
  )
})

// D3's neighbour in this table: the join's fold reads the children, never the parent.
row(Kept.join, () => {
  const rel = Relation.define({
    name: 'Order.deptId',
    from: Order,
    to: Department,
    by: o => o.deptId,
    key: d => d.id,
  })
  const spend = Kept.join(
    rel,
    Kept.sum(Order, o => o.amountCents),
  )
  expectTypeOf<Kept.OutOf<typeof spend>>().toEqualTypeOf<Kept.JoinedFoldEntry<Department, number>>()
  Kept.join(
    rel,
    // @ts-expect-error the fold reads departments; the join hands it the orders pointing at one
    Kept.sum(Department, d => d.budgetCents),
  )
})

row(Kept.pipe, () => {
  const names = Kept.pipe(
    Orders.fields.orders,
    Kept.filter(Order, o => Eq.is(o.status, 'paid')),
    Kept.map(Order, o => o.id),
  )
  expectTypeOf<Kept.OutOf<typeof names>>().toEqualTypeOf<ReadonlyArray<string>>()
  Kept.pipe(
    Orders.fields.orders,
    Kept.filter(Order, o => Eq.is(o.status, 'paid')),
    // @ts-expect-error the second operator reads departments; the first yields orders
    Kept.map(Department, d => d.id),
  )
})

row(Kept.pipeFold, () => {
  const paid = Kept.pipe(
    Orders.fields.orders,
    Kept.filter(Order, o => Eq.is(o.status, 'paid')),
  )
  const total = Kept.pipeFold(
    paid,
    Kept.sum(Order, o => o.amountCents),
  )
  expectTypeOf<Kept.OutOf<typeof total>>().toEqualTypeOf<number>()
  expectTypeOf<Kept.InOf<typeof total>>().toEqualTypeOf<Order>()
  Kept.pipeFold(
    paid,
    // @ts-expect-error the fold reads departments; the pipeline yields orders
    Kept.sum(Department, d => d.budgetCents),
  )
})

// The union row: a fold that may be either of two is accepted where both read the rows, refused where one does not.
row(Kept.group, () => {
  Kept.group(Order, o => o.deptId, flag ? Kept.sum(Order, o => o.amountCents) : Kept.count(Order))
  Kept.group(
    Order,
    o => o.deptId,
    // @ts-expect-error one member reads departments, so the value may not read the group's orders
    flag ? Kept.sum(Order, o => o.amountCents) : Kept.sum(Department, d => d.budgetCents),
  )
  const either = flag ? Kept.sum(Order, o => o.amountCents) : Kept.max(Order, o => o.amountCents)
  expectTypeOf<Kept.OutOf<typeof either>>().toEqualTypeOf<number | Option.Option<number>>()
})

// A function of the reader's own over any fold: it takes the top, reads the parts by accessor, and reaches a typed reader through `parts`.
row(Kept.parts, () => {
  const evaluate = <F extends Kept.FoldSpecTop>(
    fold: F,
    rows: ReadonlyArray<Kept.InOf<F>>,
  ): Kept.KeptOutcome<Kept.OutOf<F>> => Kept.evaluateFold(Kept.parts(fold), rows)
  const total = Kept.sum(Order, o => o.amountCents)
  expectTypeOf(evaluate(total, [])).toEqualTypeOf<Kept.KeptOutcome<number>>()
  const departments: ReadonlyArray<Department> = []
  // @ts-expect-error the fold reads orders; departments are not orders
  evaluate(total, departments)
})
