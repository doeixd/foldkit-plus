/**
 * Record-valued grid example on MetaKit: a cursor and pieces on an 8x8 board,
 * exercising `Rec` (`make`, `get`, `with`, `pick`, `omit`, `merge`), `Eq.is` on
 * positions, and `Arr.at` / `Arr.any` over the list of pieces with zero type
 * annotations and zero casts.
 */
import { Schema, pipe } from 'effect'
import { Arr, Eq, Expr, Num, Path, Rec, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

export const Coord = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }))

export const Pos = Schema.Struct({
  row: Coord,
  col: Coord,
})

export const Piece = Schema.Struct({
  id: Schema.String,
  pos: Pos,
  active: Schema.Boolean,
})

export const GridState = Schema.Struct({
  cursor: Pos,
  pieces: Schema.Array(Piece),
})

export const MoveInput = Schema.Struct({
  dRow: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
  dCol: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
})

export const SelectInput = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

export const PieceFlagPatch = Schema.Struct({
  active: Schema.Boolean,
})

export const origin = Rec.make(Pos, { row: 0, col: 0 })

const grid = Path.from(GridState)

/** Whether any piece currently sits under the cursor. */
export const hasPieceAtCursor = Arr.any(grid.pieces, piece => Eq.is(piece.pos, grid.cursor))

/** Whether the cursor is at `(0, 0)`. */
export const cursorAtOrigin = Eq.is(grid.cursor, origin)

/** The piece at a given index in `state.pieces`, or `null` when out of bounds. */
export const pieceAt = Expr.in({ state: GridState, input: SelectInput }, ({ state, input }) =>
  Arr.at(state.pieces, input.index),
)

/** Position of the piece at `input.index`, or `null` when out of bounds (data-first `Rec.get`). */
export const piecePosAt = Expr.in({ state: GridState, input: SelectInput }, ({ state, input }) =>
  Rec.get(Arr.at(state.pieces, input.index), p => p.pos),
)

/** Position of the piece at `input.index`, or `null` when out of bounds (piped `Rec.get`). */
export const piecePosAtPiped = Expr.in(
  { state: GridState, input: SelectInput },
  ({ state, input }) =>
    pipe(
      Arr.at(state.pieces, input.index),
      Rec.get(p => p.pos),
    ),
)

/** Cursor moved by `(dRow, dCol)` using data-first `Rec.with`. */
export const movedCursorDataFirst = Expr.in(
  { state: GridState, input: MoveInput },
  ({ state, input }) =>
    Rec.with(state.cursor, {
      row: Num.add(state.cursor.row, input.dRow),
      col: Num.add(state.cursor.col, input.dCol),
    }),
)

/** Cursor moved by `(dRow, dCol)` using `pipe` and `Rec.with`. */
export const movedCursorPiped = Expr.in(
  { state: GridState, input: MoveInput },
  ({ state, input }) =>
    pipe(
      state.cursor,
      Rec.with({ row: Num.add(state.cursor.row, input.dRow) }),
      Rec.with({ col: Num.add(state.cursor.col, input.dCol) }),
    ),
)

const piecePath = Path.from(Piece)

/** Position of a piece (data-first `Rec.get`). */
export const piecePos = Rec.get(piecePath, p => p.pos)

/** Position of a piece (piped `Rec.get`). */
export const piecePosPiped = pipe(
  piecePath,
  Rec.get(p => p.pos),
)

/** Projection keeping only `{ id, pos }` of a piece (data-first `Rec.pick`). */
export const pieceCoords = Rec.pick(piecePath, p => [p.id, p.pos])

/** Projection keeping only `{ id, pos }` of a piece (piped `Rec.pick`). */
export const pieceCoordsPiped = pipe(
  piecePath,
  Rec.pick(p => [p.id, p.pos]),
)

/** Piece without its `active` flag (data-first `Rec.omit`). */
export const pieceWithoutActive = Rec.omit(piecePath, p => [p.active])

/** Piece without its `active` flag (piped `Rec.omit`). */
export const pieceWithoutActivePiped = pipe(
  piecePath,
  Rec.omit(p => [p.active]),
)

/** Piece merged with an `{ active }` patch (data-first `Rec.merge`). */
export const pieceWithFlag = Expr.in({ piece: Piece, patch: PieceFlagPatch }, ({ piece, patch }) =>
  Rec.merge(piece, patch),
)

/** Piece merged with an `{ active }` patch (piped `Rec.merge`). */
export const pieceWithFlagPiped = Expr.in(
  { piece: Piece, patch: PieceFlagPatch },
  ({ piece, patch }) => pipe(piece, Rec.merge(patch)),
)

/** Move the cursor by `(dRow, dCol)` while keeping it inside the 8x8 board. */
export const MoveCursor = Transition.make({
  state: GridState,
  input: MoveInput,
  when: ({ state, input }) => {
    const nextRow = Num.add(state.cursor.row, input.dRow)
    const nextCol = Num.add(state.cursor.col, input.dCol)
    return Expr.all(
      Num.gte(nextRow, 0),
      Num.lte(nextRow, 7),
      Num.gte(nextCol, 0),
      Num.lte(nextCol, 7),
    )
  },
  apply: ({ state, input }) => {
    const nextCursor = pipe(
      state.cursor,
      Rec.with({ row: Num.add(state.cursor.row, input.dRow) }),
      Rec.with({ col: Num.add(state.cursor.col, input.dCol) }),
    )
    return [Transition.set(state.cursor, nextCursor)]
  },
})

/** Activate the piece sitting under the cursor and deactivate all others. */
export const SelectPiece = Transition.make({
  state: GridState,
  input: Schema.Struct({}),
  when: ({ state }) => Arr.any(state.pieces, piece => Eq.is(piece.pos, state.cursor)),
  apply: ({ state }) => [
    Transition.patchWhere(
      state.pieces,
      () => true,
      piece => ({ active: Eq.is(piece.pos, state.cursor) }),
    ),
  ],
})

export const initialGridState = {
  cursor: { row: 0, col: 0 },
  pieces: [
    { id: 'rook', pos: { row: 0, col: 0 }, active: false },
    { id: 'knight', pos: { row: 1, col: 2 }, active: false },
  ],
}

export const GridMachine = Machine.make({
  state: GridState,
  start: initialGridState,
  transitions: { MoveCursor, SelectPiece },
})
