/**
 * Tic-tac-toe on MetaKit: a board of nine cells held as a fixed tuple, whose
 * turn it is, and a phase (Playing, Won, Drawn) with the winner where there
 * is one. Every rule — the state invariants, the empty-cell guard, the win
 * test over the eight winning lines, the draw test, and the turn flip — is
 * written as MetaKit terms, so every reader sees it.
 */
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, For, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

export const Mark = { Empty: 'empty', X: 'X', O: 'O' } as const
export const Player = Schema.Literals([Mark.X, Mark.O])
export const Cell = Schema.Literals([Mark.Empty, Mark.X, Mark.O])

export type PlayerValue = typeof Player.Type
export type CellValue = typeof Cell.Type

/** The cell a move names: 0 to 8, row by row. */
export const CellIndex = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, 8])
export type CellIndexValue = typeof CellIndex.Type

export const BoardSchema = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])
export type Board = typeof BoardSchema.Type

/** The eight lines that win (three rows, three columns, two diagonals), as indexes into the board. */
export const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const satisfies ReadonlyArray<readonly [CellIndexValue, CellIndexValue, CellIndexValue]>

export const emptyBoard: Board = [
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
  Mark.Empty,
]

const Fields = Schema.Struct({
  board: BoardSchema,
  turn: Player,
  winner: Schema.Literals(['none', Mark.X, Mark.O]),
  phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
})

export const { phase, from } = Machine.phases(Fields, state => state.phase)

/**
 * Whether `mover` holds all three cells of any winning line on `board`. The
 * table is named, so `Expr.show` and the diagram print the rule as one
 * iteration over `lines`, not twenty-four comparisons.
 */
const hasWon = <Env>(board: Expr.Expr<Env, Board>, mover: Expr.Expr<Env, PlayerValue>) =>
  For.any(For.table('lines', LINES), ({ each: line }) =>
    For.every(line, ({ each: i }) => Eq.is(Arr.at(board, i), mover)),
  )

/** Whether every cell on `board` is occupied. */
export const isFull = <Env>(board: Expr.Expr<Env, Board>): Expr.Expr<Env, boolean> =>
  Arr.every(board, cell => Bool.not(Eq.is(cell, Mark.Empty)))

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
  Expr.refine($ => Expr.implies(Eq.is($.phase, phase.Drawn.name), isFull($.board)), {
    message: 'a drawn game has an empty cell',
  }),
  Expr.refine(
    $ => {
      const held = (player: PlayerValue) => Arr.count($.board, cell => Eq.is(cell, player))
      return Bool.and(
        Expr.implies(Eq.is($.turn, Mark.X), Eq.is(held(Mark.X), held(Mark.O))),
        Expr.implies(Eq.is($.turn, Mark.O), Eq.is(held(Mark.X), Num.add(held(Mark.O), 1))),
      )
    },
    { message: 'the counts of X and O do not match whose turn it is' },
  ),
)

export const PlayInput = Schema.Struct({
  cell: CellIndex,
})

/** Place the current player's mark on an empty cell, entering Won, Drawn, or Playing. */
export const Play = from(phase.Playing)
  .input(PlayInput)
  .choose(({ state, input }) => {
    const emptyCell = Eq.is(Arr.at(state.board, input.cell), Mark.Empty)
    const after = Arr.with(state.board, input.cell, state.turn)
    const nextTurn = Expr.when(Eq.is(state.turn, Mark.X), { then: Mark.O, else: Mark.X })
    const place = Transition.setAt(state.board, input.cell, state.turn)
    const flipTurn = Transition.set(state.turn, nextTurn)
    return [
      {
        when: Bool.and(emptyCell, hasWon(after, state.turn)),
        to: phase.Won,
        writes: [place, Transition.set(state.winner, state.turn), flipTurn],
      },
      {
        when: Bool.and(emptyCell, isFull(after)),
        to: phase.Drawn,
        writes: [place, flipTurn],
      },
      {
        when: emptyCell,
        to: phase.Playing,
        writes: [place, flipTurn],
      },
    ]
  })

/** A new game from any phase: an empty board and X to move. */
export const Reset = from(phase.Playing, phase.Won, phase.Drawn).to(phase.Playing, ({ state }) => [
  Transition.set(state.board, emptyBoard),
  Transition.set(state.turn, Mark.X),
  Transition.set(state.winner, 'none'),
])

export const TicTacToeMachine = Machine.make({
  state: TicTacToe,
  start: { board: emptyBoard, turn: Mark.X, winner: 'none', phase: phase.Playing.name },
  transitions: { Play, Reset },
})
