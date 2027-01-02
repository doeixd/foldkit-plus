/** The six former members are fields. Effect’s protocol methods keep their keys. */
import { Equal, Hash, Schema } from 'effect'
import { expectTypeOf, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Rec, Transition } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'

const Item = Schema.Struct({ node: Schema.String, n: Schema.Int })
const fields = {
  segments: Schema.Array(Schema.String),
  node: Schema.NullOr(Schema.Literals(['a', 'b'])),
  toString: Schema.Option(Schema.Int),
  ast: Schema.Boolean,
  pipe: Schema.Number,
  toJSON: Schema.String,
  item: Item,
}
const State = Schema.Struct(fields)
const $ = Path.forSchema(State)
type State = typeof State.Type

it('gives the field its own type, a nested one and an Option as they are read', () => {
  expectTypeOf($.segments).toExtend<Path.Path<State, ReadonlyArray<string>>>()
  expectTypeOf($.node).toExtend<Path.Path<State, 'a' | 'b' | null>>()
  expectTypeOf($.toString).toExtend<Path.Path<State, number | null>>()
  expectTypeOf($.ast).toExtend<Path.Path<State, boolean>>()
  expectTypeOf($.pipe).toExtend<Path.Path<State, number>>()
  expectTypeOf($.toJSON).toExtend<Path.Path<State, string>>()
  expectTypeOf(Path.at($, 'item').n).toExtend<Path.Path<State, number>>()
  Arr.has($.segments, 'a')
  // @ts-expect-error no such field
  Path.at($, 'nodes')
})

it('keeps all six fields at a variant', () => {
  const Both = Schema.Union([Schema.TaggedStruct('A', fields), Schema.TaggedStruct('B', fields)])
  const row = Path.forSchema(Both)
  type Env = typeof Both.Type
  expectTypeOf(row.segments).toExtend<Path.Path<Env, ReadonlyArray<string>>>()
  expectTypeOf(row.node).toExtend<Path.Path<Env, 'a' | 'b' | null>>()
  expectTypeOf(row.toString).toExtend<Path.Path<Env, number | null>>()
  expectTypeOf(row.ast).toExtend<Path.Path<Env, boolean>>()
  expectTypeOf(row.pipe).toExtend<Path.Path<Env, number>>()
  expectTypeOf(row.toJSON).toExtend<Path.Path<Env, string>>()
})

it('exposes the Effect methods directly and fields of those names through Path.at', () => {
  const Row = Schema.Struct({ [Equal.symbol]: Schema.String, [Hash.symbol]: Schema.Int })
  const row = Path.forSchema(Row)
  expectTypeOf(row[Equal.symbol](row)).toEqualTypeOf<boolean>()
  expectTypeOf(row[Hash.symbol]()).toEqualTypeOf<number>()
  expectTypeOf(Path.at(row, Equal.symbol)).toExtend<Path.Path<typeof Row.Type, string>>()
  expectTypeOf(Path.at(row, Hash.symbol)).toExtend<Path.Path<typeof Row.Type, number>>()
  // @ts-expect-error direct access is the Effect protocol, not a path
  Path.segmentsOf(row[Equal.symbol])
  // @ts-expect-error direct access is the Effect protocol, not a path
  Path.segmentsOf(row[Hash.symbol])
})

it('takes any name of a path whose value is unknown', () => {
  const name: string = 'toString'
  const { row } = Path.forEnv({ row: Schema.Unknown })
  expectTypeOf(Path.at(row, name)).toExtend<Path.Path<{ readonly row: unknown }, unknown>>()
  // @ts-expect-error the fields of this one are known
  Path.at($, name)
})

it('accepts direct reads and dynamic names at each kind of place', () => {
  const Row = Schema.Struct({
    u: Schema.Union([
      Schema.TaggedStruct('A', { segments: Schema.Int, both: Schema.Int }),
      Schema.TaggedStruct('B', { both: Schema.Int }),
    ]),
    record: Schema.Record(Schema.String, Schema.Int),
    optional: Schema.Struct({ segments: Schema.optionalKey(Schema.Int) }),
    list: Schema.Array(Schema.Struct({ segments: Schema.Int })),
    id: Schema.Int,
  })
  const { row } = Path.forEnv({ row: Row })
  Num.add(Path.forSchema(Schema.Struct({ segments: Schema.Int })).segments, 1)
  Num.add(Path.at(row.record, 'segments'), 1)
  Eq.is(row.optional.segments, 1)
  Arr.any(row.list, each => Eq.is(each.segments, 1))
  Num.add(Path.of<{ readonly segments: number }>().segments, 1)
  const related = Relation.make('related', Schema.Struct({ segments: Schema.Int }))
  Relation.any(row, related, each => Eq.is(each.segments, 1))
  // A field of one variant is read where the value is known to be of it, as any field is.
  Expr.matchTagsExhaustive(row.u, { A: a => Num.add(a.segments, 1), B: () => 0 })
  Num.add(Path.at(row.u, 'both'), 1)
  // @ts-expect-error a `B` has no such field, so `row.u.segments` would be no field either
  Path.at(row.u, 'segments')
})

it('does not expose metadata under a missing field name', () => {
  // @ts-expect-error the item has no segments field
  Arr.has($.item.segments, 'a')
  Arr.has(Path.segmentsOf($.item), 'a')
})

it('is written through, and picks a key', () => {
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.node, 'a')],
  })
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    // @ts-expect-error 'c' is no value of the field
    apply: ({ state }) => [Transition.set(state.node, 'c')],
  })
  const Items = Arr.keyed(Item, each => each.node)
  const $items = Path.forSchema(Schema.Struct({ items: Items }))
  Arr.byKey($items.items, 'a')
  // @ts-expect-error the key is text
  Arr.byKey($items.items, 1)
  Eq.is(
    Rec.get($.item, each => each.node),
    'a',
  )
})
