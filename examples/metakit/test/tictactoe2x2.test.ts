import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, For, Transition } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import { matchers } from '@doeixd/metakit/vitest'
import {
  CellIndex,
  emptyBoard,
  from,
  gameTree,
  Mark,
  phase,
  TicTacToe2x2,
  TicTacToe2x2Machine,
  type GameNode,
} from '../src/tictactoe2x2/index.js'

expect.extend(matchers)

const nodes = (node: GameNode): ReadonlyArray<GameNode> => [node, ...node.children.flatMap(nodes)]
const tree = gameTree()
const all = nodes(tree)
const leaves = all.filter(node => node.children.length === 0)

const Play = TicTacToe2x2Machine.transitions.Play
const start = Option.getOrThrow(TicTacToe2x2Machine.start)

/** A walk that visited every state with every input: its `Unknown` says no break exists. */
const complete = (result: Temporal.ExploreResult<typeof TicTacToe2x2Machine>) =>
  result._tag === 'Unknown' && result.stats.exhausted && result.stats.exhaustiveInputs

describe('tictactoe 2×2: the whole game tree', () => {
  it('has 4 first moves, 12 replies and 24 finished games: 41 states', () => {
    expect(tree.children).toHaveLength(4)
    expect(tree.children.flatMap(node => node.children)).toHaveLength(12)
    expect(leaves).toHaveLength(24)
    expect(all).toHaveLength(41)
  })

  it('has Drawn reachable in the phase graph, though no game reaches it', () => {
    expect(Machine.reachability(TicTacToe2x2Machine).unreachable).toEqual([])
    expect(Machine.diagram(TicTacToe2x2Machine)).toContain('Playing --> Drawn: Play')
  })

  it('agrees with Temporal.explore, whose complete walk never takes the edge into Drawn', async () => {
    const { stats } = await Effect.runPromise(Temporal.explore(TicTacToe2x2Machine))
    const distinct = new Set(all.map(node => node.state.board.join(','))).size
    expect(stats.statesVisited).toBe(distinct)
    expect(stats.exhausted && stats.exhaustiveInputs).toBe(true)
    const coverage = Option.getOrThrow(stats.phaseCoverage)
    const edge = (e: {
      readonly phase: { readonly name: string }
      readonly to: { readonly name: string }
    }) => `${e.phase.name} -> ${e.to.name}`
    expect(coverage.uncovered.map(edge)).toEqual(['Playing -> Drawn'])
    expect(coverage.covered.map(e => [edge(e), e.count])).toEqual(
      expect.arrayContaining([
        ['Playing -> Won', leaves.length],
        ['Playing -> Playing', all.length - 1 - leaves.length],
      ]),
    )
    // Every dead end is a won game: the walk lists them, and cannot yet say they are finished (row 286 C).
    expect(stats.deadEnds.map(end => end.state.phase)).toEqual(
      Array.from({ length: stats.deadEnds.length }, () => phase.Won.name),
    )
  })
})

describe('tictactoe 2×2: claims over every reachable state', () => {
  it('ends every game on the third move with X winning, since any two cells share a line', async () => {
    const result = await Effect.runPromise(
      Temporal.explore(TicTacToe2x2Machine, {
        invariants: [
          $ => Bool.not(Eq.is($.phase, phase.Drawn.name)),
          $ => Bool.not(Eq.is($.winner, Mark.O)),
          $ =>
            Expr.implies(
              Eq.is($.phase, phase.Won.name),
              Eq.is(
                Arr.count($.board, cell => Bool.not(Eq.is(cell, Mark.Empty))),
                3,
              ),
            ),
        ],
      }),
    )
    expect(result).toMatchObject({ _tag: 'Unknown', stats: { maxDepthReached: 3 } })
    expect(complete(result)).toBe(true)
  })

  it('reaches a win in three moves and no sooner', async () => {
    const result = await Effect.runPromise(
      Temporal.reach(TicTacToe2x2Machine, $ => Eq.is($.phase, phase.Won.name)),
    )
    expect(result).toReach(TicTacToe2x2Machine)
    expect(result).toMatchObject({ depth: 3 })
  })

  it('never reaches a state that breaks a rule of the state', async () => {
    // `explore` checks the state's own rules after every step, with no invariant given.
    const result = await Effect.runPromise(Temporal.explore(TicTacToe2x2Machine))
    expect(result).toMatchObject({ _tag: 'Unknown' })
    expect(complete(result)).toBe(true)
  })
})

describe('tictactoe 2×2: a wrong win rule is caught', () => {
  // The same game, its win rule cut to the two rows: the columns and diagonals are forgotten.
  const ROWS = [
    [0, 1],
    [2, 3],
  ] as const
  const RowsPlay = from(phase.Playing)
    .input(Schema.Struct({ cell: CellIndex }))
    .choose(({ state, input }) => {
      const emptyCell = Eq.is(Arr.at(state.board, input.cell), Mark.Empty)
      const after = Arr.with(state.board, input.cell, state.turn)
      const won = For.any(For.table('rows', ROWS), ({ each: line }) =>
        For.every(line, ({ each: i }) => Eq.is(Arr.at(after, i), state.turn)),
      )
      const full = Arr.every(after, cell => Bool.not(Eq.is(cell, Mark.Empty)))
      const place = Transition.setAt(state.board, input.cell, state.turn)
      const flip = Transition.set(
        state.turn,
        Expr.when(Eq.is(state.turn, Mark.X), { then: Mark.O, else: Mark.X }),
      )
      return [
        {
          when: Bool.and(emptyCell, won),
          to: phase.Won,
          writes: [place, Transition.set(state.winner, state.turn), flip],
        },
        { when: Bool.and(emptyCell, full), to: phase.Drawn, writes: [place, flip] },
        { when: emptyCell, to: phase.Playing, writes: [place, flip] },
      ]
    })
  const RowsOnly = Machine.make({
    state: TicTacToe2x2,
    start: { board: emptyBoard, turn: Mark.X, winner: 'none', phase: phase.Playing.name },
    transitions: { Play: RowsPlay },
  })

  it('finds the shortest drawn game and prints it', async () => {
    const result = await Effect.runPromise(
      Temporal.explore(RowsOnly, {
        invariants: [$ => Bool.not(Eq.is($.phase, phase.Drawn.name))],
      }),
    )
    expect(result).toFindDefect(RowsOnly)
    expect(Temporal.pretty(result, RowsOnly)).toBe(
      [
        'Temporal.explore found a defect: a run of 4 steps from the machine\'s start breaks the invariant !(phase == "Drawn").',
        '',
        '  start      {"board":["empty","empty","empty","empty"],"turn":"X","winner":"none","phase":"Playing"}',
        '  step 1     Play {"cell":0}   admitted   board := ["X","empty","empty","empty"]; turn := "O"',
        '  step 2     Play {"cell":1}   admitted   board := ["X","O","empty","empty"]; turn := "X"',
        '  step 3     Play {"cell":2}   admitted   board := ["X","O","X","empty"]; turn := "O"',
        '  step 4     Play {"cell":3}   admitted   phase := "Drawn"; board := ["X","O","X","O"]; turn := "X"',
        '             the invariant !(phase == "Drawn") is broken after step 4',
        '',
        '  The walk is breadth first, so no shorter run among the inputs it tried breaks it.',
        '  It visited 29 states and evaluated 72 steps to depth 3 (seed 1).',
        '  The walk stopped at this defect.',
        '  Inputs: every input of Play was enumerated (4).',
        '  Phase edges: 3 of 3 declared taken.',
      ].join('\n'),
    )
  })

  it('says the same with no value printed when it is not given the machine', async () => {
    const result = await Effect.runPromise(
      Temporal.explore(RowsOnly, {
        invariants: [$ => Bool.not(Eq.is($.phase, phase.Drawn.name))],
      }),
    )
    const text = Temporal.pretty(result)
    expect(text).toContain(
      '  step 1     Play (withheld: pass the machine to print values)   admitted   board := (withheld: pass the machine to print values); turn := (withheld: pass the machine to print values)',
    )
    expect(text).not.toContain('"cell"')
  })
})

describe('tictactoe 2×2: a run written as data', () => {
  it('refuses a move on an occupied cell and every move on a finished game', async () => {
    const history = History.author(TicTacToe2x2Machine, start)
      .send(
        Play,
        { cell: 0 },
        History.Expect.admitted($ => Eq.is($.next.turn, Mark.O)),
      )
      .send(Play, { cell: 0 }, History.Expect.refused('Guard'))
      .send(Play, { cell: 1 }, History.Expect.admitted())
      // X takes O's cell: the move would complete line 0-1, but the cell is occupied.
      .send(Play, { cell: 1 }, History.Expect.refused('Guard'))
      .send(
        Play,
        { cell: 2 },
        History.Expect.admitted(
          $ => Eq.is($.next.phase, phase.Won.name),
          $ => Eq.is($.next.winner, Mark.X),
        ),
      )
      .send(Play, { cell: 0 }, History.Expect.refused('Guard'))
      .send(Play, { cell: 1 }, History.Expect.refused('Guard'))
      .send(Play, { cell: 2 }, History.Expect.refused('Guard'))
      .send(Play, { cell: 3 }, History.Expect.refused('Guard'))
      .done()
    await expect(History.verify(TicTacToe2x2Machine, history, History.runner)).toPass()
  })
})
