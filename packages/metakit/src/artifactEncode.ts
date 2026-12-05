/** Encoding of `Expr` into portable artifacts: its node table. */
import { Effect } from 'effect'
import { nodeTable } from './artifactCalls.js'
import {
  CODEC_VERSION,
  type ArtifactLimits,
  type EncodeError,
  type PortableArtifact,
} from './artifactSchema.js'
import type { Expr } from './path.js'

export interface EncodeOptions {
  readonly limits?: Partial<ArtifactLimits>
}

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
): Effect.Effect<PortableArtifact, EncodeError> =>
  Effect.map(nodeTable([expr.node], options), table => artifactOf(table.entries))
