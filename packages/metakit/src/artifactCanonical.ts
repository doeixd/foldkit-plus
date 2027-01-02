/** The `ArtifactFingerprint` of an expression or a portable artifact: its root node's hash. */
import { withArtifactNode, takeArtifactRequest } from './artifactRequest.js'
import { Effect, Result } from 'effect'
import { tableHashes, tableProblem } from './artifactEntry.js'
import { ArtifactDecodeError, type EncodeError, type PortableArtifact } from './artifactSchema.js'
import type { EncodeOptions } from './artifactEncode.js'
import { rootHashes } from './artifactCalls.js'
import { canonical, type Digest, type Unhashable } from './hash.js'
import type * as Node from './node.js'
import type { Expr } from './path.js'

/** Content fingerprint of an expression (`sha256:<hex>`, domain `metakit/expr@4`): its root node's hash. */
export type ArtifactFingerprint = Digest<'expr'>

/**
 * The canonical JSON of a `PortableArtifact` (`Hash.canonical`). An artifact
 * `encodeExpr` wrote is already in canonical order; fails with `Unhashable`
 * for a hand-built one holding a leaf JSON cannot write, such as `NaN`.
 */
export const canonicalJson = (artifact: PortableArtifact): Result.Result<string, Unhashable> =>
  canonical(artifact)

const isPortableArtifact = (
  input: Expr<never, unknown> | PortableArtifact,
): input is PortableArtifact =>
  typeof input === 'object' && input !== null && 'codecVersion' in input && 'nodes' in input

// state: an expression's hash under the default limits, kept per root node (a node is immutable).
const fingerprints = new WeakMap<Node.Node, ArtifactFingerprint>()

/** The hash of an expression's root node, kept with the node once computed under the default limits. */
export const exprHash = (
  node: Node.Node,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, EncodeError> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  const defaults = request.success.limits === undefined
  const kept = defaults ? fingerprints.get(node) : undefined
  if (kept !== undefined) return Effect.succeed(kept)
  return Effect.map(rootHashes([node], request.success), ([hash]) => {
    if (defaults) fingerprints.set(node, hash!)
    return hash!
  })
}

/** The hash of an artifact's root: the hash of its last entry, recomputed from the table. */
const artifactHash = (
  artifact: PortableArtifact,
): Effect.Effect<ArtifactFingerprint, EncodeError> => {
  const last = artifact.nodes.length - 1
  const problem =
    last < 0 ? 'an artifact holds at least one node' : tableProblem(artifact.nodes, [last])
  if (problem !== undefined) {
    return Effect.fail(
      new ArtifactDecodeError({ phase: 'schema', path: '$.nodes', detail: problem }),
    )
  }
  return Effect.map(Effect.fromResult(tableHashes(artifact.nodes)), hashes => hashes[last]!)
}

/**
 * Compute the deterministic `ArtifactFingerprint` (`sha256:<hex>`, domain
 * `metakit/expr@4`) of an `Expr` or a `PortableArtifact`: the hash of its root
 * node, which is the hash of the node's own fields with each child replaced by
 * the child's hash. A path's node holds the interface of the Schema it reads
 * (`schemaInterface`), so one tree over `Schema.Int` and over `Schema.String`
 * has two fingerprints; a call of a derived operation holds its
 * `operationFingerprint`, so a changed body changes every caller's; a call of
 * a primitive holds the hash of its declared signature. An artifact carries
 * all of these, so an expression and the artifact `encodeExpr` writes of it
 * have one fingerprint. A subterm used twice is hashed once.
 *
 * Fails with `Unhashable` where the expression holds an `Opaque` node, a
 * literal that is not portable, reads a Schema holding a check with no
 * representation identity, or calls a definition that reaches itself, and
 * with the encoder's other errors (a limit, an arity) as themselves.
 *
 * A fingerprint identifies one canonical portable definition — it is neither
 * an authorization token nor a proof of correctness.
 */
export const fingerprint = (
  input: Expr<never, unknown> | PortableArtifact,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, EncodeError> => {
  if (isPortableArtifact(input)) return artifactHash(input)
  return withArtifactNode(input, node => exprHash(node, options))
}
