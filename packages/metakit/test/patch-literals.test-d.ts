import { Schema } from 'effect'
import * as Eq from '../src/ops/eq.js'
import * as Transition from '../src/transition.js'

const Item = Schema.Struct({
  id: Schema.String,
  k: Schema.Literals(['A', 'B']),
  n: Schema.Number,
})

const Shape = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal('Circle'), r: Schema.Number }),
  Schema.Struct({ _tag: Schema.Literal('Square'), side: Schema.Number }),
])

const Doc = Schema.Struct({
  items: Schema.Array(Item),
  shapes: Schema.Array(Schema.Struct({ id: Schema.String, shape: Shape })),
})

Transition.make({
  state: Doc,
  input: Schema.Struct({ id: Schema.String }),
  apply: ({ state, input }) => [
    Transition.patch(state.items, input.id, () => ({ k: 'B' })),
    Transition.patchWhere(
      state.items,
      each => Eq.is(each.k, 'A'),
      () => ({ k: 'B', n: 1 }),
    ),
    // @ts-expect-error 'C' is outside the literal set
    Transition.patch(state.items, input.id, () => ({ k: 'C' })),
    // @ts-expect-error a number field refuses a string
    Transition.patch(state.items, input.id, () => ({ n: 'x' })),
    Transition.patch(state.shapes, input.id, () => ({ shape: { _tag: 'Circle', r: 1 } })),
    Transition.patch(state.shapes, input.id, () => ({ shape: { _tag: 'Square', side: 1 } })),
    // @ts-expect-error a misspelt tag
    Transition.patch(state.shapes, input.id, () => ({ shape: { _tag: 'Circel', r: 1 } })),
  ],
})

// Writes that take the element itself (not a callback) already keep literals.
Transition.make({
  state: Doc,
  input: Schema.Struct({ id: Schema.String }),
  apply: ({ state, input }) => [
    Transition.append(state.items, { id: input.id, k: 'A', n: 0 }),
    Transition.insert(state.shapes, { id: input.id, shape: { _tag: 'Square', side: 2 } }),
  ],
})
