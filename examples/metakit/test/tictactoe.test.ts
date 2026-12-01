/**
 * Tic-tac-toe on MetaKit, the part MetaKit can say today (see the header of
 * `src/tictactoe/index.ts` for `Play`, which waits on #727 and #728): the
 * state's rules as folds over the board, the phases, `Reset`, and what the
 * prover and the phase graph make of them.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { Mark, TicTacToe, TicTacToeMachine, emptyBoard, phase } from '../src/tictactoe/index.js'

type State = typeof TicTacToe.Type
const start: State = Option.getOrThrow(TicTacToeMachine.start)
const X = Mark.X
const O = Mark.O
const E = Mark.Empty

/** A board that starts with `cells`, the rest empty. */
const boardOf = (...cells: ReadonlyArray<typeof X | typeof O | typeof E>) => [
  ...cells,
  ...Array.from({ length: 9 - cells.length }, () => E),
]

const won: State = {
  board: boardOf(X, O, X, O, X),
  turn: O,
  winner: X,
  phase: phase.Won.name,
}
const full = [X, O, X, X, O, O, O, X, X]
const drawn: State = { board: full, turn: O, winner: 'none', phase: phase.Drawn.name }

describe('tictactoe: the rules of the state', () => {
  const state = (patch: Partial<State>): State => ({ ...start, ...patch })
  // [name, state, whether the rules hold]
  const cases = [
    ['a new game', start, true],
    ['one move made, O to move', state({ board: boardOf(X), turn: O }), true],
    ['two moves made, X to move', state({ board: boardOf(X, O), turn: X }), true],
    ['X to move but X holds one more', state({ board: boardOf(X) }), false],
    ['O to move but the counts are level', state({ turn: O }), false],
    ['O holds more than X', state({ board: boardOf(O), turn: X }), false],
    ['a win names its winner', won, true],
    ['a win with no winner', state({ ...won, winner: 'none' }), false],
    ['a winner of a game under way', state({ winner: X }), false],
    ['a draw has a full board', drawn, true],
    ['a draw with a cell left', state({ phase: phase.Drawn.name }), false],
    ['a board of eight cells is not a board', state({ board: emptyBoard.slice(1) }), false],
  ] as const

  it.each(cases)('%s', (_name, given, holds) => {
    expect(Result.isSuccess(Schema.decodeUnknownResult(TicTacToe)(given))).toBe(holds)
  })
})

describe('tictactoe: Reset', () => {
  it('starts a new game from any phase', () => {
    for (const given of [start, won, drawn]) {
      expect(TicTacToeMachine.update(given, { _tag: 'Reset', input: {} })[0]).toEqual(start)
    }
  })
})

describe('tictactoe: the phase graph', () => {
  it('draws the diagram, and says nothing yet enters Won or Drawn', () => {
    expect(Machine.diagram(TicTacToeMachine)).toBe(
      [
        'stateDiagram-v2',
        '  Playing',
        '  Won',
        '  Drawn',
        '  [*] --> Playing',
        '  Playing --> Playing: Reset',
        '  Won --> Playing: Reset',
        '  Drawn --> Playing: Reset',
      ].join('\n'),
    )
    expect(Machine.reachability(TicTacToeMachine).unreachable).toEqual([phase.Won, phase.Drawn])
  })
})

describe('tictactoe: the prover', () => {
  it('leaves Reset undecided, naming the fold the Z3 reader cannot lower (#729)', async () => {
    const report = await Effect.runPromise(
      Prove.machine(TicTacToeMachine, {
        allowUnknown: [
          [TicTacToeMachine.transitions.Reset, 'Z3 lowers no fold over a list (#729)'],
        ],
      }),
    )
    expect(report.startChecked).toBe(true)
    const [entry, ...rest] = report.entries
    expect(rest).toEqual([])
    expect(entry?.status).toBe('undecided')
    expect(report.format()).toContain('Reset: z3 lowering unsupported: the fold rows.every')
    expect(report.ok).toBe(true)
  })
})
