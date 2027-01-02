/** Encoding of `Expr` into portable artifacts: its node table. */
import { withArtifactNode, takeArtifactRequest, type EncodeOptions } from './artifactRequest.js'
import { Effect, Result } from 'effect'
import { nodeTable } from './artifactCalls.js'
import {
  type ArtifactEntry,
  CODEC_VERSION,
  type EncodeError,
  type PortableArtifact,
  UnsupportedNodeError,
} from './artifactSchema.js'
import { guideProblem } from './artifactGuide.js'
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
  return withArtifactNode(expr, node =>
    Effect.flatMap(nodeTable([node], request.success), ({ entries }) => {
      const wrong = unreadableGuide(entries)
      return wrong === undefined
        ? Effect.succeed(artifactOf(entries))
        : Effect.fail(new UnsupportedNodeError({ nodeTag: 'Lit', detail: `value.as: ${wrong}` }))
    }),
  )
}

/** Why a decoder would refuse the guide of a `value.as` in `entries`. */
const unreadableGuide = (entries: ReadonlyArray<ArtifactEntry>): string | undefined => {
  for (const entry of entries) {
    if (entry._tag !== 'Call' || entry.op._tag !== 'Core' || entry.op.id !== 'value.as') continue
    const place = entries[entry.args[1]!]
    if (place?._tag !== 'Lit') return 'it is a term, not the guide of a place'
    const wrong = guideProblem(place.value)
    if (wrong !== undefined) return wrong
  }
  return undefined
}
