/** What `Artifact.decodeValue` gives is its Schema's type, with no annotation at the call. */
import { Effect, Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

declare const body: unknown

const State = Schema.Struct({ total: Schema.Int })
const Counter = Machine.make({
  state: State,
  transitions: {
    Set: Transition.make({
      state: State,
      input: Schema.Struct({ to: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.total, input.to)],
    }),
  },
})

const message = Artifact.decodeValue(body, { schema: Machine.messages(Counter) })
expectTypeOf(message).toEqualTypeOf<
  Effect.Effect<
    { readonly _tag: 'Set'; readonly input: { readonly to: number } },
    Artifact.ArtifactDecodeError | Artifact.ArtifactLimitError
  >
>()

// What it gives is what the machine takes.
Effect.map(message, given => Machine.dispatchClient(Counter, { total: 0 }, given))

// A Schema that needs a service to decode asks for it.
declare const Served: Schema.Codec<number, string, Clock>
interface Clock {
  readonly now: number
}
expectTypeOf(Artifact.decodeValue(body, { schema: Served, limits: { maxDepth: 1 } })).toEqualTypeOf<
  Effect.Effect<number, Artifact.ArtifactDecodeError | Artifact.ArtifactLimitError, Clock>
>()

// @ts-expect-error: a value without a Schema is not decoded
Artifact.decodeValue(body, {})
// @ts-expect-error: a limit has the name the other decoders give it
Artifact.decodeValue(body, { schema: State, limits: { maxValues: 1 } })
