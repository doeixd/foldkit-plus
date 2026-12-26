/** A path's own members are typed as its own, and `Path.at` as the field. */
import { Schema } from 'effect'
import { expectTypeOf, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Rec, Transition } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'

const Item = Schema.Struct({ node: Schema.String, n: Schema.Int })
const State = Schema.Struct({
  segments: Schema.Array(Schema.String),
  node: Schema.NullOr(Schema.Literals(['a', 'b'])),
  toString: Schema.Option(Schema.Int),
  item: Item,
})
const $ = Path.forSchema(State)
type State = typeof State.Type

it('gives the field its own type, a nested one and an Option as they are read', () => {
  expectTypeOf(Path.at($, 'segments')).toExtend<Path.Path<State, ReadonlyArray<string>>>()
  expectTypeOf(Path.at($, 'node')).toExtend<Path.Path<State, 'a' | 'b' | null>>()
  expectTypeOf(Path.at($, 'toString')).toExtend<Path.Path<State, number | null>>()
  expectTypeOf(Path.at($, 'item').n).toExtend<Path.Path<State, number>>()
  Arr.has(Path.at($, 'segments'), 'a')
  // @ts-expect-error no such field
  Path.at($, 'nodes')
})

it('takes any name of a path whose value is unknown', () => {
  const name: string = 'toString'
  const { row } = Path.forEnv({ row: Schema.Unknown })
  expectTypeOf(Path.at(row, name)).toExtend<Path.Path<{ readonly row: unknown }, unknown>>()
  // @ts-expect-error the fields of this one are known
  Path.at($, name)
})

it('compiles at each kind of place, for the call a refusal names', () => {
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
  Num.add(Path.at(Path.forSchema(Schema.Struct({ segments: Schema.Int })), 'segments'), 1)
  Num.add(Path.at(row.record, 'segments'), 1)
  Eq.is(Path.at(row.optional, 'segments'), 1)
  Arr.any(row.list, each => Eq.is(Path.at(each, 'segments'), 1))
  Num.add(Path.at(Path.of<{ readonly segments: number }>(), 'segments'), 1)
  const related = Relation.make('related', Schema.Struct({ segments: Schema.Int }))
  Relation.any(row, related, each => Eq.is(Path.at(each, 'segments'), 1))
  // A field of one variant is read where the value is known to be of it, as any field is.
  Expr.matchTagsExhaustive(row.u, { A: a => Num.add(Path.at(a, 'segments'), 1), B: () => 0 })
  Num.add(Path.at(row.u, 'both'), 1)
  // @ts-expect-error a `B` has no such field, so `row.u.segments` would be no field either
  Path.at(row.u, 'segments')
})

it('refuses a path`s own segments for a list', () => {
  // @ts-expect-error the names the path goes through, not the field
  Arr.has($.segments, 'a')
  Arr.has([...$.item.segments], 'a')
})

it('is written through, and picks a key', () => {
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(Path.at(state, 'node'), 'a')],
  })
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    // @ts-expect-error 'c' is no value of the field
    apply: ({ state }) => [Transition.set(Path.at(state, 'node'), 'c')],
  })
  const Items = Arr.keyed(Item, each => Path.at(each, 'node'))
  const $items = Path.forSchema(Schema.Struct({ items: Items }))
  Arr.byKey($items.items, 'a')
  // @ts-expect-error the key is text
  Arr.byKey($items.items, 1)
  Eq.is(
    Rec.get($.item, each => Path.at(each, 'node')),
    'a',
  )
})
