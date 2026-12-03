import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import type { Expression } from '@doeixd/metakit'

const Item = Schema.Struct({
  sku: Schema.String,
  name: Schema.String,
  qty: Schema.Number,
})
type ItemType = typeof Item.Type

const KeyedItems = Arr.uniqueBy(Item, each => each.sku)

const State = Schema.Struct({
  items: KeyedItems,
  nullableItems: Schema.NullOr(KeyedItems),
  plainItems: Schema.Array(Item),
  lookupSku: Schema.String,
  lookupNum: Schema.Number,
})
type StateType = typeof State.Type

const $ = Path.forSchema(State)

describe('Arr.uniqueBy & Arr.byKey types', () => {
  it('infers KeyNameOf and Expr<Env, Element | null> for data-first and data-last byKey', () => {
    expectTypeOf<Arr.KeyNameOf<typeof $.items>>().toEqualTypeOf<'sku'>()
    expectTypeOf<Arr.KeyNameOf<typeof $.nullableItems>>().toEqualTypeOf<'sku'>()
    expectTypeOf<Arr.KeyNameOf<typeof $.plainItems>>().toEqualTypeOf<never>()

    const first = Arr.byKey($.items, 'A')
    expectTypeOf(first).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const firstExpr = Arr.byKey($.items, $.lookupSku)
    expectTypeOf(firstExpr).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const piped = $.items.pipe(Arr.byKey('A'))
    expectTypeOf(piped).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const pipedExpr = $.items.pipe(Arr.byKey($.lookupSku))
    expectTypeOf(pipedExpr).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const nullable = Arr.byKey($.nullableItems, 'A')
    expectTypeOf(nullable).toEqualTypeOf<Expression<StateType, ItemType | null>>()
  })

  it('rejects wrong key value types, unkeyed lists, and non-existent key fields', () => {
    // @ts-expect-error key field sku is string, not number
    Arr.byKey($.items, 123)

    // @ts-expect-error key field sku is string, not number expression
    Arr.byKey($.items, $.lookupNum)

    // @ts-expect-error data-last rejects wrong key value type
    $.items.pipe(Arr.byKey(123))

    // @ts-expect-error plain Schema.Array has no declared Arr.uniqueBy key
    Arr.byKey($.plainItems, 'A')

    // @ts-expect-error data-last rejects plain Schema.Array without Arr.uniqueBy
    $.plainItems.pipe(Arr.byKey('A'))

    // @ts-expect-error non-existent field on Item
    Arr.uniqueBy(Item, each => each.doesNotExist)
  })

  it('infers declared key type for Transition.remove, patch, and move without { key }', () => {
    Transition.make({
      state: Schema.Struct({ items: KeyedItems }),
      input: Schema.Struct({ sku: Schema.String, bad: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.remove(state.items, input.sku),
        Transition.patch(state.items, input.sku, each => ({ name: each.name })),
        Transition.move(state.items, input.sku, 0),
        // @ts-expect-error sku is string, not number
        Transition.remove(state.items, input.bad),
        // @ts-expect-error sku is string, not number
        Transition.patch(state.items, input.bad, each => ({ name: each.name })),
        // @ts-expect-error sku is string, not number
        Transition.move(state.items, input.bad, 0),
      ],
    })
  })
})
