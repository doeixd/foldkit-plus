/**
 * What is placed under a path is typed by what the place stores, and a path by
 * what it reads. A place that keeps a list by key, or an Option, is given as the
 * path the Schema makes, with no type written by hand, and a child of another
 * state stays an error on the child.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Path, Rec, Transition } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'

const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Items = Arr.keyed(Item, each => each.id)
const State = Schema.Struct({ items: Items, last: Schema.Option(Schema.Int) })
const $ = Path.from(State)
const start: typeof State.Type = {
  items: Keyed.make(Items, [{ id: 'a', qty: 1 }]),
  last: Option.some(4),
}

const Put = Transition.make({
  state: Items,
  input: Schema.Struct({ rows: Schema.Array(Item) }),
  apply: ({ state, input }) => [Transition.set(state, input.rows)],
})
const rows = [
  { id: 'b', qty: 2 },
  { id: 'c', qty: 3 },
]

describe('a term over a stored type, placed at the path that reads it', () => {
  it('a transition and a machine over a list kept by key', () => {
    const child = Machine.make({ state: Items, transitions: { Put } })
    const placed = [
      Transition.lift($.items, Put),
      Machine.lift($.items, child).transitions.Put,
    ] as const
    for (const step of placed) {
      const { state } = Result.getOrThrow(Transition.step(step, start, { rows }))
      expect([...state.items]).toEqual(rows)
      expect(Keyed.isKeyed(state.items)).toBe(true)
    }
  })

  it('an expression and a path over an Option read as the place does', () => {
    const last = Path.root<Option.Option<number>>()
    const read = [Expr.lift($.last, last), Path.compose($.last, last)]
    expect(read.map(term => Expr.eval(term, start))).toEqual([4, 4])
    expect(read.map(term => Expr.eval(term, { ...start, last: Option.none() }))).toEqual([
      null,
      null,
    ])
  })

  it('a child of another state is an error on the child', () => {
    const Other = Machine.make({
      state: Schema.Struct({ name: Schema.String }),
      transitions: {
        Rename: Transition.make({
          state: Schema.Struct({ name: Schema.String }),
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.name, 'x')],
        }),
      },
    })
    const wrong = () => [
      // @ts-expect-error: the place holds a list of items, the child a name
      Machine.lift($.items, Other),
      // @ts-expect-error: a row is an item, the child a name
      Machine.each($.items, Other),
    ]
    expect(wrong).toBeTypeOf('function')
  })

  it('a stage over other rows is an error on the stage', () => {
    const named = Kept.filter(Schema.Struct({ name: Schema.String }), () => true)
    const same = Kept.map(Item, each => Rec.make(Item, { id: each.id, qty: each.qty }))
    const wrong = () => [
      // @ts-expect-error: the rows are items
      Kept.pipe(Items, named),
      // @ts-expect-error: the stage before yields items
      Kept.pipe(Items, same, named),
    ]
    expect(wrong).toBeTypeOf('function')
  })
})
