/**
 * Type tests for `Arr.make`: each position takes a term or a value of its own
 * type, the count of a tuple is checked, and the environment is every term's.
 */
import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import type { Expr } from '../src/path.js'
import * as Path from '../src/path.js'

const Pair = Schema.Tuple([Schema.Int, Schema.Literals(['a', 'b'])])
const State = Schema.Struct({ n: Schema.Int, tag: Schema.Literals(['a', 'b']) })
const Input = Schema.Struct({ by: Schema.Int })
const state = Path.from(State)
const input = Path.from(Input)

describe('Arr.make', () => {
  it('types a tuple by its Schema and needs every term’s environment', () => {
    const made = Arr.make(Pair, [state.n, 'b'])
    expectTypeOf(made).toEqualTypeOf<Expr<typeof State.Type, readonly [number, 'a' | 'b']>>()
    const both = Arr.make(Schema.Array(Schema.Int), [state.n, input.by, 3])
    expectTypeOf(both).toEqualTypeOf<
      Expr<typeof State.Type & typeof Input.Type, ReadonlyArray<number>>
    >()
    expectTypeOf(Arr.make(Pair, [1, 'a'])).toEqualTypeOf<
      Expr<unknown, readonly [number, 'a' | 'b']>
    >()
  })

  it('refuses a value of another position’s type, and a count the tuple does not have', () => {
    // @ts-expect-error: 'c' is no value of the second position
    Arr.make(Pair, [1, 'c'])
    // @ts-expect-error: the first position takes a number, not the text the path holds
    Arr.make(Pair, [state.tag, 'a'])
    // @ts-expect-error: a pair takes two
    Arr.make(Pair, [1])
    // @ts-expect-error: a pair takes two
    Arr.make(Pair, [1, 'a', 'b'])
    // @ts-expect-error: a struct is no list
    Arr.make(State, [1])
  })
})
