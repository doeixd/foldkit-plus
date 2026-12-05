import { Schema } from 'effect'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import * as Arr from '../src/ops/arr.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'

const Todo = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
})

const Todos = Arr.keyed(Todo, each => each.id)
const AppModel = Schema.Struct({
  todos: Todos,
})

const TodoMachine = Machine.make({
  state: Todo,
  transitions: {
    Renamed: Transition.make({
      state: Todo,
      input: Schema.Struct({ title: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.title, input.title)],
    }),
  },
})

const Plain = Schema.Struct({ todos: Schema.Array(Todo) })
// @ts-expect-error a list placed by each declares its key with Arr.keyed
Machine.each(Path.from(Plain).todos, TodoMachine)

const Composed = Machine.compose({
  state: AppModel,
  transitions: {},
  children: {
    '': Machine.each(Path.from(AppModel).todos, TodoMachine),
  },
})

const sample: typeof AppModel.Type = { todos: Keyed.empty(Todos) }

Machine.dispatch(Composed, sample, { _tag: 'Renamed', input: { id: 'a', title: 'Next' } })

// @ts-expect-error child Message is missing the required key field `id`
Machine.dispatch(Composed, sample, { _tag: 'Renamed', input: { title: 'Next' } })

// @ts-expect-error key field `id` must be string, not number
Machine.dispatch(Composed, sample, { _tag: 'Renamed', input: { id: 42, title: 'Next' } })
