import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Path } from '../src/index.js'
import { build, knownEdge, modelPath, rowPath, type DependencyGraph } from '../src/graph.js'

const model = Path.forSchema(
  Schema.Struct({ todos: Schema.Array(Schema.String), filter: Schema.String }),
)

const graph = build({
  writers: [
    {
      id: 'AddTodo',
      kind: 'transition',
      writes: [knownEdge(modelPath(model.todos))],
    },
    {
      id: 'SetFilter',
      kind: 'transition',
      writes: [knownEdge(modelPath(model.filter))],
    },
  ],
  readers: [
    {
      id: 'TodoList',
      kind: 'projection',
      reads: [knownEdge(modelPath(model.todos))],
    },
    {
      id: 'FilterBar',
      kind: 'projection',
      reads: [knownEdge(modelPath(model.filter))],
    },
  ],
})

expectTypeOf(graph).toEqualTypeOf<
  DependencyGraph<'AddTodo' | 'SetFilter', 'TodoList' | 'FilterBar'>
>()

const affected = graph.affectedBy('AddTodo')
expectTypeOf(affected).toEqualTypeOf<ReadonlyArray<'TodoList' | 'FilterBar'>>()

const readers = graph.readersOf(modelPath(model.todos))
expectTypeOf(readers).toEqualTypeOf<ReadonlyArray<'TodoList' | 'FilterBar'>>()

const writers = graph.writersOf(modelPath(model.todos))
expectTypeOf(writers).toEqualTypeOf<ReadonlyArray<'AddTodo' | 'SetFilter'>>()

graph.explain('AddTodo', 'TodoList')

// @ts-expect-error 'Typo' is not a declared writer id
graph.affectedBy('Typo')

// @ts-expect-error 'NoSuchSurface' is not a declared reader id
graph.explain('AddTodo', 'NoSuchSurface')

// An address is made from a path of a Schema, so a misspelling is not one.
modelPath(model.todos)
// @ts-expect-error a list of segments is not a path
modelPath(['todos'])
// @ts-expect-error a field the Model lacks is not a path
modelPath(model.todo)
rowPath('Note', model.filter)
// @ts-expect-error a list of segments is not a path
rowPath('Note', ['title'])
