/**
 * Zero-annotation type inference and negative checks for the record-valued grid
 * example (`examples/metakit/src/grid`) and `Rec` exported from `@doeixd/metakit`.
 */
import { pipe } from 'effect'
import { expectTypeOf } from 'vitest'
import { Expr, Path, Rec } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import {
  cursorAtOrigin,
  GridMachine,
  GridState,
  hasPieceAtCursor,
  initialGridState,
  movedCursorDataFirst,
  movedCursorPiped,
  MoveInput,
  origin,
  Piece,
  pieceAt,
  pieceCoords,
  pieceCoordsPiped,
  PieceFlagPatch,
  piecePos,
  piecePosAt,
  piecePosAtPiped,
  piecePosPiped,
  pieceWithFlag,
  pieceWithFlagPiped,
  pieceWithoutActive,
  pieceWithoutActivePiped,
  Pos,
  SelectInput,
} from '../src/grid/index.js'

type PosValue = typeof Pos.Type
type PieceValue = typeof Piece.Type
type GridStateValue = typeof GridState.Type
type MoveInputValue = typeof MoveInput.Type
type SelectInputValue = typeof SelectInput.Type
type PieceFlagPatchValue = typeof PieceFlagPatch.Type

// Positive zero-annotation inference checks
expectTypeOf(origin).toEqualTypeOf<Expr.Expr<unknown, PosValue>>()
expectTypeOf(hasPieceAtCursor).toEqualTypeOf<Expr.Expr<GridStateValue, boolean>>()
expectTypeOf(cursorAtOrigin).toEqualTypeOf<Expr.Expr<GridStateValue, boolean>>()

expectTypeOf(pieceAt).toEqualTypeOf<
  Expr.Expr<{ readonly state: GridStateValue; readonly input: SelectInputValue }, PieceValue | null>
>()
expectTypeOf(piecePos).toEqualTypeOf<Expr.Expr<PieceValue, PosValue>>()
expectTypeOf(piecePosPiped).toEqualTypeOf<Expr.Expr<PieceValue, PosValue>>()
expectTypeOf(piecePosAt).toEqualTypeOf<
  Expr.Expr<{ readonly state: GridStateValue; readonly input: SelectInputValue }, PosValue | null>
>()
expectTypeOf(piecePosAtPiped).toEqualTypeOf<
  Expr.Expr<{ readonly state: GridStateValue; readonly input: SelectInputValue }, PosValue | null>
>()

expectTypeOf(movedCursorDataFirst).toEqualTypeOf<
  Expr.Expr<{ readonly state: GridStateValue; readonly input: MoveInputValue }, PosValue>
>()
expectTypeOf(movedCursorPiped).toEqualTypeOf<
  Expr.Expr<{ readonly state: GridStateValue; readonly input: MoveInputValue }, PosValue>
>()

expectTypeOf(pieceCoords).toEqualTypeOf<Expr.Expr<PieceValue, Pick<PieceValue, 'id' | 'pos'>>>()
expectTypeOf(pieceCoordsPiped).toEqualTypeOf<
  Expr.Expr<PieceValue, Pick<PieceValue, 'id' | 'pos'>>
>()

expectTypeOf(pieceWithoutActive).toEqualTypeOf<Expr.Expr<PieceValue, Omit<PieceValue, 'active'>>>()
expectTypeOf(pieceWithoutActivePiped).toEqualTypeOf<
  Expr.Expr<PieceValue, Omit<PieceValue, 'active'>>
>()

expectTypeOf(pieceWithFlag).toEqualTypeOf<
  Expr.Expr<
    { readonly piece: PieceValue; readonly patch: PieceFlagPatchValue },
    { readonly id: string; readonly pos: PosValue; readonly active: boolean }
  >
>()
expectTypeOf(pieceWithFlagPiped).toEqualTypeOf<
  Expr.Expr<
    { readonly piece: PieceValue; readonly patch: PieceFlagPatchValue },
    { readonly id: string; readonly pos: PosValue; readonly active: boolean }
  >
>()

Machine.update(GridMachine, initialGridState, {
  _tag: 'MoveCursor',
  input: { dRow: 1, dCol: 0 },
})
Machine.update(GridMachine, initialGridState, { _tag: 'SelectPiece', input: {} })

// Negative tests (each `@ts-expect-error` on its own line)

const grid = Path.from(GridState)
const piece = Path.from(Piece)

// @ts-expect-error missing required field `col` in Rec.make
Rec.make(Pos, { row: 1 })

Rec.make(Pos, {
  row: 1,
  col: 2,
  // @ts-expect-error extra field `z` not declared on Pos
  z: 3,
})

Rec.make(Pos, {
  row: 1,
  // @ts-expect-error wrong field type for `col` in Rec.make
  col: 'two',
})

Rec.with(grid.cursor, {
  // @ts-expect-error field `z` does not exist on Pos (data-first Rec.with)
  z: 1,
})

pipe(
  grid.cursor,
  Rec.with({
    // @ts-expect-error field `z` does not exist on Pos (piped Rec.with)
    z: 1,
  }),
)

Rec.with(grid.cursor, {
  // @ts-expect-error wrong field type for `row` in Rec.with
  row: 'zero',
})

Rec.pick(piece, p => [
  p.id,
  // @ts-expect-error field `missing` does not exist on Piece (data-first Rec.pick)
  p.missing,
])

pipe(
  piece,
  Rec.pick(p => [
    p.id,
    // @ts-expect-error field `missing` does not exist on Piece (piped Rec.pick)
    p.missing,
  ]),
)

Rec.omit(piece, p => [
  // @ts-expect-error field `missing` does not exist on Piece (data-first Rec.omit)
  p.missing,
])

pipe(
  piece,
  Rec.omit(p => [
    // @ts-expect-error field `missing` does not exist on Piece (piped Rec.omit)
    p.missing,
  ]),
)

Rec.get(
  piece,
  p =>
    // @ts-expect-error field `missing` does not exist on Piece (data-first Rec.get)
    p.missing,
)

pipe(
  piece,
  Rec.get(
    p =>
      // @ts-expect-error field `missing` does not exist on Piece (piped Rec.get)
      p.missing,
  ),
)

Rec.get(
  pieceAt,
  p =>
    // @ts-expect-error field `missing` does not exist on Piece (Rec.get over Arr.at)
    p.missing,
)
