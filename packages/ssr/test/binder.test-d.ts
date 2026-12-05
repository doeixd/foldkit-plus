/**
 * The binder decodes a payload on a page with no runtime, so a transition's
 * `schema` must decode with no services; it never encodes, so encoding may need any.
 */
import { Context, Effect, Schema, SchemaGetter } from 'effect'
import { Transition } from '@doeixd/metakit'
import { test } from 'vitest'
import type { BinderTransition } from '../src/binder.js'

const Model = Schema.Struct({ count: Schema.Number })
type Model = typeof Model.Type

const Bump = Transition.make({
  state: Model,
  input: Schema.Struct({ by: Schema.Number }),
  apply: ({ state, input }) => [Transition.add(state.count, input.by)],
})

class Rates extends Context.Service<Rates, { readonly cents: (text: string) => number }>()(
  'test/Rates',
) {}

const DecodesWithService = Schema.String.pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transformEffect((text: string) =>
      Effect.gen(function* () {
        const rates = yield* Rates
        return rates.cents(text)
      }),
    ),
    encode: SchemaGetter.transform((cents: number) => String(cents)),
  }),
)

const EncodesWithService = Schema.String.pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transform((text: string) => Number(text)),
    encode: SchemaGetter.transformEffect((cents: number) =>
      Effect.gen(function* () {
        yield* Rates
        return String(cents)
      }),
    ),
  }),
)

test('a payload Schema that decodes with a service is refused', () => {
  const refused: BinderTransition<Model, 'Bump'> = {
    tag: 'Bump',
    // @ts-expect-error decoding `by` needs `Rates`, and the binder provides none.
    schema: Schema.Struct({ by: DecodesWithService }),
    transition: Bump,
  }
  void refused
})

test('a payload Schema that only encodes with a service is accepted', () => {
  const accepted: BinderTransition<Model, 'Bump'> = {
    tag: 'Bump',
    schema: Schema.Struct({ by: EncodesWithService }),
    transition: Bump,
  }
  void accepted
})
