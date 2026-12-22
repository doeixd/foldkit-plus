/**
 * One plan of forms is made for all keys (`indexRestType`, `writeHoldsShape.ts`). Each goes red once it is chosen by key (#939).
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Journal from '../src/journal.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'

const keyed = <const P extends string, V extends Schema.Top>(prefix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), value)

describe('the form a value is held in, under one of two signatures', () => {
  const State = Schema.Struct({
    n: Schema.Int,
    held: Schema.StructWithRest(Schema.Struct({}), [
      keyed('option_', Schema.Option(Schema.Int)),
      keyed('null_', Schema.NullOr(Schema.Int)),
      keyed('note_', Schema.String),
    ]),
  })

  it.fails('is kept where a step writes the record whole', () => {
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.held, input.held)],
    })
    const given = { n: 0, held: { null_a: null } }
    expect(Transition.step(Put, { n: 0, held: {} }, given)).toMatchObject({ _tag: 'Success' })
  })

  it.fails('is the one a journal replays after a write elsewhere in the state', async () => {
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const Counted = Machine.make({ state: State, transitions: { Count } })
    const s = Journal.stream('forms')
    const { state } = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(s, Counted, { n: 0, held: { option_a: Option.some(1) } })
        yield* Journal.append(s, Counted, { _tag: 'Count', input: {} })
        return yield* Journal.replay(s, { schema: State })
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    expect(Schema.is(State)(state)).toBe(true)
  })
})
