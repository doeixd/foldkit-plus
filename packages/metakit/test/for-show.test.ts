/**
 * `Expr.show` prints a term `For` built as the iteration it came from (row 131,
 * part (c)), and `rewriteReads` carries that origin to the term it returns.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { showNode } from '../src/exprShow.js'
import * as Expr from '../src/expr.js'
import * as Fn from '../src/fn.js'
import * as Node from '../src/node.js'
import { inSlice } from '../src/nodePaths.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as For from '../src/ops/for.js'
import * as Num from '../src/ops/num.js'
import * as Str from '../src/ops/str.js'
import * as Path from '../src/path.js'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Game = Schema.Struct({
  board: Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell]),
  mover: Schema.Literals(['X', 'O']),
  flag: Schema.Boolean,
})
const state = Path.from(Game)
const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const

const won = For.any(For.table('lines', LINES), ({ each: line }) =>
  For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
)
const wonText =
  'For.any(lines, ({ each }) => For.every(each, ({ each: each2 }) => (board[each2] == mover)))'

const join = Operation.derived({
  id: 'test.join',
  definition: Fn.make({ a: Schema.String, b: Schema.String }, ({ a, b }) =>
    Str.concat(a, b),
  ).returns(Schema.String),
  args: p => [p.a, p.b],
  claims: { associative: true, identity: { value: '', side: 'both' } },
})

describe('Expr.show of a For', () => {
  it.each([
    ['nested over a named table', won, wonText],
    [
      'nested over an unnamed table',
      For.any(LINES, ({ each: line }) =>
        For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
      ),
      'For.any(table(8), ({ each }) => For.every(each, ({ each: each2 }) => (board[each2] == mover)))',
    ],
    [
      'over a tuple',
      For.count(state.board, ({ each }) => Eq.is(each, 'X')),
      'For.count(board, ({ each }) => (each == "X"))',
    ],
    [
      'reading the index',
      For.tuple(For.range(1, 3), ({ index }) => index),
      'For.tuple(range(1..3), ({ index }) => index)',
    ],
    [
      'over the fields of a struct',
      For.sum(
        For.fields(Path.from(Schema.Struct({ x: Schema.Int, y: Schema.Int }))),
        ({ each }) => each,
      ),
      'For.sum(fields($), ({ each }) => each)',
    ],
    [
      'folded by an operation',
      For.fold(['a', 'b', 'c'] as const, join, ({ each }) => each),
      'For.fold(table(3), test.join@1, ({ each }) => each)',
    ],
    [
      'inside a larger term',
      Bool.and(
        state.flag,
        For.every(For.range(0, 2), ({ each }) => Eq.is(Arr.at(state.board, each), 'O')),
      ),
      '(flag && For.every(range(0..2), ({ each }) => (board[each] == "O")))',
    ],
    ['over nothing', For.every([] as const, () => true), 'For.every(table(0), [])'],
    [
      'whose positions differ by no name, as each position',
      For.every(
        For.fields(Path.from(Schema.Struct({ x: Schema.Int, y: Schema.Int }))),
        ({ name, each }) => Eq.is(each, name === 'x' ? 1 : 2),
      ),
      'For.every(fields($), [(x == 1), (y == 2)])',
    ],
  ] as const)('%s', (_name, expr, text) => {
    expect(showNode(Path.nodeOf(expr))).toBe(text)
  })

  it('prints the same conjunction written by hand as its expansion', () => {
    const byHand = Expr.any(
      ...LINES.map(line => Expr.all(...line.map(i => Eq.is(Arr.at(state.board, i), state.mover)))),
    )
    expect(Node.key(Path.nodeOf(byHand))).toBe(Node.key(Path.nodeOf(won)))
    expect(Expr.show(byHand)).not.toContain('For.')
    expect(Expr.show(byHand)).toContain('(board[2] == mover)')
  })

  it('names a second binding at depth two apart from the first', () => {
    const sums = For.sum(For.range(1, 2), ({ each: a }) =>
      For.sum(For.range(1, 2), ({ each: b }) => Num.mul(a, b)),
    )
    expect(Expr.show(sums)).toBe(
      'For.sum(range(1..2), ({ each }) => For.sum(range(1..2), ({ each: each2 }) => (each * each2)))',
    )
  })
})

describe('Expr.show of nested folds', () => {
  it('names each fold element by its depth, so the outer and the inner read print apart', () => {
    const { xs, ys } = Path.from(
      Schema.Struct({ xs: Schema.Array(Schema.Int), ys: Schema.Array(Schema.Int) }),
    )
    expect(Expr.show(Arr.any(xs, x => Arr.any(ys, y => Eq.is(x, y))))).toBe(
      'any(xs where any(ys where (element == element2)))',
    )
    expect(Expr.show(Arr.any(xs, x => Arr.any(ys, () => Eq.is(x, x))))).toBe(
      'any(xs where any(ys where (element == element)))',
    )
    // A sibling fold after a nested one is again one deep.
    expect(
      Expr.show(
        Bool.and(
          Arr.any(xs, x => Arr.any(ys, y => Eq.is(x, y))),
          Arr.any(ys, y => Eq.is(y, 0)),
        ),
      ),
    ).toBe('(any(xs where any(ys where (element == element2))) && any(ys where (element == 0)))')
  })
})

describe('rewriteReads carries the origin', () => {
  it('prints a moved term as the iteration over the moved reads', () => {
    const moved = inSlice(Path.nodeOf(won), ['game'])
    expect(moved).not.toBe(Path.nodeOf(won))
    expect(showNode(moved)).toBe(
      'For.any(lines, ({ each }) => For.every(each, ({ each: each2 }) => (game.board[each2] == game.mover)))',
    )
    expect(Option.isSome(For.originOf(moved))).toBe(true)
  })
})
