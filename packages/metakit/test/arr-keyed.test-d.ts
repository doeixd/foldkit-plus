import { Schema, pipe } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import type { Expression } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'

const Item = Schema.Struct({
  sku: Schema.String,
  name: Schema.String,
  qty: Schema.Number,
  tags: Schema.Array(Schema.String),
})
type ItemType = typeof Item.Type

const KeyedItems = Arr.keyed(Item, each => each.sku)
const ByName = Arr.keyed(Item, each => each.name)

const State = Schema.Struct({
  items: KeyedItems,
  nullableItems: Schema.NullOr(KeyedItems),
  plainItems: Schema.Array(Item),
  lookupSku: Schema.String,
  lookupNum: Schema.Number,
})
type StateType = typeof State.Type

const $ = Path.forSchema(State)

describe('Arr.keyed & Arr.byKey types', () => {
  it('holds a Keyed list in the state, and a path reads it as a list keyed by its field', () => {
    expectTypeOf<StateType['items']>().toEqualTypeOf<Keyed.Keyed<ItemType, 'sku'>>()
    expectTypeOf<typeof KeyedItems.Encoded>().toEqualTypeOf<ReadonlyArray<typeof Item.Encoded>>()
    expectTypeOf(Keyed.empty(KeyedItems)).toEqualTypeOf<Keyed.Keyed<ItemType, 'sku'>>()
    expectTypeOf(Keyed.toArray(Keyed.empty(KeyedItems))).toEqualTypeOf<ReadonlyArray<ItemType>>()
  })

  it('infers KeyNameOf and Expr<Env, Element | null> for data-first and data-last byKey', () => {
    expectTypeOf<Arr.KeyNameOf<typeof $.items>>().toEqualTypeOf<'sku'>()
    expectTypeOf<Arr.KeyNameOf<typeof $.nullableItems>>().toEqualTypeOf<'sku'>()
    expectTypeOf<Arr.KeyNameOf<typeof $.plainItems>>().toEqualTypeOf<never>()

    const first = Arr.byKey($.items, 'A')
    expectTypeOf(first).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const firstExpr = Arr.byKey($.items, $.lookupSku)
    expectTypeOf(firstExpr).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const piped = pipe($.items, Arr.byKey('A'))
    expectTypeOf(piped).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const pipedExpr = pipe($.items, Arr.byKey($.lookupSku))
    expectTypeOf(pipedExpr).toEqualTypeOf<Expression<StateType, ItemType | null>>()

    const nullable = Arr.byKey($.nullableItems, 'A')
    expectTypeOf(nullable).toEqualTypeOf<Expression<StateType, ItemType | null>>()
  })

  it('rejects wrong key value types, unkeyed lists, and key fields that are missing or no scalar', () => {
    // @ts-expect-error key field sku is string, not number
    Arr.byKey($.items, 123)

    // @ts-expect-error key field sku is string, not number expression
    Arr.byKey($.items, $.lookupNum)

    // @ts-expect-error data-last rejects wrong key value type
    pipe($.items, Arr.byKey(123))

    // @ts-expect-error plain Schema.Array has no declared Arr.keyed key
    Arr.byKey($.plainItems, 'A')

    // @ts-expect-error data-last rejects plain Schema.Array without Arr.keyed
    pipe($.plainItems, Arr.byKey('A'))

    // @ts-expect-error non-existent field on Item
    Arr.keyed(Item, each => each.doesNotExist)

    // @ts-expect-error a list field is no scalar key
    Arr.keyed(Item, each => each.tags)
  })

  it('keeps a Keyed list of one key apart from one of another', () => {
    const bySku: Keyed.Keyed<ItemType, 'sku'> = Keyed.empty(KeyedItems)
    // @ts-expect-error a list keyed by name is not one keyed by sku
    const wrong: Keyed.Keyed<ItemType, 'sku'> = Keyed.empty(ByName)
    void bySku
    void wrong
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
