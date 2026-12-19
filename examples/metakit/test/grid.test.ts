/**
 * Tests for the record-valued grid example (`examples/metakit/src/grid`):
 * `MoveCursor`, `SelectPiece`, `GridMachine`, `Rec.make`/`get`/`with`/`pick`/`omit`/`merge`
 * in both data-first and `.pipe(...)` forms, `Eq.is` on positions, `Arr.at` /
 * `Arr.any`, and `Artifact.schemaFingerprint` on a `Rec.pick`-derived Schema.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Rec } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Machine from '@doeixd/metakit/machine'
import {
  cursorAtOrigin,
  GridMachine,
  hasPieceAtCursor,
  initialGridState,
  movedCursorDataFirst,
  movedCursorPiped,
  origin,
  Piece,
  pieceAt,
  pieceCoords,
  pieceCoordsPiped,
  piecePos,
  piecePosAt,
  piecePosAtPiped,
  piecePosPiped,
  pieceWithFlag,
  pieceWithFlagPiped,
  pieceWithoutActive,
  pieceWithoutActivePiped,
  Pos,
} from '../src/grid/index.js'

const samplePiece = { id: 'bishop', pos: { row: 3, col: 4 }, active: false }

describe('grid example — MoveCursor, SelectPiece, GridMachine', () => {
  it('moves the cursor within bounds and refuses out-of-bounds moves', () => {
    const step1 = Machine.dispatch(GridMachine, initialGridState, {
      _tag: 'MoveCursor',
      input: { dRow: 1, dCol: 1 },
    })
    expect(Result.isSuccess(step1)).toBe(true)
    const state1 = Result.getOrThrow(step1).state
    expect(state1.cursor).toEqual({ row: 1, col: 1 })

    const step2 = Machine.dispatch(GridMachine, state1, {
      _tag: 'MoveCursor',
      input: { dRow: 0, dCol: 1 },
    })
    expect(Result.isSuccess(step2)).toBe(true)
    expect(Result.getOrThrow(step2).state.cursor).toEqual({ row: 1, col: 2 })

    const blocked = Machine.dispatch(GridMachine, initialGridState, {
      _tag: 'MoveCursor',
      input: { dRow: -1, dCol: 0 },
    })
    expect(Result.isFailure(blocked)).toBe(true)
  })

  it('activates the piece under the cursor and refuses when no piece is there', () => {
    const selectedOrigin = Machine.dispatch(GridMachine, initialGridState, {
      _tag: 'SelectPiece',
      input: {},
    })
    expect(Result.isSuccess(selectedOrigin)).toBe(true)
    const afterSelect = Result.getOrThrow(selectedOrigin).state
    expect(afterSelect.pieces).toEqual([
      { id: 'rook', pos: { row: 0, col: 0 }, active: true },
      { id: 'knight', pos: { row: 1, col: 2 }, active: false },
    ])

    const movedEmpty = Result.getOrThrow(
      Machine.dispatch(GridMachine, afterSelect, {
        _tag: 'MoveCursor',
        input: { dRow: 1, dCol: 1 },
      }),
    ).state
    const selectEmpty = Machine.dispatch(GridMachine, movedEmpty, {
      _tag: 'SelectPiece',
      input: {},
    })
    expect(Result.isFailure(selectEmpty)).toBe(true)

    const movedToKnight = Result.getOrThrow(
      Machine.dispatch(GridMachine, movedEmpty, {
        _tag: 'MoveCursor',
        input: { dRow: 0, dCol: 1 },
      }),
    ).state
    const selectedKnight = Result.getOrThrow(
      Machine.dispatch(GridMachine, movedToKnight, { _tag: 'SelectPiece', input: {} }),
    ).state
    expect(selectedKnight.pieces).toEqual([
      { id: 'rook', pos: { row: 0, col: 0 }, active: false },
      { id: 'knight', pos: { row: 1, col: 2 }, active: true },
    ])
  })
})

describe('grid example — Rec operations (data-first and .pipe)', () => {
  it('evaluates Rec.make and Eq.is on positions', () => {
    expect(Result.getOrThrow(Expr.evalResult(origin, {}))).toEqual({ row: 0, col: 0 })
    expect(Result.getOrThrow(Expr.evalResult(cursorAtOrigin, initialGridState))).toBe(true)
    expect(Result.getOrThrow(Expr.evalResult(hasPieceAtCursor, initialGridState))).toBe(true)

    const movedState = { ...initialGridState, cursor: { row: 5, col: 5 } }
    expect(Result.getOrThrow(Expr.evalResult(cursorAtOrigin, movedState))).toBe(false)
    expect(Result.getOrThrow(Expr.evalResult(hasPieceAtCursor, movedState))).toBe(false)
  })

  it('evaluates Rec.get in both data-first and .pipe forms, including over Arr.at', () => {
    expect(Result.getOrThrow(Expr.evalResult(piecePos, samplePiece))).toEqual({ row: 3, col: 4 })
    expect(Result.getOrThrow(Expr.evalResult(piecePosPiped, samplePiece))).toEqual({
      row: 3,
      col: 4,
    })

    const at0 = { state: initialGridState, input: { index: 0 } }
    const at1 = { state: initialGridState, input: { index: 1 } }
    const outOfBounds = { state: initialGridState, input: { index: 9 } }

    expect(Result.getOrThrow(Expr.evalResult(piecePosAt, at0))).toEqual({ row: 0, col: 0 })
    expect(Result.getOrThrow(Expr.evalResult(piecePosAtPiped, at0))).toEqual({ row: 0, col: 0 })
    expect(Result.getOrThrow(Expr.evalResult(piecePosAt, at1))).toEqual({ row: 1, col: 2 })
    expect(Result.getOrThrow(Expr.evalResult(piecePosAtPiped, at1))).toEqual({ row: 1, col: 2 })
    expect(Result.getOrThrow(Expr.evalResult(piecePosAt, outOfBounds))).toBeNull()
    expect(Result.getOrThrow(Expr.evalResult(piecePosAtPiped, outOfBounds))).toBeNull()
  })

  it('evaluates Rec.with in both data-first and .pipe forms', () => {
    const env = { state: initialGridState, input: { dRow: 1, dCol: 1 } }
    expect(Result.getOrThrow(Expr.evalResult(movedCursorDataFirst, env))).toEqual({
      row: 1,
      col: 1,
    })
    expect(Result.getOrThrow(Expr.evalResult(movedCursorPiped, env))).toEqual({
      row: 1,
      col: 1,
    })
  })

  it('evaluates Rec.pick in both data-first and .pipe forms', () => {
    expect(Result.getOrThrow(Expr.evalResult(pieceCoords, samplePiece))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
    })
    expect(Result.getOrThrow(Expr.evalResult(pieceCoordsPiped, samplePiece))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
    })
  })

  it('evaluates Rec.omit in both data-first and .pipe forms', () => {
    expect(Result.getOrThrow(Expr.evalResult(pieceWithoutActive, samplePiece))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
    })
    expect(Result.getOrThrow(Expr.evalResult(pieceWithoutActivePiped, samplePiece))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
    })
  })

  it('evaluates Rec.merge in both data-first and .pipe forms', () => {
    const env = { piece: samplePiece, patch: { active: true } }
    expect(Result.getOrThrow(Expr.evalResult(pieceWithFlag, env))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
      active: true,
    })
    expect(Result.getOrThrow(Expr.evalResult(pieceWithFlagPiped, env))).toEqual({
      id: 'bishop',
      pos: { row: 3, col: 4 },
      active: true,
    })
  })

  it('reads pieces by index with Arr.at, returning null out of bounds', () => {
    expect(
      Result.getOrThrow(Expr.evalResult(pieceAt, { state: initialGridState, input: { index: 0 } })),
    ).toEqual({ id: 'rook', pos: { row: 0, col: 0 }, active: false })
    expect(
      Result.getOrThrow(Expr.evalResult(pieceAt, { state: initialGridState, input: { index: 1 } })),
    ).toEqual({ id: 'knight', pos: { row: 1, col: 2 }, active: false })
    expect(
      Result.getOrThrow(Expr.evalResult(pieceAt, { state: initialGridState, input: { index: 9 } })),
    ).toBeNull()
  })

  it('fingerprints a Rec.pick-derived Schema with Artifact.schemaFingerprint', async () => {
    const derived = Option.getOrThrow(Rec.schemaOf(pieceCoords))
    const derivedPiped = Option.getOrThrow(Rec.schemaOf(pieceCoordsPiped))
    const expected = Schema.Struct({ id: Schema.String, pos: Pos })

    const fpDerived = await Effect.runPromise(Artifact.schemaFingerprint(derived))
    const fpPiped = await Effect.runPromise(Artifact.schemaFingerprint(derivedPiped))
    const fpExpected = await Effect.runPromise(Artifact.schemaFingerprint(expected))
    const fpWhole = await Effect.runPromise(Artifact.schemaFingerprint(Piece))

    expect(typeof fpDerived).toBe('string')
    expect(fpDerived.length).toBeGreaterThan(0)
    expect(fpDerived).toBe(fpPiped)
    expect(fpDerived).toBe(fpExpected)
    expect(fpDerived).not.toBe(fpWhole)
  })
})
