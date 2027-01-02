/**
 * Equivalence of data-first and `pipe(...)` data-last forms for `Arr`
 * (`at`, `with`, `any`, `every`, `count`, `sum`, `min`, `max`, `find`, `keep`,
 * `reduce`, `has`, `isEmpty`, `nonEmpty`; W12 item 25(c), row 115).
 * `pnpm mutate packages/metakit/test/arr-dual.mutations.ts`.
 */
import { Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Ord, Path } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'

const Item = Schema.Struct({
  id: Schema.String,
  done: Schema.Boolean,
  active: Schema.Boolean,
  price: Schema.Int,
})
const Cell = Schema.Literals(['empty', 'X', 'O'])

const Env = Schema.Struct({
  items: Schema.Array(Item),
  maybeItems: Schema.NullOr(Schema.Array(Item)),
  nums: Schema.Array(Schema.Int),
  tags: Schema.Array(Schema.String),
  board: Schema.Tuple([Cell, Cell, Cell]),
  pair: Schema.Tuple([Schema.String, Schema.Int]),
  index: Schema.Int,
})
type Env = typeof Env.Type
const $ = Path.from(Env)

const addOp = Operation.define({
  id: 'dualArr.add',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
  },
})

const foreign = Operation.implementations(
  'arr-dual',
  Operation.implement(addOp, (a, b) => a + b),
)

const populated: Env = {
  items: [
    { id: 'a', done: true, active: false, price: 10 },
    { id: 'b', done: false, active: true, price: 25 },
    { id: 'c', done: true, active: true, price: 15 },
  ],
  maybeItems: [
    { id: 'm1', done: true, active: true, price: 7 },
    { id: 'm2', done: false, active: false, price: 3 },
  ],
  nums: [2, 4, 6],
  tags: ['core', 'vip'],
  board: ['X', 'empty', 'X'],
  pair: ['hello', 42],
  index: 1,
}

const emptyAndNull: Env = {
  items: [],
  maybeItems: null,
  nums: [],
  tags: [],
  board: ['empty', 'empty', 'empty'],
  pair: ['', 0],
  index: 99,
}

const envs: ReadonlyArray<Env> = [populated, emptyAndNull]

const expectSame = <A>(
  first: Expr.Expr<Env, A>,
  last: Expr.Expr<Env, A>,
  options?: { readonly foreign?: Node.ForeignImplementations },
) => {
  expect(Node.key(Path.nodeOf(last))).toBe(Node.key(Path.nodeOf(first)))
  for (const env of envs) {
    expect(Expr.evalResult(last, env, options)).toEqual(Expr.evalResult(first, env, options))
  }
}

describe('Arr data-first and data-last with pipe', () => {
  it('at matches on list, tuple, literal index, computed index, and out-of-range', () => {
    expectSame(Arr.at($.nums, $.index), pipe($.nums, Arr.at($.index)))
    expectSame(Arr.at($.pair, 0), pipe($.pair, Arr.at(0)))
    expectSame(Arr.at($.pair, 1), pipe($.pair, Arr.at(1)))
    expect(Expr.evaluate(pipe($.pair, Arr.at(1)), populated)).toBe(42)
    expect(Expr.evaluate(pipe($.nums, Arr.at($.index)), emptyAndNull)).toBe(null)
  })

  it('with matches on list and tuple, including chained pipe into every', () => {
    expectSame(Arr.with($.board, $.index, 'X'), pipe($.board, Arr.with($.index, 'X')))
    expectSame(Arr.with($.pair, 0, 'next'), pipe($.pair, Arr.with(0, 'next')))
    expect(Expr.evaluate(pipe($.board, Arr.with(1, 'X')), populated)).toEqual(['X', 'X', 'X'])
    const allXFirst = Arr.every(Arr.with($.board, 1, 'X'), c => Eq.is(c, 'X'))
    const allXLast = pipe(
      $.board,
      Arr.with(1, 'X'),
      Arr.every(c => Eq.is(c, 'X')),
    )
    expectSame(allXFirst, allXLast)
    expect(Expr.evaluate(allXLast, populated)).toBe(true)
  })

  it('any and every match on non-nullable and nullable lists', () => {
    expectSame(
      Arr.any($.items, each => Eq.is(each.done, true)),
      pipe(
        $.items,
        Arr.any(each => Eq.is(each.done, true)),
      ),
    )
    expectSame(
      Arr.any($.maybeItems, each => each.done),
      pipe(
        $.maybeItems,
        Arr.any(each => each.done),
      ),
    )
    expectSame(
      Arr.every($.nums, n => Ord.gt(n, 0)),
      pipe(
        $.nums,
        Arr.every(n => Ord.gt(n, 0)),
      ),
    )
    expectSame(
      Arr.every($.maybeItems, each => each.done),
      pipe(
        $.maybeItems,
        Arr.every(each => each.done),
      ),
    )
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.any(each => Eq.is(each.done, true)),
        ),
        populated,
      ),
    ).toBe(true)
    expect(
      Expr.evaluate(
        pipe(
          $.nums,
          Arr.every(n => Ord.gt(n, 0)),
        ),
        populated,
      ),
    ).toBe(true)
    expect(
      Expr.evaluate(
        pipe(
          $.maybeItems,
          Arr.any(each => each.done),
        ),
        emptyAndNull,
      ),
    ).toBe(null)
  })

  it('count matches in both 0-arg length form and filtered form', () => {
    expectSame(Arr.count($.items), pipe($.items, Arr.count()))
    expectSame(Arr.count($.maybeItems), pipe($.maybeItems, Arr.count()))
    expectSame(
      Arr.count($.items, each => each.done),
      pipe(
        $.items,
        Arr.count(each => each.done),
      ),
    )
    expectSame(
      Arr.count($.maybeItems, each => each.done),
      pipe(
        $.maybeItems,
        Arr.count(each => each.done),
      ),
    )
    expect(Expr.evaluate(pipe($.items, Arr.count()), populated)).toBe(3)
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.count(each => each.done),
        ),
        populated,
      ),
    ).toBe(2)
    expect(Expr.evaluate(pipe($.maybeItems, Arr.count()), emptyAndNull)).toBe(null)
  })

  it('sum, min, and max match with and without a filter', () => {
    expectSame(
      Arr.sum($.items, each => each.price),
      pipe(
        $.items,
        Arr.sum(each => each.price),
      ),
    )
    expectSame(
      Arr.sum(
        $.items,
        each => each.price,
        each => each.done,
      ),
      pipe(
        $.items,
        Arr.sum(
          each => each.price,
          each => each.done,
        ),
      ),
    )
    expectSame(
      Arr.sum($.maybeItems, each => each.price),
      pipe(
        $.maybeItems,
        Arr.sum(each => each.price),
      ),
    )
    expectSame(
      Arr.min($.items, each => each.price),
      pipe(
        $.items,
        Arr.min(each => each.price),
      ),
    )
    expectSame(
      Arr.min(
        $.items,
        each => each.price,
        each => each.active,
      ),
      pipe(
        $.items,
        Arr.min(
          each => each.price,
          each => each.active,
        ),
      ),
    )
    expectSame(
      Arr.max($.items, each => each.price),
      pipe(
        $.items,
        Arr.max(each => each.price),
      ),
    )
    expectSame(
      Arr.max(
        $.items,
        each => each.price,
        each => each.done,
      ),
      pipe(
        $.items,
        Arr.max(
          each => each.price,
          each => each.done,
        ),
      ),
    )
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.sum(each => each.price),
        ),
        populated,
      ),
    ).toBe(50)
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.sum(
            each => each.price,
            each => each.done,
          ),
        ),
        populated,
      ),
    ).toBe(25)
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.min(each => each.price),
        ),
        populated,
      ),
    ).toBe(10)
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.max(each => each.price),
        ),
        populated,
      ),
    ).toBe(25)
  })

  it('find matches with test only and with value projection', () => {
    expectSame(
      Arr.find($.items, each => each.active),
      pipe(
        $.items,
        Arr.find(each => each.active),
      ),
    )
    expectSame(
      Arr.find(
        $.items,
        each => each.active,
        each => each.id,
      ),
      pipe(
        $.items,
        Arr.find(
          each => each.active,
          each => each.id,
        ),
      ),
    )
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.find(each => each.active),
        ),
        populated,
      ),
    ).toEqual(populated.items[1])
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.find(
            each => each.active,
            each => each.id,
          ),
        ),
        populated,
      ),
    ).toBe('b')
  })

  it('keep matches and chains cleanly into downstream folds', () => {
    expectSame(
      Arr.keep($.items, each => each.done),
      pipe(
        $.items,
        Arr.keep(each => each.done),
      ),
    )
    expectSame(
      Arr.keep($.maybeItems, each => each.done),
      pipe(
        $.maybeItems,
        Arr.keep(each => each.done),
      ),
    )
    const chained = pipe(
      $.items,
      Arr.keep(each => each.active),
      Arr.sum(each => each.price),
    )
    expect(Expr.evaluate(chained, populated)).toBe(40)
  })

  it('reduce matches with and without a filter', () => {
    expectSame(
      Arr.reduce($.items, addOp, each => each.price),
      pipe(
        $.items,
        Arr.reduce(addOp, each => each.price),
      ),
      { foreign },
    )
    expectSame(
      Arr.reduce(
        $.items,
        addOp,
        each => each.price,
        each => each.done,
      ),
      pipe(
        $.items,
        Arr.reduce(
          addOp,
          each => each.price,
          each => each.done,
        ),
      ),
      { foreign },
    )
    expectSame(
      Arr.reduce($.maybeItems, addOp, each => each.price),
      pipe(
        $.maybeItems,
        Arr.reduce(addOp, each => each.price),
      ),
      { foreign },
    )
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.reduce(addOp, each => each.price),
        ),
        populated,
        { foreign },
      ),
    ).toBe(50)
    expect(
      Expr.evaluate(
        pipe(
          $.items,
          Arr.reduce(
            addOp,
            each => each.price,
            each => each.done,
          ),
        ),
        populated,
        { foreign },
      ),
    ).toBe(25)
  })

  it('isEmpty, nonEmpty, and has work with pipe', () => {
    expectSame(Arr.isEmpty($.items), pipe($.items, Arr.isEmpty))
    expectSame(Arr.nonEmpty($.items), pipe($.items, Arr.nonEmpty))
    expectSame(Arr.has($.tags, 'vip'), pipe($.tags, Arr.has('vip')))
    expect(Expr.evaluate(pipe($.tags, Arr.has('vip')), populated)).toBe(true)
    expect(Expr.evaluate(pipe($.items, Arr.isEmpty), emptyAndNull)).toBe(true)
  })

  it('data-first handles plain array and null literals via isDataFirst', () => {
    expect(Expr.evaluate(Arr.count([1, 2, 3]), {})).toBe(3)
    expect(
      Expr.evaluate(
        Arr.count([1, 2, 3], n => Ord.gt(n, 1)),
        {},
      ),
    ).toBe(2)
    expect(Expr.evaluate(Arr.count(null), {})).toBe(null)
    expect(
      Expr.evaluate(
        Arr.sum([1, 2, 3], n => n),
        {},
      ),
    ).toBe(6)
    expect(
      Expr.evaluate(
        Arr.find([1, 2, 3], n => Ord.gt(n, 1)),
        {},
      ),
    ).toBe(2)
    expect(
      Expr.evaluate(
        Arr.reduce([1, 2, 3], addOp, n => n),
        {},
        { foreign },
      ),
    ).toBe(6)
  })
})
