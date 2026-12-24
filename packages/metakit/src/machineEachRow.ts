/**
 * What a `Machine.each` fold carries for its readers: the key field its guard
 * matches a row by, why its patch has no lowering, and the checks a step makes
 * of the row it addresses. Evaluation, partial judgment and `Compile` read the
 * one description, so a reader cannot check a row by another rule, or not at
 * all.
 */
import { descriptorOf } from './platform.js'
import type { Fold } from './nodeTree.js'
import type * as Transition from './transitionShape.js'

/** Symbol carrying the key field on `eachGuardFold` so `Compile` recognizes and lowers it faithfully. */
export const EACH_GUARD_KEY = /*#__PURE__*/ Symbol.for('metakit/eachGuard')

/** Symbol carrying the unlowerable reason on `eachPatchFold` so `Compile` refuses it cleanly. */
export const EACH_PATCH_KEY = /*#__PURE__*/ Symbol.for('metakit/eachPatch')

/** Ordered writes occupy the first fields of the pack, before emits and check paths. */
export const eachPatchOf = (
  fold: Fold,
):
  | { readonly detail: string; readonly targets: ReadonlyArray<ReadonlyArray<string>> }
  | undefined => descriptorOf(fold, EACH_PATCH_KEY)?.value

/** Symbol carrying a fold's `RowAdmission`. */
export const EACH_ROW_KEY = /*#__PURE__*/ Symbol.for('metakit/eachRow')

/**
 * What a child machine asks of the row its step runs on: the row is a value of
 * the child's state Schemas (`owners`) before its guard reads it, or the step
 * is refused as `State`; and so is the row the step wrote, or it is refused as
 * `Invalid`. `written` runs those checks as the child's own step does; a reader
 * without it (`Compile`) makes them from `owners`.
 */
export interface RowAdmission {
  readonly writes: RowWrites
  readonly keyField: string
  readonly written: Transition.WrittenStage
  readonly owners: Transition.Keeps['owners']
}

/** The shape of a child's writes. True is a whole write. */
export type RowWrites = true | { readonly [field: string]: RowWrites }
