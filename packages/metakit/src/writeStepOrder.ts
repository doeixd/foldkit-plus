/**
 * The order a step runs its stages in ("A step" in `docs/semantics.md`), written once.
 * `Transition.step`, `Machine.each`'s row patch, `Compile`'s lowered step and
 * SQL's update each walk these lists rather than spell the order out, so the
 * first refusal of a step is the same whichever of them runs it. A new stage
 * goes into a list here, and every reader's exhaustive `switch` over it stops
 * compiling until the reader handles it.
 */

/**
 * A step's stages, in order: the input's check, the supplied values' check,
 * the guard, every write's value in listed order, every emit in listed order
 * (a refusal of either is collected, and the first refuses the step before
 * any write), and the writes.
 */
export const StepOrder = [
  'Input',
  'Supplied',
  'Guard',
  'WriteValues',
  'EmitValues',
  'Writes',
] as const

export type StepStage = (typeof StepOrder)[number]

/**
 * What the step does for each write, in order, before the next write: refuse
 * a write to a field the union's held variant lacks, or a tag written alone
 * (`Variant`, read from the state before the step); hold the value by the
 * write's plan, which may refuse (`Hold`); refuse a write inside an `Option`
 * (`InsideOption`), then under a field that holds no value (`MissingParent`),
 * both read from the state the earlier writes left; then store it (`Mutate`).
 */
export const WriteOrder = ['Variant', 'Hold', 'InsideOption', 'MissingParent', 'Mutate'] as const

export type WriteStage = (typeof WriteOrder)[number]

/** Whether stage `a` runs before stage `b`, for a reader that runs two stages as one. */
export const runsBefore = <S extends string>(order: ReadonlyArray<S>, a: S, b: S): boolean =>
  order.indexOf(a) < order.indexOf(b)

/** A stage no reader handles: the `switch` over an order's stages is not exhaustive. */
export const unhandledStage = (stage: never): never => {
  throw new Error(`[metakit] a step stage no reader handles: ${String(stage)}`)
}
