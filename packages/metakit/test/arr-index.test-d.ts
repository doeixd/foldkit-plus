/**
 * The types of `Arr.at`, `Arr.with` and `Transition.setAt` (#727, #728): an
 * index is a number expression, the element is the list's, a value written
 * must be one the list holds, and a list path indexed by an expression is a
 * type error (and throws where it is not typed, `arr-index.test.ts`).
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Eq, Expr, Path, Transition } from '@doeixd/metakit'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Struct({
  board: Schema.Array(Cell),
  n: Schema.Int,
  label: Schema.String,
})
const Move = Schema.Struct({
  cell: Schema.Literals([0, 1, 2]),
  player: Schema.Literals(['X', 'O']),
})
const $ = Path.from(Board)

// A computed index reads an element of the list's type, or null.
expectTypeOf(Arr.at($.board, $.n)).toEqualTypeOf<
  Expr.Expr<typeof Board.Type, 'empty' | 'X' | 'O' | null>
>()
expectTypeOf(Arr.at(['a', 'b'], 1)).toEqualTypeOf<Expr.Expr<unknown, string | null>>()
// The list as written is the list's type.
expectTypeOf(Arr.with($.board, 0, 'X')).toEqualTypeOf<
  Expr.Expr<typeof Board.Type, ReadonlyArray<'empty' | 'X' | 'O'>>
>()

// @ts-expect-error an index is a number
Arr.at($.board, $.label) // @ts-expect-error a value the list does not hold
Arr.with($.board, 0, 'Z')
// @ts-expect-error a list path is not indexed by an expression: use Arr.at
void $.board[$.n]

Transition.make({
  state: Board,
  input: Move,
  apply: ({ state, input }) => [Transition.setAt(state.board, input.cell, input.player)],
})

// A tuple (row 120): a literal index reads and writes its position's type.
const Row = Schema.Struct({
  pair: Schema.Tuple([Schema.String, Schema.Int]),
  cells: Schema.Tuple([Cell, Cell, Cell]),
  head: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
  n: Schema.Int,
  at: Schema.Literals([0, 1]),
})
const row = Path.from(Row)
expectTypeOf(Arr.at(row.pair, 0)).toEqualTypeOf<Expr.Expr<typeof Row.Type, string>>()
expectTypeOf(Arr.at(row.pair, 1)).toEqualTypeOf<Expr.Expr<typeof Row.Type, number>>()
// An index whose literals are all positions reads those positions; any other, any, or null.
expectTypeOf(Arr.at(row.pair, row.at)).toEqualTypeOf<Expr.Expr<typeof Row.Type, string | number>>()
expectTypeOf(Arr.at(row.pair, row.n)).toEqualTypeOf<
  Expr.Expr<typeof Row.Type, string | number | null>
>()
expectTypeOf(Arr.at(row.head, 0)).toEqualTypeOf<Expr.Expr<typeof Row.Type, string>>() // @ts-expect-error a tuple of two has no position 2
Arr.at(row.pair, 2)
Arr.with(row.pair, 1, 7)
// @ts-expect-error position 1 holds a number
Arr.with(row.pair, 1, 'x')
// @ts-expect-error a computed index may land on either position: no value fits both
Arr.with(row.pair, row.n, 'x')
Arr.with(row.cells, row.n, 'X')
// Past a tuple's fixed positions a literal index takes its rest's type.
Arr.with(row.head, 3, 1)
// @ts-expect-error the rest holds numbers
Arr.with(row.head, 3, 'x')
// @ts-expect-error a computed index may land on the text at 0 or a number past it
Arr.with(row.head, row.n, 1)
// A path reads a tuple's positions, typed: `cells[0]`.
expectTypeOf(row.pair[0]).toExtend<Expr.Expr<typeof Row.Type, string>>()
// @ts-expect-error no position 2
void row.pair[2]
Transition.make({
  state: Row,
  input: Move,
  apply: ({ state, input }) => [
    Transition.setAt(state.pair, 0, 'name'),
    Transition.setAt(state.cells, input.cell, input.player),
  ],
})
Transition.make({
  state: Row,
  input: Move,
  // @ts-expect-error position 0 holds text
  apply: ({ state }) => [Transition.setAt(state.pair, 0, 1)],
})
Transition.make({
  state: Row,
  input: Move,
  // @ts-expect-error a tuple of two has no position 5
  apply: ({ state }) => [Transition.setAt(state.pair, 5, 'x')],
})

// A fold over a constant list of tuples reads each position typed; a plain array infers its element.
const lines: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
]
expectTypeOf(Arr.any(lines, line => Eq.is(Arr.at($.board, line[0]), 'X'))).toEqualTypeOf<
  Expr.Expr<typeof Board.Type, boolean>
>()
Arr.any(['a', 'b'], each => Eq.is(each, $.label))
Transition.make({
  state: Board,
  input: Move,
  // @ts-expect-error the index of a write is a number
  apply: ({ state, input }) => [Transition.setAt(state.board, input.player, 'X')],
})
Transition.make({
  state: Board,
  input: Move,
  // @ts-expect-error a value the board does not hold
  apply: ({ state }) => [Transition.setAt(state.board, 0, 'Z')],
})
