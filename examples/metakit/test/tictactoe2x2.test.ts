import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Machine from '@doeixd/metakit/machine'
import {
  gameTree,
  Mark,
  phase,
  TicTacToe2x2,
  TicTacToe2x2Machine,
  type GameNode,
} from '../src/tictactoe2x2/index.js'

const nodes = (node: GameNode): ReadonlyArray<GameNode> => [node, ...node.children.flatMap(nodes)]
const tree = gameTree()
const all = nodes(tree)
const leaves = all.filter(node => node.children.length === 0)

describe('tictactoe 2×2: the whole game tree', () => {
  it('has 4 first moves, 12 replies and 24 finished games: 41 states', () => {
    expect(tree.children).toHaveLength(4)
    expect(tree.children.flatMap(node => node.children)).toHaveLength(12)
    expect(leaves).toHaveLength(24)
    expect(all).toHaveLength(41)
  })

  it('ends every game on the third move with X winning, since any two cells share a line', () => {
    for (const leaf of leaves) {
      expect(leaf.state.phase).toBe(phase.Won.name)
      expect(leaf.state.winner).toBe(Mark.X)
      expect(leaf.state.board.filter(cell => cell !== Mark.Empty)).toHaveLength(3)
    }
    expect(all.some(node => node.state.phase === phase.Drawn.name)).toBe(false)
  })

  it('holds the state rules at every node', () => {
    for (const node of all) {
      expect(Result.isSuccess(Schema.decodeUnknownResult(TicTacToe2x2)(node.state))).toBe(true)
    }
  })

  it('refuses every move on a finished game and on an occupied cell', () => {
    for (const leaf of leaves) {
      for (const cell of [0, 1, 2, 3] as const) {
        const res = Machine.dispatch(TicTacToe2x2Machine, leaf.state, {
          _tag: 'Play',
          input: { cell },
        })
        expect(Result.isFailure(res)).toBe(true)
      }
    }
    const first = tree.children[0]!
    expect(first.children.map(child => Option.getOrThrow(child.move))).not.toContain(
      Option.getOrThrow(first.move),
    )
  })

  it('has Drawn reachable in the phase graph, though no game reaches it', () => {
    expect(Machine.reachability(TicTacToe2x2Machine).unreachable).toEqual([])
    expect(Machine.diagram(TicTacToe2x2Machine)).toContain('Playing --> Drawn: Play')
  })
})
