/**
 * What the copy of a row keeps of a value it is inside, and of a place's Schema: a value that holds
 * itself is refused however deep, one held twice beside itself is not, and each position of a tuple
 * is read by its own declaration after a list's one element guide is kept.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { copying, isStop } from '../src/copyWalk.js'
import { copyUnder } from '../src/stateCopyForms.js'

const copy = (schema: Schema.Top, value: unknown) =>
  copyUnder(schema.ast, value, undefined, copying())

/** A chain `depth` records long, its last holding what `end` gives of the record at `back`. */
const chain = (depth: number, end: (at: ReadonlyArray<object>) => object) => {
  const all: Array<{ next?: object }> = [{}]
  for (let at = 1; at < depth; at++) {
    const next = {}
    all[at - 1]!.next = next
    all.push(next)
  }
  Object.assign(all[depth - 1]!, end(all))
  return all[0]!
}

describe('the copy of a value it is inside', () => {
  it.each([
    [3, 0],
    [40, 2],
    [40, 30],
  ])('refuses one that holds itself, %i deep back to %i', (depth, back) => {
    const out = copy(
      Schema.Unknown,
      chain(depth, all => ({ next: all[back] })),
    )
    expect(isStop(out) && out.kind).toBe('a value that holds itself')
  })

  it.each([2, 40])('takes a part held twice side by side, %i deep', depth => {
    const shared = { a: 1 }
    const out = copy(
      Schema.Unknown,
      chain(depth, () => ({ left: shared, right: shared, more: [shared, shared] })),
    )
    expect(isStop(out)).toBe(false)
  })
})

describe('the guide of a position', () => {
  const Money = Schema.Class<{ readonly amount: number }>('copy-walk/Money')({
    amount: Schema.Int,
  })

  it('reads a trailing declaration at its new position when a tuple shortens', () => {
    const Items = Schema.TupleWithRest(Schema.Tuple([]), [Schema.Struct({ a: Schema.Int }), Money])
    const last = new Money({ amount: 2 })
    expect(copy(Items, [{ a: 1 }, last])).toStrictEqual([{ a: 1 }, last])
    expect(copy(Items, [last])).toStrictEqual([last])
  })

  it('keeps a short union member apart from a full tuple at the same distance from the end', () => {
    const Items = Schema.Union([
      Schema.Array(Schema.Unknown),
      Schema.TupleWithRest(Schema.Tuple([]), [Schema.Int, Money, Schema.Struct({ a: Schema.Int })]),
    ])
    const first = new Money({ amount: 2 })
    expect(copy(Items, [first, { a: 1 }])).toStrictEqual([first, { a: 1 }])
    expect(copy(Items, [first])).toStrictEqual([first])
  })

  it('is its own in a tuple, and the element’s in a list', () => {
    const Row = Schema.Struct({
      pair: Schema.Tuple([Schema.Struct({ a: Schema.Int }), Money]),
      all: Schema.Array(Money),
    })
    const value = {
      pair: [{ a: 1 }, new Money({ amount: 2 })],
      all: [new Money({ amount: 3 }), new Money({ amount: 4 })],
    }
    for (let time = 0; time < 2; time++) {
      const out = copy(Row, value) as typeof value
      expect(out.pair[1]).toBeInstanceOf(Money)
      expect(out.all[1]).toBeInstanceOf(Money)
      expect(out).toEqual(value)
    }
  })
})
