/**
 * Which alternative of a union a write stores a value as. A tag, or a list beside a record, says it
 * with no more asked. Where nothing in the value says it, the read does: the write stores the form
 * the place reads as the value that was meant, and a value one alternative holds already stays.
 *
 * `pnpm mutate packages/metakit/test/write-holds-choice.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { HoldPlan } from '../src/writeHolds.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const { Int, String: Text } = Schema
const Maybe = Schema.Option(Int)
const Row = Schema.Struct({ id: Int, o: Maybe })
const Rows = Arr.keyed(Row, row => row.id)

/** Whether the plan of a place asks the read which alternative to store. */
const asks = (schema: Schema.Top): boolean =>
  Option.exists(writePlanOf(schema.ast, []), ({ plan }) => {
    const inner = HoldPlan.$is('Absence')(plan) ? plan.inner : Option.some(plan)
    return Option.exists(inner, each => HoldPlan.$is('Union')(each) && each.choice !== undefined)
  })

describe('a place whose alternatives the value tells apart never asks the read', () => {
  it.each<readonly [string, Schema.Top, boolean]>([
    [
      'records told by a tag',
      Schema.Union([
        Schema.TaggedStruct('A', { o: Maybe }),
        Schema.TaggedStruct('B', { o: Sets.of(Int) }),
      ]),
      false,
    ],
    ['a record or none', Schema.NullOr(Schema.Struct({ o: Maybe })), false],
    ['a list beside a record', Schema.Union([Sets.of(Int), Schema.Struct({ o: Maybe })]), false],
    ['a set beside text', Schema.Union([Sets.of(Int), Text]), false],
    ['a set beside a list', Schema.Union([Sets.of(Int), Schema.Array(Int)]), true],
    [
      'records with no tag',
      Schema.Union([Schema.Struct({ a: Maybe }), Schema.Struct({ a: Int })]),
      true,
    ],
    ['a keyed list beside any value', Schema.Union([Rows, Schema.Unknown]), true],
  ])('%s', (_, schema, asked) => {
    expect(asks(schema)).toBe(asked)
  })
})

/** What a write of `value`, given by the caller as an input, leaves at a place of `schema`. */
const written = (schema: Schema.Top, given: Schema.Top, value: unknown): unknown => {
  const step = Transition.make({
    state: Schema.Struct({ at: Schema.NullOr(schema) }),
    input: Schema.Struct({ given }),
    apply: ({ state, input }) => [Transition.set(state.at, input.given)],
  })
  return Result.getOrThrow(Transition.step(step, { at: null }, { given: value })).state.at
}

describe('where nothing in the value says it, the place reads what is stored as what was meant', () => {
  const Kinds = Schema.Union([
    Schema.Struct({ a: Maybe, k: Int }),
    Schema.Struct({ a: Int, k: Text }),
  ])
  const Plain = Schema.Struct({ a: Int, k: Schema.Union([Int, Text]) })

  it('a record is stored as the member that takes its other field', () => {
    expect(written(Kinds, Plain, { a: 1, k: 2 })).toStrictEqual({ a: Option.some(1), k: 2 })
    expect(written(Kinds, Plain, { a: 1, k: 'x' })).toStrictEqual({ a: 1, k: 'x' })
  })

  it('a record is stored as the member that keeps all of it, not as the first that takes a part', () => {
    const given = Schema.Struct({ a: Int, b: Int })
    // The shorter member may already admit the input. Its read then leaves out b.
    for (const a of [Maybe, Int]) {
      const longer = Schema.Union([Schema.Struct({ a }), Schema.Struct({ a: Maybe, b: Maybe })])
      expect(written(longer, given, { a: 1, b: 2 })).toStrictEqual({
        a: Option.some(1),
        b: Option.some(2),
      })
    }
  })

  it('a list is stored as a list and a set as a set where each is an alternative, whichever is declared first', () => {
    for (const both of [
      Schema.Union([Sets.of(Int), Schema.Array(Int)]),
      Schema.Union([Schema.Array(Int), Sets.of(Int)]),
    ]) {
      expect(written(both, Schema.Array(Int), [2, 1])).toStrictEqual([2, 1])
      // In the order a set is read in, a set would read as this list too.
      expect(written(both, Schema.Array(Int), [1, 2])).toStrictEqual([1, 2])
      // A set passed on is stored as it was held: the place takes one.
      expect(written(both, Sets.of(Int), new Set([2, 1]))).toStrictEqual(new Set([2, 1]))
    }
  })

  it('a list is stored by key where the other alternative takes any value', () => {
    const at = written(
      Schema.Union([Schema.Unknown, Rows]),
      Schema.Array(Schema.Struct({ id: Int, o: Schema.NullOr(Int) })),
      [{ id: 1, o: 5 }],
    )
    expect(Keyed.isKeyed(at) && Keyed.toArray(at)).toStrictEqual([{ id: 1, o: Option.some(5) }])
  })
})
