/**
 * A state's secrets are absent from what a journal starts from, whichever
 * member of a union holds them: a member whose literal field is optional, and
 * members that both match one value.
 */
import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const Secret = Schema.Option(Schema.Redacted(Schema.String))
const held = Option.some(Redacted.make('hunter2'))

const OptionalKind = Schema.Struct({
  account: Schema.Union([
    Schema.Struct({ kind: Schema.optionalKey(Schema.Literal('private')), secret: Secret }),
    Schema.Struct({ kind: Schema.Literal('public'), name: Schema.String }),
  ]),
})

const BothMatch = Schema.Struct({
  account: Schema.Union([
    Schema.Struct({
      kind: Schema.optionalKey(Schema.Literal('a')),
      pin: Schema.optionalKey(Secret),
    }),
    Schema.Struct({ kind: Schema.optionalKey(Schema.Literal('b')), secret: Secret }),
  ]),
})

/** The start a journal keeps for `state`. */
const startOf = <S extends Schema.Struct<Schema.Struct.Fields>>(
  schema: S,
  state: NoInfer<S['Type']>,
) => {
  const machine = Machine.make({
    state: schema,
    transitions: {
      Keep: Transition.make({ state: schema, input: Schema.Struct({}), apply: () => [] }),
    },
  })
  const stream = Journal.stream('union')
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* Journal.open(stream, machine, state)
      const store = yield* Journal.JournalStore
      const snapshot = yield* store.read(stream)
      return snapshot.segments[0]?.recorded.start
    }).pipe(Effect.provide(Journal.memoryStore)),
  )
}

describe('a secret in a union is absent from a journal start', () => {
  it('where the member it is in leaves out its optional literal', async () => {
    expect(await startOf(OptionalKind, { account: { secret: held } })).toEqual({
      account: { secret: Option.none() },
    })
  })

  it('where an earlier member matches the value too', async () => {
    expect(await startOf(BothMatch, { account: { secret: held } })).toEqual({
      account: { secret: Option.none() },
    })
  })

  it('and a member whose literal differs keeps its own fields', async () => {
    const state = { account: { kind: 'public' as const, name: 'Ada' } }
    expect(await startOf(OptionalKind, state)).toEqual(state)
  })
})
