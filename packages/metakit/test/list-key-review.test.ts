/**
 * `Transition.move` keys an element the way `patch` and `remove` do, moves every
 * match as one block, and a key selector or a literal refuses what it cannot hold.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition } from '@doeixd/metakit'
import { excludeOp, includeOp } from '../src/ops/arrOps.js'
import { started } from './support/started.js'

const Row = Schema.Struct({ sku: Schema.Option(Schema.String), n: Schema.Int })
const Model = Schema.Struct({ rows: Schema.Array(Row) })
const Move = Schema.Struct({ sku: Schema.String, to: Schema.Int })

const row = (sku: string | null, n: number) => ({ sku: Option.fromNullOr(sku), n })
const model = (...rows: ReadonlyArray<ReturnType<typeof row>>) => started(Model, { rows })

const moved = Transition.make({
  state: Model,
  input: Move,
  // The key is the plain string: the type reads an Option field as its value.
  apply: ({ state, input }) => [
    Transition.move(state.rows, input.sku, input.to, { key: each => each.sku }),
  ],
})
const patched = Transition.make({
  state: Model,
  input: Move,
  apply: ({ state, input }) => [
    Transition.patch(state.rows, input.sku, () => ({ n: 99 }), { key: each => each.sku }),
  ],
})
const removed = Transition.make({
  state: Model,
  input: Move,
  apply: ({ state, input }) => [
    Transition.remove(state.rows, input.sku, { key: each => each.sku }),
  ],
})

const run = (
  transition: typeof moved | typeof patched | typeof removed,
  state: typeof Model.Type,
  input: typeof Move.Type,
) => Result.getOrThrow(Transition.run(transition, state, input))

describe('move keyed on an Option field', () => {
  const start = model(row('a', 1), row('b', 2))

  it('finds the element patch and remove find', () => {
    const input = { sku: 'b', to: 0 }
    expect(run(patched, start, input).rows.map(each => each.n)).toEqual([1, 99])
    expect(run(removed, start, input).rows.map(each => each.n)).toEqual([1])
    expect(run(moved, start, input).rows.map(each => each.n)).toEqual([2, 1])
  })

  it('leaves the list as it was where no element holds the key, or a none holds it', () => {
    const withNone = model(row(null, 1), row('b', 2))
    expect(run(moved, withNone, { sku: 'z', to: 0 })).toBe(withNone)
    expect(run(moved, withNone, { sku: 'b', to: 0 }).rows.map(each => each.n)).toEqual([2, 1])
  })
})

describe('move moves every match as one block', () => {
  const Plain = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const Plains = Schema.Struct({ rows: Schema.Array(Plain) })
  const plainMove = Transition.make({
    state: Plains,
    input: Schema.Struct({ id: Schema.String, to: Schema.Int }),
    apply: ({ state, input }) => [Transition.move(state.rows, input.id, input.to)],
  })
  const rows = [
    { id: 'a', n: 1 },
    { id: 'x', n: 2 },
    { id: 'b', n: 3 },
    { id: 'x', n: 4 },
    { id: 'c', n: 5 },
  ]
  const order = (to: number) =>
    Result.getOrThrow(Transition.run(plainMove, { rows }, { id: 'x', to })).rows.map(each => each.n)

  it('puts the matches in their order at an index of the list without them', () => {
    expect(order(0)).toEqual([2, 4, 1, 3, 5])
    expect(order(1)).toEqual([1, 2, 4, 3, 5])
    expect(order(3)).toEqual([1, 3, 5, 2, 4])
  })

  it('clamps an index beyond the end to the end of the list without them, and one below to 0', () => {
    expect(order(99)).toEqual([1, 3, 5, 2, 4])
    expect(order(-1)).toEqual([2, 4, 1, 3, 5])
  })
})

describe('Expr.lit', () => {
  it('refuses an instance of a class that extends Array', () => {
    class Bag extends Array<number> {}
    const bag = Bag.from([1, 2])
    expect(() => Expr.lit(bag)).toThrow('[metakit] a literal must be')
    expect(() => Expr.lit({ held: bag })).toThrow('[metakit] a literal must be')
    expect(Expr.evaluate(Expr.lit([1, 2]), {})).toEqual([1, 2])
  })

  it('refuses an undefined inside an array or object, and keeps an absent key', () => {
    // @ts-expect-error the type refuses an undefined member
    expect(() => Expr.lit({ a: undefined })).toThrow('[metakit] a literal must be')
    // @ts-expect-error the type refuses an undefined member
    expect(() => Expr.lit([1, undefined])).toThrow('[metakit] a literal must be')
    expect(Expr.evaluate(Expr.lit({ a: 1 }), {})).toEqual({ a: 1 })
  })
})

describe('a key selector', () => {
  it('refuses a field the element Schema does not declare, naming it', () => {
    const { state, input } = Transition.pathsOf(Model, Move, {})
    const wrong = { key: (each: { readonly nope: unknown }) => each.nope }
    // @ts-expect-error the element has no field "nope"
    expect(() => Transition.remove(state.rows, input.sku, wrong)).toThrow(
      '[metakit] Transition.remove: the element has no field "nope"',
    )
    // @ts-expect-error the element has no field "nope"
    expect(() => Transition.move(state.rows, input.sku, 0, wrong)).toThrow('has no field "nope"')
  })
})

describe('a set refuses a value of another kind', () => {
  it('names the kind the set holds and the kind it was given', () => {
    for (const op of [includeOp, excludeOp]) {
      const refused = op.evaluate([['a'], 1])
      expect(refused).toMatchObject({
        reason: 'ill-typed',
        detail: 'expected a string in a set of strings, got number',
      })
    }
    expect(includeOp.evaluate([[1], 'a'])).toMatchObject({
      detail: 'expected a number in a set of numbers, got string',
    })
  })
})
