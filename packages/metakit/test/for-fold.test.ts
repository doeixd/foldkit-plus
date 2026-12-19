/**
 * `For.tuple`, `For.fold` and `For.table`, and the agreement of `For.every`
 * and `For.any` with `Arr.every` and `Arr.any` where no body can refuse
 * (row 131; `docs/semantics.md`, "Iteration known when the term is built").
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as For from '../src/ops/for.js'
import { cannotRefuse } from '../src/ops/kind.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Str from '../src/ops/str.js'
import * as Path from '../src/path.js'

const Triple = Schema.Struct({
  nums: Schema.Tuple([Schema.Int, Schema.Int, Schema.Int]),
  maybe: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.Int])),
})
const triple = Path.from(Triple)

/** Text joined in order: associative, `''` on both sides, and not commutative. */
const join = Operation.derived({
  id: 'test.join',
  definition: Fn.make({ a: Schema.String, b: Schema.String }, ({ a, b }) =>
    Str.concat(a, b),
  ).returns(Schema.String),
  args: p => [p.a, p.b],
  claims: { associative: true, identity: { value: '', side: 'both' } },
})
const foreign = Operation.implementations('for-fold', join.implementation)

describe('For.tuple', () => {
  it('collects the bodies in the source order', () => {
    const doubled = For.tuple(triple.nums, ({ each }) => Num.mul(each, 2))
    expect(Expr.eval(doubled, { nums: [1, 2, 3], maybe: null })).toEqual([2, 4, 6])
    expect(
      Expr.eval(
        For.tuple(For.range(3, 5), ({ index }) => index),
        {},
      ),
    ).toEqual([0, 1, 2])
    expect(
      Expr.eval(
        For.tuple([] as const, () => 1),
        {},
      ),
    ).toEqual([])
  })

  it('holds a null body as an element, and is null over a null source', () => {
    const halves = For.tuple(For.range(1, 3), ({ each }) =>
      Expr.when(Eq.is(Num.rem(each, 2), 0), { then: each, else: null }),
    )
    expect(Expr.eval(halves, {})).toEqual([null, 2, null])
    const maybe = For.tuple(triple.maybe, ({ each }) => Num.add(each, 1))
    expect(Expr.eval(maybe, { nums: [0, 0, 0], maybe: [4, 5] })).toEqual([5, 6])
    expect(Expr.eval(maybe, { nums: [0, 0, 0], maybe: null })).toBe(null)
  })

  it('refuses where a body refuses', () => {
    const overflow = For.tuple(triple.nums, ({ each }) => Num.mul(each, Number.MAX_SAFE_INTEGER))
    expect(Result.isFailure(Expr.evalResult(overflow, { nums: [0, 2, 0], maybe: null }))).toBe(true)
  })

  it('throws past the positions a term of the greatest depth can collect', () => {
    expect(() => For.tuple(For.range(1, 63), ({ each }) => each)).not.toThrow()
    expect(() => For.tuple(For.range(1, 64), ({ each }) => each)).toThrow(
      /For\.tuple: range\(1\.\.64\) has 64 positions/,
    )
  })

  it('records its origin', () => {
    const doubled = For.tuple(triple.nums, ({ each }) => Num.mul(each, 2))
    const origin = Option.getOrThrow(For.originOf(doubled.node))
    expect(origin.combination).toBe('tuple')
    expect(origin.source).toEqual(For.ForOriginSource.Tuple({ of: triple.nums.node }))
    expect(origin.entries.map(entry => entry.key)).toEqual([0, 1, 2])
  })
})

describe('For.fold', () => {
  it('combines the bodies by the operation in the source order, its identity over none', () => {
    const word = For.fold(
      For.table('letters', ['a', 'b', 'c', 'd', 'e'] as const),
      join,
      ({ each }) => each,
    )
    expect(Expr.eval(word, {}, { foreign })).toBe('abcde')
    expect(
      Expr.eval(
        For.fold([] as const, join, () => 'x'),
        {},
        { foreign },
      ),
    ).toBe('')
    expect(
      Expr.eval(
        For.fold(['z'] as const, join, ({ each }) => each),
        {},
        { foreign },
      ),
    ).toBe('z')
  })

  it('is balanced, as the hand-written conjunction is', () => {
    const word = For.fold(['a', 'b', 'c'] as const, join, ({ each }) => each)
    const handWritten = join(Expr.lit('a'), join(Expr.lit('b'), Expr.lit('c')))
    expect(Node.key(word.node)).toBe(Node.key(handWritten.node))
  })

  it('throws for an operation that does not claim associativity and an identity on both sides', () => {
    const unclaimed = Operation.derived({
      id: 'test.join-unclaimed',
      definition: Fn.make({ a: Schema.String, b: Schema.String }, ({ a, b }) =>
        Str.concat(a, b),
      ).returns(Schema.String),
      args: p => [p.a, p.b],
      claims: { associative: true, identity: { value: '', side: 'left' } },
    })
    // @ts-expect-error an identity on one side cannot answer a fold over no position
    expect(() => For.fold(['a'] as const, unclaimed, ({ each }) => each)).toThrow(
      /For\.fold: "test\.join-unclaimed@1" must claim associative and an identity on both sides/,
    )
  })

  it('records the operation in its origin', () => {
    const word = For.fold(['a', 'b'] as const, join, ({ each }) => each)
    const origin = Option.getOrThrow(For.originOf(word.node))
    expect(origin.combination).toBe('fold')
    expect(Option.map(origin.operation, Node.foreignName)).toEqual(Option.some('test.join@1'))
  })
})

describe('For.table', () => {
  it('iterates its values as the bare table does, with the same key', () => {
    const LINES = [
      [0, 1],
      [1, 2],
    ] as const
    const named = For.any(For.table('lines', LINES), ({ each }) =>
      For.every(each, ({ each: i }) => Eq.is(Arr.at(triple.nums, i), 1)),
    )
    const bare = For.any(LINES, ({ each }) =>
      For.every(each, ({ each: i }) => Eq.is(Arr.at(triple.nums, i), 1)),
    )
    expect(Node.key(named.node)).toBe(Node.key(bare.node))
    expect(Expr.eval(named, { nums: [0, 1, 1], maybe: null })).toBe(true)
    expect(Expr.eval(named, { nums: [1, 0, 1], maybe: null })).toBe(false)
    expect(Option.getOrThrow(For.originOf(named.node)).source).toEqual(
      For.ForOriginSource.Table({ name: Option.some('lines'), of: Node.Lit({ value: LINES }) }),
    )
  })

  it('refuses an empty name', () => {
    expect(() => For.table(' ', [1] as const)).toThrow(/For\.table: the name must not be empty/)
  })
})

describe('an element read cannot refuse where its index is an integer and its list holds no refusable value', () => {
  const Lists = Schema.Struct({
    ints: Schema.Array(Schema.Int),
    numbers: Schema.Array(Schema.Number),
    pair: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.Boolean])),
    at: Schema.Int,
    cell: Schema.Literals([0, 1]),
    ratio: Schema.Number,
    words: Schema.Tuple([Schema.String]),
  })
  const $ = Path.from(Lists)
  // [name, term, whether it cannot refuse]
  const cases: ReadonlyArray<readonly [string, Expr.Expr<never, unknown>, boolean]> = [
    ['a literal index into a tuple', Arr.at($.pair, 1), true],
    ['a literal index past a list', Arr.at($.ints, 40), true],
    ['an index a Schema.Int path holds', Arr.at($.ints, $.at), true],
    ['an index a set of integer literals holds', Arr.at($.ints, $.cell), true],
    ['a literal list', Arr.at(Expr.lit([1, 2]), 0), true],
    ['a fraction', Arr.at($.ints, 0.5), false],
    ['an index any number may be', Arr.at($.ints, $.ratio), false],
    ['an index past ±(2^53−1)', Arr.at($.ints, 2 ** 53), false],
    ['elements that may be NaN', Arr.at($.numbers, 0), false],
    ['elements that may hold a NUL', Arr.at($.words, 0), false],
    ['a literal list holding NaN', Arr.at(Expr.lit([Number.NaN]), 0), false],
    ['an index that may refuse', Arr.at($.ints, Num.mul($.at, $.at)), false],
  ]

  it.each(cases)('%s', (_name, term, expected) => {
    expect(cannotRefuse(term.node)).toBe(expected)
  })
})

/** A seeded generator, so every run draws the same lists. */
const draws = (seed: number) => {
  let state = seed
  return (bound: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state % bound
  }
}

describe('For agrees with the folds where no body can refuse', () => {
  const Limit = Schema.Struct({ limit: Schema.NullOr(Schema.Int) })
  const { limit } = Path.from(Limit)
  const next = draws(131)
  // Tables of 0 to 6 numbers in -3..3, and limits in -2..2.
  const tables = Array.from({ length: 60 }, () =>
    Array.from({ length: next(7) }, () => next(7) - 3),
  )
  const limits = Array.from({ length: 5 }, (_, i) => i - 2)
  const bodies = [
    ['above the limit', (each: Expr.ExprInput<unknown, number>) => Ord.gt(each, limit)],
    ['equal to the limit', (each: Expr.ExprInput<unknown, number>) => Eq.is(each, limit)],
    [
      'zero or at most the limit',
      (each: Expr.ExprInput<unknown, number>) => Bool.or(Eq.is(each, 0), Ord.lte(each, limit)),
    ],
  ] as const

  it.each(bodies)('%s', (_name, test) => {
    for (const table of tables) {
      const pairs = [
        [For.every(table, ({ each }) => test(each)), Arr.every(table, test)],
        [For.any(table, ({ each }) => test(each)), Arr.any(table, test)],
      ] as const
      for (const [unrolled, fold] of pairs) {
        expect(cannotRefuse(unrolled.node)).toBe(true)
        for (const value of limits) {
          expect(Expr.evalResult(unrolled, { limit: value })).toEqual(
            Expr.evalResult(fold, { limit: value }),
          )
        }
      }
    }
  })

  it('parts from Arr.every where a body is null: the fold counts it as failing, the conjunction is null', () => {
    const above = (each: Expr.ExprInput<unknown, number>) => Ord.gt(each, limit)
    const table = [1, 2] as const
    expect(
      Expr.eval(
        For.every(table, ({ each }) => above(each)),
        { limit: null },
      ),
    ).toBe(null)
    expect(Expr.eval(Arr.every(table, above), { limit: null })).toBe(false)
    expect(
      Expr.eval(
        For.any(table, ({ each }) => above(each)),
        { limit: null },
      ),
    ).toBe(null)
    expect(Expr.eval(Arr.any(table, above), { limit: null })).toBe(false)
  })

  it('holds over a tuple path read at each literal index: the board case is inside the fact', () => {
    const Cell = Schema.Literals(['empty', 'X', 'O'])
    const Game = Schema.Struct({
      board: Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell]),
    })
    const { board } = Path.from(Game)
    const occupied = <E>(cell: Expr.ExprInput<E, string>) => Bool.not(Eq.is(cell, 'empty'))
    const pairs = [
      [For.every(board, ({ each }) => occupied(each)), Arr.every(board, occupied)],
      [For.any(board, ({ each }) => occupied(each)), Arr.any(board, occupied)],
    ] as const
    const cells = ['empty', 'X', 'O'] as const
    const draw = draws(35)
    const cell = () => cells[draw(3)]!
    const boards = Array.from({ length: 80 }, (): (typeof Game.Type)['board'] => [
      cell(),
      cell(),
      cell(),
      cell(),
      cell(),
      cell(),
      cell(),
      cell(),
      cell(),
    ])
    for (const [unrolled, fold] of pairs) {
      expect(cannotRefuse(unrolled.node)).toBe(true)
      for (const each of boards) {
        expect(Expr.evalResult(unrolled, { board: each })).toEqual(
          Expr.evalResult(fold, { board: each }),
        )
      }
    }
  })

  it('parts from Arr.every where a body refuses: the fold settles, the conjunction refuses', () => {
    const table = [0, 3] as const
    const overflows = (each: Expr.ExprInput<unknown, number>) =>
      Ord.gt(Num.mul(each, Number.MAX_SAFE_INTEGER), limit)
    const unrolled = For.every(table, ({ each }) => overflows(each))
    expect(cannotRefuse(unrolled.node)).toBe(false)
    expect(Expr.evalResult(Arr.every(table, overflows), { limit: 0 })).toEqual(
      Result.succeed(false),
    )
    expect(Result.isFailure(Expr.evalResult(unrolled, { limit: 0 }))).toBe(true)
  })
})
