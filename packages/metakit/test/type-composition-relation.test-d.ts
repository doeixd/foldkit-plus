/**
 * The type composition table for `Relation` (W12 item 69 phase 1, design §3;
 * row D3): each maker's output read back through `ToOf`, `FromOf` and
 * `parts`, every relation and relation source assigned to its top for every
 * instantiation, and each consumer called with a relation inline, with a
 * negative neighbour whose error lands on the argument that is wrong.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Eq, Path } from '@doeixd/metakit'
import * as Policy from '@doeixd/metakit/policy'
import * as Arr from '@doeixd/metakit/arr'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { made, row } from './support/typeRows.js'

const Order = Schema.Struct({ id: Schema.String, deptId: Schema.String, amountCents: Schema.Int })
type Order = typeof Order.Type
const Department = Schema.Struct({ id: Schema.String, budgetCents: Schema.Int })
type Department = typeof Department.Type
const Shop = Schema.Struct({ orders: Arr.keyed(Order, o => o.id), dept: Department })

declare const flag: boolean

// Every relation is the top, and every relation source the source top, for every instantiation at once.
export const relationIsTop = <To, From>(relation: Relation.Relation<To, From>): Relation.Top =>
  relation
export const listIsSourceTop = <To, From, EL>(
  source: Relation.ListRelation<To, From, EL>,
): Relation.SourceTop => source
export const scopedIsSourceTop = <To, From, EL>(
  source: Relation.ScopedRelation<To, From, EL>,
): Relation.SourceTop => source
export const sourceIsSourceTop = <To, From, EL>(
  source: Relation.RelationSource<To, From, EL>,
): Relation.SourceTop => source

// A neighbour is not a relation: a list-bound relation is a source, not a relation; a lookalike carries no record.
export const listIsNoRelation = <To, From, EL>(
  source: Relation.ListRelation<To, From, EL>,
  // @ts-expect-error a relation bound to a list is a source, not a relation
): Relation.Top => source
declare const lookalike: Omit<Relation.Top, typeof Relation.RelationTypeId>
// @ts-expect-error an object no maker made carries no record, so it is no relation
export const lookalikeIsNoRelation: Relation.Top = lookalike

made(Relation.define, () => {
  const rel = Relation.define({
    name: 'Order.deptId',
    from: Order,
    to: Department,
    by: o => o.deptId,
    key: d => d.id,
  })
  expectTypeOf<Relation.ToOf<typeof rel>>().toEqualTypeOf<Department>()
  expectTypeOf<Relation.FromOf<typeof rel>>().toEqualTypeOf<Order>()
  expectTypeOf<Relation.Parts<typeof rel>>().toEqualTypeOf<typeof rel>()
  expectTypeOf(Relation.parts(rel)).toEqualTypeOf<Relation.Relation<Department, Order>>()
})

made(Relation.inverse, () => {
  const back = Relation.inverse(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
  )
  expectTypeOf<Relation.ToOf<typeof back>>().toEqualTypeOf<Order>()
  expectTypeOf<Relation.FromOf<typeof back>>().toEqualTypeOf<Department>()
  expectTypeOf<Relation.Parts<typeof back>>().toEqualTypeOf<typeof back>()
})

made(Relation.over, () => {
  const $ = Path.from(Shop)
  const listed = Relation.over(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    $.orders,
  )
  expectTypeOf(listed).toExtend<Relation.SourceTop>()
  expectTypeOf<Relation.ToOf<typeof listed>>().toEqualTypeOf<Department>()
  expectTypeOf<Relation.FromOf<typeof listed>>().toEqualTypeOf<Order>()
})

made(Policy.allRows, () => {
  const scoped = Policy.allRows(
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    { disclosure: 'totals count every order' },
  )
  expectTypeOf(scoped).toExtend<Relation.SourceTop>()
  expectTypeOf<Relation.FromOf<typeof scoped>>().toEqualTypeOf<Order>()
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

// A count over the related orders: its test reads an order, and a field no order has is an error in the test.
row(Relation.count, () => {
  const $ = Path.from(Shop)
  Relation.count(
    $.dept,
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    o => Eq.is(o.id, 'o-1'),
  )
  Relation.count(
    $.dept,
    Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    }),
    // @ts-expect-error an order has no budget; the test reads the related orders
    o => Eq.is(o.budgetCents, 1),
  )
})

// The union row: a relation that may be either of two is accepted where both hold orders, refused where one does not.
row(Kept.join, () => {
  const byDept = Relation.define({
    name: 'Order.deptId',
    from: Order,
    to: Department,
    by: o => o.deptId,
    key: d => d.id,
  })
  const self = Relation.define({
    name: 'Department.self',
    from: Department,
    to: Department,
    by: d => d.id,
    key: d => d.id,
  })
  Kept.join(
    flag ? byDept : Relation.inverse(Relation.inverse(byDept)),
    Kept.sum(Order, o => o.amountCents),
  )
  Kept.join(
    // @ts-expect-error one member holds departments, so a fold over orders may not read its rows
    flag ? byDept : self,
    Kept.sum(Order, o => o.amountCents),
  )
  const either = flag ? byDept : self
  expectTypeOf<Relation.FromOf<typeof either>>().toEqualTypeOf<Order | Department>()
})

// A function of the reader's own over any relation: it takes the top, reads the ends by accessor, and reaches a typed reader through `parts`.
row(Relation.parts, () => {
  const flip = <R extends Relation.Top>(
    relation: R,
  ): Relation.Relation<Relation.FromOf<R>, Relation.ToOf<R>> =>
    Relation.inverse(Relation.parts(relation))
  const heldRows = <R extends Relation.Top>(
    _relation: R,
    rows: ReadonlyArray<Relation.FromOf<R>>,
  ): number => rows.length
  const rel = Relation.define({
    name: 'Order.deptId',
    from: Order,
    to: Department,
    by: o => o.deptId,
    key: d => d.id,
  })
  expectTypeOf(flip(rel)).toEqualTypeOf<Relation.Relation<Order, Department>>()
  const orders: ReadonlyArray<Order> = []
  heldRows(rel, orders)
  const departments: ReadonlyArray<Department> = []
  // @ts-expect-error the relation holds orders; departments are not orders
  heldRows(rel, departments)
})
