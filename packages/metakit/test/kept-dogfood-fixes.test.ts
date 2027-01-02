import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import type { KeyedTable } from '../src/keyedTable.js'

const OrderStatus = Schema.Literals(['open', 'paid', 'refunded'])

const Order = Schema.Struct({
  tenant: Text.wellFormed,
  orderId: Schema.Int,
  deptId: Text.wellFormed,
  status: OrderStatus,
  amountCents: Schema.Int,
})
type Order = typeof Order.Type

const OrderKeySchema = Schema.Tuple([Text.wellFormed, Schema.Int])
const StructOrderKeySchema = Schema.Struct({ tenant: Text.wellFormed, orderId: Schema.Int })

const Department = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  budgetCents: Schema.Int,
})
type Department = typeof Department.Type

const FloatOrder = Schema.Struct({
  id: Schema.String,
  deptId: Schema.String,
  weight: Schema.Number,
})

const OrdersKeyed = Arr.keyed(
  Order,
  Key.by(o => [o.tenant, o.orderId]),
)

const StructOrdersKeyed = Arr.keyed(
  Order,
  Key.by(o => ({ tenant: o.tenant, orderId: o.orderId })),
)

const ScalarOrder = Schema.Struct({
  id: Schema.String,
  status: OrderStatus,
  amountCents: Schema.Int,
})
type ScalarOrder = typeof ScalarOrder.Type

const ScalarOrdersKeyed = Arr.keyed(ScalarOrder, o => o.id)

const entriesOf = <Row, K extends string>(
  table: KeyedTable<Row, K>,
): ReadonlyArray<readonly [unknown, Row]> => {
  const rows = table.toArray()
  if (table.structured !== undefined) {
    return rows.map(r => [table.structured!.rowKey(r), r] as const)
  }
  return rows.map(r => [(r as Readonly<Record<string, unknown>>)[table.keyField], r] as const)
}

describe('W11 dogfood fixes: Kept.deltasFromObserved on composite Key.by and scalar keyed lists', () => {
  it('emits exact deltas on keyed-insert, keyed-field, keyed-replace, and keyed-remove for composite tuple Key.by', () => {
    const State = Schema.Struct({
      orders: OrdersKeyed,
      banner: Schema.String,
    })

    const AddOrder = Transition.make({
      state: State,
      input: Schema.Struct({ order: Order }),
      apply: ({ state, input }) => [Transition.insert(state.orders, input.order)],
    })

    const UpdateStatus = Transition.make({
      state: State,
      input: Schema.Struct({ key: OrderKeySchema, status: OrderStatus }),
      apply: ({ state, input }) => [
        Transition.patch(state.orders, input.key, () => ({ status: input.status })),
      ],
    })

    const ReplaceAt = Transition.make({
      state: State,
      input: Schema.Struct({ index: Schema.Int, order: Order }),
      apply: ({ state, input }) => [Transition.setAt(state.orders, input.index, input.order)],
    })

    const RemoveOrder = Transition.make({
      state: State,
      input: Schema.Struct({ key: OrderKeySchema }),
      apply: ({ state, input }) => [Transition.remove(state.orders, input.key)],
    })

    const SetBanner = Transition.make({
      state: State,
      input: Schema.Struct({ banner: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.banner, input.banner)],
    })

    const start = { orders: Keyed.make(OrdersKeyed, []), banner: 'init' }
    const M = Machine.make({
      state: State,
      start,
      transitions: { AddOrder, UpdateStatus, ReplaceAt, RemoveOrder, SetBanner },
    })

    const paidTotal = Kept.pipeFold(
      Kept.pipe(
        OrdersKeyed,
        Kept.filter(Order, o => Eq.is(o.status, 'paid')),
      ),
      Kept.sum(Order, o => o.amountCents),
    )

    let state = start
    let keptState = Kept.initPipeline(
      paidTotal,
      entriesOf(state.orders as KeyedTable<Order, string>),
    )

    const applyStep = <In>(
      transition: Transition.Transition<typeof State.Type, In, unknown>,
      input: In,
    ): {
      readonly deltas: ReadonlyArray<Kept.RowDelta<Order, unknown>>
      readonly writes: ReadonlyArray<Machine.ObservedWrite>
    } => {
      const beforeTable = state.orders as KeyedTable<Order, string>
      const stepped = Result.getOrThrow(Machine.stepObserved(transition, state, input))
      const afterTable = stepped.state.orders as KeyedTable<Order, string>
      const deltas = Kept.deltasFromObserved(['orders'], beforeTable, afterTable, stepped.writes)
      keptState = Kept.stepPipeline(keptState, deltas).state
      state = stepped.state
      const expected = Kept.evaluatePipeline(paidTotal, entriesOf(afterTable))
      expect(Kept.pipelineOutcome(keptState)).toEqual(expected)
      return { deltas, writes: stepped.writes }
    }

    // 1. Insert two rows
    const r1 = applyStep(M.transitions.AddOrder, {
      order: { tenant: 'acme', orderId: 1, deptId: 'eng', status: 'paid', amountCents: 1000 },
    })
    expect(r1.deltas).toHaveLength(1)
    expect(r1.deltas[0]!._tag).toBe('Added')
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(1000))

    const r2 = applyStep(M.transitions.AddOrder, {
      order: { tenant: 'acme', orderId: 2, deptId: 'eng', status: 'open', amountCents: 2500 },
    })
    expect(r2.deltas).toHaveLength(1)
    expect(r2.deltas[0]!._tag).toBe('Added')
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(1000))

    // 2. Disjoint write emits no deltas
    const rBanner = applyStep(M.transitions.SetBanner, { banner: 'live' })
    expect(rBanner.deltas).toEqual([])

    // 3. keyed-field update on composite key: open -> paid MUST emit Updated delta
    const rField = applyStep(M.transitions.UpdateStatus, { key: ['acme', 2], status: 'paid' })
    expect(rField.writes.some(w => w.kind === 'keyed-field')).toBe(true)
    expect(rField.deltas).toHaveLength(1)
    expect(rField.deltas[0]!._tag).toBe('Updated')
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(3500))

    // 4. Replace via Transition.setAt changing amountCents
    const rReplace = applyStep(M.transitions.ReplaceAt, {
      index: 1,
      order: { tenant: 'acme', orderId: 2, deptId: 'eng', status: 'paid', amountCents: 4000 },
    })
    expect(rReplace.deltas).toHaveLength(1)
    expect(rReplace.deltas[0]!._tag).toBe('Updated')
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(5000))

    // 5. Replace via Transition.setAt changing a key part (emits keyed-remove + keyed-insert)
    const rRekey = applyStep(M.transitions.ReplaceAt, {
      index: 1,
      order: { tenant: 'beta', orderId: 9, deptId: 'sales', status: 'paid', amountCents: 600 },
    })
    expect(rRekey.writes.some(w => w.kind === 'keyed-remove')).toBe(true)
    expect(rRekey.writes.some(w => w.kind === 'keyed-insert')).toBe(true)
    expect(rRekey.deltas.map(d => d._tag)).toEqual(['Removed', 'Added'])
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(1600))

    // 6. keyed-remove
    const rRemove = applyStep(M.transitions.RemoveOrder, { key: ['acme', 1] })
    expect(rRemove.deltas).toHaveLength(1)
    expect(rRemove.deltas[0]!._tag).toBe('Removed')
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(600))
  })

  it('handles struct Key.by keyed-field updates and direct key-field writes', () => {
    const State = Schema.Struct({ orders: StructOrdersKeyed })
    const UpdateStatus = Transition.make({
      state: State,
      input: Schema.Struct({ key: StructOrderKeySchema, status: OrderStatus }),
      apply: ({ state, input }) => [
        Transition.patch(state.orders, input.key, () => ({ status: input.status })),
      ],
    })

    const initial = {
      orders: Keyed.make(StructOrdersKeyed, [
        { tenant: 'acme', orderId: 7, deptId: 'eng', status: 'open', amountCents: 500 },
      ]),
    }
    const M = Machine.make({
      state: State,
      start: initial,
      transitions: { UpdateStatus },
    })

    const stepped = Result.getOrThrow(
      Machine.stepObserved(M.transitions.UpdateStatus, initial, {
        key: { tenant: 'acme', orderId: 7 },
        status: 'paid',
      }),
    )
    expect(stepped.writes.some(w => w.kind === 'keyed-field')).toBe(true)

    const beforeTable = initial.orders as KeyedTable<Order, string>
    const afterTable = stepped.state.orders as KeyedTable<Order, string>
    const deltas = Kept.deltasFromObserved(['orders'], beforeTable, afterTable, stepped.writes)
    expect(deltas).toHaveLength(1)
    expect(deltas[0]!._tag).toBe('Updated')

    // Direct keyed-field write targeting one of the structured key's fields falls back to diffTables.
    const rekeyed = Keyed.make(StructOrdersKeyed, [
      { tenant: 'beta', orderId: 7, deptId: 'eng', status: 'open', amountCents: 500 },
    ])
    const rekeyDeltas = Kept.deltasFromObserved(
      ['orders'],
      beforeTable,
      rekeyed as KeyedTable<Order, string>,
      [
        {
          kind: 'keyed-field',
          path: ['orders'],
          key: { field: beforeTable.keyField, value: { tenant: 'acme', orderId: 7 } },
          field: 'tenant',
          value: 'beta',
        },
      ],
    )
    expect(rekeyDeltas.map(d => d._tag)).toEqual(['Removed', 'Added'])
  })

  it('uses the full table diff when writes exchange two structured keys', () => {
    const first: Order = {
      tenant: 'acme',
      orderId: 7,
      deptId: 'eng',
      status: 'open',
      amountCents: 500,
    }
    const second = { ...first, orderId: 8, amountCents: 900 }
    const before = Keyed.make(StructOrdersKeyed, [first, second])
    const after = Keyed.make(StructOrdersKeyed, [
      { ...first, orderId: 8 },
      { ...second, orderId: 7 },
    ])
    const rekey = (orderId: number, value: number) => ({
      kind: 'keyed-field' as const,
      path: ['orders'],
      key: { field: before.keyField, value: { tenant: 'acme', orderId } },
      field: 'orderId',
      value,
    })
    // A fresh key alone also trips the sparse diff's size check. A swap through a
    // temporary key keeps the key set intact and exposes which row gets moved.
    const writes = [rekey(7, 9), rekey(8, 7), rekey(9, 8)]
    expect(Kept.deltasFromObserved(['orders'], before, after, writes)).toEqual(
      Kept.diffTables(before, after),
    )
  })

  it('emits exact deltas on scalar-keyed lists for insert, field, replace, and remove', () => {
    const State = Schema.Struct({ orders: ScalarOrdersKeyed })

    const Add = Transition.make({
      state: State,
      input: Schema.Struct({ order: ScalarOrder }),
      apply: ({ state, input }) => [Transition.insert(state.orders, input.order)],
    })

    const PatchStatus = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, status: OrderStatus }),
      apply: ({ state, input }) => [
        Transition.patch(state.orders, input.id, () => ({ status: input.status })),
      ],
    })

    const ReplaceAt = Transition.make({
      state: State,
      input: Schema.Struct({ index: Schema.Int, order: ScalarOrder }),
      apply: ({ state, input }) => [Transition.setAt(state.orders, input.index, input.order)],
    })

    const Remove = Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.remove(state.orders, input.id)],
    })

    const start = { orders: Keyed.make(ScalarOrdersKeyed, []) }
    const M = Machine.make({
      state: State,
      start,
      transitions: { Add, PatchStatus, ReplaceAt, Remove },
    })

    const paidTotal = Kept.pipeFold(
      Kept.pipe(
        ScalarOrdersKeyed,
        Kept.filter(ScalarOrder, o => Eq.is(o.status, 'paid')),
      ),
      Kept.sum(ScalarOrder, o => o.amountCents),
    )

    let state = start
    let keptState = Kept.initPipeline(
      paidTotal,
      entriesOf(state.orders as KeyedTable<ScalarOrder, string>),
    )

    const step = <In>(
      transition: Transition.Transition<typeof State.Type, In, unknown>,
      input: In,
    ) => {
      const beforeTable = state.orders as KeyedTable<ScalarOrder, string>
      const stepped = Result.getOrThrow(Machine.stepObserved(transition, state, input))
      const afterTable = stepped.state.orders as KeyedTable<ScalarOrder, string>
      const deltas = Kept.deltasFromObserved(['orders'], beforeTable, afterTable, stepped.writes)
      keptState = Kept.stepPipeline(keptState, deltas).state
      state = stepped.state
      expect(Kept.pipelineOutcome(keptState)).toEqual(
        Kept.evaluatePipeline(paidTotal, entriesOf(afterTable)),
      )
      return deltas
    }

    expect(
      step(M.transitions.Add, { order: { id: 'o1', status: 'open', amountCents: 300 } }).map(
        d => d._tag,
      ),
    ).toEqual(['Added'])
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(0))

    expect(step(M.transitions.PatchStatus, { id: 'o1', status: 'paid' }).map(d => d._tag)).toEqual([
      'Updated',
    ])
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(300))

    expect(
      step(M.transitions.ReplaceAt, {
        index: 0,
        order: { id: 'o1', status: 'paid', amountCents: 900 },
      }).map(d => d._tag),
    ).toEqual(['Updated'])
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(900))

    expect(step(M.transitions.Remove, { id: 'o1' }).map(d => d._tag)).toEqual(['Removed'])
    expect(Kept.pipelineOutcome(keptState)).toEqual(Kept.keptValue(0))
  })
})

describe('W11 dogfood fixes: Kept.join with Relation.define({ from, to, by, key })', () => {
  it('infers Parent and Child cleanly with zero casts for both folded and raw joins', () => {
    const DeptOrders = Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    })

    const joinSum = Kept.join(
      DeptOrders,
      Kept.sum(Order, o => o.amountCents),
    )
    const joinRaw = Kept.join(DeptOrders)

    const depts: ReadonlyArray<readonly [unknown, Department]> = [
      ['eng', { id: 'eng', name: 'Engineering', budgetCents: 100_000 }],
      ['sales', { id: 'sales', name: 'Sales', budgetCents: 50_000 }],
    ]
    const o1: Order = {
      tenant: 'acme',
      orderId: 1,
      deptId: 'eng',
      status: 'paid',
      amountCents: 1200,
    }
    const o2: Order = {
      tenant: 'acme',
      orderId: 2,
      deptId: 'eng',
      status: 'open',
      amountCents: 800,
    }

    let sumState = Kept.initJoin(joinSum, depts, [
      ['k1', o1],
      ['k2', o2],
    ])
    expect(Kept.joinEntries(sumState)).toEqual(
      Kept.evaluateJoin(joinSum, depts, [
        ['k1', o1],
        ['k2', o2],
      ]),
    )

    const o2Updated: Order = { ...o2, amountCents: 1800 }
    sumState = Kept.stepJoin(sumState, [], [Kept.updatedDelta('k2', o2, o2Updated)]).state
    expect(Kept.joinEntries(sumState)).toEqual(
      Kept.keptValue([
        ['eng', { parent: depts[0]![1], value: 3000 }],
        ['sales', { parent: depts[1]![1], value: 0 }],
      ]),
    )

    const rawState = Kept.initJoin(joinRaw, depts, [['k1', o1]])
    expect(Kept.joinEntries(rawState)).toEqual(
      Kept.keptValue([
        ['eng', { parent: depts[0]![1], children: [o1] }],
        ['sales', { parent: depts[1]![1], children: [] }],
      ]),
    )
  })
})

describe('W11 dogfood fixes: Kept.rescanReport and Kept.classifyOperator variance', () => {
  it('accepts FoldSpec, CollectionOp, and JoinOp directly without casts', () => {
    const DeptOrders = Relation.define({
      name: 'Order.deptId',
      from: Order,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    })
    const DeptFloatOrders = Relation.define({
      name: 'FloatOrder.deptId',
      from: FloatOrder,
      to: Department,
      by: o => o.deptId,
      key: d => d.id,
    })

    const joinInt = Kept.join(
      DeptOrders,
      Kept.sum(Order, o => o.amountCents),
    )
    const joinFloat = Kept.join(
      DeptFloatOrders,
      Kept.sum(FloatOrder, o => o.weight),
    )

    expect(Kept.classifyOperator(joinInt)).toEqual(
      Kept.Classification.Update({ by: 'reverse-index' }),
    )
    expect(Kept.classifyOperator(joinFloat)).toEqual(
      Kept.Classification.Rescan({ reason: 'float-sum-not-invertible' }),
    )

    const report = Kept.rescanReport([
      { name: 'intSum', kind: 'fold', spec: Kept.sum(Order, o => o.amountCents) },
      { name: 'floatSum', kind: 'fold', spec: Kept.sum(FloatOrder, o => o.weight) },
      {
        name: 'paidFilter',
        kind: 'operator',
        spec: Kept.filter(Order, o => Eq.is(o.status, 'paid')),
      },
      { name: 'amountMap', kind: 'operator', spec: Kept.map(Order, o => o.amountCents) },
      {
        name: 'amountSort',
        kind: 'operator',
        spec: Kept.sort(Order, [{ by: o => o.amountCents }]),
      },
      {
        name: 'deptGroup',
        kind: 'operator',
        spec: Kept.group(
          Order,
          o => o.deptId,
          Kept.sum(Order, o => o.amountCents),
        ),
      },
      { name: 'distinctDept', kind: 'operator', spec: Kept.distinct(Order, o => o.deptId) },
      {
        name: 'customFallback',
        kind: 'operator',
        spec: Kept.fallback({
          name: 'customFallback',
          reason: 'opaque',
          keyOf: (o: Order) => o.orderId,
          compute: (rows: ReadonlyArray<Order>) => rows,
        }),
      },
      { name: 'deptIntJoin', kind: 'operator', spec: joinInt },
      { name: 'deptFloatJoin', kind: 'operator', spec: joinFloat },
    ])

    expect(report.map(r => [r.name, r.reason])).toEqual([
      ['floatSum', 'float-sum-not-invertible'],
      ['customFallback', 'no-incremental-rule'],
      ['deptFloatJoin', 'float-sum-not-invertible'],
    ])
  })
})
