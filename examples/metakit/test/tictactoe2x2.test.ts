import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import {
  gameTree,
  Mark,
  phase,
  TicTacToe2x2Machine,
  type GameNode,
} from '../src/tictactoe2x2/index.js'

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
    expect(result).toMatchObject({ _tag: 'Reached', depth: 3 })
  })

  it('never reaches a state that breaks a rule of the state', async () => {
    // `explore` checks the state's own rules after every step, with no invariant given.
    const result = await Effect.runPromise(Temporal.explore(TicTacToe2x2Machine))
    expect(result).toMatchObject({ _tag: 'Unknown' })
    expect(complete(result)).toBe(true)
  })
})

describe('tictactoe 2×2: a run written as data', () => {
  const budget = { steps: 100, evaluations: 10_000 }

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
    const verification = await Effect.runPromise(
      History.verify(TicTacToe2x2Machine, history, History.runner, { budget }),
    )
    expect(verification.run).toMatchObject({ _tag: 'Agreed' })
    expect(History.passed(verification)).toBe(true)
  })
})
