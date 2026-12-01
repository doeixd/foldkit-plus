/**
 * The types of `Arr.at`, `Arr.with` and `Transition.setAt` (#727, #728): an
 * index is a number expression, the element is the list's, a value written
 * must be one the list holds, and a list path indexed by an expression is a
 * type error (and throws where it is not typed, `arr-index.test.ts`).
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Expr, Path, Transition } from '@doeixd/metakit'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Struct({
  board: Schema.Array(Cell),
  n: Schema.Int,
  label: Schema.String,
})
const Move = Schema.Struct({ cell: Schema.Literals([0, 1, 2]), player: Schema.Literals(['X', 'O']) })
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
Arr.at($.board, $.label)// @ts-expect-error a value the list does not hold
Arr.with($.board, 0, 'Z')
// @ts-expect-error a list path is not indexed by an expression: use Arr.at
void $.board[$.n]

Transition.make({
  state: Board,
  input: Move,
  apply: ({ state, input }) => [Transition.setAt(state.board, input.cell, input.player)],
})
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
