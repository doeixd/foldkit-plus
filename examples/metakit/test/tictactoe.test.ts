/**
 * Tic-tac-toe on MetaKit: state invariants, full games written as histories (`Play` and `Reset`),
 * phase graph reachability, read/write footprints, `For.every` vs `Arr.every`
 * agreement over the 9-cell tuple board, Z3 proof via `Prove.machine`, and
 * SQL lowering via `Sql.toUpdate`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, For, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Temporal from '@doeixd/metakit/temporal'
import {
  Mark,
  Play,
  TicTacToe,
  TicTacToeMachine,
  emptyBoard,
  isFull,
  phase,
  type Board,
  type CellIndexValue,
  type CellValue,
} from '../src/tictactoe/index.js'

type State = typeof TicTacToe.Type
const start: State = Option.getOrThrow(TicTacToeMachine.start)
const X = Mark.X
const O = Mark.O
const E = Mark.Empty

/** A 9-cell board tuple starting with `cells`, the rest empty. */
const boardOf = (
  c0: CellValue = E,
  c1: CellValue = E,
  c2: CellValue = E,
  c3: CellValue = E,
  c4: CellValue = E,
  c5: CellValue = E,
  c6: CellValue = E,
  c7: CellValue = E,
  c8: CellValue = E,
): Board => [c0, c1, c2, c3, c4, c5, c6, c7, c8]

const won: State = {
  board: boardOf(X, O, X, O, X),
  turn: O,
  winner: X,
  phase: phase.Won.name,
}
const full: Board = [X, O, X, X, O, O, O, X, X]
const drawn: State = { board: full, turn: O, winner: 'none', phase: phase.Drawn.name }

describe('tictactoe: the rules of the state', () => {
  const state = (patch: Partial<State>): State => ({ ...start, ...patch })
  // [name, state, whether the rules hold]
  const cases: ReadonlyArray<readonly [string, unknown, boolean]> = [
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
    ['a board of eight cells is not a board', { ...start, board: emptyBoard.slice(1) }, false],
  ]

  it.each(cases)('%s', (_name, given, holds) => {
    expect(Result.isSuccess(Schema.decodeUnknownResult(TicTacToe)(given))).toBe(holds)
  })
})

describe('tictactoe: Play and Reset', () => {
  const budget = { steps: 100, evaluations: 10_000 }
  const PlayArm = TicTacToeMachine.transitions.Play
  const Reset = TicTacToeMachine.transitions.Reset

  /** A history from `initial` that plays `cells` in turn, each move accepted. */
  const playing = (initial: State, cells: ReadonlyArray<CellIndexValue>) =>
    cells.reduce(
      (history, cell) => history.send(PlayArm, { cell }, History.Expect.admitted()),
      History.author(TicTacToeMachine, initial),
    )

  const holds = async (history: History.Authored<typeof TicTacToeMachine>) => {
    const verification = await Effect.runPromise(
      History.verify(TicTacToeMachine, history, History.runner, { budget }),
    )
    // The whole run is the message: a failure names the entry and what differed.
    expect(verification.run).toMatchObject({ _tag: 'Agreed' })
    expect(History.passed(verification)).toBe(true)
  }

  it('plays a full game where X wins on a row', async () => {
    // X: 0, 1, 2 (top row); O: 3, 4
    await holds(
      playing(start, [0, 3, 1, 4])
        .send(
          PlayArm,
          { cell: 2 },
          History.Expect.admitted(
            $ => Eq.is($.next.phase, phase.Won.name),
            $ => Eq.is($.next.winner, X),
            $ => Eq.is($.next.turn, O),
          ),
        )
        .done(),
    )
  })

  it('plays a full game where O wins on a diagonal', async () => {
    // X: 1, 3, 5; O: 0, 4, 8 (main diagonal)
    await holds(
      playing(start, [1, 0, 3, 4, 5])
        .send(
          PlayArm,
          { cell: 8 },
          History.Expect.admitted(
            $ => Eq.is($.next.phase, phase.Won.name),
            $ => Eq.is($.next.winner, O),
            $ => Eq.is($.next.turn, X),
          ),
        )
        .done(),
    )
  })

  it('plays a full game ending in a draw', async () => {
    // Board:
    // X O X
    // X O O
    // O X X
    await holds(
      playing(start, [0, 1, 2, 4, 3, 5, 7, 6])
        .send(
          PlayArm,
          { cell: 8 },
          History.Expect.admitted(
            $ => Eq.is($.next.phase, phase.Drawn.name),
            $ => Eq.is($.next.winner, 'none'),
          ),
        )
        .done(),
    )
  })

  it('refuses a move on an occupied cell', async () => {
    await holds(
      playing(start, [4]).send(PlayArm, { cell: 4 }, History.Expect.refused('Guard')).done(),
    )
  })

  it('keeps the very Model it was given when a move is refused', () => {
    const afterFirst = Result.getOrThrow(
      Machine.dispatch(TicTacToeMachine, start, { _tag: 'Play', input: { cell: 4 } }),
    ).state
    const [model] = Machine.update(TicTacToeMachine, afterFirst, {
      _tag: 'Play',
      input: { cell: 4 },
    })
    expect(model).toBe(afterFirst)
  })

  it('refuses a move after the game is won or drawn', async () => {
    await holds(
      playing(start, [0, 3, 1, 4, 2])
        .send(PlayArm, { cell: 5 }, History.Expect.refused('Guard'))
        .done(),
    )
    await holds(
      playing(start, [0, 1, 2, 4, 3, 5, 7, 6, 8])
        .send(PlayArm, { cell: 0 }, History.Expect.refused('Guard'))
        .done(),
    )
  })

  it('Reset starts a new game from any phase', async () => {
    for (const given of [start, won, drawn]) {
      await holds(
        History.author(TicTacToeMachine, given)
          .send(
            Reset,
            {},
            History.Expect.admitted(
              $ => Eq.is($.next.phase, phase.Playing.name),
              $ => Eq.is($.next.winner, 'none'),
              $ => Eq.is($.next.turn, X),
            ),
          )
          .done(),
      )
    }
  })

  // The whole 9-cell game is about 5,500 states and too slow to walk in a test (a minute); from a
  // position with X to move on 0, 1 against O on 3, 4, the walk is complete and takes about a second.
  const midgame: State = {
    board: boardOf(X, X, E, O, O),
    turn: X,
    winner: 'none',
    phase: phase.Playing.name,
  }
  const from = { from: [midgame], arms: [PlayArm] }

  it('breaks no rule of the state in any game played on from a position', async () => {
    const walk = await Effect.runPromise(Temporal.explore(TicTacToeMachine, from))
    expect(walk).toMatchObject({
      _tag: 'Unknown',
      stats: { exhausted: true, exhaustiveInputs: true, maxDepthReached: 5 },
    })
  })

  it('wins in one move and draws in five from that position', async () => {
    const reachPhase = (name: State['phase']) =>
      Effect.runPromise(Temporal.reach(TicTacToeMachine, $ => Eq.is($.phase, name), from))
    expect(await reachPhase(phase.Won.name)).toMatchObject({ _tag: 'Reached', depth: 1 })
    expect(await reachPhase(phase.Drawn.name)).toMatchObject({ _tag: 'Reached', depth: 5 })
  })
})

describe('tictactoe: reads and phase graph', () => {
  it('Play footprint and guard reads include state.board and input.cell', () => {
    const allReads = Option.getOrThrow(Graph.readPaths(Transition.footprint(Play).reads)).map(
      Path.format,
    )
    expect(allReads).toContain('state.board')
    expect(allReads).toContain('input.cell')
    expect(allReads).toContain('state.turn')
    expect(allReads).toContain('state.phase')

    const whenReads = Option.getOrThrow(Expr.reads(Play.when)).map(Path.format)
    expect(whenReads).toContain('state.board')
    expect(whenReads).toContain('input.cell')
  })

  it('every phase is reachable in the phase graph', () => {
    expect(Machine.reachability(TicTacToeMachine).unreachable).toEqual([])
    const diagram = Machine.diagram(TicTacToeMachine)
    expect(diagram).toContain('Playing --> Won: Play')
    expect(diagram).toContain('Playing --> Drawn: Play')
    expect(diagram).toContain('Playing --> Playing: Play')
    expect(diagram).toContain('Won --> Playing: Reset')
    expect(diagram).toContain('Drawn --> Playing: Reset')
  })

  it('prints the win rule as one iteration over the lines', () => {
    expect(Machine.diagram(TicTacToeMachine)).toContain(
      'Playing --> Won: Play when ((arr.at(state.board, input.cell) == "empty") && For.any(lines, ({ each }) => For.every(each, ({ each: each2 }) => (arr.at(arr.with(state.board, input.cell, state.turn), each2) == state.turn))))',
    )
  })
})

describe('tictactoe: For.every agrees with Arr.every over the 9-cell board', () => {
  const $ = Path.forSchema(TicTacToe)
  const viaArr = isFull($.board)
  const viaFor = For.every($.board, ({ each }) => Bool.not(Eq.is(each, Mark.Empty)))

  const boards: ReadonlyArray<readonly [string, Board, boolean]> = [
    ['empty board', emptyBoard, false],
    ['partial board', boardOf(X, O, X, O, X), false],
    ['one empty cell at end', boardOf(X, O, X, X, O, O, O, X, E), false],
    ['one empty cell at start', boardOf(E, O, X, X, O, O, O, X, X), false],
    ['full board', full, true],
  ]

  it.each(boards)('%s', (_name, board, expected) => {
    const env: State = { ...start, board }
    const arrRes = Expr.eval(viaArr, env)
    const forRes = Expr.eval(viaFor, env)
    expect(arrRes).toBe(expected)
    expect(forRes).toBe(arrRes)
  })
})

describe('tictactoe: the prover', () => {
  // The solver reads the board after Play's write position by position (row 228), so the three
  // rules are proved over the write; the nine-cell win test takes it past the default 10 seconds.
  it('checks start and proves Play and Reset with Z3', async () => {
    const report = await Effect.runPromise(Prove.machine(TicTacToeMachine, { timeoutMs: 90_000 }))
    expect(report.startChecked).toBe(true)
    expect(report.ok).toBe(true)
    const byTag = new Map(report.entries.map(e => [e.tag, e.status]))
    expect(byTag.get('Reset')).toBe('proved')
    expect(byTag.get('Play')).toBe('proved')
    expect(report.format()).toContain('PROVED (z3) Play')
  }, 180_000)
})

describe('tictactoe: Sql.toUpdate on node:sqlite', () => {
  it('executes Reset UPDATE on SQLite and matches evaluation, and reports Play refusal by name', () => {
    const resetSql = Sql.toUpdate(
      'games',
      TicTacToeMachine.transitions.Reset,
      {},
      {
        dialect: 'sqlite',
      },
    )
    expect(Result.isSuccess(resetSql)).toBe(true)
    const { text, params } = Result.getOrThrow(resetSql)

    const db = new DatabaseSync(':memory:')
    try {
      db.exec(
        'CREATE TABLE "games" (id INTEGER PRIMARY KEY, "board" TEXT NOT NULL, "turn" TEXT NOT NULL, "winner" TEXT NOT NULL, "phase" TEXT NOT NULL)',
      )
      const insert = db.prepare(
        'INSERT INTO "games" (id, "board", "turn", "winner", "phase") VALUES (?, ?, ?, ?, ?)',
      )
      const initialRows = [start, won, drawn] as const
      initialRows.forEach((row, index) => {
        insert.run(index + 1, JSON.stringify(row.board), row.turn, row.winner, row.phase)
      })

      db.prepare(text).run(...(params as Array<string | number | null>))

      const rows = db
        .prepare('SELECT "board", "turn", "winner", "phase" FROM "games" ORDER BY id')
        .all()
      expect(rows.length).toBe(initialRows.length)
      rows.forEach((row, index) => {
        const expected = Machine.update(TicTacToeMachine, initialRows[index]!, {
          _tag: 'Reset',
          input: {},
        })[0]
        expect({
          board: JSON.parse(String(row['board'])),
          turn: row['turn'],
          winner: row['winner'],
          phase: row['phase'],
        }).toEqual(expected)
      })
    } finally {
      db.close()
    }

    const playSql = Sql.toUpdate(
      'games',
      TicTacToeMachine.transitions.Play,
      { cell: 4 },
      {
        dialect: 'sqlite',
      },
    )
    expect(Result.isFailure(playSql)).toBe(true)
    if (Result.isFailure(playSql)) {
      const err = playSql.failure
      expect(err._tag).toBe('LowerUnsupportedError')
      if (err._tag === 'LowerUnsupportedError') {
        expect(err.parts[0].at).toEqual(['the transition "Play"'])
        expect(err.parts[0].detail).toContain('arr.at')
      }
    }
  })
})
