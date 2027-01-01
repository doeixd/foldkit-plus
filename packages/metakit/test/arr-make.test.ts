/**
 * `Arr.make` (row 120): a list or tuple built from terms, the `arr.append`
 * chain `For.tuple` builds, so one rule written either way is one term.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as For from '../src/ops/for.js'
import * as Num from '../src/ops/num.js'
import * as Path from '../src/path.js'

const Pair = Schema.Tuple([Schema.Int, Schema.Literals(['a', 'b'])])
const State = Schema.Struct({ n: Schema.Int, tag: Schema.Literals(['a', 'b']) })
const state = Path.from(State)

describe('Arr.make', () => {
  it('holds each term at its position, in order', () => {
    const made = Arr.make(Pair, [Num.add(state.n, 1), state.tag])
    expect(Expr.eval(made, { n: 4, tag: 'b' })).toEqual([5, 'b'])
    expect(Expr.eval(Arr.at(made, 1), { n: 4, tag: 'a' })).toBe('a')
  })

  it('is the term For.tuple builds over the same positions', () => {
    const viaMake = Arr.make(Schema.Array(Schema.Int), [state.n, Num.add(state.n, 1), 7])
    const viaFor = For.tuple([0, 1, 2] as const, ({ index }) =>
      index === 0 ? state.n : index === 1 ? Num.add(state.n, 1) : Expr.lit(7),
    )
    expect(Node.key(Path.nodeOf(viaMake))).toBe(Node.key(Path.nodeOf(viaFor)))
  })

  it('builds the empty list from no items', () => {
    expect(Expr.eval(Arr.make(Schema.Array(Schema.Int), []), {})).toEqual([])
  })

  it('takes a tuple with a rest its positions and then any number', () => {
    const Rest = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int])
    expect(Expr.eval(Arr.make(Rest, ['x', 1, 2]), {})).toEqual(['x', 1, 2])
    // @ts-expect-error: the first position has no item
    expect(() => Arr.make(Rest, [])).toThrow(
      /Arr\.make: 0 items given for a tuple of 1 positions and a rest/,
    )
  })

  it('refuses a count the tuple does not have, a Schema of no list, and one that may be null', () => {
    // @ts-expect-error: a pair takes two
    expect(() => Arr.make(Pair, [1])).toThrow(
      /Arr\.make: 1 items given for a tuple of 2 positions$/,
    )
    // @ts-expect-error: a pair takes two
    expect(() => Arr.make(Pair, [1, 'a', 'b'])).toThrow(/3 items given/)
    // @ts-expect-error: the list built is never null
    expect(() => Arr.make(Schema.NullOr(Pair), [1, 'a'])).toThrow(
      /expected the Schema of a list or a tuple/,
    )
  })

  it('refuses a list past the positions a term can collect', () => {
    const ints = Schema.Array(Schema.Int)
    expect(() =>
      Arr.make(
        ints,
        Array.from({ length: 63 }, () => 1),
      ),
    ).not.toThrow()
    expect(() =>
      Arr.make(
        ints,
        Array.from({ length: 64 }, () => 1),
      ),
    ).toThrow(/Arr\.make has 64 positions, past the 63/)
  })

  it('a refused term refuses the list', () => {
    const made = Arr.make(Schema.Array(Schema.Int), [Num.mul(state.n, Number.MAX_SAFE_INTEGER)])
    expect(Result.isFailure(Expr.evalResult(made, { n: 3, tag: 'a' }))).toBe(true)
  })
})
