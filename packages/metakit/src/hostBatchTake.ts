/** How a host batch comes in and goes out: within its limits, and as a copy where it comes from outside. */
import { Effect, Schema, SchemaIssue, SchemaTransformation } from 'effect'
import type { ArtifactLimits } from './artifactLimits.js'
import { describeRefusal, openTaken, readVersion, takeWire, type WireLimits } from './wireTake.js'

const ENVELOPE_DEPTH = 6
/** The least text a batch may hold: a reason or a detail is no user's text, and passes under a tiny limit. */
export const MIN_META_STRING = 256

const batchLimits = (limits: ArtifactLimits): WireLimits => ({
  maxDepth: limits.maxDepth + ENVELOPE_DEPTH,
  maxValues: limits.maxNodes * 16,
  maxString: Math.max(limits.maxStringLength, MIN_META_STRING),
})

/** Why a value to encode is past the limits: it is live (a `Set` counts as its members), so it is not copied. */
export const boundBatchJson = (raw: unknown, limits: ArtifactLimits): string | undefined => {
  const { maxValues: maxTotal, maxDepth, maxString: maxStr } = batchLimits(limits)
  let visited = 0
  const visit = (at: unknown, depth: number): string | undefined => {
    if (++visited > maxTotal) return `batch nodes ${visited} exceeds maxNodes budget ${maxTotal}`
    if (typeof at === 'string') {
      return at.length > maxStr ? `batch string (${at.length}) exceeds ${maxStr}` : undefined
    }
    if (at === null || typeof at !== 'object') return undefined
    if (depth > maxDepth) return `batch depth ${depth} exceeds maxDepth budget ${maxDepth}`
    if (Array.isArray(at) || at instanceof Set) {
      for (const item of at) {
        const err = visit(item, depth + 1)
        if (err !== undefined) return err
      }
      return undefined
    }
    for (const key of Object.keys(at)) {
      const err =
        visit(key, depth) ?? visit((at as Readonly<Record<string, unknown>>)[key], depth + 1)
      if (err !== undefined) return err
    }
    return undefined
  }
  return visit(raw, 0)
}

/** A batch as it came, copied once: its `version` is read before the rest, and the copy is what `schema` decodes. */
const takeBatch = (
  raw: unknown,
  limits: ArtifactLimits,
  version: number,
): Effect.Effect<unknown, SchemaIssue.Issue> => {
  const refused = (message: string) =>
    Effect.fail(new SchemaIssue.InvalidValue({ message }, undefined))
  const read = readVersion(raw, 'version')
  if ('refusal' in read) return refused(describeRefusal(read.refusal))
  const { first } = read
  if (first !== undefined && first.value !== version) {
    return refused(`unsupported batch version; expected ${version}`)
  }
  const got = takeWire(raw, batchLimits(limits), 0, first)
  return 'taken' in got
    ? Effect.succeed(openTaken(got.taken))
    : refused(`batch ${describeRefusal(got.refusal)}`)
}

/** `schema` of a batch of protocol `version`, reading a copy within `limits` and never what it was handed. */
export const withBatchBounds = <T extends Schema.Top>(
  schema: T,
  limits: ArtifactLimits,
  version: number,
) => {
  const take = (batch: unknown) => takeBatch(batch, limits, version)
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.Unknown,
      SchemaTransformation.transformEffect({ decode: take, encode: take }),
    ),
    Schema.decodeTo(schema),
  )
}
