/** The whole game tree as JSON: `pnpm -s example examples/metakit/src/tictactoe2x2/dump.ts`. */
import { Option } from 'effect'
import { gameTree, type GameNode } from './index.js'

const plain = ({ state, move, children }: GameNode): unknown => ({
  state,
  move: Option.getOrNull(move),
  children: children.map(plain),
})

console.log(JSON.stringify(plain(gameTree())))
