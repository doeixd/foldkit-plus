/** The size bounds of portable artifacts and bundles, apart from the codec so a profile names them without loading it. */
import { givenBound } from './givenBound.js'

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

/** The bounds in force where a caller gives `limits`: each one checked, and `otherwise`'s where it gives none. */
export const resolveLimits = (
  limits?: Partial<ArtifactLimits>,
  otherwise: ArtifactLimits = DEFAULT_LIMITS,
): ArtifactLimits => ({
  maxDepth: givenBound('limits.maxDepth', limits?.maxDepth ?? otherwise.maxDepth),
  maxNodes: givenBound('limits.maxNodes', limits?.maxNodes ?? otherwise.maxNodes),
  maxStringLength: givenBound(
    'limits.maxStringLength',
    limits?.maxStringLength ?? otherwise.maxStringLength,
  ),
})
