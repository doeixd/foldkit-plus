// Area 5: Arr.keyed, Keyed, KeyedArray, and path types over a keyed list.
import { Schema } from 'effect'
import { Arr, Num, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { expectTypeOf } from 'vitest'

const Item = Schema.Struct({
  sku: Schema.String,
  qty: Schema.Int,
  meta: Schema.Struct({ x: Schema.Int }),
})
const Items = Arr.keyed(Item, each => each.sku)
const State = Schema.Struct({ items: Items, pick: Schema.String })
const $ = Path.forSchema(State)

// Reading a row by key in an expression, then its field.
const row = Arr.byKey($.items, 'a')
// @ts-expect-error the row read by key is an expression, not a path: its fields are not reachable
row.qty
const qty = Arr.find($.items, each => Num.gt(each.qty, 0))
expectTypeOf(qty).not.toBeAny()

// Keyed values: build, read, convert.
const list = Keyed.make(Items, [{ sku: 'a', qty: 1, meta: { x: 1 } }])
expectTypeOf(Keyed.toArray(list)).toEqualTypeOf<ReadonlyArray<typeof Item.Type>>()
// @ts-expect-error a row missing a field
Keyed.make(Items, [{ sku: 'a', qty: 1 }])
// The methods take `unknown` keys and rows (the class is covariant in Row): none of these is an error.
list.get(42)
list.replace('a', { nonsense: true })
list.append(7)
// and they answer `Keyed | Refusal`, a union every caller must branch on
const appended = list.append({ sku: 'b', qty: 1, meta: { x: 0 } })
expectTypeOf(appended).not.toEqualTypeOf<Keyed.Keyed<typeof Item.Type, 'sku'>>()

// A transition's keyed write: the key is typed by the key field.
Transition.make({
  state: State,
  input: Schema.Struct({ sku: Schema.String, n: Schema.Number }),
  apply: ({ state, input }) => [
    Transition.patch(state.items, input.sku, () => ({ qty: 1 })),
    // @ts-expect-error a number for a string key
    Transition.patch(state.items, input.n, () => ({ qty: 1 })),
    // @ts-expect-error a field the row does not hold
    Transition.patch(state.items, input.sku, () => ({ qtty: 1 })),
  ],
})

// A non-scalar key field: refused, but how does the error read? (see the report)
// @ts-expect-error a struct is no scalar key
Arr.keyed(Item, each => each.meta)
// A nullable key field is admitted by ScalarKeyOf (null is in the scalar set).
const Maybe = Schema.Struct({ id: Schema.NullOr(Schema.String) })
Arr.keyed(Maybe, each => each.id)

// KeyedArray: a plain array is assignable where the list expression is wanted.
const asArray: Arr.KeyNameOf<typeof $.items> = 'sku'
void asArray
