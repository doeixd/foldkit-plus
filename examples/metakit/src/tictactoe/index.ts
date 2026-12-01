/**
 * Tic-tac-toe on MetaKit (W5): a board of nine cells held as one list, whose
 * turn it is, and a phase (playing, won, drawn) with the winner where there
 * is one. Every rule is written as MetaKit terms, so each reader sees it.
 *
 * What is here: the state and its rules (a Schema whose invariants fold the
 * board), the phases, and `Reset`. What is not here yet, because MetaKit
 * cannot say it, is `Play { player, cell }`. It needs two things, each a
 * GitHub issue, and none is worked around with TypeScript that loops over
 * indexes (that would hide the rule from the prover, SQL and the description):
 *
 * - read the board at the index an expression names: `Arr.at(board, input.cell)`
 *   (the empty-cell guard) and, in the win test, `Arr.at(board, line[0])` for each
 *   triple `line` of the constant list of eight lines (#727);
 * - write the board at that index: `Transition.setAt(state.board, input.cell, mover)`
 *   and the same as a value, `Arr.with(board, input.cell, mover)`, for the board as
 *   the move would leave it, which the win and draw tests read (#728).
 *
 * The Z3 reader also lowers no fold over a list, so the prover leaves every
 * transition `undecided` by name until it does (#729).
 *
 * With those, `Play` is a `choose` from `Playing` into `Won`, `Drawn` or
 * `Playing`: the win test is `Arr.any(lines, line => every cell of line equals
 * the mover)`, the draw test `Arr.every(after, cell => cell != empty)`.
 */
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

export const Mark = { Empty: 'empty', X: 'X', O: 'O' } as const
export const Player = Schema.Literals([Mark.X, Mark.O])
export const Cell = Schema.Literals([Mark.Empty, Mark.X, Mark.O])

/** The cell a move names: 0 to 8, row by row. */
export const CellIndex = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, 8])

/** The eight lines that win (three rows, three columns, two diagonals), as indexes into the board. */
export const lines: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
]

export const emptyBoard = Array.from({ length: 9 }, () => Mark.Empty)

const Fields = Schema.Struct({
  board: Schema.Array(Cell).check(Schema.isMinLength(9), Schema.isMaxLength(9)),
  turn: Player,
  winner: Schema.Literals(['none', Mark.X, Mark.O]),
  phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
})

export const { phase, from } = Machine.phases(Fields, state => state.phase)

/**
 * Three rules, each a fold over the board or a comparison: a game has a
 * winner exactly when it is won; a drawn game has no empty cell; and X moves
 * first, so X holds as many cells as O or one more, and the turn is whoever
 * holds fewer.
 */
export const TicTacToe = Fields.pipe(
  Expr.refine($ => Eq.is(Eq.is($.phase, phase.Won.name), Bool.not(Eq.is($.winner, 'none'))), {
    message: 'a game has a winner exactly when it is won',
  }),
  Expr.refine(
    $ =>
      Expr.implies(
        Eq.is($.phase, phase.Drawn.name),
        Arr.every($.board, cell => Bool.not(Eq.is(cell, Mark.Empty))),
      ),
    { message: 'a drawn game has an empty cell' },
  ),
  Expr.refine(
    $ => {
      const held = (player: typeof Mark.X | typeof Mark.O) =>
        Arr.count($.board, cell => Eq.is(cell, player))
      return Bool.and(
        Expr.implies(Eq.is($.turn, Mark.X), Eq.is(held(Mark.X), held(Mark.O))),
        Expr.implies(Eq.is($.turn, Mark.O), Eq.is(held(Mark.X), Num.add(held(Mark.O), 1))),
      )
    },
    { message: 'the counts of X and O do not match whose turn it is' },
  ),
)

/** A new game from any phase: an empty board and X to move. */
export const Reset = from(phase.Playing, phase.Won, phase.Drawn).to(phase.Playing, ({ state }) => [
  Transition.set(state.board, emptyBoard),
  Transition.set(state.turn, Mark.X),
  Transition.set(state.winner, 'none'),
])

export const TicTacToeMachine = Machine.make({
  state: TicTacToe,
  start: { board: emptyBoard, turn: Mark.X, winner: 'none', phase: phase.Playing.name },
  transitions: { Reset },
})
