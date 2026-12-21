/** The small machines `closure-oracle.test.ts` asks about, beside the account. */
import { Schema } from 'effect'
import { Arr, Eq, Expr, Num, Ord, Transition } from '@doeixd/metakit'

/** A hidden counter a consumer learns only by asking twice. */
export const Phase = Schema.Struct({ phase: Schema.Int })
export const Advance = Transition.make({
  state: Phase,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.phase, 2),
  apply: ({ state }) => [Transition.set(state.phase, Num.add(state.phase, 1))],
})

/** `#543`: the todos travel, the filter is this device's. */
const Todo = Schema.Struct({ id: Schema.Int, done: Schema.Boolean })
const Filter = Schema.Literals(['all', 'done', 'active'])
export const Todos = Schema.Struct({ todos: Schema.Array(Todo), filter: Filter })

/** Clears the rows the state's own filter shows. */
export const ClearShown = Transition.make({
  state: Todos,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.removeWhere(state.todos, todo =>
      Expr.any(
        Eq.is(state.filter, 'all'),
        Expr.all(Eq.is(state.filter, 'done'), Eq.is(todo.done, true)),
        Expr.all(Eq.is(state.filter, 'active'), Eq.is(todo.done, false)),
      ),
    ),
  ],
})

/** The filter in the message: the rows it shows when the step runs. */
export const ClearFiltered = Transition.make({
  state: Todos,
  input: Schema.Struct({ filter: Filter }),
  apply: ({ state, input }) => [
    Transition.removeWhere(state.todos, todo =>
      Expr.any(
        Eq.is(input.filter, 'all'),
        Expr.all(Eq.is(input.filter, 'done'), Eq.is(todo.done, true)),
        Expr.all(Eq.is(input.filter, 'active'), Eq.is(todo.done, false)),
      ),
    ),
  ],
})

/** The ids in the message: the rows shown when it was sent. */
export const ClearIds = Transition.make({
  state: Todos,
  input: Schema.Struct({ ids: Schema.Array(Schema.Int) }),
  apply: ({ state, input }) => [
    Transition.removeWhere(state.todos, todo => Arr.has(input.ids, todo.id)),
  ],
})

/** A hidden field a write can be refused over: its Schema bounds it. */
export const Meter = Schema.Struct({
  level: Schema.Int.check(Schema.isLessThanOrEqualTo(2)),
  locked: Schema.Boolean,
})
export const Fill = Transition.make({
  state: Meter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.level, Num.add(state.level, 1))],
})

export const Mail = Schema.Struct({ owner: Schema.String })
export const Notify = Transition.make({
  state: Mail,
  input: Schema.Struct({}),
  apply: () => [],
  emits: ({ state }) => [Transition.emit('Notified', { to: state.owner })],
})

export const Big = Schema.Struct({ on: Schema.Boolean, big: Schema.Int })
export const Report = Transition.make({
  state: Big,
  input: Schema.Struct({}),
  apply: () => [],
  emits: ({ state }) => [
    Transition.emit('Reported', { next: Num.add(state.big, 1) }, { when: Eq.is(state.on, true) }),
  ],
})

export const Profile = Schema.Struct({
  profile: Schema.Struct({ note: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
})
export const Share = Transition.make({
  state: Profile,
  input: Schema.Struct({}),
  apply: () => [],
  emits: ({ state }) => [Transition.emit('Shared', { profile: state.profile })],
})

export const Owned = Schema.Struct({
  owner: Schema.optionalKey(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
})
export const Rename = Transition.make({
  state: Owned,
  input: Schema.Struct({ name: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.owner.name, input.name)],
})

export const Clock = Schema.Struct({ on: Schema.Boolean })
export const Stamp = Transition.make({
  state: Clock,
  input: Schema.Struct({}),
  supplied: { now: Schema.Int },
  apply: () => [],
  emits: ({ supplied }) => [Transition.emit('Stamped', { at: supplied.now })],
})

/** Reads a flag that never matters. */
export const Flagged = Schema.Struct({ flag: Schema.Boolean })
export const Touch = Transition.make({
  state: Flagged,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.when(state.flag, { then: true, else: true }),
  apply: () => [],
})

/** A count badge over ids: deleted by id, or by a change carrying the row before. */
export const Rows = Schema.Struct({ ids: Schema.Array(Schema.Int) })
export const Delete = Transition.make({
  state: Rows,
  input: Schema.Struct({ id: Schema.Int }),
  apply: ({ state, input }) => [Transition.removeWhere(state.ids, id => Eq.is(id, input.id))],
})
export const Deleted = Transition.make({
  state: Rows,
  input: Schema.Struct({
    id: Schema.Int,
    before: Schema.NullOr(Schema.Struct({ id: Schema.Int })),
  }),
  apply: ({ state, input }) => [Transition.removeWhere(state.ids, id => Eq.is(id, input.id))],
})
