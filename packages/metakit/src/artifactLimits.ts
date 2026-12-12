/** The size bounds of portable artifacts and bundles, apart from the codec so a profile names them without loading it. */

/** Bounds enforced during both encoding and decoding to guard against hostile inputs. */
export interface ArtifactLimits {
  /** Maximum depth from the expression root, and maximum segments per path. */
  readonly maxDepth: number
  /** Maximum combined count of expression nodes and literal values. */
  readonly maxNodes: number
  /** Maximum UTF-16 code units in a literal string or object key, path segment, Match label, `patch` field name or relation name. */
  readonly maxStringLength: number
}

/** Default resource bounds for portable artifacts. */
export const DEFAULT_LIMITS: ArtifactLimits = {
  maxDepth: 64,
  maxNodes: 2048,
  maxStringLength: 65_536,
}
