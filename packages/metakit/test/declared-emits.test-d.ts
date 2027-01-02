import { Arr, Expr, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { Option, Schema } from 'effect'
import { expectTypeOf } from 'vitest'

const apply = () => []
const key = Schema.optionalKey(Schema.Int)
const option = Schema.Option(Schema.Int)
const state = Schema.Struct({ n: Schema.NullOr(Schema.Int), text: Schema.String })
const input = Schema.Struct({})
const base = Transition.contract({ state, input })
const Maybe = Schema.TaggedStruct('Maybe', { at: key })
const Present = Schema.TaggedStruct('Present', { at: Schema.UndefinedOr(Schema.Int) })
const Count = Schema.TaggedStruct('Count', { at: Schema.OptionFromNullOr(Schema.NumberFromString) })
const events = base.emits(Maybe, Present, Count).ensures(() => true)
const step = events.implement({
  apply,
  emits: ({ state }) => [
    Transition.emit('Maybe', {}),
    Transition.emit('Maybe', { at: state.n }),
    Transition.emit('Present', { at: null }),
    Transition.emit('Count', { at: state.n }),
    Transition.emit('Count', { at: Expr.lit(2) }),
  ],
})
expectTypeOf(step._emit).toEqualTypeOf<
  (() => typeof Maybe.Type | typeof Present.Type | typeof Count.Type) | undefined
>()
events.implement({
  apply,
  // @ts-expect-error A required field still needs an expression when it can store undefined.
  emits: () => [Transition.emit('Present', {})],
})
events.implement({
  apply,
  // @ts-expect-error Omission and a literal undefined are different.
  emits: () => [Transition.emit('Maybe', { at: undefined })],
})
events.implement({
  apply,
  // @ts-expect-error A path without a stored marker must still read the right type.
  emits: ({ state }) => [Transition.emit('Count', { at: state.text })],
})
events.implement({
  apply,
  // @ts-expect-error A field takes the decoded number.
  emits: () => [Transition.emit('Count', { at: '2' })],
})

const Row = Schema.Struct({ a: key, b: option })
const Opaque = Schema.declare(Schema.is(Row))
const batch = Schema.Tuple([Schema.Int, Schema.Array(Row)])
const listed = Schema.TaggedStruct('Listed', {
  rows: Schema.Tuple([Schema.Int, Schema.Array(Schema.Struct({ a: option, b: key }))]),
})
const rows = Transition.contract({
  state: Schema.Struct({ raw: Schema.Struct({ b: Schema.NullOr(Schema.Int) }) }),
  input: Schema.Struct({ batch, opaque: Schema.Tuple([Schema.Int, Schema.Array(Opaque)]) }),
  supplied: { row: Row },
}).emits(listed, Schema.TaggedStruct('Held', { row: Opaque }))
rows.implement({
  apply,
  emits: ({ input, supplied }) => [
    Transition.emit('Listed', { rows: input.batch }),
    Transition.emit('Listed', { rows: [7, [{ a: null }]] }),
    Transition.emit('Held', { row: supplied.row }),
  ],
})
rows.implement({
  apply,
  // @ts-expect-error Only a structural read supplies null for the omitted key.
  emits: ({ input }) => [Transition.emit('Listed', { rows: input.opaque })],
})
rows.implement({
  apply,
  // @ts-expect-error The opaque declaration requires the held Option.
  emits: ({ state }) => [Transition.emit('Held', { row: state.raw })],
})
rows.implement({
  apply,
  // @ts-expect-error An Option is outside the literal domain, including inside a record.
  emits: () => [Transition.emit('Held', { row: { b: Option.none() } })],
})

const indexed = Transition.contract({ state: Schema.Struct({ row: Row }), input }).emits(
  Schema.StructWithRest(Schema.TaggedStruct('Details', {}), [
    Schema.Record(Schema.TemplateLiteral(['row_', Schema.String]), Opaque),
  ]),
)
indexed.implement({
  apply,
  emits: ({ state }) => [Transition.emit('Details', { row_one: state.row })],
})
indexed.implement({
  apply,
  // @ts-expect-error An index signature also keeps its opaque destination.
  emits: () => [Transition.emit('Details', { row_one: { b: null } })],
})

const groups = base.emits(
  Schema.TaggedStruct('Groups', {
    groups: Schema.Record(
      Schema.String,
      Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Opaque]),
    ),
  }),
)
groups.implement({
  apply,
  emits: () => [Transition.emit('Groups', { groups: { a: ['empty'] } })],
})
groups.implement({
  apply,
  // @ts-expect-error A dictionary and variadic tuple preserve the row declaration.
  emits: () => [Transition.emit('Groups', { groups: { a: ['first', { b: null }] } })],
})

const Product = Schema.Struct({ id: Schema.String, sku: Schema.String, n: option })
const byId = Arr.keyed(Product, row => row.id)
const bySku = Arr.keyed(Product, row => row.sku)
const products = Transition.contract({ state: Schema.Struct({ byId, bySku }), input }).emits(
  Schema.TaggedStruct('Sold', { items: byId }),
)
products.implement({
  apply,
  emits: ({ state }) => [Transition.emit('Sold', { items: state.byId })],
})
products.implement({
  apply,
  // @ts-expect-error The row matches but its key does not.
  emits: ({ state }) => [Transition.emit('Sold', { items: state.bySku })],
})
products.implement({
  apply,
  // @ts-expect-error A keyed list is held data, not an expression literal.
  emits: () => [Transition.emit('Sold', { items: Keyed.make(byId, []) })],
})
