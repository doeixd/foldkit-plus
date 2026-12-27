/**
 * The order a step runs its stages in ("A step" in `docs/semantics.md`), written once.
 * `Transition.step`, `Machine.each`'s row patch, `Compile`'s lowered step and
 * SQL's update each walk these lists rather than spell the order out, so the
 * first refusal of a step is the same whichever of them runs it. A new stage
 * goes into a list here, and every reader's `switch` over it, which ends in
 * `stage satisfies never`, stops compiling until the reader handles it.
 */
import { indexWhere } from './listItems.js'

/**
 * A step's stages, in order: the input's check, the supplied values' check,
 * the copy of the state the step is given, which every later stage reads
 * (`State`), the guard, every write's value in listed order, every emit in
 * listed order (a refusal of either is collected, and the first refuses the
 * step before any write), the writes, and the whole check of every Schema
 * the step keeps on the state the writes left (`Written`).
 */
export const StepOrder = [
  'Input',
  'Supplied',
  'State',
  'Guard',
  'WriteValues',
  'EmitValues',
  'Writes',
  'Written',
] as const

export type StepStage = (typeof StepOrder)[number]

/**
 * The stages that run a whole check, where one can find a check that cannot
 * finish synchronously: the stage a refusal's `Unreadable` and `Unavailable`
 * name, in the reference's `Why`, the lowered runtime's and the wire's.
 */
export const CheckingStages = [
  'Input',
  'Supplied',
  'State',
  'Written',
] as const satisfies ReadonlyArray<StepStage>

export type CheckingStage = (typeof CheckingStages)[number]

/**
 * What the step does for each write, in order, before the next write: refuse
 * a write to a field the union's held variant lacks, or a tag written alone
 * (`Variant`, read from the state before the step); refuse a write inside an
 * `Option` (`InsideOption`), then under a field that holds no value
 * (`MissingParent`), both read from the state the earlier writes left; hold
 * the value by the write's plan (`Hold`), which refuses a `null` its place
 * holds no absence for as `Invalid` at that place; then store it
 * (`Mutate`). A write's structural refusals come before what its value stores.
 */
export const WriteOrder = ['Variant', 'InsideOption', 'MissingParent', 'Hold', 'Mutate'] as const

/** Whether stage `a` runs before stage `b`, for a reader that runs two stages as one. */
export const runsBefore = <S extends string>(order: ReadonlyArray<S>, a: S, b: S): boolean =>
  indexWhere(order, each => each === a) < indexWhere(order, each => each === b)
