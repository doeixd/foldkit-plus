/** Encoding of `Expr` into portable artifacts: its node table. */
import { takeArtifactRequest, type EncodeOptions } from './artifactRequest.js'
import { Effect, Result } from 'effect'
import { nodeTable } from './artifactCalls.js'
import { CODEC_VERSION, type EncodeError, type PortableArtifact } from './artifactSchema.js'
import type { Expr } from './path.js'

export type { EncodeOptions } from './artifactRequest.js'

const artifactOf = (entries: PortableArtifact['nodes']): PortableArtifact => ({
  codecVersion: CODEC_VERSION,
  nodes: entries,
})

/**
 * Encode an `Expr` into a versioned `PortableArtifact`: its node table, each
 * distinct node once and every node after its children, the root last, each
 * path with the interface of the Schema it reads and each foreign call with
 * what it means (`docs/semantics.md`, "Content hashes").
 * Rejects `Opaque` nodes, non-portable literals (`NaN`, `Infinity`, `-0`,
 * functions, symbols, class instances), calls with the wrong arity, and
 * expressions exceeding `limits`; fails with `Unhashable` where a path reads a
 * Schema with no interface.
 */
export const encodeExpr = (
  expr: Expr<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<PortableArtifact, EncodeError> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  return Effect.map(nodeTable([expr.node], request.success), table => artifactOf(table.entries))
}
