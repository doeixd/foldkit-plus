/**
 * Tic-tac-toe on a 2×2 board, small enough to draw every game. The rules are
 * the 3×3 machine's (`../tictactoe`), with four cells and six winning lines:
 * on a 2×2 board any two cells share a row, a column or a diagonal.
 *
 * `gameTree` plays every legal move from the start through `Machine.dispatch`
 * and returns the whole tree of states, so the tree is what the machine allows,
 * not a hand-written copy of the rules.
 */
import { Option, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, For, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

export const Mark = { Empty: 'empty', X: 'X', O: 'O' } as const
export const Player = Schema.Literals([Mark.X, Mark.O])
export const Cell = Schema.Literals([Mark.Empty, Mark.X, Mark.O])

export type PlayerValue = typeof Player.Type
export type CellValue = typeof Cell.Type

/** The cell a move names: 0 to 3, row by row. */
export const CellIndex = Schema.Literals([0, 1, 2, 3])
export type CellIndexValue = typeof CellIndex.Type
export const CELLS: ReadonlyArray<CellIndexValue> = [0, 1, 2, 3]

export const BoardSchema = Schema.Tuple([Cell, Cell, Cell, Cell])
export type Board = typeof BoardSchema.Type

/** Two rows, two columns and two diagonals: every pair of cells. */
export const LINES = [
  [0, 1],
  [2, 3],
  [0, 2],
  [1, 3],
  [0, 3],
  [1, 2],
] as const satisfies ReadonlyArray<readonly [CellIndexValue, CellIndexValue]>

export const emptyBoard: Board = [Mark.Empty, Mark.Empty, Mark.Empty, Mark.Empty]

const Fields = Schema.Struct({
  board: BoardSchema,
  turn: Player,
  winner: Schema.Literals(['none', Mark.X, Mark.O]),
  phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
})

export const { phase, from } = Machine.phases(Fields, state => state.phase)

const hasWon = <Env>(board: Expr.Expr<Env, Board>, mover: Expr.Expr<Env, PlayerValue>) =>
  For.any(For.table('lines', LINES), ({ each: line }) =>
    For.every(line, ({ each: i }) => Eq.is(Arr.at(board, i), mover)),
  )

const isFull = <Env>(board: Expr.Expr<Env, Board>): Expr.Expr<Env, boolean> =>
  Arr.every(board, cell => Bool.not(Eq.is(cell, Mark.Empty)))

export const TicTacToe2x2 = Fields.pipe(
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
export type State = typeof TicTacToe2x2.Type

/** Place the current player's mark on an empty cell, entering Won, Drawn, or Playing. */
export const Play = from(phase.Playing)
  .input(Schema.Struct({ cell: CellIndex }))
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
      { when: Bool.and(emptyCell, isFull(after)), to: phase.Drawn, writes: [place, flipTurn] },
      { when: emptyCell, to: phase.Playing, writes: [place, flipTurn] },
    ]
  })

export const TicTacToe2x2Machine = Machine.make({
  state: TicTacToe2x2,
  start: { board: emptyBoard, turn: Mark.X, winner: 'none', phase: phase.Playing.name },
  transitions: { Play },
})

/** One state of the game, the move that reached it, and every state one legal move away. */
export interface GameNode {
  readonly state: State
  readonly move: Option.Option<CellIndexValue>
  readonly children: ReadonlyArray<GameNode>
}

/**
 * The full game tree from `state`: each cell's `Play` is dispatched, and the
 * ones the machine accepts become children. A cell it refuses (occupied, or a
 * game already over) is no move.
 */
export const gameTree = (
  state: State = Option.getOrThrow(TicTacToe2x2Machine.start),
  move: Option.Option<CellIndexValue> = Option.none(),
): GameNode => ({
  state,
  move,
  children: CELLS.flatMap(cell =>
    Result.match(Machine.dispatch(TicTacToe2x2Machine, state, { _tag: 'Play', input: { cell } }), {
      onSuccess: ({ state: next }) => [gameTree(next, Option.some(cell))],
      onFailure: () => [],
    }),
  ),
})
