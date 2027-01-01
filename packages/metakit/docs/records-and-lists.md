# Rules over records and lists

Most application state holds lists, fixed-size boards, optional fields, and nested records. When you write a rule over them with a TypeScript `for` loop, an array index (`board[cell]`), or an object spread, only JavaScript can run it. A database `UPDATE`, a static prover, or a UI that disables invalid buttons cannot inspect a loop or closure.

Write those rules as typed data instead of host-language code. One expression then runs in JavaScript, decides whether a button is enabled before input arrives, reports which fields it reads, compiles to SQL where supported, and feeds automated proofs. See both examples and their runnable tests in [tic-tac-toe](../../../examples/metakit/src/tictactoe/index.ts) ([tests](../../../examples/metakit/test/tictactoe.test.ts)) and [the 8×8 grid](../../../examples/metakit/src/grid/index.ts) ([tests](../../../examples/metakit/test/grid.test.ts)).

`@doeixd/metakit` extends Effect `Schema` with inspectable expressions and single-step transitions. Four namespaces cover structured data: `Arr` for lists and tuples, `For` for fixed compile-time shapes, `Rec` for records, and `Opt` for values that may be absent.

## Check items in a list with `Arr`

`Path.from` turns a `Schema` into typed field accessors, Effect’s `pipe` chains data-last operators onto an expression, `Eq.is` tests strict equality, and `Expr.eval` runs the expression on a value. This example checks whether any piece sits under the cursor:

```ts
import { pipe, Schema } from 'effect'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'

const Pos = Schema.Struct({ row: Schema.Int, col: Schema.Int })
const Piece = Schema.Struct({ id: Schema.String, pos: Pos })
const Board = Schema.Struct({ cursor: Pos, pieces: Schema.Array(Piece) })

const state = Path.from(Board)
const occupied = pipe(
  state.pieces,
  Arr.any(piece => Eq.is(piece.pos, state.cursor)),
)

const sample = {
  cursor: { row: 0, col: 0 },
  pieces: [{ id: 'rook', pos: { row: 0, col: 0 } }],
}
Expr.eval(occupied, sample)
```

`Expr.eval(occupied, sample)` returns `true` because the rook's `pos` equals `cursor`; moving `cursor` to `{ row: 1, col: 1 }` returns `false`.

Every `Arr` fold (`any`, `every`, `count`, `sum`, `min`, `max`, `reduce`, `find`, `keep`), the scalar-list membership check `Arr.has(items, value)`, and the index operators (`Arr.at`, `Arr.with`) work both data-first (`Arr.any(state.pieces, test)`) and data-last inside `pipe`. `Arr.at` returns `null` when an index is out of bounds on a `Schema.Array` or a dynamic index on a `Schema.Tuple`; a literal out-of-bounds index on a fixed `Schema.Tuple` is rejected at compile and build time.

## Check a fixed board and update one cell

A tic-tac-toe board is a 9-cell `Schema.Tuple` with eight constant winning lines. `For.any` and `For.every` expand the constant table into a balanced expression tree, while `Arr.at`, `Arr.with`, and `Transition.setAt` read and update the chosen cell.

In the transition below, `Machine.phases` maps a literal `phase` field into typed phase references and a `from` builder; `.input` declares the move payload, and `.choose` picks the first branch whose `when` condition holds. Inside the branch, `Bool.and` and `Bool.not` combine predicates, `Expr.when` picks between two values, `Transition.set` writes a field, and `Transition.setAt` writes one list element:

```ts standalone
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, For, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Player = Schema.Literals(['X', 'O'])
const Cell = Schema.Literals(['empty', 'X', 'O'])
const CellIndex = Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7, 8])
const Board = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
] as const

const Game = Schema.Struct({
  board: Board,
  turn: Player,
  winner: Schema.Literals(['none', 'X', 'O']),
  phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
})
const { phase, from } = Machine.phases(Game, s => s.phase)

const hasWon = <Env>(
  board: Expr.Expr<Env, typeof Board.Type>,
  mover: Expr.Expr<Env, typeof Player.Type>,
) =>
  For.any(LINES, ({ each: line }) =>
    For.every(line, ({ each: i }) => Eq.is(Arr.at(board, i), mover)),
  )

const Play = from(phase.Playing)
  .input(Schema.Struct({ cell: CellIndex }))
  .choose(({ state, input }) => {
    const emptyCell = Eq.is(Arr.at(state.board, input.cell), 'empty')
    const after = Arr.with(state.board, input.cell, state.turn)
    const nextTurn = Expr.when(Eq.is(state.turn, 'X'), { then: 'O', else: 'X' })
    const place = Transition.setAt(state.board, input.cell, state.turn)
    const flipTurn = Transition.set(state.turn, nextTurn)
    const full = Arr.every(after, cell => Bool.not(Eq.is(cell, 'empty')))
    return [
      { when: Bool.and(emptyCell, hasWon(after, state.turn)), to: phase.Won, writes: [place, Transition.set(state.winner, state.turn), flipTurn] },
      { when: Bool.and(emptyCell, full), to: phase.Drawn, writes: [place, flipTurn] },
      { when: emptyCell, to: phase.Playing, writes: [place, flipTurn] },
    ]
  })
```

The complete [tic-tac-toe machine](../../../examples/metakit/src/tictactoe/index.ts) pairs `Play` with a second transition, `Reset`, which clears the board from any phase. Because both transitions stay inside MetaKit's expression tree, every reader—runtime `Machine.dispatch`, static `Transition.footprint`, `Prove.machine` from `@doeixd/metakit/prove`, and `Sql.toUpdate` from `@doeixd/metakit/sql`—gives a sound answer:

| Reader | Answer for `Play` | Answer for `Reset` |
| --- | --- | --- |
| `Machine.dispatch` | Places mark, flips turn, enters `Won` or `Drawn`, refuses occupied cells | Resets board, turn, and winner from any phase |
| `Transition.footprint` | Reads `state.board`, `input.cell`, `state.turn`, `state.phase` | Writes `state.board`, `state.turn`, `state.winner`, `state.phase` |
| `Prove.machine` | `PROVED (z3)`, reading the written board cell by cell (pass `timeoutMs: 60_000`: the nine-cell win test takes about 20 seconds) | `PROVED (z3)` plus `startChecked: true` |
| `Sql.toUpdate` | `LowerUnsupportedError` naming `the transition "Play"` and `arr.at` | Emits an executable SQLite/Postgres `UPDATE` |

`For` also accepts `For.range(start, end)` for literal integer ranges, `For.fields(structPath)` for a struct's fields, and fixed `Schema.Tuple` paths, with `For.count`, `For.sum`, and `For.first`. Use `Arr` for variable-length `Schema.Array` lists.

A cell read at a literal index, `Arr.at(board, 4)`, is the same term as the path `board[4]`: it hashes, prints and answers alike in every reader. So the win rule over a stored board reads nine cells, each one a read of its own (a bundle gives each a slot, and SQL reads each from the board's column), and `Expr.show` prints it as `For.any(table(8), ({ each }) => For.every(each, ({ each: each2 }) => (board[each2] == mover)))`.

## Build and update nested records with `Rec`

`Rec` constructs and transforms `Schema.Struct` expressions without dropping their Schema. `Expr.in` builds an expression over named environment slices, and `Num.add` performs safe-integer addition. This example builds an origin coordinate, updates two fields with `Rec.with`, and projects a subset of fields with `Rec.pick`:

```ts standalone
import { pipe, Schema } from 'effect'
import { Expr, Num, Path, Rec } from '@doeixd/metakit'

const Pos = Schema.Struct({ row: Schema.Int, col: Schema.Int })
const Piece = Schema.Struct({ id: Schema.String, pos: Pos, active: Schema.Boolean })
const Move = Schema.Struct({ dRow: Schema.Int, dCol: Schema.Int })

const origin = Rec.make(Pos, { row: 0, col: 0 })
const moved = Expr.in({ pos: Pos, move: Move }, ({ pos, move }) =>
  pipe(
    pos,
    Rec.with({ row: Num.add(pos.row, move.dRow) }),
    Rec.with({ col: Num.add(pos.col, move.dCol) }),
  ),
)
const coords = pipe(Path.from(Piece), Rec.pick(p => [p.id, p.pos]))

Expr.eval(origin, {})
Expr.eval(moved, { pos: { row: 1, col: 2 }, move: { dRow: 1, dCol: -1 } })
Expr.eval(coords, { id: 'rook', pos: { row: 0, col: 0 }, active: false })
```

Evaluating `origin` returns `{ row: 0, col: 0 }`, `moved` returns `{ row: 2, col: 1 }`, and `coords` returns `{ id: 'rook', pos: { row: 0, col: 0 } }`. Use `Rec.omit(record, r => [r.active])` to drop fields and `Rec.merge(left, right)` to combine two records with right-hand fields winning. `Rec.schemaOf(expr)` returns the carried `Schema.Struct` as an `Option`.

## Handle absent values with `Opt`

Any path to `Schema.NullOr`, `Schema.Option`, `Schema.OptionFromNullOr`, or an optional field reads as its value or `null`, just like `Arr.at`. Using `Num.gt` (greater-than) and `Num.mul` (multiplication) inside `Opt` callbacks lets you filter, transform, or fall back when a value is absent:

```ts
import { pipe, Schema } from 'effect'
import { Expr, Num, Opt, Path } from '@doeixd/metakit'

const Draft = Schema.Struct({ score: Schema.NullOr(Schema.Int) })
const draft = Path.from(Draft)

const doubled = pipe(
  draft.score,
  Opt.filter(n => Num.gt(n, 0)),
  Opt.map(n => Num.mul(n, 2)),
  Opt.getOrElse(0),
)
const label = pipe(
  draft.score,
  Opt.match({ onNone: () => 'unscored', onSome: () => 'scored' }),
)

Expr.eval(doubled, { score: 5 })
Expr.eval(doubled, { score: null })
Expr.eval(label, { score: null })
```

`doubled` evaluates to `10` for `{ score: 5 }` and `0` for `{ score: null }`; `label` evaluates to `'unscored'` when `score` is `null`. `Opt.isSome(expr)` and `Opt.isNone(expr)` return boolean expressions that never evaluate to `null`.

## Next

- Want to start from a single `Schema` and lower it to SQL and proofs? Read [Getting started](./getting-started.md).
- Not sure whether a list rule belongs in `Arr`, Effect's `Array` or a `Schema`? Read [Schema.Array, Effect's Array and Arr](./arrays-schema-and-arr.md).
- Want to pin machine proofs in CI and handle `allowUnknown` entries? Read [Proving transitions in CI](./proving-transitions.md).
- Want currency-safe `Money`, `CalendarDay`, and row aggregates? Read [Domain types and aggregates](./domain-types.md).
