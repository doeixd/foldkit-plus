/** A field a struct names keeps its own type beside an index signature, and a key it does not name may not be there. */
import { Schema } from 'effect'
import { expectTypeOf, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'

const State = Schema.StructWithRest(
  Schema.Struct({
    kind: Schema.Literals(['x', 'y']),
    note: Schema.optionalKey(Schema.String),
    in: Schema.Struct({ q: Schema.Literal('q') }),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)
type State = typeof State.Type

it('a named field has its own type', () => {
  const $ = Path.forSchema(State)
  expectTypeOf($.kind).toExtend<Path.Path<State, 'x' | 'y'>>()
  expectTypeOf($.note).toExtend<Path.Path<State, string | null>>()
  expectTypeOf($.in.q).toExtend<Path.Path<State, 'q'>>()
  // @ts-expect-error the field holds 'x' or 'y'
  expectTypeOf($.kind).toExtend<Path.Path<State, 'x'>>()
})

it('a key no field names may be undefined', () => {
  const $ = Path.forSchema(State)
  expectTypeOf<undefined>().toExtend<typeof $.other>()
  // @ts-expect-error a key of the record may not be there
  void $.other.node
  void $.other?.node
})

it('a write takes the field`s own values', () => {
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.kind, 'y')],
  })
  Transition.make({
    state: State,
    input: Schema.Struct({}),
    // @ts-expect-error 'z' is no value of the field
    apply: ({ state }) => [Transition.set(state.kind, 'z')],
  })
})

it('a struct with no index signature is as it was', () => {
  const $ = Path.forSchema(Schema.Struct({ n: Schema.Int }))
  expectTypeOf($.n).toExtend<Path.Path<{ readonly n: number }, number>>()
  // @ts-expect-error no such field
  void $.other
})
