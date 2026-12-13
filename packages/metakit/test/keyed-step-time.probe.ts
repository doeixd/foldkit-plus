// What `keyed-step-time.test.ts` bundles and runs with `node`: the median time of
// one `Transition.step` of the cart and inventory writes at two sizes
// (`support/stepTime.ts`), in microseconds, as JSON on stdout. Not a test file itself.
import { Option, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Num, Ord, Transition } from '../src/index.js'
import { Id } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { growth, growthRounds, sizes } from './support/stepTime.js'

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  stock: Schema.Int,
})
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ total: Schema.Int, lines: Lines })
const ById = Schema.Struct({ id: Schema.String })
const TenantId = Id.make('Tenant')
const WarehouseId = Id.make('Warehouse')
const Stock = Schema.Struct({
  tenant: TenantId,
  warehouse: WarehouseId,
  product: Schema.Int,
  qty: Schema.Int,
})
const Inventory = Arr.keyed(
  Stock,
  Key.by(each => [each.tenant, each.warehouse, each.product]),
)
const SetStockQty = Transition.make({
  state: Schema.Struct({ inventory: Inventory }),
  input: Schema.Struct({
    key: Schema.Tuple([TenantId, WarehouseId, Schema.Int]),
    qty: Schema.Int,
  }),
  apply: ({ state, input }) => [
    Transition.patch(state.inventory, input.key, () => ({ qty: input.qty })),
  ],
})

const transitions = {
  SetQty: Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
    ],
  }),
  Add: Transition.make({
    state: State,
    input: ById,
    when: ({ state, input }) =>
      Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
    ],
  }),
  Remove: Transition.make({
    state: State,
    input: ById,
    apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
  }),
  Insert: Transition.make({
    state: State,
    input: Line,
    apply: ({ state, input }) => [Transition.insert(state.lines, input)],
  }),
}

/** `step` timed, once it is seen to succeed. */
const succeeding =
  (name: string, step: (i: number) => Result.Result<unknown, unknown>) =>
  (i: number): void => {
    if (i === 0 && Result.isFailure(step(i))) throw new Error(`${name} was refused`)
    step(i)
  }

const median = (xs: ReadonlyArray<number>): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!

const { warm, count, steps } = growth ? growthRounds : { warm: 500, count: 21, steps: 200 }

const timed = (run: (i: number) => void): number => {
  for (let i = 0; i < warm; i++) run(i)
  const rounds: Array<number> = []
  for (let round = 0; round < count; round++) {
    const start = process.hrtime.bigint()
    for (let i = 0; i < steps; i++) run(round * steps + i)
    rounds.push(Number(process.hrtime.bigint() - start) / 1000 / steps)
  }
  return median(rounds)
}

const out: Record<string, Record<string, number>> = {}
for (const n of sizes) {
  // A caller steps on from the state a step gave: the start is copied once (row 240), by a first step
  // that changes it (one that changes nothing hands back the start, row 241).
  const start = {
    total: 0,
    lines: Keyed.make(
      Lines,
      Array.from({ length: n }, (_, i) => ({
        id: `id${i}`,
        name: `item ${i}`,
        price: 10 + (i % 7),
        qty: 1 + (i % 50),
        stock: 100,
      })),
    ),
  }
  const mid = `id${n >> 1}`
  const state = Result.getOrThrow(
    Transition.step(transitions.SetQty, start, { id: mid, qty: 2 }),
  ).state
  const tenant = Id.value(TenantId, 'north')
  const warehouse = Id.value(WarehouseId, '1/2,"3"')
  const key = [tenant, warehouse, n >> 1] as const
  const inventory = Keyed.make(
    Inventory,
    Array.from({ length: n }, (_, i) => ({
      tenant,
      warehouse,
      product: i,
      qty: 1 + (i % 50),
    })),
  )
  const patched = Result.getOrThrow(Transition.step(SetStockQty, { inventory }, { key, qty: -1 }))
  if (Option.getOrThrow(Keyed.get(patched.state.inventory, key)).qty !== -1)
    throw new Error('SetStockQty missed its row')
  out[n] = {
    SetQty: timed(
      succeeding('SetQty', i =>
        Transition.step(transitions.SetQty, state, { id: mid, qty: 2 + (i % 90) }),
      ),
    ),
    SetStockQty: timed(
      succeeding('SetStockQty', i =>
        Transition.step(SetStockQty, patched.state, {
          key,
          qty: 2 + (i % 90),
        }),
      ),
    ),
    Add: timed(succeeding('Add', () => Transition.step(transitions.Add, state, { id: mid }))),
    Remove: timed(
      succeeding('Remove', () => Transition.step(transitions.Remove, state, { id: mid })),
    ),
    Insert: timed(
      succeeding('Insert', i =>
        Transition.step(transitions.Insert, state, {
          id: `new${i}`,
          name: 'new',
          price: 1,
          qty: 1,
          stock: 5,
        }),
      ),
    ),
  }
}
console.log(JSON.stringify(out))
