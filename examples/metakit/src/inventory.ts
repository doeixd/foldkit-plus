import { Result, Schema } from 'effect'
import { Arr, Transition } from '@doeixd/metakit'
import { Id } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Sql from '@doeixd/metakit/sql'

export const TenantId = Id.make('Tenant')
export const WarehouseId = Id.make('Warehouse')
const Product = Schema.Int

export const Stock = Schema.Struct({
  tenant: TenantId,
  warehouse: WarehouseId,
  product: Product,
  qty: Schema.Int,
})

export const Inventory = Arr.keyed(
  Stock,
  Key.by(each => [each.tenant, each.warehouse, each.product]),
)
export const State = Schema.Struct({ inventory: Inventory })

export const initial = {
  inventory: Keyed.make(Inventory, [
    {
      tenant: Id.value(TenantId, 'acme'),
      warehouse: Id.value(WarehouseId, 'north'),
      product: 1,
      qty: 4,
    },
    {
      tenant: Id.value(TenantId, 'acme'),
      warehouse: Id.value(WarehouseId, 'north'),
      product: 2,
      qty: 7,
    },
  ]),
}

export const SetQtyInput = Schema.Struct({
  key: Schema.Tuple([TenantId, WarehouseId, Product]),
  qty: Schema.Int,
})

export const SetQty = Transition.make({
  state: State,
  input: SetQtyInput,
  apply: ({ input, state }) => [
    Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
  ],
})

export const describeInventory = (input: typeof SetQtyInput.Type) =>
  Result.flatMap(
    Sql.toKeyedTable('inventory', Inventory, {
      dialect: 'sqlite',
      references: [
        [TenantId, { table: 'tenants' }],
        [WarehouseId, { table: 'warehouses' }],
      ],
    }),
    table => Result.map(Sql.toKeyedUpdate(table, SetQty, input), update => ({ table, update })),
  )
