/**
 * A target: a language MetaKit lowers definitions to (plain JavaScript, SQL,
 * a solver's terms). A target says which kinds of definition it lowers, each
 * as a pipeline (or front-parameterized pipeline factory) ending at its own
 * tree; the endings that turn that tree into output; and the runtime entries
 * (with optional contract versions) its output imports when it runs. Every
 * capability refuses what it cannot lower with one `LowerUnsupportedError`.
 */
import { Option, Result } from 'effect'
import { EVALUATION_VERSION } from '../evaluationVersion.js'
import { digestResult, domains, type Digest } from '../hash.js'
import type { PassMeta } from './error.js'
import * as Front from './front.js'
import type { Pass } from './pass.js'
import type { Pipeline } from './pipeline.js'

type AnyPipeline = Pipeline<never, unknown, unknown, unknown>
type AnyPass = Pass<never, unknown, unknown, unknown>

/** A capability is either a fixed pipeline or a front-parameterized pipeline factory. */
export type CapabilityEntry = AnyPipeline | ((front: Front.Front) => AnyPipeline)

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

/** Structured identity of an external solver or execution backend. */
export interface TargetBackendIdentity {
  readonly name: string
  readonly encoding: string
  readonly version: string
}

/** Structured, content-hashed identity of one target + capability + front + ending + backend. */
export interface TargetIdentity {
  readonly target: string
  readonly capability: Capability
  /** Structured `{ id, version }` of the ending pass, never a delimiter-joined string. */
  readonly ending: Option.Option<PassMeta>
  /** Ordered `{ id, version }` of every pass in the resolved front + capability pipeline. */
  readonly passes: ReadonlyArray<PassMeta>
  /** Deduplicated, sorted `{ id, version }` of every `Pass.Fact` declared by those passes. */
  readonly facts: ReadonlyArray<PassMeta>
  /** Sorted runtime contracts (`Target.runtime`). */
  readonly runtime: ReadonlyArray<RuntimeContract>
  readonly backend: Option.Option<TargetBackendIdentity>
  readonly evaluationVersion: number
  /** `sha256:<hex>` of canonical `[metakit/target@1, payload]`. */
  readonly digest: Digest<'target'>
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

/** The pipeline a capability entry resolves to when given a `Front`. */
export type ResolvedCapability<E> = E extends (front: Front.Front) => infer P ? P : E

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

/** Resolve capability `name` on `target`, passing `front` (default `Front.standard`) if front-parameterized. */
export const capability = <
  Id extends string,
  C extends Partial<Capabilities>,
  E extends Readonly<Record<string, AnyPass>>,
  Name extends keyof C & Capability,
>(
  target: Target<Id, C, E>,
  name: Name,
  front: Front.Front = Front.standard,
): ResolvedCapability<NonNullable<C[Name]>> => {
  const entry = target.capabilities[name]
  if (entry === undefined) {
    throw new Error(
      `[metakit] Target.capability: target '${target.id}' has no capability '${name}'`,
    )
  }
  // cast: `entry` is either a `Pipeline` or `(front: Front.Front) => Pipeline` as declared by `C[Name]`.
  return (typeof entry === 'function' ? entry(front) : entry) as ResolvedCapability<
    NonNullable<C[Name]>
  >
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const dedupeFacts = (passes: ReadonlyArray<AnyPass>): ReadonlyArray<PassMeta> => {
  const all: Array<PassMeta> = []
  for (const pass of passes) {
    if (pass.facts === undefined) continue
    for (const fact of pass.facts) {
      all.push({ id: fact.id, version: fact.version })
    }
  }
  all.sort((a, b) => byCodeUnits(a.id, b.id) || a.version - b.version)
  const unique: Array<PassMeta> = []
  for (const item of all) {
    const prev = unique[unique.length - 1]
    if (prev !== undefined && prev.id === item.id && prev.version === item.version) continue
    unique.push(item)
  }
  return unique
}

const normalizeRuntime = (
  entries: ReadonlyArray<string | RuntimeContract>,
): ReadonlyArray<RuntimeContract> =>
  entries
    .map(item =>
      typeof item === 'string'
        ? { entry: item, contract: '' }
        : { entry: item.entry, contract: item.contract },
    )
    .sort((a, b) => byCodeUnits(a.entry, b.entry) || byCodeUnits(a.contract, b.contract))

/**
 * Compute the structured `metakit/target@1` identity for `target` running `capability`
 * under `front`, optional `ending`, and optional `backend`.
 */
export const identity = <
  Id extends string,
  C extends Partial<Capabilities>,
  E extends Readonly<Record<string, AnyPass>>,
>(options: {
  readonly target: Target<Id, C, E>
  readonly capability: keyof C & Capability
  readonly front?: Front.Front
  readonly ending?: keyof E & string
  readonly backend?: TargetBackendIdentity
}): TargetIdentity => {
  const entry = options.target.capabilities[options.capability]
  if (entry === undefined) {
    throw new Error(
      `[metakit] Target.identity: target '${options.target.id}' has no capability '${String(options.capability)}'`,
    )
  }
  const resolvedPasses: ReadonlyArray<AnyPass> =
    typeof entry === 'function'
      ? entry(options.front ?? Front.standard).passes
      : options.front !== undefined
        ? [...options.front.passes, ...entry.passes]
        : entry.passes

  let endingPass: AnyPass | undefined
  if (options.ending !== undefined) {
    endingPass = options.target.endings[options.ending]
    if (endingPass === undefined) {
      throw new Error(
        `[metakit] Target.identity: target '${options.target.id}' has no ending '${options.ending}'`,
      )
    }
  }

  const ending: Option.Option<PassMeta> =
    endingPass === undefined
      ? Option.none()
      : Option.some({ id: endingPass.meta.id, version: endingPass.meta.version })
  const passes: ReadonlyArray<PassMeta> = resolvedPasses.map(pass => ({
    id: pass.meta.id,
    version: pass.meta.version,
  }))
  const facts = dedupeFacts(
    endingPass === undefined ? resolvedPasses : [...resolvedPasses, endingPass],
  )
  const runtime = normalizeRuntime(options.target.runtime)
  const backend: Option.Option<TargetBackendIdentity> =
    options.backend === undefined
      ? Option.none()
      : Option.some({
          name: options.backend.name,
          encoding: options.backend.encoding,
          version: options.backend.version,
        })

  const payload = {
    target: options.target.id,
    capability: options.capability,
    ending: Option.match(ending, {
      onNone: () => null,
      onSome: meta => ({ id: meta.id, version: meta.version }),
    }),
    passes: passes.map(meta => ({ id: meta.id, version: meta.version })),
    facts: facts.map(meta => ({ id: meta.id, version: meta.version })),
    runtime: runtime.map(item => ({ entry: item.entry, contract: item.contract })),
    backend: Option.match(backend, {
      onNone: () => null,
      onSome: value => ({ name: value.name, encoding: value.encoding, version: value.version }),
    }),
    evaluationVersion: EVALUATION_VERSION,
  }
  const digest = Result.getOrThrow(digestResult(domains.target, payload))
  return {
    target: options.target.id,
    capability: options.capability,
    ending,
    passes,
    facts,
    runtime,
    backend,
    evaluationVersion: EVALUATION_VERSION,
    digest,
  }
}
