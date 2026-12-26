/**
 * Structured `metakit/target@1` identity for a MetaKit target, capability,
 * front pipeline, ending pass, and optional backend. Lives on the reader/artifact
 * side so `@doeixd/metakit/pass` stays a pure value entry (Rule 26).
 */
import { Option, Result } from 'effect'
import { EVALUATION_VERSION } from './evaluationVersion.js'
import { digestResult, domains, type Digest } from './hash.js'
import type { PassMeta } from './passes/error.js'
import * as Front from './passes/front.js'
import type { Pass } from './passes/pass.js'
import type { Capabilities, Capability, RuntimeContract, Target } from './passes/target.js'

type AnyPass = Pass<never, unknown, unknown, unknown>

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
export const targetIdentity = <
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
      `[metakit] targetIdentity: target '${options.target.id}' has no capability '${String(options.capability)}'`,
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
        `[metakit] targetIdentity: target '${options.target.id}' has no ending '${options.ending}'`,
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
