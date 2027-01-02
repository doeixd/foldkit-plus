import { Option, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import { indexedByField, keyed, rowOf, type KeyedTable } from '@doeixd/metakit/lowered'
import { applyObserved, keyedStructured } from '@doeixd/metakit/lowered/observed'
import { CartMachine } from './support/messagesCart.js'

const Item = Schema.Struct({
  sku: Schema.String,
  qty: Schema.Int,
  meta: Schema.Struct({ x: Schema.Int }),
  tags: Schema.Array(Schema.String),
  maybeMeta: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
  optMeta: Schema.Option(Schema.Struct({ x: Schema.Int })),
})
type ItemType = typeof Item.Type
const Items = Arr.keyed(Item, each => each.sku)

const NumericRow = Schema.Struct({ code: Schema.Number, label: Schema.String })
const NumericRows = Arr.keyed(NumericRow, each => each.code)

const BoolRow = Schema.Struct({ flag: Schema.Boolean, label: Schema.String })
const BoolRows = Arr.keyed(BoolRow, each => each.flag)

const NullableRow = Schema.Struct({ id: Schema.NullOr(Schema.String), label: Schema.String })
const NullableRows = Arr.keyed(NullableRow, each => each.id)

const OptionRow = Schema.Struct({ tag: Schema.Option(Schema.String), label: Schema.String })
const OptionRows = Arr.keyed(OptionRow, each => each.tag)

const OptionalKeyRow = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  label: Schema.String,
})
const OptionalKeyRows = Arr.keyed(OptionalKeyRow, each => each.id)

const LiteralRow = Schema.Struct({ code: Schema.Literals(['a', 'b']), label: Schema.String })
const LiteralRows = Arr.keyed(LiteralRow, each => each.code)

const OnlyMeta = Schema.Struct({ meta: Schema.Struct({ x: Schema.Int }) })
const BigIntRow = Schema.Struct({ id: Schema.BigInt })
const UnknownRow = Schema.Struct({ id: Schema.Unknown })

it('retains the row Schema when a declaration and a struct have the same decoded type', () => {
  const details = Schema.Struct({ note: Schema.optionalKey(Schema.Int) })
  const keys = { tenant: Schema.Int, id: Schema.Int }
  const row = Schema.Struct({ ...keys, details })
  const opaque = Schema.Struct({ ...keys, details: Schema.declare(Schema.is(details)) })
  const rows = Arr.keyed(row, each => each.id)
  const others = Arr.keyed(opaque, each => each.id)
  expectTypeOf(rows.Type).toEqualTypeOf(others.Type)
  expectTypeOf(rows.from.value).toEqualTypeOf(row)
  expectTypeOf(others.from.value).toEqualTypeOf(opaque)
  expectTypeOf(rows).not.toExtend<typeof others>()
  expectTypeOf(others).not.toExtend<typeof rows>()

  const compound = Arr.keyed(
    row,
    Key.by(each => [each.tenant, each.id]),
  )
  expectTypeOf(compound.from.value).toEqualTypeOf(row)
})

it('infers nullable nested data from every entry', () => {
  const a = { id: 'a', meta: { seen: false } }
  const b = { id: 'b', meta: null }
  type Row = typeof a | typeof b
  const table = Kept.tableFromEntries('id', [
    ['a', b],
    ['b', a],
  ])
  expectTypeOf(table).toEqualTypeOf<KeyedTable<Row, 'id'>>()
  expectTypeOf(Kept.tableGet(table, 'a')).toEqualTypeOf<Option.Option<Row>>()
  const map = Kept.mapFromEntries([
    ['a', a],
    ['b', b],
  ])
  expectTypeOf(map).toEqualTypeOf<Kept.PersistentMap<string, Row>>()
  const order = Kept.orderIndexFromEntries(
    [
      { key: 'a', sortKey: 1, value: a },
      { key: 'b', sortKey: 2, value: b },
    ],
    (x, y) => x - y,
  )
  expectTypeOf(order).toEqualTypeOf<Kept.OrderIndex<string, number, Row>>()
})

it('keeps the declared row and key domains when starting empty', () => {
  expectTypeOf(Kept.tableFromEntries('id', [])).toEqualTypeOf<KeyedTable<unknown, 'id'>>()
  const map = Kept.mapFromEntries<string, number>([])
  expectTypeOf(map.set('a', 1)).toEqualTypeOf<Kept.PersistentMap<string, number>>()
  const index = Kept.orderIndexFromEntries<string, number, boolean>([], (x, y) => x - y)
  expectTypeOf(index).toEqualTypeOf<Kept.OrderIndex<string, number, boolean>>()
  type Pair = readonly [string, number]
  const pairs = Kept.tableFromEntries<Pair, 'id'>('id', [['a', ['b', 2]]])
  expectTypeOf(pairs).toEqualTypeOf<KeyedTable<Pair, 'id'>>()
  // @ts-expect-error A declared tuple row cannot be reinterpreted as the entire entry.
  Kept.tableFromEntries<Pair, 'id'>('id', [['a', 2]])
})

describe('Keyed typed readers', () => {
  it('types get, has, indexOf, and keys by the declared key field', () => {
    const list = Keyed.make(Items, [
      {
        sku: 'a',
        qty: 1,
        meta: { x: 1 },
        tags: [],
        maybeMeta: null,
        optMeta: Option.none(),
      },
    ])

    expectTypeOf(Keyed.get(list, 'a')).toEqualTypeOf<Option.Option<ItemType>>()
    expectTypeOf(Keyed.has(list, 'a')).toEqualTypeOf<boolean>()
    expectTypeOf(Keyed.indexOf(list, 'a')).toEqualTypeOf<Option.Option<number>>()
    expectTypeOf(Keyed.keys(list)).toEqualTypeOf<ReadonlyArray<string>>()

    // @ts-expect-error string key rejects a number
    Keyed.get(list, 42)
    // @ts-expect-error string key rejects null
    Keyed.get(list, null)
    // @ts-expect-error string key rejects a number in has
    Keyed.has(list, 42)
    // @ts-expect-error string key rejects a number in indexOf
    Keyed.indexOf(list, 42)

    const nums = Keyed.empty(NumericRows)
    expectTypeOf(Keyed.get(nums, 1)).toEqualTypeOf<Option.Option<typeof NumericRow.Type>>()
    expectTypeOf(Keyed.keys(nums)).toEqualTypeOf<ReadonlyArray<number>>()
    // @ts-expect-error number key rejects a string
    Keyed.get(nums, '1')
    // @ts-expect-error number key rejects a string in has
    Keyed.has(nums, '1')
    // @ts-expect-error number key rejects a string in indexOf
    Keyed.indexOf(nums, '1')

    const bools = Keyed.empty(BoolRows)
    expectTypeOf(Keyed.get(bools, true)).toEqualTypeOf<Option.Option<typeof BoolRow.Type>>()
    expectTypeOf(Keyed.keys(bools)).toEqualTypeOf<ReadonlyArray<boolean>>()
    // @ts-expect-error boolean key rejects a string
    Keyed.get(bools, 'true')

    const nullable = Keyed.empty(NullableRows)
    expectTypeOf(Keyed.get(nullable, 'a')).toEqualTypeOf<Option.Option<typeof NullableRow.Type>>()
    expectTypeOf(Keyed.get(nullable, null)).toEqualTypeOf<Option.Option<typeof NullableRow.Type>>()
    expectTypeOf(Keyed.keys(nullable)).toEqualTypeOf<ReadonlyArray<string | null>>()
    // @ts-expect-error nullable string key rejects a number
    Keyed.get(nullable, 42)

    const opt = Keyed.empty(OptionRows)
    expectTypeOf(Keyed.get(opt, Option.some('x'))).toEqualTypeOf<
      Option.Option<typeof OptionRow.Type>
    >()
    expectTypeOf(Keyed.get(opt, Option.none())).toEqualTypeOf<
      Option.Option<typeof OptionRow.Type>
    >()
    expectTypeOf(Keyed.keys(opt)).toEqualTypeOf<ReadonlyArray<Option.Option<string>>>()
    // @ts-expect-error Option<string> key rejects a plain string
    Keyed.get(opt, 'x')
    // @ts-expect-error Option<string> key rejects null
    Keyed.get(opt, null)

    const optKey = Keyed.empty(OptionalKeyRows)
    expectTypeOf(Keyed.get(optKey, 'a')).toEqualTypeOf<Option.Option<typeof OptionalKeyRow.Type>>()
    expectTypeOf(Keyed.get(optKey, undefined)).toEqualTypeOf<
      Option.Option<typeof OptionalKeyRow.Type>
    >()
    expectTypeOf(Keyed.keys(optKey)).toEqualTypeOf<ReadonlyArray<string | undefined>>()
    // @ts-expect-error optional string key rejects a number
    Keyed.get(optKey, 42)

    const lit = Keyed.empty(LiteralRows)
    expectTypeOf(Keyed.get(lit, 'a')).toEqualTypeOf<Option.Option<typeof LiteralRow.Type>>()
    expectTypeOf(Keyed.keys(lit)).toEqualTypeOf<ReadonlyArray<'a' | 'b'>>()
    // @ts-expect-error literal union key rejects an undeclared literal
    Keyed.get(lit, 'c')

    type UnionRow =
      | { readonly _tag: 'A'; readonly id: string; readonly a: number }
      | { readonly _tag: 'B'; readonly id: string; readonly b: string }
    const readUnion = (rows: Keyed.Keyed<UnionRow, 'id'>) => {
      expectTypeOf(Keyed.get(rows, 'a')).toEqualTypeOf<Option.Option<UnionRow>>()
      expectTypeOf(Keyed.keys(rows)).toEqualTypeOf<ReadonlyArray<string>>()
      // @ts-expect-error union row string key rejects a number
      Keyed.get(rows, 42)
    }
    void readUnion
  })

  it('preserves covariance and refuses typed reads on a widened Keyed<unknown>', () => {
    const unknownList: Keyed.Keyed<unknown> = Keyed.empty(Items)
    // @ts-expect-error widened Keyed<unknown> has no typed key field
    Keyed.get(unknownList, 'a')
    // @ts-expect-error widened Keyed<unknown> has no typed key field
    Keyed.has(unknownList, 'a')
    // @ts-expect-error widened Keyed<unknown> has no typed key field
    Keyed.indexOf(unknownList, 'a')
    // @ts-expect-error widened Keyed<unknown> has no typed key field
    Keyed.keys(unknownList)
  })
})

describe('lowered rowOf and keyed', () => {
  it('types rowOf by the table row and key on keyed() and compiled steps', () => {
    const table = keyed('id', [
      { id: 'a', qty: 1 },
      { id: 'b', qty: 2 },
    ])
    expectTypeOf(indexedByField(table, 'qty')).toEqualTypeOf<boolean>()
    // @ts-expect-error the field must belong to the stored row
    indexedByField(table, 'missing')
    expectTypeOf(rowOf(table, 'a')).toEqualTypeOf<{ id: string; qty: number } | null>()
    // A string key not in the initial literal still checks as string.
    const dynamicKey: string = 'missing'
    expectTypeOf(rowOf(table, dynamicKey)).toEqualTypeOf<{ id: string; qty: number } | null>()
    expectTypeOf(rowOf(table, 'other')).toEqualTypeOf<{ id: string; qty: number } | null>()

    // @ts-expect-error string key rejects a number
    rowOf(table, 42)
    // @ts-expect-error string key rejects null
    rowOf(table, null)

    const nullableRows: ReadonlyArray<{ id: string | null; qty: number }> = [{ id: 'a', qty: 1 }]
    const nullable = keyed('id', nullableRows)
    expectTypeOf(rowOf(nullable, null)).toEqualTypeOf<{ id: string | null; qty: number } | null>()
    // @ts-expect-error nullable string key rejects a number
    rowOf(nullable, 42)

    const optionalRows: ReadonlyArray<{ id?: string; qty: number }> = [{ id: 'a', qty: 1 }]
    const optional = keyed('id', optionalRows)
    expectTypeOf(rowOf(optional, undefined)).toEqualTypeOf<{
      id?: string
      qty: number
    } | null>()
    // @ts-expect-error optional string key rejects a number
    rowOf(optional, 42)

    const step = Compile.machine(CartMachine)
    const page = {
      lines: keyed('id', [
        { id: 'a', qty: 1, stock: 3 },
        { id: 'b', qty: 2, stock: 2 },
      ]),
      checkout: { step: { _tag: 'Idle' as const } },
    }
    const out = step(page, { _tag: 'Add', input: { id: 'a' } })
    if (out.ok) {
      expectTypeOf(rowOf(out.state.lines, 'a')).toEqualTypeOf<{
        readonly id: string
        readonly qty: number
        readonly stock: number
      } | null>()
      // @ts-expect-error compiled page table rejects a number for a string key
      rowOf(out.state.lines, 1234)
      expectTypeOf(Keyed.get(Keyed.fromTable(out.state.lines), 'a')).toEqualTypeOf<
        Option.Option<{ readonly id: string; readonly qty: number; readonly stock: number }>
      >()
      // @ts-expect-error Keyed.get after fromTable rejects a number for a string key
      Keyed.get(Keyed.fromTable(out.state.lines), 1234)
    }

    // Keyed extends KeyedTable, so rowOf accepts a Keyed list directly too.
    const held = Keyed.empty(Items)
    expectTypeOf(rowOf(held, 'a')).toEqualTypeOf<ItemType | null>()
    // @ts-expect-error rowOf over Keyed rejects a number for a string key
    rowOf(held, 42)

    // Empty keyed table still widens to KeyedTable, and widened KeyedTable refuses rowOf.
    const empty: KeyedTable = keyed('k', [])
    // @ts-expect-error widened KeyedTable has no typed key field
    rowOf(empty, 'a')

    // Inline literal fields are still kept by contextual typing from Compile.transition.
    const Task = Schema.Struct({ id: Schema.String, status: Schema.Literals(['open', 'done']) })
    const Close = Transition.make({
      state: Schema.Struct({ tasks: Arr.keyed(Task, each => each.id) }),
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.tasks, input.id, () => ({ status: 'done' as const })),
      ],
    })
    const close = Compile.transition(Close)
    close({ tasks: keyed('id', [{ id: 't', status: 'open' }]) }, { id: 't' })
  })

  it('refuses to make a Keyed of a table a page keyed by a selector', () => {
    const cells = keyedStructured({ tuple: ['x', 'y'] }, [{ x: 1, y: 1 }])
    // @ts-expect-error the table holds no declaration of its key
    Keyed.fromTable(cells)
    const stepped = applyObserved({ cells }, [])
    // @ts-expect-error a step of the page keeps what the table is keyed by
    Keyed.fromTable(stepped.cells)
    // A field may have the name a selector prints.
    const named = keyed('{"field":"id"}', [{ '{"field":"id"}': 'a' }])
    expectTypeOf(Keyed.get(Keyed.fromTable(named), 'a')).toEqualTypeOf<
      Option.Option<{ '{"field":"id"}': string }>
    >()
    // A table whose type names no field may be keyed by one, so the call tells.
    const some: KeyedTable<{ x: number; y: number }> = cells
    expectTypeOf(Keyed.fromTable(some).toArray()).toEqualTypeOf<
      ReadonlyArray<{ x: number; y: number }>
    >()
  })

  it('refuses non-scalar and missing key fields in Arr.keyed and lowered keyed', () => {
    // @ts-expect-error struct field is not a scalar key
    Arr.keyed(Item, each => each.meta)
    // @ts-expect-error array field is not a scalar key
    Arr.keyed(Item, each => each.tags)
    // @ts-expect-error nullable struct field is not a scalar key
    Arr.keyed(Item, each => each.maybeMeta)
    // @ts-expect-error optional struct field is not a scalar key
    Arr.keyed(Item, each => each.optMeta)
    // @ts-expect-error missing field
    Arr.keyed(Item, each => each.missing)
    // @ts-expect-error struct with no scalar fields is refused
    Arr.keyed(OnlyMeta, each => each.meta)
    // @ts-expect-error bigint field is not a scalar key
    Arr.keyed(BigIntRow, each => each.id)
    // @ts-expect-error unknown field is not a scalar key
    Arr.keyed(UnknownRow, each => each.id)
    // @ts-expect-error union of scalar and non-scalar selector is refused
    Arr.keyed(Item, each => (Math.random() > 0 ? each.sku : each.meta))

    const mixedRows: ReadonlyArray<{ mixed: string | { x: number } }> = [{ mixed: 'a' }]
    const unknownRows: ReadonlyArray<{ id: unknown }> = [{ id: 'a' }]
    const eitherKey: 'id' | 'meta' = Math.random() > 0 ? 'id' : 'meta'

    // @ts-expect-error lowered keyed refuses a struct key field
    keyed('meta', [{ meta: { x: 1 } }])
    // @ts-expect-error lowered keyed refuses a struct key field beside a scalar field
    keyed('meta', [{ id: 'a', meta: { x: 1 } }])
    // @ts-expect-error lowered keyed refuses an array key field
    keyed('tags', [{ tags: ['a'] }])
    // @ts-expect-error lowered keyed refuses a bigint key field
    keyed('id', [{ id: 1n }])
    // @ts-expect-error lowered keyed refuses an unknown key field
    keyed('id', unknownRows)
    // @ts-expect-error lowered keyed refuses a union containing a non-scalar
    keyed('mixed', mixedRows)
    // @ts-expect-error lowered keyed refuses a missing key field
    keyed('sku', [{ id: 'a' }])
    // @ts-expect-error lowered keyed refuses a union of scalar and non-scalar field names
    keyed(eitherKey, [{ id: 'a', meta: { x: 1 } }])
  })
})
