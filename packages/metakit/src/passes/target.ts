/**
 * A target: a language MetaKit lowers definitions to (plain JavaScript, SQL,
 * a solver's terms). A target says which kinds of definition it lowers, each
 * as a pipeline of passes ending at its own tree; the endings that turn that
 * tree into output; and the entries its output imports when it runs. Every
 * capability refuses what it cannot lower with one `LowerUnsupportedError`.
 */
import type { Pass } from './pass.js'
import type { Pipeline } from './pipeline.js'

type AnyPipeline = Pipeline<never, unknown, unknown, unknown>
type AnyPass = Pass<never, unknown, unknown, unknown>

/**
 * What a target may lower, each as a pipeline:
 *
 * - `lowerExpr`: an expression.
 * - `lowerStep`: a transition's step.
 * - `checkSchema`: a Schema's rules as the target's check.
 * - `prove`: a question about definitions, answered by a solver.
 */
export interface Capabilities {
  readonly lowerExpr: AnyPipeline
  readonly lowerStep: AnyPipeline
  readonly checkSchema: AnyPipeline
  readonly prove: AnyPipeline
}

/** The name of one capability. */
export type Capability = keyof Capabilities

/** A target, typed by its name, the capabilities it has and its endings. */
export interface Target<
  out Id extends string,
  out C extends Partial<Capabilities>,
  out E extends Readonly<Record<string, AnyPass>> = {},
> {
  /** The name its refusals carry (`LowerUnsupportedError.target`). */
  readonly id: Id
  /** Each kind of definition it lowers, and the pipeline that lowers it. */
  readonly capabilities: C
  /** The passes that turn its tree into output: printed source, SQL text. */
  readonly endings: E
  /** The entries its output imports when it runs; none where the output imports nothing. */
  readonly runtime: ReadonlyArray<string>
}

/** The capabilities `T` has, and no others. */
export type CapabilitiesOf<T> =
  T extends Target<string, infer C, Readonly<Record<string, AnyPass>>>
    ? keyof C & Capability
    : never

/** A target from its parts; a capability outside `Capability` is a type error. */
export const make = <
  const Id extends string,
  const C extends Partial<Capabilities>,
  const E extends Readonly<Record<string, AnyPass>> = {},
>(target: {
  readonly id: Id
  readonly capabilities: C & Readonly<Record<Exclude<keyof C, Capability>, never>>
  readonly endings: E
  readonly runtime: ReadonlyArray<string>
}): Target<Id, C, E> => target
