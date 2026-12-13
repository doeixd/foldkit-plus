import { Schema } from 'effect'
import { Arr, Eq, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'

const Items = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
const Model = Schema.Struct({ groups: Schema.Array(Items), plain: Schema.Array(Schema.Int) })

Transition.make({
  state: Model,
  input: Schema.Struct({ add: Items }),
  apply: ({ state, input }) => [
    Transition.append(state.groups, input.add),
    Transition.append(state.groups, Keyed.make(Items, [{ id: 1 }])),
    Transition.append(state.groups, [{ id: 1 }]),
    // @ts-expect-error a row is not a list of rows
    Transition.append(state.groups, { id: 1 }),
    // @ts-expect-error rows of the wrong shape
    Transition.append(state.groups, [{ id: 'a' }]),
    Transition.insert(state.groups, input.add),
  ],
})

const Group = Schema.Struct({ name: Schema.String, rows: Items })
const Groups = Schema.Struct({ groups: Schema.Array(Group) })

Transition.make({
  state: Groups,
  input: Schema.Struct({ add: Items }),
  apply: ({ state, input }) => [
    Transition.append(state.groups, { name: 'a', rows: input.add }),
    Transition.append(state.groups, { name: 'a', rows: Keyed.make(Items, [{ id: 1 }]) }),
    Transition.append(state.groups, { name: 'a', rows: [{ id: 1 }] }),
    Transition.patchWhere(
      state.groups,
      each => Eq.is(each.name, 'a'),
      () => ({ rows: input.add }),
    ),
    Transition.patchWhere(
      state.groups,
      each => Eq.is(each.name, 'a'),
      () => ({ rows: Keyed.make(Items, [{ id: 1 }]) }),
    ),
  ],
})

Transition.make({
  state: Model,
  input: Schema.Struct({ add: Items, at: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.setAt(state.groups, input.at, input.add),
    Transition.setAt(state.groups, input.at, Keyed.make(Items, [{ id: 1 }])),
    Transition.setAt(state.groups, input.at, [{ id: 1 }]),
  ],
})
