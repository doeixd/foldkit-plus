/**
 * A child machine is placed by what its place reads, and the path alone says what that is. The
 * child is checked against the place, and offers no second answer for it: where it did, `tsc` took
 * the child's stored list for the place and refused the path the Schema makes.
 */
import { Schema } from 'effect'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Items = Arr.keyed(Item, each => each.id)
const Tags = Schema.ReadonlySet(Schema.String)
const Note = Schema.Struct({ text: Schema.String })
const State = Schema.Struct({
  items: Items,
  perhaps: Schema.NullOr(Items),
  absent: Schema.optionalKey(Items),
  tags: Tags,
  note: Note,
  noted: Schema.NullOr(Note),
})
const $ = Path.from(State)

const list = Machine.make({
  state: Items,
  transitions: {
    Put: Transition.make({
      state: Items,
      input: Schema.Struct({ rows: Schema.Array(Item) }),
      apply: ({ state, input }) => [Transition.set(state, input.rows)],
    }),
  },
})
const tags = Machine.make({
  state: Tags,
  transitions: {
    Same: Transition.make({ state: Tags, input: Schema.Struct({}), apply: () => [] }),
  },
})
const note = Machine.make({
  state: Note,
  transitions: {
    Write: Transition.make({
      state: Note,
      input: Schema.Struct({ text: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.text, input.text)],
    }),
  },
})

export const placed = [
  Machine.lift($.items, list),
  Machine.lift($.perhaps, list),
  Machine.lift($.absent, list),
  Machine.lift($.tags, tags),
  Machine.lift($.note, note),
  Machine.lift($.noted, note),
  // A path typed by hand as the list its place stores.
  Machine.lift(
    Path.make<typeof State.Type, typeof Items.Type>(['items'], Path.astOf($.items)),
    list,
  ),
]

/** The place is the path's to say, so the child is what is wrong. */
export const wrong = [
  Machine.lift(
    $.items,
    // @ts-expect-error: the place holds a list of items, the child a note
    note,
  ),
  Machine.lift(
    $.perhaps,
    // @ts-expect-error: the place holds a list of items, the child a note
    note,
  ),
  Machine.lift(
    $.note,
    // @ts-expect-error: the place holds a note, the child a list of items
    list,
  ),
]
