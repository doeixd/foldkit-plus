/**
 * A target: a language MetaKit lowers definitions to (plain JavaScript, SQL,
 * a solver's terms). A target says which kinds of definition it lowers, each
 * as a pipeline (or front-parameterized pipeline factory) ending at its own
 * tree; the endings that turn that tree into output; and the runtime entries
 * (with optional contract versions) its output imports when it runs. Every
 * capability refuses what it cannot lower with one `LowerUnsupportedError`.
 */
import type * as Front from './front.js'
import type { Pass } from './pass.js'
import type { Pipeline } from './pipeline.js'

type AnyPipeline = Pipeline<never, unknown, unknown, unknown>
type AnyPass = Pass<never, unknown, unknown, unknown>

/** A capability is either a fixed pipeline or a front-parameterized pipeline factory. */
export type CapabilityEntry = AnyPipeline | ((front?: Front.Front) => AnyPipeline)

/**
 * What a target may lower, each as a pipeline or front-parameterized pipeline factory:
 *
 * - `lowerExpr`: an expression.
 * - `lowerStep`: a transition's step.
 * - `lowerStepTemplate`: a transition's step as a parameterized template.
 * - `lowerMachine`: a machine's transitions.
 * - `checkSchema`: a Schema's rules as the target's check.
 * - `prove`: a question about definitions, answered by a solver.
 */
export interface Capabilities {
  readonly lowerExpr: CapabilityEntry
  readonly lowerStep: CapabilityEntry
  readonly lowerStepTemplate: CapabilityEntry
  readonly lowerMachine: CapabilityEntry
  readonly checkSchema: CapabilityEntry
  readonly prove: CapabilityEntry
}

/** The name of one capability. */
export type Capability = keyof Capabilities

/** A runtime entry and the version of its observable helper contract. */
export interface RuntimeContract {
  readonly entry: string
  /** Version of the helpers' observable answers, not the package version. */
  readonly contract: string
}

/** A target, typed by its name, the capabilities it has and its endings. */
export interface Target<
  out Id extends string,
  out C extends Partial<Capabilities>,
  out E extends Readonly<Record<string, AnyPass>> = {},
> {
  /** The name its refusals carry (`LowerUnsupportedError.target`). */
  readonly id: Id
  /** Each kind of definition it lowers, and the pipeline (or factory) that lowers it. */
  readonly capabilities: C
  /** The passes that turn its tree into output: printed source, SQL text. */
  readonly endings: E
  /** The entries its output imports when it runs; none where the output imports nothing. */
  readonly runtime: ReadonlyArray<string | RuntimeContract>
}

/** The capabilities `T` has, and no others. */
export type CapabilitiesOf<T> =
  T extends Target<string, infer C, Readonly<Record<string, AnyPass>>>
    ? keyof C & Capability
    : never

/** The pipeline a capability entry resolves to when given an optional `Front`. */
export type ResolvedCapability<E> = E extends (front?: Front.Front) => infer P ? P : E

/** A target from its parts; a capability outside `Capability` is a type error. */
export const make = <
  const Id extends string,
  const C extends Partial<Capabilities>,
  const E extends Readonly<Record<string, AnyPass>> = {},
>(target: {
  readonly id: Id
  readonly capabilities: C & Readonly<Record<Exclude<keyof C, Capability>, never>>
  readonly endings: E
  readonly runtime: ReadonlyArray<string | RuntimeContract>
}): Target<Id, C, E> => target

/** Resolve capability `name` on `target`, passing `front` if front-parameterized. */
export const capability = <
  Id extends string,
  C extends Partial<Capabilities>,
  E extends Readonly<Record<string, AnyPass>>,
  Name extends keyof C & Capability,
>(
  target: Target<Id, C, E>,
  name: Name,
  front?: Front.Front,
): ResolvedCapability<NonNullable<C[Name]>> => {
  const entry = target.capabilities[name]
  if (entry === undefined) {
    throw new Error(
      `[metakit] Target.capability: target '${target.id}' has no capability '${name}'`,
    )
  }
  // cast: `entry` is either a `Pipeline` or `(front?: Front.Front) => Pipeline` as declared by `C[Name]`.
  return (typeof entry === 'function' ? entry(front) : entry) as ResolvedCapability<
    NonNullable<C[Name]>
  >
}
