/**
 * A record a contract declares and a step emits, of a value the state holds. The step should emit one
 * the declared Schema takes (#985); while it does not, `Prove.implements` says so, or that it cannot tell.
 *
 * The casts: the type of an emit refuses a value read where its Schema holds an `Option`, a key left
 * out or an `undefined`. They go when the step emits what the Schema stores.
 */
import { Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { NullOr, Struct, TaggedStruct, UndefinedOr, optionalKey } = Schema

const Int = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
const nothing = Struct({})
const Loose = Struct({ a: optionalKey(Int), o: Schema.Option(Int) })

// One Schema for both: the prover follows a list handed on whole where its Schema is the very same.
const Items = Schema.Array(Loose)
const Rows = Struct({ rows: Items, n: Int })
const Listed = TaggedStruct('Listed', { rows: Items })
const list = Transition.contract({ state: Rows, input: nothing }).emits(Listed)
const listed = list.implement({
  apply: ({ state }) => [Transition.set(state.n, 1)],
  emits: ({ state }) => [Transition.emit('Listed', { rows: state.rows as never })],
})

const Maybe = Struct({ at: NullOr(Int), n: Int })
const Moved = TaggedStruct('Moved', { at: UndefinedOr(Int) })
const field = Transition.contract({ state: Maybe, input: nothing }).emits(Moved)
const moved = field.implement({
  apply: ({ state }) => [Transition.set(state.n, 1)],
  emits: ({ state }) => [Transition.emit('Moved', { at: state.at as never })],
})

describe('a declared record', () => {
  it('is not proved where the step emits one its Schema refuses, until it emits what the Schema holds', async () => {
    expect((await Effect.runPromise(Prove.implements(list, listed)))._tag).toBe('Unknown')
    expect((await Effect.runPromise(Prove.implements(field, moved)))._tag).toBe('False')
  })

  it.fails('of a list whose records leave a key out or hold an Option is one its Schema takes (#985)', () => {
    const ran = Transition.step(
      listed,
      { rows: [{ o: Option.none() }, { a: 1, o: Option.some(2) }], n: 0 },
      {},
    )
    expect(Result.getOrThrow(ran).emitted.map(Schema.is(Listed))).toStrictEqual([true])
  })

  it.fails('of a null under a field that may be undefined is one its Schema takes (#985)', () => {
    const ran = Transition.step(moved, { at: null, n: 0 }, {})
    expect(Result.getOrThrow(ran).emitted.map(Schema.is(Moved))).toStrictEqual([true])
  })
})
