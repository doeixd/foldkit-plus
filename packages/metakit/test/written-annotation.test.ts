/** What a program keeps in a Schema's annotation stays the program's to change, whatever a write does with the Schema. */
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'

it.each<readonly [string, (note: object) => Schema.Codec<unknown, unknown>]>([
  ['a scalar', note => Schema.Int.annotate({ note })],
  ['a member of a union', note => Schema.Union([Schema.Int.annotate({ note }), Schema.String])],
  [
    'a field of a record',
    note => Schema.Struct({ a: Schema.Option(Schema.Int.annotate({ note })) }),
  ],
])('the annotation of %s is not frozen by a write', (_name, place) => {
  const note = { seen: 0 }
  const at = place(note)
  const State = Schema.Struct({ at: Schema.Option(at), from: Schema.Option(at) })
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.at, state.from)],
  })
  note.seen += 1
  expect(note).toStrictEqual({ seen: 1 })
})
